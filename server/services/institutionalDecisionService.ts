/**
 * R4 / PR-07 (SEM-004) — orquestração do registro de DECISÃO INSTITUCIONAL (ratificação da contratação direta).
 *
 * Uma transação LOCAL e determinística (sem IA, S3, HTTP, e-mail ou provider remoto):
 *   1. lock da linha-pai do assunto (`SELECT … FOR UPDATE`, tenant-scoped) — serializa decisões concorrentes;
 *   2. lê a decisão já gravada com a mesma chave de idempotência e a decisão corrente do assunto;
 *   3. decide com a regra pura `planDecision` (replay | CONFLICT | insert);
 *   4. insert: grava a nova revisão (INSERT puro), reflete a ETAPA da contratação direta só quando o resultado
 *      é "ratificado" (um "não ratificado" nunca põe o workspace em status `ratificado` — INV-08) e registra o
 *      evento de timeline com id estável (= id da decisão; retry nunca duplica nem reescreve).
 * O resultado nunca vem de default, e a autoridade nunca é o usuário que clicou (INV-13): ver
 * `server/domain/institutionalDecision.ts`.
 */
import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/connection";
import { directProcurementWorkspacesTable } from "../../drizzle/schema";
import { recordProcessEvent } from "../db/procurement";
import {
  DecisionWriteRaceError, getCurrentDecision, getDecisionByIdempotencyKey, insertDecision, lockDecisionSubject,
} from "../db/institutionalDecisions";
import {
  DECISION_MESSAGES, DECISION_STALE_REVISION, planDecision, validateDecisionRequest,
  type DecisionRequest, type InstitutionalDecision,
} from "../domain/institutionalDecision";
import { brasiliaDateIso } from "../domain/brazilianDateTime";
import { validLocalDate } from "../domain/operationRecordSchedule";
import { serviceLogger } from "./observabilityService";
import type { ProcurementExecutor } from "../db/procurement";
import { runTransactionWithDeadlockRetry } from "./transactionDeadlockRetry";
import { loadDirectInstructionFacts } from "./directInstructionGuard";
import {
  directInstructionState, DIRECT_REOPENING_NOT_APPLICABLE, REOPENED_RATIFICATION_EVIDENCE_PREFIX, REOPENING_DECISION_TYPE,
  REOPENING_OUTCOME, REOPENING_SUBJECT_TYPE,
} from "../domain/directInstructionGovernance";

const log = serviceLogger("institutionalDecisionService");

/** Ratificação e reabertura registram atos JÁ praticados: data futura descreveria um ato que ainda não existe. */
function assertActNotFuture(decidedAt: string): void {
  if (decidedAt.trim() > brasiliaDateIso()) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "DIRECT_ACT_DATE_IN_FUTURE: a data do ato não pode ser futura. Nada foi registrado." });
  }
}

export interface RecordDecisionResult {
  readonly decision: InstitutionalDecision;
  /** true = retry idempotente (mesma chave + mesmo pedido): nada foi escrito. */
  readonly replayed: boolean;
}

/** Registra a ratificação (ou não ratificação) de uma contratação direta no ledger. */
export async function recordDirectProcurementRatification(request: DecisionRequest): Promise<RecordDecisionResult> {
  const startedAt = Date.now();
  const base = {
    organizationId: request.organizationId, subjectType: request.subjectType, subjectId: request.subjectId,
    recordedByUserId: request.recordedByUserId, correlationId: request.correlationId,
  };
  const validation = validateDecisionRequest(request);
  if (!validation.ok) {
    log.warn("institutional_decision_rejected", { ...base, reason: validation.code, fields: validation.fields ?? [] });
    throw new TRPCError({ code: "BAD_REQUEST", message: DECISION_MESSAGES[validation.code] });
  }
  assertActNotFuture(request.decidedAt);
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível — decisão não registrada (fail-closed)." });

  let outcome: { kind: "replay" | "insert"; decision: InstitutionalDecision } | { kind: "conflict"; code: string; currentRevision: number } | { kind: "missing" };
  try {
    outcome = await db.transaction(async (tx) => {
      const exists = await lockDecisionSubject(tx, request.organizationId, request.subjectType, request.subjectId);
      if (!exists) return { kind: "missing" as const };
      const [byKey, current] = await Promise.all([
        getDecisionByIdempotencyKey(tx, request.organizationId, request.idempotencyKey.trim()),
        getCurrentDecision(tx, request.organizationId, request.subjectType, request.subjectId),
      ]);
      const plan = planDecision(request, { byIdempotencyKey: byKey, current });
      if (plan.kind !== "insert") return plan;
      const d = plan.decision;
      await insertDecision(tx, d);
      if (d.outcome === "ratificado") {
        await tx.update(directProcurementWorkspacesTable)
          .set({ currentStage: "RATIFICATION", status: "ratificado", updatedAt: sql`CURRENT_TIMESTAMP(3)` })
          .where(and(eq(directProcurementWorkspacesTable.id, d.subjectId), eq(directProcurementWorkspacesTable.organizationId, d.organizationId)));
      }
      await recordProcessEvent({
        organizationId: d.organizationId, processId: d.subjectId, eventType: "approval",
        actor: String(d.recordedByUserId),
        summary: `Decisão de ratificação registrada (rev. ${d.revision}): ${d.outcome}; autoridade declarada: ${d.decidedByRole}${d.supersedesDecisionId ? "; substitui a decisão anterior" : ""}.`,
        refId: d.id, correlationId: d.correlationId, idempotencyKey: d.id,
      }, tx);
      return plan;
    });
  } catch (err) {
    if (err instanceof DecisionWriteRaceError) {
      log.warn("institutional_decision_conflict", { ...base, reason: DECISION_STALE_REVISION, outcome: "CONFLICT", durationMs: Date.now() - startedAt });
      throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES[DECISION_STALE_REVISION] });
    }
    throw err;
  }

  if (outcome.kind === "missing") {
    throw new TRPCError({ code: "NOT_FOUND", message: "Processo de contratação direta não encontrado nesta organização." });
  }
  if (outcome.kind === "conflict") {
    log.warn("institutional_decision_conflict", { ...base, reason: outcome.code, currentRevision: outcome.currentRevision, outcome: "CONFLICT", durationMs: Date.now() - startedAt });
    throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES[outcome.code] });
  }
  log.info(outcome.kind === "replay" ? "institutional_decision_replayed" : "institutional_decision_recorded", {
    ...base, decisionId: outcome.decision.id, revision: outcome.decision.revision,
    outcome: outcome.kind === "replay" ? "IDEMPOTENT_CONVERGENCE" : "RECORDED",
    authorityValidation: outcome.decision.authorityValidation, durationMs: Date.now() - startedAt,
  });
  return { decision: outcome.decision, replayed: outcome.kind === "replay" };
}

/**
 * PROMPT 15.1 / Frente D — REABERTURA GOVERNADA da instrução da Contratação Direta (mesmo ledger, mesmo motor de decisões).
 *
 * Mesma transação local e determinística da ratificação: lock da linha do workspace (a mesma da ratificação e da guarda de
 * escrita), leitura dos atos sob lock, regra pura `directInstructionState` (só reabre instrução `protegida`: ratificação
 * "ratificado" corrente, sem publicação nem contrato registrado), `planDecision` (CAS por revisão + idempotência) e INSERT
 * append-only. A evidência `ratification:<id>` amarra a reabertura à decisão EXATA reaberta (calculada sob lock, nunca do
 * cliente). NADA é apagado: parecer, ratificação, publicações, documentos oficiais e histórico permanecem. A reabertura NÃO
 * é revogação/anulação/nova autorização/retificação — é o registro operacional de que a instrução volta a ser corrigível e de
 * que a ratificação reaberta deixa de se aplicar à instrução atual (publicação/validação exigem nova decisão).
 */
export async function recordDirectInstructionReopening(request: Omit<DecisionRequest, "subjectType" | "decisionType" | "outcome">): Promise<RecordDecisionResult> {
  const full: DecisionRequest = {
    ...request, subjectType: REOPENING_SUBJECT_TYPE, decisionType: REOPENING_DECISION_TYPE, outcome: REOPENING_OUTCOME,
  };
  const validation = validateDecisionRequest(full);
  if (!validation.ok) throw new TRPCError({ code: "BAD_REQUEST", message: DECISION_MESSAGES[validation.code] });
  assertActNotFuture(full.decidedAt);
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível — reabertura não registrada (fail-closed)." });
  type Out = { kind: "replay" | "insert"; decision: InstitutionalDecision } | { kind: "conflict"; code: string; currentRevision: number }
    | { kind: "missing" } | { kind: "not_applicable"; message: string };
  let outcome: Out;
  try {
    outcome = await runTransactionWithDeadlockRetry({ label: "direct.instruction.reopen", organizationId: full.organizationId, correlationId: full.correlationId },
      () => db.transaction(async (raw): Promise<Out> => {
        const tx = raw as unknown as ProcurementExecutor;
        const exists = await lockDecisionSubject(tx, full.organizationId, full.subjectType, full.subjectId);
        if (!exists) return { kind: "missing" };
        const byKey = await getDecisionByIdempotencyKey(tx, full.organizationId, full.idempotencyKey.trim());
        const facts = await loadDirectInstructionFacts(tx, full.organizationId, full.subjectId);
        const state = directInstructionState(facts);
        // Replay idempotente vem antes da regra de estado (a reabertura já gravada muda o estado para "reaberta").
        if (!byKey && !state.reopenable) {
          return { kind: "not_applicable", message: state.state === "historica" ? state.message : "Não há ratificação vigente a reabrir: a instrução já está editável." };
        }
        // Replay: a amarração `ratification:<id>` gravada sob lock é reaproveitada, mas a evidência enviada pelo cliente continua
        // comparada (mesma chave + evidência diferente ⇒ conflito de idempotência, nunca replay silencioso).
        const clientEvidence = full.evidence.filter((e) => !e.startsWith(REOPENED_RATIFICATION_EVIDENCE_PREFIX));
        const binding = byKey
          ? byKey.evidence.filter((e) => e.startsWith(REOPENED_RATIFICATION_EVIDENCE_PREFIX))
          : [`${REOPENED_RATIFICATION_EVIDENCE_PREFIX}${facts.ratification!.id}`];
        const withEvidence: DecisionRequest = { ...full, evidence: [...binding, ...clientEvidence] };
        const current = await getCurrentDecision(tx, full.organizationId, full.subjectType, full.subjectId);
        const plan = planDecision(withEvidence, { byIdempotencyKey: byKey, current });
        if (plan.kind !== "insert") return plan;
        const d = plan.decision;
        await insertDecision(tx, d);
        await recordProcessEvent({
          organizationId: d.organizationId, processId: d.subjectId, eventType: "change", actor: String(d.recordedByUserId),
          summary: `Instrução reaberta para correção (rev. ${d.revision}); a ratificação anterior permanece registrada e deixa de se aplicar à instrução atual. Responsável declarado: ${d.decidedByRole}.`,
          refId: d.id, correlationId: d.correlationId, idempotencyKey: d.id,
        }, tx);
        return plan;
      }));
  } catch (err) {
    if (err instanceof DecisionWriteRaceError) throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES[DECISION_STALE_REVISION] });
    throw err;
  }
  if (outcome.kind === "missing") throw new TRPCError({ code: "NOT_FOUND", message: "Processo de contratação direta não encontrado nesta organização." });
  if (outcome.kind === "not_applicable") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${outcome.message} Nada foi registrado (${DIRECT_REOPENING_NOT_APPLICABLE}).` });
  if (outcome.kind === "conflict") throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES[outcome.code] });
  log.info(outcome.kind === "replay" ? "direct_instruction_reopening_replayed" : "direct_instruction_reopened", {
    organizationId: full.organizationId, subjectId: full.subjectId, decisionId: outcome.decision.id, revision: outcome.decision.revision,
    correlationId: full.correlationId,
  });
  return { decision: outcome.decision, replayed: outcome.kind === "replay" };
}


/**
 * C3 DOMAIN-OPERATIONAL-CLOSURE-01 — DIVULGAÇÃO DECLARADA da Contratação Direta (PNCP). Registro de ato externo (o sistema não publica nem consulta
 * o portal), no mesmo ledger e com o mesmo CAS/idempotência da ratificação. Pré-condição: ratificação corrente "ratificado". Distinto de gerar
 * documentos (que NÃO é divulgar). Nova divulgação supera a anterior (append-only, histórico preservado).
 */
export async function recordDirectProcurementPublicity(p: {
  organizationId: number; workspaceId: string; recordedByUserId: number; correlationId: string; idempotencyKey: string; expectedRevision: number;
  authorityName: string; authorityRole: string; reference: string; publishedOn: string; basisNote?: string; today: string;
}): Promise<RecordDecisionResult> {
  const reference = p.reference.trim();
  const issues: string[] = [];
  if (reference.length < 5 || reference.length > 300) issues.push("identifique a divulgação (nº de controle PNCP ou endereço; 5 a 300 caracteres)");
  if (!validLocalDate(p.publishedOn) || p.publishedOn > p.today) issues.push("data da divulgação inválida ou futura");
  if (issues.length) throw new TRPCError({ code: "BAD_REQUEST", message: `DIRECT_PUBLICITY_EVIDENCE_REQUIRED: ${issues.join("; ")}. Nada foi registrado.` });
  const replayKey = p.idempotencyKey.trim();
  const request: DecisionRequest = {
    organizationId: p.organizationId, subjectType: "direct_procurement.publicity", subjectId: p.workspaceId, decisionType: "direct_publicity",
    outcome: "divulgacao_declarada", decidedByName: p.authorityName, decidedByRole: p.authorityRole, decidedByUserId: null, decidedAt: p.publishedOn,
    basisReference: reference, reason: (p.basisNote ?? "").trim().length >= 10 ? p.basisNote!.trim() : `Divulgação da contratação direta registrada (declarada; não verificada no portal pelo sistema): ${reference}.`,
    evidence: [`reference:${reference}`, `publishedOn:${p.publishedOn}`, "verifiedBySystem:false"],
    recordedByUserId: p.recordedByUserId, expectedRevision: p.expectedRevision, idempotencyKey: replayKey, correlationId: p.correlationId,
  };
  const validation = validateDecisionRequest(request);
  if (!validation.ok) throw new TRPCError({ code: "BAD_REQUEST", message: `${DECISION_MESSAGES[validation.code]} Nada foi registrado.` });
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível — divulgação não registrada (fail-closed)." });
  try {
    const outcome = await db.transaction(async (tx) => {
      if (!(await lockDecisionSubject(tx, p.organizationId, request.subjectType, p.workspaceId))) return { kind: "missing" as const };
      const [byKey, current] = await Promise.all([
        getDecisionByIdempotencyKey(tx, p.organizationId, replayKey), getCurrentDecision(tx, p.organizationId, request.subjectType, p.workspaceId),
      ]);
      const plan = planDecision(request, { byIdempotencyKey: byKey, current });
      if (plan.kind === "insert") {
        // A ratificação é relida SOB a trava do workspace: divulgar instrução não ratificada é recusado.
        // P1 (auditoria C3): instrução REABERTA mantém o resultado "ratificado" mas a ratificação deixou de se aplicar — divulgar exige nova decisão.
        const facts = await loadDirectInstructionFacts(tx, p.organizationId, p.workspaceId, { locking: true });
        const ratNow = facts.ratification;
        if (!ratNow || ratNow.outcome !== "ratificado" || directInstructionState(facts).ratificationApplies !== true) return { kind: "not_ratified" as const };
        // A divulgação é do ato ratificado a que fica vinculada: data anterior à da ratificação corrente descreveria outro ato.
        const ratifiedOn = (await getCurrentDecision(tx, p.organizationId, "direct_procurement.ratification", p.workspaceId))?.decidedAt.slice(0, 10) ?? "";
        if (p.publishedOn < ratifiedOn) return { kind: "before_ratification" as const, ratifiedOn };
        // INTEGRATION-FINAL-02 (auditoria P1) — a divulgação fica VINCULADA à ratificação corrente (evidência `ratification:<id>`): após reabrir e
        // ratificar de novo, a divulgação anterior não vale para a nova decisão (exige nova declaração). Replay (mesma chave) não passa por aqui.
        await insertDecision(tx, { ...plan.decision, evidence: [...plan.decision.evidence, `ratification:${ratNow.id}`] });
        await recordProcessEvent({
          organizationId: p.organizationId, processId: p.workspaceId, eventType: "change", actor: String(p.recordedByUserId),
          summary: `Divulgação registrada (rev. ${plan.decision.revision}): ${reference}, em ${p.publishedOn} (ato externo declarado; o sistema não publica nem verifica o portal).`,
          refId: plan.decision.id, correlationId: p.correlationId, idempotencyKey: plan.decision.id,
        }, tx);
      }
      return plan;
    });
    if (outcome.kind === "missing") throw new TRPCError({ code: "NOT_FOUND", message: "Processo de contratação direta não encontrado nesta organização." });
    if (outcome.kind === "not_ratified") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "DIRECT_PUBLICITY_REQUIRES_RATIFICATION: a divulgação só se registra depois da ratificação. Nada foi registrado." });
    if (outcome.kind === "before_ratification") throw new TRPCError({ code: "BAD_REQUEST", message: `DIRECT_PUBLICITY_BEFORE_RATIFICATION: a divulgação informada é anterior à ratificação corrente (${outcome.ratifiedOn}). Confira a data. Nada foi registrado.` });
    if (outcome.kind === "conflict") throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES[outcome.code] });
    return { decision: outcome.decision, replayed: outcome.kind === "replay" };
  } catch (err) {
    if (err instanceof DecisionWriteRaceError) throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES[DECISION_STALE_REVISION] });
    throw err;
  }
}
