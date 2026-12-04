import { orgRoleProcedure, router } from "../_core/trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import * as db from "../db";
import {
  suggestModality,
  suggestRisks,
  suggestClauses,
  suggestTechnicalRequirements,
  suggestLegalBasis,
  improveText,
} from "../services/ai/suggestions";
import type { ProcessContext } from "../services/ai/promptBuilder";

/**
 * RC-SEC-PR-A — O contexto de IA é resolvido SEMPRE pela organização do tenant.
 * A IA nunca recebe contexto (DFD/ETP/TR) de outro tenant, mesmo que a resposta
 * não seja persistida. Cross-tenant e inexistente → mesmo NOT_FOUND.
 */
async function buildContext(processId: number, organizationId: number): Promise<ProcessContext> {
  const process = await db.getProcessByIdForOrganization(processId, organizationId);
  if (!process) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado" });

  const docs = await db.getDocumentsByProcessForOrganization(processId, organizationId);
  const get = (type: string) => docs.find((d) => d.type === type)?.content ?? null;

  return {
    name: process.name,
    object: process.object || "",
    // SEM-036 — nunca fabricar valor: sem estimativa registrada o contexto leva `null` ("não informado"), não R$ 0,00.
    estimatedValue: process.estimatedValue && process.estimatedValue > 0 ? process.estimatedValue : null,
    modality: process.modality,
    category: process.category,
    dfdContent: get("dfd"),
    etpContent: get("etp"),
    trContent: get("tr"),
    editalContent: get("edital"),
    contratoContent: get("contrato"),
  };
}

export const aiAssistantRouter = router({
  suggestModality: orgRoleProcedure("operator")
    .input(z.object({ processId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const context = await buildContext(input.processId, ctx.organizationId);
      const suggestion = await suggestModality(context, { organizationId: ctx.organizationId, correlationId: ctx.correlationId, userId: ctx.user.id });
      await db.createActivityLogForOrganization({
        processId: input.processId,
        userId: ctx.user.id,
        action: "solicitou sugestão de modalidade ao assistente de IA",
      }, ctx.organizationId);
      return { suggestion };
    }),

  suggestRisks: orgRoleProcedure("operator")
    .input(z.object({ processId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const context = await buildContext(input.processId, ctx.organizationId);
      const suggestion = await suggestRisks(context, { organizationId: ctx.organizationId, correlationId: ctx.correlationId, userId: ctx.user.id });
      await db.createActivityLogForOrganization({
        processId: input.processId,
        userId: ctx.user.id,
        action: "solicitou análise de riscos ao assistente de IA",
      }, ctx.organizationId);
      return { suggestion };
    }),

  suggestClauses: orgRoleProcedure("operator")
    .input(z.object({ processId: z.number(), clauseType: z.string().min(3).max(100) }))
    .mutation(async ({ ctx, input }) => {
      const context = await buildContext(input.processId, ctx.organizationId);
      const suggestion = await suggestClauses(context, input.clauseType, { organizationId: ctx.organizationId, correlationId: ctx.correlationId, userId: ctx.user.id });
      await db.createActivityLogForOrganization({
        processId: input.processId,
        userId: ctx.user.id,
        action: `solicitou sugestão de cláusula "${input.clauseType}" ao assistente de IA`,
      }, ctx.organizationId);
      return { suggestion };
    }),

  suggestTechnicalRequirements: orgRoleProcedure("operator")
    .input(z.object({ processId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const context = await buildContext(input.processId, ctx.organizationId);
      const suggestion = await suggestTechnicalRequirements(context, { organizationId: ctx.organizationId, correlationId: ctx.correlationId, userId: ctx.user.id });
      await db.createActivityLogForOrganization({
        processId: input.processId,
        userId: ctx.user.id,
        action: "solicitou sugestão de exigências técnicas ao assistente de IA",
      }, ctx.organizationId);
      return { suggestion };
    }),

  suggestLegalBasis: orgRoleProcedure("operator")
    .input(z.object({ processId: z.number(), question: z.string().min(10).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const context = await buildContext(input.processId, ctx.organizationId);
      const suggestion = await suggestLegalBasis(context, input.question, { organizationId: ctx.organizationId, correlationId: ctx.correlationId, userId: ctx.user.id });
      await db.createActivityLogForOrganization({
        processId: input.processId,
        userId: ctx.user.id,
        action: "solicitou fundamentação jurídica ao assistente de IA",
      }, ctx.organizationId);
      return { suggestion };
    }),

  improveText: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.number(),
      docType: z.string(),
      textSnippet: z.string().min(20).max(3000),
    }))
    .mutation(async ({ ctx, input }) => {
      const context = await buildContext(input.processId, ctx.organizationId);
      const suggestion = await improveText(context, input.docType, input.textSnippet, { organizationId: ctx.organizationId, correlationId: ctx.correlationId, userId: ctx.user.id });
      await db.createActivityLogForOrganization({
        processId: input.processId,
        userId: ctx.user.id,
        action: `solicitou melhoria de texto (${input.docType.toUpperCase()}) ao assistente de IA`,
      }, ctx.organizationId);
      return { suggestion };
    }),
});
