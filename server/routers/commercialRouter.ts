import { z } from "zod";
import { publicProcedure, protectedProcedure, router } from "../_core/trpc";
import * as db from "../db";
import { validateCNPJ } from "../services/cnpjValidator";
import { rateLimitMiddleware } from "../services/rateLimiter";
import { TRPCError } from "@trpc/server";
import { throwLegacyEndpointDisabled } from "../services/legacyEndpointGuard";
import { COMMITMENT_AMOUNT_MESSAGES, parseCommitmentAmountToCents } from "../domain/commercialCommitmentAmount";

export const commercialRouter = router({
  // PR 0 (Security Emergency Closure): fluxo de captação comercial pública da landing
  // (`/solicitar-proposta`) — permanece PÚBLICO por design (não há tenant nesta etapa).
  // Endurecido com: rate limit por IP, validação real de CNPJ (dígitos verificadores),
  // limites de payload nos campos livres, e honeypot anti-bot.
  create: publicProcedure
    .use(rateLimitMiddleware("commercial"))
    .input(
      z.object({
        orgaoNome: z.string().min(1).max(200),
        orgaoCnpj: z.string().min(14).max(18),
        orgaoEndereco: z.string().min(1).max(300),
        orgaoCidade: z.string().min(1).max(100),
        orgaoEstado: z.string().length(2),
        orgaoCep: z.string().min(8).max(9),
        responsavelNome: z.string().min(1).max(200),
        responsavelCargo: z.string().max(100).optional(),
        responsavelEmail: z.string().email().max(255),
        responsavelTelefone: z.string().min(10).max(20),
        planSlug: z.string().max(50),
        observacoes: z.string().max(2000).optional(),
        // Honeypot anti-bot: campo invisível ao usuário humano no formulário real;
        // qualquer preenchimento indica submissão automatizada. Sem `.max(0)` aqui de
        // propósito — a rejeição acontece no corpo da mutation (abaixo), não no schema,
        // para não dar ao chamador automatizado um erro de validação que ensine o formato
        // esperado do campo.
        website: z.string().optional(),
      })
    )
    .mutation(async ({ input }) => {
      if (input.website) {
        // Honeypot preenchido — descarta silenciosamente sem revelar o motivo ao chamador.
        throw new TRPCError({ code: "BAD_REQUEST", message: "Solicitação inválida." });
      }

      const cnpjCheck = validateCNPJ(input.orgaoCnpj);
      if (!cnpjCheck.isValid) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: cnpjCheck.error || "CNPJ inválido",
        });
      }

      const plan = await db.getSubscriptionPlanBySlug(input.planSlug);
      if (!plan) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Plano não encontrado",
        });
      }

      const { website: _website, ...proposalInput } = input;

      const proposalId = await db.createProposalRequest({
        ...proposalInput,
        planName: plan.name,
        planPrice: plan.price,
        status: "pending",
      });

      // PR 0: removida a transição fabricada para "documents_sent" — nenhum documento é
      // enviado neste passo. O status avança para "documents_sent" somente via ação real
      // de um fluxo autorizado (hoje: `updateStatus`, admin-gated).

      return { proposalId };
    }),

  // `generateDocuments` foi removido nesta PR (Security Emergency Closure): era
  // `publicProcedure`, autorizava só por `proposalId` sequencial e devolvia um ZIP com
  // documentos empresariais completos (contrato social, certidões etc.) sem nenhum
  // consumidor funcional legítimo — o frontend chamava `proposals.generateDocuments`,
  // router inexistente no appRouter (`proposals` nunca foi registrado), logo o download
  // já era um call morto em runtime. Não foi substituído por outro mecanismo: não há
  // necessidade legítima comprovada de download externo nesta fase. Se essa necessidade
  // surgir, o desenho correto é um capability token criptográfico, expirável, escopado e
  // vinculado à proposta — nunca autorização por ID sequencial.

  list: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user.role !== "admin") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Apenas administradores podem acessar",
      });
    }

    return await db.getAllProposalRequests();
  }),

  updateStatus: protectedProcedure
    .input(
      z.object({
        proposalId: z.number(),
        status: z.enum(["pending", "documents_sent", "empenho_received", "activated", "cancelled"]),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (ctx.user.role !== "admin") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem atualizar status",
        });
      }

      await db.updateProposalRequestStatus(input.proposalId, input.status);
      return { success: true };
    }),

  /**
   * ADMIN-0.1 — contrato monetário EXPLÍCITO: a interface envia o TEXTO em reais (`valorEmpenhoReais`); o servidor
   * converte para CENTAVOS inteiros (sem float) e persiste em `valorEmpenho` (INT, centavos). Antes, `valorEmpenho`
   * numérico em reais era gravado sem conversão (R$ 1.500,50 → 1501). O campo numérico antigo é RECUSADO (contrato
   * estrito), para nenhum cliente desatualizado gravar na escala errada. Registro + auditoria na mesma transação.
   */
  registerEmpenho: protectedProcedure
    .input(
      z.object({
        proposalId: z.number().int().positive(),
        numeroEmpenho: z.string().trim().min(1).max(50),
        dataEmpenho: z.date(),
        valorEmpenhoReais: z.string().max(40),
        observacoes: z.string().max(2000).optional(),
      }).strict()
    )
    .mutation(async ({ input, ctx }) => {
      if (ctx.user.role !== "admin") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem registrar empenho",
        });
      }

      const amount = parseCommitmentAmountToCents(input.valorEmpenhoReais);
      if (!amount.ok) {
        throw new TRPCError({ code: "BAD_REQUEST", message: COMMITMENT_AMOUNT_MESSAGES[amount.reason] });
      }
      // `dataEmpenho` é TIMESTAMP no MySQL (1970-01-01 … 2038-01-19): fora da faixa, recusa clara em vez de erro de banco.
      const ts = input.dataEmpenho.getTime();
      if (Number.isNaN(ts) || ts < Date.UTC(1990, 0, 1) || ts > Date.UTC(2037, 11, 31)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Data do empenho inválida (aceita entre 01/01/1990 e 31/12/2037)." });
      }

      let outcome: Awaited<ReturnType<typeof db.registerProposalEmpenhoAudited>>;
      try {
        outcome = await db.registerProposalEmpenhoAudited({
          proposalId: input.proposalId,
          numeroEmpenho: input.numeroEmpenho,
          dataEmpenho: input.dataEmpenho,
          valorEmpenhoCents: amount.cents,
          observacoesEmpenho: input.observacoes ?? null,
          adminId: ctx.user.id,
          ipAddress: typeof ctx.req?.ip === "string" ? ctx.req.ip : undefined,
          correlationId: ctx.correlationId,
        });
      } catch (err) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Não foi possível registrar o empenho (auditoria ou bloqueio concorrente) — nenhuma alteração foi gravada. Tente novamente.",
          cause: err instanceof Error ? err : undefined,
        });
      }
      if (outcome.kind === "not_found") {
        throw new TRPCError({ code: "NOT_FOUND", message: "Proposta não encontrada" });
      }
      if (outcome.kind === "invalid_status") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Esta solicitação já foi concluída ou cancelada; o empenho não pode ser registrado." });
      }

      return { success: true, valorEmpenhoCents: amount.cents, corrected: outcome.corrected };
    }),

  /**
   * ADMIN-0.1 (hotfix seletivo de LICIGOV-LAUNCH-READY LR-03) — DESATIVADO. A interface enviava o id da PROPOSTA como
   * `userId` e o servidor criava assinatura ativa de 1 ano para um usuário arbitrário. O acesso é concedido por
   * organização (Administração › Organizações). A procedure continua registrada e recusa ANTES de qualquer leitura ou
   * escrita; dados históricos (`subscriptions`, `proposal_requests`) não são alterados.
   */
  activateSubscription: protectedProcedure
    .input(z.object({ proposalId: z.number(), userId: z.number().optional() }).passthrough())
    .mutation(({ ctx }) => throwLegacyEndpointDisabled(
      "commercial.activateSubscription", "LR-03", ctx,
      "Conceda o acesso por organização: Administração › Organizações (criar órgão e convidar o administrador).",
    )),

  uploadEmpenho: protectedProcedure
    .input(
      z.object({
        proposalId: z.number(),
        fileUrl: z.string(),
        fileKey: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (ctx.user.role !== "admin") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem fazer upload de empenho",
        });
      }

      const proposal = await db.getProposalRequestById(input.proposalId);
      if (!proposal) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Proposta não encontrada",
        });
      }

      await db.updateProposalRequest(input.proposalId, {
        empenhoFileUrl: input.fileUrl,
        empenhoFileKey: input.fileKey,
      });

      return { success: true };
    }),

  uploadContrato: protectedProcedure
    .input(
      z.object({
        proposalId: z.number(),
        fileUrl: z.string(),
        fileKey: z.string(),
        dataAssinatura: z.date(),
        dataInicioVigencia: z.date(),
        dataFimVigencia: z.date(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (ctx.user.role !== "admin") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem fazer upload de contrato",
        });
      }

      const proposal = await db.getProposalRequestById(input.proposalId);
      if (!proposal) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Proposta não encontrada",
        });
      }

      const now = new Date();
      const diffDays = Math.ceil((input.dataFimVigencia.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      let statusVigencia: "vigente" | "vence_30_dias" | "vence_60_dias" | "vence_90_dias" | "vencido" = "vigente";
      
      if (diffDays < 0) {
        statusVigencia = "vencido";
      } else if (diffDays <= 30) {
        statusVigencia = "vence_30_dias";
      } else if (diffDays <= 60) {
        statusVigencia = "vence_60_dias";
      } else if (diffDays <= 90) {
        statusVigencia = "vence_90_dias";
      }

      await db.updateProposalRequest(input.proposalId, {
        contratoFileUrl: input.fileUrl,
        contratoFileKey: input.fileKey,
        dataAssinatura: input.dataAssinatura,
        dataInicioVigencia: input.dataInicioVigencia,
        dataFimVigencia: input.dataFimVigencia,
        statusVigencia,
      });

      await db.createAuditLog({
        adminId: ctx.user.id,
        action: "other",
        details: `Contrato assinado anexado para proposta #${input.proposalId} - Vigência: ${input.dataInicioVigencia.toLocaleDateString('pt-BR')} a ${input.dataFimVigencia.toLocaleDateString('pt-BR')}`,
      });

      return { success: true };
    }),
});
