/**
 * ADMIN-6 — fechamento pré-comercial do LiciGov Control Center, contra MySQL REAL e DESCARTÁVEL. Só roda com DATABASE_URL.
 * Dados 100% sintéticos: usuários `a6cc-*@teste.local`, órgãos sintéticos 962601–962609 (NUNCA a organização 1), clientes
 * comerciais sem órgão. Nenhuma política real é ligada: enforcement comercial e MFA obrigatório são ligados SÓ neste processo
 * de teste e desligados ao fim. Storage substituído em memória. Para provar o modo governado, os admins PRÉ-EXISTENTES do
 * banco descartável são rebaixados temporariamente e restaurados no afterAll. Rodar com `--no-file-parallelism`.
 *
 *  A2  desafio de login de USO ÚNICO: consumo atômico sob concorrência; sucesso revoga os demais desafios abertos.
 *  A3  limite por conta no BANCO (compartilhado entre instâncias): 10 falhas na janela ⇒ bloqueio; auditoria sem segredo.
 *  A1  política ligada: cadastro exige autorização de uso único do Owner (conta, tokenVersion, validade, reemissão);
 *      reautenticação recente; regeneração de códigos; recuperação por CLI (redefinição governada).
 *  A4  registro v1 do ADMIN-4 (códigos SHA-256) segue válido e é recifrado para v2 no primeiro uso.
 *  A7  rotas legadas por capacidade no modo governado; revalidação da autoridade DENTRO da transação (rebaixamento e
 *      revogação concorrentes).
 *  B   Contratação Direta × Contratos nas 9 combinações (ativa / não contratada / suspensa) com enforcement ligado.
 *  D   contrato comercial encerrado (data gravada; sem reforço; sem competência posterior), número de nota normalizado e
 *      reuso de número de nota cancelada auditado; documentos da empresa: vigente × anterior, download de arquivado auditado.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

const DB = process.env.DATABASE_URL;
const PASSWORD = "Senha-Sintetica-A6-2026!";
const POLICY_ENV = ["PLATFORM_ADMIN_MFA_REQUIRED", "MODULE_LICENSE_ENFORCEMENT", "MODULE_LICENSE_ENFORCEMENT_ORG_IDS", "CONTROL_CENTER_ALERT_EMAILS_ENABLED"] as const;
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n% sintetico admin-6\n"), Buffer.alloc(256, 0x20)]);
const b64 = (b: Buffer) => b.toString("base64");
const ORGS = Array.from({ length: 9 }, (_, i) => 962601 + i);

vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string) => ({ key, url: `mem://${key}` }),
  storageDelete: async () => undefined,
  storageObjectStatus: async () => "exists",
  storageSignedUrl: async (key: string) => ({ url: `mem://signed/${key}` }),
}));

type Tag = "adminA" | "adminB" | "adminC" | "adminD" | "lockee" | "racer" | "legacy" | "operator" | "manager";
const ADMIN_TAGS: Tag[] = ["adminA", "adminB", "adminC", "adminD", "lockee", "racer", "legacy"];
const ORG_TABLES: Array<[string, string]> = [
  ["contract_workspaces", "organization_id"], ["contract_ws_documents", "organization_id"], ["institutional_decisions", "organization_id"],
  ["process_timeline", "organization_id"], ["proposal_collections", "organization_id"], ["required_documents", "organization_id"],
  ["direct_procurement_procedures", "organization_id"], ["direct_procurement_workspaces", "organization_id"], ["idempotency_keys", "organizationId"],
  ["licensed_module_events", "organization_id"], ["licensed_modules", "organization_id"], ["operational_events", "organization_id"],
  ["operational_timeline", "organization_id"], ["operation_records", "organization_id"],
];

describe.skipIf(!DB)("ADMIN-6 — fechamento pré-comercial do Control Center (MySQL real, descartável)", { timeout: 240000 }, () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const users = {} as Record<Tag, { id: number; openId: string; email: string; role: "user" | "admin" }>;
  let preexistingAdmins: number[] = [];
  const clientIds: number[] = [];
  const savedEnv: Partial<Record<(typeof POLICY_ENV)[number], string | undefined>> = {};
  let org1Before: Record<string, number> = {};

  const q = async (sql: string, p: unknown[] = []) => (await conn.execute<mysql.RowDataPacket[]>(sql, p))[0];
  const key = (tag: string) => `a6cc-${tag}-${stamp}-${Math.random().toString(36).slice(2, 10)}`;
  const tokenVersion = async (tag: Tag) => Number((await q("SELECT tokenVersion FROM users WHERE id = ?", [users[tag].id]))[0].tokenVersion);
  const auditsFor = async (operation: string, target: Tag) =>
    q("SELECT details FROM audit_logs WHERE targetUserId = ? AND details LIKE ?", [users[target].id, `%"operation":"${operation}"%`]);

  async function org1Snapshot(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const [t, col] of [...ORG_TABLES, ["organization_members", "organizationId"]] as Array<[string, string]>) {
      out[t] = Number((await q(`SELECT COUNT(*) n FROM \`${t}\` WHERE \`${col}\` = 1`))[0].n);
    }
    return out;
  }

  async function cleanupOrgs() {
    for (const org of ORGS) {
      for (const [t, col] of ORG_TABLES) await conn.query(`DELETE FROM \`${t}\` WHERE \`${col}\` = ?`, [org]).catch(() => {});
      await conn.query("DELETE FROM organization_members WHERE organizationId = ?", [org]).catch(() => {});
    }
  }

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    for (const k of POLICY_ENV) { savedEnv[k] = process.env[k]; delete process.env[k]; }
    const [admins] = await conn.query<mysql.RowDataPacket[]>("SELECT id FROM users WHERE role = 'admin'");
    preexistingAdmins = admins.map((r) => Number(r.id));
    if (preexistingAdmins.length) {
      await conn.query(`UPDATE users SET role = 'user' WHERE id IN (${preexistingAdmins.map(() => "?").join(",")})`, preexistingAdmins);
    }
    const [grants] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM platform_capability_grants WHERE active_key IS NOT NULL");
    expect(Number(grants[0].n)).toBe(0); // banco descartável começa em modo de transição
    expect(ORGS).not.toContain(1);
    org1Before = await org1Snapshot();
    await cleanupOrgs();
    for (const org of ORGS) {
      await conn.query("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [org, `Órgão SINTÉTICO ADMIN-6 ${org}`, `a6cc-${org}`]);
    }
    const { hashPassword } = await import("../../services/passwordSecurity");
    const hash = await hashPassword(PASSWORD);
    for (const tag of [...ADMIN_TAGS, "operator", "manager"] as Tag[]) {
      const role = ADMIN_TAGS.includes(tag) ? "admin" : "user";
      const openId = `a6cc-${tag}-${stamp}`;
      const email = `a6cc-${tag.toLowerCase()}-${stamp}@teste.local`;
      const [r] = await conn.execute<mysql.ResultSetHeader>(
        "INSERT INTO users (openId, name, email, role, passwordHash) VALUES (?, ?, ?, ?, ?)", [openId, `Sintético ${tag}`, email, role, hash]);
      users[tag] = { id: r.insertId, openId, email, role };
    }
    for (const org of ORGS) {
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'operator', 1)", [org, users.operator.id]);
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1)", [org, users.manager.id]);
    }
  }, 120_000);

  afterAll(async () => {
    vi.useRealTimers();
    for (const k of POLICY_ENV) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
    if (!conn) return;
    const del = async (sql: string, p: unknown[]) => { await conn.execute(sql, p).catch(() => {}); };
    const ids = Object.values(users).map((u) => u.id);
    const ph = (a: unknown[]) => a.map(() => "?").join(",");
    await cleanupOrgs();
    await conn.query(`DELETE FROM organizations WHERE id IN (${ph(ORGS)})`, ORGS).catch(() => {});
    await del(`DELETE FROM platform_user_mfa WHERE user_id IN (${ph(ids)})`, ids);
    await del(`DELETE FROM platform_security_tickets WHERE user_id IN (${ph(ids)})`, ids);
    await del(`DELETE FROM platform_capability_grants WHERE user_id IN (${ph(ids)})`, ids);
    if (clientIds.length) {
      for (const t of ["commercial_receipts", "commercial_invoices", "commercial_commitment_movements", "commercial_commitments", "commercial_files", "commercial_contracts"]) {
        await del(`DELETE FROM ${t} WHERE client_id IN (${ph(clientIds)})`, clientIds);
      }
    }
    await del(`DELETE FROM commercial_clients WHERE created_by_user_id IN (${ph(ids)})`, ids);
    await del(`DELETE FROM company_documents WHERE uploadedBy IN (${ph(ids)})`, ids);
    await del(`DELETE FROM audit_logs WHERE adminId IN (${ph(ids)}) OR targetUserId IN (${ph(ids)})`, [...ids, ...ids]);
    await del(`DELETE FROM users WHERE id IN (${ph(ids)})`, ids);
    if (preexistingAdmins.length) await conn.query(`UPDATE users SET role = 'admin' WHERE id IN (${ph(preexistingAdmins)})`, preexistingAdmins);
    await conn.end();
  }, 120_000);

  type Jar = Array<{ name: string; value: string }>;
  async function makeCaller(tag: Tag | null, opts: { ip?: string; amr?: "pwd" | "mfa"; org?: number } = {}) {
    const { appRouter } = await import("../../routers");
    const jar: Jar = [];
    const u = tag ? users[tag] : null;
    const caller = appRouter.createCaller({
      user: u ? { id: u.id, openId: u.openId, role: u.role, name: `Sintético ${tag}`, email: u.email } : null,
      sessionAmr: u ? (opts.amr ?? "pwd") : undefined,
      req: { headers: opts.org ? { "x-organization-id": String(opts.org) } : {}, ip: opts.ip ?? "127.0.0.1", protocol: "http" },
      res: { cookie: (name: string, value: string) => { jar.push({ name, value }); }, clearCookie: () => undefined, setHeader: () => undefined },
      correlationId: `a6cc-${Math.random().toString(36).slice(2, 10)}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
    return [caller, jar] as const;
  }
  const caller = async (tag: Tag | null, opts?: { ip?: string; amr?: "pwd" | "mfa"; org?: number }) => (await makeCaller(tag, opts))[0];

  /** Cadastra e confirma o MFA pela própria tela (senha atual + código do aplicativo). */
  async function enroll(tag: Tag, grantCode?: string) {
    const { base32Decode, totpAt } = await import("../../domain/platformMfa");
    const c = await caller(tag, { ip: `10.6.0.${ADMIN_TAGS.indexOf(tag) + 1}` });
    const enr = await c.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD, ...(grantCode ? { grantCode } : {}) });
    const secret = base32Decode(enr.secret)!;
    const { recoveryCodes } = await c.controlCenter.security.self.mfa.confirm({ code: totpAt(secret, Date.now()) });
    return { secret, recoveryCodes };
  }
  async function loginChallenge(tag: Tag, ip: string): Promise<string> {
    const anon = await caller(null, { ip });
    const r = (await anon.auth.login({ email: users[tag].email, password: PASSWORD })) as { mfaRequired?: boolean; challenge: string };
    expect(r.mfaRequired).toBe(true);
    return r.challenge;
  }

  // ─── Frente A ────────────────────────────────────────────────────────────────────────────────────────────────────

  describe("A — MFA da equipe da plataforma", () => {
    let rcA: string[] = [];

    it("A2 — desafio de USO ÚNICO: duas verificações simultâneas do MESMO desafio ⇒ exatamente uma sessão; sucesso revoga os demais desafios", async () => {
      rcA = (await enroll("adminA")).recoveryCodes;
      const c1 = await loginChallenge("adminA", "10.6.1.1");
      const c2 = await loginChallenge("adminA", "10.6.1.2");
      const [x, y] = [await caller(null, { ip: "10.6.1.3" }), await caller(null, { ip: "10.6.1.4" })];
      const results = await Promise.allSettled([
        x.auth.verifyMfa({ challenge: c1, code: rcA[0] }),
        y.auth.verifyMfa({ challenge: c1, code: rcA[1] }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(rejected.reason).toMatchObject({ code: "UNAUTHORIZED" });
      const a = await caller("adminA", { amr: "mfa" });
      expect((await a.controlCenter.security.self.status()).mfa.recoveryCodesRemaining).toBe(9); // só UM código consumido
      // c2 foi emitido antes do sucesso de c1 ⇒ revogado: nem um código válido o reabre (e o código não é consumido).
      await expect((await caller(null, { ip: "10.6.1.5" })).auth.verifyMfa({ challenge: c2, code: rcA[2] })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      expect((await a.controlCenter.security.self.status()).mfa.recoveryCodesRemaining).toBe(9);
      const tickets = await q("SELECT consumed_at, revoked_at FROM platform_security_tickets WHERE user_id = ? AND purpose = 'mfa_login' ORDER BY id", [users.adminA.id]);
      expect(tickets).toHaveLength(2);
      expect(tickets[0].consumed_at).not.toBeNull();
      expect(tickets[1].revoked_at).not.toBeNull();
      // O banco guarda só o hash do identificador do desafio (nunca o JWT nem o código).
      const raw = JSON.stringify(await q("SELECT * FROM platform_security_tickets WHERE user_id = ?", [users.adminA.id]));
      expect(raw).not.toContain(c1);
      expect(raw).not.toContain(rcA[0]);
    });

    it("A3 — limite por CONTA no banco (vale entre instâncias): 5 falhas revogam o desafio; 10 na janela bloqueiam a conta mesmo com código válido", async () => {
      const { recoveryCodes } = await enroll("lockee");
      const { issueMfaLoginChallenge, verifyMfaLoginChallenge, MFA_ACCOUNT_MAX_FAILURES, MFA_LOGIN_MAX_ATTEMPTS_PER_CHALLENGE } = await import("../../db/platformSecurity");
      expect([MFA_LOGIN_MAX_ATTEMPTS_PER_CHALLENGE, MFA_ACCOUNT_MAX_FAILURES]).toEqual([5, 10]);
      const tv = await tokenVersion("lockee");
      const verify = async (challengeId: string, code: string) =>
        verifyMfaLoginChallenge({ userId: users.lockee.id, tokenVersion: tv, challengeId, correlationId: `a6cc-${stamp}-lock` }, code, Date.now());
      const ch1 = (await issueMfaLoginChallenge(users.lockee.id, tv, undefined, Date.now())).challengeId;
      for (let i = 0; i < 5; i++) expect(await verify(ch1, "ZZZZ-ZZZZ")).toEqual({ ok: false, reason: "code" });
      expect(await verify(ch1, recoveryCodes[0])).toEqual({ ok: false, reason: "challenge" }); // desafio revogado
      const ch2 = (await issueMfaLoginChallenge(users.lockee.id, tv, undefined, Date.now())).challengeId; // "outra instância"
      for (let i = 0; i < 4; i++) expect(await verify(ch2, "ZZZZ-ZZZZ")).toEqual({ ok: false, reason: "code" });
      expect(await verify(ch2, "ZZZZ-ZZZZ")).toEqual({ ok: false, reason: "locked" }); // 10ª falha
      const ch3 = (await issueMfaLoginChallenge(users.lockee.id, tv, undefined, Date.now())).challengeId;
      expect(await verify(ch3, recoveryCodes[0])).toEqual({ ok: false, reason: "locked" }); // código válido não passa
      // Pelo login real: mensagem neutra de limite.
      const challenge = await loginChallenge("lockee", "10.6.2.1");
      await expect((await caller(null, { ip: "10.6.2.2" })).auth.verifyMfa({ challenge, code: recoveryCodes[0] })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
      const stored = (await q("SELECT recovery_codes FROM platform_user_mfa WHERE user_id = ?", [users.lockee.id]))[0].recovery_codes;
      const codes = (typeof stored === "string" ? JSON.parse(stored) : stored) as Array<{ usedAt: string | null }>;
      expect(codes.filter((c) => c.usedAt === null)).toHaveLength(10); // nenhum código consumido durante o bloqueio
      // Auditoria minimizada: falhas e bloqueio registrados, nunca o código digitado.
      const failed = await auditsFor("platform_mfa_login_failed", "lockee");
      expect(failed).toHaveLength(10);
      expect(await auditsFor("platform_mfa_account_locked", "lockee")).toHaveLength(1);
      expect(JSON.stringify(failed)).not.toContain("ZZZZ");
    });

    it("A3 — limite por conta sob CONCORRÊNCIA: 14 desafios simultâneos com código errado não passam de 10 falhas na janela", async () => {
      await enroll("racer");
      const { issueMfaLoginChallenge, verifyMfaLoginChallenge, MFA_ACCOUNT_MAX_FAILURES } = await import("../../db/platformSecurity");
      const tv = await tokenVersion("racer");
      const ids: string[] = [];
      for (let i = 0; i < 14; i++) ids.push((await issueMfaLoginChallenge(users.racer.id, tv, undefined, Date.now())).challengeId);
      const results = await Promise.all(ids.map((challengeId) => verifyMfaLoginChallenge(
        { userId: users.racer.id, tokenVersion: tv, challengeId, correlationId: `a6cc-${stamp}-race` }, "ZZZZ-ZZZZ", Date.now(),
      )));
      expect(results.every((r) => !r.ok)).toBe(true);
      const [{ n }] = await q("SELECT COALESCE(SUM(attempts), 0) n FROM platform_security_tickets WHERE user_id = ? AND purpose = 'mfa_login'", [users.racer.id]);
      expect(Number(n)).toBe(MFA_ACCOUNT_MAX_FAILURES); // antes da correção: 14 (todas liam a soma antes da trava)
      expect(results.filter((r) => !r.ok && r.reason === "code")).toHaveLength(MFA_ACCOUNT_MAX_FAILURES - 1);
      expect(results.filter((r) => !r.ok && r.reason === "locked")).toHaveLength(14 - (MFA_ACCOUNT_MAX_FAILURES - 1));
      expect(await auditsFor("platform_mfa_login_failed", "racer")).toHaveLength(MFA_ACCOUNT_MAX_FAILURES);
      expect(await auditsFor("platform_mfa_account_locked", "racer")).toHaveLength(1);
    });

    it("A4 — registro v1 do ADMIN-4 (sem AAD, códigos SHA-256) segue válido e é recifrado para v2 no primeiro uso", async () => {
      const { createCipheriv, randomBytes } = await import("node:crypto");
      const { AUTH_CONFIG } = await import("../../config/auth");
      const { deriveMfaKey } = await import("../../services/security/platformMfaCrypto");
      const { generateTotpSecret, generateRecoveryCodes, hashRecoveryCode, normalizeRecoveryCode, totpAt } = await import("../../domain/platformMfa");
      const { issueMfaLoginChallenge, verifyMfaLoginChallenge } = await import("../../db/platformSecurity");
      const secret = generateTotpSecret();
      const iv = randomBytes(12);
      const cph = createCipheriv("aes-256-gcm", deriveMfaKey(AUTH_CONFIG.cookieSecret), iv);
      const ct = Buffer.concat([cph.update(secret), cph.final()]);
      const v1 = ["v1", iv.toString("base64url"), cph.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
      const codes = generateRecoveryCodes(3);
      await conn.execute(
        "INSERT INTO platform_user_mfa (user_id, status, secret_ciphertext, key_version, recovery_codes, enabled_at) VALUES (?, 'active', ?, 1, ?, NOW(3))",
        [users.legacy.id, v1, JSON.stringify(codes.map((c) => ({ hash: hashRecoveryCode(normalizeRecoveryCode(c)!), usedAt: null })))],
      );
      const tv = await tokenVersion("legacy");
      const ch = (await issueMfaLoginChallenge(users.legacy.id, tv, undefined, Date.now())).challengeId;
      expect(await verifyMfaLoginChallenge({ userId: users.legacy.id, tokenVersion: tv, challengeId: ch }, totpAt(secret, Date.now()), Date.now()))
        .toMatchObject({ ok: true, method: "totp" });
      const [row] = await q("SELECT secret_ciphertext, key_version FROM platform_user_mfa WHERE user_id = ?", [users.legacy.id]);
      expect(String(row.secret_ciphertext)).toMatch(/^v2\./);
      expect(Number(row.key_version)).toBe(2);
      const ch2 = (await issueMfaLoginChallenge(users.legacy.id, tv, undefined, Date.now())).challengeId;
      expect(await verifyMfaLoginChallenge({ userId: users.legacy.id, tokenVersion: tv, challengeId: ch2 }, codes[0], Date.now()))
        .toMatchObject({ ok: true, method: "recovery", recoveryCodesRemaining: 2 }); // código legado ainda vale
    });

    it("A1 — política LIGADA: cadastro só com autorização de uso único do Owner (conta, tokenVersion, validade, reemissão); senha sozinha não basta", async () => {
      process.env.PLATFORM_ADMIN_MFA_REQUIRED = "true";
      try {
        const aMfa = await caller("adminA", { amr: "mfa", ip: "10.6.3.1" });
        const cPwd = await caller("adminC", { ip: "10.6.3.2" });
        const dPwd = await caller("adminD", { ip: "10.6.3.3" });
        expect(await cPwd.controlCenter.security.self.status()).toMatchObject({ enrollmentGrantRequired: true, mfa: { status: "none" } });
        await expect(cPwd.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
        expect(await auditsFor("platform_mfa_enrollment_grant_refused", "adminC")).toHaveLength(1);
        // Emissão: reautenticação; nunca para si mesmo pela tela.
        await expect(aMfa.controlCenter.security.staff.issueEnrollmentGrant({ userId: users.adminC.id, reason: "cadastro inicial sintético", currentPassword: "errada" }))
          .rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(await auditsFor("platform_reauth_failed", "adminA")).toHaveLength(1);
        await expect(aMfa.controlCenter.security.staff.issueEnrollmentGrant({ userId: users.adminA.id, reason: "auto-autorização", currentPassword: PASSWORD }))
          .rejects.toMatchObject({ code: "FORBIDDEN" });
        const g1 = await aMfa.controlCenter.security.staff.issueEnrollmentGrant({ userId: users.adminC.id, reason: "cadastro inicial sintético", currentPassword: PASSWORD });
        expect(g1.code).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
        // Só o hash vai ao banco; a auditoria não leva o código.
        expect(JSON.stringify(await q("SELECT * FROM platform_security_tickets WHERE user_id = ?", [users.adminC.id]))).not.toContain(g1.code.replace(/-/g, ""));
        expect(JSON.stringify(await auditsFor("platform_mfa_enrollment_grant_issued", "adminC"))).not.toContain(g1.code);
        expect((await aMfa.controlCenter.security.staff.list()).find((m) => m.userId === users.adminC.id)?.enrollmentGrantOpenUntil).toBeTruthy();
        // Vinculada à conta: outra conta não usa (e não a consome).
        await expect(dPwd.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD, grantCode: g1.code })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
        // Reemissão revoga a anterior.
        const g2 = await aMfa.controlCenter.security.staff.issueEnrollmentGrant({ userId: users.adminC.id, reason: "reemissão sintética", currentPassword: PASSWORD });
        await expect(cPwd.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD, grantCode: g1.code })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
        // Vinculada à tokenVersion: encerrar as sessões da conta invalida a autorização aberta.
        await conn.execute("UPDATE users SET tokenVersion = tokenVersion + 1 WHERE id = ?", [users.adminC.id]);
        await expect(cPwd.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD, grantCode: g2.code })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
        // Senha errada não consome a autorização.
        const g3 = await aMfa.controlCenter.security.staff.issueEnrollmentGrant({ userId: users.adminC.id, reason: "terceira emissão sintética", currentPassword: PASSWORD });
        await expect(cPwd.controlCenter.security.self.mfa.start({ currentPassword: "errada", grantCode: g3.code })).rejects.toMatchObject({ code: "FORBIDDEN" });
        const { recoveryCodes } = await enroll("adminC", g3.code.toLowerCase()); // formato tolerante
        expect(recoveryCodes).toHaveLength(10);
        expect(await auditsFor("platform_mfa_enrollment_grant_used", "adminC")).toHaveLength(1);
        // Uso único: o mesmo código não abre um segundo cadastro (após desativar).
        await (await caller("adminC", { amr: "mfa", ip: "10.6.3.4" })).controlCenter.security.self.mfa.disable({ code: recoveryCodes[0], currentPassword: PASSWORD });
        await expect(cPwd.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD, grantCode: g3.code })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
        // Validade: autorização vencida (emitida há 25 h) é recusada.
        const { issueMfaEnrollmentGrant } = await import("../../db/platformSecurity");
        const old = await issueMfaEnrollmentGrant({ actorUserId: users.adminA.id, correlationId: `a6cc-${stamp}-old` }, users.adminD.id, "emissão antiga sintética", Date.now() - 25 * 3600_000);
        await expect(dPwd.controlCenter.security.self.mfa.start({ currentPassword: PASSWORD, grantCode: old.code })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
        expect(await q("SELECT id FROM platform_user_mfa WHERE user_id = ?", [users.adminD.id])).toHaveLength(0);
      } finally {
        delete process.env.PLATFORM_ADMIN_MFA_REQUIRED;
      }
    });

    it("A1 — regenerar códigos exige senha e um código válido; os anteriores deixam de valer", async () => {
      const aMfa = await caller("adminA", { amr: "mfa", ip: "10.6.4.1" });
      await expect(aMfa.controlCenter.security.self.mfa.regenerateRecoveryCodes({ code: rcA[3], currentPassword: "errada" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(aMfa.controlCenter.security.self.mfa.regenerateRecoveryCodes({ code: "ZZZZ-ZZZZ", currentPassword: PASSWORD })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      const { recoveryCodes } = await aMfa.controlCenter.security.self.mfa.regenerateRecoveryCodes({ code: rcA[3], currentPassword: PASSWORD });
      expect(recoveryCodes).toHaveLength(10);
      expect(await auditsFor("platform_mfa_recovery_codes_regenerated", "adminA")).toHaveLength(1);
      const stored = (await q("SELECT recovery_codes FROM platform_user_mfa WHERE user_id = ?", [users.adminA.id]))[0].recovery_codes;
      const parsed = (typeof stored === "string" ? JSON.parse(stored) : stored) as Array<{ alg?: string; kid?: string }>;
      expect(parsed.every((c) => c.alg === "hmac-sha256" && !!c.kid)).toBe(true);
      const old = await loginChallenge("adminA", "10.6.4.2");
      await expect((await caller(null, { ip: "10.6.4.3" })).auth.verifyMfa({ challenge: old, code: rcA[4] })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      const fresh = await loginChallenge("adminA", "10.6.4.4");
      expect(await (await caller(null, { ip: "10.6.4.5" })).auth.verifyMfa({ challenge: fresh, code: recoveryCodes[0] })).toMatchObject({ success: true, recoveryCodesRemaining: 9 });
      rcA = recoveryCodes.slice(1);
    });

    it("A1 — recuperação por linha de comando: com MFA ativo exige redefinição explícita; audita via=cli; o Owner pode recuperar a própria conta", async () => {
      const { issueMfaEnrollmentGrant } = await import("../../db/platformSecurity");
      const cli = { actorUserId: users.adminA.id, correlationId: `a6cc-${stamp}-cli` };
      await expect(issueMfaEnrollmentGrant(cli, users.adminA.id, "perda do aplicativo (sintético)", Date.now(), { via: "cli" })).rejects.toMatchObject({ code: "INVALID_STATE" });
      const r = await issueMfaEnrollmentGrant(cli, users.adminA.id, "perda do aplicativo (sintético)", Date.now(), { via: "cli", resetExisting: true });
      expect(r.resetPerformed).toBe(true);
      expect(await q("SELECT id FROM platform_user_mfa WHERE user_id = ?", [users.adminA.id])).toHaveLength(0);
      const issued = await auditsFor("platform_mfa_enrollment_grant_issued", "adminA");
      expect(issued.some((x) => String(x.details).includes('"via":"cli"'))).toBe(true);
      expect(await auditsFor("platform_mfa_reset", "adminA")).toHaveLength(1);
      // Sem a política ligada, a senha basta: a autorização segue aberta (visível na equipe) até vencer ou ser usada.
      const { resetRateLimit } = await import("../../services/rateLimiter");
      resetRateLimit(`user:${users.adminA.id}`, "mfaVerify"); // os testes anteriores gastaram o limite desta conta sintética
      rcA = (await enroll("adminA", r.code)).recoveryCodes;
      expect((await q("SELECT consumed_at FROM platform_security_tickets WHERE user_id = ? AND purpose = 'mfa_enrollment' ORDER BY id DESC LIMIT 1", [users.adminA.id]))[0].consumed_at).toBeNull();
    });
  });

  // ─── A7 — modo governado ─────────────────────────────────────────────────────────────────────────────────────────

  describe("A7 — rotas legadas por capacidade e revalidação dentro da transação (modo governado, só neste banco)", () => {
    beforeAll(async () => {
      const { bootstrapPlatformOwner } = await import("../../db/platformAuthority");
      const dry = (await bootstrapPlatformOwner({ email: users.adminA.email, correlationId: `a6cc-${stamp}-boot`, dryRun: true })) as { affected?: unknown[] };
      const r = await bootstrapPlatformOwner({ email: users.adminA.email, correlationId: `a6cc-${stamp}-boot`, acknowledgedAffectedAdmins: dry.affected?.length ?? 0 });
      expect(r).toMatchObject({ kind: "ok", userId: users.adminA.id });
      const owner = await caller("adminA", { amr: "mfa" });
      await owner.controlCenter.staff.grant({ userId: users.adminB.id, capability: "commercial.manage", reason: "área comercial sintética" });
    });

    it("admin SEM a capacidade é recusado nas rotas legadas (API direta); com a capacidade, acessa", async () => {
      const c = await caller("adminC");
      const denied: Array<() => Promise<unknown>> = [
        () => c.featureFlagAdmin.getTenantFlag({ organizationId: ORGS[0], flagName: "FF_DIRECT_CONTRACT_SHADOW" }),
        () => c.featureFlagAdmin.setTenantFlag({ organizationId: ORGS[0], flagName: "FF_DIRECT_CONTRACT_SHADOW", enabled: true, reason: "tentativa sintética", idempotencyKey: key("ff") }),
        () => c.aiUsage.getStats({}),
        () => c.billing.getAllSubscriptions(),
        () => c.organizations.adminList(),
        () => c.deployment.getActiveDeployments(),
        () => c.stability.isStable(),
        () => c.platforms.deleteChecklistStep({ id: 2_000_000_000 } as never), // catálogo GLOBAL: só estratégico
      ];
      for (const call of denied) await expect(call()).rejects.toMatchObject({ code: "FORBIDDEN" });
      const b = await caller("adminB");
      await expect(b.organizations.adminList()).resolves.toBeTruthy(); // comercial lê a lista de órgãos
      await expect(b.aiUsage.getStats({})).rejects.toMatchObject({ code: "FORBIDDEN" }); // custo de IA é do financeiro
      const owner = await caller("adminA", { amr: "mfa" });
      await expect(owner.featureFlagAdmin.getTenantFlag({ organizationId: ORGS[0], flagName: "FF_DIRECT_CONTRACT_SHADOW" })).resolves.toBeTruthy();
    });

    async function heldTx(sql: string, params: unknown[]) {
      const other = await mysql.createConnection(DB!);
      await other.beginTransaction();
      await other.execute(sql, params);
      return other;
    }

    it("rebaixamento CONCORRENTE: a mutação que já passou do middleware falha dentro da transação; nada é gravado", async () => {
      const b = await caller("adminB");
      await b.controlCenter.clients.list(); // aquece o router
      const legalName = `Cliente SINTÉTICO ADMIN-6 rebaixamento ${stamp}`;
      const held = await heldTx("UPDATE users SET role = 'user' WHERE id = ?", [users.adminB.id]);
      let settled = false;
      const p = b.controlCenter.clients.create({ legalName, idempotencyKey: key("cl-demote") }).finally(() => { settled = true; });
      await new Promise((r) => setTimeout(r, 400));
      expect(settled).toBe(false); // aguardando a trava da linha do usuário (FOR SHARE)
      await held.commit();
      await held.end();
      await expect(p).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await q("SELECT id FROM commercial_clients WHERE legal_name = ?", [legalName])).toHaveLength(0);
      await conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", [users.adminB.id]);
    });

    it("revogação CONCORRENTE da capacidade: idem (licença e cliente comercial)", async () => {
      const b = await caller("adminB");
      const legalName = `Cliente SINTÉTICO ADMIN-6 revogação ${stamp}`;
      const held = await heldTx(
        "UPDATE platform_capability_grants SET active_key = NULL, revoked_at = NOW(3), revoked_by_user_id = ? WHERE user_id = ? AND capability = 'commercial.manage' AND active_key IS NOT NULL",
        [users.adminA.id, users.adminB.id],
      );
      let settled = false;
      const p = b.controlCenter.clients.create({ legalName, idempotencyKey: key("cl-revoke") }).finally(() => { settled = true; });
      await new Promise((r) => setTimeout(r, 400));
      expect(settled).toBe(false);
      await held.commit();
      await held.end();
      await expect(p).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await q("SELECT id FROM commercial_clients WHERE legal_name = ?", [legalName])).toHaveLength(0);

      // Licença: o Owner concede licensing.manage; revogada no meio da mutação, nada muda no órgão.
      const owner = await caller("adminA", { amr: "mfa" });
      await owner.controlCenter.staff.grant({ userId: users.adminD.id, capability: "licensing.manage", reason: "licenciamento sintético" });
      const d = await caller("adminD");
      await d.controlCenter.licenses.catalog();
      const before = await q("SELECT COUNT(*) n FROM licensed_module_events WHERE organization_id = ?", [ORGS[8]]);
      const held2 = await heldTx(
        "UPDATE platform_capability_grants SET active_key = NULL, revoked_at = NOW(3), revoked_by_user_id = ? WHERE user_id = ? AND capability = 'licensing.manage' AND active_key IS NOT NULL",
        [users.adminA.id, users.adminD.id],
      );
      const p2 = d.controlCenter.licenses.mutate({ organizationId: ORGS[8], code: "gestao_departamento", action: "grant", validUntil: "2099-12-31", idempotencyKey: key("lic-revoke") });
      await new Promise((r) => setTimeout(r, 400));
      await held2.commit();
      await held2.end();
      await expect(p2).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await q("SELECT COUNT(*) n FROM licensed_module_events WHERE organization_id = ?", [ORGS[8]])).toEqual(before);
    });
  });

  // ─── Frente B ────────────────────────────────────────────────────────────────────────────────────────────────────

  describe("B — Contratação Direta × Contratos com enforcement LIGADO (só nestes órgãos sintéticos)", () => {
    type St = "ativa" | "nao_contratada" | "suspensa";
    const STATES: St[] = ["ativa", "nao_contratada", "suspensa"];
    const combos = STATES.flatMap((direta) => STATES.map((contratos) => ({ direta, contratos })));
    let rk = 0;

    async function setLicense(org: number, code: "contratacao_direta" | "contratos", st: St) {
      if (st === "nao_contratada") return;
      const owner = await caller("adminA", { amr: "mfa" });
      await owner.controlCenter.licenses.mutate({ organizationId: org, code, action: "grant", validUntil: "2099-12-31", idempotencyKey: key(`g-${org}-${code}`) });
      if (st === "suspensa") {
        await owner.controlCenter.licenses.mutate({ organizationId: org, code, action: "suspend", reason: "suspensão sintética", idempotencyKey: key(`s-${org}-${code}`) });
      }
    }
    async function seedDirect(org: number, ratify: boolean): Promise<string> {
      const { createDirectProcurementWorkspace } = await import("../../domain/directProcurementWorkspace");
      const { insertDirectProcurementWorkspace } = await import("../../db/directProcurement");
      const ws = createDirectProcurementWorkspace({
        organizationId: org, processNumber: `A6-${org}-${stamp}-${++rk}`, object: "Aquisição sintética", procurementType: "dispensa",
        startOption: "sem_dfd", responsibleUser: users.manager.id, correlationId: "a6cc-seed",
      });
      await insertDirectProcurementWorkspace(ws);
      if (ratify) {
        // Mecanismo de teste em banco descartável — não é decisão de autoridade real.
        await (await caller("manager", { org })).directProcurement.ratify({
          workspaceId: ws.id, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Cargo sintético", decidedAt: "2026-12-01",
          basisReference: "Despacho sintético", justification: "Registro sintético do smoke ADMIN-6.", evidence: [], expectedRevision: 0, idempotencyKey: key("rat"),
        });
      }
      return ws.id;
    }
    const contracts = async (org: number) => Number((await q("SELECT COUNT(*) n FROM contract_workspaces WHERE organization_id = ?", [org]))[0].n);

    beforeAll(async () => {
      for (const [i, c] of combos.entries()) {
        await setLicense(ORGS[i], "contratacao_direta", c.direta);
        await setLicense(ORGS[i], "contratos", c.contratos);
      }
      process.env.MODULE_LICENSE_ENFORCEMENT = "enforce";
      process.env.MODULE_LICENSE_ENFORCEMENT_ORG_IDS = ORGS.join(",");
    });
    afterAll(() => {
      delete process.env.MODULE_LICENSE_ENFORCEMENT;
      delete process.env.MODULE_LICENSE_ENFORCEMENT_ORG_IDS;
    });

    it.each(combos.map((c, i) => ({ ...c, i })))("Direta $direta × Contratos $contratos", async ({ direta, contratos, i }) => {
      const org = ORGS[i];
      const op = await caller("operator", { org });
      const ratified = await seedDirect(org, true);
      const before = await contracts(org);
      // 1) Contrato derivado da Direta ratificada: basta UMA das licenças ativas.
      const derived = op.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: ratified, contractNumber: `CD-${org}-${stamp}` });
      if (direta === "ativa" || contratos === "ativa") await expect(derived).resolves.toMatchObject({ workspace: { organizationId: org } });
      else await expect(derived).rejects.toMatchObject({ code: "FORBIDDEN" });
      // 2) Contrato avulso (manual): exclusivo do módulo Contratos — a Direta nunca o libera.
      const manual = op.contractWorkspace.createManual({ idempotencyKey: key("man"), contractNumber: `CM-${org}-${stamp}` });
      if (contratos === "ativa") await expect(manual).resolves.toBeTruthy();
      else await expect(manual).rejects.toMatchObject({ code: "FORBIDDEN" });
      // 3) Nova Contratação Direta: exclusiva da Direta.
      const created = op.directProcurement.createProcess({ processNumber: `NP-${org}-${stamp}`, object: "Aquisição sintética nova", procurementType: "dispensa", startOption: "sem_dfd", legalBasis: "Art. 75, II" });
      if (direta === "ativa") await expect(created).resolves.toBeTruthy();
      else await expect(created).rejects.toMatchObject({ code: "FORBIDDEN" });
      const expected = (direta === "ativa" || contratos === "ativa" ? 1 : 0) + (contratos === "ativa" ? 1 : 0);
      expect(await contracts(org)).toBe(before + expected);
    });

    it("só Direta: autorizado pela Direta, o contrato exige Direta EXISTENTE no órgão e RATIFICADA (nunca vira porta para contrato avulso)", async () => {
      const org = ORGS[combos.findIndex((c) => c.direta === "ativa" && c.contratos === "nao_contratada")];
      const foreignOrg = ORGS[combos.findIndex((c) => c.direta === "ativa" && c.contratos === "ativa")];
      const op = await caller("operator", { org });
      const before = await contracts(org);
      const pending = await seedDirect(org, false);
      await expect(op.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: pending, contractNumber: `CD-P-${stamp}` })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(op.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: "nao-existe", contractNumber: `CD-X-${stamp}` })).rejects.toMatchObject({ code: "NOT_FOUND" });
      const foreign = await seedDirect(foreignOrg, true);
      await expect(op.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: foreign, contractNumber: `CD-F-${stamp}` })).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(await contracts(org)).toBe(before);
    });

    it("modo observe: só registra — o caminho \"só pela Direta\" não recusa nada (igual a um órgão sem licença nenhuma)", async () => {
      process.env.MODULE_LICENSE_ENFORCEMENT = "observe";
      try {
        for (const combo of [{ direta: "ativa", contratos: "nao_contratada" }, { direta: "nao_contratada", contratos: "nao_contratada" }]) {
          const org = ORGS[combos.findIndex((c) => c.direta === combo.direta && c.contratos === combo.contratos)];
          const op = await caller("operator", { org });
          const pending = await seedDirect(org, false);
          await expect(op.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: pending, contractNumber: `CD-OBS-${org}-${stamp}` }))
            .resolves.toMatchObject({ workspace: { organizationId: org } });
          await expect(op.contractWorkspace.createManual({ idempotencyKey: key(`man-obs-${org}`), contractNumber: `CM-OBS-${org}-${stamp}` })).resolves.toBeTruthy();
        }
      } finally {
        process.env.MODULE_LICENSE_ENFORCEMENT = "enforce";
      }
    });

    it("enforcement desligado (padrão): nenhuma combinação bloqueia (inativo operacionalmente)", async () => {
      delete process.env.MODULE_LICENSE_ENFORCEMENT;
      const org = ORGS[combos.findIndex((c) => c.direta === "nao_contratada" && c.contratos === "nao_contratada")];
      const op = await caller("operator", { org });
      await expect(op.contractWorkspace.createManual({ idempotencyKey: key("man-off"), contractNumber: `CM-OFF-${stamp}` })).resolves.toBeTruthy();
      process.env.MODULE_LICENSE_ENFORCEMENT = "enforce";
    });
  });

  // ─── Frente D ────────────────────────────────────────────────────────────────────────────────────────────────────

  describe("D — financeiro e documentos da empresa", () => {
    async function activeContract(tag: string) {
      const a = await caller("adminA", { amr: "mfa" });
      const client = (await a.controlCenter.clients.create({ legalName: `Cliente SINTÉTICO ADMIN-6 ${tag} ${stamp}`, idempotencyKey: key(`cl-${tag}`) })).client;
      clientIds.push(client.id);
      const c = (await a.controlCenter.contracts.create({
        clientId: client.id, contractNumber: `A6-${tag}-${stamp}`, object: "Licenciamento sintético", signedOn: "2025-12-20", startsOn: "2026-01-01",
        endsOn: "2027-12-31", totalReais: "120.000,00", monthlyReais: "10.000,00", idempotencyKey: key(`ct-${tag}`),
      })).contract;
      await a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c.id, fileName: "assinado.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: key("sig") });
      await a.controlCenter.contracts.activate({ id: c.id, expectedRowVersion: c.rowVersion });
      const commitmentId = (await a.controlCenter.finance.commitments.create({ contractId: c.id, commitmentNumber: `NE-${tag}`, issuedOn: "2026-01-10", originalReais: "60.000,00", idempotencyKey: key("cm") })).commitmentId;
      return { a, contractId: c.id, commitmentId };
    }
    const invoice = (commitmentId: number, competence: string, invoiceNumber: string) => ({
      commitmentId, competence, invoiceNumber, issuedOn: `${competence}-28`, grossReais: "1.000,00",
      issReais: "", irrfReais: "", inssReais: "", csrfReais: "", otherWithholdingReais: "", idempotencyKey: key("nf"),
    });

    it("D3 — número da nota normalizado (caixa/espaços); reuso do número de nota CANCELADA é permitido, sinalizado e auditado", async () => {
      const { a, commitmentId } = await activeContract("nf");
      const n1 = await a.controlCenter.finance.invoices.create(invoice(commitmentId, "2026-02", `NF ${stamp % 100000}`));
      await expect(a.controlCenter.finance.invoices.create(invoice(commitmentId, "2026-03", ` nf${stamp % 100000} `))).rejects.toMatchObject({ code: "CONFLICT" });
      const [row] = await q("SELECT row_version FROM commercial_invoices WHERE id = ?", [n1.invoiceId]);
      await a.controlCenter.finance.invoices.cancel({ id: n1.invoiceId, reason: "emitida com erro (sintético)", expectedRowVersion: Number(row.row_version) });
      const n2 = await a.controlCenter.finance.invoices.create(invoice(commitmentId, "2026-02", `nf${stamp % 100000}`));
      expect(n2).toMatchObject({ replayed: false, reusedCancelledInvoiceId: n1.invoiceId });
      const audit = await q("SELECT details FROM audit_logs WHERE details LIKE ? AND details LIKE ?", ['%"event":"commercial_invoice_registered"%', `%"invoiceId":${n2.invoiceId}%`]);
      expect(String(audit[0]?.details)).toContain(`"reusesNumberOfCancelledInvoiceId":${n1.invoiceId}`);
      // Legado (auditoria ADMIN-6): nota ativa gravada antes da normalização, com o número como foi digitado ("LEG 123").
      const leg = `${stamp % 100000}`;
      const n3 = await a.controlCenter.finance.invoices.create(invoice(commitmentId, "2026-04", `LEG${leg}`));
      await conn.execute("UPDATE commercial_invoices SET invoice_number = ?, active_invoice_number_key = ? WHERE id = ?", [`LEG ${leg}`, `LEG ${leg}`, n3.invoiceId]);
      await expect(a.controlCenter.finance.invoices.create(invoice(commitmentId, "2026-05", `leg${leg}`))).rejects.toMatchObject({ code: "CONFLICT" });
    });

    it("D4 — contrato encerrado: data de encerramento gravada; sem reforço; nota só até a competência do encerramento", async () => {
      const { a, contractId, commitmentId } = await activeContract("enc");
      const [cur] = await q("SELECT row_version FROM commercial_contracts WHERE id = ?", [contractId]);
      await a.controlCenter.contracts.terminate({ id: contractId, reason: "encerramento sintético", expectedRowVersion: Number(cur.row_version) });
      const [ended] = await q("SELECT status, terminated_on FROM commercial_contracts WHERE id = ?", [contractId]);
      expect(ended.status).toBe("terminated");
      expect(String(ended.terminated_on)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      await expect(a.controlCenter.finance.commitments.adjust({ commitmentId, kind: "reinforcement", amountReais: "1,00", occurredOn: String(ended.terminated_on), idempotencyKey: key("mv") }))
        .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      // Para provar a regra sem depender do relógio, o encerramento é antecipado NESTE banco descartável (só a data).
      await conn.execute("UPDATE commercial_contracts SET terminated_on = '2026-08-15' WHERE id = ?", [contractId]);
      await expect(a.controlCenter.finance.invoices.create(invoice(commitmentId, "2026-10", `NF-POS-${stamp}`)))
        .rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("Contrato encerrado em 2026-08-15") });
      await expect(a.controlCenter.finance.invoices.create(invoice(commitmentId, "2026-07", `NF-ANT-${stamp}`))).resolves.toMatchObject({ replayed: false });
    });

    it("D5 — documentos da empresa: versão vigente × anterior; arquivado identificado; download do arquivado auditado como tal; leitura legada sem chave do storage", async () => {
      const a = await caller("adminA", { amr: "mfa" });
      const type = "certidao_trabalhista" as const;
      const up = async (n: string) => (await a.controlCenter.companyDocuments.upload({ type, name: n, validUntil: "2099-01-31", fileName: "cndt.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: key("cd") })).document;
      const v1 = await up("CNDT sintética 1");
      const v2 = await up("CNDT sintética 2");
      const list = await a.controlCenter.companyDocuments.list({ includeArchived: true });
      expect(list.find((d) => d.id === v2.id)).toMatchObject({ isCurrent: true });
      expect(list.find((d) => d.id === v1.id)).toMatchObject({ isCurrent: false, archivedAt: null });
      await a.controlCenter.companyDocuments.archive({ id: v1.id, reason: "substituída pela nova certidão (sintético)" });
      await a.controlCenter.companyDocuments.downloadUrl({ id: v1.id });
      const audit = await q("SELECT details FROM audit_logs WHERE adminId = ? AND details LIKE ? AND details LIKE ?", [users.adminA.id, '%"event":"company_document_download_issued"%', `%"documentId":${v1.id}%`]);
      expect(String(audit[0]?.details)).toContain('"archived":true');
      const legacy = await a.companyDocuments.listLatest();
      const mine = legacy.find((d) => d.type === type);
      expect(mine).toMatchObject({ id: v2.id, isCurrent: true });
      expect(mine).not.toHaveProperty("fileKey");
      expect(mine).not.toHaveProperty("fileUrl");
      expect((await a.companyDocuments.list()).every((d) => !("fileKey" in d) && !("fileUrl" in d))).toBe(true);
    });
  });

  it("organização 1 intocada (nenhuma escrita deste smoke)", async () => {
    expect(await org1Snapshot()).toEqual(org1Before);
  });
});
