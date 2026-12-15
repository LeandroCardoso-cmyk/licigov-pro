/**
 * AI-COST-ENFORCEMENT-01 — ORÇAMENTO VINCULANTE de uma operação cognitiva (controle PREVENTIVO, antes da chamada paga).
 *
 * Um envelope é aberto pela operação de negócio (ex.: gerar ETP/TR; gerar minuta contratual com 3 copilotos) e passado
 * ao AIExecutionEngine. Antes de invocar o provedor, o engine calcula o TETO conservador da execução
 * (`domain/aiCostCeiling`) e o RESERVA no envelope; se não for demonstrável ou exceder o saldo, a execução é recusada
 * SEM chamar o provedor.
 *
 * Semântica (distinta e explícita):
 * - reservado       — teto conservador × tentativas máximas, debitado ANTES da chamada;
 * - consumido (conservador) — após a execução: teto por tentativa × tentativas INICIADAS (toda tentativa iniciada,
 *                     inclusive timeout/resposta perdida, é tratada como potencialmente faturável). Só a parte das
 *                     tentativas NÃO iniciadas volta ao saldo;
 * - estimado        — custo pelos tokens reportados pelo provedor (o mesmo cálculo do `aiUsageMeter`), informativo;
 * - confirmado      — fatura do provedor: NÃO integrada (sempre `null`). Nunca se presume custo zero.
 *
 * Concorrência: a reserva é SÍNCRONA (verificação + débito no mesmo tick, sem `await` entre eles), então execuções
 * paralelas da MESMA operação (ex.: `Promise.all` dos 3 copilotos) nunca consomem o mesmo saldo. O envelope pertence a
 * UMA operação/requisição: não é um saldo global compartilhado entre processos — reinício encerra a operação e as
 * tentativas já iniciadas ficaram limitadas pelo que foi reservado. (Teto agregado por tenant/dia entre operações exige
 * persistência própria — fora deste escopo; ver relatório.)
 *
 * Isolamento: o envelope é vinculado a (tenant, operação, correlationId); uso por outro tenant é recusado.
 * A contabilização posterior (`aiUsageMeter` → `ai_usage_ledger`) continua igual e NÃO libera saldo: falha/timeout do
 * medidor não altera o envelope.
 */
import { createHash } from "crypto";
import { structuredLog } from "./observabilityService";
import type { CostCeilingResult } from "../domain/aiCostCeiling";
import { formatUsd, usdToMicroUsd } from "../domain/aiCostCeiling";

export const COGNITIVE_BUDGET_EXCEEDED = "COGNITIVE_BUDGET_EXCEEDED";
export const COGNITIVE_COST_UNPROVABLE = "COGNITIVE_COST_UNPROVABLE";
export const COGNITIVE_BUDGET_BREACHED = "COGNITIVE_BUDGET_BREACHED";
export const COGNITIVE_BUDGET_TENANT_MISMATCH = "COGNITIVE_BUDGET_TENANT_MISMATCH";

export type CognitiveBudgetRefusalCode =
  | typeof COGNITIVE_BUDGET_EXCEEDED | typeof COGNITIVE_COST_UNPROVABLE
  | typeof COGNITIVE_BUDGET_BREACHED | typeof COGNITIVE_BUDGET_TENANT_MISMATCH;

/** Recusa PREVENTIVA (nenhuma chamada ao provedor foi feita por esta execução). Determinística: nunca re-tentada. */
export class CognitiveBudgetRefusedError extends Error {
  readonly name = "CognitiveBudgetRefusedError";
  constructor(readonly code: CognitiveBudgetRefusalCode, message: string) { super(`${code}: ${message}`); }
}

export function isCognitiveBudgetRefusal(err: unknown): err is CognitiveBudgetRefusedError {
  return err instanceof CognitiveBudgetRefusedError
    || (typeof err === "object" && err !== null && (err as { name?: unknown }).name === "CognitiveBudgetRefusedError");
}

/**
 * Orçamentos vinculantes das operações cognitivas da homologação (USD, todas as execuções e tentativas da operação).
 * Valores de OPERAÇÃO — não alteram as políticas de execução (`maxCost` das políticas segue declarativo).
 * Soma das operações autorizadas na HOM-FAST-01 (ETP + TR + Contrato) = US$ 2,00.
 */
export const COGNITIVE_OPERATION_BUDGETS_USD = {
  /** Uma geração estruturada de ETP ou TR (1 execução GENERATE_DOCUMENT). */
  document_authoring: 0.5,
  /** Uma geração de minuta contratual (3 copilotos: jurídico, contratos, agente de contratação). */
  contract_document_generation: 1.0,
} as const;
export type CognitiveOperationKind = keyof typeof COGNITIVE_OPERATION_BUDGETS_USD;

export interface CognitiveReservation {
  readonly id: string;
  readonly task: string;
  readonly perAttemptMicroUsd: number;
  readonly maxAttempts: number;
  readonly reservedMicroUsd: number;
  settled: boolean;
  consumedMicroUsd: number;
  estimatedMicroUsd: number | null;
  readonly confirmedMicroUsd: null;
}

export interface CognitiveCostBudget {
  readonly id: string;
  readonly tenantId: number;
  readonly operation: string;
  readonly correlationId: string;
  readonly limitMicroUsd: number;
  /** Debitado (reservas em aberto + consumo conservador liquidado). Nunca diminui abaixo do consumo conservador. */
  committedMicroUsd: number;
  breached: boolean;
  readonly reservations: CognitiveReservation[];
  readonly refusals: Array<{ code: CognitiveBudgetRefusalCode; task: string; detail: string }>;
}

export function openCognitiveBudget(params: { tenantId: number; operation: string; correlationId: string; limitUsd: number }): CognitiveCostBudget {
  if (!Number.isSafeInteger(params.tenantId) || params.tenantId <= 0) throw new Error("openCognitiveBudget: tenantId inválido");
  const limitMicroUsd = usdToMicroUsd(params.limitUsd);
  if (!Number.isSafeInteger(limitMicroUsd) || limitMicroUsd < 0) throw new Error("openCognitiveBudget: limite inválido");
  const id = createHash("sha256").update(`cbudget:${params.tenantId}:${params.operation}:${params.correlationId}`).digest("hex").slice(0, 20);
  return {
    id, tenantId: params.tenantId, operation: params.operation, correlationId: params.correlationId,
    limitMicroUsd, committedMicroUsd: 0, breached: false, reservations: [], refusals: [],
  };
}

export const remainingMicroUsd = (b: CognitiveCostBudget): number => Math.max(0, b.limitMicroUsd - b.committedMicroUsd);

function refuse(b: CognitiveCostBudget, code: CognitiveBudgetRefusalCode, task: string, detail: string): never {
  b.refusals.push({ code, task, detail });
  structuredLog({
    level: "warn", service: "cognitiveCostBudget", operation: "cognitive_budget_refused", outcome: "refused",
    budgetId: b.id, tenantId: b.tenantId, budgetOperation: b.operation, correlationId: b.correlationId, task, code,
    limitMicroUsd: b.limitMicroUsd, committedMicroUsd: b.committedMicroUsd,
  });
  throw new CognitiveBudgetRefusedError(code, detail);
}

/** Recusa cedo uma operação cujo piso conhecido (ex.: só a saída das N execuções planejadas) já excede o orçamento. */
export function assertBudgetFeasible(b: CognitiveCostBudget, floorMicroUsd: number | null, what: string): void {
  if (floorMicroUsd === null) refuse(b, COGNITIVE_COST_UNPROVABLE, what, "teto da operação não demonstrável antes da chamada");
  if (floorMicroUsd > remainingMicroUsd(b)) {
    refuse(b, COGNITIVE_BUDGET_EXCEEDED, what, `piso conservador ${formatUsd(floorMicroUsd)} excede o orçamento ${formatUsd(b.limitMicroUsd)} da operação`);
  }
}

/**
 * Reserva SÍNCRONA do teto de uma execução. Chamar imediatamente antes de invocar o provedor, sem `await` entre a
 * reserva e o início da chamada. Recusa: tenant divergente, envelope violado, teto não demonstrável ou acima do saldo.
 */
export function reserveExecution(b: CognitiveCostBudget, params: { tenantId: number; task: string; ceiling: CostCeilingResult }): CognitiveReservation {
  if (params.tenantId !== b.tenantId) refuse(b, COGNITIVE_BUDGET_TENANT_MISMATCH, params.task, "orçamento de outro órgão");
  if (b.breached) refuse(b, COGNITIVE_BUDGET_BREACHED, params.task, "o teto conservador foi violado nesta operação; novas chamadas bloqueadas");
  const c = params.ceiling;
  if (!c.provable) refuse(b, COGNITIVE_COST_UNPROVABLE, params.task, c.reason);
  if (c.executionMicroUsd > remainingMicroUsd(b)) {
    refuse(b, COGNITIVE_BUDGET_EXCEEDED, params.task,
      `teto da execução ${formatUsd(c.executionMicroUsd)} (${c.maxAttempts} tentativa(s) × ${formatUsd(c.perAttemptMicroUsd)}) excede o saldo ${formatUsd(remainingMicroUsd(b))}`);
  }
  b.committedMicroUsd += c.executionMicroUsd;
  const reservation: CognitiveReservation = {
    id: `${b.id}:${b.reservations.length + 1}`, task: params.task, perAttemptMicroUsd: c.perAttemptMicroUsd,
    maxAttempts: c.maxAttempts, reservedMicroUsd: c.executionMicroUsd, settled: false,
    consumedMicroUsd: c.executionMicroUsd, estimatedMicroUsd: null, confirmedMicroUsd: null,
  };
  b.reservations.push(reservation);
  structuredLog({
    level: "info", service: "cognitiveCostBudget", operation: "cognitive_budget_reserved", outcome: "reserved",
    budgetId: b.id, tenantId: b.tenantId, budgetOperation: b.operation, correlationId: b.correlationId, task: params.task,
    provider: c.provider, model: c.model, inputTokensBound: c.inputTokensBound, outputTokensBound: c.outputTokensBound,
    maxAttempts: c.maxAttempts, reservedMicroUsd: c.executionMicroUsd, committedMicroUsd: b.committedMicroUsd, limitMicroUsd: b.limitMicroUsd,
  });
  return reservation;
}

/**
 * Liquida a reserva após a execução (sucesso OU falha). Consumo conservador = teto/tentativa × tentativas INICIADAS;
 * só as tentativas nunca iniciadas voltam ao saldo. `usage` (quando reportado) gera a estimativa informativa e verifica
 * a premissa de teto: saída faturável reportada acima do teto ⇒ envelope VIOLADO (novas chamadas bloqueadas).
 * Idempotente (segunda liquidação é ignorada).
 */
export function settleExecution(b: CognitiveCostBudget, r: CognitiveReservation, params: {
  attemptsStarted: number;
  estimatedMicroUsd?: number | null;
  reportedBillableOutputTokens?: number | null;
  outputTokensBound?: number;
}): void {
  if (r.settled) return;
  const started = Math.min(Math.max(0, Math.trunc(params.attemptsStarted)), r.maxAttempts);
  const consumed = r.perAttemptMicroUsd * started;
  b.committedMicroUsd -= (r.reservedMicroUsd - consumed);
  r.consumedMicroUsd = consumed;
  r.estimatedMicroUsd = params.estimatedMicroUsd ?? null;
  r.settled = true;
  const outputViolation = typeof params.reportedBillableOutputTokens === "number" && typeof params.outputTokensBound === "number"
    && params.reportedBillableOutputTokens > params.outputTokensBound;
  const estimateViolation = typeof r.estimatedMicroUsd === "number" && r.estimatedMicroUsd > r.perAttemptMicroUsd;
  if (outputViolation || estimateViolation) {
    b.breached = true;
    // Contabiliza o reportado quando ele supera o teto (nunca subestima o consumido).
    if (typeof r.estimatedMicroUsd === "number" && r.estimatedMicroUsd > r.perAttemptMicroUsd) {
      const extra = r.estimatedMicroUsd - r.perAttemptMicroUsd;
      r.consumedMicroUsd += extra;
      b.committedMicroUsd += extra;
    }
    structuredLog({
      level: "error", service: "cognitiveCostBudget", operation: "cognitive_cost_ceiling_violation", outcome: "breached",
      budgetId: b.id, tenantId: b.tenantId, budgetOperation: b.operation, correlationId: b.correlationId, task: r.task,
      reportedBillableOutputTokens: params.reportedBillableOutputTokens ?? null, outputTokensBound: params.outputTokensBound ?? null,
      estimatedMicroUsd: r.estimatedMicroUsd, perAttemptMicroUsd: r.perAttemptMicroUsd,
    });
  }
  structuredLog({
    level: "info", service: "cognitiveCostBudget", operation: "cognitive_budget_settled", outcome: "settled",
    budgetId: b.id, tenantId: b.tenantId, budgetOperation: b.operation, correlationId: b.correlationId, task: r.task,
    attemptsStarted: started, reservedMicroUsd: r.reservedMicroUsd, consumedMicroUsd: r.consumedMicroUsd,
    estimatedMicroUsd: r.estimatedMicroUsd, confirmedMicroUsd: null, committedMicroUsd: b.committedMicroUsd,
  });
}

/** Resumo auditável (sem conteúdo/PII) — reservado × consumido conservador × estimado × confirmado (não integrado). */
export function budgetSummary(b: CognitiveCostBudget) {
  return {
    budgetId: b.id, tenantId: b.tenantId, operation: b.operation, correlationId: b.correlationId,
    limitMicroUsd: b.limitMicroUsd, committedMicroUsd: b.committedMicroUsd, remainingMicroUsd: remainingMicroUsd(b), breached: b.breached,
    reservedMicroUsd: b.reservations.reduce((s, r) => s + r.reservedMicroUsd, 0),
    consumedConservativeMicroUsd: b.reservations.reduce((s, r) => s + (r.settled ? r.consumedMicroUsd : r.reservedMicroUsd), 0),
    estimatedMicroUsd: b.reservations.every((r) => r.estimatedMicroUsd !== null) && b.reservations.length > 0
      ? b.reservations.reduce((s, r) => s + (r.estimatedMicroUsd ?? 0), 0) : null,
    confirmedMicroUsd: null,
    executions: b.reservations.length,
    refusals: b.refusals.map((x) => ({ code: x.code, task: x.task })),
  };
}
