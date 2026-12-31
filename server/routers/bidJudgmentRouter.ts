/**
 * Central de Julgamento Inteligente — rotas. O órgão vem sempre do contexto autenticado, nunca da entrada. Leitura para quem
 * é do órgão; escrita a partir de operador(a), com a licença do módulo Processo Licitatório.
 */
import { z } from "zod";
import { orgRoleProcedure, router, tenantProcedure } from "../_core/trpc";
import { rateLimitMiddleware } from "../services/rateLimiter";
import { requireModuleLicense } from "../services/moduleLicenseEnforcement";
import { readNextBatch } from "../services/bidJudgment/documentReading";
import { isJudgmentCentralEnabled, requireJudgmentCentral } from "../services/bidJudgment/availability";
import { assistBidder } from "../services/bidJudgment/assistedAnalysisService";
import { explainFinding, getJudgmentSummary } from "../services/bidJudgment/judgmentReadModel";
import * as service from "../services/bidJudgment/judgmentService";
import { bidderSchema, CHECK_RESULTS, declaredFactSchema, DOCUMENT_ROLES, DRAFT_KINDS, proposalSchema, requirementSchema, settingsSchema } from "../domain/bidJudgment/types";
import { engineeringInputSchema } from "../domain/bidJudgment/engineering";
import { formatOf } from "../services/bidJudgment/documentReading";
import { getDocument } from "../db/bidJudgmentRepository";
import { storageSignedUrl } from "../storage";

const id = z.string().regex(/^[0-9a-z]{1,20}$/i);
const processId = z.string().min(1).max(20);
const bidderKey = z.string().regex(/^L\d{14}$/);
const revision = z.number().int().min(0);
const requirementKey = z.string().regex(/^R-\d{3}$/);
const stage = z.enum(["referencia", "inicial", "ajustada"]);
const ws = z.object({ workspaceId: id });
const withBidder = ws.extend({ bidderKey });

const read = tenantProcedure.use(requireJudgmentCentral);
const write = orgRoleProcedure("operator").use(requireJudgmentCentral).use(requireModuleLicense("processo_licitatorio"));
interface Ctx { organizationId?: number | null; user: { id: number } | null; correlationId?: string }
const scopeOf = (ctx: Ctx, workspaceId: string) => ({ organizationId: ctx.organizationId!, workspaceId });
const actorOf = (ctx: Ctx) => ({ userId: ctx.user!.id, correlationId: ctx.correlationId ?? "" });

export const judgmentRouter = router({
  /** Única rota sem a liberação: a tela pergunta se o órgão tem a Central e se a pessoa pode gravar. */
  availability: tenantProcedure.query(async ({ ctx }) => ({ enabled: await isJudgmentCentralEnabled(ctx.organizationId!), canWrite: !!ctx.orgMembership && ctx.orgMembership.role !== "viewer" })),
  processes: read.query(({ ctx }) => service.listCentrals(ctx.organizationId!)),
  open: write.input(z.object({ processId })).mutation(({ ctx, input }) => service.openCentral({ organizationId: ctx.organizationId!, processId: input.processId, actor: actorOf(ctx) })),
  /** Contrato somente leitura para outros módulos; também diz se a central existe. */
  summary: read.input(z.object({ processId })).query(({ ctx, input }) => getJudgmentSummary({ organizationId: ctx.organizationId!, processId: input.processId })),
  explain: read.input(z.object({ processId, bidderKey, requirementKey })).query(({ ctx, input }) => explainFinding({ organizationId: ctx.organizationId!, ...input })),
  find: read.input(z.object({ processId })).query(({ ctx, input }) => service.findCentral(ctx.organizationId!, input.processId)),
  state: read.input(ws).query(({ ctx, input }) => service.centralState(scopeOf(ctx, input.workspaceId))),
  bidder: read.input(withBidder).query(({ ctx, input }) => service.bidderState(scopeOf(ctx, input.workspaceId), input.bidderKey)),
  findingHistory: read.input(withBidder.extend({ requirementKey })).query(({ ctx, input }) => service.findingTimeline(scopeOf(ctx, input.workspaceId), input.bidderKey, input.requirementKey)),
  pendingHistory: read.input(withBidder.extend({ code: z.string().regex(/^P-\d{2,3}$/) })).query(({ ctx, input }) => service.pendingTimeline(scopeOf(ctx, input.workspaceId), input.bidderKey, input.code)),
  page: read.input(ws.extend({ documentId: id, page: z.number().int().min(1).max(2000) })).query(({ ctx, input }) => service.pageForViewing(scopeOf(ctx, input.workspaceId), input.documentId, input.page)),
  /** Dados que já estão nos arquivos lidos, com a origem. Só leitura: quem grava é a pessoa, no formulário. */
  settingsSuggestions: read.input(ws).query(({ ctx, input }) => service.settingsSuggestions(scopeOf(ctx, input.workspaceId))),
  /** Ordem das fases para a navegação, com a origem. Só leitura: a decisão é registrada na Configuração do certame. */
  sequence: read.input(ws).query(({ ctx, input }) => service.phaseSequence(scopeOf(ctx, input.workspaceId))),
  sheetFacts: read.input(ws.extend({ bidderKey: z.union([bidderKey, z.literal("")]) })).query(({ ctx, input }) => service.sheetFacts(scopeOf(ctx, input.workspaceId), input.bidderKey)),
  /** Link temporário para o arquivo original; PDF abre na página da evidência. */
  originalUrl: read.input(ws.extend({ documentId: id })).query(async ({ ctx, input }) => {
    const scope = scopeOf(ctx, input.workspaceId); await service.loadCentral(scope);
    const d = await getDocument(scope, input.documentId); if (!d) return null;
    return { url: (await storageSignedUrl(d.storageKey, 600, d.fileName, "inline")).url, isPdf: formatOf(d.mimeType, d.fileName) === "pdf" };
  }),

  saveSettings: write.input(ws.extend({ value: settingsSchema, expectedRevision: revision })).mutation(({ ctx, input }) => service.saveSettings(scopeOf(ctx, input.workspaceId), input.value, input.expectedRevision, actorOf(ctx))),
  saveBidder: write.input(ws.extend({ bidderKey: bidderKey.nullable(), value: bidderSchema, expectedRevision: revision })).mutation(({ ctx, input }) => service.saveBidder(scopeOf(ctx, input.workspaceId), input, actorOf(ctx))),
  attachDocument: write.input(ws.extend({ sessionId: z.number().int().positive(), role: z.enum(DOCUMENT_ROLES), bidderKey: z.union([bidderKey, z.literal("")]), lot: z.string().trim().max(40), supersedesId: id.nullable(), answers: z.array(z.string().regex(/^P-\d{2,3}$/)).max(200).optional() }))
    .mutation(({ ctx, input }) => service.attachUploadedDocument(scopeOf(ctx, input.workspaceId), input.sessionId, input, actorOf(ctx))),
  attachOfficialNotice: write.input(ws.extend({ supersedesId: id.nullable() })).mutation(({ ctx, input }) => service.attachOfficialNotice(scopeOf(ctx, input.workspaceId), input.supersedesId, actorOf(ctx))),
  /** Lê um lote de páginas. A tela repete até terminar; fechar a tela só pausa. */
  readDocument: write.use(rateLimitMiddleware("judgmentReading")).input(ws.extend({ documentId: id })).mutation(async ({ ctx, input }) => { const scope = scopeOf(ctx, input.workspaceId); await service.loadCentral(scope); return readNextBatch(scope, input.documentId); }),
  cancelReading: write.input(ws.extend({ documentId: id, cancel: z.boolean() })).mutation(({ ctx, input }) => service.cancelReading(scopeOf(ctx, input.workspaceId), input.documentId, input.cancel)),
  retryPages: write.use(rateLimitMiddleware("judgmentReading")).input(ws.extend({ documentId: id })).mutation(({ ctx, input }) => service.retryUnreadPages(scopeOf(ctx, input.workspaceId), input.documentId)),
  acknowledgePage: write.input(ws.extend({ documentId: id, page: z.number().int().min(1).max(2000), note: z.string().trim().min(3).max(300) })).mutation(({ ctx, input }) => service.acknowledgePage(scopeOf(ctx, input.workspaceId), input, actorOf(ctx))),

  buildMatrix: write.input(ws.extend({ expectedRevision: revision })).mutation(({ ctx, input }) => service.buildMatrix(scopeOf(ctx, input.workspaceId), input.expectedRevision, actorOf(ctx))),
  /** Resposta pontual: o arquivo novo substitui o edital ou só complementa. */
  relateNotice: write.input(ws.extend({ documentId: id, relation: z.enum(["substitui", "complementa"]), expectedRevision: revision })).mutation(({ ctx, input }) => service.relateNotice(scopeOf(ctx, input.workspaceId), input, actorOf(ctx))),
  reviewMatrix: write.input(ws.extend({ requirements: z.array(requirementSchema).max(400), expectedRevision: revision })).mutation(({ ctx, input }) => service.reviewMatrix(scopeOf(ctx, input.workspaceId), input, actorOf(ctx))),
  analyze: write.input(withBidder).mutation(({ ctx, input }) => service.analyzeBidder(scopeOf(ctx, input.workspaceId), input.bidderKey, actorOf(ctx))),
  assist: write.use(rateLimitMiddleware("judgmentAssist")).input(withBidder.extend({ idempotencyKey: z.string().min(8).max(64) })).mutation(({ ctx, input }) => assistBidder(scopeOf(ctx, input.workspaceId), { bidderKey: input.bidderKey, idempotencyKey: input.idempotencyKey }, actorOf(ctx))),
  review: write.input(withBidder.extend({ items: z.array(z.object({ requirementKey, findingRevision: z.number().int().min(1), result: z.enum(CHECK_RESULTS), note: z.string().trim().max(2000) }).strict()).min(1).max(400) }))
    .mutation(({ ctx, input }) => service.reviewFindings(scopeOf(ctx, input.workspaceId), input.bidderKey, input.items, actorOf(ctx))),

  generateDraft: write.input(withBidder.extend({ kind: z.enum(DRAFT_KINDS), codes: z.array(z.string().regex(/^[PVE]-\d{2,4}$/)).max(400).nullable(), expectedRevision: revision, replaceEdited: z.boolean() })).mutation(({ ctx, input }) => service.generateDraft(scopeOf(ctx, input.workspaceId), input, actorOf(ctx))),
  saveDraft: write.input(withBidder.extend({ kind: z.enum(DRAFT_KINDS), full: z.string().max(120000), short: z.string().max(60000), expectedRevision: revision })).mutation(({ ctx, input }) => service.saveDraft(scopeOf(ctx, input.workspaceId), input, actorOf(ctx))),
  declareFact: write.input(ws.extend({ fact: declaredFactSchema, expectedRevision: revision })).mutation(({ ctx, input }) => service.declareFact(scopeOf(ctx, input.workspaceId), input.fact, input.expectedRevision, actorOf(ctx))),

  previewItems: write.input(ws.extend({ stage, bidderKey: z.union([bidderKey, z.literal("")]), documentId: id.nullable(), pasted: z.string().max(500_000).nullable() })).mutation(({ ctx, input }) => service.previewItems(scopeOf(ctx, input.workspaceId), input)),
  saveProposal: write.input(ws.extend({ stage, bidderKey: z.union([bidderKey, z.literal("")]), value: proposalSchema, expectedRevision: revision })).mutation(({ ctx, input }) => service.saveProposal(scopeOf(ctx, input.workspaceId), input, actorOf(ctx))),
  saveEngineering: write.input(ws.extend({ bidderKey: z.union([bidderKey, z.literal("")]), value: engineeringInputSchema, expectedRevision: revision })).mutation(({ ctx, input }) => service.saveEngineering(scopeOf(ctx, input.workspaceId), input, actorOf(ctx))),

  exportJudgment: write.input(withBidder.extend({ what: z.enum(["relatorio", ...DRAFT_KINDS]), format: z.enum(["docx", "pdf"]) })).mutation(({ ctx, input }) => service.exportJudgment(scopeOf(ctx, input.workspaceId), input, actorOf(ctx))),
});
