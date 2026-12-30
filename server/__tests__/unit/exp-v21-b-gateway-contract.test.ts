/**
 * EXP-V21 B1–B3 — contrato HTTP/JSON-RPC do MCP Gateway e guardas estruturais. Servidor Express real em porta local; persistência em memória e
 * ferramentas interceptadas antes do banco (o caminho com MySQL e procedures reais é o smoke `exp-v21-b-gateway-mysql-smoke`).
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { User } from "../../../drizzle/schema";
import { MCP_CLIENTS } from "../../domain/mcp/clients";
import { InvalidCursorError, paginate, safeText, taskVersion } from "../../domain/mcp/output";
import { MCP_SCOPES, type McpScope } from "../../domain/mcp/scopes";
import { registerMcpGateway } from "../../mcp/gateway";
import { describeTool, MCP_TOOLS, McpToolError, type McpTool } from "../../mcp/tools";
import { approveAuthorization, exchangeToken, type McpAuthDeps, type McpPrincipal } from "../../services/mcp/authorizationService";
import { executeTool, type ExecutorDeps } from "../../services/mcp/toolExecutor";
import { resetRateLimit } from "../../services/rateLimiter";
import { createMemoryMcpStore } from "../helpers/mcpMemoryStore";

const ORG = 990011;
const mem = createMemoryMcpStore();
let base = "";
let server: Server;
const deps: McpAuthDeps = {
  store: mem.store, loadUser: async () => ({ id: 7, role: "user", tokenVersion: 0 }) as User, loadMembership: async () => ({ role: "operator", ativo: true, organizationId: ORG }),
  flagEnabled: async () => true, appReleased: async () => false, baseUrl: () => base, now: () => new Date(),
};

function memoryIdempotency(): ExecutorDeps["idempotency"] {
  const m = new Map<string, { op: string; hash?: string; response?: unknown; done: boolean }>();
  return {
    async check(key, _u, _o, op, hash) {
      const e = m.get(key);
      if (!e) { m.set(key, { op, hash, done: false }); return { status: "new" }; }
      return e.done ? { status: "completed", response: e.response, payloadMismatch: e.hash !== hash } : { status: "processing" };
    },
    async save(key, _u, _o, response) { m.set(key, { ...m.get(key)!, response, done: true }); },
    async fail(key) { m.delete(key); },
  };
}

async function token(scopes: McpScope[]): Promise<string> {
  const verifier = randomBytes(32).toString("base64url");
  const client = MCP_CLIENTS[0];
  const { redirectTo } = await approveAuthorization(deps, { userId: 7, organizationId: ORG, role: "operator", tokenVersion: 0, sessionAmr: "pwd", correlationId: "c" }, {
    responseType: "code", clientId: client.clientId, redirectUri: client.redirectUris[0], codeChallenge: createHash("sha256").update(verifier).digest("base64url"), codeChallengeMethod: "S256", scope: scopes.join(" "),
  }, scopes);
  const t = await exchangeToken(deps, { grantType: "authorization_code", clientId: client.clientId, code: new URL(redirectTo).searchParams.get("code")!, redirectUri: client.redirectUris[0], codeVerifier: verifier });
  return t.access_token;
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });
const META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": { name: "teste", version: "0" } };
const modern = (access: string, method: string, params: Record<string, unknown> = {}, over: Record<string, string> = {}) =>
  post({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: META } }, { authorization: `Bearer ${access}`, "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(method === "tools/call" ? { "mcp-name": String(params.name) } : {}), ...over });

beforeAll(async () => {
  const app = express();
  registerMcpGateway(app, { auth: deps, idempotency: memoryIdempotency() }); // antes dos leitores globais, como em produção
  app.use(express.json({ limit: "10mb" }));
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await mem.store.savePolicy({ organizationId: ORG, enabled: true, writeEnabled: true, expectedRowVersion: 0, userId: 1, correlationId: "" });
});
afterAll(() => new Promise<void>((r) => { server.close(() => r()); }));
beforeEach(() => { for (const ip of ["127.0.0.1", "::ffff:127.0.0.1"]) resetRateLimit(`mcp-falha:${ip}`, "api"); });

describe("descoberta e desafio", () => {
  it("o desafio anuncia todos os escopos, para o aplicativo poder pedir escrita", async () => {
    const r = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(r.status).toBe(401);
    for (const s of MCP_SCOPES) expect(r.headers.get("www-authenticate")).toContain(s);
  });
  it("corpo acima do limite é recusado antes de processar", async () => {
    const big = "x".repeat(2 * 1024 * 1024);
    expect((await post({ jsonrpc: "2.0", id: 1, method: "ping", params: { big } }, { authorization: `Bearer ${await token(["processos:ler"])}` })).status).toBe(413);
    const form = await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `code=${big}` });
    expect(form.status).toBe(413);
  });
  it("publica os metadados coerentes com o endereço", async () => {
    const pr = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
    expect(pr).toMatchObject({ resource: `${base}/mcp`, authorization_servers: [base] });
    const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    expect(as).toMatchObject({ issuer: base, code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], authorization_response_iss_parameter_supported: true });
  });
  it("sem credencial, com cookie ou com token na URL: 401 com o endereço dos metadados", async () => {
    for (const r of [await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }), await post({}, { cookie: "app_session_id=x" }), await fetch(`${base}/mcp?access_token=x`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })]) {
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toContain(`resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`);
    }
  });
  it("origem estranha é recusada; GET e DELETE não existem", async () => {
    const access = await token(["processos:ler"]);
    expect((await modern(access, "tools/list", {}, { origin: "https://exemplo.invalid" })).status).toBe(403);
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
    expect((await fetch(`${base}/mcp`, { method: "DELETE" })).status).toBe(405);
  });
  it("falhas repetidas de credencial são freadas sem afetar quem tem credencial válida", async () => {
    const access = await token(["processos:ler"]);
    let last = 0;
    for (let i = 0; i < 101; i++) last = (await post({}, { authorization: "Bearer lga_errado" })).status;
    expect(last).toBe(429);
    expect((await modern(access, "tools/list")).status).toBe(200);
  });
});

describe("troca de credencial por HTTP", () => {
  it("só aceita formulário e devolve o erro padronizado", async () => {
    expect((await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(400);
    const r = await fetch(`${base}/oauth/token`, { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", client_id: MCP_CLIENTS[0].clientId, refresh_token: "x" }) });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: "invalid_grant" });
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
});

describe("protocolo 2026-07-28", () => {
  it("discover e lista só com o que a conexão pode usar", async () => {
    const access = await token(["processos:ler"]);
    const d = await (await modern(access, "server/discover")).json();
    expect(d.result).toMatchObject({ resultType: "complete", supportedVersions: expect.arrayContaining(["2026-07-28", "2025-11-25"]), cacheScope: "private" });
    const l = await (await modern(access, "tools/list")).json();
    const names = l.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("buscar_processos");
    expect(names).not.toContain("criar_tarefa");
    expect(names).not.toContain("buscar_contratos");
  });
  it("confere cabeçalhos com o corpo", async () => {
    const access = await token(["processos:ler"]);
    for (const over of [{ "mcp-method": "tools/call" }, { "mcp-protocol-version": "2025-11-25" }]) {
      const r = await modern(access, "tools/list", {}, over);
      expect(r.status).toBe(400);
      expect((await r.json()).error.code).toBe(-32020);
    }
    const name = await modern(access, "tools/call", { name: "buscar_processos", arguments: {} }, { "mcp-name": "listar_prazos" });
    expect((await name.json()).error.code).toBe(-32020);
  });
  it("versão não suportada, método inexistente, lote e notificação", async () => {
    const access = await token(["processos:ler"]);
    const auth = { authorization: `Bearer ${access}` };
    const v = await post({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { ...META, "io.modelcontextprotocol/protocolVersion": "2099-01-01" } } }, { ...auth, "mcp-protocol-version": "2099-01-01", "mcp-method": "tools/list" });
    expect(v.status).toBe(400);
    expect((await v.json()).error).toMatchObject({ code: -32022, data: { requested: "2099-01-01" } });
    const m = await modern(access, "resources/list");
    expect(m.status).toBe(404);
    expect((await m.json()).error.code).toBe(-32601);
    expect((await post([{ jsonrpc: "2.0", id: 1, method: "ping" }], auth)).status).toBe(400);
    expect((await post({ jsonrpc: "2.0", method: "notifications/initialized" }, auth)).status).toBe(202);
  });
  it("ferramenta sem escopo concedido pede nova autorização com a união dos escopos", async () => {
    const access = await token(["processos:ler"]);
    const r = await modern(access, "tools/call", { name: "criar_tarefa", arguments: {} });
    expect(r.status).toBe(403);
    expect(r.headers.get("www-authenticate")).toMatch(/insufficient_scope.*processos:ler tarefas:escrever/);
    expect(mem.logs.at(-1)).toMatchObject({ tool: "criar_tarefa", outcome: "denied", errorCode: "INSUFFICIENT_SCOPE" });
  });
});

describe("clientes anteriores (initialize)", () => {
  it("negocia a versão conhecida e propõe a mais nova das anteriores quando não conhece", async () => {
    const access = await token(["processos:ler"]);
    const auth = { authorization: `Bearer ${access}` };
    const init = async (protocolVersion: string) => (await (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion, capabilities: {}, clientInfo: { name: "x", version: "1" } } }, auth)).json()).result;
    expect(await init("2025-06-18")).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });
    expect((await init("1999-01-01")).protocolVersion).toBe("2025-11-25");
    const list = await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { ...auth, "mcp-protocol-version": "2025-06-18" })).json();
    expect(list.result.resultType).toBeUndefined();
    expect(list.result.tools.length).toBeGreaterThan(0);
  });
});

// ─── Executor ───────────────────────────────────────────────────────────────

describe("execução de ferramenta", () => {
  const principal = { connection: { id: "con-1", organizationId: ORG, userId: 7, clientId: "x", clientName: "Claude", sessionAmr: "pwd" }, user: { id: 7 }, role: "operator", scopes: [...MCP_SCOPES] } as unknown as McpPrincipal;
  const fake = (over: Partial<McpTool>): McpTool => ({ name: "falsa", title: "", description: "", scope: "tarefas:escrever", write: true, input: z.object({ chave_idempotencia: z.string(), n: z.number().optional() }), run: async () => ({ data: { ok: 1 } }), ...over });
  const run = (d: ExecutorDeps, t: McpTool, args: unknown) => executeTool(d, principal, t, args, { correlationId: "corr-1" });
  let m: ReturnType<typeof createMemoryMcpStore>;
  let d: ExecutorDeps;
  beforeEach(() => { m = createMemoryMcpStore(); d = { store: m.store, idempotency: memoryIdempotency() }; resetRateLimit(`mcp:${ORG}:7`, "api"); });

  it("repetir com a mesma chave não repete o efeito; outros dados são recusados", async () => {
    let effects = 0;
    const t = fake({ run: async () => ({ data: { n: ++effects }, objectRef: "tarefa:1" }) });
    expect((await run(d, t, { chave_idempotencia: "chave-001" })).content).toMatchObject({ n: 1, repetida: false });
    expect((await run(d, t, { chave_idempotencia: "chave-001" })).content).toMatchObject({ n: 1, repetida: true });
    expect((await run(d, t, { chave_idempotencia: "chave-001", n: 2 })).content).toMatchObject({ erro: "CONFLICT" });
    expect(effects).toBe(1);
  });
  it("chamadas simultâneas com a mesma chave: um só efeito", async () => {
    let effects = 0;
    const t = fake({ run: async () => { await new Promise((r) => setTimeout(r, 10)); effects++; return { data: {} }; } });
    const r = await Promise.all([1, 2, 3].map(() => run(d, t, { chave_idempotencia: "chave-001" })));
    expect(effects).toBe(1);
    expect(r.filter((x) => !x.isError)).toHaveLength(1);
  });
  it("falha ao guardar o resultado depois do efeito não libera a chave", async () => {
    let effects = 0;
    d = { ...d, idempotency: { ...d.idempotency, save: async () => { throw new Error("banco fora"); } } };
    const t = fake({ run: async () => ({ data: { n: ++effects } }) });
    expect((await run(d, t, { chave_idempotencia: "chave-001" })).isError).toBe(false);
    expect((await run(d, t, { chave_idempotencia: "chave-001" })).content).toMatchObject({ erro: "CONFLICT" });
    expect(effects).toBe(1);
  });
  it("sem trilha, ferramenta que altera dados não executa", async () => {
    let effects = 0;
    m.setLogFailure(true);
    expect((await run(d, fake({ run: async () => { effects++; return { data: {} }; } }), { chave_idempotencia: "chave-001" })).isError).toBe(true);
    expect(effects).toBe(0);
  });
  it("registra início e desfecho com a mesma correlação, sem argumentos", async () => {
    await run(d, fake({}), { chave_idempotencia: "chave-secreta-1" });
    expect(m.logs.map((l) => [l.outcome, l.correlationId])).toEqual([["started", "corr-1"], ["ok", "corr-1"]]);
    expect(JSON.stringify(m.logs)).not.toContain("chave-secreta-1");
  });
  it("campo desconhecido é recusado (não há como passar órgão ou papel)", async () => {
    expect((await run(d, fake({}), { chave_idempotencia: "chave-001", organizationId: 1 })).content).toMatchObject({ erro: "BAD_REQUEST" });
  });
  it("erro interno não vaza detalhe; recusa de domínio chega explicada", async () => {
    const boom = await run(d, fake({ write: false, run: async () => { throw new Error("SELECT senha FROM users"); } }), { chave_idempotencia: "a" });
    expect(JSON.stringify(boom.content)).not.toContain("SELECT");
    expect(JSON.stringify(boom.content)).toContain("corr-1");
    const refused = await run(d, fake({ write: false, run: async () => { throw new TRPCError({ code: "FORBIDDEN", message: "Sem permissão." }); } }), { chave_idempotencia: "a" });
    expect(refused.content).toMatchObject({ erro: "FORBIDDEN", mensagem: "Sem permissão." });
    const conflict = await run(d, fake({ write: false, run: async () => { throw new McpToolError("CONFLICT", "Mudou."); } }), { chave_idempotencia: "a" });
    expect(conflict.content).toMatchObject({ erro: "CONFLICT" });
  });
  it("limite por pessoa no órgão, e as recusas acima dele não enchem a trilha", async () => {
    const t = fake({ write: false });
    let last = await run(d, t, { chave_idempotencia: "a" });
    for (let i = 0; i < 100; i++) last = await run(d, t, { chave_idempotencia: "a" });
    expect(last.content).toMatchObject({ erro: "TOO_MANY_REQUESTS" });
    const before = m.logs.length;
    for (let i = 0; i < 50; i++) await run(d, t, { chave_idempotencia: "a" });
    expect(m.logs.length - before).toBeLessThan(10);
  });
});

// ─── Domínio e estrutura ────────────────────────────────────────────────────

describe("minimização", () => {
  it("mascara CPF, e-mail e telefone e corta o texto", () => {
    const out = safeText("Falar com fulano@orgao.example, CPF 123.456.789-09, (44) 99999-1234.")!;
    expect(out).not.toMatch(/fulano@|123\.456|99999/);
    expect(safeText("a".repeat(500), 50)).toHaveLength(50);
    expect(safeText("  ")).toBeNull();
  });
  it("página pertence à consulta que a gerou", () => {
    const p1 = paginate([1, 2, 3], "a", undefined, 2);
    expect(p1).toMatchObject({ itens: [1, 2], total: 3 });
    expect(paginate([1, 2, 3], "a", p1.proxima_pagina!, 2)).toMatchObject({ itens: [3], proxima_pagina: null });
    expect(() => paginate([1, 2, 3], "b", p1.proxima_pagina!, 2)).toThrow(InvalidCursorError);
  });
  it("versão da tarefa muda com o conteúdo", () => {
    const t = { title: "a", description: null, status: "pendente", priority: "media", assignedTo: 1, deadline: null, type: "geral" };
    expect(taskVersion(t)).toBe(taskVersion({ ...t }));
    expect(taskVersion(t)).not.toBe(taskVersion({ ...t, status: "concluida" }));
  });
});

describe("lista fechada", () => {
  const source = readFileSync(new URL("../../mcp/tools.ts", import.meta.url), "utf8");
  it("nomes únicos, escopo coerente e idempotência em toda escrita", () => {
    expect(new Set(MCP_TOOLS.map((t) => t.name)).size).toBe(MCP_TOOLS.length);
    for (const t of MCP_TOOLS) {
      expect("chave_idempotencia" in t.input.shape, t.name).toBe(t.write);
      expect(describeTool(t).inputSchema, t.name).toMatchObject({ type: "object" });
    }
  });
  it("só chama as procedures desta relação", () => {
    const called = [...source.matchAll(/(\w+Router)\.createCaller\((?:ctx|\{ \.\.\.ctx, correlationId: [^}]+\})\)\.(\w+)\(/g)].map((m) => `${m[1]}.${m[2]}`)
      .concat([...source.matchAll(/\bcaller\.(\w+)\(/g)].map((m) => `procurementProcessRouter.${m[1]}`))
      .concat([...source.matchAll(/\bcentral\.(\w+)\(/g)].map((m) => `judgmentRouter.${m[1]}`));
    expect([...new Set(called)].sort()).toEqual([
      "contractWorkspaceRouter.createManual", "contractWorkspaceRouter.listContracts", "contractWorkspaceRouter.loadContract",
      "departmentOperationRouter.calendar", "departmentOperationRouter.inbox", "departmentOperationRouter.indicators", "departmentOperationRouter.monitoringPanel",
      "departmentTasksRouter.addComment", "departmentTasksRouter.create", "departmentTasksRouter.list", "departmentTasksRouter.listComments", "departmentTasksRouter.update",
      "directProcurementRouter.listProcesses", "directProcurementRouter.loadProcess", "judgmentRouter.bidder", "judgmentRouter.find", "judgmentRouter.generateDraft", "judgmentRouter.summary", "operationRecordRouter.createRecord",
      "procurementProcessRouter.createProcess", "procurementProcessRouter.generateDFD", "procurementProcessRouter.generateETP", "procurementProcessRouter.generateTR", "procurementProcessRouter.loadProcess",
      "taskRouter.getById",
    ]);
    expect(source).not.toMatch(/appRouter|controlCenter|from "\.\.\/db|drizzle-orm|storage/);
  });
  it("não existe ferramenta de ato oficial", () => {
    expect(MCP_TOOLS.map((t) => t.name).join(" ")).not.toMatch(/emitir|aprovar|assinar|habilitar|julgar|ratificar|publicar|ativar|excluir/);
  });
});
