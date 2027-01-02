/**
 * Catálogo `tpl-catalog/2` aplicável ao Edital de uma organização, para telas que existem ANTES de o Edital ter parâmetros
 * (Perfil institucional de Licitações, Parâmetros estruturados do TR). Somente leitura; nunca escolhe entre modelos divergentes.
 *
 *  1. Parâmetros do Edital completos e binding EXATO resolvido ⇒ catálogo da revisão vinculada (a mesma da preparação/geração).
 *  2. Sem parâmetros (ou sem binding exato): se TODOS os vínculos vigentes do Edital da organização apontam para o MESMO catálogo
 *     v2, esse é o catálogo; zero vínculos ⇒ indisponível; catálogos divergentes ⇒ indisponível (a pessoa informa os parâmetros).
 */
import { isCatalogV2 } from "../../domain/institutionalTemplates/astVersions";
import type { VariableCatalog2 } from "../../domain/institutionalTemplates";
import type { EditalBoundaryParams } from "../../domain/institutionalTemplates/editalBridgeScope";
import type { OrgId } from "../../domain/institutionalTemplates/types";
import { TRPCError } from "@trpc/server";
import { resolveEditalTemplate, type BridgeDeps } from "./editalBridgeService";
import { resolveBoundTemplateForSubject } from "./templateCompositionService";

export type EditalCatalogResult =
  | { readonly status: "OK"; readonly catalog: VariableCatalog2; readonly via: "BOUND_REVISION" | "SINGLE_CATALOG"; readonly revisionId?: string }
  | { readonly status: "UNAVAILABLE"; readonly reason: string; /** Não há vínculo de Edital (≠ conflito, divergência ou módulo desligado). */ readonly noEditalModel?: true };
export type TrParamCatalogResult =
  | { readonly status: "OK"; readonly catalog: VariableCatalog2; readonly via: "BOUND_REVISION" | "SINGLE_CATALOG" | "TR_MODEL"; readonly revisionId?: string }
  | { readonly status: "UNAVAILABLE"; readonly reason: string };

/** Catálogos das revisões de Edital com vínculo vigente no órgão. */
async function activeEditalCatalogVersions(ports: NonNullable<BridgeDeps["ports"]>, organizationId: OrgId): Promise<Set<string>> {
  const versions = new Set<string>();
  for (const b of await ports.repository.listBindings(organizationId, { documentKind: "edital", activeOnly: true })) {
    if (!b.pinnedRevisionId) continue;
    const revision = await ports.repository.getRevision(organizationId, b.pinnedRevisionId);
    if (revision && revision.organizationId === organizationId) versions.add(revision.variableCatalogVersion);
  }
  return versions;
}

export async function loadEditalCatalog(deps: BridgeDeps, organizationId: OrgId, params: EditalBoundaryParams): Promise<EditalCatalogResult> {
  if (!deps.ports) return { status: "UNAVAILABLE", reason: "módulo de modelos institucionais não integrado nesta instalação" };
  if (!(await deps.ports.enablement.isEnabled(organizationId))) return { status: "UNAVAILABLE", reason: "modelos institucionais não habilitados para esta organização" };

  const resolution = await resolveEditalTemplate(deps, organizationId, params);
  if (resolution.status === "BOUND") {
    const revision = await deps.ports.repository.getRevision(organizationId, resolution.template.revisionId);
    const catalog = revision ? deps.ports.catalog.byVersion(revision.variableCatalogVersion) : null;
    if (!revision || revision.organizationId !== organizationId || !catalog || !isCatalogV2(catalog)) return { status: "UNAVAILABLE", reason: "revisão vinculada ou catálogo tpl-catalog/2 indisponível" };
    return { status: "OK", catalog, via: "BOUND_REVISION", revisionId: revision.id };
  }
  if (resolution.status === "CONFLICT" || resolution.status === "INVALID") return { status: "UNAVAILABLE", reason: "vínculo do modelo do Edital em conflito ou inválido" };

  // Sem binding exato: só aceita quando os vínculos vigentes concordam em UM catálogo v2.
  const versions = await activeEditalCatalogVersions(deps.ports, organizationId);
  if (versions.size === 0) return { status: "UNAVAILABLE", reason: "nenhum modelo institucional de Edital vigente para esta organização", noEditalModel: true };
  if (versions.size > 1) return { status: "UNAVAILABLE", reason: "há modelos de Edital com catálogos diferentes: informe os parâmetros do Edital para escolher o modelo" };
  const catalog = deps.ports.catalog.byVersion([...versions][0]);
  if (!catalog || !isCatalogV2(catalog)) return { status: "UNAVAILABLE", reason: "catálogo tpl-catalog/2 indisponível" };
  return { status: "OK", catalog, via: "SINGLE_CATALOG" };
}

/**
 * PARTICIPATION-GOVERNANCE-CLOSURE-01 — a versão do modelo que o cliente informa ao registrar o regime tem de ser a do Edital vinculado DESTE
 * processo (ou, sem parâmetros que o definam, a de um vínculo vigente do órgão). Modelo antigo, de outro órgão ou inexistente ⇒ recusa.
 */
export async function assertBoundEditalCatalog(deps: BridgeDeps, organizationId: OrgId, params: EditalBoundaryParams, catalogVersion: string): Promise<void> {
  const refuse = () => { throw new TRPCError({ code: "PRECONDITION_FAILED", message: "EDITAL_MODEL_MISMATCH: o modelo de Edital informado não é o vinculado a este processo; recarregue os Itens da contratação" }); };
  const loaded = await loadEditalCatalog(deps, organizationId, params);
  if (loaded.status === "OK") { if (loaded.catalog.version !== catalogVersion) refuse(); return; }
  if (loaded.noEditalModel || !deps.ports || !(await activeEditalCatalogVersions(deps.ports, organizationId)).has(catalogVersion)) refuse();
}

/**
 * LICIGOV-FAST-PROCUREMENT-01 — catálogo dos parâmetros estruturados do TR. O do Edital, quando existe, continua sendo a referência; só na
 * AUSÊNCIA de modelo de Edital vale o do modelo de TR vinculado ao processo, que declara os mesmos parâmetros (nome e tipo). Sem isto, os
 * prazos, o local de entrega e o pagamento ficavam pendentes no TR sem tela onde informá-los. Conflito ou divergência de Edital segue
 * indisponível: nada é escolhido aqui.
 */
export async function loadTrParamCatalog(deps: BridgeDeps, organizationId: OrgId, processId: string, params: EditalBoundaryParams): Promise<TrParamCatalogResult> {
  const edital = await loadEditalCatalog(deps, organizationId, params);
  if (edital.status === "OK" || !edital.noEditalModel || !deps.ports) return edital;
  try {
    const bound = await resolveBoundTemplateForSubject(deps.ports, organizationId, processId, "tr");
    return isCatalogV2(bound.catalog) ? { status: "OK", catalog: bound.catalog, via: "TR_MODEL", revisionId: bound.revision.id } : edital;
  } catch (e) {
    // Sem TR vinculado, ambíguo ou sem natureza registrada: a condição do Edital é a que a tela já sabe explicar.
    if (e instanceof TRPCError && e.code !== "INTERNAL_SERVER_ERROR") return edital;
    throw e;
  }
}
