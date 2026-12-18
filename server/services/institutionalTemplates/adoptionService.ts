/**
 * DOC-MODELS §7 — adoção assistida dos modelos da plataforma: PLANO (somente leitura) e PREPARAÇÃO EM LOTE (derivação idempotente por item).
 * Reutiliza o catálogo, a procedência e o `TemplateDerivationService`; nunca aprova, publica nem vincula.
 */
import { STATIC_PACKAGE_SOURCE, distributableOf, distributablePackages, type ModelPackage, type PackageSource } from "./modelPackages";
import { revisionSemanticHash } from "../../domain/institutionalTemplates/semanticHash";
import { effectiveLegalReviewStatus } from "../../domain/institutionalTemplates/legalReviewStatus";
import { IMPORT_PROVENANCE_SUBJECT, decodeImportProvenance } from "../../domain/institutionalTemplates/governance/importProvenance";
import { planAdoption, type UsageSignal, type AdoptedModelView, type AdoptionPlanItem, type PlatformPackageView } from "../../domain/institutionalTemplates/adoptionPlan";
import type { TemplateAST2 } from "../../domain/institutionalTemplates";
import { TemplateDerivationService, type DeriveTemplateResult } from "./templateDerivationService";
import { TemplateWorkflowError } from "./errors";
import { TemplateUpdateService } from "./templateUpdateService";
import { createHash } from "node:crypto";

/** Chave de idempotência da atualização POR IDENTIDADE (P1-5): várias adoções do mesmo pacote nunca compartilham a chave (≤ 128). */
const updateKey = (key: string, modelKey: string, identityId: string) =>
  `${key.slice(0, 80)}:upd:${createHash("sha256").update(`${modelKey}\u0000${identityId}`).digest("hex").slice(0, 40)}`;
import type { TemplateWorkflowPorts, WorkflowContext } from "./ports";
import type { DeclaredAuthority } from "./governanceService";

const pkgHash = (p: ModelPackage): string => revisionSemanticHash({ ast: p.ast as TemplateAST2, variableCatalogVersion: p.catalog.version });

const viewOf = (p: ModelPackage): PlatformPackageView => ({
  modelKey: p.modelKey, displayName: p.displayName, documentKind: p.documentKind, slug: p.slug, version: p.provenance.sourceLogicalVersion,
  semanticHash: pkgHash(p), declaredScope: { ...p.declaredScope } as Record<string, string>, legalReviewStatus: effectiveLegalReviewStatus(p.legalReview),
});

/** Pacotes adotáveis: a elegibilidade de DISTRIBUIÇÃO da plataforma (fonte única; candidatos nunca são oferecidos). */
export const adoptablePackages = (): readonly ModelPackage[] => distributablePackages();

export const MAX_BATCH_ITEMS = 20;

export class TemplateAdoptionService {
  constructor(private readonly ports: TemplateWorkflowPorts, private readonly packages: PackageSource = STATIC_PACKAGE_SOURCE) {}

  /** SOMENTE LEITURA. Tenant-scoped (identidades, revisões, procedência e vínculos do próprio órgão). */
  async plan(ctx: WorkflowContext, usage?: readonly UsageSignal[]): Promise<readonly AdoptionPlanItem[]> {
    if (!this.ports.governance) throw new TemplateWorkflowError("PORTS_NOT_CONFIGURED", "registro de governança do modelo não está configurado (fail-closed)");
    const packages = distributableOf(this.packages);
    const keys = new Set(packages.map((p) => p.modelKey));
    const identities = await this.ports.repository.listIdentities(ctx.organizationId, {});
    const bindings = await this.ports.repository.listBindings(ctx.organizationId, { activeOnly: true });
    const adopted: AdoptedModelView[] = [];
    for (const identity of identities) {
      if (identity.organizationId !== ctx.organizationId) throw new TemplateWorkflowError("NOT_FOUND", "recurso não encontrado nesta organização");
      const revisions = [...(await this.ports.repository.listRevisions(ctx.organizationId, identity.id))].sort((a, b) => a.revision - b.revision);
      let modelKey: string | null = null; let version: string | null = null;
      for (const r of [...revisions].reverse()) {
        const list = await this.ports.governance.listGovernanceDecisions(ctx.organizationId, IMPORT_PROVENANCE_SUBJECT, r.id);
        const prov = list.length ? decodeImportProvenance(list[list.length - 1]) : null;
        if (!prov) continue;
        const lineage = prov.origin?.lineage;
        if (lineage?.kind === "PLATFORM_PACKAGE") { modelKey = lineage.packageKey; version = lineage.packageVersion; }
        else if (keys.has(prov.templateKey)) { modelKey = prov.templateKey; version = prov.sourceLogicalVersion; }
        break;
      }
      if (!modelKey || !keys.has(modelKey)) continue;
      const adoptedPkg = version ? this.packages.version(modelKey, version) : null;
      const latest = revisions[revisions.length - 1] ?? null;
      adopted.push({
        identityId: identity.id, slug: identity.slug, modelKey, adoptedVersion: version, adoptedPackageSemanticHash: adoptedPkg ? pkgHash(adoptedPkg) : null,
        latestRevision: latest ? { id: latest.id, revision: latest.revision, status: latest.status, semanticHash: latest.semanticHash } : null,
        activelyBound: bindings.some((b) => b.identityId === identity.id && b.active),
      });
    }
    return planAdoption(packages.map(viewOf), adopted, usage);
  }

  /**
   * PREPARAÇÃO EM LOTE: deriva, como RASCUNHO, cada pacote pedido. Idempotente por item (chave `${base}:${modelKey}` + slug do pacote):
   * repetir o lote converge sem duplicar. Falha de um item não desfaz nem interrompe os demais; cada resultado é devolvido. Não aprova,
   * não publica, não vincula.
   */
  async deriveBatch(ctx: WorkflowContext, input: {
    readonly modelKeys: readonly string[]; readonly confirm: boolean; readonly idempotencyKey: string; readonly decision: DeclaredAuthority;
  }): Promise<readonly ({ readonly modelKey: string; readonly status: "DERIVED" | "REPLAYED" } & Pick<DeriveTemplateResult, "identity" | "revision" | "provenance" | "notices">
    | { readonly modelKey: string; readonly status: "UPDATE_PREPARED" | "UPDATE_REPLAYED"; readonly identityId: string; readonly revision: DeriveTemplateResult["revision"]; readonly provenance: DeriveTemplateResult["provenance"]; readonly notices: readonly string[] }
    | { readonly modelKey: string; readonly status: "ALREADY_CURRENT"; readonly identityIds: readonly string[]; readonly message: string }
    | { readonly modelKey: string; readonly status: "FAILED"; readonly code: string; readonly message: string; readonly identityId?: string })[]> {
    if (input.confirm !== true) throw new TemplateWorkflowError("CONFIRMATION_REQUIRED", "confirmação humana explícita obrigatória para preparar os modelos (nada foi criado)");
    const keys = [...new Set(input.modelKeys)];
    if (keys.length === 0 || keys.length > MAX_BATCH_ITEMS) throw new TemplateWorkflowError("VALIDATION_FAILED", `informe de 1 a ${MAX_BATCH_ITEMS} modelos`);
    const available = new Map(distributableOf(this.packages).map((p) => [p.modelKey, p]));
    const derivation = new TemplateDerivationService(this.ports, this.packages);
    const updater = new TemplateUpdateService(this.ports, this.packages);
    const plan = new Map((await this.plan(ctx)).map((i) => [i.package.modelKey, i]));
    const out = [];
    for (const modelKey of keys) {
      const pkg = available.get(modelKey);
      if (!pkg) { out.push({ modelKey, status: "FAILED" as const, code: "VALIDATION_FAILED", message: "pacote da plataforma desconhecido ou não adotável (candidatos não são oferecidos)" }); continue; }
      const item = plan.get(modelKey);
      if (item && item.state === "UPDATE_AVAILABLE") {
        // ATUALIZAÇÃO na mesma identidade (nunca nova identidade). Conflito ⇒ o item falha e pede a prévia individual; nada é sobrescrito.
        for (const a of item.adopted) {
          try {
            const pv = await updater.preview(ctx, { identityId: a.identityId });
            if (pv.conflicts.length) { out.push({ modelKey, identityId: a.identityId, status: "FAILED" as const, code: "MERGE_CONFLICT_UNRESOLVED", message: `${pv.conflicts.length} conflito(s) entre as customizações do órgão e a versão nova: abra a prévia da atualização deste modelo` }); continue; }
            const r = await updater.prepare(ctx, { identityId: a.identityId, expectedOrgRevisionId: pv.orgRevision.id, confirm: true, idempotencyKey: updateKey(input.idempotencyKey, modelKey, a.identityId), decision: input.decision });
            out.push({ modelKey, identityId: a.identityId, status: r.replayed ? "UPDATE_REPLAYED" as const : "UPDATE_PREPARED" as const, revision: r.revision, provenance: r.provenance, notices: r.notices });
          } catch (err) {
            out.push({ modelKey, identityId: a.identityId, status: "FAILED" as const, code: err instanceof TemplateWorkflowError ? err.code : "INTERNAL", message: err instanceof Error ? err.message : "falha desconhecida" });
          }
        }
        continue;
      }
      try {
        const r = await derivation.derive(ctx, {
          source: { kind: "PLATFORM_PACKAGE", modelKey }, slug: pkg.slug, displayName: pkg.displayName,
          confirm: true, idempotencyKey: `${input.idempotencyKey}:${modelKey}`, decision: input.decision,
        });
        out.push({ modelKey, status: r.replayed ? "REPLAYED" as const : "DERIVED" as const, identity: r.identity, revision: r.revision, provenance: r.provenance, notices: r.notices });
      } catch (err) {
        const code = err instanceof TemplateWorkflowError ? err.code : "INTERNAL";
        if (code === "CONFLICT" && item?.state === "ADOPTED_CURRENT") {
          // identidade já atualizada para a versão vigente (rascunho/revisão de atualização): nada a preparar, nada criado
          out.push({ modelKey, status: "ALREADY_CURRENT" as const, identityIds: item.adopted.map((a) => a.identityId), message: "o modelo do órgão já está na versão vigente da plataforma" });
          continue;
        }
        out.push({ modelKey, status: "FAILED" as const, code, message: err instanceof Error ? err.message : "falha desconhecida" });
      }
    }
    return out;
  }
}
