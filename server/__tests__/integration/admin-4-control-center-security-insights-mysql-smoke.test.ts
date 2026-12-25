/**
 * ADMIN-4 — LiciGov Control Center: segurança da equipe da plataforma (MFA TOTP, revogação de sessões no servidor),
 * painel do Owner (financeiro real, uso/custo de IA com metodologia) e alertas idempotentes no `email_outbox` com
 * provider FAKE — smoke contra MySQL REAL (DESCARTÁVEL). Só roda com DATABASE_URL. Dados 100% sintéticos (usuários
 * `a4sec-*@teste.local`, clientes comerciais sem organização, uso de IA sem organização). Nenhum e-mail real: o
 * dispatcher recebe um FakeEmailProvider. Para provar o modo governado, os admins de plataforma PRÉ-EXISTENTES do banco
 * descartável são rebaixados temporariamente e restaurados no afterAll. Nunca apontar para banco real.
 * Rodar com `--no-file-parallelism`.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

const DB = process.env.DATABASE_URL;
const AUDIT_BREAKING_IP = "x".repeat(60);
const PASSWORD = "Senha-Sintetica-A4-2026!";
const POLICY_ENV = ["PLATFORM_ADMIN_MFA_REQUIRED", "CONTROL_CENTER_ALERT_EMAILS_ENABLED"] as const;
const NO_W = { issReais: "", irrfReais: "", inssReais: "", csrfReais: "", otherWithholdingReais: "" };
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n% contrato sintetico\n"), Buffer.alloc(256, 0x20)]);

vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string) => ({ key, url: `https://bucket.example/${key}` }),
  storageObjectStatus: async () => "exists",
}));

type Tag = "tenantUser" | "adminA" | "adminB";

describe.skipIf(!DB)("ADMIN-4 — segurança, painel do Owner e alertas do Control Center (MySQL real)", { timeout: 180000 }, () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const users = {} as Record<Tag, { id: number; openId: string; email: string; role: "user" | "admin" }>;
  let preexistingAdmins: number[] = [];
  const clientIds: number[] = [];
  const savedEnv: Partial<Record<(typeof POLICY_ENV)[number], string | undefined>> = {};

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    const [mode] = await conn.query<mysql.RowDataPacket[]>("SELECT @@GLOBAL.sql_mode AS m");
    expect(String(mode[0].m)).toMatch(/STRICT_TRANS_TABLES|STRICT_ALL_TABLES/);
    for (const k of POLICY_ENV) { savedEnv[k] = process.env[k]; delete process.env[k]; }
    const [admins] = await conn.query<mysql.RowDataPacket[]>("SELECT id FROM users WHERE role = 'admin'");
    preexistingAdmins = admins.map((r) => Number(r.id));
    if (preexistingAdmins.length) {
      await conn.query(`UPDATE users SET role = 'user' WHERE id IN (${preexistingAdmins.map(() => "?").join(",")})`, preexistingAdmins);
    }
    const [grants] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM platform_capability_grants WHERE active_key IS NOT NULL");
    expect(Number(grants[0].n)).toBe(0); // banco descartável começa em modo de transição
    const { hashPassword } = await import("../../services/passwordSecurity");
    const hash = await hashPassword(PASSWORD);
    for (const [tag, role] of [["tenantUser", "user"], ["adminA", "admin"], ["adminB", "admin"]] as const) {
      const openId = `a4sec-${tag}-${stamp}`;
      const email = `a4sec-${tag.toLowerCase()}-${stamp}@teste.local`;
      const [r] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO users (openId, name, email, role, passwordHash) VALUES (?, ?, ?, ?, ?)`, [openId, `Sintético ${tag}`, email, role, hash]);
      users[tag] = { id: r.insertId, openId, email, role };
    }
  });

  afterAll(async () => {
    vi.useRealTimers();
    for (const k of POLICY_ENV) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
    const { setDispatcherProviderForTests } = await import("../../services/email/emailDispatcher");
    setDispatcherProviderForTests(null);
    if (!conn) return;
    const del = async (sql: string, p: unknown[]) => { await conn.execute(sql, p).catch(() => {}); };
    const ids = Object.values(users).map((u) => u.id);
    const ph = (a: unknown[]) => a.map(() => "?").join(",");
    await del(`DELETE FROM platform_user_mfa WHERE user_id IN (${ph(ids)})`, ids);
    await del(`DELETE FROM platform_security_tickets WHERE user_id IN (${ph(ids)})`, ids);
    for (const id of ids) await del("DELETE FROM email_outbox WHERE idempotencyKey LIKE ?", [`cc-alert:%:u${id}`]);
    await del("DELETE FROM ai_usage_ledger WHERE correlation_id LIKE ?", [`a4sec-${stamp}%`]);
    await del(`DELETE FROM platform_capability_grants WHERE user_id IN (${ph(ids)})`, ids);
    if (clientIds.length) {
      for (const t of ["commercial_receipts", "commercial_invoices", "commercial_commitment_movements", "commercial_commitments", "commercial_files", "commercial_contracts"]) {
        await del(`DELETE FROM ${t} WHERE client_id IN (${ph(clientIds)})`, clientIds);
      }
    }
    await del(`DELETE FROM commercial_clients WHERE created_by_user_id IN (${ph(ids)})`, ids);
    await del(`DELETE FROM audit_logs WHERE adminId IN (${ph(ids)}) OR targetUserId IN (${ph(ids)})`, [...ids, ...ids]);
    await del(`DELETE FROM users WHERE id IN (${ph(ids)})`, ids);
    if (preexistingAdmins.length) await conn.query(`UPDATE users SET role = 'admin' WHERE id IN (${ph(preexistingAdmins)})`, preexistingAdmins);
    await conn.end();
  });

  type Jar = Array<{ name: string; value: string }>;
  async function makeCaller(tag: Tag | null, opts: { ip?: string; amr?: "pwd" | "mfa"; headers?: Record<string, string> } = {}) {
    const { appRouter } = await import("../../routers");
    const jar: Jar = [];
    const u = tag ? users[tag] : null;
    const caller = appRouter.createCaller({
      user: u ? { id: u.id, openId: u.openId, role: u.role, name: `Sintético ${tag}`, email: u.email } : null,
      sessionAmr: u ? (opts.amr ?? "pwd") : undefined,
      req: { headers: opts.headers ?? {}, ip: opts.ip ?? "127.0.0.1", protocol: "http" },
      res: { cookie: (name: string, value: string) => { jar.push({ name, value }); }, clearCookie: () => undefined, setHeader: () => undefined },
      correlationId: `a4sec-${Math.random().toString(36).slice(2, 10)}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
    return [caller, jar] as const;
  }
  const caller = async (tag: Tag | null, opts?: { ip?: string; amr?: "pwd" | "mfa"; headers?: Record<string, string> }) => (await makeCaller(tag, opts))[0];
  const q = async (sql: string, p: unknown[] = []) => (await conn.execute<mysql.RowDataPacket[]>(sql, p))[0];
  const key = (tag: string) => `a4sec-${tag}-${stamp}-${Math.random().toString(36).slice(2, 10)}`;
  const tokenVersion = async (tag: Tag) => Number((await q("SELECT tokenVersion FROM users WHERE id = ?", [users[tag].id]))[0].tokenVersion);
  const audits = async (operation: string, target: Tag) =>
    Number((await q("SELECT COUNT(*) n FROM audit_logs WHERE targetUserId = ? AND details LIKE ?", [users[target].id, `%"operation":"${operation}"%`]))[0].n);
  const authenticate = async (token: string) => {
    const { sdk } = await import("../../_core/sdk");
    const { COOKIE_NAME } = await import("@shared/const");
    return sdk.authenticateRequestWithSession({ headers: { cookie: `${COOKIE_NAME}=${token}` } } as never);
  };
  const lastCookie = (jar: Jar) => jar[jar.length - 1]?.value ?? "";

  it("acesso: usuário de órgão e anônimo não alcançam painel, alertas nem segurança da plataforma", async () => {
    const t = await caller("tenantUser");
    for (const call of [
      () => t.controlCenter.dashboard.finance(), () => t.controlCenter.dashboard.aiUsage(), () => t.controlCenter.alerts.list(),
      () => t.controlCenter.alerts.enqueue(), () => t.controlCenter.security.self.status(), () => t.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD }),
      () => t.controlCenter.security.staff.list(), () => t.controlCenter.security.staff.resetMfa({ userId: users.adminA.id, reason: "tentativa sintética", currentPassword: PASSWORD }),
    ]) await expect(call()).rejects.toMatchObject({ code: "FORBIDDEN" });
    const anon = await caller(null, { ip: "10.4.0.9" });
    await expect(anon.auth.verifyMfa({ challenge: "x".repeat(40), code: "123456" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(await q("SELECT id FROM platform_user_mfa WHERE user_id = ?", [users.tenantUser.id])).toHaveLength(0);
  });

  it("MFA: cadastro, login em duas etapas sem replay, recuperação de uso único, expiração/revogação do desafio e desativação", async () => {
    const { base32Decode, totpAt, TOTP_PERIOD_SECONDS } = await import("../../domain/platformMfa");
    const step = TOTP_PERIOD_SECONDS * 1000;
    const T0 = Math.floor(Date.now() / step) * step + 5_000;
    vi.useFakeTimers({ toFake: ["Date"], now: T0 });
    try {
      const [a, aJar] = await makeCaller("adminA", { ip: "10.4.1.1" });
      expect(await a.controlCenter.security.self.status()).toMatchObject({ mfa: { status: "none" }, sessionAmr: "pwd", mfaRequired: false });
      // Sem MFA cadastrado o login continua exatamente como antes (nenhum admin atual é bloqueado).
      const [anon0, anon0Jar] = await makeCaller(null, { ip: "10.4.1.2" });
      expect(await anon0.auth.login({ email: users.adminA.email, password: PASSWORD })).not.toHaveProperty("mfaRequired");
      expect(anon0Jar).toHaveLength(1);

      // ADMIN-6 — reautenticação recente: sem a senha atual correta, nada é cadastrado.
      await expect(a.controlCenter.security.self.mfa.start({ currentPassword: "senha-errada" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await q("SELECT id FROM platform_user_mfa WHERE user_id = ?", [users.adminA.id])).toHaveLength(0);
      const enr = await a.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD });
      expect(enr.secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(enr.otpauthUri).toMatch(/^otpauth:\/\/totp\/.+secret=[A-Z2-7]{32}/);
      const [pending] = await q("SELECT status, secret_ciphertext, recovery_codes FROM platform_user_mfa WHERE user_id = ?", [users.adminA.id]);
      expect(pending.status).toBe("pending");
      expect(String(pending.secret_ciphertext)).toMatch(/^v2\./); // ADMIN-6: formato v2 (kid + AAD por conta)
      expect(String(pending.secret_ciphertext)).not.toContain(enr.secret); // segredo só cifrado no banco
      const secret = base32Decode(enr.secret)!;
      const tv0 = await tokenVersion("adminA");

      const current = totpAt(secret, Date.now());
      await expect(a.controlCenter.security.self.mfa.confirm({ code: current === "000000" ? "111111" : "000000" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect((await q("SELECT status FROM platform_user_mfa WHERE user_id = ?", [users.adminA.id]))[0].status).toBe("pending");
      const { recoveryCodes } = await a.controlCenter.security.self.mfa.confirm({ code: current });
      expect(recoveryCodes).toHaveLength(10);
      expect(new Set(recoveryCodes).size).toBe(10);
      expect(await tokenVersion("adminA")).toBe(tv0 + 1); // as demais sessões caem
      const confirmed = await authenticate(lastCookie(aJar)); // a sessão atual é reemitida com MFA
      expect(confirmed).toMatchObject({ amr: "mfa", user: { id: users.adminA.id } });
      const [active] = await q("SELECT status, recovery_codes, last_used_step FROM platform_user_mfa WHERE user_id = ?", [users.adminA.id]);
      expect(active.status).toBe("active");
      const storedCodes = (typeof active.recovery_codes === "string" ? JSON.parse(active.recovery_codes) : active.recovery_codes) as Array<{ hash: string }>;
      expect(storedCodes).toHaveLength(10);
      expect(JSON.stringify(storedCodes)).not.toContain(recoveryCodes[0].replace("-", "")); // só hash
      expect(await audits("platform_mfa_enabled", "adminA")).toBe(1);
      await expect(a.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

      // Login: a senha só abre o desafio (sem cookie); o código fecha a sessão com amr=mfa.
      const [anon, anonJar] = await makeCaller(null, { ip: "10.4.1.3" });
      await expect(anon.auth.login({ email: users.adminA.email, password: "senha-errada" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      const first = await anon.auth.login({ email: users.adminA.email, password: PASSWORD });
      expect(first).toMatchObject({ mfaRequired: true });
      expect(anonJar).toHaveLength(0);
      const challenge = (first as { challenge: string }).challenge;
      await expect(authenticate(challenge)).rejects.toBeTruthy(); // o desafio nunca vale como sessão
      await expect(anon.auth.verifyMfa({ challenge, code: current })).rejects.toMatchObject({ code: "UNAUTHORIZED" }); // replay do passo usado
      vi.setSystemTime(T0 + step);
      const next = totpAt(secret, Date.now());
      expect(await anon.auth.verifyMfa({ challenge, code: next })).toMatchObject({ success: true, recoveryCodesRemaining: 10 });
      expect(await authenticate(lastCookie(anonJar))).toMatchObject({ amr: "mfa", user: { id: users.adminA.id } });
      // ADMIN-6 — desafio de USO ÚNICO: depois do sucesso ele não vale mais (nem com outro código válido).
      const recoveryLower = recoveryCodes[0].replace("-", "").toLowerCase(); // caixa/hífen normalizados
      await expect(anon.auth.verifyMfa({ challenge, code: recoveryLower })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      const login2 = (await anon.auth.login({ email: users.adminA.email, password: PASSWORD })) as { challenge: string };
      await expect(anon.auth.verifyMfa({ challenge: login2.challenge, code: next })).rejects.toMatchObject({ code: "UNAUTHORIZED" }); // replay do passo
      expect(await anon.auth.verifyMfa({ challenge: login2.challenge, code: recoveryLower })).toMatchObject({ recoveryCodesRemaining: 9 });
      const login3 = (await anon.auth.login({ email: users.adminA.email, password: PASSWORD })) as { challenge: string };
      await expect(anon.auth.verifyMfa({ challenge: login3.challenge, code: recoveryCodes[0] })).rejects.toMatchObject({ code: "UNAUTHORIZED" }); // uso único
      expect(await audits("platform_mfa_recovery_code_used", "adminA")).toBe(1);
      await expect(anon.auth.verifyMfa({ challenge: `${login3.challenge.slice(0, -4)}AAAA`, code: recoveryCodes[1] })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      vi.setSystemTime(T0 + 6 * 60_000); // desafio de 5 minutos
      await expect(anon.auth.verifyMfa({ challenge: login3.challenge, code: recoveryCodes[1] })).rejects.toMatchObject({ code: "UNAUTHORIZED" });

      // Revogação no servidor: encerrar as outras sessões invalida cookies e desafios emitidos antes.
      const [anon2] = await makeCaller(null, { ip: "10.4.1.4" });
      const second = (await anon2.auth.login({ email: users.adminA.email, password: PASSWORD })) as { challenge: string };
      const oldCookie = lastCookie(anonJar);
      const [aMfa, aMfaJar] = await makeCaller("adminA", { ip: "10.4.1.5", amr: "mfa" });
      await aMfa.controlCenter.security.self.sessions.revokeOthers();
      expect(await audits("platform_sessions_revoked", "adminA")).toBe(1);
      await expect(authenticate(oldCookie)).rejects.toBeTruthy();
      expect(await authenticate(lastCookie(aMfaJar))).toMatchObject({ amr: "mfa", user: { id: users.adminA.id } }); // a atual segue, com MFA
      await expect(anon2.auth.verifyMfa({ challenge: second.challenge, code: recoveryCodes[1] })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      expect((await aMfa.controlCenter.security.self.status()).mfa.recoveryCodesRemaining).toBe(9); // desafio recusado não consome código

      // Desativação exige código válido; encerra sessões e audita; o login volta a ser só senha.
      const tvBefore = await tokenVersion("adminA");
      await expect(aMfa.controlCenter.security.self.mfa.disable({ code: "ZZZZ-ZZZZ", currentPassword: PASSWORD })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(aMfa.controlCenter.security.self.mfa.disable({ code: recoveryCodes[1], currentPassword: "senha-errada" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await aMfa.controlCenter.security.self.mfa.disable({ code: recoveryCodes[1], currentPassword: PASSWORD });
      expect(await q("SELECT id FROM platform_user_mfa WHERE user_id = ?", [users.adminA.id])).toHaveLength(0);
      expect(await tokenVersion("adminA")).toBe(tvBefore + 1);
      expect(await audits("platform_mfa_disabled", "adminA")).toBe(1);
      expect(await authenticate(lastCookie(aMfaJar))).toMatchObject({ amr: "pwd" });
      const [anon3, anon3Jar] = await makeCaller(null, { ip: "10.4.1.6" });
      expect(await anon3.auth.login({ email: users.adminA.email, password: PASSWORD })).not.toHaveProperty("mfaRequired");
      expect(anon3Jar).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("política PLATFORM_ADMIN_MFA_REQUIRED: desligada não bloqueia ninguém; ligada exige sessão com MFA, exceto a própria Segurança", async () => {
    const bPwd = await caller("adminB", { ip: "10.4.2.1" });
    expect(await bPwd.controlCenter.overview()).toBeTruthy(); // padrão: desligada
    process.env.PLATFORM_ADMIN_MFA_REQUIRED = "true";
    try {
      await expect(bPwd.controlCenter.overview()).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringMatching(/^MFA_REQUIRED:/) });
      await expect(bPwd.controlCenter.dashboard.finance()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(bPwd.controlCenter.security.staff.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await bPwd.controlCenter.me()).toMatchObject({ security: { mfaRequired: true, sessionAmr: "pwd" } });
      expect(await bPwd.controlCenter.security.self.status()).toMatchObject({ mfaRequired: true, sessionAmr: "pwd" });
      // ADMIN-6 — com a política LIGADA, cadastrar exige autorização emitida pelo Owner (saber só a senha não basta).
      await expect(bPwd.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      const { issueMfaEnrollmentGrant } = await import("../../db/platformSecurity");
      const grant = await issueMfaEnrollmentGrant({ actorUserId: users.adminA.id, correlationId: `a4sec-${stamp}-grant` }, users.adminB.id, "cadastro inicial sintético", Date.now(), { via: "control_center" });
      expect((await bPwd.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD, grantCode: grant.code })).secret).toMatch(/^[A-Z2-7]{32}$/); // pode cadastrar
      const bMfa = await caller("adminB", { ip: "10.4.2.2", amr: "mfa" });
      expect(await bMfa.controlCenter.overview()).toBeTruthy();
      // P1 da auditoria: o portão cobre TODA a superfície autenticada da conta de plataforma, não só o Control Center.
      const missingOrg = { "x-organization-id": "2000000000" }; // inexistente: com MFA chega à resolução do órgão (NOT_FOUND)
      const bPwdTenant = await caller("adminB", { ip: "10.4.2.3", headers: missingOrg });
      await expect(bPwdTenant.institutionalConsultation.suggestions()).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringMatching(/^MFA_REQUIRED:/) });
      await expect((await caller("adminB", { ip: "10.4.2.4", amr: "mfa", headers: missingOrg })).institutionalConsultation.suggestions())
        .rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(bPwd.featureFlagAdmin.getTenantFlag({ organizationId: 2_000_000_000, flagName: "a4-sintetica" }))
        .rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringMatching(/^MFA_REQUIRED:/) }); // adminProcedure
      await expect(bPwd.auth.updateTheme({ theme: "dark" })).resolves.toBeTruthy(); // preferência visual: isenta
      expect(await (await caller("tenantUser")).auth.me()).toMatchObject({ id: users.tenantUser.id }); // órgãos não são afetados
      process.env.PLATFORM_ADMIN_MFA_REQUIRED = "1"; // só o literal "true" liga
      expect(await bPwd.controlCenter.overview()).toBeTruthy();
    } finally {
      delete process.env.PLATFORM_ADMIN_MFA_REQUIRED;
    }
  });

  it("equipe: redefinir MFA e encerrar sessões de outro membro (motivo, auditoria fail-closed, alvos válidos)", async () => {
    // ADMIN-6 — os atos com senha (cadastro, desativação, redefinição) compartilham o limite `mfaVerify` por conta; os
    // testes anteriores já gastaram parte dele com a mesma conta sintética: zera só o contador desta conta, neste processo.
    const { resetRateLimit } = await import("../../services/rateLimiter");
    resetRateLimit(`user:${users.adminA.id}`, "mfaVerify");
    const a = await caller("adminA", { ip: "10.4.3.1" });
    const list = await a.controlCenter.security.staff.list();
    expect(list.find((m) => m.userId === users.adminB.id)).toMatchObject({ mfa: "pending" }); // cadastro iniciado no teste anterior
    expect(list.find((m) => m.userId === users.tenantUser.id)).toBeUndefined();
    await expect(a.controlCenter.security.staff.resetMfa({ userId: users.adminA.id, reason: "auto-redefinição", currentPassword: PASSWORD })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(a.controlCenter.security.staff.resetMfa({ userId: users.tenantUser.id, reason: "usuário de órgão", currentPassword: PASSWORD })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(a.controlCenter.security.staff.revokeSessions({ userId: users.tenantUser.id, reason: "usuário de órgão" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(a.controlCenter.security.staff.resetMfa({ userId: 2_000_000_000, reason: "inexistente", currentPassword: PASSWORD })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(a.controlCenter.security.staff.resetMfa({ userId: users.adminB.id, reason: "x", currentPassword: PASSWORD })).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const tvB = await tokenVersion("adminB");
    const broken = await caller("adminA", { ip: AUDIT_BREAKING_IP });
    await expect(broken.controlCenter.security.staff.revokeSessions({ userId: users.adminB.id, reason: "teste de auditoria" })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    await expect(broken.controlCenter.security.staff.resetMfa({ userId: users.adminB.id, reason: "teste de auditoria", currentPassword: PASSWORD })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(await tokenVersion("adminB")).toBe(tvB); // nada mudou sem auditoria
    expect(await q("SELECT id FROM platform_user_mfa WHERE user_id = ?", [users.adminB.id])).toHaveLength(1);

    await expect(a.controlCenter.security.staff.resetMfa({ userId: users.adminB.id, reason: "perda do dispositivo (sintético)", currentPassword: "senha-errada" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await a.controlCenter.security.staff.resetMfa({ userId: users.adminB.id, reason: "perda do dispositivo (sintético)", currentPassword: PASSWORD })).toEqual({ removed: true });
    expect(await q("SELECT id FROM platform_user_mfa WHERE user_id = ?", [users.adminB.id])).toHaveLength(0);
    expect(await tokenVersion("adminB")).toBe(tvB + 1);
    expect(await audits("platform_mfa_reset", "adminB")).toBe(1);
    await a.controlCenter.security.staff.revokeSessions({ userId: users.adminB.id, reason: "encerramento preventivo (sintético)" });
    expect(await tokenVersion("adminB")).toBe(tvB + 2);
    expect(await audits("platform_sessions_revoked", "adminB")).toBe(1);

    // Confirmação do cadastro sem auditoria possível ⇒ nada ativa.
    const { base32Decode, totpAt } = await import("../../domain/platformMfa");
    const bBroken = await caller("adminB", { ip: AUDIT_BREAKING_IP });
    const enr = await bBroken.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD });
    await expect(bBroken.controlCenter.security.self.mfa.confirm({ code: totpAt(base32Decode(enr.secret)!, Date.now()) })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect((await q("SELECT status FROM platform_user_mfa WHERE user_id = ?", [users.adminB.id]))[0].status).toBe("pending");
    expect(await tokenVersion("adminB")).toBe(tvB + 2);
    await (await caller("adminB", { ip: "10.4.3.2" })).controlCenter.security.self.mfa.disable({ code: "000000", currentPassword: PASSWORD }); // cadastro pendente: descarta
    expect(await q("SELECT id FROM platform_user_mfa WHERE user_id = ?", [users.adminB.id])).toHaveLength(0);
  });

  it("medidor de IA: tokens reportados, custo pela tabela versionada, 'não estimado' sem preço, nunca lança; painel agrega", async () => {
    const { recordAiUsage } = await import("../../services/aiUsageMeter");
    const { AI_PRICE_TABLE_VERSION } = await import("../../domain/aiCostMethodology");
    // ADMIN-UX-03 — a tarifa vale para o par provedor + modelo: linhas tarifadas usam o provedor real ("gemini"); o modelo
    // sem preço usa um provedor sintético. Agregados conferidos por DIFERENÇA (antes/depois), sem depender de outras linhas.
    const provider = `a4t-${stamp % 1_000_000_000}`;
    const corr = (s: string) => `a4sec-${stamp}-${s}`;
    const pricedRow = (u: Awaited<ReturnType<typeof usageNow>>) =>
      u.byModel.find((m) => m.provider === "gemini" && m.model === "gemini-2.5-flash") ?? { calls: 0, unmeteredCalls: 0, unpricedCalls: 0, inputTokens: 0, outputTokens: 0, costMicroUsd: 0 };
    async function usageNow() { return (await caller("adminA")).controlCenter.dashboard.aiUsage(); }
    const beforePriced = pricedRow(await usageNow());
    await recordAiUsage({ source: "cognitive_task", organizationId: null, userId: users.adminA.id, task: "teste", provider: "gemini", model: "gemini-2.5-flash", usage: { inputTokens: 1000, outputTokens: 2000 }, correlationId: corr("priced") });
    await recordAiUsage({ source: "ai_task", provider, model: "modelo-sem-preco", usage: { inputTokens: 10, outputTokens: 20 }, correlationId: corr("unpriced") });
    await recordAiUsage({ source: "invoke_llm", organizationId: -5, provider: "gemini", model: "gemini-2.5-flash", usage: { inputTokens: "x" }, correlationId: corr("unmetered") });
    await expect(recordAiUsage({ source: "y".repeat(200) as never, correlationId: corr("broken") })).resolves.toBeUndefined(); // falha do medidor não propaga

    const rows = await q("SELECT correlation_id c, organization_id o, usage_reported r, input_tokens i, output_tokens t, cost_micro_usd m, price_version v FROM ai_usage_ledger WHERE correlation_id LIKE ? ORDER BY id", [`a4sec-${stamp}%`]);
    expect(rows.map((r) => r.c)).toEqual([corr("priced"), corr("unpriced"), corr("unmetered")]);
    expect(rows[0]).toMatchObject({ r: 1, i: 1000, t: 2000, v: AI_PRICE_TABLE_VERSION });
    expect(Number(rows[0].m)).toBe(5300); // 1.000 × 0,30 + 2.000 × 2,50 micro-US$/token (tarifa legada do gemini-2.5-flash)
    expect(rows[1]).toMatchObject({ r: 1, m: null, v: null });
    expect(rows[2]).toMatchObject({ r: 0, i: null, t: null, m: null, o: null });

    const usage = await usageNow();
    const priced = pricedRow(usage);
    expect({
      calls: priced.calls - beforePriced.calls, unmeteredCalls: priced.unmeteredCalls - beforePriced.unmeteredCalls,
      unpricedCalls: priced.unpricedCalls - beforePriced.unpricedCalls, inputTokens: priced.inputTokens - beforePriced.inputTokens,
      outputTokens: priced.outputTokens - beforePriced.outputTokens, costMicroUsd: priced.costMicroUsd - beforePriced.costMicroUsd,
    }).toEqual({ calls: 2, unmeteredCalls: 1, unpricedCalls: 0, inputTokens: 1000, outputTokens: 2000, costMicroUsd: 5300 });
    expect(usage.byModel.find((m) => m.provider === provider && m.model === "modelo-sem-preco")).toMatchObject({ calls: 1, unpricedCalls: 1, costMicroUsd: 0 });
    expect(usage.byOrganization.find((o) => o.organizationId === null)?.organizationName).toBe("Sem organização (chamada de sistema)");
    expect(usage.months).toHaveLength(6);
    expect(usage.months[usage.months.length - 1].calls).toBeGreaterThanOrEqual(3);
    expect(usage).toMatchObject({ priceTableVersion: AI_PRICE_TABLE_VERSION, pricedModels: ["gemini-2.5-flash", "gemini-3.8-flash"] });
    expect(usage.methodology.length).toBeGreaterThanOrEqual(3);
    expect(typeof usage.configured.priced).toBe("boolean");
  });

  it("painel financeiro e alertas: números reais do livro; enfileiramento idempotente (política), auditoria fail-closed e entrega por provider fake", async () => {
    const { calendarDateInSaoPaulo } = await import("../../domain/licenseResolution");
    const { agingBucket, lastMonths } = await import("../../db/controlCenterInsights");
    const a = await caller("adminA", { ip: "10.4.5.1" });
    const today = calendarDateInSaoPaulo(new Date());
    const plusDays = (d: number) => calendarDateInSaoPaulo(new Date(Date.now() + d * 86_400_000));
    const [competence, issueMonth] = lastMonths(today, 4);
    const dueOn = `${issueMonth}-05`;

    const before = await a.controlCenter.dashboard.finance();
    const client = (await a.controlCenter.clients.create({ legalName: `Cliente SINTÉTICO ADMIN-4 ${stamp}`, idempotencyKey: key("cl") })).client;
    clientIds.push(client.id);
    const contract = (await a.controlCenter.contracts.create({
      clientId: client.id, contractNumber: `A4-${stamp}`, object: "Licenciamento sintético", signedOn: "2025-12-20", startsOn: "2026-01-01",
      endsOn: plusDays(10), totalReais: "12.000,00", monthlyReais: "1.000,00", idempotencyKey: key("ct"),
    })).contract;
    await a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: contract.id, fileName: "assinado.pdf", mimeType: "application/pdf", fileBase64: PDF.toString("base64"), idempotencyKey: key("sig") });
    await a.controlCenter.contracts.activate({ id: contract.id, expectedRowVersion: contract.rowVersion });
    const cid = (await a.controlCenter.finance.commitments.create({ contractId: contract.id, commitmentNumber: "NE-A4", issuedOn: "2026-01-05", originalReais: "1.100,00", idempotencyKey: key("cm") })).commitmentId;
    const inv = await a.controlCenter.finance.invoices.create({
      commitmentId: cid, competence, invoiceNumber: `NF-A4-${stamp}`, issuedOn: `${issueMonth}-01`, dueOn, grossReais: "1.000,00", ...NO_W, idempotencyKey: key("in"),
    });
    await a.controlCenter.finance.receipts.create({ invoiceId: inv.invoiceId, receivedOn: `${issueMonth}-10`, amountReais: "100,00", idempotencyKey: key("rc") });

    const after = await a.controlCenter.dashboard.finance();
    const d = (f: (x: typeof after) => number) => f(after) - f(before);
    expect(d((x) => x.receivables.billedNetCents)).toBe(100_000);
    expect(d((x) => x.receivables.receivedCents)).toBe(10_000);
    expect(d((x) => x.receivables.outstandingCents)).toBe(90_000);
    expect(d((x) => x.receivables.overdueCents)).toBe(90_000);
    expect(d((x) => x.receivables.overdueCount)).toBe(1);
    const bucket = agingBucket(dueOn, today);
    expect(d((x) => x.aging.find((b) => b.bucket === bucket)!.cents)).toBe(90_000);
    expect(d((x) => x.monthly.find((m) => m.month === competence)!.billedNetCents)).toBe(100_000);
    expect(d((x) => x.monthly.find((m) => m.month === issueMonth)!.receivedCents)).toBe(10_000);
    expect(d((x) => x.commitments.count)).toBe(1);
    expect(d((x) => x.commitments.committedCents)).toBe(110_000);
    expect(d((x) => x.commitments.availableCents)).toBe(10_000);
    expect(d((x) => x.contracts.active)).toBe(1);
    expect(d((x) => x.contracts.declaredMonthlyCents)).toBe(100_000);

    // Alertas: contrato a vencer (10 dias), nota vencida (>30 dias ⇒ crítica) e empenho com saldo < 10%.
    const { alerts } = await a.controlCenter.alerts.list();
    const mine = alerts.filter((x) =>
      (x.type === "contract_expiring" && x.entityId === String(contract.id)) || (x.type === "invoice_overdue" && x.entityId === String(inv.invoiceId))
      || (x.type === "commitment_low_balance" && x.entityId === String(cid)));
    expect(mine.map((x) => x.type).sort()).toEqual(["commitment_low_balance", "contract_expiring", "invoice_overdue"]);
    expect(mine.find((x) => x.type === "invoice_overdue")!.severity).toBe("critical");
    expect(mine.find((x) => x.type === "contract_expiring")!.severity).toBe("warning");

    // Política desligada (padrão) ⇒ não enfileira nada.
    await expect(a.controlCenter.alerts.enqueue()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    const { alertEmailIdempotencyKey } = await import("../../domain/controlCenterAlerts");
    const myKeys = mine.flatMap((x) => [users.adminA.id, users.adminB.id].map((u) => alertEmailIdempotencyKey(x.key, u)));
    const outbox = async () => q(`SELECT idempotencyKey k, recipient, status, messageType FROM email_outbox WHERE idempotencyKey IN (${myKeys.map(() => "?").join(",")})`, myKeys);
    expect(await outbox()).toHaveLength(0);

    process.env.CONTROL_CENTER_ALERT_EMAILS_ENABLED = "true";
    try {
      const broken = await caller("adminA", { ip: AUDIT_BREAKING_IP });
      await expect(broken.controlCenter.alerts.enqueue()).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
      expect(await outbox()).toHaveLength(0); // sem auditoria, nada na fila

      const first = await a.controlCenter.alerts.enqueue();
      expect(first.recipients).toBeGreaterThanOrEqual(2);
      const queued = await outbox();
      expect(queued).toHaveLength(6); // 3 alertas × 2 membros da equipe com finance.manage (modo de transição)
      expect(queued.every((r) => r.messageType === "control_center_alert" && r.status === "pending")).toBe(true);
      expect(new Set(queued.map((r) => r.recipient))).toEqual(new Set([users.adminA.email, users.adminB.email]));
      const again = await a.controlCenter.alerts.enqueue();
      expect(again.enqueued).toBe(0);
      expect(again.alreadyEnqueued).toBe(first.enqueued + first.alreadyEnqueued);
      expect(await outbox()).toHaveLength(6);
      expect(Number((await q(`SELECT COUNT(*) n FROM audit_logs WHERE adminId = ? AND details LIKE '%"operation":"control_center_alerts_enqueued"%'`, [users.adminA.id]))[0].n)).toBe(2);

      // Entrega somente pelo provider FAKE (nenhum e-mail real).
      const { setDispatcherProviderForTests, processOnce } = await import("../../services/email/emailDispatcher");
      const { FakeEmailProvider } = await import("../../services/email/fakeProvider");
      const fake = new FakeEmailProvider();
      setDispatcherProviderForTests(fake);
      for (let i = 0; i < 30 && (await outbox()).some((r) => r.status !== "sent"); i++) await processOnce();
      expect((await outbox()).every((r) => r.status === "sent")).toBe(true);
      const sentToA = fake.sent.filter((m) => m.to === users.adminA.email);
      expect(sentToA.length).toBeGreaterThanOrEqual(3);
      expect(sentToA.some((m) => /Nota fiscal vencida/.test(`${m.subject} ${m.text}`))).toBe(true);
    } finally {
      delete process.env.CONTROL_CENTER_ALERT_EMAILS_ENABLED;
    }
  });

  it("modo governado (somente neste banco descartável): painel exige finance.manage; alertas por área; atos da equipe só do Owner", async () => {
    const { bootstrapPlatformOwner } = await import("../../db/platformAuthority");
    expect(await bootstrapPlatformOwner({ email: users.adminA.email, correlationId: "t-a4sec", acknowledgedAffectedAdmins: ((await bootstrapPlatformOwner({ email: users.adminA.email, correlationId: "t-a4sec", dryRun: true })) as { affected?: unknown[] }).affected?.length ?? 0 })).toMatchObject({ kind: "ok", userId: users.adminA.id });
    const a = await caller("adminA", { ip: "10.4.6.1" });
    const b = await caller("adminB", { ip: "10.4.6.2" });
    await expect(b.controlCenter.dashboard.finance()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(b.controlCenter.dashboard.aiUsage()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await b.controlCenter.alerts.list()).alerts).toHaveLength(0); // sem capacidades ⇒ sem alertas
    await expect(b.controlCenter.alerts.enqueue()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(b.controlCenter.security.staff.resetMfa({ userId: users.adminA.id, reason: "tentativa sintética", currentPassword: PASSWORD })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(b.controlCenter.security.staff.revokeSessions({ userId: users.adminA.id, reason: "tentativa sintética" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await b.controlCenter.security.self.status()).toMatchObject({ mfa: { status: "none" } }); // a própria segurança segue liberada
    expect((await b.controlCenter.security.staff.list()).length).toBeGreaterThanOrEqual(2);

    await a.controlCenter.staff.grant({ userId: users.adminB.id, capability: "licensing.manage", reason: "delegação sintética" });
    const b2 = await caller("adminB", { ip: "10.4.6.3" });
    const licensingTypes = ["license_expiring", "license_without_client", "license_without_active_contract", "client_not_active_with_license"];
    expect((await b2.controlCenter.alerts.list()).alerts.every((x) => licensingTypes.includes(x.type))).toBe(true);
    await a.controlCenter.staff.grant({ userId: users.adminB.id, capability: "finance.manage", reason: "delegação financeira sintética" });
    const b3 = await caller("adminB", { ip: "10.4.6.4" });
    expect((await b3.controlCenter.dashboard.finance()).receivables).toBeTruthy();
    expect((await b3.controlCenter.alerts.list()).alerts.some((x) => x.type === "invoice_overdue")).toBe(true);
    expect(await a.controlCenter.security.staff.revokeSessions({ userId: users.adminB.id, reason: "ato do Owner (sintético)" })).toEqual({ success: true });
  });

  it("cadastros de MFA simultâneos da mesma conta: um único registro; o perdedor recebe erro de estado (nunca 500)", async () => {
    const { startMfaEnrollment, PlatformSecurityError } = await import("../../db/platformSecurity");
    const target = users.tenantUser.id; // função de banco direta: nenhuma regra de papel envolvida aqui
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => startMfaEnrollment(target, "sintetico@teste.local")));
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    for (const r of results) {
      if (r.status === "rejected") expect(r.reason).toBeInstanceOf(PlatformSecurityError);
      if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "INVALID_STATE" });
    }
    expect(Number((await q("SELECT COUNT(*) n FROM platform_user_mfa WHERE user_id = ?", [target]))[0].n)).toBe(1);
    await conn.execute("DELETE FROM platform_user_mfa WHERE user_id = ?", [target]);
  });
});
