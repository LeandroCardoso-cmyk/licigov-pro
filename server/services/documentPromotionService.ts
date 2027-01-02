/**
 * C.4B.1 — Document Promotion Service (EMISSÃO OFICIAL GOVERNADA do Processo Licitatório).
 *
 * Promove o conteúdo ATUAL do rascunho operacional (`generated_documents`) a uma VERSÃO IMUTÁVEL
 * `emitido` em `official_documents`: a versão consolidada que INSTRUI o processo (ex.: o TR emitido que o Edital fixa).
 *
 * LICIGOV-FAST (segregação PROPORCIONAL) — emitir uma versão preparatória NÃO é aprovação jurídica, autorização
 * institucional de publicação nem publicação externa. Por isso a emissão NÃO aplica a regra de aprovação (autor ≠
 * aprovador) nem exige um terceiro servidor: quem elaborou/revisou e tem competência operacional (manager com
 * membership real) conclui a sua versão. A autoria original, o último editor substantivo e o emissor ficam registrados
 * (metadata da versão + ledger de edições), sem substituir identidades. Atos que exigem independência continuam nos
 * seus caminhos próprios: aprovação versionada (`documentReviewService`, autor ≠ aprovador), decisões institucionais
 * (`institutional_decisions`), parecer jurídico, ratificação e publicação. Decisão HUMANA governada:
 *   - ator humano identificado (IA/sistema nunca emite) com autoria do rascunho rastreável;
 *   - papel mínimo institucional (manager) via RBAC canônico + membership REAL relida da fonte autoritativa;
 *   - hash de conteúdo determinístico + concorrência otimista (expectedContentHash);
 *   - replay-safe idempotente (mesma chave+conteúdo → replay, sem nova versão; chave+conteúdo
 *     diferente → CONFLICT; concorrência → uma única emissão) reusando o idempotencyService;
 *   - COMMIT ATÔMICO: versão oficial `emitido` (append-only, GET_LOCK por linhagem) + ledger imutável
 *     `official_document_promotions` + marcação da idempotency key COMPLETED, numa ÚNICA transação.
 *
 * PROMPT 15.2 — o DFD também é emitível pelo MESMO pipeline (Licitação e Contratação Direta): sem motor próprio, sem exigir
 * parâmetros de ETP/TR e sem depender de ato futuro (a ratificação da Direta não é pré-condição de documento preparatório).
 * DFD importado só vira oficial por este ato humano explícito, datado do instante da emissão (nunca retroativo); a origem
 * importada fica registrada na metadata. O snapshot `gerado` produzido pela C.4A NÃO é oficial —
 * só `emitido` é. Editar o rascunho depois NÃO altera a versão emitida (imutável): nova promoção cria
 * nova versão. A cognição/carregamento roda FORA da transação.
 */
import { TR_PARAMS_DIGEST_RE } from "../domain/trStructuredParams";
import { createHash } from "crypto";
import { TRPCError } from "@trpc/server";
import { getDb } from "../db/connection";
import { runTransactionWithDeadlockRetry } from "./transactionDeadlockRetry";
import { draftDescendsFromImport, getGeneratedDocumentByKind, getProcess, listIntelligentItems, lockActiveProcessTx, lockedFictitiousPriceItemCount, type ProcurementExecutor } from "../db/procurement";
import { TECHNICAL_PIECE_PINS, pieceEmissionIssues, technicalPiecePins, type TechnicalPiecePin } from "../domain/technicalPieces";
import { getDefinitionDocumentState } from "./definitionDocumentService";
import { listTechnicalPieces } from "./technicalPieceService";
import { listProcurementItems } from "../db/procurementItems";
import { resolveProcurementContext } from "./canonicalContextService";
import { demonstrativePricesAllowed, fictitiousPriceBlocker } from "./priceGovernanceService";
import { countOfficialPromotions, insertOfficialPromotion, getLatestOfficialPromotion } from "../db/officialDocumentPromotions";
import { createDocument } from "./officialDocumentLifecycleService";
import { checkIdempotency, saveIdempotencyResult, failIdempotencyKey } from "./idempotencyService";
import { orgRoleMeets } from "./documentWorkflowService";
import { requireInstitutionalAuthority } from "./institutionalAuthorityService";
import { draftContentHash } from "../domain/generatedDocument";
import { snapshotInstitutionalIdentity } from "./institutionalIdentityService";
import type { OrgRole } from "../../drizzle/schema";
import { getLatestEmittedByOrigin, getOfficialDocument } from "../db/officialDocuments";
import { getManifest } from "../db/institutionalTemplates";
import { getOrganizationMemberNames } from "../db/organizations";
import { getAuthoringSourceState, getEditalSourceState } from "./procurementProcessService";
import { emissionBlockers, lineDiffStats, type EmissionBlocker } from "../domain/emissionPreconditions";
import type { PromotionTemplateIssuanceHook } from "./institutionalTemplates/templateCompositionService";

const PROMOTE_OP = "procurement.document.promote";
const BUSINESS_DOMAIN = "processo_licitatorio" as const;

/**
 * PROMPT 15.1 / Frente L — sujeito JÁ VALIDADO na fronteira (`requireContractingSubject`): domínio REAL da emissão e
 * identificação do processo. Ausente ⇒ comportamento anterior, idêntico (Processo Licitatório via `getProcess`). Na Contratação
 * Direta só DFD/ETP/TR existem (o Edital é recusado na fronteira) e a emissão de documento preparatório NÃO é autorização,
 * ratificação nem publicação da contratação.
 */
export interface EmissionSubject {
  readonly businessDomain: "processo_licitatorio" | "contratacao_direta";
  readonly processNumber: string;
  readonly object: string;
}
const domainOf = (subject: EmissionSubject | undefined): EmissionSubject["businessDomain"] => subject?.businessDomain ?? BUSINESS_DOMAIN;
/** Papel mínimo para EMITIR (autoridade institucional) — mesma exigência de aprovação da C.2B. */
const MIN_EMIT_ROLE: OrgRole = "manager";

/** DOC-MODELS — Relatório de Pesquisa de Preços e Projeto Básico pelo MESMO pipeline de emissão (rascunho → versão imutável `emitido`). */
export type PromotableKind = "dfd" | "etp" | "tr" | "edital" | "pesquisa_precos" | "projeto_basico";
const PROMOTABLE_KINDS: readonly PromotableKind[] = ["dfd", "etp", "tr", "edital", "pesquisa_precos", "projeto_basico"];

/** Marcador gravado pela importação documental (`documentIntakeService`/`importDFD`). */
const IMPORTED_SOURCE = "origem:import";

/**
 * Emissão preparatória: só pessoa autenticada identificada (id inteiro positivo). IA/sistema nunca emite. Diferente da regra de
 * APROVAÇÃO (`assertInstitutionalDecisionRules`, autor ≠ aprovador), que continua valendo onde há aprovação institucional.
 */
export function assertPreparatoryEmissionActor(actorUserId: number): void {
  if (!Number.isInteger(actorUserId) || actorUserId <= 0) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Emissão exige uma pessoa autenticada identificada — IA/sistema não emite." });
  }
}

/** Hash determinístico do conteúdo do rascunho (integridade da versão emitida) — primitive ÚNICA,
 *  definida no domínio e re-exportada aqui para compatibilidade dos imports existentes. */
export { draftContentHash };

function payloadHashOf(p: { organizationId: number; processId: string; kind: string; contentHash: string }): string {
  return createHash("sha256")
    .update(JSON.stringify({ op: PROMOTE_OP, o: p.organizationId, p: p.processId, k: p.kind, h: p.contentHash }))
    .digest("hex");
}

/**
 * Barreira de TESTE (interleavings determinísticos, smoke MySQL): `after_preconditions` = pré-condições aprovadas, antes da
 * transação; `after_source_locks` = dentro da transação, com as fontes de preço travadas. Nunca configurada em produção.
 */
export type EmissionHookPhase = "after_preconditions" | "after_source_locks";
let emissionHook: ((phase: EmissionHookPhase) => Promise<void>) | null = null;
export function __setEmissionHookForTests(fn: typeof emissionHook): void { emissionHook = fn; }

/**
 * M8 (política de 20/10/2026) — itens do documento cuja referência de preço deriva de cotação fictícia, lidos das
 * FONTES (mesma decisão do contexto canônico/legado da autoria). Sem cotação fictícia aprovada ⇒ 0 sem leituras extras;
 * homologação sintética autorizada no backend ⇒ 0.
 */
async function fictitiousPriceItemCount(organizationId: number, processId: string): Promise<number> {
  const approved = (await listIntelligentItems(processId, organizationId)).filter((i) => i.status === "aprovado");
  const blocked = approved.filter(await fictitiousPriceBlocker(organizationId, approved));
  if (blocked.length === 0) return 0;
  // Mesmo gate dos documentos: Itens da contratação ativos ⇒ só conta o que está VINCULADO a eles (canônico).
  const canonical = (await listProcurementItems(organizationId, processId)).some((i) => i.status === "active");
  if (!canonical) return blocked.length;
  const ctx = await resolveProcurementContext({ organizationId, processId });
  return ctx.items.filter((i) => i.priceContext.priceBlockedReason === "FICTITIOUS_SOURCE").length;
}

/**
 * PORT-04 — Edital de obra: o documento que define o objeto é o Projeto Básico. Só conta o Projeto Básico EMITIDO que a própria minuta do Edital
 * referencia como oficial (registro de composição M1 do rascunho); a existência de um Projeto Básico qualquer no processo não dispensa o TR.
 */
async function emittedProjetoBasicoOf(organizationId: number, domain: EmissionSubject["businessDomain"], processId: string, draftSources: readonly string[] | null | undefined) {
  const pb = await getLatestEmittedByOrigin(organizationId, domain, processId, "projeto_basico");
  return pb && (await draftReferences(organizationId, draftSources)).includes(pb.id) ? pb : null;
}
/** Documentos oficiais fixados na composição (M1) da minuta que se vai emitir: a já lida, nunca uma releitura que outra pessoa pode ter recomposto. */
async function draftReferences(organizationId: number, draftSources: readonly string[] | null | undefined): Promise<string[]> {
  const m1Id = draftSources?.find((s) => s.startsWith("tpl-m1:"))?.slice("tpl-m1:".length);
  const m1 = m1Id ? (await getManifest(organizationId, m1Id))?.manifest : null;
  return m1?.officialDocRefs.map((r) => r.documentId) ?? [];
}

/** Texto do Projeto Básico oficial que a minuta do Edital traz no Anexo I, quando é esse o caso. */
async function editalProjetoBasicoContent(organizationId: number, draftSources: readonly string[] | null | undefined): Promise<string | undefined> {
  const docs = await Promise.all((await draftReferences(organizationId, draftSources)).map((id) => getOfficialDocument(id, organizationId)));
  return docs.find((d) => d?.documentType === "projeto_basico")?.content;
}

/**
 * PB-DOC-JOURNEY-01 — divergências entre as peças técnicas registradas e o que se vai emitir na Licitação: o próprio Projeto Básico ou o Edital cujo Anexo I
 * é um Projeto Básico já emitido. Peça trocada, retirada ou com ART/RRT corrigida depois dele não vira um pacote oficial novo que contradiz o registro.
 */
async function pieceIssuesOf(p: { readonly organizationId: number; readonly processId: string; readonly kind: PromotableKind; readonly content: string; readonly draftSources: readonly string[] | null | undefined }, exec?: ProcurementExecutor): Promise<string[]> {
  if (p.kind !== "projeto_basico" && p.kind !== "edital") return [];
  const content = p.kind === "edital" ? await editalProjetoBasicoContent(p.organizationId, p.draftSources) : p.content;
  return content === undefined ? [] : pieceEmissionIssues(content, await listTechnicalPieces(p.organizationId, p.processId, exec), { onlyCited: p.kind === "edital" });
}

/**
 * R9 / SEM-057 — reúne as entradas das pré-condições semânticas da emissão (leituras tenant-scoped, sem efeito).
 */
async function resolveEmissionPreconditions(params: {
  organizationId: number; processId: string; kind: PromotableKind; content: string; contentHash: string; draftSources: readonly string[] | null | undefined; subject?: EmissionSubject;
}): Promise<{ blockers: EmissionBlocker[]; lastEmittedContent: string | null }> {
  const domain = domainOf(params.subject);
  const object = params.subject ? params.subject.object : ((await getProcess(params.processId, params.organizationId))?.object ?? "");
  const [source, lastPromotion, lastEmitted, trEmitted, fictitiousItems] = await Promise.all([
    params.kind === "edital"
      ? getEditalSourceState({ organizationId: params.organizationId, processId: params.processId, object })
      // PROMPT 15.2 — o DFD é a raiz da cadeia: nenhum documento a montante cuja mudança o invalide.
      // DOC-MODELS — Pesquisa de Preços e Projeto Básico só nascem pelo motor de templates: a defasagem das fontes é verificada pela
      // REVALIDAÇÃO CANÔNICA do hook de emissão (`templateIssuance`), não pelo digest de autoria legado do ETP/TR.
      : params.kind === "dfd" || params.kind === "pesquisa_precos" || params.kind === "projeto_basico"
        ? Promise.resolve({ state: "current" as const, changedSources: [] as Array<{ key: string; label: string }> })
        : getAuthoringSourceState({ organizationId: params.organizationId, processId: params.processId, kind: params.kind, object }),
    getLatestOfficialPromotion(params.organizationId, params.processId, params.kind),
    getLatestEmittedByOrigin(params.organizationId, domain, params.processId, params.kind),
    params.kind === "edital" ? getLatestEmittedByOrigin(params.organizationId, domain, params.processId, "tr").then((tr) => tr ?? emittedProjetoBasicoOf(params.organizationId, domain, params.processId, params.draftSources)) : Promise.resolve(null),
    fictitiousPriceItemCount(params.organizationId, params.processId),
  ]);
  // Sem objeto AUTORITATIVO no processo (legado/ausente), a autoria usou o objeto informado na geração, que não é
  // reconstituível aqui: a fonte "processo" não é comparável (e o digest global legado também não) — não bloqueia.
  const noAuthoritativeObject = !object.trim();
  const changed = (source.changedSources ?? []).filter((c) => !(noAuthoritativeObject && c.key === "processo"));
  const sourceState = noAuthoritativeObject && source.state === "source_changed" && changed.length === 0 ? "not_comparable" : source.state;
  // PB-DOC-JOURNEY-01 — só na Licitação: é nela que a decisão TR ou Projeto Básico e as peças técnicas são registradas.
  const ownPb = params.kind === "projeto_basico" && domain === BUSINESS_DOMAIN;
  const technicalPieceIssues = domain === BUSINESS_DOMAIN ? await pieceIssuesOf(params) : [];
  const projetoBasicoNotAdopted = ownPb && (await getDefinitionDocumentState(params.organizationId, params.processId)).decision !== "PROJETO_BASICO";
  return {
    blockers: emissionBlockers({
      kind: params.kind, content: params.content, contentHash: params.contentHash,
      sourceState, changedSourceLabels: changed.map((c) => c.label),
      trEmitted: trEmitted !== null,
      lastEmittedContentHash: lastPromotion?.contentHash ?? null, lastEmittedVersion: lastPromotion?.version ?? null,
      fictitiousPriceItemCount: fictitiousItems, technicalPieceIssues, projetoBasicoNotAdopted,
    }),
    lastEmittedContent: lastEmitted?.content ?? null,
  };
}

export interface PromoteOfficialResult {
  officialDocument: { id: string; version: number; status: string; lineageId: string; contentHash: string };
  promoted: boolean;
  replayed: boolean;
}

/**
 * Emite (promove) o rascunho atual de `kind` como versão oficial `emitido`. Governança humana +
 * integridade + replay-safety + commit atômico. `expectedContentHash` (opcional) garante que o
 * emissor promove exatamente a versão que revisou (concorrência otimista).
 */
/** Marcador `trparams:<sha256 completo, 64 hex>` gravado na geração do TR. Ausente em TR legado/importado; marcador curto/malformado NUNCA é copiado como autoridade. */
function trParamsMarker(sources: readonly string[] | undefined): string | null {
  const m = (sources ?? []).filter((x) => x.startsWith("trparams:")).pop();
  const digest = m ? m.slice("trparams:".length) : null;
  return digest && TR_PARAMS_DIGEST_RE.test(digest) ? digest : null;
}

export async function promoteOfficialDocument(params: {
  organizationId: number;
  processId: string;
  kind: PromotableKind;
  actorUserId: number;
  actorRole: OrgRole | null;
  idempotencyKey: string;
  correlationId: string;
  reason?: string | null;
  /** C.4B.1 — OBRIGATÓRIO: hash do conteúdo que o humano revisou/confirmou (integridade da emissão). */
  expectedContentHash: string;
  /**
   * Institutional Templates (Lane B) — OPCIONAL. Ausente ⇒ comportamento idêntico ao anterior. Presente: rascunho
   * composto por template passa pela REVALIDAÇÃO CANÔNICA antes da transação (SOURCE_CHANGED bloqueia; nada é
   * regenerado) e o M2 derivado é gravado DENTRO da transação da promoção (repetida inteira pelo retry do SEM-084).
   */
  templateIssuance?: PromotionTemplateIssuanceHook;
  /** PROMPT 15.1 — sujeito validado (domínio real); ausente ⇒ Processo Licitatório (inalterado). */
  subject?: EmissionSubject;
}): Promise<PromoteOfficialResult> {
  if (!PROMOTABLE_KINDS.includes(params.kind)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Emissão oficial não se aplica a "${params.kind}" nesta fase.` });
  }

  // GUARD (integridade) — a confirmação do conteúdo revisado é obrigatória para emitir.
  if (!params.expectedContentHash || !params.expectedContentHash.trim()) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Confirmação de conteúdo obrigatória: informe o hash da versão revisada antes de emitir." });
  }

  // Carregamento FORA da transação (sem rede/modelo aqui — determinístico).
  const draft = await getGeneratedDocumentByKind(params.processId, params.organizationId, params.kind);
  if (!draft || !draft.content.trim()) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Rascunho inexistente ou vazio — nada a emitir." });
  }

  // GUARD (rastreabilidade, fail-closed) — sem autoria registrada a versão emitida não teria proveniência: recusa.
  if (draft.authorUserId == null) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "O rascunho não possui autoria institucional rastreável — regenere/reestabeleça a autoria antes da emissão oficial.",
    });
  }

  const contentHash = draftContentHash(draft.content);

  // Concorrência otimista: o emissor deve promover EXATAMENTE a versão que revisou.
  if (params.expectedContentHash !== contentHash) {
    throw new TRPCError({ code: "CONFLICT", message: "O rascunho mudou desde a revisão — recarregue e revise a versão vigente antes de emitir." });
  }

  // SECURITY-02 — `actorRole` vem do chamador (e, para o admin de plataforma, é a projeção sintética `owner`): NÃO prova vínculo.
  // A emissão exige membership REAL, ativa e ≥ manager no órgão, relida da fonte autoritativa ANTES de qualquer escrita (nem a
  // chave de idempotência é reservada) e revalidada sob trava dentro da transação, abaixo.
  await requireInstitutionalAuthority({
    userId: params.actorUserId, organizationId: params.organizationId, minRole: MIN_EMIT_ROLE,
    operation: PROMOTE_OP, correlationId: params.correlationId,
  });

  const payloadHash = payloadHashOf({ organizationId: params.organizationId, processId: params.processId, kind: params.kind, contentHash });

  const check = await checkIdempotency(params.idempotencyKey, params.actorUserId, params.organizationId, PROMOTE_OP, payloadHash);
  if (check.status === "completed") {
    if (check.payloadMismatch) {
      throw new TRPCError({ code: "CONFLICT", message: "Idempotency-Key reutilizada com conteúdo diferente — emissão recusada." });
    }
    // responsePayload é objeto no MySQL 8 (JSON nativo) e string no MariaDB (JSON = LONGTEXT):
    // normaliza para reproduzir a resposta cacheada em ambos, sem novo efeito.
    const cached = (typeof check.response === "string" ? JSON.parse(check.response) : check.response) as Omit<PromoteOfficialResult, "replayed">;
    return { ...cached, replayed: true, promoted: false };
  }
  if (check.status === "processing") {
    throw new TRPCError({ code: "CONFLICT", message: "Uma emissão idêntica já está em processamento para esta chave — aguarde a conclusão." });
  }

  // status "new"/"failed": governança humana (fora da tx) → commit atômico (dentro da tx).
  try {
    // Governança da emissão PREPARATÓRIA: papel mínimo + ator humano identificado. Sem regra de aprovação (autor ≠ aprovador)
    // nem "terceiro revisor": emitir a versão que instrui o processo não é aprovar, autorizar a publicação nem publicar
    // (LICIGOV-FAST — segregação proporcional; ver cabeçalho). Autor, último editor substantivo e emissor ficam na metadata.
    if (!orgRoleMeets(params.actorRole, MIN_EMIT_ROLE)) {
      throw new TRPCError({ code: "FORBIDDEN", message: `Emissão oficial exige papel mínimo "${MIN_EMIT_ROLE}".` });
    }
    assertPreparatoryEmissionActor(params.actorUserId);

    // R9 / SEM-057 — pré-condições SEMÂNTICAS (depois da governança, antes de qualquer escrita): sem [REVISAR],
    // fontes atuais, Edital só após TR emitido, e nunca uma nova versão idêntica à última emitida.
    const { blockers } = await resolveEmissionPreconditions({
      organizationId: params.organizationId, processId: params.processId, kind: params.kind, content: draft.content, contentHash, draftSources: draft.sources,
      subject: params.subject,
    });
    if (blockers.length) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: `Emissão bloqueada: ${blockers.map((b) => `${b.message} (${b.code})`).join(" ")}`,
      });
    }
    if (emissionHook) await emissionHook("after_preconditions");

    // Institutional Templates — revalidação canônica + M2 preparado (leituras FORA da transação; bloqueio sem efeito).
    const templated = params.templateIssuance
      ? await params.templateIssuance.prepare({
        organizationId: params.organizationId, processId: params.processId, draftId: draft.id, content: draft.content,
        contentHash, actorUserId: params.actorUserId, correlationId: params.correlationId,
      })
      : null;
    // Auditoria P2-6 — Pesquisa de Preços e Projeto Básico dispensam o digest de autoria legado PORQUE só nascem pelo motor de templates;
    // sem a revalidação canônica do hook (rascunho sem M1 ou hook ausente) não há verificação de fontes ⇒ emissão recusada (fail-closed).
    if ((params.kind === "pesquisa_precos" || params.kind === "projeto_basico") && !templated) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Emissão recusada: este documento só é emitido a partir de composição por modelo institucional revalidada (EMISSION_TEMPLATE_REQUIRED)." });
    }

    const db = await getDb();
    if (!db) {
      // GUARD (fail-closed) — a emissão CRIA autoridade institucional persistida e auditável. Sem
      // persistência, NADA pode ser considerado emitido: falha explicitamente (nunca promoted=true).
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Persistência indisponível — emissão oficial recusada (nenhuma versão emitida)." });
    }

    // R7 / PR-15 (SEM-013) — a versão emitida CONGELA a identidade institucional e a referência do processo da
    // época (mesmo mecanismo do Document Engine: `metadata.institutionalIdentitySnapshot`). Sem isso a reexportação
    // da MESMA versão mostrava a identidade vigente. Leituras determinísticas FORA da transação.
    const [identity, process, demonstrativeAllowed, importedSource] = await Promise.all([
      snapshotInstitutionalIdentity(params.organizationId),
      params.subject ? Promise.resolve({ processNumber: params.subject.processNumber, object: params.subject.object }) : getProcess(params.processId, params.organizationId),
      // Exceção de homologação: configuração do backend + identidade da org (lida FORA da transação; só relaxa em org sintética).
      demonstrativePricesAllowed(params.organizationId),
      // PROMPT 15.2 — conteúdo de origem importada (marcador OU ledger de edições: o marcador some na 1ª edição).
      (draft.sources ?? []).includes(IMPORTED_SOURCE)
        ? Promise.resolve(true) : draftDescendsFromImport(params.processId, params.organizationId, params.kind),
    ]);

    let result!: PromoteOfficialResult;
    // SEM084-A — fronteira DONA da transação (versão emitida + ledger + idempotência): deadlock ⇒ repete INTEIRA.
    await runTransactionWithDeadlockRetry({ label: "official_document.promote", organizationId: params.organizationId, correlationId: params.correlationId }, () => db.transaction(async (tx) => {
      // INSTANTE OFICIAL DO ATO: capturado AQUI, dentro da TENTATIVA transacional que pode commitar (o retry de deadlock reexecuta este
      // callback e captura de novo — a tentativa desfeita não deixa autoridade temporal). Alimenta data de emissão, bindings, M2,
      // createdAt/updatedAt do documento, ledger de promoção e timeline: todos representam o MESMO ato.
      // M8 (emenda de integridade) — FRONTEIRA DECISIVA da elegibilidade de preço: trava as fontes do processo (FOR SHARE,
      // ordem estável) e RECALCULA o bloqueio sob a trava. Uma cotação que se tornou fictícia depois das pré-condições
      // (ou cujo escritor ainda não commitou) é vista aqui; nenhum escritor confirma mudança até este commit.
      // SECURITY-02 — TOCTOU: a autoridade do emissor é relida DENTRO da tentativa transacional com FOR SHARE (a membership fica
      // travada até o commit; rebaixamento/remoção concorrente não confirma entre a checagem e a emissão).
      const lockedEmitterAuthority = await requireInstitutionalAuthority({
        userId: params.actorUserId, organizationId: params.organizationId, minRole: MIN_EMIT_ROLE,
        operation: PROMOTE_OP, correlationId: params.correlationId, executor: tx,
      });
      const lockedFictitious = await lockedFictitiousPriceItemCount(tx, params.organizationId, params.processId, demonstrativeAllowed);
      if (emissionHook) await emissionHook("after_source_locks");
      if (lockedFictitious > 0) {
        const [b] = emissionBlockers({
          kind: params.kind, content: "", contentHash, sourceState: "current", changedSourceLabels: [], trEmitted: true,
          lastEmittedContentHash: null, lastEmittedVersion: null, fictitiousPriceItemCount: lockedFictitious,
        });
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Emissão bloqueada: ${b.message} (${b.code})` });
      }
      let piecePins: TechnicalPiecePin[] = [];
      // PB-DOC-JOURNEY-01 — as peças citadas são reconferidas sob a trava do processo (a mesma do registro das peças): troca concorrente não passa.
      // Edital sem Projeto Básico no Anexo I não tem peça a conferir e segue sem esta trava.
      if (domainOf(params.subject) === BUSINESS_DOMAIN && (params.kind === "projeto_basico"
        || (params.kind === "edital" && (await editalProjetoBasicoContent(params.organizationId, draft.sources)) !== undefined))) {
        if (!(await lockActiveProcessTx(tx as unknown as ProcurementExecutor, params.organizationId, params.processId))) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
        const issues = await pieceIssuesOf({ organizationId: params.organizationId, processId: params.processId, kind: params.kind, content: draft.content, draftSources: draft.sources }, tx as unknown as ProcurementExecutor);
        if (issues.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Emissão bloqueada: as peças técnicas mudaram durante a emissão: ${issues.join("; ")} (EMISSION_TECHNICAL_PIECES_PENDING)` });
        if (params.kind === "projeto_basico") piecePins = technicalPiecePins(draft.content, await listTechnicalPieces(params.organizationId, params.processId, tx as unknown as ProcurementExecutor));
      }
      const officialIssuanceAt = templated ? templated.clock.now() : null;
      // Conteúdo OFICIAL final: o revisado + os campos de sistema do ciclo de vida materializados NESTE instante (ex.: data de emissão).
      // Sem modelo/sem campo late-bound é exatamente o rascunho revisado. O ledger e a idempotência seguem no hash do RASCUNHO revisado.
      const materialized = templated ? templated.materializeForOfficialIssuance(officialIssuanceAt!) : null;
      const officialContent = materialized ? materialized.officialContent : draft.content;
      const officialContentHash = officialContent === draft.content ? contentHash : draftContentHash(officialContent);

      // Versão oficial IMUTÁVEL "emitido" (append-only; GET_LOCK por linhagem serializa a numeração).
      const official = await createDocument({
        organizationId: params.organizationId, businessDomain: domainOf(params.subject), documentType: params.kind,
        origin: params.processId, title: draft.title, content: officialContent, author: String(params.actorUserId),
        status: "emitido", correlationId: params.correlationId,
        ...(officialIssuanceAt ? { createdAt: officialIssuanceAt } : {}),
        metadata: {
          promotedFromDraftId: draft.id, contentHash,
          ...(officialContentHash !== contentHash ? { reviewedContentHash: contentHash, officialContentHash } : {}),
          authorUserId: draft.authorUserId, emitterUserId: params.actorUserId,
          // SECURITY-02 — papel institucional EFETIVO do emissor (membership persistida), nunca o do contexto.
          emitterInstitutionalRole: lockedEmitterAuthority.role,
          // Rastreabilidade (C.4B.3A): último ator substantivo do rascunho — registro de autoria, não regra de bloqueio.
          lastSubstantiveActorUserId: draft.lastSubstantiveActorUserId,
          reason: params.reason ?? null,
          // PROMPT 15.2 — conteúdo de origem importada: a emissão é ato NOVO, datado agora; não certifica a autoria externa.
          ...(importedSource ? { importedSource: true } : {}),
          institutionalIdentitySnapshot: identity.snapshot,
          institutionalIdentityFingerprint: identity.fingerprint,
          processNumber: process?.processNumber ?? null,
          object: process?.object ?? null,
          // CONTEXT_REUSE 2.0 — snapshot lógico dos Parâmetros estruturados do TR que participaram DESTA versão (marcador do rascunho). PORT-04: idem no Projeto Básico.
          ...((params.kind === "tr" || params.kind === "projeto_basico") && trParamsMarker(draft.sources) ? { structuredParamsDigest: trParamsMarker(draft.sources) } : {}),
          // Registro exato de cada peça técnica citada: o pacote do Edital resolve por ele, nunca pelo registro mais recente.
          ...(piecePins.length ? { [TECHNICAL_PIECE_PINS]: piecePins } : {}),
          ...(materialized ? {
            templateGenerationManifestId: materialized.issuanceManifest.derivedFromManifestId,
            templateIssuanceManifestId: materialized.issuanceManifest.id,
            templateManifestHash: materialized.issuanceManifest.manifestHash,
          } : {}),
        },
      }, tx);

      // Ledger imutável da emissão (versão preparatória; não é aprovação nem publicação).
      await insertOfficialPromotion({
        organizationId: params.organizationId, processId: params.processId, officialDocumentId: official.id,
        lineageId: official.lineageId, documentKind: params.kind, version: official.version, contentHash,
        actorUserId: params.actorUserId, authorUserId: draft.authorUserId, previousStatus: draft.status,
        nextStatus: "emitido", reason: params.reason ?? null, correlationId: params.correlationId,
        idempotencyKey: params.idempotencyKey,
        ...(officialIssuanceAt ? { createdAt: officialIssuanceAt } : {}),
      }, tx);

      // Institutional Templates — M2 derivado do M1, na MESMA transação da versão emitida e do ledger.
      if (materialized) await materialized.persist({ officialDocumentId: official.id, officialVersion: official.version }, tx);

      result = {
        officialDocument: { id: official.id, version: official.version, status: official.status, lineageId: official.lineageId, contentHash: officialContentHash },
        promoted: true, replayed: false,
      };
      // Marca a chave COMPLETED com a resposta cacheável — na MESMA transação (atomicidade).
      await saveIdempotencyResult(params.idempotencyKey, params.actorUserId, params.organizationId, result, tx);
    }));
    return result;
  } catch (err) {
    await failIdempotencyKey(params.idempotencyKey, params.actorUserId, params.organizationId);
    throw err;
  }
}

export interface OfficialPromotionSummary {
  draft: { exists: boolean; status: string | null; contentHash: string | null };
  latestOfficial: {
    officialDocumentId: string; version: number; contentHash: string; emittedAt: string;
    /** M8 P3.3 — ordinal desta emissão (1 = primeira emissão oficial). `version` é a revisão técnica da linhagem (inclui snapshots). */
    emissionNumber: number;
    /** Quem emitiu (registrado no ledger); nome só quando o usuário é membro desta organização. */
    emittedBy: { userId: number; name: string | null };
  } | null;
  /** true quando existe rascunho E já houve emissão E o conteúdo do rascunho difere da última emitida. */
  diverged: boolean;
  /** true quando existe rascunho promovível mas nenhuma versão oficial foi emitida ainda. */
  neverEmitted: boolean;
  /** R9 / SEM-057 — bloqueios semânticos da emissão (os MESMOS que o backend aplica no clique). */
  blockers: EmissionBlocker[];
  /** R9 / SEM-057 — diferença por linhas do rascunho contra a última versão emitida (null = nunca emitido). */
  diffFromLatest: { added: number; removed: number } | null;
}

/**
 * Resumo para a UI: hash do rascunho atual × última versão oficial emitida. Permite indicar quando o
 * rascunho divergiu da última emissão (com o hash existente), sem lógica jurídica autônoma.
 */
export async function getOfficialPromotionSummary(params: {
  organizationId: number; processId: string; kind: PromotableKind; subject?: EmissionSubject;
}): Promise<OfficialPromotionSummary> {
  const draft = await getGeneratedDocumentByKind(params.processId, params.organizationId, params.kind);
  const latest = await getLatestOfficialPromotion(params.organizationId, params.processId, params.kind);
  const draftHash = draft && draft.content.trim() ? draftContentHash(draft.content) : null;
  const exists = !!(draft && draft.content.trim());
  const pre = exists && draftHash
    ? await resolveEmissionPreconditions({ organizationId: params.organizationId, processId: params.processId, kind: params.kind, content: draft!.content, contentHash: draftHash, draftSources: draft!.sources, subject: params.subject })
    : null;
  const emitterName = latest ? (await getOrganizationMemberNames(params.organizationId, [latest.actorUserId])).get(latest.actorUserId) ?? null : null;
  // Ledger append-only: a última emissão é a de número igual ao total (nunca menor que 1 quando há emissão).
  const emissionNumber = latest ? Math.max(1, await countOfficialPromotions(params.organizationId, params.processId, params.kind)) : 0;
  return {
    draft: { exists, status: draft?.status ?? null, contentHash: draftHash },
    latestOfficial: latest
      ? {
        officialDocumentId: latest.officialDocumentId, version: latest.version, contentHash: latest.contentHash, emittedAt: latest.createdAt, emissionNumber,
        emittedBy: { userId: latest.actorUserId, name: emitterName },
      }
      : null,
    diverged: !!(exists && latest && draftHash !== latest.contentHash),
    neverEmitted: exists && !latest,
    blockers: pre?.blockers ?? [],
    diffFromLatest: exists && pre ? lineDiffStats(pre.lastEmittedContent, draft!.content) : null,
  };
}
