/**
 * EXP-V21 B1 — rotas HTTP do MCP Gateway. Montar com `registerMcpGateway(app)` DEPOIS da correlação e ANTES dos
 * leitores globais de corpo (10 MB), para valerem os limites daqui, e do catch-all do SPA.
 *
 * Só aceita credencial no cabeçalho `Authorization` (nunca cookie da plataforma nem query string): a sessão do navegador não abre o
 * gateway e o token do gateway não abre a plataforma.
 */
import express, { type Express, type Request, type Response } from "express";
import { redactForLog } from "../_core/errorShape";
import { MCP_SCOPES } from "../domain/mcp/scopes";
import { serviceLogger } from "../services/observabilityService";
import { checkRateLimit } from "../services/rateLimiter";
import {
  authenticateAccessToken, defaultMcpAuthDeps, exchangeToken, issuer, McpOAuthError, resourceUrl, revokeByToken, type McpAuthDeps, type McpPrincipal,
} from "../services/mcp/authorizationService";
import { defaultIdempotency, executeTool, type ExecutorDeps } from "../services/mcp/toolExecutor";
import { handleMessage } from "./protocol";
import { findTool } from "./tools";

const log = serviceLogger("McpGateway");
export const CONSENT_PATH = "/integracoes/autorizar";
const MAX_BODY = "256kb";

export interface GatewayDeps { readonly auth: McpAuthDeps; readonly idempotency: ExecutorDeps["idempotency"] }

const metadataUrl = (d: McpAuthDeps): string => `${d.baseUrl()}/.well-known/oauth-protected-resource/mcp`;

export function protectedResourceMetadata(d: McpAuthDeps): Record<string, unknown> {
  return { resource: resourceUrl(d), authorization_servers: [issuer(d)], scopes_supported: [...MCP_SCOPES], bearer_methods_supported: ["header"], resource_name: "LiciGov Pro" };
}

export function authorizationServerMetadata(d: McpAuthDeps): Record<string, unknown> {
  const base = d.baseUrl();
  return {
    issuer: issuer(d), authorization_endpoint: `${base}${CONSENT_PATH}`, token_endpoint: `${base}/oauth/token`, revocation_endpoint: `${base}/oauth/revoke`,
    scopes_supported: [...MCP_SCOPES], response_types_supported: ["code"], response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"], token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"], code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true,
    // Os identificadores do catálogo são URLs aceitas por COMPARAÇÃO com o catálogo; o servidor não busca o documento.
    client_id_metadata_document_supported: true,
  };
}

function bearer(req: Request): string | null {
  const m = /^Bearer ([\x21-\x7e]+)$/i.exec(req.headers.authorization ?? "");
  return m ? m[1] : null;
}

/** Sempre gerado no servidor: um identificador escolhido pelo aplicativo poderia se repetir e confundir a trilha. */
function correlation(req: Request): string {
  return (req as unknown as { requestId?: string }).requestId ?? crypto.randomUUID();
}

/** Falhas repetidas de credencial do mesmo endereço passam a receber 429; credencial válida do mesmo endereço não é afetada. */
function failureBudgetExceeded(req: Request): boolean {
  return !checkRateLimit(`mcp-falha:${req.ip ?? "desconhecido"}`, "api").allowed;
}

/** Navegador de outra origem não fala com o gateway (rebinding de DNS). Aplicativos servidor a servidor não enviam `Origin`. */
function originAllowed(d: McpAuthDeps, req: Request): boolean {
  const { origin } = req.headers;
  return origin === undefined || origin === new URL(d.baseUrl()).origin;
}

function challenge(d: McpAuthDeps, res: Response, err: McpOAuthError, scope?: string): void {
  const parts = [`error="${err.code}"`, `resource_metadata="${metadataUrl(d)}"`, ...(scope ? [`scope="${scope}"`] : [])];
  res.setHeader("WWW-Authenticate", `Bearer ${parts.join(", ")}`);
}

export function registerMcpGateway(app: Express, deps: GatewayDeps = { auth: defaultMcpAuthDeps, idempotency: defaultIdempotency }): void {
  const d = deps.auth;
  // Sem endereço público configurado não há audiência a conferir: o gateway não existe.
  const configured = (_req: Request, res: Response, next: () => void): void => {
    if (!d.baseUrl()) { res.status(404).json({ error: "not_found" }); return; }
    res.setHeader("Cache-Control", "no-store");
    next();
  };
  const json = (build: (x: McpAuthDeps) => Record<string, unknown>) => (_req: Request, res: Response): void => {
    res.setHeader("Cache-Control", "public, max-age=300");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.json(build(d));
  };
  app.get(["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"], configured, json(protectedResourceMetadata));
  app.get(["/.well-known/oauth-authorization-server"], configured, json(authorizationServerMetadata));

  const form = express.urlencoded({ limit: "16kb", extended: false });
  const field = (req: Request, name: string): string | undefined => {
    const v = (req.body as Record<string, unknown> | undefined)?.[name];
    return typeof v === "string" && v.length > 0 && v.length <= 2048 ? v : undefined;
  };

  app.post("/oauth/token", configured, form, (req, res) => {
    void (async () => {
      try {
        if (!req.is("application/x-www-form-urlencoded")) throw new McpOAuthError(400, "invalid_request", "Envie os dados como formulário.");
        res.json(await exchangeToken(d, {
          grantType: field(req, "grant_type"), clientId: field(req, "client_id"), code: field(req, "code"), redirectUri: field(req, "redirect_uri"),
          codeVerifier: field(req, "code_verifier"), refreshToken: field(req, "refresh_token"), resource: field(req, "resource"),
        }));
      } catch (err) {
        if (err instanceof McpOAuthError) {
          if (failureBudgetExceeded(req)) { res.status(429).setHeader("Retry-After", "60").json({ error: "temporarily_unavailable" }); return; }
          res.status(err.status).json({ error: err.code, error_description: err.message });
          return;
        }
        internal(req, res, err);
      }
    })();
  });

  app.post("/oauth/revoke", configured, form, (req, res) => {
    void revokeByToken(d, field(req, "token"), field(req, "client_id")).then(() => { res.status(200).end(); }, (err: unknown) => internal(req, res, err));
  });

  app.post("/mcp", configured, express.json({ limit: MAX_BODY }), (req, res) => {
    void (async () => {
      const correlationId = correlation(req);
      try {
        if (!originAllowed(d, req)) { res.status(403).json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Origem não permitida." } }); return; }
        if (!req.is("application/json")) { res.status(415).end(); return; }
        if (Number(req.headers["content-length"] ?? 0) > 256 * 1024) { res.status(413).end(); return; }
        let principal: McpPrincipal;
        try {
          principal = await authenticateAccessToken(d, bearer(req));
        } catch (err) {
          if (!(err instanceof McpOAuthError)) throw err;
          if (bearer(req) !== null && failureBudgetExceeded(req)) { res.status(429).setHeader("Retry-After", "60").end(); return; }
          // Anuncia todos: o aplicativo só pede o que vê aqui, e a pessoa desmarca o que não quiser na tela de consentimento.
          if (err.status === 401) challenge(d, res, err, MCP_SCOPES.join(" "));
          res.status(err.status).json({ error: err.code, error_description: err.message });
          return;
        }
        const execute = (name: string, args: unknown) => {
          const tool = findTool(name);
          if (!tool) throw new Error("ferramenta ausente");
          return executeTool({ store: d.store, idempotency: deps.idempotency }, principal, tool, args, { correlationId, ip: req.ip });
        };
        const reply = await handleMessage(req.body, (name) => { const v = req.headers[name]; return typeof v === "string" ? v.trim() : undefined; }, principal, execute);
        if (reply.insufficientScope) {
          challenge(d, res, new McpOAuthError(403, "insufficient_scope", ""), reply.insufficientScope);
          const { connection: c } = principal;
          const tool = String((req.body as { params?: { name?: unknown } }).params?.name).slice(0, 64);
          if (checkRateLimit(`mcp-recusa:${c.organizationId}:${c.userId}`, "mcpDenialLog").allowed) await d.store.appendLog({ organizationId: c.organizationId, userId: c.userId, connectionId: c.id, clientId: c.clientId, tool, outcome: "denied", errorCode: "INSUFFICIENT_SCOPE", objectRef: null, correlationId, durationMs: 0 })
            .catch((err: unknown) => { log.error("mcp_log_denied_failed", { correlationId, message: err instanceof Error ? redactForLog(err.message) : "" }); });
        }
        res.status(reply.status);
        if (reply.body) res.json(reply.body); else res.end();
      } catch (err) {
        internal(req, res, err);
      }
    })();
  });
  // Sem canal aberto pelo servidor nem sessão a encerrar.
  app.all("/mcp", (_req, res) => { res.status(405).setHeader("Allow", "POST").end(); });
}

function internal(req: Request, res: Response, err: unknown): void {
  const correlationId = correlation(req);
  log.error("mcp_gateway_failed", { correlationId, path: req.path, message: err instanceof Error ? redactForLog(err.message) : "erro desconhecido" });
  if (!res.headersSent) res.status(500).json({ error: "server_error", error_description: `Falha interna. Código ${correlationId}.` });
}
