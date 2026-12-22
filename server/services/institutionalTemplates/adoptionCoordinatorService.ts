/**
 * MODEL-ONBOARDING-FAST-01 — ADOÇÃO COORDENADA de modelos da plataforma pelo órgão (Services Layer).
 *
 * Reutiliza, sem atalhos, os mecanismos existentes: plano (`TemplateAdoptionService.plan`), preparação (`deriveBatch` → DRAFT + procedência),
 * disponibilização (`InstitutionalTemplatesWorkflow.makeAvailable`: aprovação e publicação como DOIS atos distintos, com prontidão recalculada) e
 * vínculo (`setBinding`, escopo EXATO declarado pelo pacote). Nada é publicado/vinculado sem o efeito ter sido pedido e autorizado (o router
 * confere papel/política por efeito ANTES de chamar este serviço).
 *
 * Invariantes:
 *  - só pacotes da elegibilidade de DISTRIBUIÇÃO (fonte única); candidatos nunca;
 *  - pré-visualização SOMENTE LEITURA com digest estável do conjunto exato + estado observado + política: o comando recusa (STALE) se divergir;
 *  - nunca substitui nem desativa vínculo existente (vínculo de outro modelo/revisão no mesmo escopo ⇒ CONFLICT, ação separada);
 *  - modelo personalizado, atualização disponível, identidade ambígua ou slug ocupado por modelo próprio ⇒ CONFLICT (fluxos governados existentes);
 *  - falha por item não desfaz nem interrompe os demais; estado parcial é seguro e explicado (ex.: APROVADO aguardando prontidão);
 *  - idempotência do comando no ledger `idempotency_keys` (mesmo payload ⇒ resposta anterior; payload diferente ⇒ CONFLICT) e sub-chaves
 *    determinísticas por item/etapa (deriva, disponibilização), convergentes sob concorrência.
 */
import { createHash } from "node:crypto";
import { canonicalJson, sha256Hex } from "../../domain/canonicalJson";
import { sameScope, type BindingScope } from "../../domain/institutionalTemplates/binding";
import { DISTRIBUTION_ELIGIBILITY_VERSION } from "../../domain/institutionalTemplates/distributionEligibility";
import { readScope, validateExplicitScope } from "../../domain/institutionalTemplates/governance/scopeDimensions";
import type { TemplateDocumentKind } from "../../domain/institutionalTemplates";
import type { AdoptionPlanItem } from "../../domain/institutionalTemplates/adoptionPlan";
import { runWithIdempotency } from "../idempotencyService";
import { serviceLogger } from "../observabilityService";
import { MAX_BATCH_ITEMS, TemplateAdoptionService } from "./adoptionService";
import { TemplateWorkflowError } from "./errors";
import { TemplateGovernanceService, type DeclaredAuthority } from "./governanceService";
import { STATIC_PACKAGE_SOURCE, distributableOf, type PackageSource } from "./modelPackages";
import type { TemplateWorkflowPorts, WorkflowContext } from "./ports";
import { InstitutionalTemplatesWorkflow } from "./workflowService";

const log = serviceLogger("templateAdoptionCoordinator");

export const ADOPTION_COMMAND_VERSION = "adopt-coordinated/1";

export interface CoordinatedEffects {
  /** Disponibilizar para elaboração (aprovar + publicar pelo workflow; dois atos distintos). */
  readonly makeAvailable: boolean;
  /** Fixar a revisão PUBLICADA no escopo EXATO declarado pelo pacote (nunca substitui vínculo existente). */
  readonly bind: boolean;
}

export type CoordinatedItemState =
  | "NOT_PREPARED" | "DRAFT_PREPARED" | "APPROVED_PENDING" | "PUBLISHED_UNBOUND" | "ACTIVE"
  | "UPDATE_AVAILABLE" | "CUSTOMIZED" | "IDENTITY_CONFLICT";

export interface CoordinatedPreviewItem {
  readonly modelKey: string;
  readonly displayName: string;
  readonly documentKind: string;
  readonly version: string;
  readonly semanticHash: string;
  readonly declaredScope: Readonly<Record<string, string>>;
  readonly legalReviewStatus: string;
  readonly recommendation: AdoptionPlanItem["recommendation"] | null;
  readonly state: CoordinatedItemState;
  readonly identityId: string | null;
  readonly revision: { readonly id: string; readonly revision: number; readonly status: string; readonly semanticHash: string } | null;
  readonly binding: { readonly exactActiveId: string | null; readonly otherActiveInScopeId: string | null; readonly scopeIssues: readonly string[] };
  /** Efeitos que o comando PRATICARIA com as opções pedidas (o que não consta não será feito). */
  readonly plannedEffects: readonly ("PREPARE" | "MAKE_AVAILABLE" | "BIND")[];
  /** Por que um efeito pedido não será feito (ação legítima separada indicada). */
  readonly blockers: readonly { readonly code: string; readonly message: string }[];
}

export interface CoordinatedPreview {
  readonly version: typeof ADOPTION_COMMAND_VERSION;
  readonly eligibilityVersion: string;
  readonly effects: CoordinatedEffects;
  readonly policy: { readonly kind: string; readonly version: number; readonly decisionId: string | null; readonly legalEvidence: string; readonly approveMinRole: string; readonly publishMinRole: string; readonly malformed: boolean };
  readonly items: readonly CoordinatedPreviewItem[];
  /** SHA-256 do conjunto exato + estado observado + política + efeitos (a confirmação precisa corresponder ao que foi exibido). */
  readonly digest: string;
}

export type CoordinatedItemOutcome =
  | "READY_BOUND" | "ALREADY_ACTIVE" | "PREPARED" | "AVAILABLE_UNBOUND" | "APPROVED_PENDING"
  | "CONFLICT" | "BLOCKED" | "FAILED_RETRYABLE";

export interface CoordinatedItemResult {
  readonly modelKey: string;
  readonly outcome: CoordinatedItemOutcome;
  readonly identityId: string | null;
  readonly revisionId: string | null;
  readonly revisionStatus: string | null;
  readonly bindingId: string | null;
  /** Efeitos efetivamente praticados (ou reconhecidos como já praticados) neste comando. */
  readonly performed: readonly ("PREPARED" | "PREPARE_REPLAYED" | "APPROVED_AND_PUBLISHED" | "BOUND")[];
  readonly message: string;
  readonly code?: string;
}

export interface CoordinatedAdoptionResult {
  readonly digest: string;
  readonly items: readonly CoordinatedItemResult[];
  readonly replayed: boolean;
}

const subKey = (base: string, modelKey: string, step: "p" | "a"): string =>
  `${base}:${createHash("sha256").update(modelKey).digest("hex").slice(0, 16)}:${step}`;

const errCode = (e: unknown): string => (e instanceof TemplateWorkflowError ? e.code : "INTERNAL");
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : "falha desconhecida");

export class TemplateAdoptionCoordinator {
  constructor(private readonly ports: TemplateWorkflowPorts, private readonly packages: PackageSource = STATIC_PACKAGE_SOURCE) {}

  /** SOMENTE LEITURA. Tenant-scoped. `modelKeys` precisa ser subconjunto da elegibilidade de distribuição. */
  async preview(ctx: WorkflowContext, input: { readonly modelKeys: readonly string[]; readonly effects: CoordinatedEffects }): Promise<CoordinatedPreview> {
    const keys = [...new Set(input.modelKeys)].sort();
    if (keys.length === 0 || keys.length > MAX_BATCH_ITEMS || keys.length !== input.modelKeys.length) {
      throw new TemplateWorkflowError("VALIDATION_FAILED", `informe de 1 a ${MAX_BATCH_ITEMS} modelos, sem repetição`);
    }
    const distributable = new Map(distributableOf(this.packages).map((p) => [p.modelKey, p]));
    for (const k of keys) {
      if (!distributable.has(k)) throw new TemplateWorkflowError("VALIDATION_FAILED", "modelo fora da distribuição da plataforma (candidatos não são oferecidos)");
    }
    const effects: CoordinatedEffects = { makeAvailable: input.effects.makeAvailable === true, bind: input.effects.bind === true };
    const plan = new Map((await new TemplateAdoptionService(this.ports, this.packages).plan(ctx)).map((i) => [i.package.modelKey, i]));
    const effective = await new TemplateGovernanceService(this.ports).getTemplatePolicy(ctx);
    const policy = {
      kind: effective.kind, version: effective.version, decisionId: effective.decisionId, legalEvidence: effective.policy.legalEvidence,
      approveMinRole: effective.policy.approveMinRole, publishMinRole: effective.policy.publishMinRole, malformed: effective.malformed,
    };
    const items: CoordinatedPreviewItem[] = [];
    for (const k of keys) {
      const pkg = distributable.get(k)!;
      const p = plan.get(k)!;
      const kind = pkg.documentKind as TemplateDocumentKind;
      const scope = readScope(pkg.declaredScope) as BindingScope;
      const scopeIssues = validateExplicitScope(kind, scope).map((i) => i.message);
      const blockers: { code: string; message: string }[] = [];
      let state: CoordinatedItemState;
      let identityId: string | null = null;
      let revision: CoordinatedPreviewItem["revision"] = null;
      const adopted = p.adopted;
      if (p.state === "NOT_ADOPTED") {
        const taken = await this.ports.repository.findIdentityBySlug(ctx.organizationId, kind, pkg.slug);
        state = taken ? "IDENTITY_CONFLICT" : "NOT_PREPARED";
        if (taken) blockers.push({ code: "SLUG_TAKEN", message: "já existe um modelo do órgão com este identificador que não é derivado deste pacote: nada será alterado (use \"Usar meu modelo\" ou escolha outro identificador no catálogo)" });
      } else if (p.state === "UPDATE_AVAILABLE") {
        state = "UPDATE_AVAILABLE";
        blockers.push({ code: "UPDATE_FLOW", message: "o órgão já adotou outra versão deste modelo: a atualização segue o fluxo próprio (prévia de 3 vias), nunca a adoção rápida" });
      } else if (adopted.length !== 1) {
        state = "IDENTITY_CONFLICT";
        blockers.push({ code: "AMBIGUOUS_IDENTITY", message: "mais de um modelo do órgão deriva deste pacote: escolha no catálogo qual usar (nada será alterado)" });
      } else if (adopted[0].customization !== "NOT_CUSTOMIZED" || !adopted[0].latestRevision) {
        state = "CUSTOMIZED"; identityId = adopted[0].identityId;
        blockers.push({ code: "CUSTOMIZED", message: "o modelo do órgão tem alterações próprias ou origem não verificável: a adoção rápida não o toca (revise-o no catálogo)" });
      } else {
        const a = adopted[0];
        identityId = a.identityId;
        revision = a.latestRevision ? { id: a.latestRevision.id, revision: a.latestRevision.revision, status: a.latestRevision.status, semanticHash: a.latestRevision.semanticHash } : null;
        state = revision?.status === "DRAFT" ? "DRAFT_PREPARED" : revision?.status === "APPROVED" ? "APPROVED_PENDING" : revision?.status === "PUBLISHED" ? "PUBLISHED_UNBOUND" : "CUSTOMIZED";
        if (state === "CUSTOMIZED") blockers.push({ code: "REVISION_STATE", message: `a revisão do órgão está em ${revision?.status ?? "estado desconhecido"}: a adoção rápida não a altera` });
      }
      // Vínculos ativos do tipo: exato (mesma identidade, revisão e escopo) ou outro no MESMO escopo exato (nunca substituído aqui).
      let exactActiveId: string | null = null;
      let otherActiveInScopeId: string | null = null;
      const active = (await this.ports.repository.listBindings(ctx.organizationId, { documentKind: kind, activeOnly: true })).filter((b) => sameScope(b.scope, scope));
      for (const b of active) {
        if (identityId && revision && b.identityId === identityId && b.pinnedRevisionId === revision.id) exactActiveId = b.id;
        else otherActiveInScopeId ??= b.id;
      }
      if (state === "PUBLISHED_UNBOUND" && exactActiveId) state = "ACTIVE";
      const planned: ("PREPARE" | "MAKE_AVAILABLE" | "BIND")[] = [];
      const fastPath = state === "NOT_PREPARED" || state === "DRAFT_PREPARED" || state === "APPROVED_PENDING" || state === "PUBLISHED_UNBOUND";
      if (fastPath) {
        if (state === "NOT_PREPARED") planned.push("PREPARE");
        if (effects.makeAvailable && state !== "PUBLISHED_UNBOUND") planned.push("MAKE_AVAILABLE");
        if (!effects.makeAvailable && state !== "PUBLISHED_UNBOUND" && effects.bind) {
          blockers.push({ code: "NOT_AVAILABLE", message: "vincular exige o modelo disponível (publicado): marque também \"Disponibilizar para elaboração\"" });
        }
        const willBePublished = state === "PUBLISHED_UNBOUND" || effects.makeAvailable;
        if (effects.bind && willBePublished) {
          if (scopeIssues.length) blockers.push({ code: "SCOPE_INVALID", message: `escopo declarado do pacote não é vinculável: ${scopeIssues.join("; ")}` });
          else if (otherActiveInScopeId) blockers.push({ code: "BINDING_CONFLICT", message: "já há outro modelo vinculado neste mesmo escopo: o vínculo existente é preservado; a troca é uma ação própria no catálogo" });
          else planned.push("BIND");
        }
        if (effects.makeAvailable && policy.legalEvidence === "REQUIRED") {
          blockers.push({ code: "LEGAL_EVIDENCE_REQUIRED", message: "a política do órgão exige evidência jurídica prévia: sem ela registrada, a publicação é bloqueada pela prontidão e o modelo fica APROVADO pendente (nenhuma evidência é presumida)" });
        }
      }
      items.push({
        modelKey: k, displayName: pkg.displayName, documentKind: pkg.documentKind, version: p.package.version, semanticHash: p.package.semanticHash,
        declaredScope: p.package.declaredScope, legalReviewStatus: p.package.legalReviewStatus, recommendation: p.recommendation ?? null,
        state, identityId, revision, binding: { exactActiveId, otherActiveInScopeId, scopeIssues }, plannedEffects: planned, blockers,
      });
    }
    const digest = sha256Hex(canonicalJson({
      v: ADOPTION_COMMAND_VERSION, eligibility: DISTRIBUTION_ELIGIBILITY_VERSION, org: ctx.organizationId, effects, policy,
      items: items.map((i) => ({ k: i.modelKey, v: i.version, h: i.semanticHash, s: i.declaredScope, st: i.state, id: i.identityId, rev: i.revision, b: i.binding, pe: i.plannedEffects, bl: i.blockers.map((x) => x.code) })),
    } as never));
    return { version: ADOPTION_COMMAND_VERSION, eligibilityVersion: DISTRIBUTION_ELIGIBILITY_VERSION, effects, policy, items, digest };
  }

  /**
   * COMANDO: pratica SOMENTE os efeitos planejados na pré-visualização confirmada (digest). As autorizações por efeito (papel real, política e
   * flag) são conferidas pelo router ANTES desta chamada; aqui as guardas do workflow continuam valendo (CAS, prontidão, escopo, confirmação).
   */
  async adopt(ctx: WorkflowContext, input: {
    readonly modelKeys: readonly string[]; readonly effects: CoordinatedEffects; readonly expectedDigest: string; readonly confirm: boolean;
    readonly idempotencyKey: string; readonly decisions: { readonly prepare: DeclaredAuthority; readonly available: DeclaredAuthority | null };
  }): Promise<CoordinatedAdoptionResult> {
    if (input.confirm !== true) throw new TemplateWorkflowError("CONFIRMATION_REQUIRED", "confirmação humana explícita obrigatória para adotar os modelos (nada foi alterado)");
    if (ctx.actor.kind !== "human") throw new TemplateWorkflowError("VALIDATION_FAILED", "a adoção exige ator humano autenticado");
    if (input.effects.makeAvailable && !input.decisions.available) throw new TemplateWorkflowError("VALIDATION_FAILED", "disponibilizar exige a autoria da decisão (nada foi alterado)");
    const keys = [...new Set(input.modelKeys)].sort();
    const payloadHash = sha256Hex(canonicalJson({ v: ADOPTION_COMMAND_VERSION, keys, effects: input.effects, digest: input.expectedDigest } as never));
    const { result, replayed } = await runWithIdempotency({
      key: `tpl-adopt:${input.idempotencyKey}`, userId: ctx.actor.userId, organizationId: ctx.organizationId, operation: "institutionalTemplates.adoptCoordinated", payloadHash,
    }, async () => {
      const preview = await this.preview(ctx, { modelKeys: keys, effects: input.effects });
      if (preview.digest !== input.expectedDigest) {
        throw new TemplateWorkflowError("CONFLICT", "STALE_SELECTION: o estado dos modelos, vínculos ou a política mudou desde a pré-visualização; revise e confirme de novo (nada foi alterado)");
      }
      const out: CoordinatedItemResult[] = [];
      for (const item of preview.items) out.push(await this.runItem(ctx, item, input));
      log.info("template_adoption_coordinated", {
        organizationId: ctx.organizationId, actorUserId: ctx.actor.userId, correlationId: ctx.correlationId, digest: preview.digest,
        effects: input.effects, items: out.map((r) => ({ modelKey: r.modelKey, outcome: r.outcome, revisionId: r.revisionId, bindingId: r.bindingId, code: r.code ?? null })),
      });
      return { digest: preview.digest, items: out };
    });
    return { ...result, replayed };
  }

  private async runItem(ctx: WorkflowContext, item: CoordinatedPreviewItem, input: Parameters<TemplateAdoptionCoordinator["adopt"]>[1]): Promise<CoordinatedItemResult> {
    const base = { modelKey: item.modelKey, identityId: item.identityId, revisionId: item.revision?.id ?? null, revisionStatus: item.revision?.status ?? null, bindingId: item.binding.exactActiveId };
    if (item.state === "ACTIVE") return { ...base, outcome: "ALREADY_ACTIVE", performed: [], message: "já disponível e vinculado no escopo exato: nada a fazer" };
    if (item.plannedEffects.length === 0) {
      const b = item.blockers[0];
      const conflict = ["UPDATE_AVAILABLE", "CUSTOMIZED", "IDENTITY_CONFLICT"].includes(item.state) || b?.code === "BINDING_CONFLICT";
      return { ...base, outcome: conflict ? "CONFLICT" : item.state === "PUBLISHED_UNBOUND" ? "AVAILABLE_UNBOUND" : "BLOCKED", performed: [], code: b?.code, message: b?.message ?? "nenhum efeito pedido para este modelo" };
    }
    const performed: CoordinatedItemResult["performed"][number][] = [];
    const wf = new InstitutionalTemplatesWorkflow(this.ports);
    let identityId = item.identityId;
    let revisionId = item.revision?.id ?? null;
    let status = item.revision?.status ?? null;
    // (a) PREPARAR — mesma rotina do lote (deriva DRAFT + procedência; idempotente por item).
    if (item.plannedEffects.includes("PREPARE")) {
      const [r] = await new TemplateAdoptionService(this.ports, this.packages).deriveBatch(ctx, {
        modelKeys: [item.modelKey], confirm: true, idempotencyKey: subKey(input.idempotencyKey, item.modelKey, "p"), decision: input.decisions.prepare,
      });
      if (!r || (r.status !== "DERIVED" && r.status !== "REPLAYED")) {
        const code = r && "code" in r ? r.code : "PREPARE_FAILED";
        return { ...base, outcome: code === "CONFLICT" ? "CONFLICT" : "FAILED_RETRYABLE", performed, code, message: r && "message" in r ? r.message : "não foi possível preparar o modelo" };
      }
      identityId = r.identity.id; revisionId = r.revision.id; status = r.revision.status;
      performed.push(r.status === "DERIVED" ? "PREPARED" : "PREPARE_REPLAYED");
      if (r.provenance.status === "FAILED") {
        return { ...base, identityId, revisionId, revisionStatus: status, outcome: "FAILED_RETRYABLE", performed, code: "PROVENANCE_FAILED", message: "rascunho criado, mas a procedência não foi registrada (nada foi disponibilizado): conclua pela opção «Preparar como rascunho» da configuração assistida, com o mesmo usuário, e depois disponibilize no catálogo" };
      }
    }
    // (b) DISPONIBILIZAR — workflow canônico (aprovação + publicação como atos distintos; prontidão recalculada; nunca forçado).
    if (item.plannedEffects.includes("MAKE_AVAILABLE") && revisionId && (status === "DRAFT" || status === "APPROVED")) {
      try {
        const r = await wf.makeAvailable(ctx, { revisionId, expectedStatus: status, confirm: true, idempotencyKey: subKey(input.idempotencyKey, item.modelKey, "a"), decision: input.decisions.available! });
        status = r.revision.status; performed.push("APPROVED_AND_PUBLISHED");
      } catch (e) {
        const rev = await this.ports.repository.getRevision(ctx.organizationId, revisionId).catch(() => null);
        const now = rev?.status ?? status;
        const blocked = errCode(e) === "PUBLICATION_BLOCKED" || errCode(e) === "READINESS_UNAVAILABLE";
        return { ...base, identityId, revisionId, revisionStatus: now, outcome: now === "APPROVED" ? "APPROVED_PENDING" : blocked ? "BLOCKED" : "FAILED_RETRYABLE", performed, code: errCode(e),
          message: now === "APPROVED" ? `aprovado, mas a publicação não ocorreu: ${errMsg(e)} (estado seguro; conclua no catálogo quando a pendência for resolvida)` : errMsg(e) };
      }
    }
    // (c) VINCULAR — só revisão PUBLICADA, escopo exato do pacote, sem substituir vínculo existente.
    if (item.plannedEffects.includes("BIND") && identityId && revisionId && status === "PUBLISHED") {
      const kind = item.documentKind as TemplateDocumentKind;
      const scope = readScope(item.declaredScope) as BindingScope;
      const inScope = async () => (await this.ports.repository.listBindings(ctx.organizationId, { documentKind: kind, activeOnly: true })).filter((b) => sameScope(b.scope, scope));
      const before = await inScope();
      const exact = before.find((b) => b.identityId === identityId && b.pinnedRevisionId === revisionId);
      if (exact) return { ...base, identityId, revisionId, revisionStatus: status, bindingId: exact.id, outcome: "READY_BOUND", performed, message: "disponível e vinculado no escopo exato" };
      if (before.length > 0) return { ...base, identityId, revisionId, revisionStatus: status, outcome: "CONFLICT", performed, code: "BINDING_CONFLICT", message: "outro modelo foi vinculado neste escopo: o vínculo existente foi preservado; o modelo está disponível sem vínculo" };
      try {
        const b = await wf.setBinding(ctx, { documentKind: kind, scope, identityId, pinnedRevisionId: revisionId, confirm: true });
        performed.push("BOUND");
        const res = await wf.resolveBinding(ctx, { documentKind: kind, scope });
        const resolved = res.status === "RESOLVED" && res.revision.id === revisionId;
        return { ...base, identityId, revisionId, revisionStatus: status, bindingId: b.id, outcome: resolved ? "READY_BOUND" : "FAILED_RETRYABLE", performed, ...(resolved ? {} : { code: "RESOLUTION_MISMATCH" }),
          message: resolved ? "disponível e vinculado no escopo exato (o motor resolve esta revisão)" : "vínculo criado, mas a resolução não confirmou a revisão: verifique no catálogo" };
      } catch (e) {
        const after = await inScope().catch(() => []);
        const nowExact = after.find((b) => b.identityId === identityId && b.pinnedRevisionId === revisionId);
        if (nowExact) return { ...base, identityId, revisionId, revisionStatus: status, bindingId: nowExact.id, outcome: "READY_BOUND", performed, message: "disponível e vinculado no escopo exato (vínculo concorrente equivalente reconhecido)" };
        return { ...base, identityId, revisionId, revisionStatus: status, outcome: errCode(e) === "BINDING_AMBIGUOUS" ? "CONFLICT" : "FAILED_RETRYABLE", performed, code: errCode(e), message: errMsg(e) };
      }
    }
    const pendingBind = item.blockers.find((b) => b.code === "BINDING_CONFLICT" || b.code === "SCOPE_INVALID");
    if (status === "PUBLISHED") return { ...base, identityId, revisionId, revisionStatus: status, outcome: "AVAILABLE_UNBOUND", performed, ...(pendingBind ? { code: pendingBind.code } : {}), message: pendingBind?.message ?? "disponível para elaboração, sem vínculo (vincular é uma ação separada)" };
    if (status === "APPROVED") return { ...base, identityId, revisionId, revisionStatus: status, outcome: "APPROVED_PENDING", performed, message: "aprovado; a publicação está pendente" };
    return { ...base, identityId, revisionId, revisionStatus: status, outcome: "PREPARED", performed, message: "rascunho preparado: ainda NÃO disponível para elaboração (disponibilizar é uma decisão separada)" };
  }
}
