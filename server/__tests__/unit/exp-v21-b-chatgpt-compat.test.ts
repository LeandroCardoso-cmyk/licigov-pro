/**
 * MCP-CHATGPT-COMPAT-01 — compatibilidade OAuth/CIMD do gateway com o ChatGPT, sem rede externa e sem conta real.
 *
 * O "aplicativo" daqui é um simulador que segue as regras publicadas em https://developers.openai.com/plugins/build/auth: descobre o servidor
 * pelo desafio 401, só usa a identidade estável se os metadados a sustentam e confere `iss` ANTES de trocar o código. O documento em
 * `fixtures/chatgpt-client-metadata.json` foi montado a partir da documentação, não baixado de chatgpt.com;
 * a preferência singular `private_key_jwt` é hipótese do teste, para provar que ela não impede o método comum `none`.
 * No produto o ChatGPT está DESLIGADO: os cenários de compatibilidade o ligam só na memória do teste.
 * MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED: o consentimento é acionado pelo teste, não por uma pessoa.
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgRole, User } from "../../../drizzle/schema";
import { findMcpClient, isRedirectAllowed, MCP_CLIENTS } from "../../domain/mcp/clients";
import { MCP_SCOPE_INFO, MCP_SCOPES, type McpScope } from "../../domain/mcp/scopes";
import { authorizationServerMetadata, protectedResourceMetadata, registerMcpGateway } from "../../mcp/gateway";
import { MCP_TOOLS } from "../../mcp/tools";
import { approveAuthorization, denyAuthorization, describeAuthorization, type AuthorizationRequest, type McpAuthDeps } from "../../services/mcp/authorizationService";
import { defaultIdempotency } from "../../services/mcp/toolExecutor";
import { resetRateLimit } from "../../services/rateLimiter";
import { CHATGPT_CLIENT_ID as CLIENT_ID, setChatgptAvailableForTest } from "../helpers/mcpChatgptCatalog";
import { createMemoryMcpStore } from "../helpers/mcpMemoryStore";

const SHIPPED = structuredClone(MCP_CLIENTS); // catálogo como vai para o produto, antes de qualquer ajuste do teste
const CALLBACK = "https://chatgpt.com/connector_platform_oauth_redirect";
const ORG_A = 990021;
const ORG_B = 990022;
const doc = JSON.parse(readFileSync(new URL("../fixtures/chatgpt-client-metadata.json", import.meta.url), "utf8")) as {
  client_id: string; redirect_uris: string[]; token_endpoint_auth_method: string; token_endpoint_auth_methods_supported: string[];
};

let mem = createMemoryMcpStore();
let base = "";
let server: Server;
let flags: Set<number>;
let roles: Map<number, OrgRole>;
const deps: McpAuthDeps = {
  get store() { return mem.store; },
  loadUser: async () => ({ id: 7, role: "user", tokenVersion: 0 }) as User,
  loadMembership: async (_u, org) => (roles.has(org) ? { role: roles.get(org)!, ativo: true, organizationId: org } : null),
  flagEnabled: async (org) => flags.has(org), baseUrl: () => base, now: () => new Date(),
};

beforeAll(async () => {
  const app = express();
  registerMcpGateway(app, { auth: deps, idempotency: defaultIdempotency });
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => setChatgptAvailableForTest(false));
afterAll(() => new Promise<void>((r) => { server.close(() => r()); }));
beforeEach(async () => {
  setChatgptAvailableForTest(true);
  mem = createMemoryMcpStore();
  flags = new Set([ORG_A, ORG_B]);
  roles = new Map([[ORG_A, "operator"], [ORG_B, "viewer"]]);
  for (const organizationId of [ORG_A, ORG_B]) await mem.store.savePolicy({ organizationId, enabled: true, writeEnabled: true, expectedRowVersion: 0, userId: 1, correlationId: "" });
  for (const ip of ["127.0.0.1", "::ffff:127.0.0.1"]) resetRateLimit(`mcp-falha:${ip}`, "api");
});

type Json = Record<string, unknown>;
const verifier = randomBytes(32).toString("base64url");
const request = (over: Partial<AuthorizationRequest> = {}): AuthorizationRequest => ({
  responseType: "code", clientId: CLIENT_ID, redirectUri: CALLBACK, codeChallenge: createHash("sha256").update(verifier).digest("base64url"), codeChallengeMethod: "S256",
  state: "estado opaco/+&=", scope: MCP_SCOPES.join(" "), resource: `${base}/mcp`, ...over,
});
const actor = (organizationId = ORG_A) => ({ userId: 7, organizationId, role: roles.get(organizationId)!, tokenVersion: 0, sessionAmr: "pwd" as const, correlationId: "c-1" });
const approve = async (over: Partial<AuthorizationRequest> = {}, org = ORG_A, scopes: readonly McpScope[] = MCP_SCOPES) => new URL((await approveAuthorization(deps, actor(org), request(over), scopes)).redirectTo);
const post = async (path: string, body: Record<string, string>) => {
  const r = await fetch(`${base}${path}`, { method: "POST", body: new URLSearchParams(body) });
  const text = await r.text();
  return { status: r.status, body: (text ? JSON.parse(text) : {}) as Record<string, string> };
};
const redeem = (code: string, over: Record<string, string> = {}) =>
  post("/oauth/token", { grant_type: "authorization_code", client_id: CLIENT_ID, code, redirect_uri: CALLBACK, code_verifier: verifier, resource: `${base}/mcp`, ...over });
const refresh = (refresh_token: string, over: Record<string, string> = {}) => post("/oauth/token", { grant_type: "refresh_token", client_id: CLIENT_ID, refresh_token, resource: `${base}/mcp`, ...over });
const connect = async (org = ORG_A) => { const t = await redeem((await approve({}, org)).searchParams.get("code")!); expect(t.status).toBe(200); return t.body; };
const rpc = (access: string | null, method: string, params: Json = {}) => fetch(`${base}/mcp`, {
  method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-11-25", ...(access ? { authorization: `Bearer ${access}` } : {}) },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
});

/** Regra de elegibilidade da identidade estável, do lado do ChatGPT: comparação exata, sem normalizar. */
function stableIdentityEligible(resource: Json, as: Json): boolean {
  return as.authorization_response_iss_parameter_supported === true && as.client_id_metadata_document_supported === true
    && typeof as.issuer === "string" && Array.isArray(resource.authorization_servers) && resource.authorization_servers.includes(as.issuer);
}
/** Conferência que antecede a troca do código (RFC 9207 §2.4). */
const issAccepted = (response: URL, as: Json): boolean => response.searchParams.getAll("iss").length === 1 && response.searchParams.get("iss") === as.issuer;

describe("ChatGPT desligado, como vai para o produto", () => {
  beforeEach(() => setChatgptAvailableForTest(SHIPPED.find((c) => c.clientId === CLIENT_ID)!.available));

  it("o catálogo sai com o ChatGPT desligado e só Claude e Claude Code ligados", () => {
    expect(SHIPPED.map((c) => [c.name, c.available])).toEqual([["Claude", true], ["Claude Code", true], ["ChatGPT", false]]);
    expect(findMcpClient(CLIENT_ID)).toBeNull();
  });
  it("com flag, política e escrita ligadas nos dois órgãos, tela, autorização e recusa são barradas e nada é gravado", async () => {
    for (const org of [ORG_A, ORG_B]) {
      await expect(describeAuthorization(deps, actor(org), request())).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(approve({}, org)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(() => denyAuthorization(deps, request())).toThrow();
    expect([mem.connections.size, mem.codes.size, mem.tokens.size, mem.logs.length]).toEqual([0, 0, 0, 0]);
  });
  it("conexão e código que já existiam param na hora: uso, troca e renovação; revogar continua possível", async () => {
    setChatgptAvailableForTest(true);
    const t = await connect();
    const pending = (await approve()).searchParams.get("code")!;
    setChatgptAvailableForTest(false);
    for (const method of ["initialize", "tools/list", "tools/call"]) expect((await rpc(t.access_token, method, { name: "buscar_processos" })).status, method).toBe(401);
    expect(await redeem(pending)).toMatchObject({ status: 401, body: { error: "invalid_client" } });
    expect(await refresh(t.refresh_token)).toMatchObject({ status: 401, body: { error: "invalid_client" } });
    // Trocar de identidade não contorna: o código e a renovação são de quem os pediu.
    for (const c of MCP_CLIENTS.filter((x) => x.available)) {
      expect((await redeem(pending, { client_id: c.clientId })).body.error).toBe("invalid_grant");
      expect((await refresh(t.refresh_token, { client_id: c.clientId })).body.error).toBe("invalid_grant");
      await expect(approve({ clientId: c.clientId })).rejects.toMatchObject({ code: "BAD_REQUEST" }); // retorno do ChatGPT
    }
    await post("/oauth/revoke", { token: t.refresh_token, client_id: CLIENT_ID });
    expect([...mem.connections.values()].find((c) => c.status === "revoked")).toBeTruthy();
  });
  it("o Claude segue funcionando no mesmo órgão", async () => {
    const claude = MCP_CLIENTS[0];
    const code = (await approve({ clientId: claude.clientId, redirectUri: claude.redirectUris[0] })).searchParams.get("code")!;
    const t = await redeem(code, { client_id: claude.clientId, redirect_uri: claude.redirectUris[0] });
    expect(t.status).toBe(200);
    expect((await rpc(t.body.access_token, "tools/list")).status).toBe(200);
    expect((await refresh(t.body.refresh_token, { client_id: claude.clientId })).status).toBe(200);
  });
});

describe("identidade estável", () => {
  it("o catálogo tem exatamente a identidade e o retorno do documento do ChatGPT", () => {
    expect(findMcpClient(doc.client_id)).toMatchObject({ name: "ChatGPT", clientId: CLIENT_ID, redirectUris: [CALLBACK], allowLoopback: false, loopbackPaths: [] });
    expect(doc.redirect_uris).toEqual([CALLBACK]);
  });
  it("o método comum é `none`, mesmo com preferência singular diferente", () => {
    const offered = authorizationServerMetadata(deps).token_endpoint_auth_methods_supported as string[];
    expect(doc.token_endpoint_auth_method).not.toBe("none");
    expect(doc.token_endpoint_auth_methods_supported.filter((m) => offered.includes(m))).toEqual(["none"]);
  });
  it.each([
    "licigov-chatgpt", "https://chatgpt.com/oauth/abc123/client.json", "https://chatgpt.com/oauth/{callback_id}/client.json", "https://chatgpt.com/oauth/client.json/", "https://chatgpt.com/oauth/client.json?x=1",
    "https://chatgpt.com/oauth/client.json#x", "http://chatgpt.com/oauth/client.json", "https://ChatGPT.com/oauth/client.json", "https://chatgpt.com:443/oauth/client.json", "https://chatgpt.com./oauth/client.json",
    "https://chatgpt.com.exemplo.invalid/oauth/client.json", "https://chat.openai.com/oauth/client.json", "https://chatgpt.com/oauth/../oauth/client.json", " https://chatgpt.com/oauth/client.json", "",
  ])("recusa o identificador %j na tela e na troca", async (clientId) => {
    await expect(approve({ clientId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(() => denyAuthorization(deps, request({ clientId }))).toThrow();
    expect(await redeem("x", { client_id: clientId })).toMatchObject({ status: 401, body: { error: "invalid_client" } });
    expect(mem.connections.size).toBe(0);
  });
  it.each([
    "https://chatgpt.com/connector/oauth/abc123", "https://chatgpt.com/connector/oauth/*", `${CALLBACK}/`, `${CALLBACK}?x=1`, `${CALLBACK}#x`, `${CALLBACK}/../x`, "https://chatgpt.com/", "https://chatgpt.com/Connector_platform_oauth_redirect",
    "http://chatgpt.com/connector_platform_oauth_redirect", "https://www.chatgpt.com/connector_platform_oauth_redirect", "https://chatgpt.com:8443/connector_platform_oauth_redirect", "https://chatgpt.com.exemplo.invalid/connector_platform_oauth_redirect",
    "https://chatgpt.com@exemplo.invalid/connector_platform_oauth_redirect", "https://chatgрt.com/connector_platform_oauth_redirect", "http://localhost/connector_platform_oauth_redirect", "http://127.0.0.1:3000/callback", "https://claude.ai/api/mcp/auth_callback", "",
  ])("recusa o retorno %j sem redirecionar, inclusive ao negar", async (redirectUri) => {
    expect(isRedirectAllowed(findMcpClient(CLIENT_ID)!, redirectUri)).toBe(false);
    await expect(approve({ redirectUri })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(() => denyAuthorization(deps, request({ redirectUri }))).toThrow();
  });
  it("os aplicativos não emprestam retorno entre si", async () => {
    for (const c of MCP_CLIENTS.filter((x) => x.clientId !== CLIENT_ID)) await expect(approve({ clientId: c.clientId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("emissor (RFC 9207)", () => {
  it("o servidor sustenta a identidade estável; sem qualquer um dos requisitos, não", () => {
    const pr = protectedResourceMetadata(deps);
    const as = authorizationServerMetadata(deps);
    expect(stableIdentityEligible(pr, as)).toBe(true);
    for (const broken of [{ issuer: `${base}/` }, { issuer: undefined }, { authorization_response_iss_parameter_supported: undefined }, { client_id_metadata_document_supported: false }]) expect(stableIdentityEligible(pr, { ...as, ...broken })).toBe(false);
  });
  it.each(["https://licigov.example", "https://LiciGov.example:8443", "https://licigov.example/base"])("com o endereço %s, sucesso e recusa de TODO aplicativo levam o mesmo emissor dos metadados", async (address) => {
    const d: McpAuthDeps = { ...deps, store: mem.store, baseUrl: () => address };
    const as = authorizationServerMetadata(d);
    expect(protectedResourceMetadata(d).authorization_servers).toEqual([as.issuer]);
    for (const c of MCP_CLIENTS) {
      const r = request({ clientId: c.clientId, redirectUri: c.redirectUris[0] ?? "http://localhost:3118/callback", resource: `${address}/mcp` });
      const ok = new URL((await approveAuthorization(d, actor(), r, ["processos:ler"])).redirectTo);
      const no = new URL(denyAuthorization(d, r).redirectTo);
      for (const u of [ok, no]) {
        expect(issAccepted(u, as), c.name).toBe(true);
        expect(u.searchParams.getAll("state")).toEqual(["estado opaco/+&="]);
        expect(u.origin + u.pathname).toBe(r.redirectUri);
      }
      expect([ok.searchParams.has("code"), ok.searchParams.has("error"), no.searchParams.has("code"), no.searchParams.get("error")]).toEqual([true, false, false, "access_denied"]);
    }
  });
  it("aplicativo que recebe `iss` ausente, divergente ou repetido não troca o código", async () => {
    const as = authorizationServerMetadata(deps);
    const response = await approve();
    expect(issAccepted(response, as)).toBe(true);
    const variant = (f: (u: URL) => void) => { const u = new URL(response); f(u); return issAccepted(u, as); };
    expect(variant((u) => u.searchParams.delete("iss"))).toBe(false);
    expect(variant((u) => u.searchParams.set("iss", `${base}/`))).toBe(false);
    expect(variant((u) => u.searchParams.append("iss", base))).toBe(false);
  });
  it("sem `state` no pedido, a resposta não inventa um", async () => {
    expect((await approve({ state: undefined })).searchParams.has("state")).toBe(false);
  });
});

describe("pedido e credenciais", () => {
  it.each([
    ["PKCE plain", { codeChallengeMethod: "plain" }], ["PKCE ausente", { codeChallenge: "" }], ["método ausente", { codeChallengeMethod: "" }], ["outro recurso", { resource: "https://outro.example/mcp" }],
    ["tipo implícito", { responseType: "token" }], ["só escopo desconhecido", { scope: "admin:tudo" }],
  ])("recusa %s e nada é redirecionado", async (_n, over) => {
    await expect(approve(over)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(() => denyAuthorization(deps, request(over))).toThrow();
  });
  it("recurso parecido não passa; pedido sem escopo recebe só consulta", async () => {
    for (const resource of [`${base}/mcp/`, base, `${base}/MCP`]) await expect(approve({ resource })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await approve({ scope: undefined });
    expect([...mem.connections.values()][0].scopes.filter((s) => MCP_SCOPE_INFO[s].write)).toEqual([]);
  });
  it("jornada: desafio, metadados, consentimento, emissor, troca, uso, renovação e revogação, sem nenhuma chamada para fora", async () => {
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      if (!String(input).startsWith(base)) throw new Error(`rede externa: ${String(input)}`);
      return real(input, init);
    });
    try {
      const challenge = (await rpc(null, "tools/list")).headers.get("www-authenticate") ?? "";
      const pr = await (await fetch(/resource_metadata="([^"]+)"/.exec(challenge)![1])).json() as Json;
      const as = await (await fetch(`${(pr.authorization_servers as string[])[0]}/.well-known/oauth-authorization-server`)).json() as Json;
      expect(stableIdentityEligible(pr, as)).toBe(true);
      expect(as.code_challenge_methods_supported).toEqual(["S256"]);
      const screen = await describeAuthorization(deps, actor(), request({ resource: String(pr.resource) }));
      expect(screen).toMatchObject({ clientName: "ChatGPT", redirectHost: "chatgpt.com", loopback: false, unavailable: null });
      const back = await approve({ resource: String(pr.resource) });
      expect(issAccepted(back, as)).toBe(true);
      const first = await redeem(back.searchParams.get("code")!);
      expect(first).toMatchObject({ status: 200, body: { token_type: "Bearer" } });
      expect((await rpc(first.body.access_token, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "simulador", version: "0" } })).status).toBe(200);
      const listed = await (await rpc(first.body.access_token, "tools/list")).json() as { result: { tools: { name: string }[] } };
      expect(listed.result.tools.map((t) => t.name).sort()).toEqual(MCP_TOOLS.map((t) => t.name).sort());
      const second = await refresh(first.body.refresh_token);
      expect(second.status).toBe(200);
      await post("/oauth/revoke", { token: second.body.refresh_token, client_id: MCP_CLIENTS[0].clientId });
      expect((await rpc(second.body.access_token, "tools/list")).status).toBe(200); // outro aplicativo não revoga
      await post("/oauth/revoke", { token: second.body.refresh_token, client_id: CLIENT_ID });
      expect((await rpc(second.body.access_token, "tools/list")).status).toBe(401);
      expect(spy).toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
  it("a troca confere verificador, retorno, recurso e aplicativo; o código repetido derruba a conexão", async () => {
    const code = (await approve()).searchParams.get("code")!;
    expect((await redeem(code, { code_verifier: randomBytes(32).toString("base64url") })).body.error).toBe("invalid_grant");
    expect((await redeem(code, { redirect_uri: "https://chatgpt.com/connector/oauth/abc123" })).body.error).toBe("invalid_grant");
    expect((await redeem(code, { client_id: MCP_CLIENTS[0].clientId })).body.error).toBe("invalid_grant");
    expect((await redeem(code, { resource: "https://outro.example/mcp" })).body.error).toBe("invalid_target");
    const ok = await redeem(code);
    expect(ok.status).toBe(200);
    expect((await redeem(code)).body.error).toBe("invalid_grant");
    expect((await rpc(ok.body.access_token, "tools/list")).status).toBe(401);
  });
  it("renovação: outro recurso ou aplicativo recusados; reapresentar a anterior derruba a conexão", async () => {
    const t = await connect();
    expect((await refresh(t.refresh_token, { resource: "https://outro.example/mcp" })).body.error).toBe("invalid_target");
    expect((await refresh(t.refresh_token, { client_id: MCP_CLIENTS[0].clientId })).body.error).toBe("invalid_grant");
    const next = await refresh(t.refresh_token);
    expect(next.status).toBe(200);
    expect((await refresh(t.refresh_token)).body.error).toBe("invalid_grant");
    expect((await rpc(next.body.access_token, "tools/list")).status).toBe(401);
  });
});

describe("alçadas do órgão continuam valendo para o ChatGPT", () => {
  it("flag ou política desligada: não autoriza, e a conexão existente para", async () => {
    const t = await connect();
    flags.delete(ORG_A);
    await expect(approve()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await rpc(t.access_token, "tools/list")).status).toBe(403);
    expect((await refresh(t.refresh_token)).body.error).toBe("invalid_grant");
    flags.add(ORG_A);
    await mem.store.savePolicy({ organizationId: ORG_A, enabled: false, writeEnabled: false, expectedRowVersion: 1, userId: 1, correlationId: "" });
    await expect(approve()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await rpc(t.access_token, "tools/list")).status).toBe(403);
  });
  it("dois órgãos: a conexão fica presa ao seu, e Visualizador só recebe consulta", async () => {
    const a = await connect(ORG_A);
    const b = await connect(ORG_B);
    expect([...mem.connections.values()].map((c) => [c.organizationId, c.clientName])).toEqual([[ORG_A, "ChatGPT"], [ORG_B, "ChatGPT"]]);
    const names = async (access: string) => ((await (await rpc(access, "tools/list")).json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    expect((await names(b.access_token)).sort()).toEqual(MCP_TOOLS.filter((t) => !t.write).map((t) => t.name).sort());
    expect((await rpc(b.access_token, "tools/call", { name: "criar_tarefa", arguments: {} })).status).toBe(403);
    flags.delete(ORG_B);
    expect((await rpc(b.access_token, "tools/list")).status).toBe(403);
    expect((await names(a.access_token)).length).toBe(MCP_TOOLS.length);
  });
});

describe("contratos preservados", () => {
  it("Claude e Claude Code seguem com a mesma identidade", () => {
    expect(MCP_CLIENTS.slice(0, 2)).toMatchObject([
      { clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata", name: "Claude", redirectUris: ["https://claude.ai/api/mcp/auth_callback"], allowLoopback: false, available: true },
      { clientId: "https://claude.ai/oauth/claude-code-client-metadata", name: "Claude Code", redirectUris: [], allowLoopback: true, loopbackPaths: ["/callback"], available: true },
    ]);
    expect(MCP_CLIENTS).toHaveLength(3);
  });
  it("dezenove ferramentas: onze de consulta e oito de preparação", () => {
    expect([MCP_TOOLS.length, MCP_TOOLS.filter((t) => t.write).length]).toEqual([19, 8]);
  });
  it("nenhuma origem de navegador nova é aceita", async () => {
    const t = await connect();
    for (const origin of ["https://chatgpt.com", "https://claude.ai", "null"]) {
      const r = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t.access_token}`, origin }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
      expect([r.status, r.headers.get("access-control-allow-origin")]).toEqual([403, null]);
    }
  });
});
