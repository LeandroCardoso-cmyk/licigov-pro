/** EXP-V21 B1 — autorização do MCP Gateway: consentimento, PKCE, uso único, audiência, revogação e revalidação. Persistência em memória. */
import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { OrgRole, User } from "../../../drizzle/schema";
import { MCP_CLIENTS } from "../../domain/mcp/clients";
import type { McpScope } from "../../domain/mcp/scopes";
import {
  ACCESS_TTL_MS, approveAuthorization, authenticateAccessToken, CODE_TTL_MS, CONNECTION_TTL_MS, describeAuthorization, denyAuthorization, exchangeToken,
  revokeByToken, type AuthorizationRequest, type McpAuthDeps,
} from "../../services/mcp/authorizationService";
import { createMemoryMcpStore } from "../helpers/mcpMemoryStore";

const BASE = "https://licigov.example";
const CLAUDE = MCP_CLIENTS[0];
const CODE = MCP_CLIENTS[1];
const ORG = 990001;

let mem: ReturnType<typeof createMemoryMcpStore>;
let deps: McpAuthDeps;
let clock: number;
let user: User;
let membership: { role: OrgRole; ativo: boolean; organizationId: number } | null;
let flag: boolean;

const verifier = randomBytes(32).toString("base64url");
const codeChallenge = createHash("sha256").update(verifier).digest("base64url");
const request = (over: Partial<AuthorizationRequest> = {}): AuthorizationRequest => ({
  responseType: "code", clientId: CLAUDE.clientId, redirectUri: CLAUDE.redirectUris[0], codeChallenge, codeChallengeMethod: "S256",
  state: "st-1", scope: "processos:ler tarefas:escrever", resource: `${BASE}/mcp`, ...over,
});
const actor = (over: Partial<Parameters<typeof approveAuthorization>[1]> = {}) => ({ userId: 7, organizationId: ORG, role: "operator" as OrgRole, tokenVersion: 0, sessionAmr: "pwd" as const, correlationId: "c-1", ...over });
const approve = async (r = request(), scopes: McpScope[] = ["processos:ler", "tarefas:escrever"], a = actor()) => new URL((await approveAuthorization(deps, a, r, scopes)).redirectTo);
const redeem = (code: string, over: Record<string, string> = {}) =>
  exchangeToken(deps, { grantType: "authorization_code", clientId: CLAUDE.clientId, code, redirectUri: CLAUDE.redirectUris[0], codeVerifier: verifier, resource: `${BASE}/mcp`, ...over });
const refresh = (refreshToken: string, over: Record<string, string> = {}) => exchangeToken(deps, { grantType: "refresh_token", clientId: CLAUDE.clientId, refreshToken, ...over });
const connect = async () => redeem((await approve()).searchParams.get("code")!);

beforeEach(async () => {
  mem = createMemoryMcpStore();
  clock = Date.parse("2026-12-27T12:00:00Z");
  user = { id: 7, role: "user", tokenVersion: 0 } as User;
  membership = { role: "operator", ativo: true, organizationId: ORG };
  flag = true;
  deps = { store: mem.store, loadUser: async () => user, loadMembership: async () => membership, flagEnabled: async () => flag, baseUrl: () => BASE, now: () => new Date(clock) };
  await mem.store.savePolicy({ organizationId: ORG, enabled: true, writeEnabled: true, expectedRowVersion: 0, userId: 1, correlationId: "" });
});

describe("pedido de autorização", () => {
  it.each([
    ["aplicativo fora do catálogo", { clientId: "https://exemplo.invalid/cliente" }],
    ["identificador provisório do ChatGPT", { clientId: "licigov-chatgpt" }],
    ["aplicativo ainda não liberado", { clientId: "https://chatgpt.com/oauth/client.json", redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect" }],
    ["retorno de outro site", { redirectUri: "https://claude.ai.exemplo.invalid/api/mcp/auth_callback" }],
    ["retorno com parâmetro", { redirectUri: `${CLAUDE.redirectUris[0]}?x=1` }],
    ["retorno local em cliente hospedado", { redirectUri: "http://localhost:3118/callback" }],
    ["PKCE plain", { codeChallengeMethod: "plain" }],
    ["PKCE ausente", { codeChallenge: "" }],
    ["outra audiência", { resource: "https://outro.example/mcp" }],
    ["tipo implícito", { responseType: "token" }],
    ["só permissão desconhecida", { scope: "admin:tudo" }],
  ])("recusa %s sem gerar retorno", async (_n, over) => {
    await expect(approve(request(over))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mem.connections.size).toBe(0);
  });

  it("retorno local ignora só a porta", async () => {
    for (const redirectUri of ["http://localhost:3118/callback", "http://127.0.0.1:50000/callback"]) {
      expect((await approve(request({ clientId: CODE.clientId, redirectUri }))).searchParams.get("code")).toMatch(/^lgc_/);
    }
    for (const redirectUri of ["http://localhost:3118/outra", "https://localhost:3118/callback", "http://127.0.0.1.exemplo.invalid/callback", "http://u:p@localhost/callback", "http://10.0.0.1/callback"]) {
      await expect(approve(request({ clientId: CODE.clientId, redirectUri }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  });

  it("devolve state e iss; a recusa não cria conexão", async () => {
    const url = await approve();
    expect(url.searchParams.get("state")).toBe("st-1");
    expect(url.searchParams.get("iss")).toBe(BASE);
    const denied = new URL(denyAuthorization(deps, request()).redirectTo);
    expect(denied.searchParams.get("error")).toBe("access_denied");
    expect(mem.connections.size).toBe(1);
  });

  it("a tela mostra o que o papel e o órgão não permitem", async () => {
    const viewer = await describeAuthorization(deps, { organizationId: ORG, role: "viewer" }, request());
    expect(viewer.scopes.find((s) => s.scope === "tarefas:escrever")?.blocked).toMatch(/papel/);
    expect(viewer.redirectHost).toBe("claude.ai");
    flag = false;
    expect((await describeAuthorization(deps, { organizationId: ORG, role: "viewer" }, request())).unavailable).not.toBeNull();
  });

  it("concede só o pedido, escolhido e permitido ao papel", async () => {
    await approve(request({ scope: "processos:ler tarefas:escrever" }), ["processos:ler", "tarefas:escrever", "contratos:preparar"], actor({ role: "viewer" }));
    expect([...mem.connections.values()][0].scopes).toEqual(["processos:ler"]);
    await expect(approve(request(), ["tarefas:escrever"], actor({ role: "viewer" }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("flag desligada, órgão sem política ou política desligada: não autoriza", async () => {
    flag = false;
    await expect(approve()).rejects.toMatchObject({ code: "FORBIDDEN" });
    flag = true;
    await expect(approve(request(), ["processos:ler"], actor({ organizationId: 990002 }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await mem.store.savePolicy({ organizationId: ORG, enabled: false, writeEnabled: false, expectedRowVersion: 1, userId: 1, correlationId: "" });
    await expect(approve()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("sem trilha não há conexão", async () => {
    mem.setLogFailure(true);
    await expect(approve()).rejects.toThrow();
    expect(mem.connections.size).toBe(0);
  });
});

describe("troca do código", () => {
  it("emite credenciais e guarda só o hash", async () => {
    const t = await connect();
    expect(t).toMatchObject({ token_type: "Bearer", expires_in: ACCESS_TTL_MS / 1000, scope: "processos:ler tarefas:escrever" });
    expect(JSON.stringify([...mem.tokens.values(), ...mem.codes.values()])).not.toContain(t.access_token);
    const p = await authenticateAccessToken(deps, t.access_token);
    expect(p.connection.organizationId).toBe(ORG);
    expect(p.scopes).toEqual(["processos:ler", "tarefas:escrever"]);
  });

  it.each([
    ["verificador errado", { codeVerifier: randomBytes(32).toString("base64url") }],
    ["outro aplicativo", { clientId: CODE.clientId }],
    ["outro retorno", { redirectUri: "https://claude.ai/outro" }],
  ])("recusa %s sem queimar o código", async (_n, over) => {
    const code = (await approve()).searchParams.get("code")!;
    await expect(redeem(code, over)).rejects.toMatchObject({ code: "invalid_grant" });
    await expect(redeem(code)).resolves.toMatchObject({ token_type: "Bearer" });
  });

  it("vence em um minuto", async () => {
    const code = (await approve()).searchParams.get("code")!;
    clock += CODE_TTL_MS;
    await expect(redeem(code)).rejects.toMatchObject({ code: "invalid_grant" });
  });

  it("código repetido derruba a conexão", async () => {
    const code = (await approve()).searchParams.get("code")!;
    const t = await redeem(code);
    await expect(redeem(code)).rejects.toMatchObject({ code: "invalid_grant" });
    await expect(authenticateAccessToken(deps, t.access_token)).rejects.toMatchObject({ status: 401 });
  });

  it("concorrência: só uma troca vence", async () => {
    const code = (await approve()).searchParams.get("code")!;
    const r = await Promise.allSettled([redeem(code), redeem(code)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("recusa outra audiência, aplicativo desconhecido e concessão não aceita", async () => {
    const code = (await approve()).searchParams.get("code")!;
    await expect(redeem(code, { resource: "https://outro.example/mcp" })).rejects.toMatchObject({ code: "invalid_target" });
    await expect(redeem(code, { clientId: "x" })).rejects.toMatchObject({ code: "invalid_client", status: 401 });
    await expect(redeem(code, { grantType: "client_credentials" })).rejects.toMatchObject({ code: "unsupported_grant_type" });
  });
});

describe("renovação", () => {
  it("troca o token; reapresentar o antigo derruba a conexão inteira", async () => {
    const first = await connect();
    const second = await refresh(first.refresh_token);
    expect(second.refresh_token).not.toBe(first.refresh_token);
    await expect(refresh(first.refresh_token)).rejects.toMatchObject({ code: "invalid_grant" });
    await expect(authenticateAccessToken(deps, second.access_token)).rejects.toMatchObject({ status: 401 });
    await expect(refresh(second.refresh_token)).rejects.toMatchObject({ code: "invalid_grant" });
  });

  it("não aceita token de acesso como renovação, nem o contrário, nem de outro aplicativo", async () => {
    const t = await connect();
    await expect(refresh(t.access_token)).rejects.toMatchObject({ code: "invalid_grant" });
    await expect(authenticateAccessToken(deps, t.refresh_token)).rejects.toMatchObject({ status: 401 });
    await expect(refresh(t.refresh_token, { clientId: CODE.clientId })).rejects.toMatchObject({ code: "invalid_grant" });
  });

  it("nada passa do fim da conexão", async () => {
    let t = await connect();
    for (let elapsed = 0; elapsed < CONNECTION_TTL_MS - 29 * 86_400_000; elapsed += 29 * 86_400_000) { clock += 29 * 86_400_000; t = await refresh(t.refresh_token); }
    clock = Date.parse("2026-12-27T12:00:00Z") + CONNECTION_TTL_MS;
    await expect(refresh(t.refresh_token)).rejects.toMatchObject({ code: "invalid_grant" });
    await expect(authenticateAccessToken(deps, t.access_token)).rejects.toMatchObject({ status: 401 });
  });
});

describe("revalidação a cada chamada", () => {
  it("token vencido, inexistente ou ausente", async () => {
    const t = await connect();
    clock += ACCESS_TTL_MS;
    for (const token of [t.access_token, "lga_inexistente", null, "x".repeat(500)]) await expect(authenticateAccessToken(deps, token)).rejects.toMatchObject({ status: 401 });
  });
  it("senha redefinida encerra a conexão", async () => {
    const t = await connect();
    user = { ...user, tokenVersion: 1 };
    await expect(authenticateAccessToken(deps, t.access_token)).rejects.toMatchObject({ status: 401 });
    expect([...mem.connections.values()][0]).toMatchObject({ status: "revoked", revokedReason: "sessoes_encerradas" });
  });
  it("vínculo encerrado, política desligada ou flag desligada: 403 na chamada seguinte", async () => {
    const t = await connect();
    membership = null;
    await expect(authenticateAccessToken(deps, t.access_token)).rejects.toMatchObject({ status: 403 });
    membership = { role: "operator", ativo: false, organizationId: ORG };
    await expect(authenticateAccessToken(deps, t.access_token)).rejects.toMatchObject({ status: 403 });
    membership = { role: "operator", ativo: true, organizationId: ORG };
    flag = false;
    await expect(authenticateAccessToken(deps, t.access_token)).rejects.toMatchObject({ status: 403 });
    await expect(refresh(t.refresh_token)).rejects.toMatchObject({ code: "invalid_grant" });
  });
  it("papel rebaixado ou escrita desligada reduzem os escopos na hora", async () => {
    const t = await connect();
    membership = { role: "viewer", ativo: true, organizationId: ORG };
    expect((await authenticateAccessToken(deps, t.access_token)).scopes).toEqual(["processos:ler"]);
    membership = { role: "owner", ativo: true, organizationId: ORG };
    await mem.store.savePolicy({ organizationId: ORG, enabled: true, writeEnabled: false, expectedRowVersion: 1, userId: 1, correlationId: "" });
    expect((await authenticateAccessToken(deps, t.access_token)).scopes).toEqual(["processos:ler"]);
  });
  it("credencial de outro endereço de servidor não vale aqui", async () => {
    const t = await connect();
    await expect(authenticateAccessToken({ ...deps, baseUrl: () => "https://outro.example" }, t.access_token)).rejects.toMatchObject({ status: 401 });
  });
  it("revogação pelo aplicativo exige o mesmo aplicativo", async () => {
    const t = await connect();
    await revokeByToken(deps, t.refresh_token, CODE.clientId);
    await expect(authenticateAccessToken(deps, t.access_token)).resolves.toBeTruthy();
    await revokeByToken(deps, t.refresh_token, CLAUDE.clientId);
    await expect(authenticateAccessToken(deps, t.access_token)).rejects.toMatchObject({ status: 401 });
  });
});
