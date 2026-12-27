/**
 * EXP-V21 (B) — MCP Gateway montado como no servidor, contra MySQL REAL e descartável: consentimento pelo router, troca de código e
 * chamadas por HTTP. Aplicativo simulado e dados sintéticos: é prova de mecanismo, não de conexão com um assistente real.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => { process.env.APP_BASE_URL = "https://licigov.teste.local"; });

const DB = process.env.DATABASE_URL;
const ORG = 953_501, ORG_B = 953_502;
const ADMIN = 953_511, OPERADOR = 953_512, VISUALIZADOR = 953_513;
const RESOURCE = "https://licigov.teste.local/mcp";
const CLIENT = "https://claude.ai/oauth/claude-code-client-metadata";
const REDIRECT = "http://127.0.0.1:43121/callback";
const RUN = Date.now().toString(36);
const OWN_TABLES = ["mcp_org_policies", "mcp_connections", "mcp_authorization_codes", "mcp_tokens", "mcp_access_log"];

let conn: Connection, server: Server, base: string;
let n = 0;

async function cleanup() {
  for (const t of [...OWN_TABLES, "procurement_processes"]) await conn.query(`DELETE FROM \`${t}\` WHERE organization_id IN (?, ?)`, [ORG, ORG_B]);
  await conn.query("DELETE FROM tasks WHERE createdBy IN (?, ?, ?)", [ADMIN, OPERADOR, VISUALIZADOR]);
  await conn.query("DELETE FROM idempotency_keys WHERE userId IN (?, ?, ?)", [ADMIN, OPERADOR, VISUALIZADOR]);
  await conn.query("DELETE FROM tenant_feature_flags WHERE organizationId IN (?, ?)", [ORG, ORG_B]);
  await conn.query("DELETE FROM organization_members WHERE organizationId IN (?, ?)", [ORG, ORG_B]);
  await conn.query("DELETE FROM users WHERE id IN (?, ?, ?)", [ADMIN, OPERADOR, VISUALIZADOR]);
  await conn.query("DELETE FROM organizations WHERE id IN (?, ?)", [ORG, ORG_B]);
}
async function caller(userId: number, org = ORG) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: "Pessoa Sintética", email: `u${userId}@teste.local`, tokenVersion: 0 }, req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
    sessionAmr: "pwd", correlationId: `smoke-b-${RUN}-${++n}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const token = async (fields: Record<string, string>) => {
  const r = await fetch(`${base}/oauth/token`, { method: "POST", body: new URLSearchParams({ client_id: CLIENT, ...fields }) });
  return { status: r.status, body: await r.json() as { access_token: string; refresh_token: string; error?: string } };
};
/** Consentimento da pessoa e troca do código, como faz o aplicativo. */
async function connect(userId: number, selectedScopes: string[], org = ORG) {
  const verifier = randomBytes(32).toString("base64url");
  const { redirectTo } = await (await caller(userId, org)).mcpConnections.approveAuthorization({
    responseType: "code", clientId: CLIENT, redirectUri: REDIRECT, codeChallenge: createHash("sha256").update(verifier).digest("base64url"), codeChallengeMethod: "S256",
    state: "s1", scope: selectedScopes.join(" "), resource: RESOURCE, selectedScopes: selectedScopes as never, organizationId: org,
  });
  const code = new URL(redirectTo).searchParams.get("code")!;
  const exchange = { grant_type: "authorization_code", code, redirect_uri: REDIRECT, code_verifier: verifier, resource: RESOURCE };
  return { ...(await token(exchange)).body, exchange };
}
async function rpc(access: string | null, method: string, params: unknown = {}) {
  const r = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", ...(access ? { authorization: `Bearer ${access}` } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const text = await r.text();
  return { status: r.status, challenge: r.headers.get("www-authenticate"), body: text ? JSON.parse(text) as { result?: { tools?: { name: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> }; error?: unknown } : null };
}
const call = (access: string, name: string, args: Record<string, unknown> = {}) => rpc(access, "tools/call", { name, arguments: args });
const count = async (sql: string, p: unknown[] = []) => Number((await conn.query<RowDataPacket[]>(sql, p))[0][0]!.n);

describe.skipIf(!DB)("Smoke MySQL real — MCP Gateway integrado", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await cleanup();
    for (const id of [ORG, ORG_B]) await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1)", [id, `Órgão Sintético ${id}`, `sintetico-${id}`]);
    for (const id of [ADMIN, OPERADOR, VISUALIZADOR]) await conn.execute("INSERT INTO users (id, openId, name, email, role) VALUES (?, ?, 'Pessoa Sintética', ?, 'user')", [id, `open-${id}`, `u${id}@teste.local`]);
    for (const [org, user, role] of [[ORG, ADMIN, "admin"], [ORG, OPERADOR, "operator"], [ORG, VISUALIZADOR, "viewer"], [ORG_B, OPERADOR, "operator"]] as const) await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, user, role]);
    const { createProcurementWorkspace } = await import("../../domain/procurementProcess");
    const { insertProcess } = await import("../../db/procurement");
    for (const [org, object] of [[ORG, "Cadeiras sintéticas A"], [ORG_B, "Cadeiras sintéticas B"]] as const) {
      await insertProcess(createProcurementWorkspace({ organizationId: org, processNumber: `${org}/2026`, object, startOption: "criar_dfd", responsibleUser: OPERADOR, correlationId: randomUUID() }));
    }
    const { registerMcpGateway } = await import("../../mcp/gateway");
    const app = express();
    registerMcpGateway(app);
    app.use(express.json({ limit: "10mb" }));
    server = await new Promise<Server>((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);
  afterAll(async () => { server?.close(); if (conn) { await cleanup(); await conn.end(); } });

  it("desligado por padrão: exige a flag e, depois dela, a política do próprio órgão", async () => {
    await expect(connect(OPERADOR, ["processos:ler"])).rejects.toMatchObject({ code: "FORBIDDEN" });
    const { setTenantFlag } = await import("../../services/featureFlagAdminService");
    await setTenantFlag({ flagName: "FF_MCP_GATEWAY", organizationId: ORG, enabled: true, reason: "ensaio sintético", actorUserId: ADMIN, idempotencyKey: `flag-${RUN}`, correlationId: `flag-${RUN}` });
    await expect(connect(OPERADOR, ["processos:ler"])).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect((await caller(OPERADOR)).mcpConnections.setPolicy({ enabled: true, writeEnabled: true, expectedRowVersion: 0 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await (await caller(ADMIN)).mcpConnections.setPolicy({ enabled: true, writeEnabled: true, expectedRowVersion: 0 });
    expect((await (await caller(OPERADOR)).mcpConnections.overview()).availability).toBe("available");
  }, 60_000);

  it("conecta, lista e consulta só o órgão autorizado; sem credencial é recusado com o endereço da autorização", async () => {
    const anonymous = await rpc(null, "tools/list");
    expect(anonymous.status).toBe(401);
    expect(anonymous.challenge).toContain("/.well-known/oauth-protected-resource/mcp");
    const { access_token: access } = await connect(OPERADOR, ["processos:ler"]);
    const names = (await rpc(access, "tools/list")).body!.result!.tools!.map((t) => t.name);
    expect(names).toContain("buscar_processos");
    expect(names).not.toContain("criar_tarefa");
    const found = JSON.stringify((await call(access, "buscar_processos")).body!.result);
    expect(found).toContain("Cadeiras sintéticas A");
    expect(found).not.toContain("Cadeiras sintéticas B");
    expect((await call(access, "criar_tarefa", { chave_idempotencia: "tarefa-00000", titulo: "x" })).status).toBe(403);
    // O banco guarda só o hash da credencial.
    expect(await count("SELECT COUNT(*) n FROM mcp_tokens WHERE token_hash = ?", [access])).toBe(0);
  }, 60_000);

  it("escrita é idempotente, fica na trilha e o visualizador não ganha escrita", async () => {
    const { access_token: access } = await connect(OPERADOR, ["tarefas:ler", "tarefas:escrever"]);
    const args = { chave_idempotencia: `tarefa-${RUN}`, titulo: `Tarefa sintética ${RUN}` };
    const [a, b] = [await call(access, "criar_tarefa", args), await call(access, "criar_tarefa", args)];
    expect([a, b].map((x) => x.body!.result!.isError)).toEqual([false, false]);
    expect(b.body!.result!.structuredContent!.repetida).toBe(true);
    expect((await call(access, "criar_tarefa", { ...args, titulo: "outra" })).body!.result!.isError).toBe(true);
    expect(await count("SELECT COUNT(*) n FROM tasks WHERE title = ? AND organizationId = ?", [args.titulo, ORG])).toBe(1);
    expect(await count("SELECT COUNT(*) n FROM mcp_access_log WHERE organization_id = ? AND tool = 'criar_tarefa' AND outcome = 'started'", [ORG])).toBeGreaterThan(0);
    await expect(connect(VISUALIZADOR, ["tarefas:escrever"])).rejects.toMatchObject({ code: "BAD_REQUEST" });
  }, 60_000);

  it("código e renovação reapresentados derrubam a conexão; vínculo revogado perde o acesso na chamada seguinte", async () => {
    const first = await connect(OPERADOR, ["processos:ler"]);
    expect((await token(first.exchange)).status).toBe(400);
    expect((await rpc(first.access_token, "tools/list")).status).toBe(401);

    const second = await connect(OPERADOR, ["processos:ler"]);
    const renew = { grant_type: "refresh_token", refresh_token: second.refresh_token };
    const renewed = await token(renew);
    expect(renewed.status).toBe(200);
    expect((await token(renew)).status).toBe(400);
    expect((await rpc(renewed.body.access_token, "tools/list")).status).toBe(401);

    const third = await connect(OPERADOR, ["processos:ler"]);
    await conn.execute("UPDATE organization_members SET ativo = 0 WHERE organizationId = ? AND userId = ?", [ORG, OPERADOR]);
    try { expect((await rpc(third.access_token, "tools/list")).status).toBe(403); } finally {
      await conn.execute("UPDATE organization_members SET ativo = 1 WHERE organizationId = ? AND userId = ?", [ORG, OPERADOR]);
    }
    expect((await rpc(third.access_token, "tools/list")).status).toBe(200);
    await (await caller(ADMIN)).mcpConnections.setPolicy({ enabled: false, writeEnabled: false, expectedRowVersion: 1 });
    expect((await rpc(third.access_token, "tools/list")).status).toBe(403);
  }, 60_000);
});
