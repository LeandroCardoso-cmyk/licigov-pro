/**
 * EXP-V21 (D) — economia gerencial do Control Center contra MySQL REAL e descartável, pelo router. Dados sintéticos.
 * Prova: capacidade exigida, ausência que não vira zero, despesa idempotente com conferência de versão, câmbio e consumo atribuído.
 */
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordAiUsage } from "../../services/aiUsageMeter";

const DB = process.env.DATABASE_URL;
const OWNER = 953_611, COMUM = 953_612, ORG = 953_601;
const RUN = Date.now().toString(36);
/** Mês fora do uso dos demais testes, para que os totais sejam só os daqui. */
const MONTH = "2031-03";
let conn: Connection;
let n = 0;
const key = () => `econ-${RUN}-${String(++n).padStart(8, "0")}`;

const expense = (over: Record<string, unknown> = {}) => ({
  vendor: "Fornecedor Sintético", description: "Hospedagem sintética", category: "infraestrutura", behavior: "fixed", recurrence: "one_off", clientId: null, aiProvider: null,
  currency: "BRL", amount: "489,00", fxRate: null, fxSource: null, fxReferenceOn: null, competence: MONTH, competenceEnd: null, documentRef: null, ...over,
}) as never;

async function cleanup() {
  await conn.query("DELETE FROM platform_expenses WHERE created_by_user_id = ?", [OWNER]);
  await conn.query("DELETE FROM platform_fx_premises WHERE updated_by_user_id = ?", [OWNER]);
  await conn.query("DELETE FROM ai_usage_ledger WHERE organization_id = ?", [ORG]);
  await conn.query("DELETE FROM audit_logs WHERE adminId = ?", [OWNER]);
  await conn.query("DELETE FROM users WHERE id IN (?, ?)", [OWNER, COMUM]);
}
async function economics(userId: number, role: "admin" | "user") {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role, name: "Pessoa Sintética", email: `u${userId}@teste.local` }, req: { headers: {}, ip: "127.0.0.1" }, res: {}, correlationId: key(),
  } as unknown as Parameters<typeof appRouter.createCaller>[0]).controlCenter.economics;
}

describe.skipIf(!DB)("Smoke MySQL real — economia gerencial do Control Center", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await cleanup();
    for (const [id, role] of [[OWNER, "admin"], [COMUM, "user"]] as const) await conn.execute("INSERT INTO users (id, openId, name, email, role) VALUES (?, ?, 'Pessoa Sintética', ?, ?)", [id, `open-${id}`, `u${id}@teste.local`, role]);
  });
  afterAll(async () => { if (conn) { await cleanup(); await conn.end(); } });

  it("usuário de órgão não lê nem grava", async () => {
    const api = await economics(COMUM, "user");
    for (const attempt of [api.consolidated(), api.expenses.list(), api.expenses.create({ expense: expense(), idempotencyKey: key() })]) await expect(attempt).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("despesa: mesma chave grava uma vez, versão antiga é recusada e cancelar mantém o registro", async () => {
    const api = await economics(OWNER, "admin");
    const k = key();
    const [a, b] = await Promise.all([1, 2].map(() => api.expenses.create({ expense: expense(), idempotencyKey: k })));
    expect(a!.id).toBe(b!.id);
    await expect(api.expenses.create({ expense: expense({ amount: "490,00" }), idempotencyKey: k })).rejects.toMatchObject({ code: expect.stringMatching(/CONFLICT|BAD_REQUEST/) });
    await api.expenses.update({ id: a!.id, expense: expense({ amount: "500,00" }), expectedRowVersion: 0 });
    await expect(api.expenses.update({ id: a!.id, expense: expense({ amount: "1,00" }), expectedRowVersion: 0 })).rejects.toMatchObject({ code: "CONFLICT" });
    await api.expenses.cancel({ id: a!.id, reason: "lançamento sintético", expectedRowVersion: 1 });
    expect((await api.expenses.list()).expenses.find((e) => e.id === a!.id)).toMatchObject({ amountCents: 50_000, status: "cancelled" });
    const [[audit]] = await conn.query<RowDataPacket[]>("SELECT COUNT(*) n FROM audit_logs WHERE adminId = ? AND details LIKE '%platform_expense_%'", [OWNER]);
    expect(Number(audit!.n)).toBe(3);
  });

  it("câmbio: declarado uma vez por mês, com conferência de versão", async () => {
    const api = await economics(OWNER, "admin");
    const fx = { competence: MONTH, rate: "5,4321", source: "Fonte sintética", referenceOn: "2031-03-31" };
    await api.setFx({ ...fx, expectedRowVersion: 0 });
    await expect(api.setFx({ ...fx, rate: "1,00", expectedRowVersion: 0 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await api.reconciliation({ month: MONTH }))).toBeTruthy();
    expect((await api.expenses.list()).fx.find((f) => f.competence === MONTH)).toMatchObject({ brlPerUsdMicro: 5_432_100, rowVersion: 1 });
  });

  it("consumo: a chamada grava módulo, processo, latência e tentativas, e aparece no mês sem ser inventada", async () => {
    await recordAiUsage({
      source: "cognitive_task", organizationId: ORG, task: "LEGAL_ANALYSIS", provider: "gemini", model: "gemini-2.5-flash", usage: { inputTokens: 1000, outputTokens: 500 }, correlationId: key(),
      moduleCode: "institutional_consultation", processRef: "proc-1", latencyMs: 0, attempts: 2,
    });
    await recordAiUsage({ source: "invoke_llm", organizationId: ORG, provider: "gemini", model: "gemini-2.5-flash", usage: null });
    const [lines] = await conn.query<RowDataPacket[]>("SELECT module_code m, process_ref p, latency_ms l, attempts a, cost_micro_usd c FROM ai_usage_ledger WHERE organization_id = ? ORDER BY id", [ORG]);
    expect(lines).toMatchObject([{ m: "institutional_consultation", p: "proc-1", l: 0, a: 2 }, { m: null, p: null, l: null, a: null, c: null }]);
    const month = new Date().toISOString().slice(0, 7);
    const seen = JSON.stringify(await (await economics(OWNER, "admin")).aiBreakdown({ month, organizationId: ORG }));
    expect(seen).toContain('"calls":2');
    expect(seen).toContain('"unmeteredCalls":1');
  });
});
