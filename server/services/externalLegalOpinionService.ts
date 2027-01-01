/**
 * PROMPT 16 / LICIGOV-MODULAR — registro de parecer jurídico EXTERNO (anexado ou referenciado) ou de DISPENSA fundamentada da
 * análise jurídica no MÓDULO CONSUMIDOR, sem exigir o módulo Parecer Jurídico nem conta do procurador no LiciGov Pro.
 * Consumidores: Contratação Direta (vínculo = estado material da instrução) e Aditivo contratual (vínculo = termo exato).
 *
 * REUTILIZA (nada paralelo): ledger append-only `institutional_decisions` (CAS por revisão, idempotência, histórico, autor
 * informado ≠ quem registrou), `evidenceStorageService` + política de anexos (MIME/magic bytes/tamanho, chave emitida pelo servidor,
 * SHA-256), fingerprint material vigente da Direta, linhagem documental do termo do aditivo e a timeline. Nenhuma migration.
 *
 * Regras:
 *  - anexado ⇒ arquivo validado e guardado pelo SERVIDOR (hash calculado aqui); referenciado ⇒ `content:not_verified`, sem hash;
 *  - o registro NÃO afirma assinatura, conteúdo verificado nem correspondência demonstrada: a correspondência é a DECLARADA por quem
 *    registrou, no estado daquele momento (mudança posterior ⇒ reavaliação sinalizada; registro preservado);
 *  - a licença comercial não é consultada: exigência jurídica ≠ contratação de módulo.
 */
import { TRPCError } from "@trpc/server";
import { createHash, randomInt } from "crypto";
import { and, eq } from "drizzle-orm";
import { contractAddendaTable, contractWorkspacesTable } from "../../drizzle/schema";
import { CONTRACT_BINDING_VERSION, CONTRACT_LEGAL_RECORD_SUBJECT, contractTermBindingSource } from "../domain/contractLifecycle";
import { getDb } from "../db/connection";
import type { ProcurementExecutor } from "../db/procurement";
import { recordProcessEvent } from "../db/procurement";
import { getDirectProcurementWorkspace } from "../db/directProcurement";
import { getContractAddendumById, getContractWorkspace } from "../db/contractWorkspace";
import { getLatestByLineage } from "../db/officialDocuments";
import {
  DecisionWriteRaceError, getCurrentDecision, getDecisionByIdempotencyKey, insertDecision, listDecisions, lockDecisionSubject,
} from "../db/institutionalDecisions";
import {
  DECISION_MESSAGES, DECISION_STALE_REVISION, planDecision, validateDecisionRequest,
  type DecisionRequest, type DecisionSubjectType, type InstitutionalDecision,
} from "../domain/institutionalDecision";
import {
  ADDENDUM_BINDING_VERSION, ADDENDUM_LEGAL_RECORD_SUBJECT, DIRECT_LEGAL_RECORD_SUBJECT, EXTERNAL_LEGAL_DECISION_TYPE,
  EXTERNAL_LEGAL_OUTCOME_LABELS, ROLE_NOT_INFORMED, addendumLegalSubjectId, addendumTermBindingSource, assessExternalBinding,
  externalLegalEvidence, externalLegalRecordReason, parseExternalLegalEvidence, validateExternalLegalRecordInput,
  type ExternalBindingCorrespondence, type ExternalLegalBinding, type ExternalLegalConclusion, type ExternalLegalOutcome,
  type ExternalLegalRecordView,
} from "../domain/externalLegalOpinion";
import { directInstructionState, protectedWriteMessage } from "../domain/directInstructionGovernance";
import { computeLineageId } from "../domain/officialDocument";
import { isServerIssuedReference, requiredDocumentStorageKey } from "../domain/requiredDocumentEvidence";
import { isAllowedTaskAttachmentMime, sanitizeAttachmentFileName, validateTaskAttachment } from "../domain/taskAttachmentPolicy";
import { discardEvidenceFile, compensateStoredObject, evidenceDownloadUrl, storeEvidenceFile } from "./evidenceStorageService";
import { loadDirectInstructionFacts } from "./directInstructionGuard";
import { runTransactionWithDeadlockRetry } from "./transactionDeadlockRetry";
import { currentDirectMaterialSources } from "./directProcurementService";
import { brasiliaDateIso } from "../domain/brazilianDateTime";
import { serviceLogger } from "./observabilityService";

const log = serviceLogger("externalLegalOpinion");

export const EXTERNAL_LEGAL_SUPERSEDE_PROTECTED = "EXTERNAL_LEGAL_SUPERSEDE_PROTECTED";
export const EXTERNAL_LEGAL_ADDENDUM_CLOSED = "EXTERNAL_LEGAL_ADDENDUM_CLOSED";

export interface ExternalLegalRecordFields {
  outcome: ExternalLegalOutcome;
  reference: string;
  authorName: string;
  authorRole?: string | null;
  actDate: string;
  conclusion?: ExternalLegalConclusion | null;
  notes?: string | null;
  file?: { fileName: string; mimeType: string; content: Buffer } | null;
  recordedByUserId: number;
  expectedRevision: number;
  idempotencyKey: string;
  correlationId: string;
}

type GuardResult = { ok: true } | { ok: false; code: "PRECONDITION_FAILED"; message: string };

/** Núcleo único: validação → replay antes de upload → upload → ledger (sob a trava do assunto) → timeline. */
async function recordExternalLegalCore(p: ExternalLegalRecordFields & {
  organizationId: number; subjectType: DecisionSubjectType; subjectId: string; timelineProcessId: string;
  storageKey: (safeName: string) => string; binding: () => Promise<ExternalLegalBinding>;
  /** Regra do consumidor avaliada SOB a trava (ex.: superação só com instrução editável). */
  guard: (tx: ProcurementExecutor, current: InstitutionalDecision | null) => Promise<GuardResult>;
}): Promise<{ decision: InstitutionalDecision; replayed: boolean }> {
  const input = {
    outcome: p.outcome, reference: p.reference, authorName: p.authorName, authorRole: p.authorRole ?? null, actDate: p.actDate,
    conclusion: p.conclusion ?? null, notes: p.notes ?? null, hasFile: !!p.file,
  };
  const v = validateExternalLegalRecordInput(input, brasiliaDateIso());
  if (!v.ok) throw new TRPCError({ code: "BAD_REQUEST", message: `${v.message} Nada foi registrado (${v.code}).` });
  if (p.file) {
    if (!isAllowedTaskAttachmentMime(p.file.mimeType)) throw new TRPCError({ code: "BAD_REQUEST", message: "Tipo de arquivo não permitido." });
    const fv = validateTaskAttachment(p.file.content, p.file.mimeType);
    if (!fv.valid) throw new TRPCError({ code: "BAD_REQUEST", message: fv.reason ?? "Arquivo inválido." });
  }
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível — nada foi registrado (fail-closed)." });

  const sha256 = p.file ? createHash("sha256").update(p.file.content).digest("hex") : null;
  // Replay idempotente ANTES de qualquer upload: mesma chave devolve o registro já gravado (sem segundo objeto no storage) se o
  // pedido for o mesmo (assunto, tipo, referência, autor, data e — com arquivo — o MESMO conteúdo); senão é conflito.
  const prior = await getDecisionByIdempotencyKey(db as unknown as ProcurementExecutor, p.organizationId, p.idempotencyKey.trim());
  if (prior) {
    const view = parseExternalLegalEvidence(prior.outcome, prior.evidence);
    // Conclusão, cargo e fundamento/observações (contidos no motivo) também compõem o pedido: corrigir qualquer um deles com a
    // mesma chave é CONFLICT, nunca um "sucesso" que devolve o registro antigo.
    const same = prior.subjectType === p.subjectType && prior.subjectId === p.subjectId && prior.outcome === p.outcome
      && prior.basisReference === p.reference.trim() && prior.decidedByName === p.authorName.trim() && prior.decidedAt === p.actDate.trim()
      && prior.decidedByRole === (p.authorRole?.trim() || ROLE_NOT_INFORMED)
      && prior.reason === externalLegalRecordReason(input)
      && (p.outcome === "analise_dispensada" || (view?.conclusion ?? null) === (p.conclusion ?? "nao_informada"))
      && (view?.file?.sha256 ?? null) === sha256;
    if (!same) throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES.DECISION_IDEMPOTENCY_CONFLICT });
    return { decision: prior, replayed: true };
  }

  // Estado no momento do registro. Mudança concorrente depois desta leitura apenas torna o registro "divergente" (fail-closed).
  const binding = await p.binding();
  let stored: { key: string; name: string } | null = null;
  if (p.file) {
    const name = sanitizeAttachmentFileName(p.file.fileName);
    stored = { key: (await storeEvidenceFile({ key: p.storageKey(`parecer-externo-${name}`), content: p.file.content, mimeType: p.file.mimeType })).key, name };
  }
  const request: DecisionRequest = {
    organizationId: p.organizationId, subjectType: p.subjectType, subjectId: p.subjectId, decisionType: EXTERNAL_LEGAL_DECISION_TYPE,
    outcome: p.outcome, decidedByName: p.authorName, decidedByRole: p.authorRole?.trim() || ROLE_NOT_INFORMED,
    // O autor do parecer externo nunca é inferido como usuário do sistema (INV-13): quem registra apenas registra.
    decidedByUserId: null, decidedAt: p.actDate, basisReference: p.reference, reason: externalLegalRecordReason(input),
    evidence: externalLegalEvidence({ outcome: p.outcome, conclusion: p.conclusion ?? null, binding, file: stored && sha256 ? { sha256, key: stored.key, name: stored.name } : null }),
    recordedByUserId: p.recordedByUserId, expectedRevision: p.expectedRevision, idempotencyKey: p.idempotencyKey, correlationId: p.correlationId,
  };
  const dv = validateDecisionRequest(request);
  if (!dv.ok) {
    if (stored) await discardEvidenceFile(stored.key);
    throw new TRPCError({ code: "BAD_REQUEST", message: `${DECISION_MESSAGES[dv.code] ?? dv.code} Nada foi registrado.` });
  }

  type Out = { kind: "replay" | "insert"; decision: InstitutionalDecision } | { kind: "conflict"; code: string; currentRevision: number }
    | { kind: "missing" } | { kind: "refused"; message: string };
  let out: Out;
  // ADMIN-6 / P2-5 — erro lançado DENTRO do callback ⇒ rollback certo (o objeto pode ser apagado); erro depois do callback
  // concluir (no COMMIT) é ambíguo ⇒ o objeto é preservado (pode estar referenciado pela decisão efetivada).
  let callbackCompleted = false;
  try {
    out = await runTransactionWithDeadlockRetry({ label: "external_legal_opinion.record", organizationId: p.organizationId, correlationId: p.correlationId },
      () => db.transaction(async (raw): Promise<Out> => {
        callbackCompleted = false;
        const tx = raw as unknown as ProcurementExecutor;
        if (!(await lockDecisionSubject(tx, p.organizationId, p.subjectType, p.subjectId))) return { kind: "missing" };
        const byKey = await getDecisionByIdempotencyKey(tx, p.organizationId, request.idempotencyKey.trim());
        const current = await getCurrentDecision(tx, p.organizationId, p.subjectType, p.subjectId, { locking: true });
        if (!byKey) {
          const g = await p.guard(tx, current);
          if (!g.ok) return { kind: "refused", message: g.message };
        }
        const plan = planDecision(request, { byIdempotencyKey: byKey, current });
        if (plan.kind !== "insert") return plan;
        const d = plan.decision;
        await insertDecision(tx, d);
        const fileNote = stored && sha256 ? ` Arquivo ${stored.name} (sha256 ${sha256.slice(0, 12)}…) guardado pelo servidor.` : "";
        await recordProcessEvent({
          organizationId: d.organizationId, processId: p.timelineProcessId, eventType: "change", actor: String(d.recordedByUserId),
          summary: `${EXTERNAL_LEGAL_OUTCOME_LABELS[p.outcome]} (rev. ${d.revision}${d.supersedesDecisionId ? ", supera o registro anterior, preservado" : ""}): ${d.basisReference}, de ${d.decidedAt}.${fileNote} Registro de ato externo — não é parecer produzido pelo sistema; assinatura e conteúdo não verificados.`,
          refId: d.id, correlationId: d.correlationId, idempotencyKey: d.id,
        }, tx);
        callbackCompleted = true;
        return plan;
      }));
  } catch (err) {
    if (stored) {
      await compensateStoredObject(stored.key, {
        notCommitted: !callbackCompleted, context: { flow: "external_legal_opinion", organizationId: p.organizationId, correlationId: p.correlationId },
      });
    }
    if (err instanceof DecisionWriteRaceError) throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES[DECISION_STALE_REVISION] });
    throw err;
  }
  if (out.kind !== "insert" && stored) await discardEvidenceFile(stored.key);
  if (out.kind === "missing") throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
  if (out.kind === "refused") throw new TRPCError({ code: "PRECONDITION_FAILED", message: out.message });
  if (out.kind === "conflict") throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES[out.code] });
  log.info(out.kind === "replay" ? "external_legal_record_replayed" : "external_legal_recorded", {
    organizationId: p.organizationId, subjectType: p.subjectType, decisionId: out.decision.id, revision: out.decision.revision, outcome: p.outcome,
    correlationId: p.correlationId,
  });
  return { decision: out.decision, replayed: out.kind === "replay" };
}

// ─── Contratação Direta ───────────────────────────────────────────────────────

export async function recordDirectExternalLegalOpinion(p: ExternalLegalRecordFields & { organizationId: number; workspaceId: string }) {
  const ws = await getDirectProcurementWorkspace(p.workspaceId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Processo de contratação direta não encontrado nesta organização." });
  return recordExternalLegalCore({
    ...p, subjectType: DIRECT_LEGAL_RECORD_SUBJECT, subjectId: ws.id, timelineProcessId: ws.id,
    storageKey: (name) => requiredDocumentStorageKey(ws.id, name, Date.now()),
    binding: async () => {
      const m = await currentDirectMaterialSources(ws.id, p.organizationId);
      return { originDomain: "contratacao_direta", version: m.version, materialSource: m.current };
    },
    // Primeiro registro = complementação (permitido mesmo com instrução protegida/histórica: registra fato existente). SUPERAR um
    // registro troca a base jurídica considerada ⇒ só com a instrução editável (mesma trava da ratificação/reabertura).
    guard: async (tx, current) => {
      if (!current) return { ok: true };
      // Registro corrente que já NÃO corresponde ao estado material não atende a exigência: substituí-lo não troca base jurídica
      // válida (com a instrução protegida o estado material está congelado, logo a leitura é estável).
      const view = parseExternalLegalEvidence(current.outcome, current.evidence);
      if (view) {
        const m = await currentDirectMaterialSources(ws.id, p.organizationId);
        if (assessExternalBinding(view, "contratacao_direta", m.sources) !== "corresponde") return { ok: true };
      }
      const state = directInstructionState(await loadDirectInstructionFacts(tx, p.organizationId, ws.id, { locking: true }));
      return state.materialEditable ? { ok: true }
        : { ok: false, code: "PRECONDITION_FAILED", message: `${protectedWriteMessage(state, "Substituição do registro de parecer jurídico")} Nada foi registrado (${EXTERNAL_LEGAL_SUPERSEDE_PROTECTED}).` };
    },
  });
}

/** URL assinada (5 min) do arquivo de um registro externo DESTE workspace (qualquer revisão do histórico). */
export async function getDirectExternalLegalOpinionDownload(p: { organizationId: number; workspaceId: string; decisionId: string }) {
  const ws = await getDirectProcurementWorkspace(p.workspaceId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Processo de contratação direta não encontrado nesta organização." });
  return downloadOf(p.organizationId, DIRECT_LEGAL_RECORD_SUBJECT, ws.id, p.decisionId, (key) => isServerIssuedReference(key, ws.id));
}

// ─── Aditivo contratual ───────────────────────────────────────────────────────

const CONTRACT_KEY_PREFIX = "contratos";
const contractKeyIssued = (key: string, contractId: string) => {
  const prefix = `${CONTRACT_KEY_PREFIX}/${contractId}/`;
  return key.startsWith(prefix) && key.length > prefix.length && !key.includes("..");
};

async function addendumTerm(organizationId: number, contractId: string, addendumId: string) {
  const lineageId = computeLineageId({ tenantId: organizationId, businessDomain: "contratos", documentType: "aditivo", origin: contractId, instrumentId: addendumId });
  return getLatestByLineage(lineageId, organizationId);
}

async function requireAddendum(organizationId: number, contractId: string, addendumId: string) {
  const ws = await getContractWorkspace(contractId, organizationId);
  const addendum = ws ? await getContractAddendumById(addendumId, ws.id, organizationId) : null;
  if (!ws || !addendum) throw new TRPCError({ code: "NOT_FOUND", message: "Aditivo não encontrado neste contrato." });
  return { ws, addendum };
}

export async function recordAddendumExternalLegalOpinion(p: ExternalLegalRecordFields & { organizationId: number; contractId: string; addendumId: string }) {
  const { ws, addendum } = await requireAddendum(p.organizationId, p.contractId, p.addendumId);
  const term = await addendumTerm(p.organizationId, ws.id, addendum.id);
  if (!term) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Gere o termo do aditivo antes de registrar o parecer sobre ele. Nada foi registrado." });
  return recordExternalLegalCore({
    ...p, subjectType: ADDENDUM_LEGAL_RECORD_SUBJECT, subjectId: addendumLegalSubjectId(ws.id, addendum.id), timelineProcessId: ws.id,
    // ADMIN-6 (auditoria) — nonce numérico como na Direta: dois envios no mesmo milissegundo nunca compartilham o objeto
    // (o descarte do envio repetido não pode apagar o arquivo da decisão já gravada). Mantém o formato `{ts}-{arquivo}`.
    storageKey: (name) => `${CONTRACT_KEY_PREFIX}/${ws.id}/${Date.now()}${String(randomInt(0, 1_000_000)).padStart(6, "0")}-${name}`,
    binding: async () => ({ originDomain: "contratos", version: ADDENDUM_BINDING_VERSION, materialSource: addendumTermBindingSource(term.id, term.version) }),
    // Aditivo já formalizado: o parecer que o fundamentou fica fixado na formalização (nada é trocado depois).
    guard: async (tx) => {
      const rows = await tx.select({ status: contractAddendaTable.status }).from(contractAddendaTable)
        .where(and(eq(contractAddendaTable.id, addendum.id), eq(contractAddendaTable.organizationId, p.organizationId))).limit(1);
      const status = rows[0]?.status;
      return status === "minuta" || status === "aguardando_parecer" ? { ok: true }
        : { ok: false, code: "PRECONDITION_FAILED", message: `O aditivo ${addendum.sequence} está em "${status}"; o parecer só pode ser registrado antes da formalização. Nada foi registrado (${EXTERNAL_LEGAL_ADDENDUM_CLOSED}).` };
    },
  });
}

// ─── CONTRACTUAL-OPERATIONAL-FINAL-01 — controle jurídico EXTERNO da minuta do CONTRATO (versão exata) ─────────────────────────

/** Versão VIGENTE da minuta do contrato (linhagem `contratos/contrato` do Contract Workspace). */
export async function contractTerm(organizationId: number, contractId: string) {
  const lineageId = computeLineageId({ tenantId: organizationId, businessDomain: "contratos", documentType: "contrato", origin: contractId });
  return getLatestByLineage(lineageId, organizationId);
}

/**
 * Parecer jurídico externo (anexado/referenciado) ou dispensa fundamentada da análise SOBRE A VERSÃO EXATA da minuta do contrato (ACT-D06/D07):
 * o vínculo `contract-term:<id>:v<n>` é gravado no registro — a minuta examinada NÃO é alterada para citar o parecer. Só com o contrato em minuta.
 */
export async function recordContractExternalLegalOpinion(p: ExternalLegalRecordFields & { organizationId: number; contractId: string }) {
  const ws = await getContractWorkspace(p.contractId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  const term = await contractTerm(p.organizationId, ws.id);
  if (!term) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Gere a minuta do contrato antes de registrar o controle jurídico sobre ela. Nada foi registrado." });
  return recordExternalLegalCore({
    ...p, subjectType: CONTRACT_LEGAL_RECORD_SUBJECT, subjectId: ws.id, timelineProcessId: ws.id,
    storageKey: (name) => `${CONTRACT_KEY_PREFIX}/${ws.id}/${Date.now()}${String(randomInt(0, 1_000_000)).padStart(6, "0")}-${name}`,
    binding: async () => ({ originDomain: "contratos", version: CONTRACT_BINDING_VERSION, materialSource: contractTermBindingSource(term.id, term.version) }),
    guard: async (tx) => {
      const rows = await tx.select({ status: contractWorkspacesTable.status }).from(contractWorkspacesTable)
        .where(and(eq(contractWorkspacesTable.id, ws.id), eq(contractWorkspacesTable.organizationId, p.organizationId))).limit(1);
      return rows[0]?.status === "minuta" ? { ok: true }
        : { ok: false, code: "PRECONDITION_FAILED", message: `O contrato está em "${rows[0]?.status}"; o controle jurídico da minuta é registrado antes da formalização. Nada foi registrado.` };
    },
  });
}

export interface ContractExternalLegalState {
  readonly current: (InstitutionalDecision & { view: ExternalLegalRecordView; correspondence: ExternalBindingCorrespondence }) | null;
  readonly currentRevision: number;
  readonly termVersion: number | null;
}
export async function getContractExternalLegalOpinion(p: { organizationId: number; contractId: string }): Promise<ContractExternalLegalState> {
  const ws = await getContractWorkspace(p.contractId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  const [history, term] = await Promise.all([listDecisions(p.organizationId, CONTRACT_LEGAL_RECORD_SUBJECT, ws.id), contractTerm(p.organizationId, ws.id)]);
  const last = history.length ? history[history.length - 1] : null;
  const view = last ? parseExternalLegalEvidence(last.outcome, last.evidence) : null;
  const correspondence: ExternalBindingCorrespondence = view && term
    ? assessExternalBinding(view, "contratos", new Map([[CONTRACT_BINDING_VERSION, contractTermBindingSource(term.id, term.version)]]))
    : "nao_verificavel";
  return { current: last && view ? { ...last, view, correspondence } : null, currentRevision: last?.revision ?? 0, termVersion: term?.version ?? null };
}

export async function getContractExternalLegalOpinionDownload(p: { organizationId: number; contractId: string; decisionId: string }) {
  const ws = await getContractWorkspace(p.contractId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  return downloadOf(p.organizationId, CONTRACT_LEGAL_RECORD_SUBJECT, ws.id, p.decisionId, (key) => contractKeyIssued(key, ws.id));
}

export interface AddendumExternalLegalState {
  readonly current: (InstitutionalDecision & { view: ExternalLegalRecordView; correspondence: ExternalBindingCorrespondence }) | null;
  readonly history: InstitutionalDecision[];
  readonly currentRevision: number;
  readonly termVersion: number | null;
}

/** Registro externo corrente do aditivo + correspondência com o termo VIGENTE. Leitura tenant/contrato-scoped. */
export async function getAddendumExternalLegalOpinion(p: { organizationId: number; contractId: string; addendumId: string }): Promise<AddendumExternalLegalState> {
  const { ws, addendum } = await requireAddendum(p.organizationId, p.contractId, p.addendumId);
  const [history, term] = await Promise.all([
    listDecisions(p.organizationId, ADDENDUM_LEGAL_RECORD_SUBJECT, addendumLegalSubjectId(ws.id, addendum.id)),
    addendumTerm(p.organizationId, ws.id, addendum.id),
  ]);
  const last = history.length ? history[history.length - 1] : null;
  const view = last ? parseExternalLegalEvidence(last.outcome, last.evidence) : null;
  const correspondence: ExternalBindingCorrespondence = view && term
    ? assessExternalBinding(view, "contratos", new Map([[ADDENDUM_BINDING_VERSION, addendumTermBindingSource(term.id, term.version)]]))
    : "nao_verificavel";
  return {
    current: last && view ? { ...last, view, correspondence } : null, history,
    currentRevision: last?.revision ?? 0, termVersion: term?.version ?? null,
  };
}

export async function getAddendumExternalLegalOpinionDownload(p: { organizationId: number; contractId: string; addendumId: string; decisionId: string }) {
  const { ws, addendum } = await requireAddendum(p.organizationId, p.contractId, p.addendumId);
  return downloadOf(p.organizationId, ADDENDUM_LEGAL_RECORD_SUBJECT, addendumLegalSubjectId(ws.id, addendum.id), p.decisionId, (key) => contractKeyIssued(key, ws.id));
}

async function downloadOf(orgId: number, subjectType: DecisionSubjectType, subjectId: string, decisionId: string, issued: (key: string) => boolean) {
  const d = (await listDecisions(orgId, subjectType, subjectId)).find((x) => x.id === decisionId);
  const view = d ? parseExternalLegalEvidence(d.outcome, d.evidence) : null;
  if (!view?.file || !issued(view.file.key)) throw new TRPCError({ code: "NOT_FOUND", message: "Registro sem arquivo anexado neste processo." });
  const { url } = await evidenceDownloadUrl(view.file.key, view.file.name);
  return { url, fileName: view.file.name, sha256: view.file.sha256 };
}
