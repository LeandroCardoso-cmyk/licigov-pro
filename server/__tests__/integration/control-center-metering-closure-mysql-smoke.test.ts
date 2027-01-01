/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * CONTROL-CENTER-METERING-CLOSURE-02 — atribuição, cobertura e custo desconhecido contra MySQL real, com dois órgãos SINTÉTICOS
 * (998451 e 998452) e provedor de IA SIMULADO: nenhuma chamada externa. Cenários montados em 2032; só o do motor usa a data do dia.
 * MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setActiveProvider } from "../../_core/ai/providerAdapter";
import type { AIProvider } from "../../_core/ai/types";
import { runMigrations } from "../../bootstrap";
import { getAiBreakdown, getClientProfile, getClientsEconomics, getConsolidated, getEconomicSnapshot, getOrganizationAiUsage, getReconciliation, getScenarioDefaults } from "../../db/controlCenterEconomics";
import { getAiUsageSummary } from "../../db/controlCenterInsights";
import { executeCognitiveTask } from "../../services/aiExecutionEngine";
import { openCognitiveBudget } from "../../services/cognitiveCostBudget";

const [A, B] = [998451, 998452];
const ORGS = [A, B];
const MONTH = "2032-03";

describe.skipIf(!process.env.DATABASE_URL)("Control Center — atribuição e cobertura da medição de IA em MySQL real", { timeout: 60_000 }, () => {
  const run = Date.now().toString(36);
  let conn: mysql.Connection;
  let seq = 0;
  let clientA = 0;
  let clientB = 0;
  let owner = 0;
  const key = () => `mc2-${run}-${++seq}`;
  const at = (month: string, day = "10") => `${month}-${day} 12:00:00.000`;
  const call = async (org: number, o: Partial<{ corr: string; month: string; task: string; module: string | null; process: string | null; cost: number; attempts: number; provider: string; model: string }> = {}) => {
    const corr = o.corr ?? key();
    await conn.execute(`INSERT INTO ai_usage_ledger (organization_id, source, task, provider, model, usage_reported, input_tokens, output_tokens, cost_micro_usd, correlation_id, module_code, process_ref, attempts, created_at)
      VALUES (?, 'cognitive_task', ?, ?, ?, 1, 100, 50, ?, ?, ?, ?, ?, ?)`,
    [org, o.task ?? "GENERATE_DOCUMENT", o.provider ?? "gemini", o.model ?? "gemini-sintetico", o.cost ?? 1_000_000, corr, o.module ?? null, o.process ?? null, o.attempts ?? 1, at(o.month ?? MONTH)]);
    return corr;
  };
  const execution = async (org: number, corr: string, o: Partial<{ month: string; task: string; domain: string | null; process: string | null; stage: string | null; kind: string; artifact: string; status: string; provider: string | null; replay: number }> = {}) => {
    await conn.execute(`INSERT INTO cognitive_provenance (id, organization_id, correlation_id, task, provider, execution_mode, execution_status, is_replay, business_domain, process_id, stage, artifact_kind, artifact_id, created_at)
      VALUES (?, ?, ?, ?, ?, 'cognitive', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [key().slice(-24), org, corr, o.task ?? "GENERATE_DOCUMENT", o.provider === undefined ? "gemini" : o.provider, o.status ?? "completed", o.replay ?? 0, o.domain ?? null, o.process ?? null, o.stage ?? null, o.kind ?? null, o.artifact ?? null, at(o.month ?? MONTH)]);
  };
  const timeline = (org: number, corr: string, process: string) =>
    conn.execute("INSERT INTO process_timeline (id, organization_id, process_id, event_type, correlation_id, created_at) VALUES (?, ?, ?, 'sintetico', ?, ?)", [key().slice(-20), org, process, corr, at(MONTH)]);
  const clean = async () => {
    for (const [table, column] of [["ai_usage_ledger", "organization_id"], ["cognitive_provenance", "organization_id"], ["cognitive_observability", "tenant_id"], ["process_timeline", "organization_id"], ["generated_documents", "organization_id"],
      ["institutional_consultations", "organization_id"], ["contract_workspaces", "organization_id"], ["direct_procurement_workspaces", "organization_id"], ["idempotency_keys", "organizationId"]] as const) {
      await conn.query(`DELETE FROM ${table} WHERE ${column} IN (?, ?)`, ORGS);
    }
    await conn.query("DELETE FROM commercial_contracts WHERE client_id IN (SELECT id FROM commercial_clients WHERE organization_id IN (?, ?))", ORGS);
    await conn.query("DELETE FROM commercial_clients WHERE organization_id IN (?, ?)", ORGS);
    await conn.query("DELETE FROM organizations WHERE id IN (?, ?)", ORGS);
    await conn.query("DELETE FROM platform_fx_premises WHERE competence LIKE '2032-%'");
  };

  beforeAll(async () => {
    conn = await mysql.createConnection({ uri: process.env.DATABASE_URL!, timezone: "Z" });
    await runMigrations(conn);
    await clean();
    const [u] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email, role) VALUES (?, 'Sintético', ?, 'user')", [`mc2-${run}`, `mc2-${run}@teste.local`]);
    owner = u.insertId;
    const ids: number[] = [];
    for (const org of ORGS) {
      await conn.execute("INSERT INTO organizations (id, nome, slug) VALUES (?, ?, ?)", [org, `Órgão SINTÉTICO ${org}`, `mc2-${org}-${run}`]);
      const [c] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO commercial_clients (organization_id, legal_name, commercial_status, created_by_user_id) VALUES (?, ?, 'active', ?)", [org, `Cliente SINTÉTICO ${org}`, owner]);
      ids.push(c.insertId);
      await conn.execute(`INSERT INTO commercial_contracts (client_id, contract_number, object, starts_on, ends_on, total_cents, monthly_cents, status, created_by_user_id, idempotency_key, request_hash) VALUES (?, ?, 'Sintético', '2032-01-01', '2032-12-31', 1200000, 100000, 'active', ?, ?, 'x')`,
        [c.insertId, `MC2-${org}-${run}`, owner, key()]);
    }
    [clientA, clientB] = ids;
    await conn.query("INSERT INTO platform_fx_premises (competence, brl_per_usd_micro, source, reference_on, row_version, updated_by_user_id, correlation_id) VALUES ('2032-04', 5000000, 'Sintético', '2032-04-02', 1, ?, 'x')", [owner]);
  }, 120_000);

  afterAll(async () => {
    setActiveProvider(null);
    await clean();
    await conn.query("DELETE FROM users WHERE id = ?", [owner]);
    await conn.end();
  });

  it("recupera o vínculo só quando um registro da mesma operação e do mesmo órgão o comprova", async () => {
    // Documento gerado: etapa e processo vêm do artefato ligado à execução; o módulo já era informado.
    await conn.execute("INSERT INTO generated_documents (id, organization_id, process_id, kind) VALUES ('mc2-doc-etp', ?, 'mc2-lic-1', 'etp')", [A]);
    const etp = await call(A, { module: "processo_licitatorio" });
    await execution(A, etp, { domain: "processo_licitatorio", kind: "etp", artifact: "mc2-doc-etp" });
    await execution(A, etp, { status: "failed", provider: null }); // recusa do texto pelo serviço: não é outra chamada
    // Etapa e processo informados pela própria chamada, com a caixa usada pelo serviço.
    await execution(A, await call(A, { module: "processo_licitatorio", process: "mc2-lic-1" }), { domain: "processo_licitatorio", process: "mc2-lic-1", stage: "DFD" });
    // Contrato e contratação direta: só a linha do tempo mostra.
    await conn.execute("INSERT INTO contract_workspaces (id, organization_id) VALUES ('mc2-ctr-1', ?)", [A]);
    await conn.execute("INSERT INTO direct_procurement_workspaces (id, organization_id) VALUES ('mc2-dir-1', ?)", [A]);
    for (const id of ["mc2-ctr-1", "mc2-dir-1"]) { const c = await call(A, { task: "CONTRACT_REASONING" }); await execution(A, c, { task: "CONTRACT_REASONING" }); await timeline(A, c, id); await timeline(A, c, id); }
    // Tira-Dúvidas.
    const consultation = await call(A, { task: "LEGAL_ANALYSIS" });
    await conn.execute("INSERT INTO institutional_consultations (id, organization_id, user_id, correlation_id, created_at) VALUES ('mc2-cons-1', ?, ?, ?, ?)", [A, owner, consultation, at(MONTH)]);
    // Dois processos na mesma operação, e eventos só de outro órgão: sem vínculo.
    const ambiguous = await call(A, { task: "CONTRACT_REASONING" });
    await timeline(A, ambiguous, "mc2-ctr-1"); await timeline(A, ambiguous, "mc2-dir-1");
    const foreign = await call(A, { task: "CONTRACT_REASONING" });
    await timeline(B, foreign, "mc2-processo-do-b");
    // Execuções da mesma operação que informam processos diferentes: a linha do tempo não desempata.
    const conflicting = await call(A, { task: "ITEM_REASONING" });
    await execution(A, conflicting, { task: "ITEM_REASONING", process: "p-1" }); await execution(A, conflicting, { task: "ITEM_REASONING", process: "p-2" });
    await timeline(A, conflicting, "mc2-ctr-1");

    const d = (await getOrganizationAiUsage(MONTH, A))!;
    expect(d.total.calls).toBe(8);
    expect(d.attribution).toEqual({
      module: { declared: 2, recovered: 4, not_applicable: 0, none: 2 }, stage: { declared: 1, recovered: 1, not_applicable: 1, none: 5 }, process: { declared: 1, recovered: 3, not_applicable: 1, none: 3 },
    });
    expect(Object.fromEntries(d.byModule.map((m) => [m.label, m.usage.calls]))).toEqual({ "Processo Licitatório": 2, Contratos: 2, "Contratação Direta": 1, "Tira-Dúvidas": 1, "Sem vínculo registrado": 2 });
    expect(Object.fromEntries(d.byStage.map((m) => [m.label, m.usage.calls]))).toEqual({ ETP: 1, DFD: 1, "Não se aplica (Tira-Dúvidas)": 1, "Sem vínculo registrado": 5 });
    expect(d.linkedProcesses).toMatchObject({ count: 3, highestMicroUsd: 2_000_000 });
    expect(JSON.stringify(d)).not.toContain("processo-do-b");
    for (const g of [d.byTask, d.byModule, d.byStage, d.byModel]) expect(g.reduce((s, x) => s + x.usage.costMicroUsd, 0)).toBe(d.total.costMicroUsd); // nenhuma junção multiplica custo
    expect((await getOrganizationAiUsage(MONTH, B))!.total.calls).toBe(0);
  });

  it("cobertura: conta execuções, separa falha e tentativa extra, e replay não entra", async () => {
    const month = "2032-04";
    const twice = await call(A, { month, attempts: 3 }); // uma linha para duas execuções da mesma operação
    await execution(A, twice, { month }); await execution(A, twice, { month });
    await execution(A, key(), { month, status: "failed" });
    await execution(A, key(), { month, status: "failed", provider: null });
    await execution(A, await call(A, { month, task: "RISK_ANALYSIS" }), { month, task: "RISK_ANALYSIS", status: "failed" }); // medida e depois reprovada no contrato de saída
    await execution(A, key(), { month, replay: 1 });
    await execution(B, key(), { month });
    expect((await getAiBreakdown(month, A)).metering).toEqual({ executions: 2, missing: 1, beforeMeter: 0, failedUnmetered: 1, extraAttempts: 2 });
    expect((await getAiBreakdown(month, B)).metering).toEqual({ executions: 1, missing: 1, beforeMeter: 0, failedUnmetered: 0, extraAttempts: 0 });
    // Execução anterior à primeira linha que o medidor já gravou.
    await execution(B, key(), { month: "2000-01" });
    expect((await getAiBreakdown("2000-01", B)).metering).toMatchObject({ executions: 1, missing: 1, beforeMeter: 1 });
  });

  it("execução sem medição deixa o custo desconhecido ou mínimo, nunca zero nem saldo completo", async () => {
    const month = "2032-05";
    const now = new Date("2032-05-20T12:00:00Z");
    await execution(A, await call(A, { month, cost: 2_000_000 }), { month });
    await execution(B, key(), { month }); // B só tem execução sem linha no medidor
    const of = async (id: number) => (await getClientsEconomics(month, now)).clients.find((c) => c.clientId === id)!.current;
    expect(await of(clientA)).toMatchObject({ aiCents: 1_000, balanceCents: 99_000, complete: true, gaps: [] });
    expect(await of(clientB)).toMatchObject({ aiCents: null, balanceCents: null, complete: false, gaps: ["execucao_sem_medicao"], uncovered: { missing: 1, failed: 0 } });
    expect((await getClientsEconomics(month, now)).totals.complete).toBe(false);
    expect((await getClientProfile(clientB, now))!.months[5]).toMatchObject({ aiCents: null, gaps: ["execucao_sem_medicao"] });
    const ai = async () => (await getConsolidated(now)).months.find((m) => m.month === month)!;
    expect(await ai()).toMatchObject({ ai: { cents: 1_000, gaps: ["execucao_sem_medicao"] }, complete: false });
    await execution(A, key(), { month });
    expect(await of(clientA)).toMatchObject({ aiCents: 1_000, balanceCents: 99_000, complete: false, gaps: ["execucao_sem_medicao"] });
    expect((await getReconciliation(month, new Date("2032-07-01T12:00:00Z"))).rows).toMatchObject([{ provider: "gemini", estimate: { calls: 1 }, uncovered: { missing: 2, failed: 0 } }]);
    // Sem cliente comercial, o que não foi medido também aparece: nunca some da tela.
    await conn.execute("UPDATE commercial_clients SET organization_id = NULL WHERE id = ?", [clientB]);
    try { expect(await getClientsEconomics(month, now)).toMatchObject({ unassignedUsage: { calls: 0 }, unassignedUncovered: { missing: 1, failed: 0 } }); } finally { await conn.execute("UPDATE commercial_clients SET organization_id = ? WHERE id = ?", [B, clientB]); }
    // Só falhas na chamada ao provedor: sem prova de custo zero.
    const failures = "2032-06";
    await call(A, { month: failures });
    await execution(B, key(), { month: failures, status: "failed" });
    expect((await getClientsEconomics(failures, now)).clients.find((c) => c.clientId === clientB)!.current).toMatchObject({ aiCents: null, balanceCents: null, complete: false, gaps: ["falha_sem_medicao"] });
    // Saldo com lacuna não sustenta alerta de queda no mês seguinte.
    const s = await getEconomicSnapshot({ provider: "gemini", model: "m", priced: true, nextPriceFrom: null }, new Date("2032-06-10T12:00:00Z"));
    expect(s.clientBalances.find((c) => c.clientId === clientA)).toMatchObject({ afterCents: null });
  });

  it("na virada do mês em UTC, ainda dia anterior em São Paulo, a chamada entra na série do painel", async () => {
    await call(A, { month: "2032-09" });
    await conn.execute("UPDATE ai_usage_ledger SET created_at = '2032-09-01 00:30:00.000' WHERE organization_id = ? AND created_at >= '2032-09-01'", [A]);
    const { months } = await getAiUsageSummary(new Date("2032-09-01T01:00:00Z"));
    expect(months[months.length - 1]).toMatchObject({ month: "2032-09", calls: 1 });
  });

  it("virada de tarifa aparece no mês em que vale, e só para modelo usado", async () => {
    await call(A, { month: "2026-12", provider: "gemini", model: "gemini-3.8-flash" });
    await call(A, { month: "2027-01", provider: "gemini", model: "gemini-3.8-flash" });
    await call(A, { month: "2027-02", provider: "gemini", model: "gemini-3.8-flash" });
    expect((await getAiBreakdown("2027-01", A)).tariffChanges).toEqual([{ model: "gemini · gemini-3.8-flash", effectiveFrom: "2027-01-01T00:00:00Z", input: { before: 750, after: 1_500 }, output: { before: 3_750, after: 7_500 } }]);
    expect((await getAiBreakdown("2026-12", A)).tariffChanges).toEqual([]);
    expect((await getAiBreakdown("2027-02", A)).tariffChanges).toEqual([]);
    expect((await getAiBreakdown(MONTH, A)).tariffChanges).toEqual([]);
    const model = { provider: "gemini", model: "gemini-3.8-flash" };
    expect((await getScenarioDefaults(new Date("2027-01-10T12:00:00Z"), model)).tariffChange).toMatchObject({ effectiveFrom: "2027-01-01T00:00:00Z" });
    expect((await getScenarioDefaults(new Date("2027-02-10T12:00:00Z"), model)).tariffChange).toBeNull();
    const configured = { provider: "gemini", model: "gemini-3.8-flash", priced: true, nextPriceFrom: null };
    expect((await getEconomicSnapshot(configured, new Date("2027-02-10T12:00:00Z"))).tariffChangedOn).toBe("2027-01-01");
    expect((await getEconomicSnapshot(configured, new Date("2026-12-20T12:00:00Z"))).tariffChangedOn).toBeNull();
    await conn.query("DELETE FROM ai_usage_ledger WHERE organization_id = ? AND created_at < '2032-01-01'", [A]);
  });

  it("motor real com provedor simulado: uma linha por chamada, replay sem cobrança, falha fora do medidor e reserva fora do custo", async () => {
    let calls = 0;
    let fail = false;
    setActiveProvider({
      name: "gemini", modelId: "gemini-3.8-flash", isConfigured: () => true, generateText: async () => "",
      generate: async () => {
        calls++;
        if (fail) throw Object.assign(new Error("recusa sintética"), { status: 400 });
        return { text: "resposta sintética", finishReason: "stop", usage: { inputTokens: 1_000, outputTokens: 200, totalTokens: 1_200 } };
      },
    } as unknown as AIProvider);
    const task = (o: Record<string, unknown> = {}): any => ({ task: "LEGAL_ANALYSIS", tenantId: A, userId: String(owner), query: "pergunta sintética", businessDomain: "parecer_juridico", processId: "mc2-ctr-1", correlationId: key(), ...o });
    const ledger = async () => (await conn.query<mysql.RowDataPacket[]>("SELECT cost_micro_usd cost, module_code m, process_ref p, attempts a FROM ai_usage_ledger WHERE organization_id = ? AND created_at < '2032-01-01' ORDER BY id", [A]))[0];

    const replayable = { idempotencyKey: key(), actorUserId: owner };
    const first = await executeCognitiveTask(task(replayable));
    const again = await executeCognitiveTask(task(replayable));
    expect([calls, again.replayed, again.response.content]).toEqual([1, true, first.response.content]);
    const measured = await ledger();
    expect(measured).toHaveLength(1);
    expect(measured[0]).toMatchObject({ m: "parecer_juridico", p: "mc2-ctr-1", a: 1 });

    const budget = openCognitiveBudget({ tenantId: A, operation: "sintetico", correlationId: key(), limitUsd: 5 });
    const guarded = await executeCognitiveTask(task({ costBudget: budget, maxOutputTokens: 2_000 }));
    const reserved = (guarded as any).costGuard.reservedMicroUsd as number;
    const rows = await ledger();
    expect(rows).toHaveLength(2);
    expect(reserved).toBeGreaterThan(Number(rows[1].cost)); // o teto reservado é maior que o medido e não vai para o medidor
    expect(Number(rows[1].cost)).toBe(Number(rows[0].cost));

    fail = true;
    await expect(executeCognitiveTask(task())).rejects.toThrow();
    expect(await ledger()).toHaveLength(2);
    const d = (await getOrganizationAiUsage(new Date().toISOString().slice(0, 7), A))!;
    expect(d.total).toMatchObject({ calls: 2, costMicroUsd: Number(rows[0].cost) * 2, unpricedCalls: 0 });
    expect(d.metering).toMatchObject({ executions: 2, missing: 0, failedUnmetered: 1 });
    expect(d.byTask[0]).toMatchObject({ key: "LEGAL_ANALYSIS", reused: 1, failed: 1 });
    expect(d.attribution.process).toMatchObject({ declared: 2, none: 0 });
  });
});
