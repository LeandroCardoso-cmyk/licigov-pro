/**
 * ADMIN-0.1 — hotfix seletivo de segurança e integridade — smoke contra MySQL REAL (DESCARTÁVEL). Só roda com DATABASE_URL.
 *
 * Dados 100% sintéticos (organizações 997101/997102, usuários `a01h-*@teste.local`). Para provar a regra do
 * "último administrador", os administradores de plataforma PRÉ-EXISTENTES no banco descartável são rebaixados
 * temporariamente e RESTAURADOS no afterAll. Nunca apontar para banco real.
 *
 * Frente A (SEC-04/LR-04) — licenciamento só por administrador de plataforma com tenant explícito; membros do órgão
 *   (viewer/operator/manager/admin/owner) recusados sem escrita; auditoria persistida e fail-closed; DATETIME válido
 *   em modo estrito; reativação na mesma linha.
 * Frente B (LR-03/LR-07) — activateSubscription e checkout individual recusados sem escrita.
 * Frente C — empenho: R$ 1.500,50 → 150050 centavos; observações preservadas; auditoria na mesma transação;
 *   recusas sem escrita; registros históricos intocados.
 * Frente D — último administrador, autorrebaixamento, concorrência entre dois rebaixamentos, auditoria fail-closed.
 *
 * Rodar ISOLADO (como no CI: `pnpm exec vitest run <este arquivo>`) ou com `--no-file-parallelism`: o arquivo altera
 * temporariamente o conjunto de administradores do banco descartável e não deve rodar em paralelo com outros smokes.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";

const DB = process.env.DATABASE_URL;
const ORG_A = 997101;
const ORG_B = 997102;
const CODE = "gestao_departamento";
/** IP com mais de 45 caracteres: `audit_logs.ipAddress` é VARCHAR(45) — em modo estrito o INSERT da auditoria FALHA. */
const AUDIT_BREAKING_IP = "x".repeat(60);

describe.skipIf(!DB)("ADMIN-0.1 — hotfix seletivo (MySQL real)", { timeout: 60000 }, () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const users: Record<string, number> = {};
  let preexistingAdmins: number[] = [];
  let planSlug: string;

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    const [mode] = await conn.query<mysql.RowDataPacket[]>("SELECT @@GLOBAL.sql_mode AS m");
    // O cenário de falha da auditoria depende do modo estrito (padrão do MySQL 8 e do CI).
    expect(String(mode[0].m)).toMatch(/STRICT_TRANS_TABLES|STRICT_ALL_TABLES/);

    const [admins] = await conn.query<mysql.RowDataPacket[]>("SELECT id FROM users WHERE role = 'admin'");
    preexistingAdmins = admins.map((r) => Number(r.id));
    if (preexistingAdmins.length) {
      await conn.query(`UPDATE users SET role = 'user' WHERE id IN (${preexistingAdmins.map(() => "?").join(",")})`, preexistingAdmins);
    }

    planSlug = `a01h-plan-${stamp}`;
    await conn.execute(`INSERT INTO subscription_plans (name, slug, price) VALUES (?, ?, 1000)`, [`Plano sintético ${stamp}`, planSlug]);
    for (const [id, tag] of [[ORG_A, "a"], [ORG_B, "b"]] as const) {
      await conn.execute(`INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1)`, [id, `Org SINTÉTICA ADMIN-0.1 ${tag} ${stamp}`, `a01h-${tag}-${stamp}`]);
    }
    const insertUser = async (tag: string, role: "user" | "admin" = "user") => {
      const [r] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, ?)`,
        [`a01h-${tag}-${stamp}`, `Sintético ${tag}`, `a01h-${tag}-${stamp}@teste.local`, role],
      );
      users[tag] = r.insertId;
    };
    for (const role of ["viewer", "operator", "manager", "admin", "owner"]) {
      await insertUser(role);
      await conn.execute(`INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)`, [ORG_A, users[role], role]);
    }
    await insertUser("nomember");
    await insertUser("ownerB");
    await conn.execute(`INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'owner', 1)`, [ORG_B, users.ownerB]);
    await insertUser("platform", "admin");
  });

  afterAll(async () => {
    if (!conn) return;
    const del = async (q: string, p: unknown[]) => { await conn.execute(q, p).catch(() => {}); };
    const ids = Object.values(users);
    await del(`DELETE FROM licensed_modules WHERE organization_id IN (?, ?)`, [ORG_A, ORG_B]);
    await del(`DELETE FROM proposal_requests WHERE planSlug = ?`, [planSlug]);
    await del(`DELETE FROM subscriptions WHERE planId IN (SELECT id FROM subscription_plans WHERE slug = ?)`, [planSlug]);
    await del(`DELETE FROM subscription_plans WHERE slug = ?`, [planSlug]);
    if (ids.length) await del(`DELETE FROM audit_logs WHERE adminId IN (${ids.map(() => "?").join(",")})`, ids);
    await del(`DELETE FROM organization_members WHERE organizationId IN (?, ?)`, [ORG_A, ORG_B]);
    if (ids.length) await del(`DELETE FROM users WHERE id IN (${ids.map(() => "?").join(",")})`, ids);
    await del(`DELETE FROM organizations WHERE id IN (?, ?)`, [ORG_A, ORG_B]);
    if (preexistingAdmins.length) {
      await conn.query(`UPDATE users SET role = 'admin' WHERE id IN (${preexistingAdmins.map(() => "?").join(",")})`, preexistingAdmins);
    }
    await conn.end();
  });

  async function makeCaller(userId: number, role: "user" | "admin" = "user", headers: Record<string, string> = {}, ip = "127.0.0.1") {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role, name: `Sintético ${userId}`, email: `u${userId}@teste.local` },
      req: { headers, ip },
      res: {},
      correlationId: `test-a01h-${userId}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  const one = async <T extends mysql.RowDataPacket>(q: string, p: unknown[] = []) => {
    const [rows] = await conn.execute<T[]>(q, p);
    return rows;
  };
  const licenseRows = async (org: number) => one(`SELECT id, plan, active FROM licensed_modules WHERE organization_id = ?`, [org]);
  const auditCount = async (adminId: number, like = "%") =>
    Number((await one(`SELECT COUNT(*) AS n FROM audit_logs WHERE adminId = ? AND details LIKE ?`, [adminId, like]))[0].n);
  const adminCount = async () => Number((await one(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin'`))[0].n);

  // ───────────────────────── Frente A ─────────────────────────
  describe("Frente A — licenciamento de módulos", () => {
    it.each(["viewer", "operator", "manager", "admin", "owner"])("membro '%s' do órgão NÃO ativa nem desativa licença (FORBIDDEN, sem escrita)", async (role) => {
      const caller = await makeCaller(users[role]);
      await expect(caller.moduleLicensing.activateModule({ code: CODE, plan: "enterprise", expirationDate: "2099-12-31" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller.moduleLicensing.deactivateModule({ code: CODE })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await licenseRows(ORG_A)).toHaveLength(0);
    });

    it("usuário sem membership → FORBIDDEN; owner do órgão A pedindo o órgão B por header → recusado e B intocado", async () => {
      await expect((await makeCaller(users.nomember)).moduleLicensing.activateModule({ code: CODE })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect((await makeCaller(users.owner, "user", { "x-organization-id": String(ORG_B) })).moduleLicensing.activateModule({ code: CODE })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await licenseRows(ORG_B)).toHaveLength(0);
    });

    it("admin de plataforma sem tenant explícito → BAD_REQUEST (sem default silencioso)", async () => {
      await expect((await makeCaller(users.platform, "admin")).moduleLicensing.activateModule({ code: CODE })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    it("auditoria DA MUTAÇÃO indisponível ⇒ licença NÃO é concedida (fail-closed)", async () => {
      // A auditoria de ACESSO do resolveTenant grava normalmente (IP válido); a auditoria da MUTAÇÃO (`audit_logs.details`,
      // TEXT ≤ 65.535 bytes) falha em modo estrito por excesso de tamanho → a mutação não pode ocorrer.
      const caller = await makeCaller(users.platform, "admin", { "x-organization-id": String(ORG_A) });
      const hugeFeatures = Array.from({ length: 800 }, (_, i) => `feature-${i}-${"x".repeat(80)}`);
      await expect(caller.moduleLicensing.activateModule({ code: CODE, plan: "basic", licensedFeatures: hugeFeatures }))
        .rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: expect.stringContaining("fail-closed") });
      expect(await licenseRows(ORG_A)).toHaveLength(0);
    });

    it("admin de plataforma com tenant explícito: ativa só o órgão alvo (DATETIME válido em modo estrito), audita, e membro não desfaz", async () => {
      const caller = await makeCaller(users.platform, "admin", { "x-organization-id": String(ORG_A) });
      const before = await auditCount(users.platform, "%module_license_activate%");
      const res = await caller.moduleLicensing.activateModule({ code: CODE, plan: "basic" });
      expect(res.module.organizationId).toBe(ORG_A);
      expect(await licenseRows(ORG_A)).toHaveLength(1);
      expect(await licenseRows(ORG_B)).toHaveLength(0);
      expect(await auditCount(users.platform, "%module_license_activate%")).toBe(before + 1);

      // viewer não consegue desativar a licença concedida pela plataforma
      await expect((await makeCaller(users.viewer)).moduleLicensing.deactivateModule({ code: CODE })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(Number((await licenseRows(ORG_A))[0].active)).toBe(1);
      const v = await (await makeCaller(users.viewer)).moduleLicensing.validateLicense({ code: CODE });
      expect(v.active).toBe(true);

      // desativação e reativação pela plataforma: mesma linha
      await caller.moduleLicensing.deactivateModule({ code: CODE });
      expect(Number((await licenseRows(ORG_A))[0].active)).toBe(0);
      const again = await caller.moduleLicensing.activateModule({ code: CODE, plan: "professional" });
      expect(again.module.id).toBe(res.module.id);
      expect(await licenseRows(ORG_A)).toHaveLength(1);
    });

    it("validade inválida/passada é recusada na entrada", async () => {
      const caller = await makeCaller(users.platform, "admin", { "x-organization-id": String(ORG_A) });
      await expect(caller.moduleLicensing.activateModule({ code: CODE, expirationDate: "2027-02-30" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(caller.moduleLicensing.activateModule({ code: CODE, expirationDate: "2001-01-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });
  });

  // ───────────────────────── Frente B ─────────────────────────
  async function insertProposal(overrides: Record<string, unknown> = {}): Promise<number> {
    const row = {
      orgaoNome: "Órgão Sintético ADMIN-0.1", orgaoCnpj: "11222333000181", orgaoEndereco: "Rua Teste, 1", orgaoCidade: "Cidade Teste",
      orgaoEstado: "SP", orgaoCep: "01310100", responsavelNome: "Responsável Sintético", responsavelEmail: `a01h-resp-${stamp}@teste.local`,
      responsavelTelefone: "11999998888", planSlug, planName: "Plano sintético", planPrice: 1000, status: "pending", ...overrides,
    };
    const cols = Object.keys(row);
    const [r] = await conn.execute<mysql.ResultSetHeader>(
      `INSERT INTO proposal_requests (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`, Object.values(row) as never[],
    );
    return r.insertId;
  }

  describe("Frente B — superfícies legadas desativadas", () => {
    it("activateSubscription (inclusive por admin, inclusive com userId) recusa sem criar assinatura nem mudar a proposta", async () => {
      const id = await insertProposal({ status: "empenho_received", numeroEmpenho: "2026NE000001", valorEmpenho: 150050 });
      const admin = await makeCaller(users.platform, "admin");
      await expect(admin.commercial.activateSubscription({ proposalId: id, userId: users.viewer })).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("LEGACY_ENDPOINT_DISABLED") });
      await expect(admin.commercial.activateSubscription({ proposalId: id, userId: id } as never)).rejects.toMatchObject({ code: "FORBIDDEN" });
      const subs = await one(`SELECT COUNT(*) AS n FROM subscriptions s JOIN subscription_plans p ON p.id = s.planId WHERE p.slug = ?`, [planSlug]);
      expect(Number(subs[0].n)).toBe(0);
      const [p] = await one(`SELECT status FROM proposal_requests WHERE id = ?`, [id]);
      expect(p.status).toBe("empenho_received");
    });

    it("checkout individual (Stripe) recusa antes de qualquer efeito", async () => {
      await expect((await makeCaller(users.viewer)).billing.createCheckoutSession({ planSlug, successUrl: "https://x.local/ok", cancelUrl: "https://x.local/no" }))
        .rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("LEGACY_ENDPOINT_DISABLED") });
    });
  });

  // ───────────────────────── Frente C ─────────────────────────
  describe("Frente C — empenho em centavos, auditado", () => {
    it("R$ 1.500,50 é persistido como 150050 centavos; observações do solicitante preservadas e as do empenho acrescentadas; auditoria", async () => {
      const id = await insertProposal({ observacoes: "Texto original do solicitante" });
      const admin = await makeCaller(users.platform, "admin");
      const before = await auditCount(users.platform, "%commercial_empenho_registered%");
      const res = await admin.commercial.registerEmpenho({
        proposalId: id, numeroEmpenho: "2026NE000123", dataEmpenho: new Date("2026-12-01T00:00:00Z"),
        valorEmpenhoReais: "1.500,50", observacoes: "Empenho global — exercício 2026",
      });
      expect(res.valorEmpenhoCents).toBe(150050);
      const [p] = await one(`SELECT valorEmpenho, observacoes, status, numeroEmpenho FROM proposal_requests WHERE id = ?`, [id]);
      expect(Number(p.valorEmpenho)).toBe(150050);
      expect(p.status).toBe("empenho_received");
      expect(p.observacoes).toContain("Texto original do solicitante");
      expect(p.observacoes).toContain("[Empenho 2026NE000123 — 2026-12-01] Empenho global — exercício 2026");
      expect(await auditCount(users.platform, "%commercial_empenho_registered%")).toBe(before + 1);
      const [log] = await one(`SELECT details FROM audit_logs WHERE adminId = ? AND details LIKE ? ORDER BY id DESC LIMIT 1`, [users.platform, `%"proposalId":${id}%`]);
      expect(JSON.parse(log.details)).toMatchObject({ valorEmpenhoCents: 150050, numeroEmpenho: "2026NE000123", observacoesAppended: true });
    });

    it("forma do <input type=number> ('1500.50') também resulta em 150050", async () => {
      const id = await insertProposal();
      await (await makeCaller(users.platform, "admin")).commercial.registerEmpenho({ proposalId: id, numeroEmpenho: "2026NE000124", dataEmpenho: new Date("2026-12-02T00:00:00Z"), valorEmpenhoReais: "1500.50" });
      const [p] = await one(`SELECT valorEmpenho, observacoes FROM proposal_requests WHERE id = ?`, [id]);
      expect(Number(p.valorEmpenho)).toBe(150050);
      expect(p.observacoes).toBeNull();
    });

    it.each(["0", "0,00", "-1500,50", "1500.505", "abc", "21474836,48", ""])("valor %j é recusado (BAD_REQUEST) sem nenhuma escrita", async (valor) => {
      const id = await insertProposal();
      await expect((await makeCaller(users.platform, "admin")).commercial.registerEmpenho({ proposalId: id, numeroEmpenho: "2026NE000125", dataEmpenho: new Date(), valorEmpenhoReais: valor }))
        .rejects.toMatchObject({ code: "BAD_REQUEST" });
      const [p] = await one(`SELECT valorEmpenho, status, numeroEmpenho FROM proposal_requests WHERE id = ?`, [id]);
      expect(p).toMatchObject({ valorEmpenho: null, status: "pending", numeroEmpenho: null });
    });

    it("data fora da faixa da coluna TIMESTAMP é recusada (BAD_REQUEST) sem escrita", async () => {
      const id = await insertProposal();
      await expect((await makeCaller(users.platform, "admin")).commercial.registerEmpenho({ proposalId: id, numeroEmpenho: "X", dataEmpenho: new Date("1960-01-01T00:00:00Z"), valorEmpenhoReais: "10" }))
        .rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect((await one(`SELECT valorEmpenho FROM proposal_requests WHERE id = ?`, [id]))[0].valorEmpenho).toBeNull();
    });

    it("contrato estrito: o campo numérico antigo `valorEmpenho` (reais) é recusado", async () => {
      const id = await insertProposal();
      await expect((await makeCaller(users.platform, "admin")).commercial.registerEmpenho({ proposalId: id, numeroEmpenho: "X", dataEmpenho: new Date(), valorEmpenho: 1500.5 } as never))
        .rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect((await one(`SELECT valorEmpenho FROM proposal_requests WHERE id = ?`, [id]))[0].valorEmpenho).toBeNull();
    });

    it("não-admin → FORBIDDEN; proposta inexistente → NOT_FOUND; concluída/cancelada → BAD_REQUEST sem escrita", async () => {
      const id = await insertProposal();
      await expect((await makeCaller(users.owner)).commercial.registerEmpenho({ proposalId: id, numeroEmpenho: "X", dataEmpenho: new Date(), valorEmpenhoReais: "10" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      const admin = await makeCaller(users.platform, "admin");
      await expect(admin.commercial.registerEmpenho({ proposalId: 2_000_000_000, numeroEmpenho: "X", dataEmpenho: new Date(), valorEmpenhoReais: "10" })).rejects.toMatchObject({ code: "NOT_FOUND" });
      for (const status of ["cancelled", "activated"]) {
        const closed = await insertProposal({ status });
        await expect(admin.commercial.registerEmpenho({ proposalId: closed, numeroEmpenho: "X", dataEmpenho: new Date(), valorEmpenhoReais: "10" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        expect((await one(`SELECT status, valorEmpenho FROM proposal_requests WHERE id = ?`, [closed]))[0]).toMatchObject({ status, valorEmpenho: null });
      }
    });

    it("auditoria indisponível ⇒ empenho NÃO é gravado (rollback)", async () => {
      const id = await insertProposal();
      const admin = await makeCaller(users.platform, "admin", {}, AUDIT_BREAKING_IP);
      await expect(admin.commercial.registerEmpenho({ proposalId: id, numeroEmpenho: "2026NE000126", dataEmpenho: new Date(), valorEmpenhoReais: "10,00" })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
      expect((await one(`SELECT valorEmpenho, status, numeroEmpenho FROM proposal_requests WHERE id = ?`, [id]))[0]).toMatchObject({ valorEmpenho: null, status: "pending", numeroEmpenho: null });
    });

    it("compatibilidade histórica: registro legado (1501) não é reinterpretado; correção explícita audita o valor anterior como estava", async () => {
      const legacy = await insertProposal({ status: "empenho_received", numeroEmpenho: "2025NE000999", valorEmpenho: 1501, dataEmpenho: "2025-03-10 00:00:00" });
      const untouched = await insertProposal({ status: "empenho_received", numeroEmpenho: "2025NE000998", valorEmpenho: 1501 });
      // operações de leitura não alteram nada
      await (await makeCaller(users.platform, "admin")).commercial.list();
      expect(Number((await one(`SELECT valorEmpenho FROM proposal_requests WHERE id = ?`, [untouched]))[0].valorEmpenho)).toBe(1501);
      // correção humana explícita
      await (await makeCaller(users.platform, "admin")).commercial.registerEmpenho({ proposalId: legacy, numeroEmpenho: "2025NE000999", dataEmpenho: new Date("2025-03-10T00:00:00Z"), valorEmpenhoReais: "1.500,50" });
      expect(Number((await one(`SELECT valorEmpenho FROM proposal_requests WHERE id = ?`, [legacy]))[0].valorEmpenho)).toBe(150050);
      const [log] = await one(`SELECT details FROM audit_logs WHERE adminId = ? AND details LIKE ? ORDER BY id DESC LIMIT 1`, [users.platform, `%"proposalId":${legacy}%`]);
      expect(JSON.parse(log.details)).toMatchObject({ event: "commercial_empenho_corrected", previous: { valorEmpenho: 1501, numeroEmpenho: "2025NE000999" } });
      expect(Number((await one(`SELECT valorEmpenho FROM proposal_requests WHERE id = ?`, [untouched]))[0].valorEmpenho)).toBe(1501);
    });
  });

  // ───────────────────────── Frente D ─────────────────────────
  describe("Frente D — administrador de plataforma", () => {
    it("o ÚNICO administrador não rebaixa a si mesmo (plataforma nunca fica sem admin)", async () => {
      expect(await adminCount()).toBe(1);
      await expect((await makeCaller(users.platform, "admin")).admin.demoteFromAdmin({ userId: users.platform })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(await adminCount()).toBe(1);
    });

    it("não-admin não promove (nem a si mesmo)", async () => {
      await expect((await makeCaller(users.owner)).admin.promoteToAdmin({ userId: users.owner })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await adminCount()).toBe(1);
    });

    it("auditoria indisponível ⇒ promoção NÃO acontece (rollback)", async () => {
      await expect((await makeCaller(users.platform, "admin", {}, AUDIT_BREAKING_IP)).admin.promoteToAdmin({ userId: users.manager })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
      expect((await one(`SELECT role FROM users WHERE id = ?`, [users.manager]))[0].role).toBe("user");
    });

    it("promoção auditada; com 2 admins, autorrebaixamento é permitido e auditado; o restante vira último e é protegido", async () => {
      const admin = await makeCaller(users.platform, "admin");
      await admin.admin.promoteToAdmin({ userId: users.operator });
      expect(await adminCount()).toBe(2);
      expect(await auditCount(users.platform, "%platform_admin_promoted%")).toBeGreaterThanOrEqual(1);
      await (await makeCaller(users.operator, "admin")).admin.demoteFromAdmin({ userId: users.operator });
      expect(await adminCount()).toBe(1);
      expect(await auditCount(users.operator, "%platform_admin_demoted%")).toBe(1);
      await expect(admin.admin.demoteFromAdmin({ userId: users.platform })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    });

    it("concorrência: dois admins rebaixam um ao outro AO MESMO TEMPO → exatamente um vence; resta 1 admin", async () => {
      await (await makeCaller(users.platform, "admin")).admin.promoteToAdmin({ userId: users.operator });
      expect(await adminCount()).toBe(2);
      const results = await Promise.allSettled([
        (await makeCaller(users.platform, "admin")).admin.demoteFromAdmin({ userId: users.operator }),
        (await makeCaller(users.operator, "admin")).admin.demoteFromAdmin({ userId: users.platform }),
      ]);
      const ok = results.filter((r) => r.status === "fulfilled");
      const refused = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
      expect(ok).toHaveLength(1);
      expect(refused).toHaveLength(1);
      // o perdedor é recusado: ou já não é admin (o vencedor o rebaixou → FORBIDDEN), ou o alvo virou o último (PRECONDITION_FAILED)
      expect(["FORBIDDEN", "PRECONDITION_FAILED"]).toContain((refused[0].reason as { code?: string }).code);
      expect(await adminCount()).toBe(1);
      // restaura o estado: garante que `platform` é o admin restante para os demais cenários
      const [remaining] = await one(`SELECT id FROM users WHERE role = 'admin'`);
      if (Number(remaining.id) !== users.platform) {
        await (await makeCaller(Number(remaining.id), "admin")).admin.promoteToAdmin({ userId: users.platform });
        await (await makeCaller(users.platform, "admin")).admin.demoteFromAdmin({ userId: Number(remaining.id) });
      }
      expect(await adminCount()).toBe(1);
    });

    it("serialização determinística: rebaixamento espera o lock e relê a contagem confirmada (sem 'ambos passam')", async () => {
      await (await makeCaller(users.platform, "admin")).admin.promoteToAdmin({ userId: users.operator });
      expect(await adminCount()).toBe(2);
      const other = await mysql.createConnection(DB!);
      try {
        await other.beginTransaction();
        // transação concorrente trava as contas admin (mesmo lock da operação) e rebaixa `platform`
        await other.query(`SELECT id FROM users WHERE role = 'admin' ORDER BY id FOR UPDATE`);
        const pending = (await makeCaller(users.operator, "admin")).admin.demoteFromAdmin({ userId: users.operator });
        await new Promise((r) => setTimeout(r, 300)); // a chamada fica bloqueada no lock
        await other.query(`UPDATE users SET role = 'user' WHERE id = ?`, [users.platform]);
        await other.commit();
        // ao obter o lock, relê: `operator` virou o ÚLTIMO admin → autorrebaixamento recusado
        await expect(pending).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      } finally {
        await other.end();
      }
      expect(await adminCount()).toBe(1);
      expect((await one(`SELECT role FROM users WHERE id = ?`, [users.operator]))[0].role).toBe("admin");
      // restaura: `platform` volta a ser o único admin
      await (await makeCaller(users.operator, "admin")).admin.promoteToAdmin({ userId: users.platform });
      await (await makeCaller(users.platform, "admin")).admin.demoteFromAdmin({ userId: users.operator });
      expect(await adminCount()).toBe(1);
      expect((await one(`SELECT role FROM users WHERE id = ?`, [users.platform]))[0].role).toBe("admin");
    });
  });
});
