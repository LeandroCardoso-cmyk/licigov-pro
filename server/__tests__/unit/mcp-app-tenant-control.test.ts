/**
 * MCP-REAL-READINESS-02 — habilitação por órgão e aplicativo, em memória. A versão com banco, flag e procedures reais está no smoke
 * `exp-v21-b-gateway-mysql-smoke`. MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED: o consentimento é acionado pelo teste.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appStatus } from "../../../client/src/components/integrations/appStatus";
import type { OrgRole, User } from "../../../drizzle/schema";
import { CONTROLLED_MCP_CLIENTS, MCP_CLIENTS } from "../../domain/mcp/clients";
import { MCP_READ_SCOPES, MCP_SCOPES, type McpScope } from "../../domain/mcp/scopes";
import { registerMcpGateway } from "../../mcp/gateway";
import { MCP_TOOLS } from "../../mcp/tools";
import { GOVERNABLE_TENANT_FLAGS, STRICT_TENANT_FLAGS, tenantFlagWritePolicy } from "../../services/featureFlagAdminService";
import { isExplicitTenantGrant } from "../../services/featureFlagService";
import { describeApps, setAppPolicy, staleConnectionIds } from "../../services/mcp/appPolicyService";
import { approveAuthorization, authenticateAccessToken, describeAuthorization, exchangeToken, grantKeyOf, type AuthorizationRequest, type McpAuthDeps, type McpMembership } from "../../services/mcp/authorizationService";
import { resetRateLimit } from "../../services/rateLimiter";
import { CHATGPT_CLIENT_ID, CHATGPT_FLAG } from "../helpers/mcpChatgptCatalog";
import { createMemoryMcpStore } from "../helpers/mcpMemoryStore";

const [CLAUDE, CLAUDE_CODE, CHATGPT] = MCP_CLIENTS;
const [A, B, C] = [990031, 990032, 990033];
const T0 = new Date("2026-12-30T12:00:00Z");

let mem = createMemoryMcpStore();
let base = "https://licigov.example";
let server: Server;
let flags: Set<number>;
let released: Set<string>;
let members: Map<number, McpMembership>;
const deps: McpAuthDeps = {
  get store() { return mem.store; },
  loadUser: async () => ({ id: 7, role: "user", tokenVersion: 0 }) as User,
  loadMembership: async (_u, org) => members.get(org) ?? null,
  flagEnabled: async (org) => flags.has(org), appReleased: async (org, flag) => flags.has(org) && released.has(`${org}:${flag}`), baseUrl: () => base, now: () => new Date(),
};

beforeAll(async () => {
  const app = express();
  registerMcpGateway(app, { auth: deps, idempotency: { check: vi.fn(), save: vi.fn(), fail: vi.fn() } as never });
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => { server.close(() => r()); }));
beforeEach(async () => {
  mem = createMemoryMcpStore();
  flags = new Set([A, B, C]);
  released = new Set();
  members = new Map([A, B, C].map((org) => [org, { id: org, updatedAt: T0, role: "operator" as OrgRole, ativo: true, organizationId: org }])); // a mesma pessoa nos três órgãos
  for (const organizationId of [A, B, C]) await mem.store.savePolicy({ organizationId, enabled: true, writeEnabled: true, expectedRowVersion: 0, userId: 1, correlationId: "" });
  for (const ip of ["127.0.0.1", "::ffff:127.0.0.1"]) resetRateLimit(`mcp-falha:${ip}`, "api");
});

const verifier = randomBytes(32).toString("base64url");
const redirectOf = (c: typeof CLAUDE) => c.redirectUris[0] ?? "http://localhost:3118/callback";
const request = (c = CHATGPT): AuthorizationRequest => ({
  responseType: "code", clientId: c.clientId, redirectUri: redirectOf(c), codeChallenge: createHash("sha256").update(verifier).digest("base64url"), codeChallengeMethod: "S256", scope: MCP_SCOPES.join(" "), resource: `${base}/mcp`,
});
const approve = async (org = A, c = CHATGPT) => new URL((await approveAuthorization(deps, { userId: 7, organizationId: org, role: members.get(org)?.role ?? "operator", tokenVersion: 0, sessionAmr: "pwd", correlationId: "c" }, request(c), MCP_SCOPES)).redirectTo).searchParams.get("code")!;
const redeem = (code: string, c = CHATGPT) => exchangeToken(deps, { grantType: "authorization_code", clientId: c.clientId, code, redirectUri: redirectOf(c), codeVerifier: verifier });
const refresh = (refreshToken: string, c = CHATGPT) => exchangeToken(deps, { grantType: "refresh_token", clientId: c.clientId, refreshToken });
const connect = async (org = A, c = CHATGPT) => redeem(await approve(org, c), c);
const actor = { userId: 1, name: null, email: null, role: "admin" };
const decide = async (org: number, enabled: boolean, scopes: readonly McpScope[] = MCP_READ_SCOPES, clientId = CHATGPT_CLIENT_ID) =>
  setAppPolicy(deps, { organizationId: org, clientId, enabled, scopes: enabled ? scopes : [], expectedRowVersion: (await mem.store.getAppPolicy(org, clientId))?.rowVersion ?? 0, actor, correlationId: "c" });
const enable = async (org: number) => { released.add(`${org}:${CHATGPT_FLAG}`); await decide(org, true); };
const rpc = async (access: string, method: string, params: object = {}, headers: Record<string, string> = {}) => {
  const r = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", "mcp-protocol-version": "2025-11-25", authorization: `Bearer ${access}`, ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return { status: r.status, body: await r.json() as { result?: { tools: { name: string }[]; isError: boolean; structuredContent: { erro: string } } } };
};

describe("catálogo e liberação", () => {
  it("Claude e Claude Code não são controlados; o ChatGPT é, com teto de consulta", () => {
    expect([CLAUDE.control, CLAUDE_CODE.control]).toEqual([null, null]);
    expect(CONTROLLED_MCP_CLIENTS.map((c) => [c.clientId, c.control.tenantFlag, c.control.maxScopes])).toEqual([[CHATGPT_CLIENT_ID, CHATGPT_FLAG, ["processos:ler", "tarefas:ler", "contratos:ler"]]]);
  });
  it("a flag é governável por órgão fora de produção, e recusada em produção", () => {
    expect(GOVERNABLE_TENANT_FLAGS).toContain(CHATGPT_FLAG);
    expect(STRICT_TENANT_FLAGS).toEqual([CHATGPT_FLAG]);
    expect([tenantFlagWritePolicy(CHATGPT_FLAG, false), tenantFlagWritePolicy(CHATGPT_FLAG, true)]).toEqual(["allowed", "forbidden_in_production"]);
  });
  it.each([
    ["sem linha", null, false], ["desligada", { enabled: false, percentage: 100, expiresAt: null }, false], ["percentual parcial", { enabled: true, percentage: 99, expiresAt: null }, false],
    ["vencida", { enabled: true, percentage: 100, expiresAt: new Date(T0.getTime() - 1) }, false], ["vencendo agora", { enabled: true, percentage: 100, expiresAt: T0 }, false],
    ["vigente", { enabled: true, percentage: 100, expiresAt: new Date(T0.getTime() + 1) }, true], ["sem prazo", { enabled: true, percentage: null, expiresAt: null }, true],
  ])("liberação explícita: %s", (_n, row, expected) => { expect(isExplicitTenantGrant(row, T0)).toBe(expected); });
});

describe("matriz: aplicativo × flag geral × política × liberação × habilitação", () => {
  const cases = [CLAUDE, CLAUDE_CODE, CHATGPT].flatMap((c) => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((n) => ({ c, name: c.name, flag: !!(n & 8), policy: !!(n & 4), release: !!(n & 2), app: !!(n & 1) })));
  it.each(cases)("$name flag=$flag política=$policy liberado=$release habilitado=$app", async ({ c, flag, policy, release, app }) => {
    if (app) await enable(A);
    if (!release) released.clear(); else released.add(`${A}:${CHATGPT_FLAG}`);
    if (!policy) await mem.store.savePolicy({ organizationId: A, enabled: false, writeEnabled: false, expectedRowVersion: 1, userId: 1, correlationId: "" });
    if (!flag) flags.delete(A);
    const expected = c.control ? flag && policy && release && app : flag && policy;
    expect((await describeAuthorization(deps, { organizationId: A, role: "operator" }, request(c))).unavailable === null).toBe(expected);
    if (expected) {
      const p = await authenticateAccessToken(deps, (await connect(A, c)).access_token);
      expect(p.scopes).toEqual(c.control ? MCP_READ_SCOPES : MCP_SCOPES);
    } else {
      await expect(approve(A, c)).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect([mem.connections.size, mem.codes.size, mem.tokens.size]).toEqual([0, 0, 0]);
    }
    if (c.control) for (const other of [B, C]) await expect(approve(other, c)).rejects.toMatchObject({ code: "FORBIDDEN" }); // nunca vaza para outro órgão
  });
});

describe("habilitado só no órgão A", () => {
  beforeEach(() => enable(A));

  it("a mesma pessoa, com vínculo em B e C, não conecta por lá, e a credencial de A continua presa a A", async () => {
    const t = await connect();
    expect((await authenticateAccessToken(deps, t.access_token)).connection.organizationId).toBe(A);
    for (const org of [B, C]) await expect(approve(org)).rejects.toMatchObject({ code: "FORBIDDEN" });
    // Token de A apontado para uma conexão de B: a divergência de órgão recusa.
    const [hash, row] = [...mem.tokens.entries()].find(([, r]) => r.kind === "access")!;
    mem.tokens.set(hash, { ...row, organizationId: B });
    await expect(authenticateAccessToken(deps, t.access_token)).rejects.toMatchObject({ status: 401 });
  });
  it("escrita não aparece nem executa, sem convite para pedir nova autorização; no Claude nada muda", async () => {
    const t = await connect();
    expect((await rpc(t.access_token, "tools/list")).body.result!.tools.map((x) => x.name).sort()).toEqual(MCP_TOOLS.filter((x) => !x.write).map((x) => x.name).sort());
    for (const tool of MCP_TOOLS.filter((x) => x.write)) {
      const r = await rpc(t.access_token, "tools/call", { name: tool.name, arguments: { chave_idempotencia: "chave-sintetica-1" } });
      expect([r.status, r.body.result!.isError, r.body.result!.structuredContent.erro], tool.name).toEqual([200, true, "FORBIDDEN"]);
    }
    expect(mem.logs.filter((l) => l.outcome === "denied")).toHaveLength(8);
    expect((await rpc((await connect(A, CLAUDE)).access_token, "tools/list")).body.result!.tools).toHaveLength(MCP_TOOLS.length);
  });
  it("consulta fora das escolhidas pelo órgão também é recusada", async () => {
    await decide(A, true, ["processos:ler"]);
    const t = await connect();
    expect(t.scope).toBe("processos:ler");
    const r = await rpc(t.access_token, "tools/call", { name: "listar_tarefas", arguments: {} });
    expect(r.body.result!.structuredContent.erro).toBe("FORBIDDEN");
  });
  it("escopo de escrita gravado indevidamente na habilitação ou na conexão não passa do teto", async () => {
    const t = await connect();
    const c = [...mem.connections.values()][0];
    mem.connections.set(c.id, { ...c, scopes: [...MCP_SCOPES] });
    for (const [k, v] of mem.appPolicies) mem.appPolicies.set(k, { ...v, scopes: [...MCP_SCOPES] });
    expect((await authenticateAccessToken(deps, t.access_token)).scopes).toEqual(MCP_READ_SCOPES);
  });
  it.each([
    ["conexão sem chave (anterior ao controle)", () => { const c = [...mem.connections.values()][0]; mem.connections.set(c.id, { ...c, grantKey: null }); }],
    ["vínculo alterado depois", () => { members.set(A, { ...members.get(A)!, updatedAt: new Date(T0.getTime() + 1000) }); }],
    ["vínculo recriado", () => { members.set(A, { ...members.get(A)!, id: 1 }); }],
    ["vínculo sem versão", () => { members.set(A, { role: "operator", ativo: true, organizationId: A }); }],
    ["liberação refeita", () => { mem.invalidateApp(A, CHATGPT_CLIENT_ID); }],
  ])("%s: uso e renovação recusados, e a conexão termina", async (_n, change) => {
    const t = await connect();
    const claude = await connect(A, CLAUDE);
    change();
    await expect(authenticateAccessToken(deps, t.access_token)).rejects.toMatchObject({ status: 401 });
    await expect(refresh(t.refresh_token)).rejects.toMatchObject({ code: "invalid_grant" });
    expect([...mem.connections.values()].find((c) => c.clientId === CHATGPT_CLIENT_ID)!.status).toBe("revoked");
    await expect(authenticateAccessToken(deps, claude.access_token)).resolves.toBeTruthy();
  });
  it.each([["liberação", () => released.clear(), () => released.add(`${A}:${CHATGPT_FLAG}`)], ["flag geral", () => flags.delete(A), () => flags.add(A)]] as const)(
    "%s desligada sem passar pelo serviço: usada no intervalo, a conexão termina e não volta", async (_n, off, on) => {
      const [t, claude] = [await connect(), await connect(A, CLAUDE)];
      off();
      await expect(authenticateAccessToken(deps, t.access_token)).rejects.toMatchObject({ status: 403 });
      on();
      await expect(authenticateAccessToken(deps, t.access_token)).rejects.toMatchObject({ status: 401 });
      await expect(authenticateAccessToken(deps, claude.access_token)).resolves.toBeTruthy();
    });
  it("cache atrasado da flag geral recusa por ora, mas não encerra conexão válida", async () => {
    const t = await connect();
    const lagging: McpAuthDeps = { ...deps, store: mem.store, flagEnabled: async () => false };
    await expect(authenticateAccessToken(lagging, t.access_token)).rejects.toMatchObject({ status: 403 });
    await expect(authenticateAccessToken(deps, t.access_token)).resolves.toBeTruthy();
  });
  it("política geral alterada por quem não conhece a habilitação: o aplicativo fica desligado até nova decisão", async () => {
    const t = await connect();
    const g = mem.policies.get(A)!;
    mem.policies.set(A, { ...g, rowVersion: g.rowVersion + 2 }); // desligada e religada
    expect((await describeApps(deps, A))[0]).toMatchObject({ state: "app_off", policy: { enabled: false } });
    expect(await decide(A, true)).toMatchObject({ changed: true });
    await expect(authenticateAccessToken(deps, t.access_token)).rejects.toMatchObject({ status: 401 });
  });
  it("vínculo sem versão conferível não autoriza", async () => {
    members.set(A, { role: "operator", ativo: true, organizationId: A });
    await expect(approve()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect([grantKeyOf(null, members.get(A)!), grantKeyOf(1, null)]).toEqual([null, null]);
  });
  it("falha ao ler liberação ou habilitação não concede nada", async () => {
    const t = await connect();
    const broken: McpAuthDeps = { ...deps, store: mem.store, appReleased: async () => { throw new Error("banco indisponível"); } };
    await expect(authenticateAccessToken(broken, t.access_token)).rejects.toThrow("banco indisponível");
    await expect(describeAuthorization(broken, { organizationId: A, role: "operator" }, request())).rejects.toThrow();
    const noPolicy: McpAuthDeps = { ...deps, store: { ...mem.store, getAppPolicy: async () => { throw new Error("banco indisponível"); } } };
    await expect(authenticateAccessToken(noPolicy, t.access_token)).rejects.toThrow("banco indisponível");
  });
  it("Origin de site é recusado antes da autenticação; o User-Agent não autoriza nem impede", async () => {
    const t = await connect();
    for (const origin of ["https://chatgpt.com", "https://claude.ai", "null"]) expect((await rpc(t.access_token, "tools/list", {}, { origin })).status).toBe(403);
    for (const ua of ["", "Claude-User", "openai-mcp/1.0.0"]) {
      expect((await rpc(t.access_token, "tools/list", {}, { "user-agent": ua })).status).toBe(200);
      expect((await rpc("lga_invalido", "tools/list", {}, { "user-agent": ua })).status).toBe(401);
    }
  });
  it("a lista de conexões só chama de ativa a que ainda vale", async () => {
    await connect(); await connect(A, CLAUDE);
    const all = [...mem.connections.values()];
    const stale = () => staleConnectionIds(deps, A, all, async () => [{ ...members.get(A)!, userId: 7 }]);
    expect((await stale()).size).toBe(0);
    released.clear();
    expect([...await stale()]).toEqual([all.find((c) => c.clientId === CHATGPT_CLIENT_ID)!.id]);
  });
});

describe("decisão do órgão", () => {
  it("não liberado, escopo de escrita, nenhuma consulta ou aplicativo sem controle: recusa sem gravar", async () => {
    await expect(decide(A, true)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    released.add(`${A}:${CHATGPT_FLAG}`);
    await expect(decide(A, true, ["tarefas:escrever"])).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(decide(A, true, [])).rejects.toMatchObject({ code: "BAD_REQUEST" });
    for (const id of [CLAUDE.clientId, CLAUDE_CODE.clientId, "https://exemplo.invalid"]) await expect(decide(A, true, MCP_READ_SCOPES, id)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mem.appPolicies.size).toBe(0);
  });
  it("versão antiga conflita; repetir o mesmo estado não derruba conexões; desligar vale sem a liberação", async () => {
    await enable(A);
    const t = await connect();
    await expect(setAppPolicy(deps, { organizationId: A, clientId: CHATGPT_CLIENT_ID, enabled: false, scopes: [], expectedRowVersion: 0, actor, correlationId: "c" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await decide(A, true)).toEqual({ success: true, changed: false });
    await expect(authenticateAccessToken(deps, t.access_token)).resolves.toBeTruthy();
    released.clear();
    expect(await decide(A, false)).toEqual({ success: true, changed: true });
    expect([...mem.connections.values()][0].status).toBe("revoked");
  });
  it("a tela separa o que foi decidido do que vale", async () => {
    const view = async () => { const [a] = await describeApps(deps, A); return [a.state, a.policy.enabled, appStatus(a).label]; };
    expect(await view()).toEqual(["app_not_released", false, "Não liberado"]);
    released.add(`${A}:${CHATGPT_FLAG}`);
    expect(await view()).toEqual(["app_off", false, "Desligado"]);
    await decide(A, true);
    expect(await view()).toEqual(["available", true, "Habilitado"]);
    released.clear();
    expect(await view()).toEqual(["app_not_released", true, "Não liberado"]);
    flags.delete(A); released.add(`${A}:${CHATGPT_FLAG}`);
    expect(await view()).toEqual(["flag_off", true, "Não liberado"]);
  });
});
