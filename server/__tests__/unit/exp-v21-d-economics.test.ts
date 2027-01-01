/** EXP-V21 D1–D6 — regras puras da economia gerencial. Valores sintéticos. */
import { describe, expect, it, vi } from "vitest";
import {
  aiCostOfMonth, basisPoints, clientEconomics, contractInForce, expenseTotals, isFloorGap, monthlyFixedCosts, microUsdToBrlCents, NO_USAGE, parseFxRate, reconcile, recurringRevenue, referenceDay, simulate,
  type AiUsage, type Expense, type ScenarioPremises,
} from "../../domain/controlCenterEconomics";
import { computeEconomicAlerts, type EconomicSnapshot } from "../../domain/controlCenterAlerts";
import { ALERT_CAPABILITY, alertsVisibleTo, PANEL_ONLY_ALERT_TYPES } from "../../services/controlCenterAlertsService";
import { controlCenterInsightsRouters } from "../../routers/controlCenterInsightsRouter";
import { parseClientCounts, usdTextToMicro } from "../../../client/src/pages/control-center/economics/ScenariosTab";
import { toExpenseInput } from "../../../client/src/pages/control-center/economics/ExpensesTab";
import { changeText, known } from "../../../client/src/pages/control-center/economics/parts";

vi.mock("@/lib/trpc", () => ({ trpc: {} }));

const FX = { competence: "2026-12", brlPerUsdMicro: 5_000_000 };
const usage = (calls: number, costMicroUsd: number, unpricedCalls = 0, unmeteredCalls = 0): AiUsage => ({ calls, costMicroUsd, unpricedCalls, unmeteredCalls });
const expense = (over: Partial<Expense> = {}): Expense => ({
  id: 1, vendor: "Fornecedor", description: "Sintética", category: "infraestrutura", behavior: "fixed", recurrence: "recurring", allocation: "shared", clientId: null, aiProvider: null,
  currency: "BRL", amountCents: 10_000, fxBrlPerUsdMicro: null, competence: "2026-01", competenceEnd: null, status: "active", ...over,
});
const invoice = (over: Partial<Expense> = {}) => expense({ category: "ia", behavior: "variable", recurrence: "one_off", aiProvider: "gemini", currency: "USD", amountCents: 1_000, competence: "2026-12", ...over });
const client = (over: Partial<Parameters<typeof clientEconomics>[0]> = {}) =>
  clientEconomics({ revenueBaseCents: 150_000, withoutMonthlyValue: 0, usage: usage(10, 1_000_000), uncovered: { missing: 0, failed: 0 }, meterActive: true, directExpenses: [], competence: "2026-12", fx: FX, ...over });

describe("exemplo do blueprint: 5 clientes de R$ 1.500", () => {
  // Custos de IA de R$ 42, 87, 156, 69 e 135, a R$ 5,00 por dólar.
  const results = [42, 87, 156, 69, 135].map((brl) => client({ usage: usage(1, (brl / 5) * 1_000_000) }));
  it("fecha receita, custo, participação e saldo, por cliente e no total", () => {
    expect(results.map((r) => r.aiCents)).toEqual([4_200, 8_700, 15_600, 6_900, 13_500]);
    expect(results.map((r) => r.balanceCents)).toEqual([145_800, 141_300, 134_400, 143_100, 136_500]);
    const ai = results.reduce((s, r) => s + (r.aiCents ?? 0), 0);
    expect(ai).toBe(48_900);
    expect(basisPoints(ai, 750_000)).toBe(652);
    expect(750_000 - ai).toBe(701_100);
  });
});

describe("dinheiro e câmbio", () => {
  it("converte por inteiros e arredonda meio centavo para cima", () => {
    expect(microUsdToBrlCents(1_000, 5_000_000)).toBe(1); // US$ 0,001 = meio centavo
    expect(microUsdToBrlCents(999, 5_000_000)).toBe(0);
    expect(microUsdToBrlCents(9_000_000_000_000, 5_432_100)).toBe(4_888_890_000);
  });
  it("aceita câmbio plausível e recusa o resto", () => {
    expect(parseFxRate("5,4321")).toBe(5_432_100);
    expect(parseFxRate("5.4")).toBe(5_400_000);
    for (const bad of ["", "0", "0,1", "54,3210001", "543", "-5", "5,4,3", "1e1"]) expect(parseFxRate(bad), bad).toBeNull();
  });
});

describe("ausência não é zero", () => {
  it("sem câmbio, sem órgão, sem medição e sem valor mensal ficam desconhecidos, com o motivo", () => {
    expect(client({ fx: null })).toMatchObject({ aiCents: null, balanceCents: null, gaps: ["sem_cambio"] });
    expect(client({ usage: null })).toMatchObject({ aiCents: null, balanceCents: null, gaps: ["sem_orgao"] });
    expect(client({ usage: NO_USAGE, meterActive: false })).toMatchObject({ aiCents: null, gaps: ["sem_medicao"] });
    expect(client({ usage: usage(3, 0, 3) })).toMatchObject({ aiCents: null, balanceCents: null, gaps: ["custo_parcial"] });
    expect(client({ revenueBaseCents: null })).toMatchObject({ aiCents: 500, aiShareBp: null, balanceCents: null });
  });
  it("execução sem linha no medidor: sem nenhuma chamada medida é desconhecido; com chamadas, o valor é piso e o saldo, parcial", () => {
    expect(client({ usage: NO_USAGE, uncovered: { missing: 1, failed: 0 } })).toMatchObject({ aiCents: null, balanceCents: null, complete: false, gaps: ["execucao_sem_medicao"] });
    expect(client({ uncovered: { missing: 1, failed: 0 } })).toMatchObject({ aiCents: 500, balanceCents: 149_500, complete: false, gaps: ["execucao_sem_medicao"] });
    // Falha na chamada ao provedor: não há prova de que foi de graça.
    expect(client({ usage: NO_USAGE, uncovered: { missing: 0, failed: 2 } })).toMatchObject({ aiCents: null, complete: false, gaps: ["falha_sem_medicao"] });
    expect(client({ uncovered: { missing: 1, failed: 2 } })).toMatchObject({ aiCents: 500, complete: false, gaps: ["execucao_sem_medicao", "falha_sem_medicao"] });
    expect((["custo_parcial", "execucao_sem_medicao", "falha_sem_medicao", "sem_cambio", "sem_orgao", "sem_medicao"] as const).filter(isFloorGap)).toEqual(["custo_parcial", "execucao_sem_medicao", "falha_sem_medicao"]);
  });
  it("medidor ativo e nenhuma chamada do órgão é zero de verdade", () => {
    expect(client({ usage: NO_USAGE })).toMatchObject({ aiCents: 0, balanceCents: 150_000, gaps: [] });
  });
  it("custo parcial é mostrado como piso", () => {
    expect(client({ usage: usage(10, 1_000_000, 2) })).toMatchObject({ aiCents: 500, gaps: ["custo_parcial"], complete: false });
  });
  it("saldo só é completo sem nenhuma lacuna conhecida", () => {
    expect(client().complete).toBe(true);
    expect(client({ withoutMonthlyValue: 1 })).toMatchObject({ balanceCents: 149_500, complete: false });
    expect(client({ directExpenses: [expense({ allocation: "direct", clientId: 1, currency: "USD" })], fx: null, usage: NO_USAGE })).toMatchObject({ balanceCents: 150_000, directCount: 1, directWithoutFx: 1, complete: false });
    expect(client({ revenueBaseCents: null }).complete).toBe(false);
  });
  it("o rótulo do saldo diz o que foi descontado, nunca lucro", () => {
    const direct = client({ directExpenses: [expense({ allocation: "direct", clientId: 1 }), expense({ id: 2, allocation: "direct", clientId: 1, currency: "USD" })], fx: null, usage: NO_USAGE });
    expect(direct).toMatchObject({ directCents: 10_000, balanceCents: 140_000, balanceLabel: "Saldo após IA e custos diretos registrados" });
    expect(direct.missing[0]).toContain("sem câmbio");
    expect(client().balanceLabel).toBe("Saldo após custo de IA");
  });
});

describe("receita recorrente", () => {
  const c = (over: object) => ({ clientId: 1, status: "active", startsOn: "2026-01-01", endsOn: "2026-12-31", terminatedOn: null, monthlyCents: 100, ...over });
  it("início futuro, término passado e encerramento ficam fora", () => {
    expect(contractInForce(c({ startsOn: "2027-01-01" }), "2026-12-27")).toBe(false);
    expect(contractInForce(c({ endsOn: "2026-12-26" }), "2026-12-27")).toBe(false);
    expect(contractInForce(c({ status: "terminated", terminatedOn: "2026-06-10" }), "2026-05-31")).toBe(true);
    expect(contractInForce(c({ status: "terminated", terminatedOn: "2026-06-10" }), "2026-06-30")).toBe(false);
    expect(contractInForce(c({ status: "terminated" }), "2026-05-31")).toBe(false);
  });
  it("contrato sem valor mensal é contado à parte, sem estimativa", () => {
    expect(recurringRevenue([c({}), c({ monthlyCents: null }), c({ startsOn: "2027-01-01" })], "2026-12-27")).toEqual({ mrrCents: 100, contracts: 2, withoutMonthlyValue: 1 });
    expect(recurringRevenue([c({ monthlyCents: null })], "2026-12-27").mrrCents).toBeNull(); // nenhum informa: desconhecida
    expect(recurringRevenue([], "2026-12-27").mrrCents).toBe(0);
  });
  it("mês corrente usa hoje; mês fechado usa o último dia", () => {
    expect(referenceDay("2026-12", "2026-12-27")).toBe("2026-12-27");
    expect(referenceDay("2026-02", "2026-12-27")).toBe("2026-02-28");
  });
});

describe("despesas e custo de IA sem dupla contagem", () => {
  it("respeita vigência, cancelamento e câmbio; a fatura de IA não entra nas despesas", () => {
    const list = [
      expense(), expense({ competenceEnd: "2026-11" }), expense({ status: "cancelled" }), expense({ recurrence: "one_off", competence: "2026-12", behavior: "variable" }),
      expense({ behavior: "variable", allocation: "direct", clientId: 1 }), expense({ currency: "USD" }), invoice(),
    ];
    expect(expenseTotals(list, "2026-12", null)).toEqual({ fixedCents: 10_000, variableSharedCents: 10_000, variableDirectCents: 10_000, fixedCount: 2, variableCount: 2, withoutFx: 1, fixedWithoutFx: 1, variableWithoutFx: 0 });
    expect(expenseTotals(list, "2026-12", FX).fixedCents).toBe(60_000);
    // Gasto eventual não é base mensal de alerta nem de simulação.
    expect(monthlyFixedCosts([expense(), expense({ recurrence: "one_off", competence: "2026-12" })], "2026-12", null)).toEqual({ cents: 10_000, count: 1, withoutFx: 0 });
  });
  it("a fatura substitui a estimativa do mesmo provedor e soma só os demais", () => {
    const by = new Map([["gemini", usage(100, 9_000_000)], ["claude", usage(5, 2_000_000)]]);
    expect(aiCostOfMonth(by, [], "2026-12", FX)).toMatchObject({ cents: 5_500, source: "estimate" });
    expect(aiCostOfMonth(by, [invoice()], "2026-12", FX)).toMatchObject({ cents: 6_000, source: "mixed", invoiceCents: 5_000 });
    expect(aiCostOfMonth(new Map([["gemini", usage(100, 9_000_000)]]), [invoice()], "2026-12", FX)).toMatchObject({ cents: 5_000, source: "invoice" });
    expect(aiCostOfMonth(by, [invoice({ status: "cancelled" })], "2026-12", FX).cents).toBe(5_500);
  });
  it("sem consumo e sem fatura, ou sem câmbio, o custo é desconhecido", () => {
    expect(aiCostOfMonth(new Map(), [], "2026-12", FX)).toMatchObject({ cents: null, gaps: ["sem_medicao"] });
    const by = new Map([["gemini", usage(100, 9_000_000)], ["claude", usage(5, 2_000_000)]]);
    expect(aiCostOfMonth(new Map(), [], "2026-12", FX, new Map([["gemini", { missing: 2, failed: 0 }]]))).toMatchObject({ cents: null, source: "none", gaps: ["execucao_sem_medicao"] });
    expect(aiCostOfMonth(by, [], "2026-12", FX, new Map([["gemini", { missing: 2, failed: 0 }]]))).toMatchObject({ cents: 5_500, gaps: ["execucao_sem_medicao"] });
    // A fatura do provedor cobre o que não foi medido dele, e só dele.
    expect(aiCostOfMonth(by, [invoice()], "2026-12", FX, new Map([["gemini", { missing: 2, failed: 0 }]])).gaps).toEqual([]);
    expect(aiCostOfMonth(by, [invoice()], "2026-12", FX, new Map([["claude", { missing: 1, failed: 0 }]])).gaps).toEqual(["execucao_sem_medicao"]);
    expect(aiCostOfMonth(new Map([["gemini", usage(1, 5)]]), [], "2026-12", null)).toMatchObject({ cents: null, gaps: ["sem_cambio"] });
    expect(aiCostOfMonth(new Map([["gemini", usage(2, 0, 2)]]), [], "2026-12", FX).cents).toBeNull();
  });
});

describe("conciliação", () => {
  it("classifica ausência, tolerância e divergência", () => {
    const at = (e: AiUsage, list: Expense[], fx: typeof FX | null = FX) => reconcile("gemini", "2026-12", e, list, fx);
    expect(at(usage(1, 100), []).state).toBe("sem_fatura");
    expect(at(NO_USAGE, [invoice()]).state).toBe("sem_estimativa");
    expect(at(usage(1, 9_000_000), [invoice()])).toMatchObject({ state: "dentro", differenceBp: 1_111 });
    expect(at(usage(1, 8_000_000), [invoice()])).toMatchObject({ state: "divergente", differenceMicroUsd: 2_000_000 });
    expect(at(usage(1, 20_000_000), [invoice()]).note).toContain("abaixo");
    expect(at(usage(1, 10_000_000), [invoice({ currency: "BRL", amountCents: 5_000 })])).toMatchObject({ state: "dentro", differenceMicroUsd: 0 });
    expect(at(usage(1, 10_000_000), [invoice({ currency: "BRL" })], null).state).toBe("fatura_sem_cambio");
    expect(reconcile("gemini", "2026-12", usage(1, 1_000_000), [invoice()], FX, true).state).toBe("em_andamento");
    expect(reconcile("gemini", "2026-12", usage(1, 1_000_000), [invoice()], FX, false, { missing: 3, failed: 1 }).note).toContain("3 execução(ões) sem registro de consumo e 1 falha(s)");
    expect(reconcile("gemini", "2026-12", NO_USAGE, [invoice()], FX, true).state).toBe("em_andamento");
  });
});

describe("cenários", () => {
  const p: ScenarioPremises = {
    clients: [10, 5, 5], ticketCents: 150_000, aiMicroUsdPerClient: 20_000_000, brlPerUsdMicro: 5_000_000, usageChangePercent: 0, tariffChangePercent: 0,
    supportCentsPerClient: 10_000, otherVariableCentsPerClient: 0, fixedCents: 1_000_000,
  };
  it("calcula saldo e ponto de equilíbrio com arredondamento para cima", () => {
    const r = simulate(p);
    expect(r).toMatchObject({ variablePerClientCents: 20_000, unitBalanceCents: 130_000, breakEvenClients: 8, missing: [] });
    expect(r.rows.map((x) => [x.clients, x.balanceCents])).toEqual([[5, -350_000], [10, 300_000]]);
  });
  it("uso e tarifa se multiplicam", () => expect(simulate({ ...p, usageChangePercent: 50, tariffChangePercent: 20 }).rows[0].aiCents).toBe(5 * 18_000));
  it("arredonda só o resultado: fração de centavo por cliente não se multiplica", () => {
    const r = simulate({ ...p, clients: [1, 100], aiMicroUsdPerClient: 900, supportCentsPerClient: 0 }); // 0,45 centavo por cliente
    expect(r.rows.map((x) => x.aiCents)).toEqual([0, 45]);
    expect(simulate({ ...p, clients: [1], ticketCents: 1, aiMicroUsdPerClient: 900, supportCentsPerClient: 0, fixedCents: 55 }).breakEvenClients).toBe(100);
  });
  it("premissa ausente não vira zero e custo acima do preço não tem equilíbrio", () => {
    const r = simulate({ ...p, brlPerUsdMicro: null, supportCentsPerClient: null });
    expect(r.breakEvenClients).toBeNull();
    expect(r.missing).toEqual(["câmbio", "suporte por cliente"]);
    expect(r.rows[0]).toMatchObject({ aiCents: null, balanceCents: null, revenueCents: 750_000 });
    expect(simulate({ ...p, supportCentsPerClient: 200_000 }).breakEvenReason).toContain("Não há ponto de equilíbrio");
  });
});

describe("alertas econômicos", () => {
  const quiet: EconomicSnapshot = {
    month: "2026-12", aiByOrganization: [], configuredModel: { provider: "gemini", model: "m", priced: true, nextPriceFrom: null }, unpricedModels: [], metering: { executions: 100, missing: 0, withoutTokens: 0 },
    mrr: { previousCents: 100, currentCents: 100 }, clientBalances: [], fixedCosts: null, divergences: [],
  };
  const types = (over: Partial<EconomicSnapshot>) => computeEconomicAlerts({ ...quiet, ...over }, "2026-12-27").map((a) => a.type);
  it("estado normal não alerta", () => expect(types({})).toEqual([]));
  it("dispara no limite de cada critério e não antes", () => {
    const org = (currentMicroUsd: number, previousMicroUsd: number[]) => ({ aiByOrganization: [{ organizationId: 9, organizationName: "Órgão", clientId: null, currentMicroUsd, previousMicroUsd }] });
    expect(types(org(4_000_001, [2_000_000, 0, 0]))).toEqual(["ai_cost_atypical"]);
    const detail = (tariffChangedOn: string | null) => computeEconomicAlerts({ ...quiet, ...org(4_000_001, [2_000_000, 0, 0]), tariffChangedOn }, "2026-12-27")[0].detail;
    expect(detail("2027-01-01")).toContain("mudou em 01/01/2027: parte da alta pode ser de preço");
    expect(detail(null)).not.toContain("tarifa");
    expect(types(org(4_000_000, [2_000_000, 0, 0]))).toEqual([]);
    expect(types(org(900_000, [100, 0, 0]))).toEqual([]); // abaixo do piso
    expect(types(org(9_000_000, [0, 0, 0]))).toEqual([]); // sem histórico não há "atípico"
    expect(types({ mrr: { previousCents: 100, currentCents: 95 } })).toEqual(["mrr_drop"]);
    expect(types({ mrr: { previousCents: 100, currentCents: 96 } })).toEqual([]);
    expect(types({ mrr: null })).toEqual([]); // contrato deixou de informar valor: não é queda
    expect(types({ metering: { executions: 100, missing: 4, withoutTokens: 1 } })).toEqual(["ai_metering_gap"]);
    expect(types({ metering: { executions: 2, missing: 2, withoutTokens: 0 } })).toEqual([]);
    expect(types({ fixedCosts: { beforeCents: 100, afterCents: 120, month: "2026-12" } })).toEqual(["infrastructure_cost_rise"]);
    expect(types({ configuredModel: { provider: "gemini", model: "m", priced: false, nextPriceFrom: "2027-01-01T00:00:00.000Z" } })).toEqual(["ai_tariff_missing", "ai_tariff_change"]);
    const balance = (beforeCents: number | null, afterCents: number | null) => ({ clientBalances: [{ clientId: 1, clientName: "C", month: "2026-11", beforeCents, afterCents, label: "Saldo" }] });
    expect(types(balance(100, 80))).toEqual(["client_balance_drop"]);
    expect(types(balance(100, null))).toEqual([]); // desconhecido não é queda
  });
  it("mesma condição no mesmo mês tem a mesma chave", () => {
    const s = { ...quiet, mrr: { previousCents: 100, currentCents: 10 } };
    expect(computeEconomicAlerts(s, "2026-12-01")[0].key).toBe(computeEconomicAlerts(s, "2026-12-27")[0].key);
  });
  it("só quem tem finance.manage vê, e nunca viram e-mail", () => {
    const alerts = computeEconomicAlerts({ ...quiet, mrr: { previousCents: 100, currentCents: 10 } }, "2026-12-27");
    expect(alertsVisibleTo(alerts, (c) => c !== "finance.manage")).toEqual([]);
    expect(alertsVisibleTo(alerts, (c) => c === "finance.manage")).toHaveLength(1);
    const economic = Object.keys(ALERT_CAPABILITY).filter((t) => /^(ai_|mrr_|client_balance|infrastructure)/.test(t));
    expect(economic).toHaveLength(8);
    for (const t of economic) expect(PANEL_ONLY_ALERT_TYPES.has(t as never), t).toBe(true);
  });
});

describe("autorização das rotas", () => {
  const input: Record<string, unknown> = { aiBreakdown: { month: "2026-12" }, clients: { month: "2026-12" }, client: { clientId: 1 }, reconciliation: { month: "2026-12" } };
  it("todas as rotas econômicas recusam quem não é da plataforma, antes de qualquer leitura", async () => {
    const paths = Object.keys((controlCenterInsightsRouters.economics as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures);
    expect(paths).toHaveLength(13);
    const ctx = (role: string) => ({ user: { id: 7, role, name: "Sintético", email: "s@teste.local" }, req: { headers: {}, ip: "127.0.0.1" }, res: {}, correlationId: "t" });
    for (const path of paths) {
      const caller = controlCenterInsightsRouters.economics.createCaller(ctx("user") as never) as never;
      const call = path.split(".").reduce<(i?: unknown) => Promise<unknown>>((o, k) => (o as never)[k], caller);
      await expect(call(input[path] ?? {}), path).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
});

describe("telas", () => {
  it("texto vira inteiro sem ponto flutuante e entrada inválida não passa", () => {
    expect(usdTextToMicro("12,34")).toBe(12_340_000);
    expect(usdTextToMicro(" ")).toBeNull();
    expect(usdTextToMicro("1.234,5")).toBeUndefined();
    expect(parseClientCounts("5, 10;25")).toEqual([5, 10, 25]);
    for (const bad of ["", "0", "5, x", "10001"]) expect(parseClientCounts(bad), bad).toBeUndefined();
  });
  it("fatura de IA é sempre eventual, compartilhada e variável", () => {
    const form = { vendor: "P", description: "Fatura", category: "outros", behavior: "fixed", recurrence: "recurring", clientId: "9", aiProvider: "gemini", currency: "USD", amount: "10", fxRate: "", fxSource: "", fxReferenceOn: "", competence: "2026-12", competenceEnd: "2027-01", documentRef: "" };
    expect(toExpenseInput(form)).toMatchObject({ category: "ia", behavior: "variable", recurrence: "one_off", clientId: null, competenceEnd: null, fxRate: null });
    expect(toExpenseInput({ ...form, aiProvider: "" })).toMatchObject({ category: "outros", clientId: 9, competenceEnd: "2027-01" });
  });
  it("desconhecido e falta de base aparecem por escrito", () => {
    expect(known(null)).toBe("Desconhecido");
    expect(changeText(5, 0)).toContain("sem custo no mês anterior");
    expect(changeText(1_100_000, 1_000_000)).toContain("+10%");
  });
});
