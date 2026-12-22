/**
 * ADMIN-1 — Fundação do LiciGov Control Center — smoke contra MySQL REAL (DESCARTÁVEL). Só roda com DATABASE_URL.
 *
 * Dados 100% sintéticos (organizações 997201/997202/997203, usuários `a1cc-*@teste.local`, CNPJs de teste). Para provar
 * os modos de autoridade, os administradores de plataforma PRÉ-EXISTENTES no banco descartável são rebaixados
 * temporariamente e as concessões de capacidade criadas aqui são removidas no afterAll (o banco volta ao modo de
 * transição). Nunca apontar para banco real. Rodar ISOLADO ou com `--no-file-parallelism`.
 *
 * Cobre: autoridade (transição × governado, bootstrap governado, Owner, capacidades, último Owner, auditoria
 * fail-closed, concorrência), licenças (motor único, idempotência, CAS, concorrência, adoção de legado, ambiguidade
 * BLOCKED_DATA_RECONCILIATION, UNIQUE no banco, estados), enforcement (off/observe/enforce, escopo, ativa, expirada,
 * suspensa, não contratada, consulta preservada) e clientes (conversão sem redigitação, deduplicação, vínculo,
 * onboarding reutilizado, situação comercial, bloqueio institucional, recusa a usuários dos órgãos).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";

const DB = process.env.DATABASE_URL;
const ORG_A = 997201;
const ORG_B = 997202;
const ORG_C = 997203;
/** `audit_logs.ipAddress` é VARCHAR(45): em modo estrito o INSERT da auditoria FALHA ⇒ prova do fail-closed. */
const AUDIT_BREAKING_IP = "x".repeat(60);
/** CNPJs válidos (dígitos verificadores corretos) — fictícios para teste. */
const CNPJ_1 = "11222333000181";
const CNPJ_2 = "11444777000161";

describe.skipIf(!DB)("ADMIN-1 — Control Center (MySQL real)", { timeout: 120000 }, () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const users: Record<string, number> = {};
  let preexistingAdmins: number[] = [];
  const createdOrgIds: number[] = [];
  const proposalIds: number[] = [];
  const savedEnv = { mode: process.env.MODULE_LICENSE_ENFORCEMENT, orgs: process.env.MODULE_LICENSE_ENFORCEMENT_ORG_IDS };

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    const [mode] = await conn.query<mysql.RowDataPacket[]>("SELECT @@GLOBAL.sql_mode AS m");
    expect(String(mode[0].m)).toMatch(/STRICT_TRANS_TABLES|STRICT_ALL_TABLES/);
    const [admins] = await conn.query<mysql.RowDataPacket[]>("SELECT id FROM users WHERE role = 'admin'");
    preexistingAdmins = admins.map((r) => Number(r.id));
    if (preexistingAdmins.length) {
      await conn.query(`UPDATE users SET role = 'user' WHERE id IN (${preexistingAdmins.map(() => "?").join(",")})`, preexistingAdmins);
    }
    const [grants] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM platform_capability_grants WHERE active_key IS NOT NULL");
    expect(Number(grants[0].n)).toBe(0); // banco descartável começa em modo de transição
    for (const [id, tag] of [[ORG_A, "a"], [ORG_B, "b"], [ORG_C, "c"]] as const) {
      await conn.execute(`INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1)`, [id, `Org SINTÉTICA ADMIN-1 ${tag} ${stamp}`, `a1cc-${tag}-${stamp}`]);
    }
    const insertUser = async (tag: string, role: "user" | "admin" = "user") => {
      const [r] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, ?)`,
        [`a1cc-${tag}-${stamp}`, `Sintético ${tag}`, `a1cc-${tag}-${stamp}@teste.local`, role],
      );
      users[tag] = r.insertId;
    };
    for (const role of ["owner", "operator", "viewer"]) {
      await insertUser(role);
      await conn.execute(`INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)`, [ORG_A, users[role], role]);
    }
    await insertUser("adminA", "admin");
    await insertUser("adminB", "admin");
    await insertUser("adminC", "admin");
  });

  afterAll(async () => {
    process.env.MODULE_LICENSE_ENFORCEMENT = savedEnv.mode;
    process.env.MODULE_LICENSE_ENFORCEMENT_ORG_IDS = savedEnv.orgs;
    if (savedEnv.mode === undefined) delete process.env.MODULE_LICENSE_ENFORCEMENT;
    if (savedEnv.orgs === undefined) delete process.env.MODULE_LICENSE_ENFORCEMENT_ORG_IDS;
    if (!conn) return;
    const del = async (q: string, p: unknown[]) => { await conn.execute(q, p).catch(() => {}); };
    const ids = Object.values(users);
    const orgs = [ORG_A, ORG_B, ORG_C, ...createdOrgIds];
    const ph = (a: unknown[]) => a.map(() => "?").join(",");
    await del(`DELETE FROM platform_capability_grants WHERE user_id IN (${ph(ids)})`, ids);
    await del(`DELETE FROM licensed_module_events WHERE organization_id IN (${ph(orgs)})`, orgs);
    await del(`DELETE FROM licensed_modules WHERE organization_id IN (${ph(orgs)})`, orgs);
    await del(`DELETE FROM commercial_clients WHERE created_by_user_id IN (${ph(ids)})`, ids);
    if (proposalIds.length) await del(`DELETE FROM proposal_requests WHERE id IN (${ph(proposalIds)})`, proposalIds);
    await del(`DELETE FROM tasks WHERE organizationId IN (${ph(orgs)})`, orgs);
    await del(`DELETE FROM institutional_invitations WHERE organizationId IN (${ph(orgs)})`, orgs);
    await del(`DELETE FROM activity_logs WHERE organizationId IN (${ph(orgs)})`, orgs);
    await del(`DELETE FROM email_outbox WHERE organizationId IN (${ph(orgs)})`, orgs);
    await del(`DELETE FROM audit_logs WHERE adminId IN (${ph(ids)})`, ids);
    await del(`DELETE FROM organization_members WHERE organizationId IN (${ph(orgs)})`, orgs);
    await del(`DELETE FROM users WHERE id IN (${ph(ids)})`, ids);
    await del(`DELETE FROM organizations WHERE id IN (${ph(orgs)})`, orgs);
    if (preexistingAdmins.length) {
      await conn.query(`UPDATE users SET role = 'admin' WHERE id IN (${ph(preexistingAdmins)})`, preexistingAdmins);
    }
    await conn.end();
  });

  async function makeCaller(userId: number, role: "user" | "admin" = "user", headers: Record<string, string> = {}, ip = "127.0.0.1") {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role, name: `Sintético ${userId}`, email: `u${userId}@teste.local` },
      req: { headers, ip },
      res: {},
      correlationId: `test-a1cc-${userId}-${Math.random().toString(36).slice(2, 8)}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  const q = async (sql: string, p: unknown[] = []) => (await conn.execute<mysql.RowDataPacket[]>(sql, p))[0];
  const key = (tag: string) => `a1cc-${tag}-${stamp}-${Math.random().toString(36).slice(2, 10)}`;
  const admin = (tag: "adminA" | "adminB" | "adminC", ip?: string) => makeCaller(users[tag], "admin", {}, ip);

  describe("autoridade da plataforma — modo de transição", () => {
    it("usuários dos órgãos (inclusive owner institucional) são recusados no Control Center", async () => {
      for (const tag of ["owner", "operator", "viewer"]) {
        const c = await makeCaller(users[tag], "user", { "x-organization-id": String(ORG_A) });
        await expect(c.controlCenter.me()).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(c.controlCenter.clients.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(c.controlCenter.licenses.organizations()).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "grant", idempotencyKey: key("deny") })).rejects.toMatchObject({ code: "FORBIDDEN" });
      }
      expect((await q(`SELECT COUNT(*) n FROM licensed_modules WHERE organization_id = ?`, [ORG_A]))[0].n).toBe(0);
    });

    it("sem Owner designado: admin preserva o acesso atual (capacidades delegáveis), mas ninguém é Owner", async () => {
      const me = await (await admin("adminB")).controlCenter.me();
      expect(me.authority).toMatchObject({ isPlatformAdmin: true, mode: "transition", isOwner: false });
      expect(me.authority.capabilities).toEqual(expect.arrayContaining(["commercial.manage", "finance.manage", "licensing.manage", "tenant.support"]));
      expect(me.authority.capabilities).not.toContain("platform.owner");
      await expect((await admin("adminB")).controlCenter.staff.grant({ userId: users.adminC, capability: "commercial.manage" }))
        .rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("bootstrap") });
    });
  });

  describe("licenças — motor único governado", () => {
    it("concede com auditoria atômica, evento append-only e current_key; replay idempotente (mesmo pedido); chave reutilizada com outro pedido ⇒ CONFLICT", async () => {
      const c = await admin("adminB");
      const k = key("grant");
      const res = await c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "grant", plan: "professional", validUntil: "2099-12-31", idempotencyKey: k });
      expect(res.outcome).toBe("applied");
      expect(res.status).toMatchObject({ state: "active", source: "current", validUntil: "2099-12-31", rowVersion: 1 });
      const rows = await q(`SELECT current_key, commercial_status, active FROM licensed_modules WHERE organization_id = ? AND business_domain_code = 'contratos'`, [ORG_A]);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ current_key: `${ORG_A}:contratos`, commercial_status: "active", active: 1 });
      expect((await q(`SELECT COUNT(*) n FROM audit_logs WHERE adminId = ? AND details LIKE '%module_license_grant%' AND details LIKE ?`, [users.adminB, `%${k}%`]))[0].n).toBe(1);
      const replay = await c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "grant", plan: "professional", validUntil: "2099-12-31", idempotencyKey: k });
      expect(replay.outcome).toBe("replayed");
      expect((await q(`SELECT COUNT(*) n FROM licensed_module_events WHERE idempotency_key = ?`, [k]))[0].n).toBe(1);
      // Resposta perdida + operador corrige a data e reenvia com a MESMA chave ⇒ recusado (nunca "já registrada" em silêncio).
      await expect(c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "grant", plan: "professional", validUntil: "2098-06-30", idempotencyKey: k }))
        .rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("pedido diferente") });
      expect((await q(`SELECT expiration_date FROM licensed_modules WHERE current_key = ?`, [`${ORG_A}:contratos`]))[0].expiration_date).toBe("2099-12-31");
      await expect(c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "suspend", reason: "teste sintético", idempotencyKey: k }))
        .rejects.toMatchObject({ code: "CONFLICT" });
    });

    it("CAS: versão divergente ⇒ CONFLICT sem escrita; transições inválidas recusadas; vigência no passado recusada", async () => {
      const c = await admin("adminB");
      await expect(c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "renew", validUntil: "2098-01-01", expectedRowVersion: 0, idempotencyKey: key("cas") }))
        .rejects.toMatchObject({ code: "CONFLICT" });
      await expect(c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "grant", idempotencyKey: key("dup") }))
        .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "reactivate", reason: "teste sintético", idempotencyKey: key("react") }))
        .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "renew", validUntil: "2001-01-01", idempotencyKey: key("past") }))
        .rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "suspend", idempotencyKey: key("noreason") }))
        .rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect((await q(`SELECT row_version FROM licensed_modules WHERE current_key = ?`, [`${ORG_A}:contratos`]))[0].row_version).toBe(1);
    });

    it("suspender → reativar preserva o histórico (append-only), MANTÉM o término quando não informado e renovar encerra o rótulo 'Reativada'", async () => {
      const c = await admin("adminB");
      const s = await c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "suspend", reason: "inadimplência declarada (sintético)", expectedRowVersion: 1, idempotencyKey: key("susp") });
      expect(s.status.state).toBe("suspended");
      const r = await c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "reactivate", reason: "regularizado (sintético)", idempotencyKey: key("reac") });
      expect(r.status).toMatchObject({ state: "reactivated", validUntil: "2099-12-31" }); // nunca vira indeterminada sem querer
      const r2 = await c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratos", action: "renew", validUntil: "2099-12-31", expectedRowVersion: 3, idempotencyKey: key("renew-after-reac") });
      expect(r2.status).toMatchObject({ state: "active", reactivatedAt: null, rowVersion: 4 });
      const hist = await c.controlCenter.licenses.history({ organizationId: ORG_A, code: "contratos" });
      expect(hist.map((e) => e.action)).toEqual(["renew", "reactivate", "suspend", "grant"]);
      expect((await q(`SELECT COUNT(*) n FROM licensed_modules WHERE organization_id = ? AND business_domain_code = 'contratos'`, [ORG_A]))[0].n).toBe(1);
    });

    it("concorrência: concessões simultâneas do mesmo par ⇒ exatamente uma aplicada e uma única linha", async () => {
      const c = await admin("adminB");
      const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) =>
        c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "processo_licitatorio", action: "grant", idempotencyKey: key(`race${i}`) })));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      for (const r of results) if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "PRECONDITION_FAILED" });
      expect((await q(`SELECT COUNT(*) n FROM licensed_modules WHERE organization_id = ? AND business_domain_code = 'processo_licitatorio'`, [ORG_A]))[0].n).toBe(1);
    });

    it("UNIQUE(current_key) no banco impede segunda licença vigente do mesmo par", async () => {
      await expect(conn.execute(
        `INSERT INTO licensed_modules (id, organization_id, business_domain_code, current_key) VALUES (?, ?, 'contratos', ?)`,
        [`dup${stamp}`.slice(0, 20), ORG_A, `${ORG_A}:contratos`],
      )).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    });

    it("legado ÚNICO é adotado na primeira mutação (mesma linha); legado AMBÍGUO fica BLOCKED_DATA_RECONCILIATION sem escrita", async () => {
      await conn.execute(`INSERT INTO licensed_modules (id, organization_id, business_domain_code, plan, active, activation_date, expiration_date) VALUES (?, ?, 'contratos', 'basic', 1, '2026-01-01T10:00:00.000Z', NULL)`, [`leg1${stamp}`.slice(0, 20), ORG_B]);
      for (const n of [1, 2]) {
        await conn.execute(`INSERT INTO licensed_modules (id, organization_id, business_domain_code, plan, active, activation_date) VALUES (?, ?, 'gestao_departamento', 'basic', ?, '2026-01-01')`, [`amb${n}${stamp}`.slice(0, 20), ORG_B, n === 1 ? 1 : 0]);
      }
      const c = await admin("adminB");
      const before = await c.controlCenter.licenses.byOrganization({ organizationId: ORG_B });
      const legacy = before.statuses.find((s) => s.businessDomainCode === "contratos")!;
      expect(legacy).toMatchObject({ source: "legacy", state: "active", validFrom: "2026-01-01" });
      const amb = before.statuses.find((s) => s.businessDomainCode === "gestao_departamento")!;
      expect(amb).toMatchObject({ source: "ambiguous", integrity: "ambiguous", state: "active", candidateCount: 2 });

      const adopted = await c.controlCenter.licenses.mutate({ organizationId: ORG_B, code: "contratos", action: "renew", validUntil: "2099-06-30", idempotencyKey: key("adopt") });
      expect(adopted.status).toMatchObject({ source: "current", licenseId: `leg1${stamp}`.slice(0, 20) });
      const [ev] = await q(`SELECT before_json FROM licensed_module_events WHERE organization_id = ? AND business_domain_code = 'contratos'`, [ORG_B]);
      expect(JSON.parse(String(ev.before_json))).toMatchObject({ adoptedFromLegacy: true, governed: false });

      const snap = await q(`SELECT id, active, current_key, row_version FROM licensed_modules WHERE organization_id = ? AND business_domain_code = 'gestao_departamento' ORDER BY id`, [ORG_B]);
      await expect(c.controlCenter.licenses.mutate({ organizationId: ORG_B, code: "gestao_departamento", action: "renew", validUntil: "2099-01-01", idempotencyKey: key("amb") }))
        .rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("reconciliação humana") });
      expect(await q(`SELECT id, active, current_key, row_version FROM licensed_modules WHERE organization_id = ? AND business_domain_code = 'gestao_departamento' ORDER BY id`, [ORG_B])).toEqual(snap);
      expect((await q(`SELECT COUNT(*) n FROM licensed_module_events WHERE organization_id = ? AND business_domain_code = 'gestao_departamento'`, [ORG_B]))[0].n).toBe(0);
      const integrity = await c.controlCenter.licenses.integrity();
      expect(integrity.ambiguousSample).toEqual(expect.arrayContaining([{ organizationId: ORG_B, businessDomainCode: "gestao_departamento", rows: 2 }]));
    });

    it("auditoria indisponível ⇒ nenhuma licença, evento ou linha (fail-closed atômico)", async () => {
      const c = await makeCaller(users.adminB, "admin", {}, AUDIT_BREAKING_IP);
      await expect(c.controlCenter.licenses.mutate({ organizationId: ORG_C, code: "contratos", action: "grant", idempotencyKey: key("auditfail") }))
        .rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
      expect((await q(`SELECT COUNT(*) n FROM licensed_modules WHERE organization_id = ?`, [ORG_C]))[0].n).toBe(0);
      expect((await q(`SELECT COUNT(*) n FROM licensed_module_events WHERE organization_id = ?`, [ORG_C]))[0].n).toBe(0);
    });

    it("caminho legado moduleLicensing.activateModule/deactivateModule usa o mesmo motor (sem segunda fonte de verdade)", async () => {
      const c = await makeCaller(users.adminB, "admin", { "x-organization-id": String(ORG_C) });
      const res = await c.moduleLicensing.activateModule({ code: "parecer_juridico", plan: "basic" });
      expect(res.module).toMatchObject({ organizationId: ORG_C, state: "active" });
      await c.moduleLicensing.deactivateModule({ code: "parecer_juridico" });
      const again = await c.moduleLicensing.activateModule({ code: "parecer_juridico", plan: "professional" });
      expect(again.module.id).toBe(res.module.id);
      const rows = await q(`SELECT current_key, commercial_status FROM licensed_modules WHERE organization_id = ? AND business_domain_code = 'parecer_juridico'`, [ORG_C]);
      expect(rows).toEqual([{ current_key: `${ORG_C}:parecer_juridico`, commercial_status: "active" }]);
      expect((await q(`SELECT action FROM licensed_module_events WHERE organization_id = ? ORDER BY id`, [ORG_C])).map((r) => r.action)).toEqual(["grant", "suspend", "reactivate"]);
      // O pedido da fachada é registrado como PEDIDO; a mutação efetiva é auditada pelo motor na mesma transação.
      expect((await q(`SELECT COUNT(*) n FROM audit_logs WHERE adminId = ? AND details LIKE '%module_license_activate%' AND details LIKE '%"phase":"requested"%'`, [users.adminB]))[0].n).toBeGreaterThanOrEqual(2);
    });

    it("início futuro ⇒ 'Agendada' (não libera operação nova); portal lê o motor único e mantém o módulo no ÚLTIMO dia da vigência", async () => {
      const c = await admin("adminB");
      const g = await c.controlCenter.licenses.mutate({ organizationId: ORG_B, code: "processo_licitatorio", action: "grant", validFrom: "2099-01-01", validUntil: "2099-12-31", idempotencyKey: key("sched") });
      expect(g.status).toMatchObject({ state: "scheduled", validFrom: "2099-01-01" });
      const { decideLicensedOperation } = await import("../../domain/licenseResolution");
      expect(decideLicensedOperation(g.status, "module_exclusive_new_operation").allowed).toBe(false);
      const { buildPortal } = await import("../../services/domainNavigationService");
      const today = await buildPortal(ORG_B, new Date().toISOString());
      expect(today.entries.find((e) => e.code === "processo_licitatorio")).toMatchObject({ licensed: true, active: false });
      // 30/06/2099 17h em São Paulo (20h UTC): último dia do término 2099-06-30 do contrato adotado ⇒ ainda visível.
      const lastDay = await buildPortal(ORG_B, "2099-06-30T20:00:00.000Z");
      expect(lastDay.visible.map((e) => e.code)).toEqual(expect.arrayContaining(["contratos", "processo_licitatorio"]));
      const dayAfter = await buildPortal(ORG_B, "2099-07-01T15:00:00.000Z");
      expect(dayAfter.visible.map((e) => e.code)).not.toContain("contratos");
    });

    it("replay CONCORRENTE com a mesma chave e o mesmo pedido ⇒ uma aplicação e os demais 'replayed' (nunca erro)", async () => {
      const c = await admin("adminB");
      const k = key("concurrent-replay");
      const results = await Promise.all(Array.from({ length: 4 }, () =>
        c.controlCenter.licenses.mutate({ organizationId: ORG_B, code: "contratacao_direta", action: "grant", validUntil: "2099-12-31", idempotencyKey: k })));
      expect(results.filter((r) => r.outcome === "applied")).toHaveLength(1);
      expect(results.filter((r) => r.outcome === "replayed")).toHaveLength(3);
      expect((await q(`SELECT COUNT(*) n FROM licensed_module_events WHERE idempotency_key = ?`, [k]))[0].n).toBe(1);
    });
  });

  describe("enforcement comercial governado (somente neste banco descartável)", () => {
    const taskInput = () => ({ title: `Tarefa sintética ${Math.random()}`, type: "geral", priority: "media" as const, assignedTo: users.operator });
    const setMode = (mode?: string, orgs?: string) => {
      if (mode === undefined) delete process.env.MODULE_LICENSE_ENFORCEMENT; else process.env.MODULE_LICENSE_ENFORCEMENT = mode;
      if (orgs === undefined) delete process.env.MODULE_LICENSE_ENFORCEMENT_ORG_IDS; else process.env.MODULE_LICENSE_ENFORCEMENT_ORG_IDS = orgs;
    };

    it("modo padrão (off): módulo não contratado NÃO bloqueia (inativo operacionalmente)", async () => {
      setMode(undefined, undefined);
      const op = await makeCaller(users.operator);
      await expect(op.tasks.create(taskInput())).resolves.toBeTruthy();
    });

    it("observe e órgão fora do escopo: não bloqueiam", async () => {
      setMode("observe", String(ORG_A));
      await expect((await makeCaller(users.operator)).tasks.create(taskInput())).resolves.toBeTruthy();
      setMode("enforce", String(ORG_B));
      await expect((await makeCaller(users.operator)).tasks.create(taskInput())).resolves.toBeTruthy();
    });

    it("enforce no escopo: não contratada / suspensa / expirada ⇒ FORBIDDEN na API direta; ativa e reativada ⇒ permitido; consulta preservada", async () => {
      setMode("enforce", String(ORG_A));
      const op = await makeCaller(users.operator);
      await expect(op.tasks.create(taskInput())).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("não está disponível") });
      const adminCaller = await admin("adminB");
      await adminCaller.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "gestao_departamento", action: "grant", validUntil: "2099-12-31", idempotencyKey: key("enf-grant") });
      await expect(op.tasks.create(taskInput())).resolves.toBeTruthy();
      await adminCaller.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "gestao_departamento", action: "suspend", reason: "suspensão sintética", idempotencyKey: key("enf-susp") });
      await expect(op.tasks.create(taskInput())).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(op.tasks.list({})).resolves.toBeTruthy(); // consulta histórica preservada
      await adminCaller.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "gestao_departamento", action: "reactivate", reason: "reativação sintética", idempotencyKey: key("enf-reac") });
      await expect(op.tasks.create(taskInput())).resolves.toBeTruthy();
      // Expiração simulada (relógio): término no passado.
      await conn.execute(`UPDATE licensed_modules SET expiration_date = '2020-01-31' WHERE current_key = ?`, [`${ORG_A}:gestao_departamento`]);
      await expect(op.tasks.create(taskInput())).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(op.tasks.list({})).resolves.toBeTruthy();
      // RBAC continua independente: viewer recusado por papel mesmo com licença válida.
      await conn.execute(`UPDATE licensed_modules SET expiration_date = '2099-12-31' WHERE current_key = ?`, [`${ORG_A}:gestao_departamento`]);
      await expect((await makeCaller(users.viewer)).tasks.create(taskInput())).rejects.toMatchObject({ code: "FORBIDDEN" });
      setMode(undefined, undefined);
    });

    it("avaliador central: só operação exclusiva nova é restringida; próxima do vencimento permite", async () => {
      const { evaluateModuleLicenseForOperation } = await import("../../services/moduleLicenseEnforcement");
      const cfg = { mode: "enforce" as const, scope: [ORG_A], invalid: false };
      const base = { organizationId: ORG_A, businessDomainCode: "contratacao_direta" as const, config: cfg };
      expect((await evaluateModuleLicenseForOperation({ ...base, operation: "module_exclusive_new_operation" })).enforced).toBe(true);
      for (const op of ["history_read", "history_export", "shared_dependency", "institutional_act", "preparatory", "platform_admin"] as const) {
        expect((await evaluateModuleLicenseForOperation({ ...base, operation: op })).allowed).toBe(true);
      }
      const c = await admin("adminB");
      await c.controlCenter.licenses.mutate({ organizationId: ORG_A, code: "contratacao_direta", action: "grant", validUntil: "2099-01-20", idempotencyKey: key("soon") });
      const soon = await evaluateModuleLicenseForOperation({ ...base, operation: "module_exclusive_new_operation", now: new Date("2099-01-05T12:00:00Z") });
      expect(soon).toMatchObject({ allowed: true, status: { state: "expiring_soon", daysRemaining: 15 } });
      const after = await evaluateModuleLicenseForOperation({ ...base, operation: "module_exclusive_new_operation", now: new Date("2099-01-21T12:00:00Z") });
      expect(after).toMatchObject({ allowed: false, enforced: true, status: { state: "expired" } });
    });
  });

  describe("clientes comerciais", () => {
    let clientId = 0;
    it("converte solicitação em cliente sem redigitação; idempotente; mesmo CNPJ vincula ao cliente existente", async () => {
      const ins = async (cnpj: string, nome: string) => {
        const [r] = await conn.execute<mysql.ResultSetHeader>(
          `INSERT INTO proposal_requests (orgaoNome, orgaoCnpj, orgaoEndereco, orgaoCidade, orgaoEstado, orgaoCep, responsavelNome, responsavelCargo, responsavelEmail, responsavelTelefone, status)
           VALUES (?, ?, 'Rua Sintética, 1', 'Cidade Sintética', 'PR', '00000-000', 'Pessoa Sintética', 'Secretária', ?, '(00) 0000-0000', 'pending')`,
          [nome, cnpj, `a1cc-req-${stamp}@teste.local`],
        );
        proposalIds.push(r.insertId);
        return r.insertId;
      };
      const r1 = await ins("11.222.333/0001-81", `Prefeitura Sintética ${stamp}`);
      const c = await admin("adminB");
      const conv = await c.controlCenter.clients.convertFromRequest({ proposalRequestId: r1 });
      expect(conv.outcome).toBe("created");
      clientId = conv.clientId;
      expect(conv.detail?.client).toMatchObject({ legalName: `Prefeitura Sintética ${stamp}`, cnpj: CNPJ_1, uf: "PR", municipio: "Cidade Sintética", contactName: "Pessoa Sintética", commercialStatus: "prospect" });
      expect((await c.controlCenter.clients.convertFromRequest({ proposalRequestId: r1 })).outcome).toBe("already_linked");
      const r2 = await ins(CNPJ_1, `Prefeitura Sintética (2ª solicitação) ${stamp}`);
      const conv2 = await c.controlCenter.clients.convertFromRequest({ proposalRequestId: r2 });
      expect(conv2).toMatchObject({ outcome: "linked_existing", clientId });
      expect((await q(`SELECT COUNT(*) n FROM commercial_clients WHERE cnpj = ?`, [CNPJ_1]))[0].n).toBe(1);
      expect(conv2.detail?.requests.map((r) => r.id).sort()).toEqual([r1, r2].sort());
    });

    it("criação manual: CNPJ duplicado ⇒ CONFLICT; chave de idempotência repetida ⇒ mesmo cliente", async () => {
      const c = await admin("adminB");
      await expect(c.controlCenter.clients.create({ legalName: "Duplicado Sintético", cnpj: CNPJ_1, idempotencyKey: key("dupc") })).rejects.toMatchObject({ code: "CONFLICT" });
      const k = key("newc");
      const a = await c.controlCenter.clients.create({ legalName: `Câmara Sintética ${stamp}`, cnpj: CNPJ_2, uf: "PR", idempotencyKey: k });
      const b = await c.controlCenter.clients.create({ legalName: `Câmara Sintética ${stamp}`, cnpj: CNPJ_2, uf: "PR", idempotencyKey: k });
      expect(b).toMatchObject({ replayed: true, client: { id: a.client.id } });
      await expect(c.controlCenter.clients.create({ legalName: "CNPJ inválido", cnpj: "11.111.111/1111-11", idempotencyKey: key("badc") })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    it("vínculo com organização: 1:1, conflito explícito, CAS e situação comercial auditada", async () => {
      const c = await admin("adminB");
      const linked = await c.controlCenter.clients.linkOrganization({ id: clientId, organizationId: ORG_A });
      expect(linked?.client).toMatchObject({ organizationId: ORG_A, commercialStatus: "onboarding" });
      const other = await c.controlCenter.clients.create({ legalName: `Outro Cliente Sintético ${stamp}`, idempotencyKey: key("other") });
      await expect(c.controlCenter.clients.linkOrganization({ id: other.client.id, organizationId: ORG_A })).rejects.toMatchObject({ code: "CONFLICT" });
      const v = linked!.client.rowVersion;
      await expect(c.controlCenter.clients.setStatus({ id: clientId, status: "suspended", expectedRowVersion: v })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(c.controlCenter.clients.setStatus({ id: clientId, status: "active", expectedRowVersion: v + 7 })).rejects.toMatchObject({ code: "CONFLICT" });
      const st = await c.controlCenter.clients.setStatus({ id: clientId, status: "suspended", reason: "suspensão comercial sintética", expectedRowVersion: v });
      expect(st?.client.commercialStatus).toBe("suspended");
      // Suspensão comercial do cliente NÃO é bloqueio institucional: a organização segue ativa.
      expect((await q(`SELECT ativo FROM organizations WHERE id = ?`, [ORG_A]))[0].ativo).toBe(1);
      expect((await q(`SELECT COUNT(*) n FROM audit_logs WHERE adminId = ? AND details LIKE '%commercial_client_status_changed%'`, [users.adminB]))[0].n).toBeGreaterThanOrEqual(1);
    });

    it("implantação reutiliza o onboarding existente (organização + convite) e vincula o cliente; repetir é idempotente", async () => {
      const c = await admin("adminB");
      const created = await c.controlCenter.clients.create({ legalName: `Fundo Municipal Sintético ${stamp}`, uf: "PR", municipio: "Cidade Sintética", contactEmail: `a1cc-fundo-${stamp}@teste.local`, idempotencyKey: key("onb") });
      const slug = `a1cc-onb-${stamp}`;
      const res = await c.controlCenter.clients.startOnboarding({ id: created.client.id, slug, firstAdminName: "Pessoa Sintética", firstAdminEmail: `a1cc-fundo-${stamp}@teste.local` });
      createdOrgIds.push(res.organizationId);
      expect(res.state).toBe("created");
      expect(res.detail?.client).toMatchObject({ organizationId: res.organizationId, commercialStatus: "onboarding" });
      expect((await q(`SELECT COUNT(*) n FROM institutional_invitations WHERE organizationId = ? AND role = 'owner'`, [res.organizationId]))[0].n).toBe(1);
      const again = await c.controlCenter.clients.startOnboarding({ id: created.client.id, slug, firstAdminName: "Pessoa Sintética", firstAdminEmail: `a1cc-fundo-${stamp}@teste.local` });
      expect(again.state).toBe("already_linked");
      expect((await q(`SELECT COUNT(*) n FROM organizations WHERE slug = ?`, [slug]))[0].n).toBe(1);
    });

    it("bloqueio institucional de órgão (somente leitura) é ato separado, justificado e auditado", async () => {
      const c = await admin("adminB");
      await expect(c.controlCenter.organizations.setActive({ organizationId: ORG_C, active: false, reason: "x" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await c.controlCenter.organizations.setActive({ organizationId: ORG_C, active: false, reason: "bloqueio de segurança sintético" })).toEqual({ changed: true });
      expect((await q(`SELECT ativo FROM organizations WHERE id = ?`, [ORG_C]))[0].ativo).toBe(0);
      expect(await c.controlCenter.organizations.setActive({ organizationId: ORG_C, active: true, reason: "reativação sintética" })).toEqual({ changed: true });
    });
  });

  describe("bootstrap governado do Owner e modo governado", () => {
    it("bootstrap: e-mail inexistente, conta não-admin e confirmação ausente são recusados; admin válido vira Owner; repetir é idempotente", async () => {
      const { bootstrapPlatformOwner } = await import("../../db/platformAuthority");
      const { main, ConfigError } = await import("../../../scripts/bootstrap-platform-owner");
      await expect(main({ DATABASE_URL: DB, PLATFORM_OWNER_BOOTSTRAP_EMAIL: `a1cc-adminA-${stamp}@teste.local` })).rejects.toBeInstanceOf(ConfigError);
      expect(await bootstrapPlatformOwner({ email: `nao-existe-${stamp}@teste.local`, correlationId: "t" })).toEqual({ kind: "user_not_found" });
      expect(await bootstrapPlatformOwner({ email: `a1cc-owner-${stamp}@teste.local`, correlationId: "t" })).toEqual({ kind: "user_not_admin" });
      // ADMIN-6 — simulação não grava; sem confirmar a quantidade de outros admins afetados, nada é designado.
      const dry = await main({ DATABASE_URL: DB, PLATFORM_OWNER_BOOTSTRAP_DRY_RUN: "yes", PLATFORM_OWNER_BOOTSTRAP_EMAIL: `A1CC-adminA-${stamp}@teste.local` });
      expect(dry).toMatchObject({ kind: "dry_run", userId: users.adminA });
      const affected = (dry as { affected: unknown[] }).affected.length;
      expect(affected).toBeGreaterThan(0);
      await expect(main({ DATABASE_URL: DB, PLATFORM_OWNER_BOOTSTRAP_CONFIRM: "yes", PLATFORM_OWNER_BOOTSTRAP_EMAIL: `A1CC-adminA-${stamp}@teste.local` })).rejects.toBeInstanceOf(ConfigError);
      await expect(main({ DATABASE_URL: DB, PLATFORM_OWNER_BOOTSTRAP_CONFIRM: "yes", PLATFORM_OWNER_BOOTSTRAP_EMAIL: `A1CC-adminA-${stamp}@teste.local`, PLATFORM_OWNER_BOOTSTRAP_ACK_AFFECTED_ADMINS: String(affected + 1) })).rejects.toBeInstanceOf(ConfigError);
      const ok = await main({ DATABASE_URL: DB, PLATFORM_OWNER_BOOTSTRAP_CONFIRM: "yes", PLATFORM_OWNER_BOOTSTRAP_EMAIL: `A1CC-adminA-${stamp}@teste.local`, PLATFORM_OWNER_BOOTSTRAP_ACK_AFFECTED_ADMINS: String(affected), PLATFORM_OWNER_BOOTSTRAP_OPERATOR: "teste sintético" });
      expect(ok).toMatchObject({ kind: "ok", userId: users.adminA });
      expect(await bootstrapPlatformOwner({ email: `a1cc-adminA-${stamp}@teste.local`, correlationId: "t" })).toEqual({ kind: "already_owner", userId: users.adminA });
      expect(await bootstrapPlatformOwner({ email: `a1cc-adminB-${stamp}@teste.local`, correlationId: "t" })).toEqual({ kind: "owner_already_designated" });
      expect((await q(`SELECT COUNT(*) n FROM audit_logs WHERE adminId = ? AND details LIKE '%platform_owner_bootstrap%'`, [users.adminA]))[0].n).toBe(1);
    });

    it("modo governado: admin sem capacidade perde o acesso comercial (inclusive rotas legadas); concessão e revogação valem na requisição seguinte", async () => {
      const b = await admin("adminB");
      expect((await b.controlCenter.me()).authority).toMatchObject({ mode: "governed", isOwner: false, capabilities: [] });
      await expect(b.controlCenter.clients.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.commercial.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.controlCenter.licenses.mutate({ organizationId: ORG_C, code: "contratos", action: "grant", idempotencyKey: key("gov") })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect((await makeCaller(users.adminB, "admin", { "x-organization-id": String(ORG_C) })).moduleLicensing.activateModule({ code: "contratos" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      const a = await admin("adminA");
      expect((await a.controlCenter.me()).authority).toMatchObject({ mode: "governed", isOwner: true });
      expect(await a.controlCenter.staff.grant({ userId: users.adminB, capability: "commercial.manage", reason: "delegação sintética" })).toEqual({ success: true, changed: true });
      expect(await a.controlCenter.staff.grant({ userId: users.adminB, capability: "commercial.manage" })).toEqual({ success: true, changed: false });
      await expect(b.controlCenter.clients.list()).resolves.toBeTruthy();
      await expect(b.controlCenter.licenses.organizations()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(a.controlCenter.staff.grant({ userId: users.owner, capability: "commercial.manage" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(await a.controlCenter.staff.revoke({ userId: users.adminB, capability: "commercial.manage" })).toEqual({ success: true, changed: true });
      await expect(b.controlCenter.clients.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
      // Não-Owner não gerencia equipe no modo governado.
      await expect(b.admin.demoteFromAdmin({ userId: users.adminC })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.controlCenter.staff.grant({ userId: users.adminB, capability: "finance.manage" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("concorrência: concessões simultâneas da mesma capacidade ⇒ uma única concessão vigente", async () => {
      const a = await admin("adminA");
      const res = await Promise.allSettled(Array.from({ length: 5 }, () => a.controlCenter.staff.grant({ userId: users.adminC, capability: "finance.manage" })));
      expect(res.every((r) => r.status === "fulfilled")).toBe(true);
      expect((await q(`SELECT COUNT(*) n FROM platform_capability_grants WHERE user_id = ? AND capability = 'finance.manage' AND active_key IS NOT NULL`, [users.adminC]))[0].n).toBe(1);
    });

    it("auditoria indisponível ⇒ concessão não ocorre (fail-closed)", async () => {
      const a = await admin("adminA", AUDIT_BREAKING_IP);
      await expect(a.controlCenter.staff.grant({ userId: users.adminC, capability: "licensing.manage" })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
      expect((await q(`SELECT COUNT(*) n FROM platform_capability_grants WHERE user_id = ? AND capability = 'licensing.manage'`, [users.adminC]))[0].n).toBe(0);
    });

    it("modo governado: acesso técnico a órgão exige tenant.support; criar órgão exige commercial.manage; lista de usuários e auditoria só para o Owner", async () => {
      const b = await makeCaller(users.adminB, "admin", { "x-organization-id": String(ORG_A) });
      await expect(b.tasks.list({})).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("tenant.support") });
      const a = await makeCaller(users.adminA, "admin", { "x-organization-id": String(ORG_A) });
      await expect(a.tasks.list({})).resolves.toBeTruthy();
      expect(await a.controlCenter.staff.grant({ userId: users.adminB, capability: "tenant.support", reason: "suporte sintético" })).toEqual({ success: true, changed: true });
      await expect(b.tasks.list({})).resolves.toBeTruthy();
      expect((await q(`SELECT COUNT(*) n FROM audit_logs WHERE adminId = ? AND details LIKE '%platform_admin_tenant_access%' AND details LIKE '%"authorityMode":"governed"%'`, [users.adminB]))[0].n).toBeGreaterThanOrEqual(1);
      expect(await a.controlCenter.staff.revoke({ userId: users.adminB, capability: "tenant.support" })).toEqual({ success: true, changed: true });
      await expect(b.tasks.list({})).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.organizations.adminCreate({ nome: "Órgão Sintético Proibido", slug: `a1cc-forbid-${stamp}` })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect((await q(`SELECT COUNT(*) n FROM organizations WHERE slug = ?`, [`a1cc-forbid-${stamp}`]))[0].n).toBe(0);
      await expect(b.admin.listUsers()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.admin.getAuditLogs({ limit: 5 })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(a.admin.listUsers()).resolves.toBeTruthy();
    });

    it("rebaixar encerra as concessões vigentes (auditado); re-promover NÃO reativa capacidades", async () => {
      const a = await admin("adminA");
      expect(await a.controlCenter.staff.grant({ userId: users.adminC, capability: "commercial.manage" })).toEqual({ success: true, changed: true });
      expect((await q(`SELECT COUNT(*) n FROM platform_capability_grants WHERE user_id = ? AND active_key IS NOT NULL`, [users.adminC]))[0].n).toBe(2);
      expect(await a.admin.demoteFromAdmin({ userId: users.adminC })).toMatchObject({ success: true, changed: true });
      expect((await q(`SELECT COUNT(*) n FROM platform_capability_grants WHERE user_id = ? AND active_key IS NOT NULL`, [users.adminC]))[0].n).toBe(0);
      const [audit] = await q(`SELECT details FROM audit_logs WHERE adminId = ? AND targetUserId = ? AND details LIKE '%platform_admin_demoted%' ORDER BY id DESC LIMIT 1`, [users.adminA, users.adminC]);
      expect(JSON.parse(String(audit.details)).revokedCapabilities.sort()).toEqual(["commercial.manage", "finance.manage"]);
      expect(await a.admin.promoteToAdmin({ userId: users.adminC })).toMatchObject({ success: true, changed: true });
      expect((await (await admin("adminC")).controlCenter.me()).authority).toMatchObject({ mode: "governed", isOwner: false, capabilities: [] });
    });

    it("último Owner protegido: sem autorrevogação, sem revogação nem rebaixamento do último Owner; com dois Owners, a troca é possível", async () => {
      const a = await admin("adminA");
      await expect(a.controlCenter.staff.revoke({ userId: users.adminA, capability: "platform.owner" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(a.admin.demoteFromAdmin({ userId: users.adminA })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("último Owner") });
      expect(await a.controlCenter.staff.grant({ userId: users.adminB, capability: "platform.owner" })).toEqual({ success: true, changed: true });
      const b = await admin("adminB");
      expect(await b.controlCenter.staff.revoke({ userId: users.adminA, capability: "platform.owner" })).toEqual({ success: true, changed: true });
      await expect(b.controlCenter.staff.revoke({ userId: users.adminB, capability: "platform.owner" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(b.admin.demoteFromAdmin({ userId: users.adminB })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect((await q(`SELECT COUNT(*) n FROM platform_capability_grants WHERE capability = 'platform.owner' AND active_key IS NULL AND user_id = ?`, [users.adminA]))[0].n).toBe(1);
      const hist = await b.controlCenter.staff.history({ limit: 50 });
      expect(hist.some((h) => h.userId === users.adminA && h.revokedAt !== null)).toBe(true);
    });
  });
});
