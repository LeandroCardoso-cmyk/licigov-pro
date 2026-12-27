/**
 * EXP-V21 (frente E) — Upload do anexo pontual do Tira Dúvidas (`POST /api/assistant/attachments`, um arquivo por vez).
 *
 * Sessão, MFA de plataforma, vínculo e órgão ativo são resolvidos ANTES de consumir o corpo (mesma ordem da rota de ingestão).
 * O arquivo fica só em memória durante a leitura (até 10 MB) e não é gravado em lugar algum.
 */
import type { Express, Request, Response } from "express";
import busboy from "busboy";
import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { sdk } from "../_core/sdk";
import { CONTROL_CENTER_MFA_REQUIRED_MESSAGE, logPlatformMfaRefusal, platformMfaBlocks } from "../_core/platformMfaGate";
import type { ConversationOwner } from "../domain/assistantConversation";
import { ATTACHMENT_MAX_BYTES } from "../domain/assistantReferences";
import { ingestAttachment } from "../services/assistantAttachmentService";
import { serviceLogger } from "../services/observabilityService";
import { RATE_LIMITS, checkRateLimit } from "../services/rateLimiter";
import { resolveTenantForUser } from "../services/tenantService";

const log = serviceLogger("AssistantAttachmentRoute");

function fail(res: Response, err: unknown): void {
  if (res.headersSent) return;
  if (err instanceof TRPCError) return void res.status(getHTTPStatusCodeFromError(err)).json({ error: err.message });
  log.error("assistant_attachment_failed", { message: err instanceof Error ? err.message : "erro desconhecido" });
  res.status(500).json({ error: "Não consegui ler o anexo. Tente de novo." });
}

async function authorize(req: Request): Promise<ConversationOwner> {
  const auth = await sdk.authenticateRequestWithSession(req).catch(() => null);
  if (!auth) throw new TRPCError({ code: "UNAUTHORIZED", message: "Não autenticado." });
  if (platformMfaBlocks(auth.user, auth.amr, null)) {
    logPlatformMfaRefusal({ procedure: "rest:assistant.attachment", userId: auth.user.id });
    throw new TRPCError({ code: "FORBIDDEN", message: CONTROL_CENTER_MFA_REQUIRED_MESSAGE });
  }
  const { organizationId, membership, organizationActive } = await resolveTenantForUser(auth.user.id, req);
  if (!membership?.ativo || !organizationId) throw new TRPCError({ code: "FORBIDDEN", message: "Sem acesso à organização." });
  if (organizationActive === false) throw new TRPCError({ code: "FORBIDDEN", message: "Esta organização está desativada: o acesso é somente leitura (ORGANIZATION_INACTIVE)." });
  if (!checkRateLimit(`user:${auth.user.id}`, "assistantAttachment").allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `${RATE_LIMITS.assistantAttachment.message} Tente mais tarde.` });
  return { organizationId, userId: auth.user.id };
}

function readSingleFile(req: Request): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
  return new Promise((resolve, reject) => {
    let bb: busboy.Busboy;
    try {
      bb = busboy({ headers: req.headers, defParamCharset: "utf8", limits: { files: 1, fields: 0, fileSize: ATTACHMENT_MAX_BYTES } });
    } catch {
      return reject(new TRPCError({ code: "BAD_REQUEST", message: "Envio inválido." }));
    }
    let file: { buffer: Buffer; mimeType: string; fileName: string } | null = null;
    const abort = (err: unknown): void => { req.unpipe(bb); req.resume(); reject(err); };
    bb.on("file", (_field, stream, info) => {
      const chunks: Buffer[] = [];
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("limit", () => abort(new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: `O anexo passa de ${ATTACHMENT_MAX_BYTES / 1024 / 1024} MB.` })));
      stream.on("error", abort);
      stream.on("end", () => { file = { buffer: Buffer.concat(chunks), mimeType: info.mimeType, fileName: info.filename ?? "" }; });
    });
    bb.on("error", abort);
    bb.on("close", () => (file ? resolve(file) : reject(new TRPCError({ code: "BAD_REQUEST", message: "Nenhum arquivo enviado." }))));
    req.on("aborted", () => reject(new TRPCError({ code: "BAD_REQUEST", message: "Envio interrompido." })));
    req.pipe(bb);
  });
}

export function registerAssistantAttachmentRoute(app: Express): void {
  app.post("/api/assistant/attachments", async (req: Request, res: Response) => {
    try {
      const owner = await authorize(req);
      const attachment = await ingestAttachment(owner, await readSingleFile(req));
      if (!res.headersSent) res.status(200).json({ attachment });
    } catch (err) {
      fail(res, err);
    }
  });
}
