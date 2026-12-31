/**
 * RC-5.1 — "Tirar Dúvidas" (Institutional Consultation) · Router (tRPC).
 *
 * Expõe o Business Domain de consulta institucional. Multi-tenant via `tenantProcedure`
 * (isolamento por organização em TODA operação). O histórico vem do repository (banco = fonte de
 * verdade), não de memória. Delega a lógica ao service, que executa EXCLUSIVAMENTE pelo fluxo
 * institucional (ContextPackage + AIExecutionEngine). Sem caminhos alternativos.
 */

import { rateLimitMiddleware } from "../services/rateLimiter";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { router, tenantProcedure } from "../_core/trpc";
import {
  answerConsultation, listTenantHistory, listUserHistory, getConsultationForTenant, getConsultationSources,
} from "../services/institutionalConsultationService";
import { ConsultationAlreadyExecutedError, ConsultationCostRefusedError, withoutCostGuard } from "../domain/consultationCostGuard";
import { INITIAL_CONSULTATION_SUGGESTIONS, CONSULTATION_DOMAIN_NAME, canReadConsultation } from "../domain/institutionalConsultation";

const pageInput = z.object({ limit: z.number().min(1).max(100).optional(), offset: z.number().min(0).optional() }).optional();

export const institutionalConsultationRouter = router({
  /** Sugestões iniciais de consulta (a página não parece um chat comum). */
  suggestions: tenantProcedure.query(() => ({
    domain: CONSULTATION_DOMAIN_NAME,
    suggestions: INITIAL_CONSULTATION_SUGGESTIONS,
  })),

  /** Envia uma dúvida e recebe uma resposta fundamentada, explicável e auditável (persistida). */
  ask: tenantProcedure.use(rateLimitMiddleware("assistantMessage"))
    .input(z.object({ question: z.string().min(3, "Digite sua dúvida.").max(2000) }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      try {
        const answer = await answerConsultation({
          organizationId: orgId, userId: ctx.user.id, question: input.question, correlationId: ctx.correlationId,
        });
        return { answer };
      } catch (e) {
        if (e instanceof ConsultationCostRefusedError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message, cause: e });
        if (e instanceof ConsultationAlreadyExecutedError) throw new TRPCError({ code: "CONFLICT", message: e.message, cause: e });
        throw new TRPCError({ code: "BAD_REQUEST", message: e instanceof Error ? e.message : "Falha na consulta.", cause: e });
      }
    }),

  /** Histórico do tenant (consultas avulsas; turnos de conversa só do próprio usuário) — paginado, ordenado por data, isolado por organização. */
  history: tenantProcedure
    .input(pageInput)
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const entries = await listTenantHistory(orgId, { limit: input?.limit ?? 50, offset: input?.offset ?? 0, viewerUserId: ctx.user.id });
      return { entries: entries.map(withoutCostGuard), total: entries.length };
    }),

  /** Histórico do usuário atual (isolado por organização). */
  myHistory: tenantProcedure
    .input(pageInput)
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const entries = await listUserHistory(orgId, ctx.user.id, { limit: input?.limit ?? 50, offset: input?.offset ?? 0 });
      return { entries: entries.map(withoutCostGuard), total: entries.length };
    }),

  /** Recupera uma consulta específica (valida o tenant; id de outro tenant → NOT_FOUND). */
  get: tenantProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const consultation = await getConsultationForTenant(orgId, input.id);
      // Turno de conversa é pessoal: para outra pessoa do órgão, a existência também não é revelada.
      if (!consultation || !canReadConsultation(consultation, ctx.user.id)) throw new TRPCError({ code: "NOT_FOUND", message: "Consulta não encontrada." });
      const sources = await getConsultationSources(orgId, input.id);
      return { consultation: withoutCostGuard(consultation), sources };
    }),

  /** Recupera as fontes/evidências de uma consulta (isolado por organização). */
  sources: tenantProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const consultation = await getConsultationForTenant(orgId, input.id);
      if (!consultation || !canReadConsultation(consultation, ctx.user.id)) return { sources: [] };
      return { sources: await getConsultationSources(orgId, input.id) };
    }),
});
