/**
 * EXP-V21 B1/B2 — execução de uma ferramenta: escopo, limite de uso, licença, idempotência e trilha.
 *
 * Ferramenta que altera dados grava a trilha ANTES (sem trilha, não executa) e exige chave de idempotência: repetir devolve o mesmo
 * resultado; a mesma chave com outros dados é recusada.
 */
import { TRPCError } from "@trpc/server";
import { InvalidCursorError } from "../../domain/mcp/output";
import { sha256Hex, stableStringify } from "../../domain/mcp/crypto";
import type { McpOutcome, McpStore } from "../../domain/mcp/store";
import { McpToolError, withNotice, type McpTool, type ToolOutput } from "../../mcp/tools";
import { checkIdempotency, failIdempotencyKey, saveIdempotencyResult } from "../idempotencyService";
import { evaluateModuleLicenseForOperation, MODULE_NOT_LICENSED_MESSAGE } from "../moduleLicenseEnforcement";
import { carriesInternalDetail, redactForLog } from "../../_core/errorShape";
import { serviceLogger } from "../observabilityService";
import { checkRateLimit } from "../rateLimiter";
import type { McpPrincipal } from "./authorizationService";
import { toolTrpcContext } from "./toolContext";

const log = serviceLogger("McpToolExecutor");

export interface ToolResult { readonly isError: boolean; readonly content: Record<string, unknown> }

export interface ExecutorDeps {
  readonly store: Pick<McpStore, "appendLog" | "touchConnection">;
  readonly idempotency: { check: typeof checkIdempotency; save: typeof saveIdempotencyResult; fail: typeof failIdempotencyKey };
}
export const defaultIdempotency: ExecutorDeps["idempotency"] = { check: checkIdempotency, save: saveIdempotencyResult, fail: failIdempotencyKey };

const DENIED: ReadonlySet<string> = new Set(["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND", "MODULE_NOT_LICENSED", "TOO_MANY_REQUESTS"]);

/** Mensagem de erro interno nunca chega ao assistente: só o identificador para suporte. */
function classify(err: unknown, correlationId: string): { code: string; message: string } {
  if (err instanceof McpToolError) return { code: err.code, message: err.message };
  if (err instanceof InvalidCursorError) return { code: "BAD_REQUEST", message: err.message };
  if (err instanceof TRPCError && err.code !== "INTERNAL_SERVER_ERROR" && !carriesInternalDetail(err)) {
    return { code: err.code, message: err.code === "BAD_REQUEST" && err.cause ? "Dados inválidos para esta operação." : err.message };
  }
  log.error("mcp_tool_failed", { correlationId, message: err instanceof Error ? redactForLog(err.message) : "erro desconhecido" });
  return { code: "INTERNAL", message: `Não foi possível concluir. Informe ao suporte o código ${correlationId}.` };
}

export async function executeTool(deps: ExecutorDeps, p: McpPrincipal, tool: McpTool, rawArgs: unknown, meta: { correlationId: string; ip?: string }): Promise<ToolResult> {
  const startedAt = Date.now();
  const { connection } = p;
  const append = (outcome: McpOutcome, errorCode: string | null, objectRef: string | null): Promise<void> => deps.store.appendLog({
    organizationId: connection.organizationId, userId: connection.userId, connectionId: connection.id, clientId: connection.clientId, tool: tool.name,
    outcome, errorCode, objectRef, correlationId: meta.correlationId, durationMs: Date.now() - startedAt,
  });
  try {
    // Por pessoa no órgão, não por conexão: abrir outras conexões não multiplica o limite.
    if (!checkRateLimit(`mcp:${connection.organizationId}:${connection.userId}`, "api").allowed) throw new McpToolError("TOO_MANY_REQUESTS", "Muitas chamadas em pouco tempo. Aguarde um minuto.");
    if (!p.scopes.includes(tool.scope)) throw new McpToolError("FORBIDDEN", "Seu papel ou a política do órgão não permite esta operação por assistente.");
    const parsed = tool.input.strict().safeParse(rawArgs ?? {});
    if (!parsed.success) {
      throw new McpToolError("BAD_REQUEST", `Dados inválidos: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "entrada"}: ${i.message}`).join("; ")}`);
    }
    if (tool.write) await append("started", null, null);
    const { output, replayed } = await run(deps, p, tool, parsed.data, meta);
    await append("ok", null, output.objectRef?.slice(0, 128) ?? null).catch((err: unknown) => {
      log.error("mcp_log_after_success_failed", { correlationId: meta.correlationId, tool: tool.name, message: err instanceof Error ? redactForLog(err.message) : "" });
    });
    await deps.store.touchConnection(connection.id, new Date()).catch(() => undefined);
    return { isError: false, content: withNotice(tool.write ? { ...output.data, repetida: replayed } : output.data) };
  } catch (err) {
    const { code, message } = classify(err, meta.correlationId);
    // Acima do limite, a própria recusa é registrada com teto: insistir não enche a trilha.
    const logged = code !== "TOO_MANY_REQUESTS" || checkRateLimit(`mcp-recusa:${connection.organizationId}:${connection.userId}`, "mcpDenialLog").allowed;
    if (logged) await append(DENIED.has(code) ? "denied" : "error", code.slice(0, 48), null).catch(() => undefined);
    return { isError: true, content: { erro: code, mensagem: message } };
  }
}

async function run(deps: ExecutorDeps, p: McpPrincipal, tool: McpTool, args: Record<string, unknown>, meta: { correlationId: string; ip?: string }): Promise<{ output: ToolOutput; replayed: boolean }> {
  const { connection } = p;
  const org = connection.organizationId;
  const user = connection.userId;
  const call = (innerKey: string) => tool.run({ args, ctx: toolTrpcContext(p, meta.correlationId, meta.ip), userId: user, clientName: connection.clientName, scopes: p.scopes, innerKey });
  if (!tool.write) return { output: await call(""), replayed: false };

  if (tool.licenseModule) {
    const license = await evaluateModuleLicenseForOperation({ organizationId: org, businessDomainCode: tool.licenseModule, operation: "module_exclusive_new_operation" });
    if (license.enforced && !license.allowed) throw new McpToolError("MODULE_NOT_LICENSED", MODULE_NOT_LICENSED_MESSAGE);
  }
  // A chave é da pessoa no órgão, não da conexão: reconectar o aplicativo não abre caminho para repetir o efeito.
  // Órgão e pessoa entram no resumo: a mesma chave usada por outra pessoa nunca alcança o registro da primeira.
  const owned = stableStringify([tool.name, org, user, args.chave_idempotencia]);
  const payloadHash = sha256Hex(stableStringify(args));
  const outerKey = `mcp:${sha256Hex(owned)}`;
  const operation = `mcp.${tool.name}`;
  const idem = await deps.idempotency.check(outerKey, user, org, operation, payloadHash);
  if (idem.status === "completed") {
    if (idem.payloadMismatch) throw new McpToolError("CONFLICT", "Esta chave de idempotência já foi usada com outros dados. Gere uma nova.");
    return { output: idem.response as ToolOutput, replayed: true };
  }
  if (idem.status === "processing") throw new McpToolError("CONFLICT", "Esta operação já está em andamento. Aguarde e repita com a mesma chave.");
  let output: ToolOutput;
  try {
    // Com os dados no resumo, a chave reaproveitada depois de vencer (24 h) cria outro registro em vez de alterar o antigo.
    output = await call(`mcp-op:${sha256Hex(`${owned}\n${payloadHash}`)}`);
  } catch (err) {
    await deps.idempotency.fail(outerKey, user, org).catch(() => undefined);
    throw err;
  }
  // O efeito já aconteceu: falha ao guardar o resultado não pode liberar a chave para repetir.
  await deps.idempotency.save(outerKey, user, org, output).catch((err: unknown) => {
    log.error("mcp_idempotency_save_failed", { correlationId: meta.correlationId, tool: tool.name, message: err instanceof Error ? redactForLog(err.message) : "" });
  });
  return { output, replayed: false };
}
