/**
 * DOC-MODELS §6 — ATUALIZAÇÃO de um modelo adotado para a versão nova da plataforma, PRESERVANDO as customizações do órgão.
 *
 * Nunca cria identidade nova: o rascunho de atualização nasce na MESMA identidade do órgão (nova revisão DRAFT, `createDraft` com
 * exclusividade por hash semântico), com procedência `DERIVED` e lineage `PLATFORM_PACKAGE` da versão nova gravados no ledger existente.
 * Nunca altera revisão publicada nem vínculo vigente: a troca do vínculo continua sendo decisão humana posterior, pelo fluxo normal.
 *
 *  - `preview` (SOMENTE LEITURA): fusão de 3 vias (A = pacote adotado; B = revisão atual do órgão; C = pacote novo), conflitos e mudanças.
 *  - `prepare`: exige confirmação, a revisão do órgão que a pessoa viu (CAS) e decisão explícita para CADA conflito; cria o rascunho.
 *    Repetir o mesmo pedido converge para o mesmo rascunho (replay); pedido sobre estado que mudou ⇒ STALE_STATE.
 */
import type { TemplateAST2 } from "../../domain/institutionalTemplates";
import { isAstV2 } from "../../domain/institutionalTemplates/astVersions";
import { IMPORT_PROVENANCE_SUBJECT, decodeImportProvenance, type ImportProvenance } from "../../domain/institutionalTemplates/governance/importProvenance";
import { readScope } from "../../domain/institutionalTemplates/governance/scopeDimensions";
import type { TemplateOrigin } from "../../domain/institutionalTemplates/governance/templateGovernanceV2";
import { revisionSemanticHash } from "../../domain/institutionalTemplates/semanticHash";
import { canonicalJson, mergeTemplates3, type MergeChange, type MergeConflict, type MergeSide } from "../../domain/institutionalTemplates/templateMerge3";
import type { TemplateRevision } from "../../domain/institutionalTemplates/revision";
import { serviceLogger } from "../observabilityService";
import { assertHumanActor } from "./authority";
import { TemplateWorkflowError } from "./errors";
import { TemplateGovernanceService, type DeclaredAuthority } from "./governanceService";
import { getModelPackage, getModelPackageVersion, type ModelPackage } from "./modelPackages";
import { summarizePackageInventory } from "./modelRegistrationService";
import type { TemplateWorkflowPorts, WorkflowContext } from "./ports";
import { InstitutionalTemplatesWorkflow } from "./workflowService";

const log = serviceLogger("templateUpdate");

/** Fonte dos pacotes (injetável em teste; em produção, o registro estático `modelPackages`). Candidatos nunca são "versão nova". */
export interface PackageSource {
  readonly current: (modelKey: string) => ModelPackage | null;
  readonly version: (modelKey: string, version: string) => ModelPackage | null;
}
export const STATIC_PACKAGE_SOURCE: PackageSource = { current: getModelPackage, version: getModelPackageVersion };

export interface UpdatePreview {
  readonly identityId: string;
  readonly modelKey: string;
  readonly adoptedVersion: string;
  readonly targetVersion: string;
  readonly orgRevision: { readonly id: string; readonly revision: number; readonly status: string; readonly semanticHash: string };
  readonly status: "UP_TO_DATE" | "READY" | "CONFLICTS";
  readonly customized: boolean;
  readonly conflicts: readonly MergeConflict[];
  readonly unresolved: readonly string[];
  readonly applied: readonly MergeChange[];
  readonly notices: readonly string[];
}

export interface PrepareUpdateResult extends UpdatePreview {
  readonly revision: TemplateRevision;
  readonly replayed: boolean;
  readonly provenance: { readonly status: "RECORDED" | "ALREADY_RECORDED" } | { readonly status: "FAILED"; readonly message: string };
}

interface Loaded {
  readonly identity: { readonly id: string; readonly slug: string; readonly displayName?: string };
  /** Rascunho de atualização para a versão alvo já existente (preparado antes), se houver. */
  readonly pendingUpdateDraft: TemplateRevision | null;
  readonly orgRev: TemplateRevision;
  readonly revisions: readonly TemplateRevision[];
  readonly provs: ReadonlyMap<string, ImportProvenance | null>;
  readonly prov: ImportProvenance;
  readonly modelKey: string;
  readonly adopted: ModelPackage;
  readonly target: ModelPackage;
}

const FIXED_NOTICE = "O rascunho de atualização entra no fluxo normal (leitura, prontidão, aprovação e disponibilização). A revisão publicada e o vínculo vigente não mudam.";

export class TemplateUpdateService {
  constructor(private readonly ports: TemplateWorkflowPorts, private readonly packages: PackageSource = STATIC_PACKAGE_SOURCE) {}

  async preview(ctx: WorkflowContext, input: { readonly identityId: string; readonly resolutions?: Readonly<Record<string, MergeSide>> }): Promise<UpdatePreview> {
    const l = await this.load(ctx, input.identityId);
    return this.compute(l, input.resolutions ?? {}).preview;
  }

  async prepare(ctx: WorkflowContext, input: {
    readonly identityId: string; readonly expectedOrgRevisionId: string; readonly resolutions?: Readonly<Record<string, MergeSide>>;
    readonly confirm: boolean; readonly idempotencyKey: string; readonly decision: DeclaredAuthority;
  }): Promise<PrepareUpdateResult> {
    assertHumanActor(ctx.actor);
    if (input.confirm !== true) throw new TemplateWorkflowError("CONFIRMATION_REQUIRED", "confirmação humana explícita obrigatória para preparar a atualização (nada foi criado)");
    let l = await this.load(ctx, input.identityId);
    if (l.orgRev.id !== input.expectedOrgRevisionId) l = this.orphanReplay(l, input.expectedOrgRevisionId, input.resolutions ?? {});
    const { preview, ast } = this.compute(l, input.resolutions ?? {});
    if (preview.status === "UP_TO_DATE") throw new TemplateWorkflowError("VALIDATION_FAILED", "o modelo já está na versão vigente da plataforma; não há atualização a preparar");
    if (preview.unresolved.length) {
      throw new TemplateWorkflowError("VALIDATION_FAILED", "há conflitos sem decisão: escolha, para cada um, a versão do órgão ou a da plataforma (nada foi criado)",
        preview.unresolved.map((id) => ({ code: "MERGE_CONFLICT_UNRESOLVED", path: id, message: "conflito sem decisão" })));
    }
    const pending = l.pendingUpdateDraft;
    if (pending && pending.semanticHash !== revisionSemanticHash({ ast: ast!, variableCatalogVersion: l.target.catalog.version })) {
      throw new TemplateWorkflowError("CONFLICT", `já existe um rascunho de atualização para a versão ${l.target.provenance.sourceLogicalVersion} (revisão ${pending.revision}) com outras decisões; continue nele ou conclua-o antes de preparar outro (nada foi criado)`);
    }
    const before = new Set((await this.ports.repository.listRevisions(ctx.organizationId, l.identity.id)).map((r) => r.id));
    const wf = new InstitutionalTemplatesWorkflow(this.ports);
    const revision = await wf.createDraft(ctx, { identityId: l.identity.id, ast: ast!, sourceFormat: "NATIVE", catalogVersion: l.target.catalog.version, uniqueSemanticHash: true });
    return this.finish(ctx, l, preview, revision, input, before.has(revision.id));
  }

  /**
   * P1-5: repetição do MESMO pedido depois de uma falha entre a criação do rascunho e o registro da procedência. O rascunho órfão
   * (sem procedência) passa a ser a revisão mais nova e o CAS falharia para sempre. Só é reconhecido como replay quando a revisão
   * esperada existe nesta identidade (escopo do tenant já aplicado por `load`), o órfão é RASCUNHO sem procedência e o seu hash
   * semântico é EXATAMENTE o da fusão recalculada com a revisão esperada; qualquer outra divergência continua STALE_STATE.
   */
  private orphanReplay(l: Loaded, expectedOrgRevisionId: string, resolutions: Readonly<Record<string, MergeSide>>): Loaded {
    const stale = () => new TemplateWorkflowError("STALE_STATE", "o modelo do órgão mudou desde a prévia (outra revisão foi criada); recarregue a atualização");
    const expected = l.revisions.find((r) => r.id === expectedOrgRevisionId);
    if (!expected || l.orgRev.status !== "DRAFT" || l.provs.get(l.orgRev.id) || expected.revision >= l.orgRev.revision || !isAstV2(expected.ast)) throw stale();
    const alt: Loaded = { ...l, orgRev: expected };
    const { ast } = this.compute(alt, resolutions);
    if (!ast || l.orgRev.semanticHash !== revisionSemanticHash({ ast, variableCatalogVersion: l.target.catalog.version })) throw stale();
    return alt;
  }

  private async finish(ctx: WorkflowContext, l: Loaded, preview: UpdatePreview, revision: TemplateRevision, input: { readonly idempotencyKey: string; readonly decision: DeclaredAuthority }, reused: boolean): Promise<PrepareUpdateResult> {
    const existing = await this.ports.governance!.listGovernanceDecisions(ctx.organizationId, IMPORT_PROVENANCE_SUBJECT, revision.id);
    let provenance: PrepareUpdateResult["provenance"] = { status: "ALREADY_RECORDED" };
    if (!existing.length) {
      const origin: TemplateOrigin = {
        ownership: "DERIVED", source: "TENANT_AUTHORED", original: null, declaredAuthor: null,
        lineage: { kind: "PLATFORM_PACKAGE", packageKey: l.target.modelKey, packageVersion: l.target.provenance.sourceLogicalVersion, sourceSha256: l.target.provenance.sourceSha256 },
      };
      try {
        await new TemplateGovernanceService(this.ports).recordImportProvenance(ctx, {
          revisionId: revision.id, expectedVersion: 0, confirm: true, idempotencyKey: input.idempotencyKey, decision: input.decision,
          provenance: {
            templateKey: l.target.modelKey, sourceLogicalVersion: l.target.provenance.sourceLogicalVersion, sourceSha256: l.target.provenance.sourceSha256,
            sourceFormat: "NATIVE", inventory: summarizePackageInventory(l.target), displayName: l.identity.displayName ?? l.prov.displayName ?? l.target.displayName,
            scope: l.prov.scope ?? readScope(l.target.declaredScope), origin,
          },
        });
        provenance = { status: "RECORDED" };
      } catch (err) {
        // corrida com pedido idêntico concorrente: se a procedência já está no ledger, não é falha
        const now = await this.ports.governance!.listGovernanceDecisions(ctx.organizationId, IMPORT_PROVENANCE_SUBJECT, revision.id).catch(() => []);
        const recorded = now.map(decodeImportProvenance).some((p) => p?.origin?.lineage?.kind === "PLATFORM_PACKAGE" && p.origin.lineage.packageVersion === l.target.provenance.sourceLogicalVersion);
        const message = err instanceof Error ? err.message : "falha desconhecida";
        if (recorded) {
          provenance = { status: "ALREADY_RECORDED" };
        } else {
          log.warn("template_update_provenance_failed", { organizationId: ctx.organizationId, revisionId: revision.id, correlationId: ctx.correlationId, message });
          provenance = { status: "FAILED", message };
        }
      }
    }
    log.info("template_update_prepared", {
      organizationId: ctx.organizationId, identityId: l.identity.id, revisionId: revision.id, fromRevisionId: l.orgRev.id,
      adoptedVersion: l.adopted.provenance.sourceLogicalVersion, targetVersion: l.target.provenance.sourceLogicalVersion,
      conflicts: preview.conflicts.length, provenance: provenance.status, actorUserId: ctx.actor.userId, correlationId: ctx.correlationId,
    });
    const notices = provenance.status === "FAILED"
      ? [...preview.notices, "A procedência da atualização NÃO foi registrada: repita a preparação com a mesma chave para completá-la."]
      : preview.notices;
    return { ...preview, notices, revision, replayed: reused, provenance };
  }

  private compute(l: Loaded, resolutions: Readonly<Record<string, MergeSide>>): { preview: UpdatePreview; ast: TemplateAST2 | null } {
    const base = {
      identityId: l.identity.id, modelKey: l.modelKey, adoptedVersion: l.adopted.provenance.sourceLogicalVersion, targetVersion: l.target.provenance.sourceLogicalVersion,
      orgRevision: { id: l.orgRev.id, revision: l.orgRev.revision, status: l.orgRev.status, semanticHash: l.orgRev.semanticHash },
    };
    const A = l.adopted.ast, B = l.orgRev.ast as TemplateAST2, C = l.target.ast;
    const customized = canonicalJson(A) !== canonicalJson(B);
    if (base.adoptedVersion === base.targetVersion) {
      return { preview: { ...base, status: "UP_TO_DATE", customized, conflicts: [], unresolved: [], applied: [], notices: ["O modelo já está na versão vigente da plataforma."] }, ast: null };
    }
    const m = mergeTemplates3({ base: A, org: B, platform: C, resolutions });
    const notices = [...m.notices, FIXED_NOTICE];
    if (l.adopted.catalog.version !== l.target.catalog.version) notices.push(`O catálogo de variáveis muda de ${l.adopted.catalog.version} para ${l.target.catalog.version}: variáveis usadas nas customizações precisam existir no catálogo novo (a validação do rascunho confere).`);
    return {
      preview: { ...base, status: m.conflicts.length ? "CONFLICTS" : "READY", customized, conflicts: m.conflicts, unresolved: m.unresolved, applied: m.applied, notices },
      ast: m.ast,
    };
  }

  private async load(ctx: WorkflowContext, identityId: string): Promise<Loaded> {
    if (!this.ports.governance) throw new TemplateWorkflowError("PORTS_NOT_CONFIGURED", "registro de governança do modelo não está configurado (fail-closed)");
    const identity = await this.ports.repository.getIdentity(ctx.organizationId, identityId);
    if (!identity || identity.organizationId !== ctx.organizationId) throw new TemplateWorkflowError("NOT_FOUND", "modelo não encontrado nesta organização");
    const revisions = [...(await this.ports.repository.listRevisions(ctx.organizationId, identity.id))].sort((a, b) => b.revision - a.revision);
    if (!revisions.length) throw new TemplateWorkflowError("VALIDATION_FAILED", "o modelo não tem revisões");
    const provOf = async (r: TemplateRevision): Promise<ImportProvenance | null> => {
      const list = await this.ports.governance!.listGovernanceDecisions(ctx.organizationId, IMPORT_PROVENANCE_SUBJECT, r.id);
      return list.length ? decodeImportProvenance(list[list.length - 1]) : null;
    };
    const provs = new Map<string, ImportProvenance | null>();
    for (const r of revisions) provs.set(r.id, await provOf(r));
    const withProv = revisions.find((r) => provs.get(r.id));
    if (!withProv) throw new TemplateWorkflowError("VALIDATION_FAILED", "o modelo não tem procedência registrada; não é possível compará-lo com a plataforma");
    const newest = provs.get(withProv.id)!;
    const newestLineage = newest.origin?.lineage;
    const modelKey = newestLineage?.kind === "PLATFORM_PACKAGE" ? newestLineage.packageKey : newest.templateKey;
    const target = this.packages.current(modelKey);
    if (!target) throw new TemplateWorkflowError("VALIDATION_FAILED", "o modelo não deriva de um pacote vigente da plataforma");
    const targetVersion = target.provenance.sourceLogicalVersion;
    // rascunhos de atualização já preparados para a versão alvo são o RESULTADO, não a revisão do órgão: B é a mais nova fora deles
    const first = revisions[revisions.length - 1];
    const isUpdateDraft = (r: TemplateRevision) => {
      const p = provs.get(r.id);
      // a 1ª revisão é a própria adoção (derivação/registro), nunca um rascunho de atualização
      return r.id !== first.id && r.status === "DRAFT" && p?.origin?.ownership === "DERIVED" && p.origin.lineage?.kind === "PLATFORM_PACKAGE" && p.origin.lineage.packageVersion === targetVersion;
    };
    const pendingUpdateDraft = revisions.find(isUpdateDraft) ?? null;
    const orgRev = revisions.find((r) => !isUpdateDraft(r));
    if (!orgRev) throw new TemplateWorkflowError("VALIDATION_FAILED", "não há revisão do órgão para comparar");
    const baseRev = revisions.find((r) => !isUpdateDraft(r) && provs.get(r.id));
    if (!baseRev) throw new TemplateWorkflowError("VALIDATION_FAILED", "o modelo não tem procedência registrada; não é possível compará-lo com a plataforma");
    const adoptedProv = provs.get(baseRev.id)!;
    const adoptedLineage = adoptedProv.origin?.lineage;
    const adoptedVersion = adoptedLineage?.kind === "PLATFORM_PACKAGE" ? adoptedLineage.packageVersion : adoptedProv.sourceLogicalVersion;
    const adopted = this.packages.version(modelKey, adoptedVersion);
    if (!adopted) throw new TemplateWorkflowError("VALIDATION_FAILED", `a versão adotada (${adoptedVersion}) não está disponível no servidor: a comparação de 3 vias não é possível — revise a atualização manualmente`);
    if (!isAstV2(orgRev.ast) || !isAstV2(adopted.ast) || !isAstV2(target.ast)) throw new TemplateWorkflowError("VALIDATION_FAILED", "a atualização de 3 vias só se aplica a modelos tpl-ast/2");
    return { identity, pendingUpdateDraft, orgRev, prov: adoptedProv, modelKey, adopted, target, revisions, provs };
  }
}
