/**
 * EXP-V21 (frente E) — Tira Dúvidas em conversa contínua · Router.
 *
 * `tenantProcedure` valida sessão, vínculo ativo e órgão em toda chamada; a posse (usuário) é exigida no repositório. As consultas
 * (`list`, `open`…) só leem: reabrir uma conversa nunca chama a IA. O envio de anexo usa a rota REST de upload.
 */
import { z } from "zod";
import { router, tenantProcedure } from "../_core/trpc";
import { MESSAGE_MAX_CHARS, type ConversationOwner } from "../domain/assistantConversation";
import { ATTACHMENTS_PER_CONVERSATION } from "../domain/assistantReferences";
import { isJudgmentCentralEnabled } from "../services/bidJudgment/availability";
import { rateLimitMiddleware } from "../services/rateLimiter";
import {
  linkProcess, listConversations, listStandaloneConsultations, openConversation, openStandalone, removeAttachment, sendMessage,
} from "../services/assistantConversationService";

const conversationId = z.string().regex(/^[0-9a-f]{20}$/);
const attachmentId = z.string().regex(/^[0-9a-f]{32}$/);
const processId = z.string().min(1).max(20);
const ownerOf = (ctx: { organizationId?: number | null; user: { id: number } }): ConversationOwner => ({ organizationId: ctx.organizationId!, userId: ctx.user.id });

export const assistantRouter = router({
  send: tenantProcedure.use(rateLimitMiddleware("assistantMessage"))
    .input(z.object({
      message: z.string().min(1).max(MESSAGE_MAX_CHARS * 2),
      clientKey: z.string().min(16).max(64),
      replacesKeys: z.array(z.string().min(16).max(64)).max(5).optional(),
      conversationId: conversationId.nullish(),
      attachmentIds: z.array(attachmentId).max(ATTACHMENTS_PER_CONVERSATION).optional(),
      processId: processId.nullish(),
    }))
    .mutation(async ({ input, ctx }) => sendMessage({
      ...input, owner: ownerOf(ctx), correlationId: ctx.correlationId,
      // Só abre o caminho da Central no órgão em que ela está liberada; falha na leitura da liberação não impede a dúvida.
      handoffAvailability: { judgment_central: await isJudgmentCentralEnabled(ctx.organizationId!).catch(() => false) },
    })),

  list: tenantProcedure
    .input(z.object({ limit: z.number().int().min(1).max(100).default(30), offset: z.number().int().min(0).default(0) }).default({ limit: 30, offset: 0 }))
    .query(async ({ input, ctx }) => ({ conversations: await listConversations(ownerOf(ctx), input) })),

  open: tenantProcedure.input(z.object({ id: conversationId }))
    .query(({ input, ctx }) => openConversation(ownerOf(ctx), input.id)),

  /** Consultas feitas antes da conversa contínua (só do próprio usuário). */
  previous: tenantProcedure
    .query(async ({ ctx }) => ({ consultations: await listStandaloneConsultations(ownerOf(ctx), 30) })),
  openPrevious: tenantProcedure.input(z.object({ id: conversationId }))
    .query(async ({ input, ctx }) => ({ turn: await openStandalone(ownerOf(ctx), input.id) })),

  linkProcess: tenantProcedure.input(z.object({ conversationId, processId: processId.nullable() }))
    .mutation(async ({ input, ctx }) => { await linkProcess(ownerOf(ctx), input.conversationId, input.processId); return { ok: true }; }),

  removeAttachment: tenantProcedure.input(z.object({ id: attachmentId }))
    .mutation(async ({ input, ctx }) => { await removeAttachment(ownerOf(ctx), input.id); return { ok: true }; }),
});
