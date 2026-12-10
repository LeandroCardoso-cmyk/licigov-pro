/**
 * ACCESS-UX-01 — alternância governada Control Center × ambiente institucional — smoke contra MySQL REAL (DESCARTÁVEL).
 * Só roda com DATABASE_URL. Rodar ISOLADO ou com `--no-file-parallelism`.
 *
 * Dados 100% sintéticos (organizações 997401/997402/997403, usuários `ax01-*@teste.local`). Nunca apontar para banco real.
 * Cobre os critérios A–I com a fonte autoritativa (`organization_members`) e a trilha (`audit_logs`).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";

const DB = process.env.DATABASE_URL;
const ORG_A = 997401; // conta de plataforma é GESTORA (manager)
const ORG_B = 997402; // conta de plataforma SEM vínculo
const ORG_C = 997403; // conta de plataforma é VISUALIZADORA (viewer)
const ORG_D = 997404; // conta de plataforma é TITULAR (owner — papel institucional máximo)

describe.skipIf(!DB)("ACCESS-UX-01 — alternância de ambiente (MySQL real)", { timeout: 120000 }, () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const users: Record<string, number> = {};

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    for (const [id, tag] of [[ORG_A, "a"], [ORG_B, "b"], [ORG_C, "c"], [ORG_D, "d"]] as const) {
      await conn.execute(`INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1)`, [id, `Org SINTÉTICA ACCESS-UX-01 ${tag} ${stamp}`, `ax01-${tag}-${stamp}`]);
    }
    const insertUser = async (tag: string, role: "user" | "admin") => {
      const [r] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, ?)`,
        [`ax01-${tag}-${stamp}`, `Sintético ${tag}`, `ax01-${tag}-${stamp}@teste.local`, role],
      );
      users[tag] = r.insertId;
    };
    await insertUser("platform", "admin");      // conta de plataforma com vínculos reais
    await insertUser("platformNoOrg", "admin"); // conta de plataforma sem vínculo algum
    await insertUser("operatorA", "user");
    await insertUser("viewerB", "user");
    await insertUser("operatorD", "user");
    await insertUser("guestD", "user");
    const member = (org: number, user: number, role: string) =>
      conn.execute(`INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)`, [org, user, role]);
    await member(ORG_A, users.platform, "manager");
    await member(ORG_C, users.platform, "viewer");
    await member(ORG_A, users.operatorA, "operator");
    await member(ORG_B, users.viewerB, "viewer");
    await member(ORG_D, users.platform, "owner");
    await member(ORG_D, users.operatorD, "operator");
  });

  afterAll(async () => {
    if (!conn) return;
    const ids = Object.values(users);
    const orgs = [ORG_A, ORG_B, ORG_C, ORG_D];
    const ph = (a: unknown[]) => a.map(() => "?").join(",");
    const del = async (q: string, p: unknown[]) => { await conn.execute(q, p).catch(() => {}); };
    await del(`DELETE FROM audit_logs WHERE adminId IN (${ph(ids)})`, ids);
    await del(`DELETE FROM activity_logs WHERE organizationId IN (${ph(orgs)})`, orgs);
    await del(`DELETE FROM organization_members WHERE organizationId IN (${ph(orgs)})`, orgs);
    await del(`DELETE FROM users WHERE id IN (${ph(ids)})`, ids);
    await del(`DELETE FROM organizations WHERE id IN (${ph(orgs)})`, orgs);
    await conn.end();
  });

  async function makeCaller(userId: number, role: "user" | "admin", headers: Record<string, string> = {}, sessionAmr: "pwd" | "mfa" = "mfa") {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role, name: `Sintético ${userId}`, email: `u${userId}@teste.local` },
      req: { headers, ip: "127.0.0.1" },
      res: {},
      sessionAmr,
      correlationId: `test-ax01-${userId}-${Math.random().toString(36).slice(2, 8)}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  const inst = (org: number) => ({ "x-organization-id": String(org), "x-licigov-workspace": "institutional" });
  const q = async (sql: string, p: unknown[] = []) => (await conn.execute<mysql.RowDataPacket[]>(sql, p))[0];
  const switchAudits = async (userId: number) =>
    (await q(`SELECT details FROM audit_logs WHERE adminId = ? ORDER BY id`, [userId]))
      .map((r) => JSON.parse(String(r.details)))
      .filter((d) => d.event === "platform_account_workspace_switch");

  it("A — conta de plataforma COM vínculo: lista só seus órgãos, alterna com trilha e opera com o papel REAL", async () => {
    const cc = await makeCaller(users.platform, "admin");
    const ws = await cc.organizations.myWorkspaces();
    expect(ws.controlCenter).toBe(true);
    expect(ws.organizations.map((o) => [o.id, o.role]).sort()).toEqual([[ORG_A, "manager"], [ORG_C, "viewer"], [ORG_D, "owner"]]);

    const sw = await cc.organizations.recordWorkspaceSwitch({ target: "institutional", organizationId: ORG_A });
    expect(sw).toEqual({ target: "institutional", organizationId: ORG_A, role: "manager" });

    const a = await makeCaller(users.platform, "admin", inst(ORG_A));
    const cur = await a.organizations.getCurrent();
    expect(cur.org.id).toBe(ORG_A);
    expect(cur.role).toBe("manager"); // papel persistido, não o `owner` projetado do acesso técnico
    const members = await a.organizations.listMembers();
    expect(members.every((m: { organizationId: number }) => m.organizationId === ORG_A)).toBe(true);

    // Volta ao Control Center (trilha) e o Control Center continua disponível para a conta.
    await cc.organizations.recordWorkspaceSwitch({ target: "control_center" });
    await expect(cc.controlCenter.me()).resolves.toMatchObject({ authority: { isPlatformAdmin: true } });
  });

  it("B — conta de plataforma SEM vínculo: nada listado e nenhum dado institucional (nem com cabeçalho forjado)", async () => {
    const cc = await makeCaller(users.platformNoOrg, "admin");
    expect((await cc.organizations.myWorkspaces()).organizations).toEqual([]);
    await expect(cc.organizations.recordWorkspaceSwitch({ target: "institutional", organizationId: ORG_A })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const forged = await makeCaller(users.platformNoOrg, "admin", inst(ORG_A));
    await expect(forged.organizations.getCurrent()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(forged.organizations.listMembers()).rejects.toMatchObject({ code: "FORBIDDEN" });
    // A conta com vínculo em A também não alcança B (onde não tem vínculo) pelo ambiente institucional.
    const other = await makeCaller(users.platform, "admin", inst(ORG_B));
    await expect(other.organizations.getCurrent()).rejects.toMatchObject({ code: "FORBIDDEN" });
    // Nenhuma auditoria de acesso TÉCNICO foi produzida por essas tentativas (não houve fallback para tenant.support).
    const tech = (await q(`SELECT details FROM audit_logs WHERE adminId IN (?, ?)`, [users.platformNoOrg, users.platform]))
      .map((r) => JSON.parse(String(r.details))).filter((d) => d.event === "platform_admin_tenant_access");
    expect(tech).toEqual([]);
  });

  it("C — operador de órgão sem capacidade de plataforma não entra no Control Center (nem alternando)", async () => {
    const op = await makeCaller(users.operatorA, "user", { "x-organization-id": String(ORG_A) });
    await expect(op.controlCenter.me()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(op.organizations.recordWorkspaceSwitch({ target: "control_center" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const ws = await op.organizations.myWorkspaces();
    expect(ws).toEqual({ controlCenter: false, organizations: [{ id: ORG_A, nome: expect.any(String), role: "operator", readOnly: false }] });
  });

  it("D — visualizador continua visualizador após a alternância (papel de plataforma não supre o RBAC do órgão)", async () => {
    const c = await makeCaller(users.platform, "admin", inst(ORG_C));
    expect((await c.organizations.getCurrent()).role).toBe("viewer");
    await expect(c.organizations.listMembers()).rejects.toMatchObject({ code: "FORBIDDEN" }); // exige operator
    // Checagens `role === 'admin'` espalhadas nos routers não valem no ambiente institucional (papel global rebaixado).
    const a = await makeCaller(users.platform, "admin", inst(ORG_A));
    await expect(a.tasks.delete({ id: 2_000_000_000 })).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("Apenas administradores") });
  });

  it("E — URL/requisição direta não contorna o backend: organizationId do cliente nunca é prova", async () => {
    // Servidor de órgão forjando outro órgão.
    const forged = await makeCaller(users.operatorA, "user", { "x-organization-id": String(ORG_B) });
    await expect(forged.organizations.getCurrent()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(forged.organizations.recordWorkspaceSwitch({ target: "institutional", organizationId: ORG_B })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("F — alternar entre órgãos não mistura contexto: cada requisição resolve o próprio órgão e papel", async () => {
    const [a, c] = await Promise.all([makeCaller(users.platform, "admin", inst(ORG_A)), makeCaller(users.platform, "admin", inst(ORG_C))]);
    const [ra, rc] = await Promise.all([a.organizations.getCurrent(), c.organizations.getCurrent()]);
    expect([ra.org.id, ra.role, rc.org.id, rc.role]).toEqual([ORG_A, "manager", ORG_C, "viewer"]);
  });

  it("G — revogação do vínculo vale na requisição seguinte (sem cache de autorização)", async () => {
    await conn.execute(`UPDATE organization_members SET ativo = 0 WHERE organizationId = ? AND userId = ?`, [ORG_C, users.platform]);
    try {
      const c = await makeCaller(users.platform, "admin", inst(ORG_C));
      await expect(c.organizations.getCurrent()).rejects.toMatchObject({ code: "FORBIDDEN" });
      const ws = await (await makeCaller(users.platform, "admin")).organizations.myWorkspaces();
      expect(ws.organizations.map((o) => o.id).sort()).toEqual([ORG_A, ORG_D]);
      await expect((await makeCaller(users.platform, "admin")).organizations.recordWorkspaceSwitch({ target: "institutional", organizationId: ORG_C }))
        .rejects.toMatchObject({ code: "FORBIDDEN" });
    } finally {
      await conn.execute(`UPDATE organization_members SET ativo = 1 WHERE organizationId = ? AND userId = ?`, [ORG_C, users.platform]);
    }
  });

  it("H — MFA administrativo preservado: com a política ligada, sessão só de senha não alterna nem opera o órgão", async () => {
    const saved = process.env.PLATFORM_ADMIN_MFA_REQUIRED;
    process.env.PLATFORM_ADMIN_MFA_REQUIRED = "true";
    try {
      const pwd = await makeCaller(users.platform, "admin", {}, "pwd");
      await expect(pwd.organizations.recordWorkspaceSwitch({ target: "institutional", organizationId: ORG_A })).rejects.toMatchObject({ message: expect.stringContaining("MFA_REQUIRED") });
      await expect(pwd.organizations.myWorkspaces()).rejects.toMatchObject({ message: expect.stringContaining("MFA_REQUIRED") });
      const pwdInst = await makeCaller(users.platform, "admin", inst(ORG_A), "pwd");
      await expect(pwdInst.organizations.getCurrent()).rejects.toMatchObject({ message: expect.stringContaining("MFA_REQUIRED") });
      const mfa = await makeCaller(users.platform, "admin", inst(ORG_A), "mfa");
      expect((await mfa.organizations.getCurrent()).role).toBe("manager");
      // Contas de órgão não são afetadas pela política.
      const op = await makeCaller(users.operatorA, "user", {}, "pwd");
      expect((await op.organizations.myWorkspaces()).organizations).toHaveLength(1);
    } finally {
      if (saved === undefined) delete process.env.PLATFORM_ADMIN_MFA_REQUIRED; else process.env.PLATFORM_ADMIN_MFA_REQUIRED = saved;
    }
  });

  it("I — trilha da alternância: usuário, destino, órgão, papel real, fator da sessão e correlationId; recusas não geram trilha de sucesso", async () => {
    const audits = await switchAudits(users.platform);
    expect(audits.length).toBeGreaterThanOrEqual(2);
    expect(audits[0]).toMatchObject({ target: "institutional", organizationId: ORG_A, orgRole: "manager", sessionAmr: "mfa", correlationId: expect.stringMatching(/^test-ax01-/) });
    expect(audits[1]).toMatchObject({ target: "control_center", organizationId: null, orgRole: null });
    expect(audits.some((d) => d.organizationId === ORG_B || d.organizationId === ORG_C)).toBe(false);
    expect(await switchAudits(users.platformNoOrg)).toEqual([]);
    // Sem PII na trilha (só ids e operação).
    for (const d of audits) expect(JSON.stringify(d)).not.toMatch(/@teste\.local|Sintético/);
  });

  it("LR-06 — órgão desativado: listado como somente leitura, entrada permitida, mutação recusada pelo servidor", async () => {
    await conn.execute(`UPDATE organizations SET ativo = 0 WHERE id = ?`, [ORG_A]);
    try {
      const ws = await (await makeCaller(users.platform, "admin")).organizations.myWorkspaces();
      expect(ws.organizations.find((o) => o.id === ORG_A)).toMatchObject({ role: "manager", readOnly: true });
      await (await makeCaller(users.platform, "admin")).organizations.recordWorkspaceSwitch({ target: "institutional", organizationId: ORG_A });
      const a = await makeCaller(users.platform, "admin", inst(ORG_A));
      expect((await a.organizations.getCurrent()).role).toBe("manager");
      await expect(a.tasks.delete({ id: 2_000_000_000 })).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("ORGANIZATION_INACTIVE") });
    } finally {
      await conn.execute(`UPDATE organizations SET ativo = 1 WHERE id = ?`, [ORG_A]);
    }
  });

  it("papel institucional MÁXIMO (owner): mesma identidade tem autoridade integral no órgão e no Control Center, sem mistura", async () => {
    const d = await makeCaller(users.platform, "admin", inst(ORG_D));
    expect((await d.organizations.getCurrent()).role).toBe("owner");
    // Administração institucional (piso admin): membros, dados do órgão, papéis e vínculos — com o papel REAL.
    expect((await d.organizations.listAllMembers()).length).toBeGreaterThanOrEqual(2);
    await d.organizations.update({ municipio: "Município Sintético" });
    await d.organizations.updateMemberRole({ userId: users.operatorD, role: "manager" });
    await d.organizations.inviteMember({ email: `ax01-guestD-${stamp}@teste.local`, role: "viewer" });
    const roles = await q(`SELECT userId, role FROM organization_members WHERE organizationId = ? ORDER BY userId`, [ORG_D]);
    expect(roles.map((r) => [Number(r.userId), r.role])).toEqual(
      [[users.platform, "owner"], [users.operatorD, "manager"], [users.guestD, "viewer"]].sort((x, y) => Number(x[0]) - Number(y[0])),
    );
    // Autoria: atos registrados com o usuário autenticado e o papel institucional real (não "admin" da plataforma).
    const acts = await q(`SELECT userId, actorRole, action FROM activity_logs WHERE organizationId = ? ORDER BY id`, [ORG_D]);
    expect(acts.length).toBe(3); // update + updateMemberRole + inviteMember
    for (const a of acts) expect([Number(a.userId), a.actorRole]).toEqual([users.platform, "owner"]);
    // O papel de titular não é alterável por esta API — nem pelo próprio titular (sem autoatribuição de papel).
    await expect(d.organizations.updateMemberRole({ userId: users.platform, role: "admin" }))
      .rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("owner não pode ser alterado") });

    // Autoridades separadas: o modo institucional não carrega privilégio de plataforma sobre o tenant (licenciamento).
    await expect(d.moduleLicensing.deactivateModule({ code: "contratos" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    // ...e a mesma identidade segue com autoridade integral no Control Center (procedures de plataforma, sem tenant).
    const cc = await makeCaller(users.platform, "admin");
    const me = await cc.controlCenter.me();
    expect(me.authority).toMatchObject({ isPlatformAdmin: true });
    expect(me.authority.capabilities).toEqual(expect.arrayContaining(["commercial.manage", "finance.manage", "licensing.manage", "tenant.support"]));

    // Suporte técnico NÃO substitui o vínculo: conta de plataforma sem vínculo em D não pratica ato institucional.
    const tech = await makeCaller(users.platformNoOrg, "admin", { "x-organization-id": String(ORG_D) });
    await expect(tech.organizations.updateMemberRole({ userId: users.operatorD, role: "viewer" }))
      .rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("INSTITUTIONAL_AUTHORITY_REQUIRED") });
    // Papel inferior em outro órgão permanece inferior (viewer em C).
    const c = await makeCaller(users.platform, "admin", inst(ORG_C));
    await expect(c.organizations.updateMemberRole({ userId: users.operatorA, role: "viewer" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("J — acesso técnico (tenant.support) do Control Center permanece como antes, distinto do ambiente institucional", async () => {
    const tech = await makeCaller(users.platformNoOrg, "admin", { "x-organization-id": String(ORG_B) });
    const cur = await tech.organizations.getCurrent();
    expect(cur.org.id).toBe(ORG_B);
    expect(cur.role).toBe("owner"); // projeção técnica existente (atos institucionais continuam exigindo membership real)
    const tAudit = (await q(`SELECT details FROM audit_logs WHERE adminId = ?`, [users.platformNoOrg]))
      .map((r) => JSON.parse(String(r.details))).filter((d) => d.event === "platform_admin_tenant_access");
    expect(tAudit.length).toBeGreaterThanOrEqual(1);
  });
});
