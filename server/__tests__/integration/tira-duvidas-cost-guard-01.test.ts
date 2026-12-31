/**
 * TIRA-DUVIDAS-COST-GUARD-01 — limite de custo do Tira-Dúvidas sobre o fluxo REAL (corpus, prompt, engine, envelope), com provider
 * espião e repositório em memória: nenhuma IA real, nenhuma rede. A concorrência em banco está no smoke MySQL da conversa.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const meter = vi.hoisted(() => ({ rows: [] as unknown[], fail: false }));
vi.mock("../../services/aiUsageMeter", async (orig) => {
  const real = await orig<typeof import("../../services/aiUsageMeter")>();
  return { ...real, recordAiUsage: vi.fn(async (row: unknown) => { meter.rows.push(row); if (meter.fail) throw new Error("ai_usage_ledger indisponível (simulado)"); }) };
});

import { setActiveProvider } from "../../_core/ai/providerAdapter";
import { resolveConsultationCostLimitsUsd, DEFAULT_CONSULTATION_COST_LIMITS_USD } from "../../config/ai";
import { computeExecutionCostCeiling } from "../../domain/aiCostCeiling";
import {
  CONSULTATION_COST_WINDOW_MS, CONSULTATION_TEMPORARY_LIMIT_MICRO_USD, CONSULTATION_TEMPORARY_WINDOW_MS, COST_REFUSAL_MESSAGES, ConsultationAlreadyExecutedError, ConsultationCostRefusedError, decideCostReservation,
  readCostGuard, withoutCostGuard, type ConsultationCostGuard,
} from "../../domain/consultationCostGuard";
import { REFERENCE_TOTAL_CHARS } from "../../domain/assistantReferences";
import { InMemoryConversationRepository, setConversationRepository } from "../../services/assistantConversationRepository";
import { openConversation, sendMessage, type SendMessageParams } from "../../services/assistantConversationService";
import { InMemoryConsultationRepository, resetConsultationRepository, setConsultationRepository } from "../../services/institutionalConsultationRepository";
import { answerConsultation, replayConsultation, setConsultationCostLimitsForTests, setInstitutionalProfileResolverForTests } from "../../services/institutionalConsultationService";
import { spyProvider, type SpyProvider } from "../helpers/assistantFixtures";

const ANA = { organizationId: 920_001, userId: 11 };
const BETO = { organizationId: 920_001, userId: 12 };
const OUTRO = { organizationId: 920_002, userId: 11 };
const Q = "Quando é cabível a dispensa de licitação por valor?";
const usd = (n: number) => Math.round(n * 1_000_000);
const limits = (message: number, org: number) => setConsultationCostLimitsForTests({ messageMicroUsd: usd(message), orgWindowMicroUsd: usd(org) });

let ai: SpyProvider;
let repo: InMemoryConsultationRepository;
let n = 0;
const say = (message: string, over: Partial<SendMessageParams> = {}) => sendMessage({ owner: ANA, message, clientKey: `chave-custo-${String(++n).padStart(8, "0")}`, correlationId: `custo-${n}`, ...over });
const ask = (over: Partial<Parameters<typeof answerConsultation>[0]> = {}) => answerConsultation({ ...ANA, question: Q, correlationId: `avulsa-${++n}`, ...over });
const guardOf = async (id: string, org = ANA.organizationId) => readCostGuard((await repo.findByIdForTenant(org, id))!.contextSnapshot) as ConsultationCostGuard;
/** Débito conservador de uma mensagem simples (uma tentativa). */
async function costOfOne(): Promise<number> {
  const { turn } = await say(Q);
  const g = await guardOf(turn.id);
  return g.committedMicroUsd;
}

beforeEach(() => {
  repo = new InMemoryConsultationRepository();
  setConsultationRepository(repo);
  setConversationRepository(new InMemoryConversationRepository(repo));
  setInstitutionalProfileResolverForTests(async () => ({ state: "PR", municipality: "Município Sintético" }));
  setConsultationCostLimitsForTests(null);
  ai = spyProvider();
  setActiveProvider(ai);
  meter.rows = []; meter.fail = false;
});
afterAll(() => {
  setActiveProvider(null); setConversationRepository(null); resetConsultationRepository(); setInstitutionalProfileResolverForTests(null); setConsultationCostLimitsForTests(null);
});

describe("1 — dentro do orçamento", () => {
  it("responde e grava débito conservador, estimativa e fatura como valores distintos", async () => {
    const { turn } = await say(Q);
    expect(turn.state).toBe("answered");
    const g = await guardOf(turn.id);
    expect(g).toMatchObject({ v: 1, state: "settled", executions: 1, refusals: [], billedMicroUsd: null, messageLimitMicroUsd: usd(0.5) });
    expect(g.estimatedMicroUsd).toBeGreaterThan(0);
    expect(g.committedMicroUsd).toBeGreaterThan(g.estimatedMicroUsd!); // o que conta para o limite nunca é a estimativa
    expect(meter.rows).toHaveLength(1); // medidor existente, uma linha
  });

  it("mensagem detalhada com o máximo de material cabe no limite padrão mesmo com a tarifa de 2027", async () => {
    await say(`Explique com detalhes: ${Q}`);
    const call = ai.calls[0]!;
    const c = computeExecutionCostCeiling({
      provider: "gemini", model: "gemini-3.8-flash", at: new Date("2027-01-15T12:00:00Z"), maxOutputTokens: call.maxTokens!, maxAttempts: 2, windowMs: 60_000, reasoning: "within_max_output",
      messages: [{ content: call.system }, { content: call.user }, { content: "ç".repeat(REFERENCE_TOTAL_CHARS + 6_000) }],
    });
    expect(c.provable && c.executionMicroUsd).toBeLessThan(usd(DEFAULT_CONSULTATION_COST_LIMITS_USD.message));
  });
});

describe("2 — bloqueio antes da chamada", () => {
  it("limite do órgão esgotado: nenhuma chamada, mensagem clara e pergunta guardada", async () => {
    limits(0.5, 0);
    const { turn, conversation } = await say(Q);
    expect(ai.calls).toHaveLength(0);
    expect(turn).toMatchObject({ state: "failed", question: Q, answer: COST_REFUSAL_MESSAGES.org_limit });
    expect((await repo.findByIdForTenant(ANA.organizationId, turn.id))!.errorCode).toBe("AI_BUDGET_REFUSED");
    expect((await openConversation(ANA, conversation.id)).turns).toHaveLength(1);
  });
  it("limite por mensagem menor que o custo máximo: o engine recusa e nada é debitado", async () => {
    limits(0.0001, 10);
    const { turn } = await say(Q);
    expect(ai.calls).toHaveLength(0);
    expect(turn.answer).toBe(COST_REFUSAL_MESSAGES.message_limit);
    expect(await guardOf(turn.id)).toMatchObject({ state: "settled", committedMicroUsd: 0, executions: 0, refusals: ["COGNITIVE_BUDGET_EXCEEDED"] });
  });
  it("rota avulsa e replay explícito obedecem ao mesmo limite", async () => {
    const first = await ask();
    limits(0.5, 0.0001);
    await expect(ask()).rejects.toBeInstanceOf(ConsultationCostRefusedError);
    await expect(replayConsultation({ ...ANA, originalExecutionId: first.executionId, correlationId: `replay-${++n}` })).rejects.toBeInstanceOf(ConsultationCostRefusedError);
    expect(ai.calls).toHaveLength(1);
  });
});

describe("3 — tentativas automáticas", () => {
  it("resposta cortada com saldo: a 2ª chamada usa o MESMO envelope", async () => {
    ai.finishReason = "max_tokens";
    const { turn } = await say(Q);
    expect(ai.calls).toHaveLength(2);
    expect((await guardOf(turn.id)).executions).toBe(2);
  });
  it("saldo insuficiente para a 2ª chamada: não chama e entrega a 1ª resposta com o aviso", async () => {
    const one = await costOfOne();
    ai.calls.length = 0; ai.finishReason = "max_tokens";
    limits((one * 2.2) / 1_000_000, 10); // cabe a reserva da 1ª (2 tentativas), não o que falta para a 2ª
    const { turn } = await say(Q);
    expect(ai.calls).toHaveLength(1);
    expect(turn.state).toBe("answered");
    expect(turn.answer).toContain("art. 75");
    expect(turn.limitations[0]).toContain("não foi completada");
    expect(turn.evidenceSufficiency).not.toBe("fundamentada");
    expect(await guardOf(turn.id)).toMatchObject({ executions: 1, refusals: ["COGNITIVE_BUDGET_EXCEEDED"] });
  });
  it("erro transitório: cada tentativa iniciada é debitada, mesmo sem uso reportado", async () => {
    const one = await costOfOne();
    ai.reply = () => { throw Object.assign(new Error("503 Service Unavailable"), { status: 503 }); };
    const { turn } = await say(Q);
    expect(turn.state).toBe("failed");
    const g = await guardOf(turn.id);
    expect(g.committedMicroUsd).toBe(one * 2);
    expect(g.estimatedMicroUsd).toBeNull(); // desconhecido, nunca zero
  }, 20_000);
});

describe("4 — continuidade da conversa", () => {
  it("os turnos somam no limite do órgão; nova conversa, outra pessoa e outra rota não o contornam", async () => {
    const one = await costOfOne();
    limits(0.5, (one * 4.6) / 1_000_000); // com o histórico, o 2º turno custa um pouco mais
    const a = await say(Q);
    expect(a.turn.state).toBe("answered");
    const b = await say("E se for uma obra?", { conversationId: a.conversation.id });
    expect(b.turn.state).toBe("answered");
    const calls = ai.calls.length;
    const c = await say("E para serviços?", { conversationId: a.conversation.id });
    expect(c.turn).toMatchObject({ state: "failed", answer: COST_REFUSAL_MESSAGES.org_limit });
    expect((await say(Q)).turn.state).toBe("failed");
    expect((await say(Q, { owner: BETO })).turn.state).toBe("failed");
    await expect(ask()).rejects.toThrow(COST_REFUSAL_MESSAGES.org_limit);
    expect(ai.calls).toHaveLength(calls);
    // O histórico segue inteiro: respostas anteriores e a pergunta recusada.
    const view = await openConversation(ANA, a.conversation.id);
    expect(view.turns.map((t) => t.state)).toEqual(["answered", "answered", "failed"]);
    expect(view.turns[0]).toEqual(a.turn);
  });
  it("saudação e encaminhamento não passam pela IA nem gastam limite", async () => {
    limits(0.5, 0);
    expect((await say("obrigado")).turn).toMatchObject({ state: "answered", kind: "courtesy" });
  });
});

describe("5 — concorrência, idempotência e replay", () => {
  it("perguntas simultâneas não dividem o mesmo saldo", async () => {
    limits(0.5, 0.5);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    ai.reply = async () => { await gate; return "Resposta conforme o art. 75."; };
    const first = say(Q);
    await vi.waitFor(() => expect(ai.calls).toHaveLength(1));
    const others = await Promise.all([say(Q), say(Q, { owner: BETO })]);
    expect(others.map((o) => o.turn.answer)).toEqual([COST_REFUSAL_MESSAGES.in_flight, COST_REFUSAL_MESSAGES.in_flight]);
    release();
    expect((await first).turn.state).toBe("answered");
    expect(ai.calls).toHaveLength(1);
    expect((await say(Q)).turn.state).toBe("answered"); // a sobra da reserva voltou ao limite
  });
  it("reenviar a mesma chave devolve o mesmo turno sem novo débito", async () => {
    const p = { clientKey: "chave-repetida-0001" };
    const a = await say(Q, p);
    const g = await guardOf(a.turn.id);
    expect((await say(Q, p)).turn).toEqual(a.turn);
    expect(await guardOf(a.turn.id)).toEqual(g);
    expect(ai.calls).toHaveLength(1);
  });
  it("repetir o correlationId na rota avulsa não gasta de novo nem apaga resposta e débito", async () => {
    const a = await ask({ correlationId: "fixo-do-cliente" });
    const before = await repo.findByIdForTenant(ANA.organizationId, a.executionId);
    await expect(ask({ correlationId: "fixo-do-cliente" })).rejects.toBeInstanceOf(ConsultationAlreadyExecutedError);
    expect(await repo.findByIdForTenant(ANA.organizationId, a.executionId)).toEqual(before);
    expect(ai.calls).toHaveLength(1);
  });
});

describe("6 — isolamento entre órgãos", () => {
  it("o consumo de um órgão não reduz nem revela o do outro", async () => {
    const one = await costOfOne();
    limits(0.5, (one * 1.5) / 1_000_000);
    expect((await say(Q)).turn.state).toBe("failed");
    expect((await say(Q, { owner: OUTRO })).turn.state).toBe("failed"); // 1,5 < reserva de 2 tentativas: recusa do engine
    limits(0.5, (one * 2.5) / 1_000_000);
    expect((await say(Q)).turn.state).toBe("failed");
    expect((await say(Q, { owner: OUTRO })).turn.state).toBe("answered");
  });
  it("o custo não vai no registro devolvido ao órgão", async () => {
    const a = await ask();
    const rec = (await repo.findByIdForTenant(ANA.organizationId, a.executionId))!;
    const out = withoutCostGuard(rec);
    expect(out.contextSnapshot).not.toMatch(/costGuard|MicroUsd/);
    expect(JSON.parse(out.contextSnapshot!)).toHaveProperty("citations");
  });
});

describe("7 — estimativa ausente ou inconsistente", () => {
  it("modelo sem tarifa: recusa sem chamar e explica", async () => {
    setActiveProvider(Object.assign(ai, { modelId: "gemini-sem-tarifa" }));
    const { turn } = await say(Q);
    expect(ai.calls).toHaveLength(0);
    expect(turn.answer).toBe(COST_REFUSAL_MESSAGES.unprovable);
    expect((await guardOf(turn.id)).committedMicroUsd).toBe(0);
  });
  it("débito ilegível de outra consulta do órgão bloqueia em vez de contar como zero", async () => {
    const a = await ask();
    const rec = (await repo.findByIdForTenant(ANA.organizationId, a.executionId))!;
    await repo.createConsultation({ ...rec, contextSnapshot: JSON.stringify({ costGuard: { v: 1, state: "settled", at: new Date().toISOString(), committedMicroUsd: -5 } }) });
    expect((await say(Q)).turn.answer).toBe(COST_REFUSAL_MESSAGES.inconsistent);
    expect(ai.calls).toHaveLength(1);
  });
  it("limite malformado bloqueia; ausente usa o padrão", () => {
    expect(resolveConsultationCostLimitsUsd({})).toEqual({ message: 0.5, orgWindow: 10 });
    expect(resolveConsultationCostLimitsUsd({ AI_BUDGET_CONSULTATION_MESSAGE_USD: "0.2", AI_BUDGET_CONSULTATION_ORG_24H_USD: "0.5" })).toEqual({ message: 0.2, orgWindow: 0.5 });
    for (const bad of ["0,50", "-1", "abc", "1e9", "5000"]) expect(resolveConsultationCostLimitsUsd({ AI_BUDGET_CONSULTATION_ORG_24H_USD: bad }).orgWindow).toBe(0);
  });
});

describe("8 — falhas de medição", () => {
  it("reserva que não pode ser gravada impede a chamada", async () => {
    repo.reserveCost = async () => { throw new Error("banco fora"); };
    const { turn } = await say(Q);
    expect(ai.calls).toHaveLength(0);
    expect(turn.answer).toBe(COST_REFUSAL_MESSAGES.unavailable);
  });
  it("medidor que falha não libera saldo", async () => {
    meter.fail = true;
    const { turn } = await say(Q);
    expect(turn.state).toBe("failed");
    expect(await guardOf(turn.id)).toMatchObject({ state: "settled", executions: 1 });
    expect((await guardOf(turn.id)).committedMicroUsd).toBeGreaterThan(0);
  });
  it("uso não reportado: estimativa desconhecida e débito pelo teto", async () => {
    const generate = ai.generate.bind(ai);
    ai.generate = async (o) => ({ ...(await generate(o)), usage: undefined });
    const g = await guardOf((await say(Q)).turn.id);
    expect(g.estimatedMicroUsd).toBeNull();
    expect(g.committedMicroUsd).toBeGreaterThan(0);
  });
  it("falha ao liquidar mantém a reserva cheia", async () => {
    repo.settleCost = async () => { throw new Error("banco fora"); };
    ai.reply = () => { throw new Error("400 INVALID_ARGUMENT"); };
    const { turn } = await say(Q);
    expect(turn.state).toBe("failed");
    expect(await guardOf(turn.id)).toMatchObject({ state: "reserved", committedMicroUsd: usd(0.5) });
  });
});

describe("limite temporário do órgão no fluxo real", () => {
  afterEach(() => { vi.useRealTimers(); });
  // A tarifa cadastrada dobra em 01/01/2027: a homologação futura precisa caber na tarifa nova.
  it.each(["2026-12-30T21:00:00Z", "2027-01-15T12:00:00Z"])("uma conversa com três envios cabe em US$ 0,50 na tarifa de %s, e o débito nunca passa do teto", async (day) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(day) });
    repo.temporaryLimitOrgs.add(ANA.organizationId);
    const a = await say(Q);
    const b = await say("E se for uma obra?", { conversationId: a.conversation.id });
    const c = await say("E para serviços de engenharia?", { conversationId: a.conversation.id });
    expect([a, b, c].map((x) => x.turn.state)).toEqual(["answered", "answered", "answered"]);
    const debits = await Promise.all([a, b, c].map(async (x) => (await guardOf(x.turn.id)).committedMicroUsd));
    expect(debits.reduce((s, d) => s + d, 0)).toBeLessThan(CONSULTATION_TEMPORARY_LIMIT_MICRO_USD);
  });
  it("esgotado: conversa, outra pessoa, rota avulsa e replay param antes da IA; o outro órgão segue normal", async () => {
    const first = await ask();
    const rec = (await repo.findByIdForTenant(ANA.organizationId, first.executionId))!;
    const spent = { ...(await guardOf(first.executionId)), committedMicroUsd: CONSULTATION_TEMPORARY_LIMIT_MICRO_USD };
    await repo.createConsultation({ ...rec, contextSnapshot: JSON.stringify({ costGuard: spent }) });
    repo.temporaryLimitOrgs.add(ANA.organizationId);
    const calls = ai.calls.length;
    expect((await say(Q)).turn).toMatchObject({ state: "failed", question: Q, answer: COST_REFUSAL_MESSAGES.temporary_limit });
    expect((await say(Q, { owner: BETO })).turn.state).toBe("failed");
    await expect(ask()).rejects.toThrow(COST_REFUSAL_MESSAGES.temporary_limit);
    await expect(replayConsultation({ ...ANA, originalExecutionId: first.executionId, correlationId: `replay-${++n}` })).rejects.toThrow(COST_REFUSAL_MESSAGES.temporary_limit);
    expect(ai.calls).toHaveLength(calls);
    const other = await say(Q, { owner: OUTRO });
    expect(other.turn.state).toBe("answered");
    expect((await guardOf(other.turn.id, OUTRO.organizationId)).temporaryLimitMicroUsd).toBeUndefined();
    repo.temporaryLimitOrgs.delete(ANA.organizationId); // desligado: voltam os limites gerais
    expect((await say(Q)).turn.state).toBe("answered");
  });
});

describe("regra da janela", () => {
  const at = new Date("2026-12-29T12:00:00Z");
  const g = (committed: number, ageMs: number, state: "reserved" | "settled" = "settled"): ConsultationCostGuard => ({
    v: 1, state, at: new Date(at.getTime() - ageMs).toISOString(), messageLimitMicroUsd: 500, orgLimitMicroUsd: 1000, committedMicroUsd: committed, estimatedMicroUsd: null, billedMicroUsd: null, executions: 1, refusals: [],
  });
  const L = { messageMicroUsd: 500, orgWindowMicroUsd: 1000 };
  it("conta 24 horas corridas e concede só o que falta", () => {
    expect(decideCostReservation(null, [g(800, 1000)], L, at)).toMatchObject({ status: "granted", constraint: "org_limit", guard: { committedMicroUsd: 200 } });
    expect(decideCostReservation(null, [g(800, CONSULTATION_COST_WINDOW_MS)], L, at)).toMatchObject({ status: "granted", constraint: null, guard: { committedMicroUsd: 500 } });
    expect(decideCostReservation(null, [g(1000, CONSULTATION_COST_WINDOW_MS - 1)], L, at)).toEqual({ status: "refused", reason: "org_limit" });
  });
  it("reserva abandonada segue debitada, mas não pede para aguardar", () => {
    expect(decideCostReservation(null, [g(1000, 1000, "reserved")], L, at)).toEqual({ status: "refused", reason: "in_flight" });
    expect(decideCostReservation(null, [g(1000, 6 * 60_000, "reserved")], L, at)).toEqual({ status: "refused", reason: "org_limit" });
  });

  describe("limite temporário do órgão", () => {
    const CAP = CONSULTATION_TEMPORARY_LIMIT_MICRO_USD;
    const G = { messageMicroUsd: usd(0.5), orgWindowMicroUsd: usd(10) };
    const DAY = CONSULTATION_COST_WINDOW_MS;
    it("soma por 7 dias e concede só o que falta; desligado, valem os limites gerais", () => {
      const spent = [g(CAP - 100, 3 * DAY)];
      expect(decideCostReservation(null, spent, G, at, true)).toMatchObject({ status: "granted", constraint: "temporary_limit", guard: { committedMicroUsd: 100, orgLimitMicroUsd: usd(10), temporaryLimitMicroUsd: CAP } });
      expect(decideCostReservation(null, [g(CAP, 3 * DAY)], G, at, true)).toEqual({ status: "refused", reason: "temporary_limit" });
      expect(decideCostReservation(null, [g(CAP, CONSULTATION_TEMPORARY_WINDOW_MS)], G, at, true)).toMatchObject({ status: "granted", constraint: null });
      const off = decideCostReservation(null, spent, G, at);
      expect(off).toMatchObject({ status: "granted", constraint: null, guard: { committedMicroUsd: usd(0.5) } });
      expect(off.status === "granted" && "temporaryLimitMicroUsd" in off.guard).toBe(false);
    });
    it("nunca amplia: limite geral menor, zerado ou inválido continua mandando", () => {
      expect(decideCostReservation(null, [], { ...G, messageMicroUsd: 200 }, at, true)).toMatchObject({ guard: { committedMicroUsd: 200 } });
      expect(decideCostReservation(null, [], { ...G, orgWindowMicroUsd: 300 }, at, true)).toMatchObject({ constraint: "org_limit", guard: { committedMicroUsd: 300 } });
      expect(decideCostReservation(null, [], { ...G, orgWindowMicroUsd: 0 }, at, true)).toEqual({ status: "refused", reason: "org_limit" });
      expect(decideCostReservation(null, [], { ...G, orgWindowMicroUsd: Number.NaN }, at, true)).toEqual({ status: "refused", reason: "inconsistent" });
    });
    it("registro ilegível bloqueia e pergunta em andamento pede para aguardar", () => {
      expect(decideCostReservation(null, ["invalid"], G, at, true)).toEqual({ status: "refused", reason: "inconsistent" });
      expect(decideCostReservation(null, [g(CAP, 1000, "reserved")], G, at, true)).toEqual({ status: "refused", reason: "in_flight" });
      expect(decideCostReservation(null, [g(CAP, 6 * 60_000, "reserved")], G, at, true)).toEqual({ status: "refused", reason: "temporary_limit" });
    });
  });
});
