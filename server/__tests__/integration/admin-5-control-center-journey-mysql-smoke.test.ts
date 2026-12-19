/**
 * ADMIN-5 — JORNADA INTEGRADA do LiciGov Control Center (ADMIN-1 → ADMIN-4) contra MySQL REAL (DESCARTÁVEL), num único
 * cenário encadeado — não validações fragmentadas: do primeiro contato com o cliente ao painel do Owner, com segregação de
 * funções entre a equipe da plataforma. Só roda com DATABASE_URL. Dados 100% sintéticos e identificados (usuários
 * `a5j-*@teste.local`, órgão SINTÉTICO 997501, cliente "Cliente SINTÉTICO ADMIN-5"). Storage simulado em memória; e-mail só
 * pelo provider FAKE. A organização 1 (dados reais) nunca é tocada — o teste PROVA isso comparando o retrato dela antes e
 * depois. Os admins de plataforma pré-existentes do banco descartável são rebaixados e restaurados no afterAll.
 *
 * Esta evidência é PROGRAMÁTICA (`LOCAL_PASS`/CI) e não substitui a homologação humana em staging
 * (docs/audits/CONTROL_CENTER_HUMAN_HOMOLOGATION_SCRIPT.md), que permanece NOT_VERIFIED até uma pessoa executá-la.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string) => ({ key, url: `https://bucket.example/${key}` }),
  storageSignedUrl: async (key: string, ttl = 3600) => ({ key, url: `https://signed.example/${key}?X-Amz-Expires=${ttl}` }),
  storageObjectStatus: async () => "exists",
}));

const DB = process.env.DATABASE_URL;
const PASSWORD = "Senha-Sintetica-A5-2026!";
const ORG = 997501;
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n% contrato sintetico ADMIN-5\n"), Buffer.alloc(256, 0x20)]);
const NO_W = { issReais: "", irrfReais: "", inssReais: "", csrfReais: "", otherWithholdingReais: "" };
type Tag = "owner" | "commercial" | "finance" | "tenant";

describe.skipIf(!DB)("ADMIN-5 — jornada integrada do Control Center (MySQL real, descartável)", { timeout: 240000 }, () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const users = {} as Record<Tag, { id: number; openId: string; email: string; role: "user" | "admin" }>;
  let preexistingAdmins: number[] = [];
  let clientId = 0;
  let org1Before = "";

  const org1Snapshot = async () => JSON.stringify(await Promise.all([
    q("SELECT * FROM organizations WHERE id = 1"),
    q("SELECT * FROM licensed_modules WHERE organization_id = 1 ORDER BY id"),
    q("SELECT * FROM licensed_module_events WHERE organization_id = 1 ORDER BY id"),
    q("SELECT * FROM commercial_clients WHERE organization_id = 1 ORDER BY id"),
    q("SELECT * FROM organization_members WHERE organizationId = 1 ORDER BY id"),
  ]));

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    const [mode] = await conn.query<mysql.RowDataPacket[]>("SELECT @@GLOBAL.sql_mode AS m");
    expect(String(mode[0].m)).toMatch(/STRICT_TRANS_TABLES|STRICT_ALL_TABLES/);
    delete process.env.PLATFORM_ADMIN_MFA_REQUIRED;
    delete process.env.CONTROL_CENTER_ALERT_EMAILS_ENABLED;
    expect(await q("SELECT id FROM organizations WHERE id = ?", [ORG])).toHaveLength(0); // id sintético livre
    org1Before = await org1Snapshot();
    const [admins] = await conn.query<mysql.RowDataPacket[]>("SELECT id FROM users WHERE role = 'admin'");
    preexistingAdmins = admins.map((r) => Number(r.id));
    if (preexistingAdmins.length) {
      await conn.query(`UPDATE users SET role = 'user' WHERE id IN (${preexistingAdmins.map(() => "?").join(",")})`, preexistingAdmins);
    }
    const [grants] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM platform_capability_grants WHERE active_key IS NOT NULL");
    expect(Number(grants[0].n)).toBe(0); // banco descartável começa em modo de transição
    await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1)", [ORG, `Órgão SINTÉTICO ADMIN-5 ${stamp}`, `a5j-${stamp}`]);
    // ADMIN-6 — senha sintética: atos de segurança (cadastro de MFA, autorização) exigem reautenticação recente.
    const { hashPassword } = await import("../../services/passwordSecurity");
    const passwordHash = await hashPassword(PASSWORD);
    for (const [tag, role] of [["owner", "admin"], ["commercial", "admin"], ["finance", "admin"], ["tenant", "user"]] as const) {
      const openId = `a5j-${tag}-${stamp}`;
      const email = `a5j-${tag}-${stamp}@teste.local`;
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email, role, passwordHash) VALUES (?, ?, ?, ?, ?)", [openId, `Sintético ${tag}`, email, role, passwordHash]);
      users[tag] = { id: r.insertId, openId, email, role };
    }
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'owner', 1)", [ORG, users.tenant.id]);
  });

  afterAll(async () => {
    delete process.env.PLATFORM_ADMIN_MFA_REQUIRED;
    delete process.env.CONTROL_CENTER_ALERT_EMAILS_ENABLED;
    const { setDispatcherProviderForTests } = await import("../../services/email/emailDispatcher");
    setDispatcherProviderForTests(null);
    if (!conn) return;
    const del = async (sql: string, p: unknown[]) => { await conn.execute(sql, p).catch(() => {}); };
    const ids = Object.values(users).map((u) => u.id);
    const ph = (a: unknown[]) => a.map(() => "?").join(",");
    await del(`DELETE FROM platform_user_mfa WHERE user_id IN (${ph(ids)})`, ids);
    await del(`DELETE FROM platform_security_tickets WHERE user_id IN (${ph(ids)})`, ids);
    for (const id of ids) await del("DELETE FROM email_outbox WHERE idempotencyKey LIKE ?", [`cc-alert:%:u${id}`]);
    await del(`DELETE FROM platform_capability_grants WHERE user_id IN (${ph(ids)})`, ids);
    if (clientId) {
      for (const t of ["commercial_receipts", "commercial_invoices", "commercial_commitment_movements", "commercial_commitments", "commercial_files",
        "commercial_contracts", "commercial_proposals", "commercial_client_interactions"]) {
        await del(`DELETE FROM ${t} WHERE client_id = ?`, [clientId]);
      }
    }
    await del(`DELETE FROM commercial_clients WHERE created_by_user_id IN (${ph(ids)})`, ids);
    await del("DELETE FROM licensed_module_events WHERE organization_id = ?", [ORG]);
    await del("DELETE FROM licensed_modules WHERE organization_id = ?", [ORG]);
    await del(`DELETE FROM audit_logs WHERE adminId IN (${ph(ids)}) OR targetUserId IN (${ph(ids)})`, [...ids, ...ids]);
    await del("DELETE FROM organization_members WHERE organizationId = ?", [ORG]);
    await del(`DELETE FROM users WHERE id IN (${ph(ids)})`, ids);
    await del("DELETE FROM organizations WHERE id = ?", [ORG]);
    if (preexistingAdmins.length) await conn.query(`UPDATE users SET role = 'admin' WHERE id IN (${ph(preexistingAdmins)})`, preexistingAdmins);
    await conn.end();
  });

  async function caller(tag: Tag, opts: { amr?: "pwd" | "mfa"; ip?: string } = {}) {
    const { appRouter } = await import("../../routers");
    const u = users[tag];
    return appRouter.createCaller({
      user: { id: u.id, openId: u.openId, role: u.role, name: `Sintético ${tag}`, email: u.email },
      sessionAmr: opts.amr ?? "pwd",
      req: { headers: {}, ip: opts.ip ?? "127.0.0.1", protocol: "http" },
      res: { cookie: () => undefined, clearCookie: () => undefined, setHeader: () => undefined },
      correlationId: `a5j-${Math.random().toString(36).slice(2, 10)}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  async function q(sql: string, p: unknown[] = []) { return (await conn.execute<mysql.RowDataPacket[]>(sql, p))[0]; }
  const key = (tag: string) => `a5j-${tag}-${stamp}-${Math.random().toString(36).slice(2, 10)}`;
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000);

  it("J-CC — do primeiro contato ao painel do Owner, com segregação de funções, auditoria e organização 1 intocada", async () => {
    const { calendarDateInSaoPaulo } = await import("../../domain/licenseResolution");
    const { lastMonths } = await import("../../db/controlCenterInsights");
    const today = calendarDateInSaoPaulo(new Date());
    const [competence, issueMonth] = lastMonths(today, 4);

    // 1) Governança da plataforma: Owner designado por comando (aqui, só neste banco descartável) e delegação por área.
    const { bootstrapPlatformOwner } = await import("../../db/platformAuthority");
    expect(await bootstrapPlatformOwner({ email: users.owner.email, correlationId: "t-a5j", acknowledgedAffectedAdmins: ((await bootstrapPlatformOwner({ email: users.owner.email, correlationId: "t-a5j", dryRun: true })) as { affected?: unknown[] }).affected?.length ?? 0 })).toMatchObject({ kind: "ok", userId: users.owner.id });
    const owner = await caller("owner");
    expect((await owner.controlCenter.me()).authority).toMatchObject({ isOwner: true, mode: "governed" });
    await owner.controlCenter.staff.grant({ userId: users.commercial.id, capability: "commercial.manage", reason: "área comercial (sintético)" });
    await owner.controlCenter.staff.grant({ userId: users.finance.id, capability: "finance.manage", reason: "área financeira (sintético)" });
    const commercial = await caller("commercial");
    const finance = await caller("finance");
    const tenant = await caller("tenant");

    // 2) Comercial: cliente → relacionamento → proposta enviada e aceita → contrato assinado e vigente → vínculo ao órgão.
    const client = (await commercial.controlCenter.clients.create({ legalName: `Cliente SINTÉTICO ADMIN-5 ${stamp}`, esfera: "municipal", uf: "PR", idempotencyKey: key("cl") })).client;
    clientId = client.id;
    await commercial.controlCenter.interactions.create({ clientId, kind: "meeting", occurredOn: today, summary: "Apresentação do LiciGov Pro (sintética)", idempotencyKey: key("ix") });
    const proposal = (await commercial.controlCenter.proposals.create({ clientId, title: "Licença anual (sintética)", amountReais: "1.000,00", billingPeriod: "monthly", termMonths: 12, modules: ["contratos"], idempotencyKey: key("pp") })).proposal;
    await commercial.controlCenter.proposals.transition({ id: proposal.id, to: "sent", expectedRowVersion: proposal.rowVersion });
    await commercial.controlCenter.proposals.transition({ id: proposal.id, to: "accepted", expectedRowVersion: proposal.rowVersion + 1 });
    const contract = (await commercial.controlCenter.contracts.create({
      clientId, proposalId: proposal.id, contractNumber: `A5J-${stamp}`, object: "Licenciamento do LiciGov Pro (sintético)", signedOn: "2025-12-20",
      startsOn: "2026-01-01", endsOn: calendarDateInSaoPaulo(day(15)), totalReais: "12.000,00", monthlyReais: "1.000,00", idempotencyKey: key("ct"),
    })).contract;
    await expect(commercial.controlCenter.contracts.activate({ id: contract.id, expectedRowVersion: contract.rowVersion })).rejects.toMatchObject({ code: "BAD_REQUEST" }); // sem o assinado
    await commercial.controlCenter.files.upload({ entityType: "commercial_contract", entityId: contract.id, fileName: "contrato-assinado.pdf", mimeType: "application/pdf", fileBase64: PDF.toString("base64"), idempotencyKey: key("sig") });
    await commercial.controlCenter.contracts.activate({ id: contract.id, expectedRowVersion: contract.rowVersion });
    await commercial.controlCenter.clients.linkOrganization({ id: clientId, organizationId: ORG });

    // 3) Licenciamento (Owner): módulo concedido ao órgão SINTÉTICO, a vencer em 20 dias; enforcement segue desligado.
    await expect(commercial.controlCenter.licenses.mutate({ organizationId: ORG, code: "contratos", action: "grant", plan: "professional", validUntil: calendarDateInSaoPaulo(day(20)), idempotencyKey: key("lic") }))
      .rejects.toMatchObject({ code: "FORBIDDEN" }); // comercial não licencia
    await owner.controlCenter.licenses.mutate({ organizationId: ORG, code: "contratos", action: "grant", plan: "professional", validUntil: calendarDateInSaoPaulo(day(20)), idempotencyKey: key("lic") });
    expect((await owner.controlCenter.licenses.enforcement()).mode).toBe("off");

    // 4) Financeiro: empenho → nota emitida fora do sistema (vencida) → recebimento parcial.
    const before = await finance.controlCenter.dashboard.finance();
    const commitmentId = (await finance.controlCenter.finance.commitments.create({ contractId: contract.id, commitmentNumber: "NE-A5J", issuedOn: "2026-01-05", originalReais: "1.100,00", idempotencyKey: key("cm") })).commitmentId;
    const invoice = await finance.controlCenter.finance.invoices.create({
      commitmentId, competence, invoiceNumber: `NF-A5J-${stamp}`, issuedOn: `${issueMonth}-01`, dueOn: `${issueMonth}-05`, grossReais: "1.000,00", ...NO_W, idempotencyKey: key("in"),
    });
    await finance.controlCenter.finance.receipts.create({ invoiceId: invoice.invoiceId, receivedOn: `${issueMonth}-10`, amountReais: "250,00", idempotencyKey: key("rc") });

    // 5) Segregação de funções e isolamento: cada área só alcança o que lhe foi delegado; órgão não alcança nada.
    await expect(commercial.controlCenter.finance.contracts.get({ contractId: contract.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(commercial.controlCenter.dashboard.finance()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(finance.controlCenter.proposals.create({ clientId, title: "Fora da área", amountReais: "1,00", billingPeriod: "monthly", idempotencyKey: key("pp") })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(finance.controlCenter.licenses.mutate({ organizationId: ORG, code: "contratos", action: "suspend", reason: "fora da área", idempotencyKey: key("lic") })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(finance.controlCenter.alerts.enqueue()).rejects.toMatchObject({ code: "FORBIDDEN" }); // ato do Owner
    for (const call of [() => tenant.controlCenter.overview(), () => tenant.controlCenter.clients.list({}), () => tenant.controlCenter.dashboard.finance(), () => tenant.controlCenter.security.self.status()]) {
      await expect(call()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }

    // 6) Painel do Owner: os números refletem exatamente o livro.
    const after = await owner.controlCenter.dashboard.finance();
    expect(after.receivables.billedNetCents - before.receivables.billedNetCents).toBe(100_000);
    expect(after.receivables.receivedCents - before.receivables.receivedCents).toBe(25_000);
    expect(after.receivables.overdueCents - before.receivables.overdueCents).toBe(75_000);
    expect(after.commitments.availableCents - before.commitments.availableCents).toBe(10_000);
    const overview = await owner.controlCenter.overview();
    expect(overview.clientsByStatus).toBeTruthy();

    // 7) Alertas por área: o financeiro vê os dele; o comercial não vê alertas financeiros nem de licença; o Owner vê todos.
    const mine = (list: Array<{ type: string; entityId: string }>) => list.filter((a) =>
      (a.type === "contract_expiring" && a.entityId === String(contract.id)) || (a.type === "invoice_overdue" && a.entityId === String(invoice.invoiceId))
      || (a.type === "commitment_low_balance" && a.entityId === String(commitmentId)) || (a.type === "license_expiring" && a.entityId === `${ORG}:contratos`));
    expect(mine((await owner.controlCenter.alerts.list()).alerts).map((a) => a.type).sort())
      .toEqual(["commitment_low_balance", "contract_expiring", "invoice_overdue", "license_expiring"]);
    expect(mine((await finance.controlCenter.alerts.list()).alerts).map((a) => a.type).sort()).toEqual(["commitment_low_balance", "contract_expiring", "invoice_overdue"]);
    expect(mine((await commercial.controlCenter.alerts.list()).alerts)).toEqual([]);

    // 8) Alertas por e-mail: só com a política ligada (aqui, neste processo de teste) e só pelo provider FAKE; idempotente.
    process.env.CONTROL_CENTER_ALERT_EMAILS_ENABLED = "true";
    try {
      const { setDispatcherProviderForTests, processOnce } = await import("../../services/email/emailDispatcher");
      const { FakeEmailProvider } = await import("../../services/email/fakeProvider");
      const fake = new FakeEmailProvider();
      setDispatcherProviderForTests(fake);
      const first = await owner.controlCenter.alerts.enqueue();
      expect((await owner.controlCenter.alerts.enqueue()).enqueued).toBe(0);
      expect(first.enqueued).toBeGreaterThanOrEqual(4);
      const ours = async () => q("SELECT recipient, status FROM email_outbox WHERE idempotencyKey LIKE ? OR idempotencyKey LIKE ? OR idempotencyKey LIKE ?",
        [`cc-alert:%:u${users.owner.id}`, `cc-alert:%:u${users.finance.id}`, `cc-alert:%:u${users.commercial.id}`]);
      expect((await ours()).some((r) => r.recipient === users.commercial.email)).toBe(false); // sem área ⇒ sem e-mail
      for (let i = 0; i < 30 && (await ours()).some((r) => r.status !== "sent"); i++) await processOnce();
      expect((await ours()).every((r) => r.status === "sent")).toBe(true);
      expect(fake.sent.some((m) => m.to === users.finance.email)).toBe(true);
    } finally {
      delete process.env.CONTROL_CENTER_ALERT_EMAILS_ENABLED;
    }

    // 9) Segurança: o Owner cadastra MFA; com a política obrigatória, só sessões com MFA operam o back-office.
    const { base32Decode, totpAt } = await import("../../domain/platformMfa");
    const enr = await owner.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD });
    const { recoveryCodes } = await owner.controlCenter.security.self.mfa.confirm({ code: totpAt(base32Decode(enr.secret)!, Date.now()) });
    expect(recoveryCodes).toHaveLength(10);
    process.env.PLATFORM_ADMIN_MFA_REQUIRED = "true";
    try {
      await expect(owner.controlCenter.overview()).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringMatching(/^MFA_REQUIRED:/) });
      expect(await (await caller("owner", { amr: "mfa" })).controlCenter.overview()).toBeTruthy();
      await expect(finance.controlCenter.dashboard.finance()).rejects.toMatchObject({ code: "FORBIDDEN" }); // ainda sem MFA
      expect(await finance.controlCenter.security.self.status()).toMatchObject({ mfa: { status: "none" }, mfaRequired: true, enrollmentGrantRequired: true });
      // ADMIN-6 — com a política ligada, saber a senha não basta: o cadastro exige autorização de uso único do Owner.
      await expect(finance.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      const ownerMfa = await caller("owner", { amr: "mfa" });
      const grant = await ownerMfa.controlCenter.security.staff.issueEnrollmentGrant({ userId: users.finance.id, reason: "cadastro inicial do financeiro (sintético)", currentPassword: PASSWORD });
      expect(grant.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
      expect((await finance.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD, grantCode: grant.code })).secret).toMatch(/^[A-Z2-7]{32}$/);
      await expect(finance.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD, grantCode: grant.code })).rejects.toBeTruthy(); // uso único
    } finally {
      delete process.env.PLATFORM_ADMIN_MFA_REQUIRED;
    }
    expect((await finance.controlCenter.dashboard.finance()).receivables).toBeTruthy(); // política desligada ⇒ sem bloqueio

    // 10) Rastreabilidade: cada área deixou auditoria com correlationId; a organização 1 não mudou em nada.
    for (const tag of ["owner", "commercial", "finance"] as const) {
      const rows = await q("SELECT details FROM audit_logs WHERE adminId = ?", [users[tag].id]);
      expect(rows.length, tag).toBeGreaterThan(0);
      expect(rows.every((r) => /"correlationId":"/.test(String(r.details))), tag).toBe(true);
    }
    expect(await org1Snapshot()).toBe(org1Before);
  });
});
