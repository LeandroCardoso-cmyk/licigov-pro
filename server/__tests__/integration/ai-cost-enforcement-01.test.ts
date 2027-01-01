/**
 * AI-COST-ENFORCEMENT-01 — controle PREVENTIVO de consumo cognitivo (HF-R03-COST-01).
 *
 * Determinístico: adapters SIMULADOS (nenhuma chamada paga, nenhuma rede), tarifas da tabela versionada do repositório.
 * Cobre CA-AIC01..CA-AIC10: modelo/tarifa, limites de entrada/saída, tentativas, recusa antes da chamada, concorrência
 * dos 3 copilotos, replay, timeout/falha do medidor, isolamento, uso do motor existente e compatibilidade sem orçamento.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Replay (A1) — idempotência simulada sem banco: a chave "replay-done" já foi concluída com um snapshot autoritativo.
vi.mock("../../services/idempotencyService", async (orig) => {
  const real = await orig<typeof import("../../services/idempotencyService")>();
  return {
    ...real,
    checkIdempotency: vi.fn(async (key: string) => key === "replay-done"
      ? { status: "completed", payloadMismatch: false, response: { execution: { response: { content: "cache" }, context: { id: "orig" }, stages: [] }, lineage: { executionId: "orig" } } }
      : { status: "new" }),
    saveIdempotencyResult: vi.fn(async () => undefined),
    failIdempotencyKey: vi.fn(async () => undefined),
  };
});
// Medidor: falha controlável (CA-AIC07). Por padrão delega ao real (sem banco ⇒ no-op).
const meterState = { fail: false };
vi.mock("../../services/aiUsageMeter", async (orig) => {
  const real = await orig<typeof import("../../services/aiUsageMeter")>();
  return {
    ...real,
    recordAiUsage: vi.fn(async (...args: Parameters<typeof real.recordAiUsage>) => {
      if (meterState.fail) throw new Error("ai_usage_ledger indisponível (simulado)");
      return real.recordAiUsage(...args);
    }),
  };
});
vi.mock("../../services/cognitive/provenanceCapture", async (orig) => {
  const real = await orig<Record<string, unknown>>();
  return { ...real, recordReplayMarker: vi.fn(async () => undefined) };
});

import { setActiveProvider } from "../../_core/ai/providerAdapter";
import type { AIProvider, AIGenerateOptions, AIGenerateResult } from "../../_core/ai/types";
import { AI_CONFIG } from "../../config/ai";
import {
  computeExecutionCostCeiling, inputTokensUpperBound, PER_MESSAGE_OVERHEAD_TOKENS, PER_REQUEST_OVERHEAD_TOKENS, usdToMicroUsd,
} from "../../domain/aiCostCeiling";
import type { AiPriceEntry } from "../../domain/aiCostMethodology";
import {
  openCognitiveBudget, reserveExecution, settleExecution, remainingMicroUsd, budgetSummary, assertBudgetFeasible,
  CognitiveBudgetRefusedError, COGNITIVE_OPERATION_BUDGETS_USD, COGNITIVE_BUDGET_EXCEEDED, COGNITIVE_COST_UNPROVABLE,
  COGNITIVE_BUDGET_BREACHED, COGNITIVE_BUDGET_TENANT_MISMATCH,
} from "../../services/cognitiveCostBudget";
import { executeCognitiveTask, plannedOutputCostFloorMicroUsd } from "../../services/aiExecutionEngine";
import { orchestrateMultiCopilot } from "../../services/workspaceOrchestratorService";
import { COPILOT_TASK } from "../../services/copilotReasoningService";
import { CONTRACT_DOMAIN_COPILOTS } from "../../domain/contractWorkspace";
import { buildOfficialKnowledgeCorpus } from "../../services/officialCorpus/officialCorpusBuilder";
import { generateStructuredAuthoring, buildMockProviderAuthoring } from "../../services/authoring/structuredAuthoringService";

const DEC_15 = new Date("2026-12-15T12:00:00Z");
const BASE = {
  provider: "gemini", model: "gemini-3.8-flash", at: DEC_15, messages: [{ content: "abc" }], maxOutputTokens: 1000,
  maxAttempts: 2, windowMs: 60_000, reasoning: "within_max_output" as const,
};

type Behavior = "ok" | "transient" | "deterministic" | "overrun";
function fakeProvider(opts: { name?: string; modelId?: string | undefined; behaviors?: Behavior[]; delayMs?: number }) {
  const calls: AIGenerateOptions[] = [];
  const behaviors = opts.behaviors ?? ["ok"];
  const provider: AIProvider = {
    name: opts.name ?? "gemini",
    modelId: "modelId" in opts ? opts.modelId : "gemini-3.8-flash",
    generateText: async () => "",
    generate: async (o: AIGenerateOptions): Promise<AIGenerateResult> => {
      calls.push(o);
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      const b = behaviors[Math.min(calls.length - 1, behaviors.length - 1)];
      if (b === "transient") throw Object.assign(new Error("503 Service Unavailable"), { status: 503 });
      if (b === "deterministic") throw Object.assign(new Error("400 INVALID_ARGUMENT"), { status: 400 });
      const out = b === "overrun" ? (o.maxTokens ?? 0) + 10 : 50;
      return { text: "Análise fundamentada (Lei 14.133/2021, art. 92).", finishReason: "stop", usage: { inputTokens: 400, outputTokens: out, totalTokens: 400 + out } };
    },
  };
  return { provider, calls };
}
const taskInput = (over: Partial<Parameters<typeof executeCognitiveTask>[0]> = {}): Parameters<typeof executeCognitiveTask>[0] => ({
  task: "CONTRACT_REASONING", tenantId: 3, userId: "6", correlationId: `aic-${Math.random()}`,
  query: "Analisar cláusulas obrigatórias de um contrato sintético.", businessDomain: "contratos", maxOutputTokens: 2000, ...over,
});

/** Orçamentos anteriores a 01/01/2027 (HOM-FAST-01). Literais: o histórico não pode acompanhar o padrão vigente. */
const BUDGETS_2026 = { document: 0.5, contract: 1 } as const;
/** Fixa só a data (os temporizadores seguem reais): a tarifa tem vigência, e o valor esperado não pode depender do dia em que o teste roda. */
const onDate = (iso: string | Date) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(iso) });

afterEach(() => { vi.useRealTimers(); setActiveProvider(null); meterState.fail = false; });

// ─── CA-AIC01 — modelo e tarifa aplicáveis ─────────────────────────────────────────
describe("CA-AIC01 — modelo efetivo e tarifa versionada", () => {
  it("gemini-3.8-flash em 15/12/2026: US$ 0,75/MTok entrada e US$ 3,75/MTok saída (tabela 2026-12-09.v2)", () => {
    const r = computeExecutionCostCeiling(BASE);
    expect(r.provable).toBe(true);
    if (!r.provable) return;
    expect(r.model).toBe("gemini-3.8-flash");
    expect(r.priceVersionEntry).toMatchObject({ inputMicroUsdPerKTok: 750, outputMicroUsdPerKTok: 3750 });
  });
  it("modelo SOBRESCRITO (AI_MODEL=gemini-2.5-flash) usa a tarifa do modelo efetivo, não a intenção da política", () => {
    const r = computeExecutionCostCeiling({ ...BASE, model: "gemini-2.5-flash" });
    expect(r.provable && r.priceVersionEntry).toMatchObject({ inputMicroUsdPerKTok: 300, outputMicroUsdPerKTok: 2500 });
  });
  it("tarifa DESCONHECIDA, modelo ausente, alias móvel ou provedor divergente ⇒ não demonstrável (fail-closed)", () => {
    expect(computeExecutionCostCeiling({ ...BASE, model: "gemini-9-ultra" }).provable).toBe(false);
    expect(computeExecutionCostCeiling({ ...BASE, model: undefined }).provable).toBe(false);
    expect(computeExecutionCostCeiling({ ...BASE, model: "gemini-flash-latest" }).provable).toBe(false);
    expect(computeExecutionCostCeiling({ ...BASE, provider: "openai" }).provable).toBe(false);
    expect(computeExecutionCostCeiling({ ...BASE, provider: "controlled-test-provider" }).provable).toBe(false);
  });
  it("mudança ANUNCIADA de tarifa dentro da janela da execução usa a tarifa MAIOR (31/12 → 01/01/2027)", () => {
    const r = computeExecutionCostCeiling({ ...BASE, at: new Date("2026-12-31T23:59:30Z"), windowMs: 120_000 });
    expect(r.provable && r.priceVersionEntry).toMatchObject({ inputMicroUsdPerKTok: 1500, outputMicroUsdPerKTok: 7500, effectiveFrom: "2027-01-01T00:00:00Z" });
  });
  it("cronograma ambíguo (duas vigências iguais) ⇒ sem preço ⇒ não demonstrável", () => {
    const dup: AiPriceEntry = {
      provider: "gemini", model: "gemini-3.8-flash", tier: "paid_standard", effectiveFrom: null,
      inputMicroUsdPerKTok: 1, outputMicroUsdPerKTok: 1, cachedInputMicroUsdPerKTok: null, currency: "USD", source: "t", sourceUrl: null, consultedOn: null,
    };
    expect(computeExecutionCostCeiling({ ...BASE, priceOptions: { schedule: [dup, dup] } }).provable).toBe(false);
  });
});

// ─── CA-AIC02 — limites faturáveis de entrada e saída ─────────────────────────────
describe("CA-AIC02 — entrada e saída delimitadas antes da chamada", () => {
  it("entrada ≥ bytes UTF-8 de system + mensagens + responseSchema + sobrecarga (multibyte conta por byte)", () => {
    const msgs = [{ content: "ação" }, { content: "x".repeat(100) }];
    const schema = { name: "s", schema: { type: "object", properties: { a: { type: "string" } } } };
    const expected = PER_REQUEST_OVERHEAD_TOKENS + (Buffer.byteLength("ação") + PER_MESSAGE_OVERHEAD_TOKENS) + (100 + PER_MESSAGE_OVERHEAD_TOKENS)
      + Buffer.byteLength(JSON.stringify(schema.schema)) + 1 + PER_MESSAGE_OVERHEAD_TOKENS;
    expect(inputTokensUpperBound(msgs, schema)).toBe(expected);
    expect(Buffer.byteLength("ação")).toBeGreaterThan("ação".length);
  });
  it("saída faturável limitada por maxOutputTokens; teto ausente/ inválido ⇒ não demonstrável", () => {
    const r = computeExecutionCostCeiling(BASE);
    expect(r.provable && r.outputTokensBound).toBe(1000);
    expect(computeExecutionCostCeiling({ ...BASE, maxOutputTokens: 0 }).provable).toBe(false);
    expect(computeExecutionCostCeiling({ ...BASE, maxOutputTokens: 1.5 }).provable).toBe(false);
  });
  it("cálculo exato e arredondado para cima: (entrada × 750 + 1000 × 3750) / 1000 por tentativa", () => {
    const r = computeExecutionCostCeiling(BASE);
    if (!r.provable) throw new Error("esperado demonstrável");
    const inTok = inputTokensUpperBound(BASE.messages);
    expect(r.perAttemptMicroUsd).toBe(Math.ceil((inTok * 750 + 1000 * 3750) / 1000));
  });
});

// ─── CA-AIC03 — todas as tentativas ───────────────────────────────────────────────
describe("CA-AIC03 — tentativas potencialmente faturáveis", () => {
  it("teto da execução = teto por tentativa × tentativas máximas (clamp efetivo do executor)", () => {
    for (const n of [1, 2, 5]) {
      const r = computeExecutionCostCeiling({ ...BASE, maxAttempts: n });
      expect(r.provable && r.executionMicroUsd).toBe(r.provable ? r.perAttemptMicroUsd * n : -1);
    }
    expect(computeExecutionCostCeiling({ ...BASE, maxAttempts: 0 }).provable).toBe(false);
  });
  it("engine: retry transitório (503 → ok) consome 2 tentativas; tentativa nunca iniciada volta ao saldo", async () => {
    const { provider, calls } = fakeProvider({ behaviors: ["transient", "ok"] });
    setActiveProvider(provider);
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 1 });
    const exec = await executeCognitiveTask(taskInput({ costBudget: b }));
    expect(calls).toHaveLength(2);
    expect(exec.costGuard?.attemptsStarted).toBe(2);
    const ceiling = exec.costGuard!.ceiling;
    if (!ceiling.provable) throw new Error("esperado demonstrável");
    expect(ceiling.maxAttempts).toBe(AI_CONFIG.maxAttempts);
    expect(b.committedMicroUsd).toBe(ceiling.perAttemptMicroUsd * 2);
  });
  it("erro determinístico (400) na 1ª tentativa: 1 tentativa consumida, a não iniciada é liberada", async () => {
    const { provider, calls } = fakeProvider({ behaviors: ["deterministic"] });
    setActiveProvider(provider);
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 1 });
    await expect(executeCognitiveTask(taskInput({ costBudget: b }))).rejects.toThrow(/400/);
    expect(calls).toHaveLength(1);
    expect(b.reservations[0].consumedMicroUsd).toBe(b.reservations[0].perAttemptMicroUsd);
    expect(b.committedMicroUsd).toBe(b.reservations[0].perAttemptMicroUsd);
  });
});

// ─── CA-AIC04 — recusa antes da chamada paga ──────────────────────────────────────
describe("CA-AIC04 — operação acima do orçamento recusada ANTES do provedor", () => {
  it("fronteira: saldo == teto é aceito; teto = saldo + 1 µUSD é recusado", () => {
    const ceiling = computeExecutionCostCeiling(BASE);
    if (!ceiling.provable) throw new Error("esperado demonstrável");
    const exact = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: ceiling.executionMicroUsd / 1_000_000 });
    expect(() => reserveExecution(exact, { tenantId: 3, task: "x", ceiling })).not.toThrow();
    expect(remainingMicroUsd(exact)).toBe(0);
    const short = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: (ceiling.executionMicroUsd - 1) / 1_000_000 });
    expect(() => reserveExecution(short, { tenantId: 3, task: "x", ceiling })).toThrow(COGNITIVE_BUDGET_EXCEEDED);
    expect(short.committedMicroUsd).toBe(0);
  });
  it("engine: orçamento insuficiente ⇒ CognitiveBudgetRefusedError e ZERO chamadas ao provedor", async () => {
    const { provider, calls } = fakeProvider({});
    setActiveProvider(provider);
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 0.000001 });
    await expect(executeCognitiveTask(taskInput({ costBudget: b }))).rejects.toBeInstanceOf(CognitiveBudgetRefusedError);
    expect(calls).toHaveLength(0);
    expect(b.refusals[0].code).toBe(COGNITIVE_BUDGET_EXCEEDED);
  });
  it("engine: tarifa desconhecida (modelo sobrescrito sem preço) ⇒ recusa sem chamada", async () => {
    const { provider, calls } = fakeProvider({ modelId: "gemini-9-ultra" });
    setActiveProvider(provider);
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 2 });
    await expect(executeCognitiveTask(taskInput({ costBudget: b }))).rejects.toThrow(COGNITIVE_COST_UNPROVABLE);
    expect(calls).toHaveLength(0);
  });
  it("engine: sem modelId efetivo ⇒ recusa sem chamada", async () => {
    const { provider, calls } = fakeProvider({ modelId: undefined });
    setActiveProvider(provider);
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 2 });
    await expect(executeCognitiveTask(taskInput({ costBudget: b }))).rejects.toThrow(COGNITIVE_COST_UNPROVABLE);
    expect(calls).toHaveLength(0);
  });
  it("ETP: autoria estruturada (motor existente) recusa com PRECONDITION_FAILED sem chamar o provedor", async () => {
    const { provider, calls } = fakeProvider({});
    setActiveProvider(provider);
    const corpus = buildOfficialKnowledgeCorpus({ correlationId: "aic-corpus" });
    const tiny = openCognitiveBudget({ tenantId: 3, operation: "document_authoring:etp", correlationId: "c", limitUsd: 0.01 });
    await expect(generateStructuredAuthoring({
      organizationId: 3, kind: "etp", object: "Resmas de papel (SINTÉTICO)", correlationId: "aic-etp", actorUserId: 6, corpus, costBudget: tiny,
    })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(calls).toHaveLength(0);
  });
});

// ─── CA-AIC05 — 3 copilotos concorrentes ───────────────────────────────────────────
describe("CA-AIC05 — orçamento agregado entre os três copilotos concorrentes", () => {
  it("reserva síncrona: com saldo para 2 execuções, 3 paralelas ⇒ exatamente 2 chamadas e 1 recusa", async () => {
    const { provider, calls } = fakeProvider({ delayMs: 20 });
    setActiveProvider(provider);
    // Teto REAL de uma execução (mesma consulta ⇒ mesmo teto), medido com um orçamento amplo.
    const probeExec = await executeCognitiveTask(taskInput({ costBudget: openCognitiveBudget({ tenantId: 3, operation: "p", correlationId: "p", limitUsd: 5 }) }));
    const probe = probeExec.costGuard!.ceiling;
    if (!probe.provable) throw new Error("esperado demonstrável");
    calls.length = 0;
    // Saldo para 2,5 execuções: as 3 reservam ANTES de qualquer liquidação (chamadas em voo) ⇒ só 2 cabem.
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: Math.floor(probe.executionMicroUsd * 2.5) / 1_000_000 });
    const results = await Promise.allSettled([0, 1, 2].map(() => executeCognitiveTask(taskInput({ costBudget: b }))));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(b.committedMicroUsd).toBeLessThanOrEqual(b.limitMicroUsd);
  });
  it("orquestrador real dos copilotos contratuais compartilha o MESMO orçamento; recusa vira estado 'failed', nunca análise", async () => {
    const { provider, calls } = fakeProvider({});
    setActiveProvider(provider);
    const b = openCognitiveBudget({ tenantId: 3, operation: "contract_document_generation:contrato", correlationId: "c", limitUsd: 0.000001 });
    const res = await orchestrateMultiCopilot({
      organizationId: 3, request: "Elaborar minuta de contrato sintético", copilotTypes: CONTRACT_DOMAIN_COPILOTS, correlationId: "aic-mco", costBudget: b,
    });
    expect(calls).toHaveLength(0);
    expect(res.perCopilot.every((p) => p.execution.status === "failed" && p.execution.errorCode === "CognitiveBudgetRefusedError")).toBe(true);
    expect(b.refusals).toHaveLength(3);
  });
  it("orquestrador com o orçamento de 2026 (US$ 1,00) na tarifa de 2026: 3 chamadas, total reservado ≤ orçamento", async () => {
    onDate(DEC_15);
    const { provider, calls } = fakeProvider({});
    setActiveProvider(provider);
    const b = openCognitiveBudget({ tenantId: 3, operation: "contract_document_generation:contrato", correlationId: "c", limitUsd: BUDGETS_2026.contract });
    const res = await orchestrateMultiCopilot({
      organizationId: 3, request: "Elaborar minuta de contrato sintético", copilotTypes: CONTRACT_DOMAIN_COPILOTS, correlationId: "aic-mco2", costBudget: b,
    });
    expect(calls).toHaveLength(3);
    expect(res.perCopilot.every((p) => p.execution.status === "completed")).toBe(true);
    const s = budgetSummary(b);
    expect(s.executions).toBe(3);
    expect(s.consumedConservativeMicroUsd).toBeLessThanOrEqual(usdToMicroUsd(1));
    expect(s.confirmedMicroUsd).toBeNull();
  });
  it("na tarifa de 01/01/2027 o teto antigo (US$ 1,00) NÃO cobre os 3 copilotos: o orquestrador isolado recusa o excedente e o serviço de contrato recusa tudo antes da 1ª chamada; o padrão vigente cobre", async () => {
    onDate("2027-01-01T00:00:00Z");
    const generate = async (limitUsd: number) => {
      const { provider, calls } = fakeProvider({});
      setActiveProvider(provider);
      const costBudget = openCognitiveBudget({ tenantId: 3, operation: "contract_document_generation:contrato", correlationId: "c", limitUsd });
      const res = await orchestrateMultiCopilot({ organizationId: 3, request: "Elaborar minuta de contrato sintético", copilotTypes: CONTRACT_DOMAIN_COPILOTS, correlationId: `aic-2027-${limitUsd}`, costBudget });
      return { calls: calls.length, refused: res.perCopilot.filter((p) => p.execution.status === "failed" && p.execution.errorCode === "CognitiveBudgetRefusedError").length };
    };
    expect(await generate(BUDGETS_2026.contract)).toEqual({ calls: 2, refused: 1 }); // sem os manuais antigos no contexto, a entrada encolheu
    expect(await generate(DEFAULT_COGNITIVE_OPERATION_BUDGETS_USD.contract_document_generation)).toEqual({ calls: 3, refused: 0 });
    // Viabilidade conferida por `contractService` antes de qualquer chamada: a geração real nem começa com US$ 1,00.
    const feasible = (limitUsd: number) => () => assertBudgetFeasible(
      openCognitiveBudget({ tenantId: 3, operation: "contract_document_generation:contrato", correlationId: "c", limitUsd }),
      plannedOutputCostFloorMicroUsd(CONTRACT_DOMAIN_COPILOTS.map((c) => COPILOT_TASK[c])), "contract_document_generation");
    expect(feasible(BUDGETS_2026.contract)).toThrow(COGNITIVE_BUDGET_EXCEEDED);
    expect(feasible(DEFAULT_COGNITIVE_OPERATION_BUDGETS_USD.contract_document_generation)).not.toThrow();
  });
  it("piso planejado (só saída) dos 3 copilotos com o pipeline efetivo e recusa antecipada quando inviável", () => {
    const { provider } = fakeProvider({});
    setActiveProvider(provider);
    const floor = plannedOutputCostFloorMicroUsd(CONTRACT_DOMAIN_COPILOTS.map((c) => COPILOT_TASK[c]));
    // 3 execuções × tentativas × 32.000 tok × US$ 3,75/MTok (+ sobrecarga mínima de entrada).
    expect(floor).toBeGreaterThanOrEqual(3 * AI_CONFIG.maxAttempts * 120_000);
    const small = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 0.1 });
    expect(() => assertBudgetFeasible(small, floor, "contract")).toThrow(COGNITIVE_BUDGET_EXCEEDED);
    expect(() => assertBudgetFeasible(small, null, "contract")).toThrow(COGNITIVE_COST_UNPROVABLE);
    setActiveProvider(fakeProvider({ modelId: "gemini-9-ultra" }).provider);
    expect(plannedOutputCostFloorMicroUsd(["CONTRACT_REASONING"])).toBeNull();
  });
});

// ─── CA-AIC06 — replay ─────────────────────────────────────────────────────────────
describe("CA-AIC06 — replay não chama o provedor nem reserva", () => {
  it("chave concluída ⇒ resultado autoritativo do cache, zero chamadas, zero reserva", async () => {
    const { provider, calls } = fakeProvider({});
    setActiveProvider(provider);
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 1 });
    const exec = await executeCognitiveTask(taskInput({ costBudget: b, idempotencyKey: "replay-done", actorUserId: 6 }));
    expect(exec.replayed).toBe(true);
    expect(calls).toHaveLength(0);
    expect(b.reservations).toHaveLength(0);
    expect(b.committedMicroUsd).toBe(0);
  });
});

// ─── CA-AIC07 — timeout / falha do medidor ─────────────────────────────────────────
describe("CA-AIC07 — timeout e falha de contabilização não liberam saldo de forma insegura", () => {
  it("falhas transitórias em TODAS as tentativas (ex.: timeout/resposta perdida): todas as tentativas permanecem consumidas", async () => {
    const { provider, calls } = fakeProvider({ behaviors: ["transient"] });
    setActiveProvider(provider);
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 1 });
    await expect(executeCognitiveTask(taskInput({ costBudget: b }))).rejects.toThrow(/503/);
    expect(calls).toHaveLength(AI_CONFIG.maxAttempts);
    expect(b.committedMicroUsd).toBe(b.reservations[0].reservedMicroUsd);
  });
  it("falha do medidor (ai_usage_ledger) após a resposta: reserva já liquidada de forma conservadora, nada liberado", async () => {
    meterState.fail = true;
    const { provider } = fakeProvider({});
    setActiveProvider(provider);
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 1 });
    await expect(executeCognitiveTask(taskInput({ costBudget: b }))).rejects.toThrow(/indisponível/);
    expect(b.reservations[0].settled).toBe(true);
    expect(b.committedMicroUsd).toBe(b.reservations[0].perAttemptMicroUsd);
  });
  it("saída reportada ACIMA do teto (premissa violada) ⇒ envelope violado e nova chamada recusada sem provedor", async () => {
    const { provider, calls } = fakeProvider({ behaviors: ["overrun", "ok"] });
    setActiveProvider(provider);
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 1 });
    await executeCognitiveTask(taskInput({ costBudget: b }));
    expect(b.breached).toBe(true);
    await expect(executeCognitiveTask(taskInput({ costBudget: b }))).rejects.toThrow(COGNITIVE_BUDGET_BREACHED);
    expect(calls).toHaveLength(1);
  });
  it("liquidação é idempotente (segunda liquidação ignorada)", () => {
    const ceiling = computeExecutionCostCeiling(BASE);
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 1 });
    const r = reserveExecution(b, { tenantId: 3, task: "x", ceiling });
    settleExecution(b, r, { attemptsStarted: 1 });
    const after = b.committedMicroUsd;
    settleExecution(b, r, { attemptsStarted: 0 });
    expect(b.committedMicroUsd).toBe(after);
  });
});

// ─── CA-AIC08 — isolamento ─────────────────────────────────────────────────────────
describe("CA-AIC08 — isolamento entre tenants e operações", () => {
  it("orçamento de outro tenant é recusado sem chamar o provedor", async () => {
    const { provider, calls } = fakeProvider({});
    setActiveProvider(provider);
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 1 });
    await expect(executeCognitiveTask(taskInput({ tenantId: 4, costBudget: b }))).rejects.toThrow(COGNITIVE_BUDGET_TENANT_MISMATCH);
    expect(calls).toHaveLength(0);
  });
  it("identidade do envelope é derivada de (tenant, operação, correlationId) e operações não compartilham saldo", () => {
    const a = openCognitiveBudget({ tenantId: 3, operation: "document_authoring:etp", correlationId: "c1", limitUsd: 0.5 });
    const t = openCognitiveBudget({ tenantId: 3, operation: "document_authoring:tr", correlationId: "c1", limitUsd: 0.5 });
    const o = openCognitiveBudget({ tenantId: 4, operation: "document_authoring:etp", correlationId: "c1", limitUsd: 0.5 });
    expect(new Set([a.id, t.id, o.id]).size).toBe(3);
    const ceiling = computeExecutionCostCeiling(BASE);
    reserveExecution(a, { tenantId: 3, task: "x", ceiling });
    expect(t.committedMicroUsd).toBe(0);
    expect(() => openCognitiveBudget({ tenantId: 0, operation: "x", correlationId: "c", limitUsd: 1 })).toThrow();
  });
});

// ─── CA-AIC09/10 — motor existente e compatibilidade ──────────────────────────────
describe("CA-AIC09/10 — motor existente preservado; sem orçamento o comportamento anterior é mantido", () => {
  let consoleWarn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined); });
  afterEach(() => consoleWarn.mockRestore());
  it("sem costBudget: provider de teste sem tarifa NÃO é bloqueado (teto 'não demonstrável' só informado)", async () => {
    const { provider, calls } = fakeProvider({ name: "controlled-test-provider", modelId: undefined });
    setActiveProvider(provider);
    const exec = await executeCognitiveTask(taskInput());
    expect(calls).toHaveLength(1);
    expect(exec.costGuard?.enforced).toBe(false);
    expect(exec.costGuard?.ceiling.provable).toBe(false);
    expect(exec.stages.map((s) => s.stage)).not.toContain("cost_guard");
  });
  it("com costBudget as etapas oficiais e os parâmetros enviados ao provedor não mudam (mesmo maxTokens/mensagens)", async () => {
    onDate(DEC_15);
    const { provider, calls } = fakeProvider({});
    setActiveProvider(provider);
    const without = await executeCognitiveTask(taskInput());
    const b = openCognitiveBudget({ tenantId: 3, operation: "t", correlationId: "c", limitUsd: 1 });
    const exec = await executeCognitiveTask(taskInput({ costBudget: b }));
    expect(exec.stages.map((s) => s.stage)).toEqual(without.stages.map((s) => s.stage));
    expect(calls[1].maxTokens).toBe(2000);
    expect(calls[1].messages).toEqual(calls[0].messages);
    expect(exec.costGuard?.enforced).toBe(true);
    expect(exec.costGuard?.estimatedMicroUsd).toBe(Math.ceil((400 * 750 + 50 * 3750) / 1000));
  });
  it("ETP pelo motor existente (mock offline) gera normalmente dentro do orçamento oficial da operação", async () => {
    const corpus = buildOfficialKnowledgeCorpus({ correlationId: "aic-corpus-ok" });
    const b = openCognitiveBudget({ tenantId: 3, operation: "document_authoring:etp", correlationId: "c", limitUsd: COGNITIVE_OPERATION_BUDGETS_USD.document_authoring });
    // Sem provider configurado em teste ⇒ MockAIProvider (custo zero, AI-015 autoriza só em dev/test).
    const res = await generateStructuredAuthoring({ organizationId: 3, kind: "etp", object: "Resmas de papel (SINTÉTICO)", correlationId: "aic-etp-ok", actorUserId: 6, corpus, costBudget: b });
    expect(res.structured.sections.length).toBeGreaterThan(0);
    expect(b.reservations).toHaveLength(1);
    expect(buildMockProviderAuthoring).toBeTypeOf("function");
  });
  it("orçamentos padrão de ETP + TR + Contrato somam US$ 4,00 desde 01/01/2027 (eram US$ 2,00 na HOM-FAST-01)", () => {
    const d = DEFAULT_COGNITIVE_OPERATION_BUDGETS_USD;
    expect(usdToMicroUsd(d.document_authoring * 2 + d.contract_document_generation)).toBe(4_000_000);
    expect(usdToMicroUsd(BUDGETS_2026.document * 2 + BUDGETS_2026.contract)).toBe(2_000_000);
  });
});

// ─── Auditoria P1-1 — tarifa anunciada de 01/01/2027 e orçamentos configuráveis ─────────────
import { resolveCognitiveOperationBudgetsUsd, DEFAULT_COGNITIVE_OPERATION_BUDGETS_USD } from "../../config/ai";
describe("Auditoria P1-1 — mudança de tarifa (01/01/2027) é recusada antes da IA e o orçamento é decisão explícita", () => {
  const etpLike = { ...BASE, maxOutputTokens: 32_000, maxAttempts: 2, messages: [{ content: "x".repeat(24_000) }] };
  it("com a tarifa de 2027 o teto antigo (US$ 0,50) recusa o ETP ANTES da chamada; o padrão vigente (US$ 1,00) cobre", () => {
    const c = computeExecutionCostCeiling({ ...etpLike, at: new Date("2027-01-02T12:00:00Z") });
    if (!c.provable) throw new Error("esperado demonstrável");
    expect(c.priceVersionEntry).toMatchObject({ inputMicroUsdPerKTok: 1500, outputMicroUsdPerKTok: 7500 });
    const b = openCognitiveBudget({ tenantId: 3, operation: "document_authoring:etp", correlationId: "c", limitUsd: BUDGETS_2026.document });
    expect(() => reserveExecution(b, { tenantId: 3, task: "GENERATE_DOCUMENT", ceiling: c })).toThrow(COGNITIVE_BUDGET_EXCEEDED);
    const raised = openCognitiveBudget({ tenantId: 3, operation: "document_authoring:etp", correlationId: "c", limitUsd: DEFAULT_COGNITIVE_OPERATION_BUDGETS_USD.document_authoring });
    expect(() => reserveExecution(raised, { tenantId: 3, task: "GENERATE_DOCUMENT", ceiling: c })).not.toThrow();
  });
  it("a virada é em UTC: no último segundo de 2026 o teto antigo ainda cobre o ETP; à meia-noite já não", () => {
    const reserve = (at: string) => () => {
      const ceiling = computeExecutionCostCeiling({ ...etpLike, windowMs: 0, at: new Date(at) });
      if (!ceiling.provable) throw new Error("esperado demonstrável");
      return reserveExecution(openCognitiveBudget({ tenantId: 3, operation: "document_authoring:etp", correlationId: "c", limitUsd: BUDGETS_2026.document }), { tenantId: 3, task: "GENERATE_DOCUMENT", ceiling });
    };
    expect(reserve("2026-12-31T23:59:59Z")).not.toThrow();
    expect(reserve("2027-01-01T00:00:00Z")).toThrow(COGNITIVE_BUDGET_EXCEEDED);
  });
  it("o padrão vigente segue sendo TETO: segunda execução, mais tentativas ou entrada maior que não cabem são recusadas antes da IA", () => {
    const at = new Date("2027-01-02T12:00:00Z");
    const open = () => openCognitiveBudget({ tenantId: 3, operation: "document_authoring:tr", correlationId: "c", limitUsd: DEFAULT_COGNITIVE_OPERATION_BUDGETS_USD.document_authoring });
    const ceiling = (over: Partial<typeof etpLike>) => { const c = computeExecutionCostCeiling({ ...etpLike, at, ...over }); if (!c.provable) throw new Error("esperado demonstrável"); return c; };
    const b = open();
    reserveExecution(b, { tenantId: 3, task: "GENERATE_DOCUMENT", ceiling: ceiling({}) });
    expect(() => reserveExecution(b, { tenantId: 3, task: "GENERATE_DOCUMENT", ceiling: ceiling({}) })).toThrow(COGNITIVE_BUDGET_EXCEEDED);
    for (const over of [{ maxAttempts: 5 }, { messages: [{ content: "x".repeat(400_000) }] }]) {
      expect(() => reserveExecution(open(), { tenantId: 3, task: "GENERATE_DOCUMENT", ceiling: ceiling(over) })).toThrow(COGNITIVE_BUDGET_EXCEEDED);
    }
  });
  it("orçamentos: defaults de 01/01/2027; ENV válido sobrescreve; inválido/negativo/acima de US$ 10 ⇒ default", () => {
    expect(resolveCognitiveOperationBudgetsUsd({})).toEqual({ document_authoring: 1, contract_document_generation: 2, direct_justification_suggestion: 0.5 });
    expect(resolveCognitiveOperationBudgetsUsd({ AI_BUDGET_DOCUMENT_AUTHORING_USD: "1.2", AI_BUDGET_CONTRACT_GENERATION_USD: "2.5", AI_BUDGET_DIRECT_JUSTIFICATION_USD: "0.3" }))
      .toEqual({ document_authoring: 1.2, contract_document_generation: 2.5, direct_justification_suggestion: 0.3 });
    for (const bad of ["abc", "-1", "0", "11", "1e3", " "]) {
      expect(resolveCognitiveOperationBudgetsUsd({ AI_BUDGET_DOCUMENT_AUTHORING_USD: bad }).document_authoring).toBe(1);
      expect(resolveCognitiveOperationBudgetsUsd({ AI_BUDGET_CONTRACT_GENERATION_USD: bad }).contract_document_generation).toBe(2);
    }
    expect(COGNITIVE_OPERATION_BUDGETS_USD).toEqual(resolveCognitiveOperationBudgetsUsd({
      AI_BUDGET_DOCUMENT_AUTHORING_USD: process.env.AI_BUDGET_DOCUMENT_AUTHORING_USD,
      AI_BUDGET_CONTRACT_GENERATION_USD: process.env.AI_BUDGET_CONTRACT_GENERATION_USD,
      AI_BUDGET_DIRECT_JUSTIFICATION_USD: process.env.AI_BUDGET_DIRECT_JUSTIFICATION_USD,
    }));
  });
  it("piso planejado usa o provider EFETIVO do adapter: Gemini tarifado ⇒ positivo; mock offline (só dev/test) ⇒ zero", () => {
    setActiveProvider({ name: "gemini", modelId: "gemini-3.8-flash", generateText: async () => "", generate: async () => { throw new Error("x"); } });
    expect(plannedOutputCostFloorMicroUsd(["CONTRACT_REASONING"])).toBeGreaterThan(0);
    setActiveProvider(null);
    expect(plannedOutputCostFloorMicroUsd(["CONTRACT_REASONING"])).toBe(0);
  });
});
