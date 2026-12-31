/**
 * EXP-V21 B1 — autorização do MCP Gateway (OAuth 2.1, código + PKCE S256, clientes públicos).
 *
 * Quem consente é a pessoa com sessão normal na plataforma; o aplicativo recebe credenciais próprias, revogáveis e restritas a UM órgão.
 * Nada aqui concede autoridade: a cada chamada a identidade, o vínculo, o papel, a política do órgão e a flag são relidos.
 */
import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { OrganizationMember, OrgRole, User } from "../../../drizzle/schema";
import { EMAIL_CONFIG } from "../../config/email";
import { getUserById } from "../../db";
import { mysqlMcpStore } from "../../db/mcpStore";
import { findMcpClient, isLoopbackRedirect, isRedirectAllowed, type McpClient } from "../../domain/mcp/clients";
import { CODE_CHALLENGE, newSecret, sha256Hex, stableStringify, verifyPkceS256 } from "../../domain/mcp/crypto";
import { effectiveScopes, MCP_SCOPE_INFO, MCP_SCOPES, parseScopeParameter, roleAllowsScope, type McpScope } from "../../domain/mcp/scopes";
import type { McpConnection, McpStore, McpTokenRow } from "../../domain/mcp/store";
import { isExplicitlyEnabledForTenant, isFeatureEnabled } from "../featureFlagService";
import { serviceLogger } from "../observabilityService";
import { getMembership } from "../tenantService";

const log = serviceLogger("McpAuthorization");

export const MCP_FLAG = "FF_MCP_GATEWAY";
export const CODE_TTL_MS = 60_000;
export const ACCESS_TTL_MS = 30 * 60_000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60_000;
export const CONNECTION_TTL_MS = 90 * 24 * 60 * 60_000;

/** `id` e `updatedAt` identificam a versão do vínculo; sem eles, aplicativo controlado é recusado. */
export type McpMembership = Pick<OrganizationMember, "role" | "ativo" | "organizationId"> & Partial<Pick<OrganizationMember, "id" | "updatedAt">>;

export interface McpAuthDeps {
  readonly store: McpStore;
  readonly loadUser: (id: number) => Promise<User | null | undefined>;
  readonly loadMembership: (userId: number, organizationId: number) => Promise<McpMembership | null>;
  readonly flagEnabled: (organizationId: number) => Promise<boolean>;
  /** Liberação da plataforma para UM aplicativo controlado NESTE órgão. Sem valor global nem cache; inclui a flag geral, relida do mesmo modo. */
  readonly appReleased: (organizationId: number, tenantFlag: string) => Promise<boolean>;
  readonly baseUrl: () => string;
  readonly now: () => Date;
}

export const defaultMcpAuthDeps: McpAuthDeps = {
  store: mysqlMcpStore,
  loadUser: getUserById,
  loadMembership: getMembership,
  flagEnabled: (organizationId) => isFeatureEnabled(MCP_FLAG, organizationId),
  // A flag geral também é relida aqui sem herança nem cache: para aplicativo controlado, só vale o que foi ligado no próprio órgão.
  appReleased: async (organizationId, tenantFlag) => (await isExplicitlyEnabledForTenant(MCP_FLAG, organizationId)) && isExplicitlyEnabledForTenant(tenantFlag, organizationId),
  baseUrl: () => EMAIL_CONFIG.appBaseUrl,
  now: () => new Date(),
};

/** Emissor publicado nos metadados e devolvido em `iss`: a MESMA cadeia, sem normalização, porque o aplicativo compara byte a byte. */
export const issuer = (deps: Pick<McpAuthDeps, "baseUrl">): string => deps.baseUrl();
export const resourceUrl = (deps: Pick<McpAuthDeps, "baseUrl">): string => `${deps.baseUrl()}/mcp`;

/** Erro do protocolo OAuth: vira JSON `{ error, error_description }` ou desafio `WWW-Authenticate`. */
export class McpOAuthError extends Error {
  constructor(readonly status: 400 | 401 | 403, readonly code: string, description: string) {
    super(description);
    this.name = "McpOAuthError";
  }
}

const invalidGrant = (): McpOAuthError => new McpOAuthError(400, "invalid_grant", "Autorização inválida, vencida ou já utilizada. Conecte novamente.");
const invalidToken = (): McpOAuthError => new McpOAuthError(401, "invalid_token", "Credencial inválida ou vencida.");

// ─── Disponibilidade no órgão ───────────────────────────────────────────────

export type McpAvailability = "available" | "flag_off" | "policy_off";

export async function organizationAvailability(deps: McpAuthDeps, organizationId: number): Promise<{ state: McpAvailability; writeEnabled: boolean }> {
  if (!(await deps.flagEnabled(organizationId))) return { state: "flag_off", writeEnabled: false };
  const policy = await deps.store.getPolicy(organizationId);
  return policy?.enabled ? { state: "available", writeEnabled: policy.writeEnabled } : { state: "policy_off", writeEnabled: false };
}

export type McpAppState = McpAvailability | "app_not_released" | "app_off";

export interface McpClientAccess {
  readonly state: McpAppState;
  readonly writeEnabled: boolean;
  /** O que ESTE aplicativo pode usar no órgão. Aplicativo sem controle: tudo o que a política geral permitir. */
  readonly clientScopes: readonly McpScope[];
  /** Versão da habilitação; `null` para aplicativo sem controle. */
  readonly policyVersion: number | null;
}

/** Regra ÚNICA por aplicativo e órgão, usada na tela, na autorização, na troca, na renovação e em cada chamada. */
export async function clientAccess(deps: McpAuthDeps, organizationId: number, client: McpClient): Promise<McpClientAccess> {
  const { state, writeEnabled } = await organizationAvailability(deps, organizationId);
  if (!client.control) return { state, writeEnabled, clientScopes: MCP_SCOPES, policyVersion: null };
  const { tenantFlag, maxScopes } = client.control;
  const off = (s: McpAppState): McpClientAccess => ({ state: s, writeEnabled: false, clientScopes: [], policyVersion: null });
  if (state !== "available") return off(state);
  // A versão é lida ANTES da liberação: quem desliga a liberação sobe a versão, então uma leitura antiga nunca combina com o estado novo.
  const policy = await deps.store.getAppPolicy(organizationId, client.clientId);
  if (!(await deps.appReleased(organizationId, tenantFlag))) return off("app_not_released");
  if (!policy?.enabled) return off("app_off");
  return { state, writeEnabled, clientScopes: maxScopes.filter((s) => policy.scopes.includes(s)), policyVersion: policy.rowVersion };
}

/** Resumo da habilitação e do vínculo. `null` ⇒ não há como conferir, e aplicativo controlado é recusado. */
export function grantKeyOf(policyVersion: number | null, membership: McpMembership | null): string | null {
  if (policyVersion === null || !membership?.ativo || membership.id === undefined || !membership.updatedAt) return null;
  return sha256Hex(stableStringify([policyVersion, membership.id, membership.updatedAt.toISOString()]));
}

function unavailableMessage(state: Exclude<McpAppState, "available">, client: McpClient): string {
  return state === "flag_off" || state === "policy_off" ? AVAILABILITY_MESSAGE[state] : `O ${client.name} não está habilitado neste órgão. Procure a administração do órgão.`;
}

export const AVAILABILITY_MESSAGE: Record<Exclude<McpAvailability, "available">, string> = {
  flag_off: "A conexão com assistentes ainda não está disponível para este órgão.",
  policy_off: "O órgão ainda não autorizou a conexão com assistentes. Peça ao administrador do órgão.",
};

// ─── Pedido de autorização (tela de consentimento) ──────────────────────────

export interface AuthorizationRequest {
  readonly responseType: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: string;
  readonly state?: string;
  readonly scope?: string;
  readonly resource?: string;
}

/** Confere tudo o que não depende da pessoa. Pedido inválido NUNCA gera retorno ao endereço informado: o erro fica na tela. */
export function validateAuthorizationRequest(deps: Pick<McpAuthDeps, "baseUrl">, r: AuthorizationRequest): { client: McpClient; scopes: McpScope[] } {
  const bad = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });
  const client = findMcpClient(r.clientId);
  if (!client) throw bad("Este aplicativo não está na lista de aplicativos permitidos.");
  if (!isRedirectAllowed(client, r.redirectUri)) throw bad("O endereço de retorno não corresponde ao aplicativo informado.");
  if (r.responseType !== "code") throw bad("Tipo de autorização não aceito.");
  if (r.codeChallengeMethod !== "S256" || !CODE_CHALLENGE.test(r.codeChallenge)) throw bad("O aplicativo não enviou a proteção exigida (PKCE S256).");
  if (r.resource !== undefined && r.resource !== resourceUrl(deps)) throw bad("O pedido foi feito para outro serviço.");
  const { scopes } = parseScopeParameter(r.scope);
  if (scopes.length === 0) throw bad("O aplicativo não pediu nenhuma permissão conhecida.");
  return { client, scopes };
}

export interface ConsentActor {
  readonly userId: number;
  readonly organizationId: number;
  readonly role: OrgRole;
  readonly tokenVersion: number;
  readonly sessionAmr: "pwd" | "mfa" | null;
  readonly correlationId: string;
}

export async function describeAuthorization(deps: McpAuthDeps, actor: Pick<ConsentActor, "organizationId" | "role">, r: AuthorizationRequest) {
  const { client, scopes } = validateAuthorizationRequest(deps, r);
  const { state, writeEnabled, clientScopes } = await clientAccess(deps, actor.organizationId, client);
  return {
    clientName: client.name,
    redirectHost: new URL(r.redirectUri).host,
    loopback: isLoopbackRedirect(r.redirectUri),
    unavailable: state === "available" ? null : unavailableMessage(state, client),
    expiresInDays: CONNECTION_TTL_MS / 86_400_000,
    scopes: scopes.map((scope) => {
      const info = MCP_SCOPE_INFO[scope];
      const blocked = !roleAllowsScope(actor.role, scope) ? "Seu papel no órgão não permite."
        : !clientScopes.includes(scope) ? "Não liberada para este aplicativo."
          : info.write && !writeEnabled ? "O órgão autorizou apenas consultas." : null;
      return { scope, label: info.label, description: info.description, write: info.write, blocked };
    }),
  };
}

type AuthorizationOutcome = { readonly code: string } | { readonly error: string; readonly error_description: string };

/** Única saída para o aplicativo: `state` e `iss` acompanham sucesso e recusa (RFC 9207). Só chamar com pedido já conferido. */
function authorizationResponse(deps: Pick<McpAuthDeps, "baseUrl">, r: AuthorizationRequest, outcome: AuthorizationOutcome): { redirectTo: string } {
  const url = new URL(r.redirectUri);
  for (const [k, v] of Object.entries({ ...outcome, state: r.state, iss: issuer(deps) })) if (v !== undefined) url.searchParams.set(k, v);
  return { redirectTo: url.toString() };
}

export function denyAuthorization(deps: McpAuthDeps, r: AuthorizationRequest): { redirectTo: string } {
  validateAuthorizationRequest(deps, r);
  return authorizationResponse(deps, r, { error: "access_denied", error_description: "A pessoa não autorizou a conexão." });
}

export async function approveAuthorization(deps: McpAuthDeps, actor: ConsentActor, r: AuthorizationRequest, selected: readonly McpScope[]): Promise<{ redirectTo: string }> {
  const { client, scopes } = validateAuthorizationRequest(deps, r);
  const { state, writeEnabled, clientScopes, policyVersion } = await clientAccess(deps, actor.organizationId, client);
  if (state !== "available") throw new TRPCError({ code: "FORBIDDEN", message: unavailableMessage(state, client) });
  const grantKey = client.control ? grantKeyOf(policyVersion, await deps.loadMembership(actor.userId, actor.organizationId)) : null;
  if (client.control && !grantKey) throw new TRPCError({ code: "FORBIDDEN", message: "Não foi possível conferir o seu vínculo com o órgão." });
  // Só o que foi pedido E escolhido E cabe no papel e na política: a tela não consegue ampliar o pedido.
  const granted = effectiveScopes(scopes.filter((s) => selected.includes(s)), actor.role, writeEnabled).filter((s) => clientScopes.includes(s));
  if (granted.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Escolha ao menos uma permissão disponível para o seu papel." });
  const now = deps.now();
  const id = randomUUID();
  const code = newSecret("code");
  // Trilha antes da concessão: sem registro, não há conexão.
  await deps.store.appendLog({
    organizationId: actor.organizationId, userId: actor.userId, connectionId: id, clientId: client.clientId, tool: "conexao.autorizar", outcome: "ok",
    errorCode: null, objectRef: granted.join(" ").slice(0, 128), correlationId: actor.correlationId, durationMs: 0,
  });
  await deps.store.createConnectionWithCode({
    id, organizationId: actor.organizationId, userId: actor.userId, clientId: client.clientId, clientName: client.name, scopes: granted,
    resource: resourceUrl(deps), sessionAmr: actor.sessionAmr, tokenVersion: actor.tokenVersion, grantKey, createdAt: now,
    expiresAt: new Date(now.getTime() + CONNECTION_TTL_MS), correlationId: actor.correlationId,
  }, { codeHash: sha256Hex(code), redirectUri: r.redirectUri, codeChallenge: r.codeChallenge, expiresAt: new Date(now.getTime() + CODE_TTL_MS) });
  return authorizationResponse(deps, r, { code });
}

// ─── Identidade revalidada ──────────────────────────────────────────────────

export interface McpPrincipal {
  readonly connection: McpConnection;
  readonly user: User;
  readonly role: OrgRole;
  readonly scopes: readonly McpScope[];
  /** Teto do aplicativo no órgão: fora dele, pedir nova autorização não adianta. */
  readonly clientScopes: readonly McpScope[];
}

async function revoke(deps: McpAuthDeps, c: McpConnection, reason: string): Promise<void> {
  await deps.store.revokeConnection({ id: c.id, organizationId: c.organizationId, revokedByUserId: null, reason, now: deps.now() });
  await deps.store.appendLog({
    organizationId: c.organizationId, userId: c.userId, connectionId: c.id, clientId: c.clientId, tool: "conexao.revogar", outcome: "ok", errorCode: null, objectRef: reason, correlationId: randomUUID(), durationMs: 0,
  }).catch(() => undefined);
  log.warn("mcp_connection_auto_revoked", { connectionId: c.id, organizationId: c.organizationId, userId: c.userId, reason });
}

/** Relê pessoa, vínculo, política e flag. Compartilhada por chamada de ferramenta e renovação. */
async function resolvePrincipal(deps: McpAuthDeps, connection: McpConnection): Promise<McpPrincipal> {
  const now = deps.now();
  if (connection.status !== "active" || connection.expiresAt <= now) throw invalidToken();
  const client = findMcpClient(connection.clientId);
  if (connection.resource !== resourceUrl(deps) || !client) throw invalidToken();
  const user = await deps.loadUser(connection.userId);
  if (!user) throw invalidToken();
  if ((user.tokenVersion ?? 0) !== connection.tokenVersion) {
    await revoke(deps, connection, "sessoes_encerradas"); // senha redefinida ou sessões encerradas pela pessoa
    throw invalidToken();
  }
  const membership = await deps.loadMembership(connection.userId, connection.organizationId);
  if (!membership || !membership.ativo || membership.organizationId !== connection.organizationId) {
    throw new McpOAuthError(403, "access_denied", "A pessoa não tem vínculo ativo com o órgão desta conexão.");
  }
  const { state, writeEnabled, clientScopes, policyVersion } = await clientAccess(deps, connection.organizationId, client);
  if (state !== "available") {
    // Usada enquanto desligado: não volta quando religarem. `flag_off` pode vir do cache desta instância; só encerra se a leitura direta confirmar.
    if (client.control && (state !== "flag_off" || !(await deps.appReleased(connection.organizationId, client.control.tenantFlag)))) await revoke(deps, connection, "aplicativo_desligado");
    throw new McpOAuthError(403, "access_denied", unavailableMessage(state, client));
  }
  if (client.control && (connection.grantKey === null || connection.grantKey !== grantKeyOf(policyVersion, membership))) {
    await revoke(deps, connection, "habilitacao_alterada"); // a habilitação ou o vínculo mudou depois do consentimento
    throw invalidToken();
  }
  return { connection, user, role: membership.role, clientScopes, scopes: effectiveScopes(connection.scopes, membership.role, writeEnabled).filter((s) => clientScopes.includes(s)) };
}

export async function authenticateAccessToken(deps: McpAuthDeps, token: string | null): Promise<McpPrincipal> {
  if (!token || token.length > 200) throw invalidToken();
  const row = await deps.store.getToken(sha256Hex(token));
  if (!row || row.kind !== "access" || row.expiresAt <= deps.now()) throw invalidToken();
  const connection = await deps.store.getConnection(row.connectionId);
  if (!connection || connection.organizationId !== row.organizationId) throw invalidToken();
  return resolvePrincipal(deps, connection);
}

// ─── Troca e renovação ──────────────────────────────────────────────────────

export interface TokenResponse {
  readonly access_token: string;
  readonly token_type: "Bearer";
  readonly expires_in: number;
  readonly refresh_token: string;
  readonly scope: string;
}

function issue(deps: McpAuthDeps, c: McpConnection): { rows: Omit<McpTokenRow, "consumedAt">[]; response: TokenResponse } {
  const now = deps.now().getTime();
  const access = newSecret("access");
  const refresh = newSecret("refresh");
  const cap = (ttl: number) => new Date(Math.min(now + ttl, c.expiresAt.getTime()));
  const accessExpires = cap(ACCESS_TTL_MS);
  const base = { connectionId: c.id, organizationId: c.organizationId };
  return {
    rows: [
      { ...base, tokenHash: sha256Hex(access), kind: "access", expiresAt: accessExpires },
      { ...base, tokenHash: sha256Hex(refresh), kind: "refresh", expiresAt: cap(REFRESH_TTL_MS) },
    ],
    response: {
      access_token: access, token_type: "Bearer", expires_in: Math.max(0, Math.floor((accessExpires.getTime() - now) / 1000)),
      refresh_token: refresh, scope: c.scopes.join(" "),
    },
  };
}

export interface TokenRequest {
  readonly grantType?: string;
  readonly clientId?: string;
  readonly code?: string;
  readonly redirectUri?: string;
  readonly codeVerifier?: string;
  readonly refreshToken?: string;
  readonly resource?: string;
}

export async function exchangeToken(deps: McpAuthDeps, r: TokenRequest): Promise<TokenResponse> {
  const client = findMcpClient(r.clientId);
  if (!client) throw new McpOAuthError(401, "invalid_client", "Aplicativo não reconhecido.");
  if (r.resource !== undefined && r.resource !== resourceUrl(deps)) throw new McpOAuthError(400, "invalid_target", "O pedido foi feito para outro serviço.");
  if (r.grantType === "authorization_code") return redeemAuthorizationCode(deps, client, r);
  if (r.grantType === "refresh_token") return refreshTokens(deps, client, r);
  throw new McpOAuthError(400, "unsupported_grant_type", "Tipo de concessão não aceito.");
}

async function redeemAuthorizationCode(deps: McpAuthDeps, client: McpClient, r: TokenRequest): Promise<TokenResponse> {
  if (!r.code || !r.codeVerifier || !r.redirectUri) throw new McpOAuthError(400, "invalid_request", "Pedido incompleto.");
  const code = await deps.store.getCode(sha256Hex(r.code));
  if (!code || code.clientId !== client.clientId || code.redirectUri !== r.redirectUri || !verifyPkceS256(r.codeVerifier, code.codeChallenge)) throw invalidGrant();
  const connection = await deps.store.getConnection(code.connectionId);
  if (!connection) throw invalidGrant();
  if (code.consumedAt) { // código reapresentado por quem conhece o verificador: cópia em circulação
    await revoke(deps, connection, "codigo_reutilizado");
    throw invalidGrant();
  }
  if (code.expiresAt <= deps.now() || connection.status !== "pending") throw invalidGrant();
  try { await resolvePrincipal(deps, { ...connection, status: "active" }); } catch (err) { if (err instanceof McpOAuthError) throw invalidGrant(); throw err; }
  const { rows, response } = issue(deps, connection);
  if (!(await deps.store.redeemCode(code.codeHash, deps.now(), rows))) throw invalidGrant();
  return response;
}

async function refreshTokens(deps: McpAuthDeps, client: McpClient, r: TokenRequest): Promise<TokenResponse> {
  if (!r.refreshToken) throw new McpOAuthError(400, "invalid_request", "Pedido incompleto.");
  const row = await deps.store.getToken(sha256Hex(r.refreshToken));
  if (!row || row.kind !== "refresh") throw invalidGrant();
  const connection = await deps.store.getConnection(row.connectionId);
  if (!connection || connection.clientId !== client.clientId) throw invalidGrant();
  if (row.consumedAt) { // renovação reapresentada: não dá para saber quem é o legítimo, então a conexão inteira cai
    if (connection.status === "active") await revoke(deps, connection, "renovacao_reutilizada");
    throw invalidGrant();
  }
  if (row.expiresAt <= deps.now()) throw invalidGrant();
  try { await resolvePrincipal(deps, connection); } catch (err) { if (err instanceof McpOAuthError) throw invalidGrant(); throw err; }
  const { rows, response } = issue(deps, connection);
  if (!(await deps.store.rotateRefresh(row.tokenHash, deps.now(), rows))) {
    // Perdeu a corrida com outra renovação do mesmo token: mesmo tratamento de reuso.
    const again = await deps.store.getToken(row.tokenHash);
    if (again?.consumedAt) await revoke(deps, connection, "renovacao_reutilizada");
    throw invalidGrant();
  }
  return response;
}

/** RFC 7009: responde igual para token conhecido ou não. */
export async function revokeByToken(deps: McpAuthDeps, token: string | undefined, clientId: string | undefined): Promise<void> {
  if (!token) return;
  const row = await deps.store.getToken(sha256Hex(token));
  if (!row) return;
  const connection = await deps.store.getConnection(row.connectionId);
  if (!connection || connection.clientId !== clientId) return;
  if (connection.status !== "revoked") await revoke(deps, connection, "aplicativo"); // quem encerrou foi o aplicativo, não a pessoa
}
