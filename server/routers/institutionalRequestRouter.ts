/**
 * Kernel — Institutional Request Router (operational).
 *
 * Endpoints do Institutional Request Engine. Toda comunicação entre Business
 * Domains passa por aqui. tenantProcedure, multi-tenant (jamais cruza organizações).
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { requireContractingSubject } from "./contractingSubjectGuard";
import { subjectKindFromSourceDomain } from "../domain/contractingSubject";
import { router, tenantProcedure, orgRoleProcedure } from "../_core/trpc";
import { requireInstitutionalAuthority } from "../services/institutionalAuthorityService";
import { assignTo, transition, requestRoutingViolation, requiresGovernedLegalOpinionFlow, LEGAL_OPINION_GOVERNED_FLOW } from "../domain/institutionalRequest";
import {
  requestInstitutionalReview, receiveRequest, respondRequest, archiveRequest, readLegalOpinionForConsumer,
} from "../services/institutionalRequestService";
import {
  getRequest, updateRequestStatus, insertAssignment,
  listPendingForDomain, listCompletedForDomain, listRequestTimeline, listDocumentReferences, getResponseForRequest,
} from "../db/institutionalRequests";
import { createRequestAssignment } from "../domain/requestAssignment";
import { getMembership } from "../services/tenantService";
import { assertModuleLicenseForOperation } from "../services/moduleLicenseEnforcement";
import { verifyRequestDocumentReferences } from "../services/institutionalRequestDocuments";
import { getContractWorkspace } from "../db/contractWorkspace";

const DOMAINS = ["processo_licitatorio", "contratacao_direta", "contratos", "parecer_juridico", "gestao_departamento", "controle_interno"] as const;
const REQUEST_TYPES = ["LEGAL_OPINION_INITIAL", "LEGAL_OPINION_FINAL", "CONTROL_REVIEW", "TECHNICAL_REVIEW", "DOCUMENT_REVIEW", "APPROVAL", "SIGNATURE", "INFORMATION_REQUEST", "CORRECTION_REQUEST"] as const;
const PRIORITIES = ["baixa", "media", "alta", "urgente"] as const;
const RESPONSE_TYPES = ["parecer", "revisao", "aprovacao", "informacao", "correcao", "assinatura"] as const;
const RESPONSE_STATUSES = ["favoravel", "desfavoravel", "com_ressalvas", "informativo", "concluido"] as const;
const SIGNATURE_METHODS = ["manual", "icp_brasil", "gov_br", "certificado_a1"] as const;

async function requireRequest(id: string, orgId: number) {
  const r = await getRequest(id, orgId);
  if (!r) throw new TRPCError({ code: "NOT_FOUND", message: "Solicitação não encontrada nesta organização." });
  return r;
}

/**
 * NEW-007 — solicitação destinada ao Parecer Jurídico OU juridicamente tipificada (`LEGAL_OPINION_*`, inclusive registro legado com
 * destino incoerente) só é designada, recebida, respondida/assinada, devolvida ou arquivada pelo fluxo GOVERNADO do Parecer
 * (`legalOpinionWorkspace.*`: autoridade do procurador designado). Pelo router genérico, um operator sem atribuição concluiria a
 * solicitação com um "parecer favorável assinado" que o contrato/contratação direta exibem. Recusa ANTES de qualquer escrita.
 */
function assertNotGovernedLegalOpinion(req: { destinationDomain: string; requestType?: string | null }): void {
  if (requiresGovernedLegalOpinionFlow(req)) {
    throw new TRPCError({ code: "FORBIDDEN", message: `${LEGAL_OPINION_GOVERNED_FLOW}: solicitação de parecer jurídico é tratada no módulo Parecer Jurídico (procurador designado).` });
  }
}

/**
 * M8 pós-homologação — toda MUTAÇÃO da solicitação institucional exige papel operacional (operator+), como as mutações do
 * Parecer (NEW-007) e da origem. Antes eram `tenantProcedure` puro: um viewer podia criar, designar, receber, "responder com
 * assinatura" (o contrato lê a resposta como parecer), devolver ou arquivar. Leituras seguem `tenantProcedure`.
 */
const requestMutationProcedure = orgRoleProcedure("operator");

export const institutionalRequestRouter = router({
  createRequest: requestMutationProcedure
    .input(z.object({
      sourceDomain: z.enum(DOMAINS),
      destinationDomain: z.enum(DOMAINS),
      requestType: z.enum(REQUEST_TYPES),
      referenceProcessId: z.string().min(1),
      title: z.string().min(1),
      description: z.string().optional(),
      priority: z.enum(PRIORITIES).optional(),
      documents: z.array(z.object({ documentId: z.string(), title: z.string().optional(), version: z.number().optional() })).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      // NEW-007 — tipo jurídico só com destino Parecer Jurídico (sem rota alternativa ao fluxo governado). Antes de gravar.
      const violation = requestRoutingViolation(input);
      if (violation) throw new TRPCError({ code: "BAD_REQUEST", message: violation });
      // PROMPT 15 — a referência de processo é TIPADA pelo domínio de origem: um pedido "contratacao_direta" só referencia um
      // workspace da Direta do órgão; "processo_licitatorio", só um Processo Licitatório. Antes, qualquer id era aceito (inclusive
      // de outro domínio), e um pedido "ativo" indevido bloqueava a solicitação governada de parecer da Direta.
      const subjectKind = subjectKindFromSourceDomain(input.sourceDomain);
      if (subjectKind) await requireContractingSubject(input.referenceProcessId, orgId, subjectKind);
      // ADOPTION-FAST-01 — referência VERIFICADA pelo servidor: pedido que parte de Contratos referencia um contrato DO PRÓPRIO órgão (antes, qualquer
      // texto era aceito como "contrato" e o parecer exibia a origem como se fosse conferida). Inexistente/de outro órgão ⇒ NOT_FOUND neutro.
      if (input.sourceDomain === "contratos" && !(await getContractWorkspace(input.referenceProcessId, orgId))) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado nesta organização." });
      }
      // ADOPTION-FAST-01 — pedido ao Parecer Jurídico é operação NOVA do módulo: a mesma licença das rotas governadas (`requestStandalone`,
      // `requestLegalOpinion` de Contratos/Direta/Processo), antes de qualquer escrita. Demais domínios de destino não são afetados.
      if (input.destinationDomain === "parecer_juridico") {
        await assertModuleLicenseForOperation({ organizationId: orgId, businessDomainCode: "parecer_juridico", procedure: "institutionalRequest.createRequest", correlationId: ctx.correlationId });
      }
      // ADOPTION-FAST-01 — título, versão e snapshot das referências vêm do servidor (documento oficial do órgão); o cliente só aponta o documento.
      const documents = await verifyRequestDocumentReferences(orgId, input.documents);
      const result = await requestInstitutionalReview({
        organizationId: orgId, sourceDomain: input.sourceDomain, destinationDomain: input.destinationDomain,
        requestType: input.requestType, referenceProcessId: input.referenceProcessId, title: input.title,
        description: input.description, priority: input.priority, requestedBy: ctx.user.id,
        documents: documents.length ? documents : undefined, correlationId: ctx.correlationId,
      });
      return result;
    }),

  assignRequest: requestMutationProcedure
    .input(z.object({ requestId: z.string().min(1), userId: z.number(), sector: z.string().optional(), queue: z.string().optional(), priority: z.enum(PRIORITIES).optional() }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const req = await requireRequest(input.requestId, orgId);
      assertNotGovernedLegalOpinion(req);
      // O designado precisa ser membro ATIVO desta organização (nunca um usuário de outro tenant).
      const member = await getMembership(input.userId, orgId);
      if (!member || member.ativo === false) throw new TRPCError({ code: "BAD_REQUEST", message: "O usuário designado não é membro ativo desta organização." });
      const assignment = createRequestAssignment({
        requestId: req.id, organizationId: orgId, userId: input.userId, sector: input.sector, queue: input.queue,
        priority: input.priority, correlationId: ctx.correlationId,
      });
      await insertAssignment(assignment);
      const assigned = assignTo(req, input.userId);
      await updateRequestStatus(req.id, orgId, req.status, input.userId, assigned.updatedAt);
      return { assignment, requestId: req.id };
    }),

  receiveRequest: requestMutationProcedure
    .input(z.object({ requestId: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      assertNotGovernedLegalOpinion(await requireRequest(input.requestId, orgId));
      const request = await receiveRequest(input.requestId, orgId, ctx.user.id);
      return { request };
    }),

  listPending: tenantProcedure
    .input(z.object({ domain: z.enum(DOMAINS), limit: z.number().min(1).max(100).optional() }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const requests = await listPendingForDomain(orgId, input.domain, input.limit ?? 50);
      return { requests, total: requests.length };
    }),

  listCompleted: tenantProcedure
    .input(z.object({ domain: z.enum(DOMAINS), asSource: z.boolean().optional(), limit: z.number().min(1).max(100).optional() }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const requests = await listCompletedForDomain(orgId, input.domain, input.asSource ?? false, input.limit ?? 50);
      return { requests, total: requests.length };
    }),

  respond: requestMutationProcedure
    .input(z.object({
      requestId: z.string().min(1),
      responseType: z.enum(RESPONSE_TYPES),
      responseStatus: z.enum(RESPONSE_STATUSES),
      comments: z.string().optional(),
      attachedDocuments: z.array(z.string()).optional(),
      sign: z.enum(SIGNATURE_METHODS).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      assertNotGovernedLegalOpinion(await requireRequest(input.requestId, orgId));
      // SECURITY-02 — a resposta institucional (aprovação, assinatura, manifestação favorável/desfavorável) é ato do órgão:
      // exige membership REAL do respondente; a projeção sintética do admin de plataforma não responde pelo órgão.
      await requireInstitutionalAuthority({
        userId: ctx.user.id, organizationId: orgId, minRole: "operator",
        operation: "institutionalRequest.respond", correlationId: ctx.correlationId,
      });
      const result = await respondRequest({
        id: input.requestId, organizationId: orgId, responder: ctx.user.id, responseType: input.responseType,
        responseStatus: input.responseStatus, comments: input.comments, attachedDocuments: input.attachedDocuments,
        sign: input.sign, correlationId: ctx.correlationId,
      });
      return result;
    }),

  returnRequest: requestMutationProcedure
    .input(z.object({ requestId: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const req = await requireRequest(input.requestId, orgId);
      assertNotGovernedLegalOpinion(req);
      if (req.status === "RETURNED") {
        return { success: true, requestId: req.id, status: "RETURNED" as const };
      }
      const returned = transition(req, "RETURNED");
      await updateRequestStatus(req.id, orgId, "RETURNED", req.assignedTo, returned.updatedAt);
      return { success: true, requestId: req.id, status: "RETURNED" as const };
    }),

  archive: requestMutationProcedure
    .input(z.object({ requestId: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      assertNotGovernedLegalOpinion(await requireRequest(input.requestId, orgId));
      const request = await archiveRequest(input.requestId, orgId, ctx.user.id);
      return { success: true, requestId: request.id, status: "ARCHIVED" as const };
    }),

  getTimeline: tenantProcedure
    .input(z.object({ requestId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const [timeline, documents, response, opinion] = await Promise.all([
        listRequestTimeline(input.requestId, orgId),
        listDocumentReferences(input.requestId, orgId),
        getResponseForRequest(input.requestId, orgId),
        readLegalOpinionForConsumer(input.requestId, orgId),
      ]);
      // NEW-007 — a resposta institucional é exibida como registrada; `legalOpinion` diz se é parecer jurídico governado.
      return { timeline, documents, response, legalOpinion: opinion.legalOpinion };
    }),
});
