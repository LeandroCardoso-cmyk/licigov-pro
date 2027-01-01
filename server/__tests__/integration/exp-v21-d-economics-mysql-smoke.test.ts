/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * EXP-V21 D1–D6 — economia gerencial contra MySQL real, pelas rotas reais do Control Center. Clientes, órgãos e valores SINTÉTICOS
 * (organizações 998441 a 998445). Usa meses de 2031 para não cruzar com outros testes. Admins preexistentes do banco DESCARTÁVEL são
 * rebaixados e devolvidos no fim, como nos demais testes do Control Center. MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runMigrations } from "../../bootstrap";
import { requireControlCenterDb } from "../../db/controlCenterShared";
import { recordAiUsage } from "../../services/aiUsageMeter";
import { getAiBreakdown, getClientProfile, getClientsEconomics, getConsolidated, getEconomicSnapshot, getOrganizationAiUsage, getReconciliation, loadExpenseBook } from "../../db/controlCenterEconomics";

const ORGS = [998441, 998442, 998443, 998444, 998445];
const NOW = new Date("2031-06-15T15:00:00Z");
const MONTH = "2031-06";
const PREV = "2031-05";
const AI_BRL = [42, 87, 156, 69, 135];

describe.skipIf(!process.env.DATABASE_URL)("Control Center — economia gerencial em MySQL real", { timeout: 60_000 }, () => {
  const run = Date.now().toString(36);
  let conn: mysql.Connection;
  let seq = 0;
  let admins: number[] = [];
  const users: Record<string, number> = {};
  const clients: number[] = [];
  const key = () => `expd-${run}-${++seq}`;
  const rows = async (q: string, a: unknown[] = []): Promise<any[]> => (await conn.execute<mysql.RowDataPacket[]>(q, a as never))[0];
  const ph = (a: unknown[]) => a.map(() => "?").join(",");
  const caller = async (who: string, role = "admin", ip = "127.0.0.1"): Promise<any> => {
    const { appRouter } = await import("../../routers");
    return (appRouter.createCaller({ user: { id: users[who], role, name: who, email: `${who}@teste.local` }, req: { headers: {}, ip }, res: {}, correlationId: key() } as unknown as Parameters<typeof appRouter.createCaller>[0])).controlCenter;
  };
  const call = (org: number | null, over: Partial<{ month: string; task: string; provider: string; model: string; cost: number | null; reported: number; corr: string; day: string }> = {}) => {
    const o = { month: MONTH, task: "GENERATE_DOCUMENT", provider: "gemini", model: "gemini-sintetico", cost: 1_000_000 as number | null, reported: 1, corr: key(), day: "10", ...over };
    return conn.execute(`INSERT INTO ai_usage_ledger (organization_id, source, task, provider, model, usage_reported, input_tokens, output_tokens, cost_micro_usd, correlation_id, created_at) VALUES (?, 'cognitive_task', ?, ?, ?, ?, 100, 50, ?, ?, ?)`,
      [org, o.task, o.provider, o.model, o.reported, o.cost, o.corr, `${o.month}-${o.day} 12:00:00.000`]).then(() => o.corr);
  };
  const provenance = (org: number, corr: string, over: Partial<{ domain: string | null; process: string | null; stage: string | null; status: string; replay: number; task: string; month: string }> = {}) => {
    const o = { domain: "processo_licitatorio" as string | null, process: "501" as string | null, stage: "etp" as string | null, status: "completed", replay: 0, task: "GENERATE_DOCUMENT", month: MONTH, ...over };
    return conn.execute(`INSERT INTO cognitive_provenance (id, organization_id, correlation_id, task, execution_status, is_replay, business_domain, process_id, stage, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [key().slice(-24), org, corr, o.task, o.status, o.replay, o.domain, o.process, o.stage, `${o.month}-10 12:00:00.000`]);
  };
  const expense = (over: Record<string, unknown> = {}) => ({
    vendor: "Fornecedor Sintético", description: "Hospedagem", category: "infraestrutura", behavior: "fixed", recurrence: "recurring", clientId: null, aiProvider: null, currency: "BRL",
    amount: "1.000,00", fxRate: null, fxSource: null, fxReferenceOn: null, competence: PREV, competenceEnd: null, documentRef: null, ...over,
  });
  const clean = async () => {
    await conn.query(`DELETE FROM ai_usage_ledger WHERE created_at >= '2031-01-01' AND created_at < '2032-01-01'`);
    await conn.query(`DELETE FROM ai_usage_ledger WHERE organization_id IN (${ph(ORGS)})`, ORGS); // linhas na data real, se uma execução anterior parou no meio
    await conn.query(`DELETE FROM cognitive_provenance WHERE organization_id IN (${ph(ORGS)})`, ORGS);
    await conn.query(`DELETE FROM cognitive_observability WHERE tenant_id IN (${ph(ORGS)})`, ORGS);
    await conn.query(`DELETE FROM commercial_contracts WHERE client_id IN (SELECT id FROM commercial_clients WHERE organization_id IN (${ph(ORGS)}))`, ORGS);
    await conn.query(`DELETE FROM commercial_clients WHERE organization_id IN (${ph(ORGS)})`, ORGS);
    await conn.query(`DELETE FROM organizations WHERE id IN (${ph(ORGS)})`, ORGS);
    await conn.query(`DELETE FROM platform_expenses WHERE vendor LIKE 'Fornecedor Sintético%'`);
    await conn.query(`DELETE FROM platform_fx_premises WHERE competence LIKE '2031-%'`);
  };
  /** Só os clientes deste teste: o banco descartável pode ter contratos de outros testes. */
  const mine = async (month = MONTH) => (await getClientsEconomics(month, NOW)).clients.filter((c) => clients.includes(c.clientId));

  beforeAll(async () => {
    conn = await mysql.createConnection({ uri: process.env.DATABASE_URL!, timezone: "Z" });
    await runMigrations(conn);
    await clean();
    admins = (await rows("SELECT id FROM users WHERE role = 'admin'")).map((r) => Number(r.id));
    if (admins.length) await conn.query(`UPDATE users SET role = 'user' WHERE id IN (${ph(admins)})`, admins);
    for (const [tag, role] of [["owner", "admin"], ["sales", "admin"], ["orgAdmin", "user"]] as const) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, ?)", [`expd-${tag}-${run}`, `Sintético ${tag}`, `expd-${tag}-${run}@teste.local`, role]);
      users[tag] = r.insertId;
    }
    for (const [i, org] of ORGS.entries()) {
      await conn.execute("INSERT INTO organizations (id, nome, slug) VALUES (?, ?, ?)", [org, `Órgão SINTÉTICO D${i + 1}`, `expd-${org}-${run}`]);
      const [c] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO commercial_clients (organization_id, legal_name, commercial_status, created_by_user_id) VALUES (?, ?, 'active', ?)", [org, `Cliente SINTÉTICO D${i + 1}`, users.owner]);
      clients.push(c.insertId);
      await conn.execute(`INSERT INTO commercial_contracts (client_id, contract_number, object, starts_on, ends_on, total_cents, monthly_cents, status, created_by_user_id, idempotency_key, request_hash) VALUES (?, ?, 'Sintético', '2031-01-01', '2031-12-31', 1800000, 150000, 'active', ?, ?, 'x')`,
        [c.insertId, `EXPD-${i}-${run}`, users.owner, key()]);
      await call(org, { cost: (AI_BRL[i] / 5) * 1_000_000 });
    }
  }, 120_000);

  afterAll(async () => {
    await clean();
    const ids = Object.values(users);
    await conn.query(`DELETE FROM platform_capability_grants WHERE user_id IN (${ph(ids)})`, ids);
    await conn.query(`DELETE FROM audit_logs WHERE adminId IN (${ph(ids)})`, ids);
    await conn.query(`DELETE FROM users WHERE id IN (${ph(ids)})`, ids);
    if (admins.length) await conn.query(`UPDATE users SET role = 'admin' WHERE id IN (${ph(admins)})`, admins);
    await conn.end();
  });

  it("sem câmbio o custo em reais é desconhecido; com câmbio declarado, bate com o exemplo de 5 clientes", async () => {
    expect((await mine()).map((c) => [c.current.aiCents, c.current.balanceCents, c.current.gaps])).toEqual(ORGS.map(() => [null, null, ["sem_cambio"]]));
    const cc = await caller("owner");
    await cc.economics.setFx({ competence: MONTH, rate: "5,00", source: "Cotação sintética", referenceOn: "2031-06-01", expectedRowVersion: 0 });
    const list = await mine();
    expect(list.map((c) => c.current.aiCents)).toEqual(AI_BRL.map((v) => v * 100));
    expect(list.reduce((s, c) => s + (c.current.balanceCents ?? 0), 0)).toBe(701_100);
    expect(list.map((c) => c.current.revenueBaseCents)).toEqual(ORGS.map(() => 150_000));
  });

  it("câmbio: versão antiga é recusada e a disputa pela primeira gravação tem um só vencedor", async () => {
    const cc = await caller("owner");
    const fx = (rate: string, expectedRowVersion: number, competence = MONTH) => cc.economics.setFx({ competence, rate, source: "Cotação sintética", referenceOn: "2031-06-02", expectedRowVersion });
    await expect(fx("6,00", 0)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(cc.economics.setFx({ competence: MONTH, rate: "5,00", source: "Cotação sintética", referenceOn: "2031-02-31", expectedRowVersion: 1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(fx("0,1", 1)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const race = await Promise.allSettled([fx("5,10", 0, "2031-07"), fx("5,20", 0, "2031-07")]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(race.find((r) => r.status === "rejected")).toMatchObject({ reason: { code: "CONFLICT" } });
  });

  it("despesa: idempotência, corrida, correção com versão, cancelamento e trilha com o valor anterior", async () => {
    const cc = await caller("owner");
    const k = key();
    const [a, b] = await Promise.all([cc.economics.expenses.create({ expense: expense(), idempotencyKey: k }), cc.economics.expenses.create({ expense: expense(), idempotencyKey: k })]);
    expect(a.id).toBe(b.id);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    await expect(cc.economics.expenses.create({ expense: expense({ amount: "2.000,00" }), idempotencyKey: k })).rejects.toMatchObject({ code: "CONFLICT" });
    await cc.economics.expenses.update({ id: a.id, expense: expense({ amount: "1.200,00" }), expectedRowVersion: 0 });
    await expect(cc.economics.expenses.update({ id: a.id, expense: expense(), expectedRowVersion: 0 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(cc.economics.expenses.create({ expense: expense({ clientId: 2_000_000_000 }), idempotencyKey: key() })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(cc.economics.expenses.create({ expense: expense({ competenceEnd: "2031-01" }), idempotencyKey: key() })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const [log] = await rows("SELECT details FROM audit_logs WHERE adminId = ? AND details LIKE '%platform_expense_updated%'", [users.owner]);
    expect(String(log.details)).toContain('"before":100000');
    const gone = await cc.economics.expenses.create({ expense: expense({ vendor: "Fornecedor Sintético 2" }), idempotencyKey: key() });
    await cc.economics.expenses.cancel({ id: gone.id, reason: "Lançado em duplicidade", expectedRowVersion: 0 });
    await expect(cc.economics.expenses.update({ id: gone.id, expense: expense(), expectedRowVersion: 1 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect((await loadExpenseBook()).expenses.filter((e) => e.vendor.startsWith("Fornecedor Sintético")).map((e) => e.status).sort()).toEqual(["active", "cancelled"]);
  });

  it("falha na auditoria desfaz a despesa", async () => {
    const cc = await caller("owner", "admin", "x".repeat(60));
    const before = (await loadExpenseBook()).expenses.length;
    await expect(cc.economics.expenses.create({ expense: expense(), idempotencyKey: key() })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect((await loadExpenseBook()).expenses).toHaveLength(before);
  });

  it("consolidado: fatura substitui a estimativa e o mês anterior ao registro não inventa valor", async () => {
    const month = async () => (await getConsolidated(NOW)).months.find((m) => m.month === MONTH)!;
    expect((await month()).ai).toMatchObject({ cents: 48_900, source: "estimate" });
    const cc = await caller("owner");
    const inv = await cc.economics.expenses.create({
      expense: expense({ vendor: "Fornecedor Sintético IA", category: "ia", behavior: "variable", recurrence: "one_off", aiProvider: "gemini", currency: "USD", amount: "100,00", competence: MONTH }), idempotencyKey: key(),
    });
    const after = await month();
    expect(after.ai).toMatchObject({ cents: 50_000, source: "invoice", invoiceCents: 50_000 });
    expect(after.expenses).toMatchObject({ fixedCents: 120_000, variableSharedCents: 0, fixedCount: 1, variableCount: 0 });
    const april = (await getConsolidated(NOW)).months.find((m) => m.month === "2031-04")!;
    expect(april.ai).toMatchObject({ cents: null, gaps: ["sem_medicao"] });
    expect(april.afterRegisteredCents).toBeNull();
    expect((await getReconciliation(MONTH, new Date("2031-08-01T12:00:00Z"))).rows).toMatchObject([{ provider: "gemini", state: "dentro", invoicedMicroUsd: 100_000_000, invoiceIds: [inv.id] }]);
  });

  it("detalhamento usa o vínculo da proveniência e não multiplica nem escolhe chamada ambígua", async () => {
    const org = ORGS[0];
    const linked = await call(org, { cost: 2_000_000 });
    await provenance(org, linked);
    await provenance(org, linked, { replay: 1 }); // reaproveitamento não duplica
    const ambiguous = await call(org, { cost: 3_000_000 });
    await provenance(org, ambiguous, { process: "501" });
    await provenance(org, ambiguous, { process: "502", domain: "contratos" });
    await provenance(ORGS[1], linked, { process: "999" }); // mesma correlação em outro órgão não vaza
    await provenance(org, key(), { status: "failed", task: "RISK_ANALYSIS" });
    await provenance(org, key()); // concluída e sem linha no medidor
    const before = (await getAiBreakdown(MONTH, org)).metering;
    await provenance(org, key(), { status: "completed_degraded" }); // saída degradada também consome IA
    expect((await getAiBreakdown(MONTH, org)).metering).toMatchObject({ executions: before.executions + 1, missing: before.missing + 1 });
    await conn.execute("INSERT INTO cognitive_observability (id, tenant_id, correlation_id, task, latency_ms, execution_status, created_at) VALUES (?, ?, ?, 'GENERATE_DOCUMENT', 1500, 'completed', ?)", [key().slice(-20), org, linked, `${MONTH}-10 12:00:00.000`]);

    const d = await getAiBreakdown(MONTH, org);
    expect(d.total).toMatchObject({ calls: 3, costMicroUsd: 13_400_000 });
    expect(d.byTask.find((t) => t.key === "GENERATE_DOCUMENT")).toMatchObject({ usage: { calls: 3, costMicroUsd: 13_400_000 }, latency: { samples: 1, averageMs: 1_500 }, reused: 1 });
    expect(d.byTask.find((t) => t.key === "RISK_ANALYSIS")).toMatchObject({ usage: { calls: 0 }, failed: 1 });
    expect(d.byModule.map((m) => [m.label, m.usage.costMicroUsd])).toEqual([["Sem vínculo registrado", 11_400_000], ["Processo Licitatório", 2_000_000]]);
    expect(d.linkedProcesses).toMatchObject({ count: 1, averageMicroUsd: 2_000_000 });
    expect(d.metering.missing).toBeGreaterThanOrEqual(1);
    const all = await getAiBreakdown(MONTH);
    expect(all.total.calls).toBe(7);
    for (const g of [all.byTask, all.byModule, all.byStage, all.byOrganization, all.byModel]) expect(g.reduce((s, x) => s + x.usage.calls, 0)).toBe(7);
    expect(all.byOrganization.every((o) => o.label.startsWith("Órgão SINTÉTICO"))).toBe(true);
  });

  it("chamada sem tarifa, sem órgão e na virada do mês em UTC ficam no lugar certo", async () => {
    await call(ORGS[2], { cost: null, model: "modelo-sem-tarifa" });
    await call(null, { cost: 500_000 });
    await conn.execute("INSERT INTO ai_usage_ledger (organization_id, source, provider, usage_reported, cost_micro_usd, created_at) VALUES (?, 'cognitive_task', 'gemini', 1, 7, '2031-07-01 00:00:00.000')", [ORGS[2]]);
    const economics = await getClientsEconomics(MONTH, NOW);
    expect(economics.clients.find((c) => c.clientId === clients[2])!.current).toMatchObject({ aiCents: 15_600, gaps: ["custo_parcial"] });
    expect(economics.unassignedUsage).toMatchObject({ calls: 1, costMicroUsd: 500_000 });
  });

  it("perfil do cliente traz seis meses, receita por evento e contagens do órgão", async () => {
    const p = (await getClientProfile(clients[1], NOW))!;
    expect(p.months.map((m) => m.month)).toEqual(["2031-01", "2031-02", "2031-03", "2031-04", "2031-05", "2031-06"]);
    expect(p.months[5]).toMatchObject({ revenueBaseCents: 150_000, aiCents: 8_700, balanceCents: 141_300 });
    expect(p.months[4]).toMatchObject({ aiCents: null, gaps: ["sem_medicao"] });
    expect(p.revenue).toMatchObject({ contractedTotalCents: 1_800_000, billedNetCents: 0, receivedCents: 0, nextEndsOn: "2031-12-31" });
    expect(p.usage).toEqual({ members: 0, processes: 0, directProcesses: 0, officialDocuments: 0 });
    expect(await getClientProfile(2_000_000_000, NOW)).toBeNull();
  });

  it("contrato sem valor mensal deixa o saldo parcial e, sozinho, a receita desconhecida", async () => {
    const before = await mine();
    // Os dois primeiros têm execução sem linha no medidor (cenário anterior): o saldo existe, mas é parcial. O quarto não tem lacuna.
    expect(before[0].current).toMatchObject({ complete: false, gaps: ["execucao_sem_medicao"], aiCents: 6_700 });
    expect(before[3].current).toMatchObject({ complete: true, gaps: [] });
    await conn.execute("UPDATE commercial_contracts SET monthly_cents = NULL WHERE client_id = ?", [clients[0]]);
    try {
      const [c] = (await mine()).map((m) => m.current);
      expect(c).toMatchObject({ revenueBaseCents: null, withoutMonthlyValue: 1, balanceCents: null, complete: false });
      const m = (await getConsolidated(NOW)).months.find((x) => x.month === MONTH)!;
      expect(m.complete).toBe(false);
    } finally { await conn.execute("UPDATE commercial_contracts SET monthly_cents = 150000 WHERE client_id = ?", [clients[0]]); }
    const empty = await getClientsEconomics("2030-01", NOW); // mês sem nada: desconhecido, não zero
    if (empty.totals.included === 0) expect(empty.totals).toMatchObject({ revenueCents: null, balanceCents: null });
  });

  it("retrato dos alertas aponta tarifa ausente, medição incompleta e custos fixos sem derrubar o painel", async () => {
    const s = await getEconomicSnapshot({ provider: "gemini", model: "m", priced: true, nextPriceFrom: null }, NOW);
    expect(s.unpricedModels).toEqual([{ provider: "gemini", model: "modelo-sem-tarifa", calls: 1 }]);
    expect(s.metering.missing).toBeGreaterThanOrEqual(1);
    expect(s.fixedCosts).toEqual({ beforeCents: 120_000, afterCents: 120_000, month: MONTH });
    expect(s.aiByOrganization.map((o) => o.organizationId).sort()).toEqual(ORGS);
  });

  it("todas as leituras respondem pela rota para quem tem a capacidade e recusam administrador de órgão e equipe sem ela", async () => {
    const reads = (cc: any): Array<() => Promise<unknown>> => [
      () => cc.economics.consolidated(), () => cc.economics.aiBreakdown({ month: MONTH }), () => cc.economics.organizationAiUsage({ month: MONTH, organizationId: ORGS[0] }), () => cc.economics.clients({ month: MONTH }), () => cc.economics.client({ clientId: clients[0] }),
      () => cc.economics.expenses.list(), () => cc.economics.scenarioDefaults(), () => cc.economics.reconciliation({ month: MONTH }),
      () => cc.economics.simulate({ clients: [5], ticket: "1.500,00", aiMicroUsdPerClient: 1, fxRate: "5", usageChangePercent: 0, tariffChangePercent: 0, supportPerClient: "0", otherVariablePerClient: "0", fixed: "0" }),
    ];
    const owner = await caller("owner");
    for (const read of reads(owner)) await expect(read()).resolves.toBeTruthy();
    await expect(owner.alerts.list()).resolves.toHaveProperty("alerts");
    for (const read of reads(await caller("orgAdmin", "user"))) await expect(read()).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Modo governado: conta da equipe com capacidade comercial, sem a financeira.
    for (const [who, capability] of [["owner", "platform.owner"], ["sales", "commercial.manage"]] as const) {
      await conn.execute("INSERT INTO platform_capability_grants (user_id, capability, active_key, grant_source, granted_by_user_id, reason) VALUES (?, ?, ?, 'sintetico', ?, 'Sintético')", [users[who], capability, `${users[who]}:${capability}`, users.owner]);
    }
    const sales = await caller("sales");
    for (const read of reads(sales)) await expect(read()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(sales.economics.expenses.create({ expense: expense(), idempotencyKey: key() })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const visible = (await sales.alerts.list()).alerts.map((a: { type: string }) => a.type);
    expect(visible.filter((t: string) => /^(ai_|mrr_|client_balance|infrastructure)/.test(t))).toEqual([]);
  });

  it("lançamento sem câmbio impede comparar custos fixos, e falha no retrato não derruba os demais alertas", async () => {
    const cc = await caller("owner");
    const usd = await cc.economics.expenses.create({ expense: expense({ vendor: "Fornecedor Sintético USD", currency: "USD", amount: "10,00", competence: "2031-01", competenceEnd: "2031-01", recurrence: "recurring" }), idempotencyKey: key() });
    expect((await getEconomicSnapshot({ provider: "gemini", model: "m", priced: true, nextPriceFrom: null }, new Date("2031-01-20T12:00:00Z"))).fixedCosts).toBeNull();
    await cc.economics.expenses.cancel({ id: usd.id, reason: "Fim do cenário sintético", expectedRowVersion: 0 });
    await conn.query("RENAME TABLE ai_usage_ledger TO ai_usage_ledger_off");
    // Falha de leitura aparece como tal: não vira "nenhum alerta econômico".
    try { expect((await cc.alerts.list()).alerts.map((a: { type: string }) => a.type)).toContain("economics_unavailable"); } finally { await conn.query("RENAME TABLE ai_usage_ledger_off TO ai_usage_ledger"); }
  });

  it("consumo: a chamada grava módulo, processo, latência e tentativas, e aparece no mês sem ser inventada", async () => {
    await recordAiUsage({
      source: "cognitive_task", organizationId: ORGS[0], task: "LEGAL_ANALYSIS", provider: "gemini", model: "gemini-2.5-flash", usage: { inputTokens: 1000, outputTokens: 500 }, correlationId: key(),
      moduleCode: "institutional_consultation", processRef: "proc-1", latencyMs: 0, attempts: 2,
    });
    await recordAiUsage({ source: "invoke_llm", organizationId: ORGS[0], provider: "gemini", model: "gemini-2.5-flash", usage: null });
    const [lines] = await conn.query<mysql.RowDataPacket[]>("SELECT module_code m, process_ref p, latency_ms l, attempts a, cost_micro_usd c FROM ai_usage_ledger WHERE organization_id = ? AND created_at < '2031-01-01' ORDER BY id", [ORGS[0]]);
    expect(lines).toMatchObject([{ m: "institutional_consultation", p: "proc-1", l: 0, a: 2 }, { m: null, p: null, l: null, a: null, c: null }]);
    const month = new Date().toISOString().slice(0, 7);
    const seen = JSON.stringify(await (await caller("owner")).economics.aiBreakdown({ month, organizationId: ORGS[0] }));
    expect(seen).toContain('"calls":2');
    expect(seen).toContain('"unmeteredCalls":1');
    await conn.query("DELETE FROM ai_usage_ledger WHERE organization_id = ? AND created_at < '2031-01-01'", [ORGS[0]]);
  });

  it("entrada de um órgão: totais, cobertura, série e detalhes só dele, restritos já na consulta", async () => {
    const month = "2031-09";
    const [a, b] = ORGS;
    const both = async (org: number, o: { cost: number; model: string; task: string; stage: string; process: string }) => {
      await provenance(org, await call(org, { month, cost: o.cost, model: o.model, task: o.task }), { month, task: o.task, stage: o.stage, process: o.process });
    };
    // A: 2 medidas, 1 sem tokens, 1 sem tarifa, 1 execução sem medição. B: 1 medida e 4 sem medição. E uma chamada sem órgão.
    await both(a, { cost: 1_110_001, model: "modelo-exclusivo-a", task: "GENERATE_DOCUMENT", stage: "etapa-a", process: "proc-a" });
    await both(a, { cost: 2_220_002, model: "modelo-exclusivo-a", task: "GENERATE_DOCUMENT", stage: "etapa-a", process: "proc-a" });
    await call(a, { month, cost: null, reported: 0, model: "modelo-exclusivo-a" });
    await call(a, { month, cost: null, model: "modelo-a-sem-tarifa" });
    await call(a, { month: "2031-08", cost: 330_003, model: "modelo-exclusivo-a" });
    await provenance(a, key(), { month, stage: "etapa-a", process: "proc-a" });
    await both(b, { cost: 7_770_007, model: "modelo-exclusivo-b", task: "RISK_ANALYSIS", stage: "etapa-b", process: "proc-b" });
    await call(b, { month: "2031-08", cost: 8_880_008, model: "modelo-exclusivo-b" });
    for (let i = 0; i < 4; i++) await provenance(b, key(), { month, task: "RISK_ANALYSIS", stage: "etapa-b", process: "proc-b" });
    await call(null, { month, cost: 9_990_009, model: "modelo-sem-orgao" });
    for (const [org, task, ms] of [[a, "GENERATE_DOCUMENT", 1100], [b, "RISK_ANALYSIS", 7700]] as const) {
      await conn.execute("INSERT INTO cognitive_observability (id, tenant_id, correlation_id, task, latency_ms, execution_status, created_at) VALUES (?, ?, ?, ?, ?, 'completed', ?)", [key().slice(-20), org, key(), task, ms, `${month}-10 12:00:00.000`]);
    }

    const spy = vi.spyOn(await requireControlCenterDb(), "execute");
    const cc = await caller("owner");
    const read = async (organizationId: number) => {
      spy.mockClear();
      const answer = await cc.economics.organizationAiUsage({ month, organizationId });
      // O que o MySQL devolveu ao servidor, antes de qualquer cálculo: se outro órgão aparecesse aqui, o corte seria tardio.
      const fetched = JSON.stringify(await Promise.all(spy.mock.results.map(async (r) => (await r.value)[0])));
      return { answer, fetched, queries: spy.mock.calls.length, wire: JSON.stringify(answer) };
    };
    try {
      const A = await read(a);
      expect(A.queries).toBe(6);
      expect(A.answer.organization).toEqual({ id: a, name: "Órgão SINTÉTICO D1" });
      expect(A.answer.total).toEqual({ calls: 4, costMicroUsd: 3_330_003, unpricedCalls: 1, unmeteredCalls: 1 });
      expect(A.answer.metering).toEqual({ executions: 3, missing: 1, beforeMeter: 0, failedUnmetered: 0, extraAttempts: 0 });
      expect(A.answer.history.map((h: any) => h.usage.costMicroUsd).slice(-2)).toEqual([330_003, 3_330_003]);
      expect(A.answer.linkedProcesses).toMatchObject({ count: 1, averageMicroUsd: 3_330_003 });
      expect(A.answer.byTask).toMatchObject([{ key: "GENERATE_DOCUMENT", usage: { calls: 4 }, latency: { samples: 1, slowestMs: 1_100 } }]);
      expect(A.answer).not.toHaveProperty("byOrganization");
      const B = await read(b);
      expect(B.answer.total).toEqual({ calls: 1, costMicroUsd: 7_770_007, unpricedCalls: 0, unmeteredCalls: 0 });
      expect(B.answer.metering).toMatchObject({ executions: 5, missing: 4 });
      const all = await cc.economics.aiBreakdown({ month }); // a visão do Owner continua somando tudo
      expect(all.total).toMatchObject({ calls: 6, costMicroUsd: 21_090_019 });
      expect(all.metering).toMatchObject({ executions: 8, missing: 5 });
      expect((await cc.economics.aiBreakdown({ month, organizationId: a })).metering).toMatchObject({ executions: 3, missing: 1 });

      for (const text of [A.wire, A.fetched]) expect(text).not.toMatch(new RegExp(`${b}|SINTÉTICO D2|exclusivo-b|etapa-b|proc-b|RISK_ANALYSIS|777000|888000|999000|2109001|modelo-sem-orgao|7700`));
      for (const text of [B.wire, B.fetched]) expect(text).not.toMatch(new RegExp(`${a}|SINTÉTICO D1|exclusivo-a|etapa-a|proc-a|GENERATE_DOCUMENT"|111000|222000|333000|999000|2109001|modelo-sem-orgao|1100`));

      // Sem escopo válido: recusa antes de qualquer agregação, nunca a resposta global.
      for (const organizationId of [undefined, null, 0, -1, 1.5, String(a), Number.NaN]) {
        spy.mockClear();
        await expect(cc.economics.organizationAiUsage({ month, organizationId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        expect(spy).not.toHaveBeenCalled();
      }
      spy.mockClear();
      await expect(cc.economics.organizationAiUsage({ month, organizationId: 2_000_000_000 })).rejects.toMatchObject({ code: "NOT_FOUND", message: "Órgão não encontrado." });
      expect(spy).toHaveBeenCalledTimes(1);
      await expect(getOrganizationAiUsage(month, undefined as unknown as number)).rejects.toThrow(/identificador válido/);
    } finally { spy.mockRestore(); }
    const { appRouter } = await import("../../routers");
    const anonymous = appRouter.createCaller({ user: null, req: { headers: {} }, res: {}, correlationId: key() } as unknown as Parameters<typeof appRouter.createCaller>[0]);
    await expect(anonymous.controlCenter.economics.organizationAiUsage({ month, organizationId: a })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("sem as tabelas da migration, o painel responde e diz que não sabe", async () => {
    await conn.query("RENAME TABLE platform_expenses TO platform_expenses_off");
    try {
      expect((await getConsolidated(NOW)).expensesAvailable).toBe(false);
      expect((await mine())[0].current).toMatchObject({ aiCents: null, gaps: ["execucao_sem_medicao", "sem_cambio"] });
      expect((await getEconomicSnapshot({ provider: "gemini", model: "m", priced: true, nextPriceFrom: null }, NOW)).fixedCosts).toBeNull();
    } finally {
      await conn.query("RENAME TABLE platform_expenses_off TO platform_expenses");
    }
    await conn.query("RENAME TABLE platform_fx_premises TO platform_fx_premises_off");
    try {
      expect((await getConsolidated(NOW)).expensesAvailable).toBe(false);
      await expect((await caller("owner")).economics.setFx({ competence: MONTH, rate: "5,00", source: "Cotação sintética", referenceOn: "2031-06-01", expectedRowVersion: 0 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    } finally {
      await conn.query("RENAME TABLE platform_fx_premises_off TO platform_fx_premises");
    }
  });
});
