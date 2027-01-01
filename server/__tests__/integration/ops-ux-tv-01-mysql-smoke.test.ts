/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * OPS-UX-TV-01 — listagem de processos, agenda, painel e Modo TV contra MySQL REAL, pelas rotas tRPC.
 * Dados 100% sintéticos. Cobre: tenant A × B em linhas, contagens e opções de filtro; paginação estável em 300+ processos; contagens
 * acima dos limites antigos; payload mínimo da TV; vínculo revogado, sessão ausente, troca de órgão e projeção do admin da plataforma.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { runMigrations } from "../../bootstrap";
import { addDays } from "../../../shared/operationalCalendar";

const DB = process.env.DATABASE_URL;
const ORG = 990941;
const ORG2 = 990942;
const PROCESSES = 320;
const CONTRACTS = 120;
const SECRET = "SIGILOSO-MARIA-DA-SILVA";
const TODAY = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const year = TODAY.slice(0, 4);

let conn: mysql.Connection;
let seq = 0;
const users: Record<string, number> = {};

async function mkUser(key: string, org: number | null, memberRole: string, role = "user"): Promise<void> {
  const tag = `${key}-${Date.now()}-${++seq}`;
  const [u] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email, role) VALUES (?, 'Ops', ?, ?)", [`otv-${tag}`, `otv-${tag}@teste.local`, role]);
  if (org !== null) await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, u.insertId, memberRole]);
  users[key] = u.insertId;
}
async function caller(key: string | null, org?: number, role = "user") {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: key ? { id: users[key], role } : null, req: { headers: org ? { "x-organization-id": String(org) } : {} }, res: {},
    correlationId: `otv-${++seq}`, requestId: `req-${seq}`,
  } as any);
}
const code = (p: Promise<unknown>) => p.then(() => "OK", (e) => (e as { code?: string }).code);

async function bulk(table: string, columns: string[], rows: unknown[][]): Promise<void> {
  await conn.query(`INSERT INTO \`${table}\` (${columns.join(", ")}) VALUES ?`, [rows]);
}
async function cleanup() {
  for (const org of [ORG, ORG2]) {
    for (const t of ["operational_events", "operation_records", "contract_workspaces", "procurement_context_facts", "procurement_processes"]) await conn.query(`DELETE FROM \`${t}\` WHERE organization_id = ?`, [org]);
    await conn.query("DELETE FROM organization_members WHERE organizationId = ?", [org]);
  }
  await conn.query("DELETE FROM users WHERE openId LIKE 'otv-%'");
}

describe.skipIf(!DB)("OPS-UX-TV-01 (MySQL real)", { timeout: 120_000 }, () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    for (const [id, slug] of [[ORG, "ops-ux-tv-a"], [ORG2, "ops-ux-tv-b"]] as const) {
      await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE slug = VALUES(slug)", [id, slug, slug]);
    }
    await cleanup();
    await mkUser("viewer", ORG, "viewer");
    await mkUser("operator", ORG, "operator");
    await mkUser("viewerB", ORG2, "viewer");
    await mkUser("platform", null, "", "admin");

    const pCols = ["id", "organization_id", "process_number", "object", "modality", "current_stage", "status", "lifecycle_state", "created_at", "updated_at"];
    await bulk("procurement_processes", pCols, [
      ...Array.from({ length: PROCESSES }, (_, i) => [`otva-${i}`, ORG, `${year}/${String(i + 1).padStart(4, "0")}`, `Objeto sintético ${i + 1}`, i % 2 ? "pregao" : "concorrencia", i % 3 ? "DFD" : "TR", "em_andamento", "active", "2026-01-01 00:00:00", "2026-06-01 00:00:00"]),
      ["otva-velho", ORG, `${year}/9999`, "Geração substituída", "pregao", "DFD", "em_andamento", "superseded", "2026-01-01 00:00:00", "2026-06-01 00:00:00"],
      ["otvb-0", ORG2, "77/2019", `Objeto do outro órgão ${SECRET}`, "leilao", "EDITAL", "arquivado", "active", "2026-01-01 00:00:00", "2026-06-01 00:00:00"],
    ]);
    await bulk("procurement_context_facts", ["organization_id", "process_id", "path", "value_json", "value_hash", "source_type", "source_id", "source_version", "status", "actor_user_id", "dedup_key"], [
      [ORG, "otva-4", "demand.requestingUnit", JSON.stringify("Secretaria de Educação"), "h1", "user", "requesting-unit", "1", "confirmed", 1, "otv-a"],
      [ORG2, "otvb-0", "demand.requestingUnit", JSON.stringify("Unidade do outro órgão"), "h2", "user", "requesting-unit", "1", "confirmed", 1, "otv-b"],
    ]);
    const due = addDays(TODAY, 20);
    await bulk("contract_workspaces", ["id", "organization_id", "contract_number", "contractor", "object", "status"], [
      ...Array.from({ length: CONTRACTS }, (_, i) => [`otvc-${i}`, ORG, `${i + 1}/${year}`, `Contratado ${SECRET}`, `Objeto ${SECRET}`, "vigente"]),
      ["otvcb-0", ORG2, "888/2026", "Outro", "Outro", "vigente"],
    ]);
    const eCols = ["id", "organization_id", "event_type", "title", "event_date", "event_time", "reference_type", "reference_id", "auto_generated", "alert_offset_days"];
    await bulk("operational_events", eCols, [
      ...Array.from({ length: CONTRACTS }, (_, i) => [0, 7, 15, 30, 60, 90].map((d) => [`otve-${i}-${d}`, ORG, "vencimento_contrato", d ? `Alerta ${d}d — Contrato ${i + 1}` : `Vencimento — Contrato ${i + 1}`, addDays(due, -d), "", "contrato", `otvc-${i}`, 1, d])).flat(),
      ["otve-sessao", ORG, "sessao_publica", `Sessão ${SECRET}`, TODAY, "09:00", "", "", 0, 0],
      ["otveb-0", ORG2, "sessao_publica", "Sessão do outro órgão", TODAY, "10:00", "contrato", "otvcb-0", 0, 0],
      // Referência cruzada forjada: evento do órgão A apontando para contrato do órgão B nunca resolve o número.
      ["otve-cruz", ORG, "assinatura", "Assinatura", TODAY, "11:00", "contrato", "otvcb-0", 0, 0],
    ]);
    await bulk("operation_records", ["id", "organization_id", "record_type", "number", "object", "current_stage", "notes", "event_date", "event_time"], [
      ["otvr-tarefa", ORG, "tarefa", "5/2026", `Tarefa ${SECRET}`, "Em andamento", SECRET, addDays(TODAY, -3), ""],
      ["otvr-final", ORG, "tarefa", "777/2026", "Tarefa concluída", "Finalizado", "", TODAY, "16:00"],
      ["otvr-parecer", ORG, "parecer_externo", "444/2026", `Parecer ${SECRET}`, "Em análise", SECRET, TODAY, "14:00"],
    ]);
  }, 180_000);
  afterAll(async () => { await cleanup().catch(() => {}); await conn?.end(); });

  it("processos: total real acima do limite antigo; páginas sem repetição nem lacuna", async () => {
    const c = (await caller("viewer")).procurementProcess;
    const first = await c.searchProcesses({ pageSize: 50 });
    expect(first).toMatchObject({ total: PROCESSES, totalAll: PROCESSES, pageCount: 7 });
    const rest = await Promise.all([2, 3, 4, 5, 6, 7].map((page) => c.searchProcesses({ page, pageSize: 50 })));
    const ids = [first, ...rest].flatMap((p) => p.processes.map((r) => r.id));
    expect(new Set(ids).size).toBe(PROCESSES);
    expect(ids).not.toContain("otva-velho");
  });

  it("processos: busca por número, objeto e unidade; nada do outro órgão em linha, contagem ou filtro", async () => {
    const c = (await caller("viewer")).procurementProcess;
    expect((await c.searchProcesses({ search: "educacao" })).processes.map((p) => p.id)).toEqual(["otva-4"]);
    expect((await c.searchProcesses({ search: `${year}/0012` })).processes.map((p) => p.id)).toEqual(["otva-11"]);
    for (const search of [SECRET, "77/2019", "outro órgão", "otvb-0"]) expect((await c.searchProcesses({ search })).total).toBe(0);
    const page = await c.searchProcesses({});
    expect(page.facets).toEqual({ years: [year], modalities: ["concorrencia", "pregao"], stages: ["DFD", "TR"], statuses: ["em_andamento"] });
    expect(JSON.stringify(page)).not.toContain("outro órgão");
    expect(await (await caller("viewerB")).procurementProcess.searchProcesses({})).toMatchObject({ total: 1, totalAll: 1 });
    // Curinga de SQL é texto comum: a busca não passa por LIKE.
    expect((await c.searchProcesses({ search: "%" })).total).toBe(0);
  });

  it("agenda: um item por contrato, todos os prazos futuros preservados e contados", async () => {
    const c = (await caller("viewer")).departmentOperation;
    const all = await c.agenda({ limit: 500 });
    const expirations = all.entries.filter((e) => e.category === "vencimentos");
    expect(expirations).toHaveLength(CONTRACTS);
    // Vence em 20 dias: o vencimento e os lembretes de 7 e 15 dias ainda estão por vir.
    expect(expirations.every((e) => e.members.length === 3 && e.dueDate === addDays(TODAY, 20))).toBe(true);
    expect(all.entries[0]).toMatchObject({ referenceId: "otvr-tarefa", urgency: "atrasado" });
    const short = await c.agenda({});
    expect([short.entries.length, short.total]).toEqual([8, all.total]);
    expect(JSON.stringify(all)).not.toContain("outro órgão");
  });

  it("indicadores e painel não ficam limitados às leituras antigas", async () => {
    const c = (await caller("viewer")).departmentOperation;
    const { indicators } = await c.dashboard();
    expect(indicators).toMatchObject({ contractsExpiring: CONTRACTS, pendingTasks: 1 });
    const page = await c.monitoringPage({ pageSize: 10 });
    expect(page.totalAll).toBe(PROCESSES + 3);
    expect(page.rows).toHaveLength(10);
    expect(await c.monitoringPage({ search: "77/2019" })).toMatchObject({ total: 0 });
  });

  it("TV: Visualizador lê só a lista fechada de campos; texto livre, parecer, id e dado de outro órgão não saem do servidor", async () => {
    const panel = await (await caller("viewer")).departmentOperation.tvPanel();
    expect(Object.keys(panel).sort()).toEqual(["counters", "elevatedSession", "generatedAt", "incomplete", "items", "organizationName", "scope", "timeZone", "today"]);
    for (const i of panel.items) expect(Object.keys(i).sort()).toEqual(["category", "date", "endDate", "eventType", "key", "number", "time"]);
    const text = JSON.stringify(panel);
    for (const leak of [SECRET, "MARIA", "444/2026", "888/2026", "777/2026", "otv", "Sessão", "outro órgão"]) expect(text).not.toContain(leak);
    expect(panel).toMatchObject({ elevatedSession: false, incomplete: false, counters: { today: 2, sessions7d: 1, expirations30d: CONTRACTS } });
    expect(panel.items.find((i) => i.eventType === "assinatura")?.number).toBeNull();
    expect(panel.items.some((i) => i.number === `1/${year}`)).toBe(true);
    expect((await (await caller("operator")).departmentOperation.tvPanel()).elevatedSession).toBe(true);
    expect((await (await caller("viewerB")).departmentOperation.tvPanel()).scope).not.toBe(panel.scope);
  });

  it("TV: sem sessão, órgão alheio, projeção do admin da plataforma e vínculo revogado são recusados", async () => {
    expect(await code((await caller(null)).departmentOperation.tvPanel())).toBe("UNAUTHORIZED");
    expect(await code((await caller("viewer", ORG2)).departmentOperation.tvPanel())).toBe("FORBIDDEN");
    expect(await code((await caller("platform", ORG, "admin")).departmentOperation.tvPanel())).toBe("FORBIDDEN");
    const viewer = (await caller("viewer")).departmentOperation;
    expect(await code(viewer.tvPanel())).toBe("OK");
    await conn.execute("UPDATE organization_members SET ativo = 0 WHERE userId = ?", [users.viewer]);
    try { expect(await code(viewer.tvPanel())).toBe("FORBIDDEN"); } finally { await conn.execute("UPDATE organization_members SET ativo = 1 WHERE userId = ?", [users.viewer]); }
  });

  it("listagens: sem sessão e órgão alheio recusados; parâmetro desconhecido recusado", async () => {
    for (const c of [await caller(null), await caller("viewer", ORG2)]) {
      const codes = await Promise.all([c.procurementProcess.searchProcesses({}), c.departmentOperation.agenda({}), c.departmentOperation.monitoringPage({})].map(code));
      for (const got of codes) expect(["UNAUTHORIZED", "FORBIDDEN"]).toContain(got);
    }
    expect(await code((await caller("viewer")).procurementProcess.searchProcesses({ organizationId: ORG2 } as any))).toBe("BAD_REQUEST");
  });
});
