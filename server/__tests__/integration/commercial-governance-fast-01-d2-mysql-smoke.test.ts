/**
 * COMMERCIAL-GOVERNANCE-FAST-01 (D2) — recuperação EXCEPCIONAL de acesso de órgão sem administrador ativo — smoke contra MySQL REAL
 * DESCARTÁVEL (só roda com DATABASE_URL). Tudo SINTÉTICO: usuários `d2gov-*@teste.local`, órgãos 9503xx (nunca a org 1 real), e-mail em
 * FakeEmailProvider (nenhuma mensagem real). Os "dois Owners" são DUAS CONTAS TÉCNICAS de fixture: isto prova o MECANISMO (cadeia,
 * travas, CAS, replay), NUNCA a existência de duas pessoas — evidência `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Rodar com
 * `--no-file-parallelism`.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";

const DB = process.env.DATABASE_URL;
const ORG = {
  happy: 950301, withAdmin: 950302, empty: 950303, inactive: 950304, member: 950305, race: 950306, revoke: 950307, expire: 950308,
  demoted: 950309, other: 950310, lastAdmin: 950311,
};
const PASSWORD = "Senha-Sintetica-D2-2026!";
const REF = "Ofício 123/2026 do Gabinete do Órgão (sintético)";
const WHY = "Órgão sem administrador ativo; pedido formal do órgão registrado (sintético).";

describe.skipIf(!DB)("D2 — recuperação excepcional de acesso (MySQL real, fixtures sintéticas)", { timeout: 180000 }, () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const u = {} as Record<string, { id: number; email: string; role: "user" | "admin" }>;
  const orgIds = Object.values(ORG);
  const email = (tag: string) => `d2gov-${tag}-${stamp}@teste.local`;
  const q = async (sql: string, p: unknown[] = []) => (await conn.execute<mysql.RowDataPacket[]>(sql, p))[0];
  const key = (t: string) => `d2gov-${t}-${stamp}-${Math.random().toString(36).slice(2, 8)}`;

  async function mkUser(tag: string, role: "user" | "admin") {
    const [r] = await conn.execute<mysql.ResultSetHeader>(
      `INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, ?)`, [`d2gov-${tag}-${stamp}`, `Sintético ${tag}`, email(tag), role]);
    u[tag] = { id: r.insertId, email: email(tag), role };
  }
  async function grantOwner(tag: string) {
    await conn.execute(`INSERT INTO platform_capability_grants (user_id, capability, active_key, grant_source, granted_by_user_id, correlation_id) VALUES (?, 'platform.owner', ?, 'cli_bootstrap', ?, 'd2gov-fixture')`,
      [u[tag].id, `${u[tag].id}:platform.owner`, u.ownerA.id]);
  }
  async function revokeOwner(tag: string) {
    await conn.execute(`UPDATE platform_capability_grants SET active_key = NULL WHERE user_id = ? AND capability = 'platform.owner'`, [u[tag].id]);
  }
  async function mkOrg(id: number, opts: { ativo?: boolean; members?: Array<{ tag: string; role: string; ativo: boolean }> } = {}) {
    await conn.execute(`INSERT INTO organizations (id, nome, slug, esfera, ativo) VALUES (?, ?, ?, 'municipal', ?)`,
      [id, `Órgão D2 ${id}`, `d2gov-${id}-${stamp}`, opts.ativo === false ? 0 : 1]);
    for (const m of opts.members ?? []) {
      await conn.execute(`INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, ?)`, [id, u[m.tag].id, m.role, m.ativo ? 1 : 0]);
    }
  }

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    const [g] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM platform_capability_grants WHERE active_key IS NOT NULL");
    expect(Number(g[0].n)).toBe(0); // banco descartável começa sem Owners (modo de transição)
    for (const [tag, role] of [["ownerA", "admin"], ["ownerB", "admin"], ["ownerC", "admin"], ["staff", "admin"], ["tenantUser", "user"],
      ["formerAdmin", "user"], ["operator", "user"], ["admin2", "user"], ["activeAdmin", "user"], ["target", "user"]] as const) await mkUser(tag, role);
    await mkOrg(ORG.happy, { members: [{ tag: "formerAdmin", role: "admin", ativo: false }, { tag: "operator", role: "operator", ativo: true }] });
    await mkOrg(ORG.withAdmin, { members: [{ tag: "activeAdmin", role: "admin", ativo: true }] });
    await mkOrg(ORG.empty);
    await mkOrg(ORG.inactive, { ativo: false, members: [{ tag: "formerAdmin", role: "admin", ativo: false }] });
    await mkOrg(ORG.member, { members: [{ tag: "operator", role: "operator", ativo: true }] });
    for (const id of [ORG.race, ORG.revoke, ORG.expire, ORG.demoted, ORG.other]) {
      await mkOrg(id, { members: [{ tag: "formerAdmin", role: "admin", ativo: false }] });
    }
    await mkOrg(ORG.lastAdmin, { members: [{ tag: "activeAdmin", role: "admin", ativo: true }, { tag: "admin2", role: "admin", ativo: true }] });
  }, 60_000);

  afterAll(async () => {
    if (!conn) return;
    const del = async (sql: string, p: unknown[] = []) => { await conn.execute(sql, p).catch(() => {}); };
    const ph = (a: unknown[]) => a.map(() => "?").join(",");
    const { setDispatcherProviderForTests } = await import("../../services/email/emailDispatcher");
    setDispatcherProviderForTests(null);
    const ids = Object.values(u).map((x) => x.id);
    const extra = await q(`SELECT id FROM users WHERE email LIKE ?`, [`d2gov-%-${stamp}@teste.local`]);
    const allIds = Array.from(new Set([...ids, ...extra.map((r) => Number(r.id))]));
    await del(`DELETE FROM institutional_decisions WHERE organization_id IN (${ph(orgIds)})`, orgIds);
    await del(`DELETE FROM email_outbox WHERE organizationId IN (${ph(orgIds)})`, orgIds);
    await del(`DELETE FROM activity_logs WHERE organizationId IN (${ph(orgIds)})`, orgIds);
    await del(`DELETE FROM institutional_invitations WHERE organizationId IN (${ph(orgIds)})`, orgIds);
    await del(`DELETE FROM organization_members WHERE organizationId IN (${ph(orgIds)})`, orgIds);
    await del(`DELETE FROM organizations WHERE id IN (${ph(orgIds)})`, orgIds);
    await del(`DELETE FROM platform_capability_grants WHERE user_id IN (${ph(allIds)})`, allIds);
    await del(`DELETE FROM audit_logs WHERE adminId IN (${ph(allIds)})`, allIds);
    await del(`DELETE FROM users WHERE id IN (${ph(allIds)})`, allIds);
    await conn.end();
  });

  async function caller(tag: string | null) {
    const { appRouter } = await import("../../routers");
    const x = tag ? u[tag] : null;
    return appRouter.createCaller({
      user: x ? { id: x.id, openId: `d2gov-${tag}-${stamp}`, role: x.role, name: `Sintético ${tag}`, email: x.email } : null,
      sessionAmr: x ? "pwd" : undefined,
      req: { headers: {}, ip: "127.0.0.1", protocol: "http" },
      res: { cookie: () => undefined, clearCookie: () => undefined, setHeader: () => undefined },
      correlationId: `d2gov-${Math.random().toString(36).slice(2, 10)}`,
    } as never);
  }
  const decisions = (org: number) => q(`SELECT revision, outcome, recorded_by_user_id AS rec FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'platform.access_recovery' ORDER BY revision`, [org]);
  const members = (org: number) => q(`SELECT userId, role, ativo FROM organization_members WHERE organizationId = ?`, [org]);
  const base = (org: number, em?: string) => ({ organizationId: org, email: em ?? u.target.email });
  const reqIn = (org: number, extra: Record<string, unknown> = {}) => ({ ...base(org, extra.email as string | undefined), name: "Pessoa Indicada", reference: REF, justification: WHY, idempotencyKey: key("req"), ...extra });
  const confIn = (org: number, extra: Record<string, unknown> = {}) => ({ ...base(org, extra.email as string | undefined), reference: REF, justification: "Conferência sintética de mecanismo da referência informada (fixture de teste).", idempotencyKey: key("conf"), attestIndependentPerson: true as const, ...extra });
  const codeOf = async (p: Promise<unknown>) => { try { await p; return "OK"; } catch (e) { return `${(e as { code?: string }).code}:${(e as Error).message}`; } };

  async function fakeEmail() {
    const { setDispatcherProviderForTests, processOnce } = await import("../../services/email/emailDispatcher");
    const { FakeEmailProvider } = await import("../../services/email/fakeProvider");
    const fake = new FakeEmailProvider();
    setDispatcherProviderForTests(fake);
    return async (to: string) => {
      await processOnce();
      const last = fake.sent.filter((s) => s.to.toLowerCase() === to.toLowerCase()).pop();
      const m = last?.html.match(/token=([A-Za-z0-9_-]+)/);
      if (!m) throw new Error("token não capturado");
      return m[1];
    };
  }

  it("acesso: usuário de órgão, anônimo e conta de plataforma sem Owner NÃO alcançam nenhuma rota; sem Owner ativo nada funciona (fail-closed)", async () => {
    for (const tag of ["tenantUser", null, "staff", "ownerA"]) {
      const c = await caller(tag);
      for (const call of [
        () => c.controlCenter.accessRecovery.status(base(ORG.happy)),
        () => c.controlCenter.accessRecovery.request(reqIn(ORG.happy)),
        () => c.controlCenter.accessRecovery.confirm(confIn(ORG.happy)),
        () => c.controlCenter.accessRecovery.revoke({ ...base(ORG.happy), reference: REF, justification: WHY, idempotencyKey: key("rev") }),
        () => c.controlCenter.accessRecovery.issueInvitation(base(ORG.happy)),
      ]) expect(await codeOf(call())).toMatch(/^(FORBIDDEN|UNAUTHORIZED)/);
    }
    expect(await decisions(ORG.happy)).toHaveLength(0);
  });

  it("um único Owner (sem 2º Owner independente): solicitação é recusada e nada é gravado", async () => {
    await grantOwner("ownerA");
    const a = await caller("ownerA");
    expect(await codeOf(a.controlCenter.accessRecovery.request(reqIn(ORG.happy)))).toContain("ACCESS_RECOVERY_SECOND_OWNER_REQUIRED");
    expect(await decisions(ORG.happy)).toHaveLength(0);
    await grantOwner("ownerB");
  });

  it("negativos de elegibilidade: órgão inexistente/inativo/vazio, administrador ativo, alvo membro ativo, alvo da equipe da plataforma, autoalvo, entrada inválida", async () => {
    const a = await caller("ownerA");
    const t = (p: Promise<unknown>) => codeOf(p);
    expect(await t(a.controlCenter.accessRecovery.request(reqIn(999999)))).toContain("ACCESS_RECOVERY_ORG_NOT_FOUND");
    expect(await t(a.controlCenter.accessRecovery.request(reqIn(ORG.inactive)))).toContain("ACCESS_RECOVERY_ORG_INACTIVE");
    expect(await t(a.controlCenter.accessRecovery.request(reqIn(ORG.empty)))).toContain("ACCESS_RECOVERY_ORG_WITHOUT_MEMBERS");
    expect(await t(a.controlCenter.accessRecovery.request(reqIn(ORG.withAdmin)))).toContain("ACCESS_RECOVERY_ACTIVE_ADMIN_EXISTS");
    expect(await t(a.controlCenter.accessRecovery.request({ ...reqIn(ORG.member), email: u.operator.email }))).toContain("ACCESS_RECOVERY_TARGET_INELIGIBLE");
    expect(await t(a.controlCenter.accessRecovery.request({ ...reqIn(ORG.member), email: u.staff.email }))).toContain("ACCESS_RECOVERY_TARGET_INELIGIBLE");
    expect(await t(a.controlCenter.accessRecovery.request({ ...reqIn(ORG.member), email: u.ownerA.email }))).toContain("ACCESS_RECOVERY_TARGET_INELIGIBLE");
    expect(await t(a.controlCenter.accessRecovery.request({ ...reqIn(ORG.member), email: "nao-e-email" }))).toContain("ACCESS_RECOVERY_INVALID_INPUT");
    expect(await t(a.controlCenter.accessRecovery.request({ ...reqIn(ORG.member), reference: "curta" }))).toMatch(/BAD_REQUEST|INVALID_INPUT/);
    for (const org of [ORG.inactive, ORG.empty, ORG.withAdmin, ORG.member]) expect(await decisions(org)).toHaveLength(0);
  });

  it("fluxo completo: solicita (A) → mesma pessoa não confirma → referência divergente recusada → confirma (B) → convite → aceite sob trava consome a autorização; nenhuma senha/papel além de admin", async () => {
    const getToken = await fakeEmail();
    const a = await caller("ownerA"), b = await caller("ownerB");
    const rk = key("flow-req");
    const first = await a.controlCenter.accessRecovery.request(reqIn(ORG.happy, { idempotencyKey: rk }));
    expect(first).toMatchObject({ revision: 1, state: "requested", replayed: false });
    // replay idempotente: mesma chave + mesmo conteúdo ⇒ mesma decisão; conteúdo divergente ⇒ conflito
    expect(await a.controlCenter.accessRecovery.request(reqIn(ORG.happy, { idempotencyKey: rk }))).toMatchObject({ decisionId: first.decisionId, replayed: true });
    expect(await codeOf(a.controlCenter.accessRecovery.request(reqIn(ORG.happy, { idempotencyKey: rk, justification: `${WHY} divergente` })))).toContain("ACCESS_RECOVERY_CONFLICT");
    // segunda solicitação enquanto há uma pendente ⇒ conflito
    expect(await codeOf(a.controlCenter.accessRecovery.request(reqIn(ORG.happy)))).toContain("ACCESS_RECOVERY_CONFLICT");
    // o solicitante NÃO confirma a si mesmo; sem confirmação não há convite
    expect(await codeOf(a.controlCenter.accessRecovery.confirm(confIn(ORG.happy)))).toContain("ACCESS_RECOVERY_SAME_ACTOR");
    expect(await codeOf(a.controlCenter.accessRecovery.issueInvitation(base(ORG.happy)))).toContain("ACCESS_RECOVERY_NOT_CONFIRMED");
    expect(await codeOf(b.controlCenter.accessRecovery.confirm(confIn(ORG.happy, { reference: "Outro ofício 999/2026 (divergente)" })))).toContain("ACCESS_RECOVERY_REFERENCE_MISMATCH");
    // confirmação: o tRPC exige a atestação literal
    expect(await codeOf((b.controlCenter.accessRecovery.confirm as (i: unknown) => Promise<unknown>)({ ...confIn(ORG.happy), attestIndependentPerson: false }))).toMatch(/BAD_REQUEST/);
    const ck = key("flow-conf");
    const conf = await b.controlCenter.accessRecovery.confirm(confIn(ORG.happy, { idempotencyKey: ck }));
    expect(conf).toMatchObject({ revision: 2, state: "confirmed", replayed: false });
    expect(await b.controlCenter.accessRecovery.confirm(confIn(ORG.happy, { idempotencyKey: ck }))).toMatchObject({ decisionId: conf.decisionId, replayed: true });

    const status = await a.controlCenter.accessRecovery.status(base(ORG.happy));
    expect(status).toMatchObject({ state: "confirmed", eligibility: null });

    const inv = await a.controlCenter.accessRecovery.issueInvitation(base(ORG.happy));
    const [row] = await q(`SELECT role, status, createdByUserId FROM institutional_invitations WHERE id = ?`, [inv.invitationId]);
    expect(row).toMatchObject({ role: "admin", status: "pending", createdByUserId: u.ownerA.id });
    const token = await getToken(u.target.email);

    const targetCaller = await caller("target");
    const accepted = await targetCaller.invitations.acceptExisting({ token });
    expect(accepted.organizationId).toBe(ORG.happy);
    const mem = await members(ORG.happy);
    const created = mem.find((m) => m.role === "admin" && m.ativo === 1);
    expect(created).toMatchObject({ userId: u.target.id });
    expect(mem.filter((m) => m.role === "owner")).toHaveLength(0); // nunca concede owner
    expect(mem.find((m) => m.userId === u.formerAdmin.id)).toMatchObject({ ativo: 0 }); // não reativa ninguém por conta própria
    expect((await q(`SELECT role FROM users WHERE id = ?`, [u.target.id]))[0].role).toBe("user"); // conta comum, não da plataforma
    const chain = await decisions(ORG.happy);
    expect(chain.map((d) => d.outcome)).toEqual(["solicitada", "confirmada", "executada"]);
    expect(chain.map((d) => d.rec)).toEqual([u.ownerA.id, u.ownerB.id, u.target.id]);
    // auditoria persistida (solicitante e confirmador distintos) e rastros no órgão
    const ops = await q(`SELECT adminId, details FROM audit_logs WHERE adminId IN (?, ?)`, [u.ownerA.id, u.ownerB.id]);
    expect(ops.map((r) => JSON.parse(String(r.details)).operation).sort()).toEqual(["tenant.access_recovery.confirm", "tenant.access_recovery.invite", "tenant.access_recovery.request"]);
    expect(new Set(ops.map((r) => r.adminId)).size).toBe(2);
    expect((await q(`SELECT 1 FROM activity_logs WHERE organizationId = ? AND action = 'tenant.access_recovery.completed'`, [ORG.happy])).length).toBe(1);
    // replay do aceite e nova solicitação depois de restabelecido: recusados
    expect(await codeOf(targetCaller.invitations.acceptExisting({ token }))).toMatch(/CONFLICT|BAD_REQUEST|NOT_FOUND|FORBIDDEN/);
    expect(await codeOf(a.controlCenter.accessRecovery.request(reqIn(ORG.happy, { email: email("outro-alvo") })))).toContain("ACCESS_RECOVERY_ACTIVE_ADMIN_EXISTS");
    expect(await codeOf(a.controlCenter.accessRecovery.issueInvitation(base(ORG.happy)))).toMatch(/ACCESS_RECOVERY_(ACTIVE_ADMIN_EXISTS|ALREADY_EXECUTED)/);
  });

  it("isolamento: a recuperação de um órgão não cria vínculo nem decisão em outro", async () => {
    expect(await members(ORG.other)).toHaveLength(1);
    expect(await decisions(ORG.other)).toHaveLength(0);
    expect((await q(`SELECT COUNT(*) n FROM organization_members WHERE userId IN (SELECT id FROM users WHERE email = ?)`, [u.target.email]))[0].n).toBe(1);
  });

  it("revogação: depois de confirmada, revogar impede convite novo E o aceite do convite já emitido (nenhum vínculo é criado)", async () => {
    const getToken = await fakeEmail();
    const g = email("ghost-rev");
    const a = await caller("ownerA"), b = await caller("ownerB");
    await a.controlCenter.accessRecovery.request(reqIn(ORG.revoke, { email: g }));
    await b.controlCenter.accessRecovery.confirm(confIn(ORG.revoke, { email: g }));
    await a.controlCenter.accessRecovery.issueInvitation(base(ORG.revoke, g));
    const token = await getToken(g);
    await b.controlCenter.accessRecovery.revoke({ ...base(ORG.revoke, g), reference: REF, justification: "Pedido retirado pelo órgão (sintético).", idempotencyKey: key("revoke") });
    expect(await codeOf(a.controlCenter.accessRecovery.issueInvitation(base(ORG.revoke, g)))).toContain("ACCESS_RECOVERY_REVOKED");
    const { appRouter } = await import("../../routers");
    const pub = appRouter.createCaller({ user: null, req: { headers: {}, ip: "127.0.0.1" }, res: { cookie: () => undefined, clearCookie: () => undefined }, correlationId: "d2gov-revoked" } as never);
    expect(await codeOf(pub.invitations.accept({ token, name: "Pessoa Indicada", password: PASSWORD }))).toMatch(/^FORBIDDEN/);
    expect((await members(ORG.revoke)).filter((m) => m.ativo === 1)).toHaveLength(0);
    expect((await decisions(ORG.revoke)).map((d) => d.outcome)).toEqual(["solicitada", "confirmada", "revogada"]);
  });

  it("confirmação vencida não vale (nem para convite nem para aceite)", async () => {
    const { requestAccessRecovery, confirmAccessRecovery } = await import("../../services/tenantAccessRecoveryService");
    const actor = (id: number) => ({ actorUserId: id, correlationId: "d2gov-exp", requiredAuthorities: [{ kind: "strategic" as const }] });
    const old = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    await requestAccessRecovery(actor(u.ownerA.id), { ...reqIn(ORG.expire), now: old } as never);
    await confirmAccessRecovery(actor(u.ownerB.id), { ...confIn(ORG.expire), now: old } as never);
    const a = await caller("ownerA");
    expect((await a.controlCenter.accessRecovery.status(base(ORG.expire))).state).toBe("expired");
    expect(await codeOf(a.controlCenter.accessRecovery.issueInvitation(base(ORG.expire)))).toContain("ACCESS_RECOVERY_CONFIRMATION_EXPIRED");
  });

  it("perda da condição de Owner entre as etapas invalida a cadeia (Owner rebaixado não emite convite)", async () => {
    const a = await caller("ownerA"), b = await caller("ownerB");
    await grantOwner("ownerC");
    await a.controlCenter.accessRecovery.request(reqIn(ORG.demoted));
    await b.controlCenter.accessRecovery.confirm(confIn(ORG.demoted));
    await revokeOwner("ownerB"); // quem confirmou deixou de ser Owner
    expect(await codeOf(a.controlCenter.accessRecovery.issueInvitation(base(ORG.demoted)))).toContain("ACCESS_RECOVERY_OWNER_REQUIRED");
    expect(await codeOf(b.controlCenter.accessRecovery.revoke({ ...base(ORG.demoted), reference: REF, justification: WHY, idempotencyKey: key("rev") }))).toMatch(/FORBIDDEN/);
    await grantOwner("ownerB"); // restaura para os testes seguintes (nova linha; a revogada permanece como histórico)
  });

  it("concorrência: confirmações simultâneas de dois Owners ⇒ exatamente uma confirmação; solicitações simultâneas ⇒ uma cadeia", async () => {
    const a = await caller("ownerA"), b = await caller("ownerB"), c = await caller("ownerC");
    const reqs = await Promise.all([
      a.controlCenter.accessRecovery.request(reqIn(ORG.race)).then(() => "ok", (e) => String(e.message)),
      b.controlCenter.accessRecovery.request(reqIn(ORG.race, { idempotencyKey: key("req2") })).then(() => "ok", (e) => String(e.message)),
    ]);
    expect(reqs.filter((r) => r === "ok")).toHaveLength(1);
    expect(await decisions(ORG.race)).toHaveLength(1);
    const requester = Number((await decisions(ORG.race))[0].rec);
    const others = [a, b, c].filter((_, i) => [u.ownerA.id, u.ownerB.id, u.ownerC.id][i] !== requester);
    const confs = await Promise.all(others.map((x) => x.controlCenter.accessRecovery.confirm(confIn(ORG.race)).then(() => "ok", (e) => String(e.message))));
    expect(confs.filter((r) => r === "ok")).toHaveLength(1);
    expect((await decisions(ORG.race)).map((d) => d.outcome)).toEqual(["solicitada", "confirmada"]);
  });

  it("corrida aceite × revogação: nunca coexistem vínculo criado e autorização revogada; aparecimento de administrador ativo antes do aceite recusa o aceite", async () => {
    // (a) administrador ativo aparece entre a confirmação e o aceite
    const getToken = await fakeEmail();
    const a = await caller("ownerA"), b = await caller("ownerB");
    await mkOrg(950312, { members: [{ tag: "formerAdmin", role: "admin", ativo: false }] });
    orgIds.push(950312);
    const g1 = email("ghost-race1"), g2 = email("ghost-race2");
    await a.controlCenter.accessRecovery.request(reqIn(950312, { email: g1 }));
    await b.controlCenter.accessRecovery.confirm(confIn(950312, { email: g1 }));
    await a.controlCenter.accessRecovery.issueInvitation(base(950312, g1));
    const token = await getToken(g1);
    await conn.execute(`UPDATE organization_members SET ativo = 1 WHERE organizationId = ? AND userId = ?`, [950312, u.formerAdmin.id]); // alguém legítimo reativa o admin
    const { appRouter } = await import("../../routers");
    const pub = appRouter.createCaller({ user: null, req: { headers: {}, ip: "127.0.0.1" }, res: { cookie: () => undefined, clearCookie: () => undefined }, correlationId: "d2gov-race" } as never);
    expect(await codeOf(pub.invitations.accept({ token, name: "Pessoa Indicada", password: PASSWORD }))).toMatch(/^FORBIDDEN/);
    expect((await members(950312)).filter((m) => m.role === "admin" && m.ativo === 1)).toHaveLength(1); // só o reativado
    expect((await decisions(950312)).map((d) => d.outcome)).toEqual(["solicitada", "confirmada"]);

    // (b) aceite × revogação simultâneos em outro órgão
    await mkOrg(950313, { members: [{ tag: "formerAdmin", role: "admin", ativo: false }] });
    orgIds.push(950313);
    await a.controlCenter.accessRecovery.request(reqIn(950313, { email: g2 }));
    await b.controlCenter.accessRecovery.confirm(confIn(950313, { email: g2 }));
    await a.controlCenter.accessRecovery.issueInvitation(base(950313, g2));
    const token2 = await getToken(g2);
    const [acc, rev] = await Promise.all([
      pub.invitations.accept({ token: token2, name: "Pessoa Indicada", password: PASSWORD }).then(() => "accepted", () => "refused"),
      b.controlCenter.accessRecovery.revoke({ ...base(950313, g2), reference: REF, justification: "Revogação simultânea ao aceite (sintético).", idempotencyKey: key("rev") }).then(() => "revoked", () => "refused"),
    ]);
    const outcomes = (await decisions(950313)).map((d) => d.outcome);
    const adminsNow = (await members(950313)).filter((m) => m.role === "admin" && m.ativo === 1).length;
    if (acc === "accepted") { expect(rev).toBe("refused"); expect(outcomes).toEqual(["solicitada", "confirmada", "executada"]); expect(adminsNow).toBe(1); }
    else { expect(rev).toBe("revoked"); expect(outcomes).toEqual(["solicitada", "confirmada", "revogada"]); expect(adminsNow).toBe(0); }
  });

  it("caminho normal preservado: convite de administrador REAL do órgão continua válido; plataforma sem vínculo não convida admin fora da recuperação", async () => {
    const { createInvitation } = await import("../../services/invitationService");
    await expect(createInvitation({ organizationId: ORG.member, email: email("sem-cadeia"), role: "admin", createdByUserId: u.ownerA.id, correlationId: "d2gov-neg" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createInvitation({ organizationId: ORG.member, email: email("sem-cadeia"), role: "admin", createdByUserId: u.ownerA.id, correlationId: "d2gov-neg", accessRecovery: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createInvitation({ organizationId: ORG.withAdmin, email: email("ok"), role: "operator", createdByUserId: u.activeAdmin.id, correlationId: "d2gov-ok" })).resolves.toMatchObject({ role: "operator" });
  });

  it("aceite com conta NOVA: recuperação concluída consome a autorização (executada) e cria só o vínculo `admin`", async () => {
    const getToken = await fakeEmail();
    const g = email("ghost-new");
    const a = await caller("ownerA"), b = await caller("ownerB");
    await mkOrg(950314, { members: [{ tag: "formerAdmin", role: "admin", ativo: false }] });
    orgIds.push(950314);
    await a.controlCenter.accessRecovery.request(reqIn(950314, { email: g }));
    await b.controlCenter.accessRecovery.confirm(confIn(950314, { email: g }));
    await b.controlCenter.accessRecovery.issueInvitation(base(950314, g)); // o confirmador também pode emitir
    const token = await getToken(g);
    const { appRouter } = await import("../../routers");
    const pub = appRouter.createCaller({ user: null, req: { headers: {}, ip: "127.0.0.1" }, res: { cookie: () => undefined, clearCookie: () => undefined }, correlationId: "d2gov-new" } as never);
    await pub.invitations.accept({ token, name: "Pessoa Nova", password: PASSWORD });
    expect((await decisions(950314)).map((d) => d.outcome)).toEqual(["solicitada", "confirmada", "executada"]);
    const created = (await members(950314)).filter((m) => m.ativo === 1);
    expect(created).toHaveLength(1);
    expect(created[0].role).toBe("admin");
    expect((await q(`SELECT role FROM users WHERE email = ?`, [g]))[0].role).toBe("user");
  });

  it("último admin: duas desativações CRUZADAS simultâneas nunca deixam o órgão sem administrador ativo", async () => {
    const { appRouter } = await import("../../routers");
    const as = (tag: string) => appRouter.createCaller({
      user: { id: u[tag].id, openId: `d2gov-${tag}-${stamp}`, role: "user", name: tag, email: u[tag].email },
      req: { headers: { "x-organization-id": String(ORG.lastAdmin) }, ip: "127.0.0.1" }, res: { cookie: () => undefined, clearCookie: () => undefined },
      correlationId: `d2gov-last-${tag}`,
    } as never);
    // Antes da correção (verificar-depois-agir fora da transação) este cenário deixou o órgão SEM administrador em 12/12 tentativas.
    // Agora, em CADA rodada: exatamente uma desativação vence e a outra recebe o código estável LAST_TENANT_ADMIN (sem engolir erros).
    for (let i = 0; i < 12; i++) {
      await conn.execute(`UPDATE organization_members SET ativo = 1, role = 'admin' WHERE organizationId = ?`, [ORG.lastAdmin]);
      const results = await Promise.all([
        as("activeAdmin").organizations.deactivateMember({ userId: u.admin2.id }).then(() => "ok", (e: Error) => e.message),
        as("admin2").organizations.deactivateMember({ userId: u.activeAdmin.id }).then(() => "ok", (e: Error) => e.message),
      ]);
      expect(results.filter((r) => r === "ok")).toHaveLength(1);
      expect(results.filter((r) => r === "LAST_TENANT_ADMIN")).toHaveLength(1);
      const [n] = await q(`SELECT COUNT(*) n FROM organization_members WHERE organizationId = ? AND ativo = 1 AND role IN ('admin','owner')`, [ORG.lastAdmin]);
      expect(Number(n.n)).toBe(1);
    }
  });
});
