/**
 * Sprint 5.1 — Procurement Process Router (operational).
 *
 * Conduz o servidor pelo ciclo do Processo Licitatório. Documentos são
 * consequência do fluxo. tenantProcedure, multi-tenant, timeline auditável.
 * Todo acesso ao Kernel ocorre via kernelAccessService (nos serviços).
 */
import { TemplateWorkflowError } from "../services/institutionalTemplates/errors";
import { loadAssistedNarratives } from "../services/authoring/assistedDraftService";
import { proposeDfdFields, proposeDocumentFields } from "../services/authoring/dfdFieldProposalService";
import type { PromotableKind } from "../services/documentPromotionService";
import { requireModuleLicense } from "../services/moduleLicenseEnforcement";
import { requestProcessLegalOpinion, getProcessLegalOpinionTracking } from "../services/processLegalOpinionService";
import { PROCESS_OPINION_DOCUMENT_KINDS } from "../domain/processLegalOpinion";
import { displayLateBoundForDraft } from "../domain/institutionalTemplates/lifecycleLateBound";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { ContractingSubjectConflictError } from "../db/contractingSubject";
import { SUBJECT_KIND_INPUT, assertDocumentKindForSubject, requireContractingSubject } from "./contractingSubjectGuard";
import { businessDomainOfKind, type ContractingSubjectKind } from "../domain/contractingSubject";
import { throwLegacyEndpointDisabled } from "../services/legacyEndpointGuard";
import { router, tenantProcedure, orgRoleProcedure, institutionalProcedure } from "../_core/trpc";
import {
  createProcurementWorkspace,
  setStage,
  type StartOption,
  type ProcurementWorkspace,
} from "../domain/procurementProcess";
import { createDFDState, importDFD as importDFDDomain, type DFDSource } from "../domain/dfdState";
import {
  generateDocument, generateNotice, generateDFDDraft, saveDFDDraft, saveReviewableDraft, getEditalSourceState, getAuthoringSourceState,
  getDFDAssistState, reconcileDFDFieldDraft, generateDFDJustificationDraft, acceptDFDJustificationSuggestion,
} from "../services/procurementProcessService";
import { resolveProcurementContext, recordContextAssertions } from "../services/canonicalContextService";
import { promoteOfficialDocument, getOfficialPromotionSummary, draftContentHash } from "../services/documentPromotionService";
import { templateIssuanceHook } from "../services/institutionalTemplates/integration";
import { editalDefinitionDocument, generateTemplatedDocument, inspectTemplateReview, preflightTemplatedDocument } from "../services/institutionalTemplates/templateCompositionService";
import { isTemplatePersistenceError } from "../db/institutionalTemplates";
import { getEditalPreparationState } from "../services/institutionalTemplates/editalPreparationService";
import { getLicitacoesProfileState, type LicitacoesProfileContext } from "../services/institutionalTemplates/licitacoesProfileService";
import { getBudgetDisclosureState, getCertameConfigState, getItemsParticipationState } from "../services/institutionalTemplates/certameConfigService";
import { DOCUMENT_PROPOSAL_KINDS } from "../domain/documentFieldProposals";
import { getTrStructuredState, recordTrStructuredParams, renderBudgetAllocationForTr, renderTrStructuredBlock, resolveTrSelectionDecisions } from "../services/institutionalTemplates/trStructuredParamsService";
import { getTemplateCompositionPorts, templateCompositionPortsConfigured } from "../services/institutionalTemplates/portsRegistry";
import { describeEditalTrDraft, generateEditalRouted, listEditalTrCandidates, recoverComposedEditalContext, resolveEditalTemplate, type BridgeDeps } from "../services/institutionalTemplates/editalBridgeService";
import { applyGovernedItemTransition } from "../services/itemIntelligenceService";
import {
  readContractItemsSyncState, specificationDiverges, specificationDigest, syncContractItemsToIntelligence, proposeItemDescriptionImprovement,
} from "../services/contractItemIntelligenceService";
import { analyzeItemSpecification } from "../domain/contractItemIntelligence";
import {
  importManualPriceResearch, applyItemSourceUpdate, previewItemSourceUpdate, resolveItemIdentity,
} from "../services/itemMaterializationService";
import { findPriceOutliers } from "@shared/itemApprovalGate";
import { UNISSUED_DRAFT_MARKING } from "@shared/documentMarkers";
import { reaisToCents } from "../domain/money";
import { missingOfficialKinds, processIssueRefusalMessage } from "../domain/processIssuance";
import { serviceLogger } from "../services/observabilityService";
import { demonstrativePriceNotice } from "../services/priceGovernanceService";
import { exportDocument as exportDocumentCore, formatBrazilianDateTime } from "../services/documentExportService";
import { describeCurrentDraftIdentity, describeDraftExportTargets, draftExportIdentityLabels, exportDraftSnapshot, SnapshotExportError, SNAPSHOT_KINDS, type SnapshotKind } from "../services/draftSnapshotExportService";
import { logActivity } from "../services/activityLogService";
import {
  PROCESS_ALREADY_EXISTS, ProcessAlreadyExistsError, PROCUREMENT_PROCESS_ALREADY_EXISTS_MESSAGE, procurementCreateMismatches,
} from "../domain/processCreateContract";
import { listContextFacts } from "../db/procurementContext";
import { timelineSummaryForAccess } from "../domain/institutionalAuthority";
import { editalBoundaryParams, getEditalScopeSelection, recordEditalScope } from "../services/editalScopeService";
import { getAdjudicationFormState, recordAdjudicationForm } from "../services/adjudicationFormService";
import { PROCESS_SORTS } from "../domain/processListing";
import { searchProcessList } from "../services/processListingService";
import { getRequestingUnitState, recordRequestingUnit, REQUESTING_UNIT_MAX } from "../services/requestingUnitService";
import { storedProposalSet } from "../services/authoring/dfdProposalAcceptance";
import { recordContextProposals } from "../services/authoring/contextProposalService";
import { getProcessReview } from "../services/processReviewService";
import { EDITAL_OFFICIAL_PINS, PRELIMINARY_PINS, projetoBasicoPins } from "./editalPinsInput";
import { getDocumentCurrency, getProcessCurrency } from "../services/documentCurrencyService";
import { currencyFileNotices } from "../domain/documentCurrency";
import { withSuggestionTrail } from "../domain/suggestionTrail";
import { listSuggestionTrail } from "../services/suggestionTrailService";
import { getPriceResearchReview } from "../services/institutionalTemplates/priceResearchSourcesService";
import { PROCESS_DOCUMENTS, timelineDocumentName } from "../domain/processReview";
import { documentsInJourney } from "../domain/definitionDocument";
import { getDefinitionDocumentCapture, getDefinitionDocumentState } from "../services/definitionDocumentService";
import { getEditalAnnexPackage } from "../services/editalAnnexPackageService";
import { listTechnicalPieces, registerTechnicalPiece, technicalPieceDownload, withdrawTechnicalPiece } from "../services/technicalPieceService";
import { TECHNICAL_PIECE_ID, technicalPieceDeclaration } from "../domain/technicalPieces";
import { ALLOWED_TASK_ATTACHMENT_MIME_TYPES, MAX_TASK_ATTACHMENT_BASE64_CHARS } from "../domain/taskAttachmentPolicy";
import { ADJUDICATION_FORMS } from "../domain/adjudicationFormSelection";
import { getOrganizationById, getOrganizationMemberNames } from "../db/organizations";
import { getLatestOfficialPromotion, listLatestOfficialEmissions, officialEmissionsOf, officialVersionsOf } from "../db/officialDocumentPromotions";
import { exportOfficialDocument } from "../services/officialDocumentExportAdapter";
import { getOfficialDocument } from "../db/officialDocuments";
import { isCatalogItemCandidate, parsePriceResearchText, previewOfParse, PriceResearchAmbiguousError } from "../domain/priceResearchParser";
import { PriceQuoteReplacementRequiresConfirmationError } from "../domain/priceResearch";
import { BOUND_PREPARATORY_KINDS, getBoundDocumentComposition } from "../services/boundDocumentCompositionService";
/** Pin EXATO de versão oficial escolhido por pessoa (id + versão + hash) — nunca "a última". */
const BOUND_OFFICIAL_PIN = z.object({ documentId: z.string().min(1).max(40), version: z.number().int().min(1), contentHash: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
import { isFeatureEnabled } from "../services/featureFlagService";
import { CANONICAL_INGESTION_FLAG } from "../services/ingestionUploadService";
import {
  createProcessWithInitialEvent, getProcess, listProcesses, updateProcessStage,
  listIntelligentItems,
  recordProcessEvent, listProcessTimeline, listGeneratedDocuments,
  draftDescendsFromImport, getGeneratedDocumentByKind, getLatestDraftEdit,
  getIntelligentItem,
} from "../db/procurement";
import {
  classifyDraftHumanState, persistedEditalParameters, officialRegenerationBlock, EDITAL_TEXT_PARAMETER_MAX,
} from "../domain/draftRegeneration";

const log = serviceLogger("procurementProcessRouter");

const START_OPTIONS = [
  "criar_dfd", "importar_dfd", "importar_oficio", "importar_memorando", "importar_pdf", "iniciar_etp",
  // P0 piloto — entrada no ponto em que a Prefeitura já está.
  "importar_etp", "iniciar_pesquisa", "importar_tr", "iniciar_tr",
] as const;
const STAGES = ["NEW_PROCESS", "DFD", "ETP", "PRICE_RESEARCH", "ITEM_WORKSPACE", "TR", "NOTICE", "REVIEW", "ISSUED", "ARCHIVED"] as const;
const MODALITIES = ["pregao", "concorrencia", "leilao", "concurso", "chamada_publica", "credenciamento", "registro_de_precos"] as const;
const FORMS = ["eletronico", "presencial"] as const;
const PLATFORMS = ["compras_gov", "bll", "licitanet", "portal_proprio", "outra"] as const;

/**
 * PR-09 (SEM-014) — campos OPCIONAIS (retrocompatíveis) da regeneração de ETP/TR/Edital:
 *   - confirmReplace: confirmação EXPLÍCITA para substituir conteúdo humano (sem ela ⇒ CONFLICT
 *     HUMAN_EDIT_WOULD_BE_OVERWRITTEN antes de qualquer IA/write);
 *   - expectedContentHash: hash do rascunho que o humano viu (divergente ⇒ CONFLICT).
 */
/**
 * PR-09 / R5 (0311) — critério de julgamento / regime de execução: PROPOSTA textual opcional (bounded). O
 * repositório não define lista fechada para eles; vazio ⇒ ausência (mantém o persistido / NULL = [REVISAR]).
 */
const EDITAL_TEXT_PARAMETER = z.string().trim().max(EDITAL_TEXT_PARAMETER_MAX).optional();

const REGENERATION_GUARD_FIELDS = {
  confirmReplace: z.boolean().optional(),
  expectedContentHash: z.string().trim().min(1).optional(),
};

/**
 * PROMPT 15.1 / Frente L — fronteira da emissão oficial com sujeito tipado. Licitação (padrão): MESMA resolução de antes
 * (`requireProcess`, geração ativa) e sujeito `processo_licitatorio`. Direta: `requireContractingSubject` + recusa do Edital
 * (`assertDocumentKindForSubject`); o domínio gravado é `contratacao_direta` (linhagem oficial própria, nunca rotulada como Licitação).
 */
async function requireEmissionSubject(processId: string, orgId: number, subjectKind: ContractingSubjectKind | undefined, kind: PromotableKind) {
  if ((subjectKind ?? "licitacao") === "licitacao") {
    const p = await requireProcess(processId, orgId);
    return { businessDomain: "processo_licitatorio" as const, processNumber: p.processNumber, object: p.object };
  }
  assertDocumentKindForSubject("direta", kind);
  const v = await requireContractingSubject(processId, orgId, "direta");
  return { businessDomain: businessDomainOfKind(v.kind), processNumber: v.processNumber, object: v.object };
}

async function requireProcess(id: string, orgId: number) {
  const p = await getProcess(id, orgId);
  if (!p) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
  return p;
}

/**
 * R3 / PR-05 (SEM-002) — a criação colidiu com a chave natural (org + número). NADA foi escrito. Relê o
 * existente NO ÓRGÃO do contexto e decide SEM ESCREVER (contrato: server/domain/processCreateContract.ts):
 * retry idempotente da MESMA criação (mesmo ator + payload normalizado idêntico) ⇒ devolve o registro
 * PERSISTIDO com `created: false`; qualquer outro caso ⇒ CONFLICT `PROCESS_ALREADY_EXISTS`.
 */
async function resolveExistingProcurementCreate(p: {
  organizationId: number; processId: string; actorUserId: number; correlationId: string; startedAt: number;
  request: { object: string; startOption: string; modality?: string; requestingUnit: string | null };
}): Promise<{ process: ProcurementWorkspace; created: false }> {
  const existing = await getProcess(p.processId, p.organizationId);
  let mismatches = ["missing"];
  if (existing) {
    const facts = await listContextFacts(p.organizationId, existing.id);
    const createRequestingUnits = facts
      .filter((f) => f.path === "demand.requestingUnit" && f.sourceType === "process" && f.sourceVersion === "create")
      .map((f) => (typeof f.value === "string" ? f.value : JSON.stringify(f.value)));
    mismatches = procurementCreateMismatches({
      responsibleUser: existing.responsibleUser, object: existing.object, startOption: existing.startOption,
      modality: existing.modality, createRequestingUnits,
    }, { actorUserId: p.actorUserId, ...p.request });
  }
  if (existing && mismatches.length === 0) {
    log.info("create_process_replayed", {
      organizationId: p.organizationId, processId: existing.id, actorUserId: p.actorUserId, correlationId: p.correlationId,
      outcome: "IDEMPOTENT_CONVERGENCE", durationMs: Date.now() - p.startedAt,
    });
    return { process: existing, created: false };
  }
  // Só NOMES de campo divergentes (sem valores/PII); o registro existente não é tocado.
  log.warn("create_process_conflict", {
    organizationId: p.organizationId, processId: p.processId, actorUserId: p.actorUserId, correlationId: p.correlationId,
    outcome: "CONFLICT", reason: PROCESS_ALREADY_EXISTS, mismatches, durationMs: Date.now() - p.startedAt,
  });
  throw new TRPCError({ code: "CONFLICT", message: PROCUREMENT_PROCESS_ALREADY_EXISTS_MESSAGE });
}

// Acabamento institucional das exportações (PR #188).
const DOC_TITLES: Record<"dfd" | "etp" | "tr" | "projeto_basico" | "edital", string> = {
  dfd: "DFD — Documento de Formalização da Demanda",
  etp: "ETP — Estudo Técnico Preliminar",
  tr: "TR — Termo de Referência",
  projeto_basico: "Projeto Básico",
  edital: "Edital",
};
const STATUS_LABELS: Record<string, string> = {
  rascunho: "RASCUNHO", em_revisao: "EM REVISÃO", aprovado: "APROVADO", rejeitado: "REJEITADO",
};
const STATUS_SLUGS: Record<string, string> = {
  rascunho: "rascunho", em_revisao: "em-revisao", aprovado: "aprovado", rejeitado: "rejeitado",
};

/** Bridge Edital → Modelos Institucionais: ports de composição quando integrados (senão, feature OFF) e relógio do servidor. */
const bridgeDeps = (): BridgeDeps => ({ ports: templateCompositionPortsConfigured() ? getTemplateCompositionPorts() : null, now: () => new Date().toISOString() });
/** Atualidade da minuta exportada (só a jornada da Licitação); tipo sem comparação ⇒ `null`, e o arquivo sai como antes. */
async function currencyForExport(subjectKind: string | undefined, organizationId: number, processId: string, kind: string, correlationId: string) {
  const document = PROCESS_DOCUMENTS.find((k) => k === kind);
  return !document || subjectKind === "direta" ? null : getDocumentCurrency(bridgeDeps().ports ?? null, { organizationId, processId, kind: document, correlationId });
}

/** Pessoa autenticada como ela é no órgão; o acesso técnico da plataforma nunca aparece como função do órgão. */
const pieceActor = (ctx: { user: { id: number; name?: string | null; email?: string | null }; orgMembership?: { role: string } | null; platformAdminAccess?: boolean }) => ({
  userId: ctx.user.id, userName: ctx.user.name, userEmail: ctx.user.email, orgRole: ctx.platformAdminAccess ? null : ctx.orgMembership?.role ?? null, platformTechnicalAccess: ctx.platformAdminAccess === true,
});

const EDITAL_DEFINITION_KIND = z.enum(["TR", "PROJETO_BASICO"]).default("TR");

/**
 * A4/P2 — contexto do Perfil para UM processo, da MESMA fonte do preflight: políticas que o processo exige (perfil incompleto + pendências
 * informativas do órgão). "Confirmada" só com o TR oficial EXATO validado; sem pin, com pin inválido ou sem leitura ⇒ "não verificável".
 */
export function profileContextFrom(prep: Awaited<ReturnType<typeof getEditalPreparationState>> | null): LicitacoesProfileContext {
  if (!prep) return { requiredNow: new Set(), status: "UNVERIFIED", reason: "leitura contextual indisponível no momento" };
  if (prep.status !== "READY_FOR_PREPARATION") return { requiredNow: new Set(), status: "UNVERIFIED", reason: `preparação do Edital indisponível: ${prep.reason}` };
  const requiredNow = new Set([
    ...prep.upstream.profilePending.map((p) => p.name),
    ...(prep.upstream.contentPending ?? []).filter((c) => c.fix === "ORG_PROFILE").map((c) => c.name),
  ]);
  // PROMPT 14.3: a minuta EXATA do TR (validada como o TR oficial: órgão + processo + versão + hash) também determina as políticas exigidas.
  if (prep.trPin.state === "VALID" || prep.trPin.state === "PRELIMINARY") return { requiredNow, status: "CONFIRMED" };
  return {
    requiredNow, status: "UNVERIFIED",
    reason: ((doc) => (prep.trPin.state === "INVALID" ? `${doc} oficial selecionado inválido ou desatualizado (${prep.trPin.code})` : `${doc} oficial exato não informado`))(prep.definitionDocument?.kind === "PROJETO_BASICO" ? "Projeto Básico" : "TR"),
  };
}

/** A4 — preflight: QUAIS campos do Perfil este processo exige (até 5, depois "e mais N") e onde informá-los. Mesmo código/bloqueio de antes.
 *  F1 (H5): o destino é o item "Perfil de Licitações" do menu (rota `/perfil-licitacoes`, manager+), não Configurações (admin+). */
export function profileIncompleteMessage(pending: ReadonlyArray<{ name: string; description: string }>): string {
  const labels = pending.map((p) => p.description || p.name);
  const shown = labels.slice(0, 5).join("; ") + (labels.length > 5 ? `; e mais ${labels.length - 5}` : "");
  return `Perfil institucional de Licitações incompleto para este processo (${labels.length} campo(s): ${shown}): informe uma única vez no Perfil de Licitações (menu lateral)`;
}

/**
 * HOM20-PERSIST-01 — conflito de NEGÓCIO da persistência da composição (rascunho existente com outro conteúdo, origem incompatível) chega à tela
 * como CONFLICT com a mensagem governada (e o correlation id da requisição), nunca como INTERNAL_SERVER_ERROR genérico. Demais erros intactos.
 */
function templateConflictToTrpc(err: unknown): never {
  if (isTemplatePersistenceError(err, "CONFLICT")) throw new TRPCError({ code: "CONFLICT", message: err.message, cause: err });
  // MINUTA ASSISTIDA — proposta vencida ou alheia: mesma resposta da rota comum de composição.
  if (err instanceof TemplateWorkflowError && err.code === "STALE_STATE") throw new TRPCError({ code: "CONFLICT", message: err.message, cause: err });
  if (err instanceof TemplateWorkflowError && err.code === "VALIDATION_FAILED") throw new TRPCError({ code: "BAD_REQUEST", message: err.message, cause: err });
  throw err;
}

export const procurementProcessRouter = router({
  createProcess: orgRoleProcedure("operator").use(requireModuleLicense("processo_licitatorio"))
    .input(z.object({
      processNumber: z.string().min(1),
      object: z.string().min(1),
      startOption: z.enum(START_OPTIONS),
      modality: z.string().optional(),
      /** Contexto Canônico — setor/unidade demandante informado UMA vez, na criação (opcional). */
      requestingUnit: z.string().trim().max(200).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const startedAt = Date.now();
      const orgId = ctx.organizationId!;
      const requestingUnit = input.requestingUnit?.trim() || null;
      const process = createProcurementWorkspace({
        organizationId: orgId, processNumber: input.processNumber, object: input.object,
        modality: input.modality, startOption: input.startOption as StartOption,
        responsibleUser: ctx.user!.id, correlationId: ctx.correlationId,
      });
      try {
        // R3 / PR-05 (SEM-002) — Create ≠ Reset: id determinístico (org + número) + INSERT PURO. Número já
        // existente no órgão ⇒ ProcessAlreadyExistsError, sem escrita (tratado abaixo: converge ou CONFLICT).
        // DATA-039: processo + evento inicial (+ fato informado) persistem ATOMICAMENTE (tudo-ou-nada).
        await createProcessWithInitialEvent(process, {
          eventType: "workspace_created",
          actor: String(ctx.user!.id), summary: `Processo ${process.processNumber} criado (início: ${input.startOption}).`,
          refId: process.id, correlationId: ctx.correlationId,
        }, requestingUnit ? async (tx) => {
          // Fato informado na criação (fonte = Processo, confirmado pelo servidor) — MESMA transação.
          await recordContextAssertions({
            organizationId: orgId, processId: process.id, correlationId: ctx.correlationId, executor: tx,
            facts: [{
              path: "demand.requestingUnit", value: requestingUnit, sourceType: "process", sourceId: process.id,
              sourceVersion: "create", status: "confirmed", actorUserId: ctx.user!.id, basisValueHash: null,
            }],
          });
        } : undefined);
        log.info("canonical_context_initialized", {
          organizationId: orgId, processId: process.id, correlationId: ctx.correlationId,
          actorUserId: ctx.user!.id, informedFields: requestingUnit ? 1 : 0,
        });
        log.info("create_process_created", {
          organizationId: orgId, processId: process.id, actorUserId: ctx.user!.id, correlationId: ctx.correlationId,
          outcome: "CREATED", durationMs: Date.now() - startedAt,
        });
      } catch (err) {
        if (err instanceof ProcessAlreadyExistsError) {
          return resolveExistingProcurementCreate({
            organizationId: orgId, processId: err.processId, actorUserId: ctx.user!.id, correlationId: ctx.correlationId, startedAt,
            request: { object: input.object, startOption: input.startOption, modality: input.modality, requestingUnit },
          });
        }
        // PROMPT 15 — o id já pertence a outro domínio de contratação: nada foi escrito (rollback); nunca reaproveita o id.
        if (err instanceof ContractingSubjectConflictError) {
          throw new TRPCError({ code: "CONFLICT", message: "Não foi possível criar o processo com este número. Use outro número ou contate o suporte." });
        }
        // Não mascarar: persistir o erro técnico com correlationId para diagnóstico;
        // ao usuário, mensagem amigável e estável em pt-BR.
        log.error("create_process_failed", {
          organizationId: orgId, userId: ctx.user!.id, processNumber: input.processNumber,
          startOption: input.startOption, correlationId: ctx.correlationId,
          error: err instanceof Error ? err.message : String(err),
        });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Não foi possível criar o processo. Tente novamente; se persistir, contate o suporte.",
        });
      }
      return { process, created: true };
    }),

  loadProcess: tenantProcedure
    .input(z.object({ processId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const process = await getProcess(input.processId, orgId);
      if (!process) return { process: null, items: [], timeline: [], documents: [], officialVersions: {} };
      const [items, events, documents, official, suggestions] = await Promise.all([
        listIntelligentItems(input.processId, orgId),
        listProcessTimeline(input.processId, orgId),
        listGeneratedDocuments(input.processId, orgId),
        listLatestOfficialEmissions(orgId, [input.processId]),
        listSuggestionTrail(orgId, input.processId),
      ]);
      const timeline = withSuggestionTrail(events, suggestions);
      // Autoria registrada nos eventos é o id do usuário (texto): resolve o nome só entre membros DESTA organização.
      // Formatos registrados: "5" e "user:5" (serviços diferentes); "sistema"/outros ficam sem nome.
      const actorId = (a: string): number | null => { const m = /^(?:user:)?(\d+)$/.exec(a); return m ? Number(m[1]) : null; };
      const names = await getOrganizationMemberNames(orgId, timeline.map((e) => actorId(e.actor)).filter((n): n is number => n !== null));
      const timelineNamed = timeline.map((e) => { const id = actorId(e.actor); return { ...e, actorName: id !== null ? names.get(id) ?? null : null }; });
      // Rascunho ≠ versão oficial: a última versão EMITIDA por tipo vem do ledger de promoções (leitura pura).
      // `officialEmissions` (M8 P3.3): ordinal da emissão vigente ("1ª emissão"), sem renumerar a revisão técnica.
      return {
        process, items, timeline: timelineNamed, documents,
        officialVersions: officialVersionsOf(official.get(input.processId)), officialEmissions: officialEmissionsOf(official.get(input.processId)),
      };
    }),

  listProcesses: tenantProcedure
    .input(z.object({ limit: z.number().min(1).max(100).optional() }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const rows = await listProcesses(orgId, input.limit ?? 50);
      const official = await listLatestOfficialEmissions(orgId, rows.map((p) => p.id));
      const processes = rows.map((p) => ({ ...p, officialVersions: officialVersionsOf(official.get(p.id)), officialEmissions: officialEmissionsOf(official.get(p.id)) }));
      return { processes, total: processes.length };
    }),

  /** Listagem com busca (número, objeto, unidade requisitante), filtros, ordenação e paginação no servidor. Somente leitura, do órgão. */
  searchProcesses: tenantProcedure
    .input(z.object({
      search: z.string().max(120).optional(), year: z.string().regex(/^\d{4}$/).nullish(), modality: z.string().max(50).nullish(),
      stage: z.string().max(30).nullish(), status: z.string().max(30).nullish(), sort: z.enum(PROCESS_SORTS).optional(),
      direction: z.enum(["asc", "desc"]).optional(), page: z.number().int().min(1).max(100_000).optional(), pageSize: z.number().int().min(5).max(100).optional(),
    }).strict())
    .query(async ({ input, ctx }) => {
      const { rows, ...page } = await searchProcessList(ctx.organizationId!, input);
      return {
        ...page,
        processes: rows.map(({ official, ...p }) => ({ ...p, officialVersions: officialVersionsOf(official), officialEmissions: officialEmissionsOf(official) })),
      };
    }),

  updateStage: orgRoleProcedure("operator")
    .input(z.object({ processId: z.string().min(1), stage: z.enum(STAGES).optional() }))
    .mutation(async ({ ctx }) => {
      // R2 / LEG-010 (SEM-015) — desligamento governado: o salto genérico de etapa alcançava
      // ISSUED/"emitido" sem Edital oficial, contornando issueProcess. Recusa ANTES de qualquer efeito
      // (o RBAC do orgRoleProcedure continua aplicado antes do handler).
      throwLegacyEndpointDisabled("procurementProcess.updateStage", "LEG-010", ctx, "procurementProcess.issueProcess");
    }),

  importDFD: orgRoleProcedure("operator")
    .input(z.object({ processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT, source: z.enum(["pdf", "docx", "oficio", "memorando"]), fields: z.record(z.string(), z.string()).optional() }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const dfd = importDFDDomain(
        createDFDState({ processId: input.processId, organizationId: orgId, correlationId: ctx.correlationId }),
        input.source as DFDSource, input.fields ?? {},
      );
      await recordProcessEvent({
        organizationId: orgId, processId: input.processId, eventType: "change",
        actor: String(ctx.user!.id), summary: `DFD importado (${input.source}).`, refId: dfd.id,
        correlationId: ctx.correlationId,
      });
      return { dfd };
    }),

  /**
   * F2 — EDITAL COMPLETO (DOCX/PDF): a versão EMITIDA do Edital com o TR oficial integral no Anexo I — o TR exato fixado no M2 da
   * emissão (nunca o rascunho nem "o último TR"). Mesmo RBAC/pipeline da exportação oficial (tenantProcedure; ação de LEITURA: não
   * gera, não versiona, não altera documentos). Sem `documentId` ⇒ a versão emitida vigente (ledger de emissões); com ele ⇒ uma
   * versão HISTÓRICA, conferida no servidor como Edital emitido DESTE processo e órgão. Fonte não verificável ⇒ PRECONDITION_FAILED.
   */
  exportConsolidatedEdital: tenantProcedure
    .input(z.object({
      processId: z.string().min(1),
      documentId: z.string().min(1).max(40).optional(),
      format: z.enum(["docx", "pdf"]),
      disposition: z.enum(["attachment", "inline"]).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      let documentId = input.documentId ?? null;
      if (!documentId) {
        const emitted = await getLatestOfficialPromotion(orgId, input.processId, "edital");
        if (!emitted) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O Edital ainda não tem versão emitida — emita o Edital para exportá-lo completo." });
        documentId = emitted.officialDocumentId;
      }
      // Tenant-scoped (outro órgão ≡ inexistente) e amarrado a ESTE processo: id de outro processo nunca é aceito.
      const edital = await getOfficialDocument(documentId, orgId);
      if (!edital || edital.origin !== input.processId || edital.documentType !== "edital" || edital.businessDomain !== "processo_licitatorio") {
        throw new TRPCError({ code: "NOT_FOUND", message: "Versão do Edital não encontrada neste processo." });
      }
      const official = await exportOfficialDocument({
        organizationId: orgId, userId: ctx.user!.id, documentId: edital.id, format: input.format, disposition: input.disposition,
        correlationId: ctx.correlationId, platformTechnicalAccess: ctx.platformAdminAccess, consolidated: true,
      });
      await recordProcessEvent({
        organizationId: orgId, processId: input.processId, eventType: "change", actor: String(ctx.user!.id),
        summary: timelineSummaryForAccess(`Edital completo exportado (${input.format.toUpperCase()}) — versão emitida com o documento oficial do Anexo I vinculado.`, ctx.platformAdminAccess),
        refId: edital.id, correlationId: ctx.correlationId,
      });
      return { url: official.url, format: official.format, fileName: official.fileName, artifactHash: official.artifactHash };
    }),

  /**
   * ADAPTER de exportação do Processo Licitatório para o núcleo comum
   * (documentExportService). Mapeia (processId, kind) → conteúdo do documento
   * canônico e delega a renderização/armazenamento/URL ao pipeline transversal.
   * Reutilizável pela mesma via por Contratos/Aditivos/Contratação Direta/Parecer
   * (cada um com seu próprio adapter). Sem lógica de exportação aqui.
   */
  exportDocument: tenantProcedure
    .input(z.object({
      processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT,
      kind: z.enum(["dfd", "etp", "tr", "projeto_basico", "edital"]),
      format: z.enum(["docx", "pdf"]),
      // LICIGOV-FAST PR-1 — "inline" abre o PDF no navegador (Visualizar/Imprimir na etapa); default: baixar. Só o
      // Content-Disposition da URL assinada muda — conteúdo, marcação, RBAC e evento são os mesmos.
      disposition: z.enum(["attachment", "inline"]).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const process = await requireContractingSubject(input.processId, orgId, input.subjectKind);
      assertDocumentKindForSubject(input.subjectKind, input.kind);
      const document = await getGeneratedDocumentByKind(input.processId, orgId, input.kind);
      if (!document || !document.content.trim()) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Documento não encontrado ou vazio para exportar." });
      }
      // M8 P2.2 — o rascunho cujo conteúdo é EXATAMENTE a versão oficial emitida mais recente não sai como "RASCUNHO … não é versão
      // oficial": exporta-se a própria versão emitida (conteúdo congelado, status EMITIDO, sem afirmar aprovação/assinatura), pelo
      // adaptador oficial (mesmo RBAC: tenantProcedure). Rascunho alterado depois da emissão continua exportado como RASCUNHO.
      if (input.kind !== "dfd") {
        const emitted = await getLatestOfficialPromotion(orgId, input.processId, input.kind);
        if (emitted && emitted.contentHash === draftContentHash(document.content)) {
          const official = await exportOfficialDocument({
            organizationId: orgId, userId: ctx.user!.id, documentId: emitted.officialDocumentId, format: input.format, disposition: input.disposition, correlationId: ctx.correlationId,
            platformTechnicalAccess: ctx.platformAdminAccess,
          });
          await recordProcessEvent({
            organizationId: orgId, processId: input.processId, eventType: "change", actor: String(ctx.user!.id),
            summary: timelineSummaryForAccess(`Documento ${timelineDocumentName(input.kind)} exportado (${input.format.toUpperCase()}) — versão oficial emitida.`, ctx.platformAdminAccess),
            refId: emitted.officialDocumentId, correlationId: ctx.correlationId,
          });
          return { url: official.url, format: official.format, fileName: official.fileName };
        }
      }
      const org = await getOrganizationById(orgId);
      const statusLabel = STATUS_LABELS[document.status] ?? document.status.toUpperCase();
      const statusSlug = STATUS_SLUGS[document.status] ?? document.status;
      const version = 1; // compat do tipo `InstitutionalMeta.version`; o cabeçalho usa a identidade explícita abaixo.
      // OPERATIONAL-READINESS-02 (C1) — revisão do histórico verificável da minuta vigente + identificação do conteúdo (nunca "v1" fixo).
      const identity = draftExportIdentityLabels(await describeCurrentDraftIdentity(orgId, document.id, document.content));
      const procNumberFile = process.processNumber.replace(/\//g, "-");

      const exported = await exportDocumentCore({
        organizationId: orgId,
        // conteúdo persistido, renderizado FIELMENTE (sem correção); só o marcador INTERNO de campo de sistema (data de emissão,
        // atribuída no ato oficial) vira texto legível na minuta — o rascunho persistido e seu hash não mudam.
        content: displayLateBoundForDraft(document.content),
        baseName: `${input.kind.toUpperCase()}_${process.processNumber}`,
        // Nome de download determinístico e legível: DFD_100-2026_rascunho_r2 (sem número quando o histórico não é verificável)
        downloadBaseName: `${input.kind.toUpperCase()}_${procNumberFile}_${statusSlug}${identity.fileSuffix}`,
        format: input.format,
        disposition: input.disposition,
        scope: "processo",
        meta: {
          organizationName: org?.nome || undefined,
          documentTitle: DOC_TITLES[input.kind],
          processNumber: process.processNumber,
          object: process.object,
          statusLabel,
          // Decisão do Owner (PR #334): chegar aqui significa que o ledger NÃO tem esta versão como emitida (a emitida idêntica saiu
          // acima, pelo adaptador oficial). Logo, todo arquivo deste caminho é MINUTA não emitida — qualquer status interno, que segue
          // no cabeçalho. Só a apresentação muda: conteúdo, hash, lineage e regras de emissão intactos.
          isDraft: true,
          draftMarking: UNISSUED_DRAFT_MARKING,
          // Pós-M8 — o MESMO aviso da prévia (fonte única), no cabeçalho do arquivo exportado do rascunho.
          notices: [
            ...(input.kind === "dfd" ? [] : [demonstrativePriceNotice(await listIntelligentItems(input.processId, orgId))].filter((n): n is string => !!n)),
            ...currencyFileNotices(await currencyForExport(input.subjectKind, orgId, input.processId, input.kind, ctx.correlationId)),
          ],
          version,
          revisionLabel: identity.revisionLabel,
          contentIdLabel: identity.contentIdLabel,
          exportedAtLabel: formatBrazilianDateTime(new Date()),
        },
      });
      await recordProcessEvent({
        organizationId: orgId, processId: input.processId, eventType: "change",
        actor: String(ctx.user!.id),
        summary: timelineSummaryForAccess(`Documento ${timelineDocumentName(input.kind)} exportado (${input.format.toUpperCase()}).`, ctx.platformAdminAccess),
        refId: document.id, correlationId: ctx.correlationId,
      });
      return { url: exported.url, format: exported.format, fileName: exported.fileName };
    }),

  /**
   * DOC-EXCELLENCE-01 (DOC-EXPORT-01 · DOC-PACK-01 · DOC-TRACE-01) — exporta uma MINUTA EXATA (id + revisão do ledger + sha256), sem
   * recompor, sem IA, sem nova versão e sem alterar estado. Modos: INDIVIDUAL (a minuta, com as peças referenciadas identificadas),
   * CONSOLIDATED (peças referenciadas incorporadas — recusado se alguma estiver indisponível) e ZIP (artefatos separados, consolidado
   * quando completo, manifest.json e LEIA-ME). Mesmo RBAC da exportação existente (`tenantProcedure`, leitura): não amplia acesso.
   */
  /**
   * DOC-EXCELLENCE-01 (Frente A) — pins EXATOS das minutas do processo (documento, revisão, hash) para a tela de exportação.
   * Somente leitura; tenant-scoped; nunca "latest" implícito: a tela devolve um destes pins a `exportDraftSnapshot`.
   */
  draftExportTargets: tenantProcedure
    .input(z.object({ processId: z.string().min(1).max(20), subjectKind: SUBJECT_KIND_INPUT }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const kinds = SNAPSHOT_KINDS.filter((k) => { try { assertDocumentKindForSubject(input.subjectKind, k); return true; } catch { return false; } });
      return { targets: await describeDraftExportTargets(orgId, input.processId, kinds) };
    }),

  exportDraftSnapshot: tenantProcedure
    .input(z.object({
      processId: z.string().min(1).max(20), subjectKind: SUBJECT_KIND_INPUT,
      kind: z.enum(SNAPSHOT_KINDS as [SnapshotKind, ...SnapshotKind[]]),
      pin: z.object({ documentId: z.string().min(1).max(40), revision: z.number().int().min(1), contentHash: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
      mode: z.enum(["INDIVIDUAL", "CONSOLIDATED", "ZIP"]),
      formats: z.array(z.enum(["pdf", "docx"])).min(1).max(2),
      disposition: z.enum(["attachment", "inline"]).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const process = await requireContractingSubject(input.processId, orgId, input.subjectKind);
      assertDocumentKindForSubject(input.subjectKind, input.kind);
      const org = await getOrganizationById(orgId);
      const currency = await currencyForExport(input.subjectKind, orgId, input.processId, input.kind, ctx.correlationId);
      const currentRevision = currency?.revision ?? null;
      let result;
      try {
        result = await exportDraftSnapshot({
          organizationId: orgId, processId: input.processId, kind: input.kind, pin: input.pin, mode: input.mode, formats: input.formats,
          disposition: input.disposition,
          presentation: {
            organizationName: org?.nome || undefined, processNumber: process.processNumber, object: process.object,
            notices: [
              ...(input.kind === "dfd" ? [] : [demonstrativePriceNotice(await listIntelligentItems(input.processId, orgId))].filter((n): n is string => !!n)),
              ...currencyFileNotices(currency, currentRevision !== null ? { revision: input.pin.revision, currentRevision } : null),
            ],
          },
          exportedAtLabel: formatBrazilianDateTime(new Date()),
        });
      } catch (err) {
        if (err instanceof SnapshotExportError) throw new TRPCError({ code: err.code, message: `${err.reason}: ${err.message}` });
        throw err;
      }
      const m = result.manifest;
      await recordProcessEvent({
        organizationId: orgId, processId: input.processId, eventType: "change", actor: String(ctx.user!.id),
        summary: timelineSummaryForAccess(`Minuta ${timelineDocumentName(input.kind)} (revisão ${m.principal.revision}) exportada — ${input.mode === "ZIP" ? "pacote ZIP" : input.mode === "CONSOLIDATED" ? "consolidada" : "individual"}, ${m.completeness === "COMPLETE" ? "completa" : "com pendências"}.`, ctx.platformAdminAccess),
        refId: m.principal.draftId, correlationId: ctx.correlationId,
      });
      await logActivity({
        organizationId: orgId, userId: ctx.user!.id, action: "draft_snapshot_exported",
        entityType: "generated_document", correlationId: ctx.correlationId,
        details: {
          processId: input.processId, draftId: m.principal.draftId, mode: input.mode, format: result.format, revision: m.principal.revision, contentSha256: m.principal.contentSha256,
          artifactHash: result.artifactHash, packageContentId: m.packageContentId, completeness: m.completeness,
          generationManifestId: m.principal.composition?.generationManifestId ?? null,
          dependencies: m.dependencies.map((d) => ({ role: d.role, status: d.referenceStatus, documentId: d.documentId, revision: d.revision, contentHash: d.contentHash, availability: d.availability })),
        },
      });
      return {
        url: result.url, fileName: result.fileName, format: result.format, artifactHash: result.artifactHash,
        completeness: m.completeness, pendingDependencies: m.pendingDependencies, packageContentId: m.packageContentId,
        revision: m.principal.revision, currentRevision: m.principal.currentRevision,
      };
    }),

  /** Carrega o DFD (rascunho) do processo, se existir. */
  loadDFD: tenantProcedure
    .input(z.object({ processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const document = await getGeneratedDocumentByKind(input.processId, orgId, "dfd");
      // C.4B.3A — expõe o contentHash para a edição governada (expectedContentHash na gravação).
      // PROMPT 15.2 — origem importada durável (o marcador em `sources` some na 1ª edição): informa a tela de emissão.
      const importedOrigin = document
        ? (document.sources ?? []).includes("origem:import") || await draftDescendsFromImport(input.processId, orgId, "dfd")
        : false;
      return { document: document ? { ...document, contentHash: draftContentHash(document.content), importedOrigin } : null };
    }),

  /**
   * "Criar DFD do zero": estrutura um rascunho editável do DFD (Lei 14.133/2021, art. 12, VII, e art. 18) e
   * persiste como documento canônico (kind "dfd", rascunho). Idempotente.
   */
  generateDFD: orgRoleProcedure("operator")
    .input(z.object({ processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT, idempotencyKey: z.string().trim().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const process = await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const { document } = await generateDFDDraft({
        organizationId: orgId, processId: input.processId, object: process.object,
        correlationId: ctx.correlationId, idempotencyKey: input.idempotencyKey, actorUserId: ctx.user!.id,
      });
      return { document };
    }),

  /**
   * C.4B.3A — Salva a edição MANUAL do rascunho de DFD como WRITE GOVERNADO: papel mínimo `operator`,
   * ator humano e organização SEMPRE do ctx, concorrência otimista (expectedContentHash) e idempotência
   * obrigatórias. Preserva o originador, registra o último ator substantivo e faz append no ledger.
   */
  saveDFD: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT,
      content: z.string().min(1),
      expectedContentHash: z.string().trim().min(1),
      idempotencyKey: z.string().trim().min(1),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const process = await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const { document } = await saveDFDDraft({
        organizationId: orgId, processId: input.processId, object: process.object,
        content: input.content, actorUserId: ctx.user!.id, expectedContentHash: input.expectedContentHash,
        idempotencyKey: input.idempotencyKey, correlationId: ctx.correlationId,
      });
      return { document };
    }),

  /**
   * Contexto Canônico da Contratação (read-only, tenant-scoped): fatos resolvidos com proveniência, estado,
   * conflitos, versão e digest. Base reutilizável para DFD → ETP → TR → Edital.
   */
  canonicalContext: tenantProcedure
    .input(z.object({ processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const context = await resolveProcurementContext({ organizationId: orgId, processId: input.processId, correlationId: ctx.correlationId });
      return { context };
    }),

  /** Estado assistido do DFD por campo (origem, alterado por você, desatualizado, conflito…). Read-only. */
  dfdAssistState: tenantProcedure
    .input(z.object({ processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContractingSubject(input.processId, orgId, input.subjectKind);
      return getDFDAssistState({ organizationId: orgId, processId: input.processId, correlationId: ctx.correlationId });
    }),

  /** "Atualizar no rascunho" — ação EXPLÍCITA, campo a campo (write governado; nunca em DFD aprovado). */
  reconcileDFDField: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT,
      fieldKey: z.string().trim().min(1).max(80).regex(/^[a-z.]+$|^item(lot)?:[a-f0-9]{24}$/),
      expectedContentHash: z.string().trim().min(1),
      idempotencyKey: z.string().trim().min(1),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const process = await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const { document } = await reconcileDFDFieldDraft({
        organizationId: orgId, processId: input.processId, object: process.object, fieldKey: input.fieldKey,
        actorUserId: ctx.user!.id, expectedContentHash: input.expectedContentHash,
        idempotencyKey: input.idempotencyKey, correlationId: ctx.correlationId,
      });
      return { document };
    }),

  /**
   * SEM-058 — SUGESTÃO supervisionada de IA para a justificativa do DFD (AIExecutionEngine; contexto governado).
   * NÃO altera o DFD: devolve a sugestão com o texto atual e sua origem. Só `acceptDFDJustification` grava.
   */
  generateDFDJustification: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT,
      expectedContentHash: z.string().trim().min(1),
      idempotencyKey: z.string().trim().min(1),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const process = await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const { suggestion, explanation, current } = await generateDFDJustificationDraft({
        organizationId: orgId, processId: input.processId, object: process.object, subjectKind: process.kind,
        actorUserId: ctx.user!.id, expectedContentHash: input.expectedContentHash,
        idempotencyKey: input.idempotencyKey, correlationId: ctx.correlationId,
      });
      return { suggestion, explanation, current };
    }),

  /**
   * LICIGOV-FAST-DFD-AI-BRIDGE-01 — PROPOSTA assistida dos campos pendentes do DFD pelo modelo institucional, a partir do documento importado e
   * dos dados do processo (AIExecutionEngine). NÃO grava dado, não altera a minuta e não emite: cada proposta traz a evidência; só gestor
   * registra o que conferir, por `institutionalTemplates.governed.recordProcessFields`.
   */
  proposeDFDFields: orgRoleProcedure("operator")
    .input(z.object({ processId: z.string().min(1).max(20), subjectKind: SUBJECT_KIND_INPUT, idempotencyKey: z.string().trim().min(8).max(128) }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const process = await requireContractingSubject(input.processId, orgId, input.subjectKind);
      return proposeDfdFields({
        organizationId: orgId, processId: input.processId, object: process.object, subjectKind: process.kind,
        actorUserId: ctx.user!.id, idempotencyKey: input.idempotencyKey, correlationId: ctx.correlationId,
      });
    }),

  /** LICIGOV-FAST-PROCUREMENT-01 — a mesma proposta assistida, por documento (DFD, ETP ou TR). Não grava, não altera a minuta e não emite. */
  proposeDocumentFields: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1).max(20), documentKind: z.enum(DOCUMENT_PROPOSAL_KINDS), subjectKind: SUBJECT_KIND_INPUT, idempotencyKey: z.string().trim().min(8).max(128),
      /** Só Edital: as escolhas da pessoa que definem o modelo (as mesmas de `generateNotice`). */
      edital: z.object({
        modality: z.enum(MODALITIES).optional(), form: z.enum(FORMS).optional(), platform: z.enum(PLATFORMS).optional(),
        officialPins: EDITAL_OFFICIAL_PINS, preliminaryPins: PRELIMINARY_PINS,
      }).strict().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const process = await requireContractingSubject(input.processId, orgId, input.subjectKind);
      if (input.documentKind === "edital" && process.kind !== "licitacao") throw new TRPCError({ code: "BAD_REQUEST", message: "O Edital não se aplica à Contratação Direta." });
      const { modality, form, platform, officialPins, preliminaryPins } = input.edital ?? {};
      return proposeDocumentFields({
        ...(input.documentKind === "edital" ? { edital: { params: await editalBoundaryParams(orgId, input.processId, { modality, form, platform }), officialPins, preliminaryPins } } : {}),
        documentKind: input.documentKind, organizationId: orgId, processId: input.processId, object: process.object, subjectKind: process.kind,
        actorUserId: ctx.user!.id, idempotencyKey: input.idempotencyKey, correlationId: ctx.correlationId,
      });
    }),

  /**
   * SEM-058 — ACEITE HUMANO da sugestão de IA (único caminho que grava o texto da IA na justificativa do DFD).
   * `confirmAccept` literal true; o texto pode ser editado antes do aceite; o texto anterior fica no histórico.
   */
  acceptDFDJustification: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT,
      expectedContentHash: z.string().trim().min(1),
      suggestionExecutionId: z.string().trim().min(1).max(80),
      text: z.string().max(20000),
      confirmAccept: z.literal(true),
      idempotencyKey: z.string().trim().min(1),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const process = await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const { document, edited, previousOrigin } = await acceptDFDJustificationSuggestion({
        organizationId: orgId, processId: input.processId, object: process.object, actorUserId: ctx.user!.id,
        expectedContentHash: input.expectedContentHash, text: input.text, suggestionExecutionId: input.suggestionExecutionId,
        idempotencyKey: input.idempotencyKey, correlationId: ctx.correlationId,
      });
      return { document, edited, previousOrigin };
    }),

  generateETP: orgRoleProcedure("operator")
    .input(z.object({ processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT, object: z.string().min(1), idempotencyKey: z.string().trim().min(1), ...REGENERATION_GUARD_FIELDS }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const subject = await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const { document } = await generateDocument({
        organizationId: orgId, processId: input.processId, subjectKind: subject.kind, kind: "etp", object: input.object,
        correlationId: ctx.correlationId, idempotencyKey: input.idempotencyKey, actorUserId: ctx.user!.id,
        confirmReplace: input.confirmReplace, expectedContentHash: input.expectedContentHash,
      });
      return { document };
    }),

  // M8-PRICE-IMPORT-001: PRÉVIA sem gravação — o servidor confere itens, cotações, linhas ignoradas e
  // ambiguidades antes de importar (mesmo leitor da importação; nada é persistido aqui).
  previewPriceResearch: orgRoleProcedure("operator")
    .input(z.object({ processId: z.string().min(1), text: z.string().min(1).max(200_000) }))
    .mutation(async ({ input, ctx }) => {
      await requireProcess(input.processId, ctx.organizationId!);
      return previewOfParse(parsePriceResearchText(input.text));
    }),

  importPriceResearch: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1),
      source: z.enum(["pdf", "docx", "xlsx", "csv", "colar", "manual"]),
      text: z.string().min(1),
      /** PR-04 (SEM-005): confirma a substituição de cotações já registradas (correção por reimportação). */
      confirmReplace: z.boolean().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      // PR-04 (SEM-005, CUTOVER): com a ingestão canônica ligada para o órgão, a pesquisa entra SÓ pela ingestão
      // supervisionada (uma pesquisa por sessão — importações se somam). A gravação direta legada é recusada no
      // servidor, antes de qualquer escrita, inclusive para chamadas diretas à API.
      if (await isFeatureEnabled(CANONICAL_INGESTION_FLAG, orgId)) {
        log.warn("legacy_price_import_refused_canonical_enabled", {
          organizationId: orgId, userId: ctx.user!.id, processId: input.processId, correlationId: ctx.correlationId,
        });
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "LEGACY_PRICE_IMPORT_DISABLED: nesta organização a pesquisa de preços é importada pela ingestão supervisionada " +
            "(Enviar arquivo ou Colar texto, com revisão antes da promoção). Nenhuma cotação foi gravada.",
        });
      }
      // DATA-039 + hardening P0: pesquisa + cotações + BASE dos Itens Inteligentes numa ÚNICA transação
      // (nunca Pesquisa=200 com Item=100) — ver itemMaterializationService.importManualPriceResearch.
      let imported;
      try {
        imported = await importManualPriceResearch({
          organizationId: orgId, processId: input.processId, source: input.source, text: input.text,
          actorUserId: ctx.user!.id, correlationId: ctx.correlationId, confirmReplace: input.confirmReplace === true,
        });
      } catch (err) {
        if (err instanceof PriceQuoteReplacementRequiresConfirmationError) {
          // Substituiria cotações já registradas ⇒ nada gravado; o cliente pede a confirmação explícita.
          throw new TRPCError({ code: "CONFLICT", message: err.message, cause: err });
        }
        if (err instanceof PriceResearchAmbiguousError) {
          // Ambígua ⇒ nada gravado; o cliente mostra a prévia com as pendências.
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: err.message, cause: err });
        }
        log.error("import_price_research_persist_failed", {
          organizationId: orgId, userId: ctx.user!.id, processId: input.processId,
          source: input.source, correlationId: ctx.correlationId,
          error: err instanceof Error ? err.message : String(err),
        });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Não foi possível importar a pesquisa de preços. Tente novamente; se persistir, contate o suporte.",
        });
      }
      const materialized = imported.result;
      const itemRows = await listIntelligentItems(input.processId, orgId);
      const byId = new Map(itemRows.map((r) => [r.id, r]));
      const enriched = materialized.items.map((m) => ({
        id: m.id, description: byId.get(m.id)?.description ?? "", suggestedCATMAT: byId.get(m.id)?.suggestedCATMAT ?? null,
      }));
      return {
        research: imported.research, intelligentItems: enriched, synthetic: imported.synthetic,
        materialization: {
          created: materialized.created.length, updated: materialized.updated.length,
          unchanged: materialized.unchanged.length, preserved: materialized.preserved.length,
          sourceChanged: materialized.sourceChanged.length, reconciled: materialized.reconciled.length,
          reviewRequired: materialized.reviewRequired.length,
        },
      };
    }),

  listItems: tenantProcedure
    .input(z.object({ processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      // PROMPT 15 — antes sem guard: qualquer id (inclusive de outro domínio) era lido. Agora o sujeito tipado é validado.
      await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const [rawItems, sync, canonical] = await Promise.all([
        listIntelligentItems(input.processId, orgId),
        // PROMPT 11 / INT-001 — vínculo com os Itens da contratação (ordem oficial; pendentes de preparação). Falha de
        // leitura não esconde os itens: só perde a ordenação/orientação (degradável, registrado).
        readContractItemsSyncState(orgId, input.processId).catch((err: unknown) => {
          log.warn("contract_items_sync_state_unavailable", { correlationId: ctx.correlationId, organizationId: orgId, error: err instanceof Error ? err.message : String(err) });
          return null;
        }),
        // PROMPT 14 / INT-019 — fonte AUTORITATIVA da quantidade PREVISTA: o ledger do Contexto Canônico
        // (`items.<id>.plannedQuantity`), o mesmo que alimenta Itens da contratação e documentos. Degradável.
        resolveProcurementContext({ organizationId: orgId, processId: input.processId, correlationId: ctx.correlationId }).catch((err: unknown) => {
          log.warn("planned_quantity_context_unavailable", { correlationId: ctx.correlationId, organizationId: orgId, error: err instanceof Error ? err.message : String(err) });
          return null;
        }),
      ]);
      const plannedOf = (procurementItemId: string | null): { plannedQuantity: number | null; plannedQuantityStatus: string | null } => {
        if (!procurementItemId || !canonical) return { plannedQuantity: null, plannedQuantityStatus: null };
        const f = canonical.items.find((i) => i.key === procurementItemId)?.plannedQuantity ?? null;
        // Conflito não escolhe valor (nenhuma afirmação vence em silêncio); só número confirmado é exibido.
        const v = f && f.status !== "conflict" && typeof f.value === "number" ? f.value : null;
        return { plannedQuantity: v, plannedQuantityStatus: f?.status ?? null };
      };
      // Derivado de Item da contratação RETIRADO sai da análise (a decisão/linhagem permanece no banco).
      const items = rawItems
        // Derivado de item retirado, ou substituído pela evidência da Pesquisa (sem decisão própria), sai da análise.
        .filter((it) => !sync?.withdrawnDerived.has(it.id)
          && !(sync?.supersededDerived.has(it.id) && it.quoteCount === 0 && (it.status === "pendente" || it.status === "em_analise") && !it.suggestedCATMAT))
        .map((it) => {
          const l = sync?.links.get(it.id) ?? null;
          return { it, link: l && l.status === "active" ? l : null };
        })
        // Ordem oficial dos Itens da contratação (ordinal); itens só da Pesquisa ao final, por descrição (estável).
        .sort((a, b) => (a.link ? a.link.ordinal : Number.MAX_SAFE_INTEGER) - (b.link ? b.link.ordinal : Number.MAX_SAFE_INTEGER)
          || (a.it.description ?? "").localeCompare(b.it.description ?? "", "pt-BR") || (a.it.id < b.it.id ? -1 : 1));
      // R9 / SEM-054 — cotações fora da curva (mesma regra de detectPriceOutlier), em CENTAVOS: os
      // fornecedores persistidos guardam o valor em REAIS e são convertidos explicitamente aqui.
      return {
        pendingContractItems: sync?.pendingContractItems ?? 0,
        items: items.map(({ it, link }) => ({
          ...it,
          procurementItemId: link?.procurementItemId ?? null,
          contractOrdinal: link?.ordinal ?? null,
          // INT-019 — quantidade PREVISTA (Itens da contratação). `quantity` (cotada/da Pesquisa) NÃO a substitui.
          ...plannedOf(link?.procurementItemId ?? null),
          // PROMPT 15 — análise DESATUALIZADA: o Item da contratação mudou depois da preparação/decisão. A UI evidencia a diferença
          // e não apresenta a decisão anterior como avaliação da especificação vigente (nova aprovação é recusada no servidor).
          specificationDivergence: (() => {
            const spec = sync?.derivedSpecification.get(it.id);
            return spec && specificationDiverges(it, spec) ? { currentDescription: spec.description, currentUnit: spec.unit, digest: specificationDigest(spec) } : null;
          })(),
          priceOutliers: findPriceOutliers(it.suppliers.map((s) => ({ name: s.name, valueCents: reaisToCents(s.value) }))),
          // M8-PRICE-IMPORT-001: item que não parece bem/serviço (metadado, aviso, rótulo, sem cotação com preço) — típico do leitor
          // antigo ("uma linha = um item"). Só SINALIZA: a limpeza é decisão humana explícita (rejeitar), nunca exclusão automática.
          // Sem cotação ainda (item preparado a partir dos Itens da contratação) NÃO é fragmento: é item sem preço.
          suspectedFragment: link === null && !isCatalogItemCandidate({ description: it.description ?? "", pricedQuotes: it.suppliers.filter((s) => s.value > 0).length }),
          specification: analyzeItemSpecification({ description: it.description ?? "", unit: it.unit }),
        })),
        total: items.length,
      };
    }),

  /**
   * Hardening P0 — aplica as cotações ATUALIZADAS a um item cuja fonte mudou após a decisão. Item aprovado/
   * rejeitado volta a `em_analise` (decisão anterior invalidada de forma EXPLÍCITA, com timeline).
   */
  /**
   * R9 / SEM-052 — PRÉVIA obrigatória antes de aplicar: comparativo atual × proposto por item (nº de cotações,
   * média em centavos), decisão que será revogada e o `expectedStateToken` que a confirmação devolve.
   */
  previewItemSourceUpdate: orgRoleProcedure("operator")
    .input(z.object({ itemId: z.string().min(1).max(20) }))
    .query(async ({ input, ctx }) => previewItemSourceUpdate({ organizationId: ctx.organizationId!, itemId: input.itemId })),

  applyItemSourceUpdate: orgRoleProcedure("operator")
    // R9 / SEM-052 — só aplica com o token da prévia confirmada; estado diferente ⇒ CONFLICT (nada aplicado).
    .input(z.object({ itemId: z.string().min(1).max(20), expectedStateToken: z.string().min(1).max(100) }))
    .mutation(async ({ input, ctx }) => applyItemSourceUpdate({
      organizationId: ctx.organizationId!, itemId: input.itemId, expectedStateToken: input.expectedStateToken,
      actorUserId: ctx.user!.id, correlationId: ctx.correlationId,
    })),

  /**
   * Hardening P0 — resolução HUMANA de identidade ambígua (legado × nova pesquisa): vincula a chave lógica a
   * um item existente do processo (`targetItemId`) ou declara item NOVO (`null`). Nada é fundido sem isso.
   */
  resolveItemIdentity: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1).max(20), subjectKind: SUBJECT_KIND_INPUT,
      logicalKeyHash: z.string().regex(/^[a-f0-9]{64}$/),
      targetItemId: z.string().min(1).max(20).nullable(),
      reason: z.string().min(5).max(255),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const r = await resolveItemIdentity({
        organizationId: orgId, processId: input.processId, logicalKeyHash: input.logicalKeyHash,
        targetItemId: input.targetItemId, actorUserId: ctx.user!.id, reason: input.reason, correlationId: ctx.correlationId,
      });
      return { created: r.created.length, updated: r.updated.length, sourceChanged: r.sourceChanged.length, reviewRequired: r.reviewRequired.length };
    }),

  /**
   * PROMPT 11 / INT-001 — prepara para análise técnica os Itens da contratação ainda sem Item Inteligente (sem exigir
   * Pesquisa de Preços). Idempotente (ids determinísticos); papel mínimo operator; tenant do contexto.
   */
  prepareItemsForAnalysis: orgRoleProcedure("operator")
    .input(z.object({ processId: z.string().min(1).max(20), subjectKind: SUBJECT_KIND_INPUT }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContractingSubject(input.processId, orgId, input.subjectKind);
      const r = await syncContractItemsToIntelligence({ organizationId: orgId, processId: input.processId, actorUserId: ctx.user!.id, correlationId: ctx.correlationId });
      return { created: r.created.length, refreshed: r.refreshed.length, linkedToExisting: r.linkedToExisting, activeContractItems: r.activeContractItems };
    }),

  /**
   * PROMPT 11 / INT-001 — proposta de descrição aprimorada (IA supervisionada). Nada é gravado: a aplicação é a edição
   * governada do Item da contratação (`procurementItems.updateItem`, CAS por revisão) após comparação humana.
   */
  proposeItemDescription: orgRoleProcedure("operator")
    .input(z.object({ itemId: z.string().min(1).max(20) }))
    .mutation(async ({ input, ctx }) => proposeItemDescriptionImprovement({
      organizationId: ctx.organizationId!, itemId: input.itemId, actorUserId: ctx.user!.id, correlationId: ctx.correlationId,
    })),

  /** Análise técnica determinística da especificação (leitura; funciona sem preço). */
  getItemSpecificationAnalysis: tenantProcedure
    .input(z.object({ itemId: z.string().min(1).max(20) }))
    .query(async ({ input, ctx }) => {
      const item = await getIntelligentItem(input.itemId, ctx.organizationId!);
      if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "Item não encontrado." });
      return analyzeItemSpecification({ description: item.description, unit: item.unit });
    }),

  approveItem: orgRoleProcedure("operator")
    .input(z.object({ itemId: z.string().min(1), acknowledgedSpecificationDigest: z.string().regex(/^[0-9a-f]{24}$/).optional() }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      // Transição atômica (compare-and-set) — segura sob concorrência: exatamente uma
      // requisição aplica a transição e registra um evento; duplo clique converge sem novo efeito.
      return applyGovernedItemTransition({
        itemId: input.itemId, orgId, target: "aprovado", approvedBy: ctx.user!.id, acknowledgedSpecificationDigest: input.acknowledgedSpecificationDigest ?? null,
        actorUserId: ctx.user!.id, correlationId: ctx.correlationId, eventType: "approval",
        summary: (d) => `Item aprovado: ${d}.`,
      });
    }),

  rejectItem: orgRoleProcedure("operator")
    .input(z.object({ itemId: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      // Transição atômica (compare-and-set) — segura sob concorrência.
      return applyGovernedItemTransition({
        itemId: input.itemId, orgId, target: "rejeitado", approvedBy: null,
        actorUserId: ctx.user!.id, correlationId: ctx.correlationId, eventType: "decision",
        summary: (d) => `Item rejeitado: ${d}.`,
      });
    }),

  generateTR: orgRoleProcedure("operator")
    .input(z.object({ processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT, object: z.string().min(1), idempotencyKey: z.string().trim().min(1), ...REGENERATION_GUARD_FIELDS }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const subject = await requireContractingSubject(input.processId, orgId, input.subjectKind);
      // CONTEXT_REUSE 2.0: o TEXTO do TR consome os MESMOS parâmetros estruturados que o Edital (bloco do sistema; sem IA).
      // Falha ao montar o bloco não impede a geração (TR sem parâmetros, como antes), mas não fica silenciosa.
      const structured = await renderTrStructuredBlock(bridgeDeps(), orgId, input.processId, await editalBoundaryParams(orgId, input.processId, {}))
        .catch((err: unknown) => {
          log.warn("tr_structured_block_unavailable", { correlationId: ctx.correlationId, organizationId: orgId, error: err instanceof Error ? err.message : String(err) });
          return null;
        });
      // LICIGOV-FAST PR-2: dotação/fonte declaradas uma vez no processo (as MESMAS do Edital). Ausentes ⇒ pendência informativa no bloco,
      // nunca bloqueio. Falha de leitura não impede a geração (TR sem o bloco, como antes), mas não fica silenciosa.
      const budget = await renderBudgetAllocationForTr(bridgeDeps(), orgId, input.processId, await editalBoundaryParams(orgId, input.processId, {}))
        .catch((err: unknown) => {
          log.warn("tr_budget_allocation_unavailable", { correlationId: ctx.correlationId, organizationId: orgId, error: err instanceof Error ? err.message : String(err) });
          return null;
        });
      // COGNITIVE-DOCUMENT-FIDELITY-01 (HF-R04-02): critério de julgamento e forma de adjudicação REGISTRADOS (confirmado × pendente)
      // governam a autoria do TR. Falha de leitura ⇒ fallback do serviço (parâmetros do Edital ou PENDENTE), nunca valor presumido.
      const selection = await resolveTrSelectionDecisions(bridgeDeps(), orgId, input.processId, await editalBoundaryParams(orgId, input.processId, {}))
        .catch((err: unknown) => {
          log.warn("tr_selection_decisions_unavailable", { correlationId: ctx.correlationId, organizationId: orgId, error: err instanceof Error ? err.message : String(err) });
          return null;
        });
      const { document } = await generateDocument({
        organizationId: orgId, processId: input.processId, subjectKind: subject.kind, kind: "tr", object: input.object, correlationId: ctx.correlationId,
        idempotencyKey: input.idempotencyKey, actorUserId: ctx.user!.id,
        confirmReplace: input.confirmReplace, expectedContentHash: input.expectedContentHash,
        structuredParams: structured, budgetAllocation: budget, selectionDecisions: selection,
      });
      return { document };
    }),

  /**
   * PR-09 (SEM-009) — modalidade/forma/plataforma passam a ser PROPOSTA opcional: o servidor usa os parâmetros
   * PERSISTIDOS do Edital; proposta divergente só com `confirmParameterChange`; sem parâmetros definidos ⇒
   * PRECONDITION_FAILED EDITAL_PARAMETERS_REQUIRED (nenhum padrão silencioso).
   */
  generateNotice: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1), object: z.string().min(1),
      modality: z.enum(MODALITIES).optional(), form: z.enum(FORMS).optional(), platform: z.enum(PLATFORMS).optional(),
      judgmentCriterion: EDITAL_TEXT_PARAMETER, executionRegime: EDITAL_TEXT_PARAMETER,
      confirmParameterChange: z.boolean().optional(),
      /** Pin EXATO do TR oficial emitido (usado SÓ quando o servidor resolve um modelo institucional; nunca "o último"). */
      officialPins: EDITAL_OFFICIAL_PINS,
      /** PROMPT 14.3 — minuta EXATA do TR (preliminar) para compor a MINUTA do Edital antes da emissão do TR; nunca emissível. */
      preliminaryPins: PRELIMINARY_PINS,
      /** MINUTA ASSISTIDA — execução da proposta assistida deste Edital (só com modelo institucional; conferida no servidor). */
      aiExecutionIds: z.array(z.string().min(1).max(20)).max(1).optional(),
      idempotencyKey: z.string().trim().min(1),
      ...REGENERATION_GUARD_FIELDS,
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      // O SERVIDOR decide o motor: LEGADO (feature OFF / NOT_BOUND) ou MODELO INSTITUCIONAL (binding exato). Institucional
      // com falha NUNCA cai para o legado; CONFLICT/INVALID não executam gerador algum.
      const routed = await generateEditalRouted(bridgeDeps(), {
        organizationId: orgId, processId: input.processId, object: input.object, actorUserId: ctx.user!.id, correlationId: ctx.correlationId,
        params: await editalBoundaryParams(orgId, input.processId, { modality: input.modality, form: input.form, platform: input.platform }),
        ...(input.officialPins ? { officialPins: input.officialPins } : {}),
        ...(input.preliminaryPins ? { preliminaryPins: input.preliminaryPins } : {}),
        institutional: (p) => loadAssistedNarratives(getTemplateCompositionPorts(), { organizationId: orgId, processId: input.processId, documentKind: "edital", executionIds: input.aiExecutionIds }).then((assisted) => generateTemplatedDocument(
          // RECOMPOSIÇÃO governada (nova versão do rascunho): só com o hash do rascunho que a pessoa viu (+ confirmação se houver edição humana).
          // HOM20-PERSIST-01 — o mesmo hash permite ADOTAR o modelo sobre a minuta legada (nova versão; a anterior fica no histórico).
          { ...p, ...assisted,
            ...(input.expectedContentHash ? { recompose: { expectedContentHash: input.expectedContentHash, ...(input.confirmReplace ? { confirmReplace: true } : {}) } } : {}) },
          getTemplateCompositionPorts(),
        )).catch(templateConflictToTrpc),
        legacy: async () => {
          if (input.aiExecutionIds?.length) throw new TRPCError({ code: "BAD_REQUEST", message: "A minuta assistida só se aplica ao Edital com modelo institucional vinculado." });
          return generateNotice({
          organizationId: orgId, processId: input.processId, object: input.object,
          modality: input.modality, form: input.form, platform: input.platform,
          judgmentCriterion: input.judgmentCriterion, executionRegime: input.executionRegime,
          confirmParameterChange: input.confirmParameterChange, correlationId: ctx.correlationId,
          idempotencyKey: input.idempotencyKey, actorUserId: ctx.user!.id,
          confirmReplace: input.confirmReplace, expectedContentHash: input.expectedContentHash,
          });
        },
      });
      if (routed.mode === "INSTITUTIONAL_TEMPLATE") {
        const document = await getGeneratedDocumentByKind(input.processId, orgId, "edital");
        return {
          document, generationMode: "INSTITUTIONAL_TEMPLATE" as const, replayed: routed.result.replayed,
          template: { bindingId: routed.template.bindingId, identityId: routed.template.identityId, revisionId: routed.template.revisionId, semanticHash: routed.template.semanticHash },
          generationManifestId: routed.result.generationManifest.id,
        };
      }
      const result = routed.legacy;
      if (!result.validation.valid) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `Edital inválido: ${result.validation.violations.join(" ")}` });
      }
      return { document: result.document, generationMode: "LEGACY" as const };
    }),

  /**
   * Resolução AUTORITATIVA (somente leitura) do modelo institucional aplicável ao Edital: FEATURE_OFF | NOT_BOUND | BOUND |
   * CONFLICT | INVALID. Não devolve AST. Parâmetros = proposta da UI sobre os persistidos (normalização no adapter de fronteira).
   */
  editalTemplateResolution: tenantProcedure
    .input(z.object({ processId: z.string().min(1), modality: z.enum(MODALITIES).optional(), form: z.enum(FORMS).optional(), platform: z.enum(PLATFORMS).optional() }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      const deps = bridgeDeps();
      const resolution = await resolveEditalTemplate(deps, orgId, await editalBoundaryParams(orgId, input.processId, input));
      // PORT-04 — qual documento define o objeto (Anexo I) neste processo: a tela pede só esse, uma vez.
      return resolution.status === "BOUND" && deps.ports
        ? { ...resolution, definitionDocument: await editalDefinitionDocument(deps.ports, orgId, input.processId, resolution.template.identityId, resolution.template.revisionId) }
        : resolution;
    }),

  /**
   * Preparação do Edital institucional (somente leitura): campos GOVERNADOS que o modelo EXATO vinculado exige, valores correntes e
   * revisões (CAS) dos registros. Descritores vêm do catálogo da revisão no servidor; a escrita usa `institutionalTemplates.governed.*`.
   */
  editalTemplatePreparation: tenantProcedure
    .input(z.object({
      processId: z.string().min(1), modality: z.enum(MODALITIES).optional(), form: z.enum(FORMS).optional(), platform: z.enum(PLATFORMS).optional(),
      /** TR oficial EXATO escolhido: as projeções do TR só existem para um pin válido (nunca "o último"). */
      officialPins: EDITAL_OFFICIAL_PINS,
      preliminaryPins: PRELIMINARY_PINS,
    }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      return getEditalPreparationState(bridgeDeps(), orgId, input.processId, await editalBoundaryParams(orgId, input.processId, input), input.officialPins?.TR, input.preliminaryPins?.TR, projetoBasicoPins(input));
    }),

  /**
   * PARÂMETROS ESTRUTURADOS DO TR (somente leitura): campos tipados que o MESMO fluxo do TR confirma e que o Edital consome (sem
   * reentrada). Descritores vêm do catálogo do modelo do Edital (servidor); fatos no Contexto Canônico; padrões institucionais
   * aparecem só como PROPOSTA (nunca aplicados sem confirmação humana).
   */
  trStructuredParams: tenantProcedure
    .input(z.object({ processId: z.string().min(1), modality: z.enum(MODALITIES).optional(), form: z.enum(FORMS).optional(), platform: z.enum(PLATFORMS).optional() }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      return getTrStructuredState(bridgeDeps(), orgId, input.processId, await editalBoundaryParams(orgId, input.processId, input));
    }),

  /** Perfil institucional de Licitações (órgão): papéis, políticas e padrões. Somente leitura; a escrita usa `institutionalTemplates.governed.*`. */
  licitacoesProfile: tenantProcedure
    .input(z.object({
      processId: z.string().min(1).optional(), modality: z.enum(MODALITIES).optional(), form: z.enum(FORMS).optional(), platform: z.enum(PLATFORMS).optional(),
      /** A4 — `false` dispensa a leitura contextual (preparação do Edital) quando a tela só precisa dos padrões/revisão. Default: contextual. */
      contextual: z.boolean().optional(),
      /** P2 — pin EXATO do TR oficial (o MESMO que o preflight recebe): sem ele a prontidão do processo é "não verificada", nunca "confirmada". */
      officialPins: EDITAL_OFFICIAL_PINS,
    }).default({}))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const params = input.processId ? (await requireProcess(input.processId, orgId), await editalBoundaryParams(orgId, input.processId, input)) : { modality: input.modality ?? null, form: input.form ?? null, platform: input.platform ?? null };
      // A4 (pós-homologação H5) — com processo, a prontidão é CONTEXTUAL: as políticas condicionais que ESTE processo exige vêm da MESMA
      // fonte do preflight do Edital (`upstream.profilePending` da preparação). Somente leitura; sem processo ⇒ prontidão geral do órgão.
      let context: LicitacoesProfileContext | null = null;
      if (input.processId && input.contextual !== false) {
        // P2: o pin do TR (quando informado) é validado pela MESMA rotina da preparação/preflight (órgão + processo + versão + hash).
        const prep = await getEditalPreparationState(bridgeDeps(), orgId, input.processId, params, input.officialPins?.TR, undefined, projetoBasicoPins(input)).catch((err: unknown) => {
          // Falha da leitura contextual não derruba o Perfil, mas também não vira prontidão: fica "não verificável", sem ficar silenciosa.
          log.warn("licitacoes_profile_context_unavailable", { correlationId: ctx.correlationId, organizationId: orgId, error: err instanceof Error ? err.message : String(err) });
          return null;
        });
        context = profileContextFrom(prep);
      }
      return getLicitacoesProfileState(bridgeDeps(), orgId, params, context);
    }),

  /** CertameConfig (somente leitura): decisões tomadas UMA vez por processo, consumidas pelo Edital e reutilizáveis por outros documentos. Escrita: `institutionalTemplates.governed.recordCertameConfig`. */
  certameConfig: tenantProcedure
    .input(z.object({ processId: z.string().min(1), modality: z.enum(MODALITIES).optional(), form: z.enum(FORMS).optional(), platform: z.enum(PLATFORMS).optional() }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      return getCertameConfigState(bridgeDeps(), orgId, input.processId, await editalBoundaryParams(orgId, input.processId, input));
    }),

  /** Participação e estrutura dos Itens (origem do regime de participação e da forma de julgamento do Edital). Escrita: `institutionalTemplates.governed.recordItemsParticipation`. */
  itemsParticipation: tenantProcedure
    .input(z.object({ processId: z.string().min(1), modality: z.enum(MODALITIES).optional(), form: z.enum(FORMS).optional(), platform: z.enum(PLATFORMS).optional() }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      return getItemsParticipationState(bridgeDeps(), orgId, input.processId, await editalBoundaryParams(orgId, input.processId, input));
    }),

  /** Dados do orçamento para documentos: divulgação e DATA-BASE (ambas registradas UMA vez, na Pesquisa de Preços). Escrita: `institutionalTemplates.governed.recordBudgetDisclosure`. */
  budgetDisclosure: tenantProcedure
    .input(z.object({ processId: z.string().min(1), modality: z.enum(MODALITIES).optional(), form: z.enum(FORMS).optional(), platform: z.enum(PLATFORMS).optional() }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      return getBudgetDisclosureState(bridgeDeps(), orgId, input.processId, await editalBoundaryParams(orgId, input.processId, input));
    }),

  /**
   * MODEL-ENABLEMENT-FAST-01 (OWN-03) — forma de adjudicação do processo: decisão confirmada (ponto único reutilizado por ETP, TR e Edital) e
   * a SUGESTÃO factual pela estrutura dos Itens (nunca a decisão). Somente leitura, tenant-scoped.
   */
  adjudicationForm: tenantProcedure
    .input(z.object({ processId: z.string().min(1) }))
    .query(async ({ input, ctx }) => getAdjudicationFormState(ctx.organizationId!, input.processId)),

  /**
   * Confirma (pessoa) a forma de adjudicação do processo — uma vez, reutilizada pelos documentos. Não gera, não aprova nem emite nada;
   * documentos compostos com a decisão anterior ficam desatualizados (recomposição/revalidação). CAS por `expectedValueHash`; mesmo valor ⇒ idempotente.
   * Piso: o mesmo de confirmar os parâmetros do TR (onde esta decisão já era registrada nos catálogos que a têm).
   */
  recordAdjudicationForm: orgRoleProcedure("operator")
    .input(z.object({ processId: z.string().min(1), form: z.enum(ADJUDICATION_FORMS), expectedValueHash: z.string().length(16).nullable() }))
    .mutation(async ({ input, ctx }) => recordAdjudicationForm({
      organizationId: ctx.organizationId!, processId: input.processId, actorUserId: ctx.user!.id, correlationId: ctx.correlationId,
      form: input.form, expectedValueHash: input.expectedValueHash,
    })),

  /** MINUTA-REUSE-01 (A) — unidade requisitante registrada (um dado para DFD, ETP, Pesquisa de Preços, TR e Edital). Somente leitura. */
  requestingUnit: tenantProcedure
    .input(z.object({ processId: z.string().min(1) }))
    .query(async ({ input, ctx }) => getRequestingUnitState(ctx.organizationId!, input.processId)),

  /** Registra ou corrige a unidade requisitante depois da criação. Mesmo piso da criação do processo, onde ela já é informada. CAS por `expectedRevision`; mesmo valor ⇒ nada muda. */
  recordRequestingUnit: orgRoleProcedure("operator")
    .input(z.object({ processId: z.string().min(1).max(20), unit: z.string().trim().min(2).max(REQUESTING_UNIT_MAX), expectedRevision: z.number().int().min(0) }).strict())
    .mutation(async ({ input, ctx }) => recordRequestingUnit({ ...input, organizationId: ctx.organizationId!, actorUserId: ctx.user!.id, correlationId: ctx.correlationId })),

  /**
   * MINUTA-REUSE-01 (C) — registra propostas conferidas cujo destino é um fato do processo (unidade requisitante; forma, local e prazo de entrega).
   * Mesmo piso de `recordTrStructuredParams`. Só a chave da proposta e o texto conferido vêm do cliente.
   */
  recordContextProposals: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1).max(20), proposalKey: z.string().min(8).max(128), catalogVersion: z.string().min(3).max(120),
      values: z.record(z.string().min(1).max(120), z.string().max(4000)).refine((v) => Object.keys(v).length >= 1 && Object.keys(v).length <= 20, { message: "selecione de 1 a 20 propostas" }),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const ports = bridgeDeps().ports;
      if (!ports) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Modelos institucionais indisponíveis neste ambiente." });
      return recordContextProposals(ports.catalog, { ...input, organizationId: ctx.organizationId!, actorUserId: ctx.user!.id, correlationId: ctx.correlationId });
    }),

  /** MINUTA-REUSE-01 (C) — propostas já usadas na minuta, com o trecho de apoio, para conferir e registrar depois. Somente leitura, sem IA. */
  assistedProposals: orgRoleProcedure("operator")
    .input(z.object({ processId: z.string().min(1).max(20), executionId: z.string().min(1).max(20) }).strict())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      const ports = bridgeDeps().ports;
      return ports ? storedProposalSet({ ...input, organizationId: orgId, catalogs: ports.catalog }) : null;
    }),

  /** MINUTA-REUSE-01 (E) — revisão consolidada do processo: uma linha por informação. Somente leitura, sem IA. */
  processReview: tenantProcedure
    .input(z.object({ processId: z.string().min(1).max(20) }))
    .query(async ({ input, ctx }) => {
      const ports = bridgeDeps().ports;
      if (!ports) return null;
      return getProcessReview(ports, { organizationId: ctx.organizationId!, processId: input.processId, actorUserId: ctx.user!.id, correlationId: ctx.correlationId });
    }),

  /**
   * LICIGOV-FAST-DOC-JOURNEY-01 — atualidade das minutas da jornada (fontes mudaram depois da elaboração?), pela revalidação canônica já existente.
   * Somente leitura, sem IA; não recompõe nem altera nada.
   */
  documentCurrency: tenantProcedure
    .input(z.object({ processId: z.string().min(1).max(20) }))
    .query(async ({ input, ctx }) => getProcessCurrency(bridgeDeps().ports ?? null, { organizationId: ctx.organizationId!, processId: input.processId, correlationId: ctx.correlationId })),

  /**
   * PB-DOC-JOURNEY-01 — documento que define o objeto (TR ou Projeto Básico): decisão registrada, documentos existentes e a entrada governada para
   * registrá-la nesta etapa (`institutionalTemplates.governed.recordProcessFields`: gestor, revisão esperada, histórico). Somente leitura.
   */
  definitionDocument: tenantProcedure
    .input(z.object({ processId: z.string().min(1).max(20) }).strict())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      const [state, capture] = await Promise.all([
        getDefinitionDocumentState(orgId, input.processId), getDefinitionDocumentCapture(bridgeDeps().ports ?? null, orgId, input.processId),
      ]);
      return { ...state, journey: documentsInJourney(state), capture };
    }),

  /** PB-DOC-JOURNEY-01 — peças técnicas feitas fora do sistema, com versões e situação declarada. Somente leitura; a chave do arquivo nunca sai do servidor. */
  technicalPieces: tenantProcedure
    .input(z.object({ processId: z.string().min(1).max(20) }).strict())
    .query(async ({ input, ctx }) => {
      await requireProcess(input.processId, ctx.organizationId!);
      return { pieces: await listTechnicalPieces(ctx.organizationId!, input.processId) };
    }),

  /** Registra uma peça técnica ou uma nova versão dela. Operador registra preliminares; declarar oficial exige gestor com vínculo real (conferido no serviço). */
  registerTechnicalPiece: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1).max(20), pieceId: z.string().regex(TECHNICAL_PIECE_ID).optional(), expectedRevision: z.number().int().min(0).max(100_000),
      idempotencyKey: z.string().trim().min(8).max(128), declaration: technicalPieceDeclaration,
      file: z.object({
        fileName: z.string().min(1).max(255).regex(/^[^\\/]+$/, "Nome de arquivo inválido"), fileBase64: z.string().min(1).max(MAX_TASK_ATTACHMENT_BASE64_CHARS),
        mimeType: z.string().refine((m) => ALLOWED_TASK_ATTACHMENT_MIME_TYPES.includes(m), "Formato não aceito. Envie PDF, Word, Excel, imagem ou texto (desenhos em PDF)."),
      }).strict(),
    }).strict())
    .mutation(async ({ input, ctx }) => registerTechnicalPiece({
      organizationId: ctx.organizationId!, processId: input.processId, correlationId: ctx.correlationId, actor: pieceActor(ctx), pieceId: input.pieceId,
      expectedRevision: input.expectedRevision, idempotencyKey: input.idempotencyKey, declaration: input.declaration,
      file: { fileName: input.file.fileName, mimeType: input.file.mimeType, content: Buffer.from(input.file.fileBase64, "base64") },
    })),

  /** Retira a peça do Projeto Básico (gestor). O arquivo e as versões continuam no histórico. */
  withdrawTechnicalPiece: institutionalProcedure("manager")
    .input(z.object({
      processId: z.string().min(1).max(20), pieceId: z.string().regex(TECHNICAL_PIECE_ID), expectedRevision: z.number().int().min(1).max(100_000),
      idempotencyKey: z.string().trim().min(8).max(128), reason: z.string().trim().min(10).max(1000),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      await requireProcess(input.processId, ctx.organizationId!);
      return withdrawTechnicalPiece({ ...input, organizationId: ctx.organizationId!, correlationId: ctx.correlationId, actor: pieceActor(ctx) });
    }),

  /** Arquivo de uma versão exata da peça, conferido pelo SHA-256 na própria entrega; cada pedido fica na linha do tempo. Peça retirada: só gestor, salvo se integra versão oficial. */
  technicalPieceDownload: tenantProcedure
    .input(z.object({ processId: z.string().min(1).max(20), pieceId: z.string().regex(TECHNICAL_PIECE_ID), revision: z.number().int().min(1).max(100_000) }).strict())
    .mutation(async ({ input, ctx }) => {
      await requireProcess(input.processId, ctx.organizationId!);
      return technicalPieceDownload({ ...input, organizationId: ctx.organizationId!, correlationId: ctx.correlationId, userId: ctx.user!.id, platformTechnicalAccess: ctx.platformAdminAccess });
    }),

  /** PB-DOC-JOURNEY-01 — pacote do Edital emitido: documento oficial exato do Anexo I e as peças técnicas que ele relaciona (arquivos ao lado). Leitura. */
  editalAnnexPackage: tenantProcedure
    .input(z.object({ processId: z.string().min(1).max(20), documentId: z.string().min(1).max(40).optional() }).strict())
    .query(async ({ input, ctx }) => {
      await requireProcess(input.processId, ctx.organizationId!);
      return getEditalAnnexPackage({ organizationId: ctx.organizationId!, processId: input.processId, documentId: input.documentId });
    }),

  /** LICIGOV-FAST-DOC-JOURNEY-01 — cotações que entraram ou ficaram de fora do relatório, preços discrepantes e amostra pequena. Somente leitura. */
  priceResearchReview: tenantProcedure
    .input(z.object({ processId: z.string().min(1).max(20) }))
    .query(async ({ input, ctx }) => {
      if (!(await getProcess(input.processId, ctx.organizationId!))) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
      return getPriceResearchReview(ctx.organizationId!, input.processId);
    }),

  /** Escopo do Edital (modalidade/forma/plataforma) escolhido antes da 1ª geração — somente leitura. */
  editalScopeSelection: tenantProcedure
    .input(z.object({ processId: z.string().min(1) }))
    .query(async ({ input, ctx }) => getEditalScopeSelection(ctx.organizationId!, input.processId)),

  /**
   * Registra (humano) o escopo do Edital escolhido antes da 1ª geração, para sobreviver ao recarregamento. Só a escolha: não
   * gera, não aprova, não publica. CAS por `expectedValueHash`; mesmo valor ⇒ idempotente.
   */
  recordEditalScope: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1), modality: z.enum(MODALITIES), form: z.enum(FORMS), platform: z.enum(PLATFORMS).nullable().optional(),
      expectedValueHash: z.string().length(16).nullable(),
    }))
    .mutation(async ({ input, ctx }) => recordEditalScope({
      organizationId: ctx.organizationId!, processId: input.processId, actorUserId: ctx.user!.id, correlationId: ctx.correlationId,
      scope: { modality: input.modality, form: input.form, platform: input.platform ?? null }, expectedValueHash: input.expectedValueHash,
    })),

  /** Confirma (humano) parâmetros estruturados do TR no Contexto Canônico: append-only, tenant-scoped, sem IA. */
  recordTrStructuredParams: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1), modality: z.enum(MODALITIES).optional(), form: z.enum(FORMS).optional(), platform: z.enum(PLATFORMS).optional(),
      values: z.record(z.string().min(1).max(120), z.unknown()).default({}),
      fromDefaults: z.array(z.string().min(1).max(120)).max(100).optional(),
      clear: z.array(z.string().min(1).max(120)).max(100).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      return recordTrStructuredParams(bridgeDeps(), {
        organizationId: orgId, processId: input.processId, actorUserId: ctx.user!.id, correlationId: ctx.correlationId,
        params: await editalBoundaryParams(orgId, input.processId, input), values: input.values, fromDefaults: input.fromDefaults, clear: input.clear,
      });
    }),

  /**
   * PREFLIGHT somente leitura da composição: mesma revisão exata, mesmas fontes e mesmo composer da geração, com o pin exato do TR.
   * Não grava rascunho/M1, não reserva geração e não chama IA. `NOT_APPLICABLE` quando não há modelo institucional vinculado.
   */
  editalTemplatePreflight: tenantProcedure
    .input(z.object({
      processId: z.string().min(1),
      modality: z.enum(MODALITIES).optional(), form: z.enum(FORMS).optional(), platform: z.enum(PLATFORMS).optional(),
      officialPins: EDITAL_OFFICIAL_PINS,
      preliminaryPins: PRELIMINARY_PINS,
    }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      const deps = bridgeDeps();
      const resolution = await resolveEditalTemplate(deps, orgId, await editalBoundaryParams(orgId, input.processId, input));
      if (resolution.status !== "BOUND" || !deps.ports) return { status: "NOT_APPLICABLE" as const, resolution: resolution.status };
      const result = await preflightTemplatedDocument({
        organizationId: orgId, subjectId: input.processId, documentKind: "edital", documentType: "edital",
        scope: resolution.normalizedScope, title: "Edital (preflight)", actorUserId: ctx.user!.id, correlationId: ctx.correlationId,
        officialPins: input.officialPins ?? {}, ...(input.preliminaryPins ? { preliminaryPins: input.preliminaryPins } : {}),
      }, deps.ports);
      if (result.status === "READY_FOR_COMPOSITION") return { ...result, pendingDecisions: result.draftGaps?.pendingDecisions.length ?? 0, resolution: resolution.status };
      // Resumo para a pessoa (decisões humanas pendentes) + detalhes técnicos em `issues` (expansão na UI). A composição para no
      // primeiro erro de forma/tabela; as pendências governadas por fonte vêm do estado de preparação (mesma fonte da tela).
      const prep = await getEditalPreparationState(deps, orgId, input.processId, await editalBoundaryParams(orgId, input.processId, input), input.officialPins?.TR, input.preliminaryPins?.TR, projetoBasicoPins(input));
      const pendingBySource = prep.status === "READY_FOR_PREPARATION"
        ? prep.sections.filter((s) => s.pendingRequired > 0).map((s) => ({ code: "GOVERNED_SOURCE_PENDING", source: s.source, message: `${s.pendingRequired} campo(s) obrigatório(s) pendente(s) na fonte ${s.source}` }))
        : [];
      const pendingDecisions = prep.status === "READY_FOR_PREPARATION" ? prep.summary.pendingDecisions : 0;
      const upstreamIssues = prep.status === "READY_FOR_PREPARATION"
        ? [
          ...(prep.upstream.trPending.length ? [{ code: "TR_PARAMS_PENDING", source: "TR", message: `${prep.upstream.trPending.length} parâmetro(s) estruturado(s) do TR pendente(s): informe-os no TR (Parâmetros estruturados da contratação)` }] : []),
          ...prep.upstream.sourcePending.map((p) => ({ code: "SOURCE_PENDING", source: p.fix, path: p.name, message: `${p.description || p.name}: ${p.reason}` })),
          // A4: o MESMO código; a mensagem diz QUAIS campos este processo exige e onde informá-los (antes: só a contagem).
          ...(prep.upstream.profilePending.length ? [{ code: "LICITACOES_PROFILE_INCOMPLETE", source: "POLICY", message: profileIncompleteMessage(prep.upstream.profilePending) }] : []),
        ]
        : [];
      return { ...result, pendingDecisions, issues: [...upstreamIssues, ...pendingBySource, ...result.issues], resolution: resolution.status };
    }),

  /** Estado de revisão do rascunho composto por modelo (marcadores, desvios estruturais, narrativas de IA e revalidação canônica). */
  editalTemplateReviewState: tenantProcedure
    .input(z.object({ processId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      const deps = bridgeDeps();
      const draft = await getGeneratedDocumentByKind(input.processId, orgId, "edital");
      // HOM20-PERSIST-01 — o texto vigente de OUTRA origem (ex.: regerado pelo gerador legado depois de uma composição) não é revisado contra um
      // M1 antigo do mesmo rascunho: a tela o trata como minuta a ADOTAR (envia o hash visto) em vez de ficar sem saída.
      if (!draft || !deps.ports || !(draft.sources ?? []).includes("origem:template")) return { composedByTemplate: false as const, unresolvedMarkers: { count: 0, slots: [], samples: [] }, structuralDeviations: [], aiNarratives: [], revalidation: { status: "BLOCKED" as const, issues: [] } };
      return inspectTemplateReview(deps.ports, { organizationId: orgId, processId: input.processId, draftId: draft.id, content: draft.content });
    }),

  /** TRs OFICIAIS emitidos do processo (id, versão, hash calculado no servidor). A seleção é humana; só a versão vigente é aceita. */
  editalTrCandidates: tenantProcedure
    .input(z.object({ processId: z.string().min(1), kind: EDITAL_DEFINITION_KIND }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      return listEditalTrCandidates(orgId, input.processId, input.kind);
    }),

  /**
   * PROMPT 14.3 — minuta canônica vigente do TR do processo (id, versão do ledger, hash calculados no servidor, estado real), para compor a
   * MINUTA do Edital antes da emissão do TR. Somente leitura; a seleção é humana; `revision: null` ⇒ não selecionável.
   */
  editalTrDraftCandidate: tenantProcedure
    .input(z.object({ processId: z.string().min(1), kind: EDITAL_DEFINITION_KIND }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      return describeEditalTrDraft(orgId, input.processId, input.kind);
    }),

  /**
   * P0 — Estado de DESATUALIZAÇÃO do Edital (SOURCE_CHANGED): compara o digest das fontes gravado na
   * geração com o digest ATUAL (DFD/ETP/TR/itens/parâmetros). Read-only (NÃO regenera). Tenant-scoped.
   */
  editalSourceState: tenantProcedure
    .input(z.object({
      processId: z.string().min(1), object: z.string().min(1),
      // PR-09 — proposta opcional; havendo parâmetros persistidos, a staleness é calculada contra eles.
      modality: z.enum(MODALITIES).optional(), form: z.enum(FORMS).optional(), platform: z.enum(PLATFORMS).optional(),
      judgmentCriterion: EDITAL_TEXT_PARAMETER, executionRegime: EDITAL_TEXT_PARAMETER,
    }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireProcess(input.processId, orgId);
      return getEditalSourceState({
        organizationId: orgId, processId: input.processId, object: input.object,
        modality: input.modality, form: input.form, platform: input.platform,
        judgmentCriterion: input.judgmentCriterion, executionRegime: input.executionRegime,
      });
    }),

  /**
   * P0 piloto — Fontes de autoria do ETP/TR (resumo pré-geração + SOURCE_CHANGED generalizado): DFD/ETP
   * presentes (e se importados), Itens aprovados/pendentes, cotações, classificação confirmada e o valor
   * estimado global calculado pelo sistema. Read-only; tenant-scoped.
   */
  authoringSourceState: tenantProcedure
    .input(z.object({ processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT, kind: z.enum(["etp", "tr"]), object: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContractingSubject(input.processId, orgId, input.subjectKind);
      return getAuthoringSourceState({ organizationId: orgId, processId: input.processId, kind: input.kind, object: input.object });
    }),

  /**
   * C.4B.2 — Leitura canônica RELOAD-SAFE do rascunho revisável (ETP/TR/Edital): retorna o conteúdo
   * EXATO persistido em generated_documents + o hash calculado pela MESMA primitive da promoção
   * (draftContentHash). É o "review snapshot" apresentado ao humano; o hash aqui retornado é o mesmo
   * enviado como expectedContentHash na emissão — o backend da promoção reconsulta e compara
   * (fail-closed → CONFLICT se o rascunho mudou). Tenant-scoped (organizationId nunca vem do cliente).
   */
  /**
   * HOM-MODEL-JOURNEY-01 — DFD/ETP/TR/Relatório de Pesquisa pelo MODELO INSTITUCIONAL VINCULADO (revisão exata, escopo exato): estado
   * para a tela (modelo, versões oficiais citáveis com pin humano, pendências da composição sem escrita, minuta vigente e revisão).
   * Somente leitura: não compõe, não chama IA, não emite. Sem vínculo ⇒ condição explícita e a jornada existente segue. A composição usa a
   * rota comum `institutionalTemplates.compose.generate` (RBAC, M1, idempotência, CAS e confirmação ao substituir edição humana).
   */
  boundTemplateComposition: tenantProcedure
    .input(z.object({
      processId: z.string().min(1).max(20), subjectKind: SUBJECT_KIND_INPUT, documentKind: z.enum(BOUND_PREPARATORY_KINDS),
      officialPins: z.object(Object.fromEntries((["TR", "ETP", "DFD", "PESQUISA", "PROJETO_BASICO"] as const).map((k) => [k, BOUND_OFFICIAL_PIN.optional()])) as Record<"TR" | "ETP" | "DFD" | "PESQUISA" | "PROJETO_BASICO", z.ZodOptional<typeof BOUND_OFFICIAL_PIN>>).strict().optional(),
    }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContractingSubject(input.processId, orgId, input.subjectKind);
      assertDocumentKindForSubject(input.subjectKind, input.documentKind);
      return getBoundDocumentComposition({
        organizationId: orgId, processId: input.processId, documentKind: input.documentKind, actorUserId: ctx.user!.id, correlationId: ctx.correlationId ?? "",
        ...(input.officialPins ? { officialPins: input.officialPins } : {}),
      });
    }),

  reviewableDraft: tenantProcedure
    .input(z.object({ processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT, kind: z.enum(["etp", "tr", "projeto_basico", "edital"]) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContractingSubject(input.processId, orgId, input.subjectKind);
      assertDocumentKindForSubject(input.subjectKind, input.kind);
      const doc = await getGeneratedDocumentByKind(input.processId, orgId, input.kind);
      if (!doc || !doc.content.trim()) return { draft: null };
      // A2 — explicabilidade MÍNIMA de fundamentação (aditivo): estado factual + nº de evidências reais,
      // derivados das `sources` persistidas na geração (sem prompt/payload/segredos/raciocínio bruto).
      const sources = doc.sources ?? [];
      const groundingSource = sources.find((s) => s.startsWith("grounding:"))?.slice("grounding:".length) ?? null;
      const evidenceSource = sources.find((s) => s.startsWith("evidencias:"))?.slice("evidencias:".length);
      // M8 (ETP): fundamentação NORMATIVA ≠ suficiência FACTUAL — lacunas [REVISAR: …] contadas no conteúdo ATUAL (reflete edições humanas).
      const grounding = groundingSource
        ? { state: groundingSource, evidenceCount: evidenceSource ? Number(evidenceSource) : 0, factualGaps: (doc.content.match(/\[REVISAR[^\]]*\]/g) ?? []).length }
        : null;
      // PR-09 (SEM-014) — o conteúdo vigente carrega trabalho HUMANO? (ledger + sources; read-only). A UI
      // pede confirmação explícita antes de regenerar; o servidor recusa sem `confirmReplace` de todo modo.
      const humanState = classifyDraftHumanState(doc, await getLatestDraftEdit(input.processId, orgId, input.kind));
      const humanEdit = humanState.human
        ? { reason: humanState.reason, operation: humanState.operation, actorUserId: humanState.actorUserId, at: humanState.at }
        : null;
      // R5 — documento APROVADO / com versão OFICIAL emitida: a UI desabilita "Gerar novamente" e explica que
      // é preciso um novo ciclo de versão governado (o servidor recusa de todo modo). Read-only, tenant-scoped.
      const regenerationBlock = officialRegenerationBlock(doc, await getLatestOfficialPromotion(orgId, input.processId, input.kind));
      return {
        draft: {
          id: doc.id, kind: doc.kind, title: doc.title, content: doc.content,
          status: doc.status, contentHash: draftContentHash(doc.content), updatedAt: doc.updatedAt,
          // C.4B.3A — proveniência (aditivo, mínimo): originador estável + último ator substantivo.
          authorUserId: doc.authorUserId, lastSubstantiveActorUserId: doc.lastSubstantiveActorUserId,
          // A2 — estado de fundamentação (grounded/partially_grounded/ungrounded) + contagem de evidências.
          grounding,
          // PR-09 — aditivo: proveniência humana do conteúdo vigente + parâmetros persistidos do Edital.
          humanEdit,
          parameters: input.kind === "edital" ? persistedEditalParameters(doc) : null,
          // LICIGOV-FAST PR-2 — aditivo: digest dos Dados orçamentários do processo usados na geração do TR (marcador `orcamento:`);
          // a tela compara com o atual e AVISA (nunca bloqueia) quando a dotação/fonte mudou depois da geração.
          budgetDigest: input.kind === "tr" ? (sources.filter((s) => s.startsWith("orcamento:")).pop()?.slice("orcamento:".length) ?? null) : null,
          // M8 — aditivo, somente leitura: escopo e TR oficial com que a minuta INSTITUCIONAL foi composta (manifest M1 +
          // bindings que fixam a revisão). A UI reabre com esse contexto sem gravar nada; ambíguo/ausente ⇒ explícito.
          // Falha na recuperação NUNCA derruba a leitura do rascunho: degrada para null (a tela pede a escolha explícita).
          composedContext: input.kind === "edital"
            ? await recoverComposedEditalContext(orgId, { id: doc.id, processId: input.processId, sources: doc.sources }).catch((err: unknown) => {
                log.warn("edital_composed_context_recovery_failed", {
                  organizationId: orgId, processId: input.processId, documentId: doc.id, correlationId: ctx.correlationId,
                  error: err instanceof Error ? err.message : String(err),
                });
                return null;
              })
            : null,
          // R5 — aditivo: bloqueio de regeneração direta (aprovado/oficial) ou null.
          regenerationBlock,
          // Pós-M8 — aditivo, somente leitura: aviso de valores demonstrativos (cotação fictícia/sintética no processo) ou null.
          // Falha na leitura dos itens NUNCA derruba a leitura do rascunho: degrada para null (como `composedContext`).
          priceNotice: await listIntelligentItems(input.processId, orgId).then(demonstrativePriceNotice).catch((err: unknown) => {
            log.warn("draft_price_notice_unavailable", {
              organizationId: orgId, processId: input.processId, correlationId: ctx.correlationId, error: err instanceof Error ? err.message : String(err),
            });
            return null;
          }),
        },
      };
    }),

  /**
   * C.4B.3B — Edição HUMANA governada do rascunho canônico de ETP/TR/Edital: papel mínimo `operator`,
   * ator/organização SEMPRE do ctx, concorrência otimista (expectedContentHash) + idempotência
   * obrigatórias. Preserva o originador, registra o último ator substantivo, ledger `human_edit`.
   * NÃO emite/aprova — apenas atualiza o working draft (a emissão governada C.4B.1 segue intacta).
   */
  saveReviewableDraft: orgRoleProcedure("operator")
    .input(z.object({
      processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT,
      // DIRECT-PROCUREMENT-COMPOSITION-FAST-01 — a minuta da instrução da Direta usa a MESMA edição governada (CAS, idempotência, ledger,
      // guarda da instrução protegida); `assertDocumentKindForSubject` recusa `instrucao_direta` fora do workspace da Direta.
      // HOM-MODEL-JOURNEY-01 — o Relatório de Pesquisa composto pelo modelo usa a MESMA edição governada.
      kind: z.enum(["etp", "tr", "projeto_basico", "edital", "instrucao_direta", "pesquisa_precos"]),
      content: z.string().min(1),
      expectedContentHash: z.string().trim().min(1),
      idempotencyKey: z.string().trim().min(1),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContractingSubject(input.processId, orgId, input.subjectKind);
      assertDocumentKindForSubject(input.subjectKind, input.kind);
      const { document } = await saveReviewableDraft({
        organizationId: orgId, processId: input.processId, kind: input.kind, content: input.content,
        actorUserId: ctx.user!.id, expectedContentHash: input.expectedContentHash,
        idempotencyKey: input.idempotencyKey, correlationId: ctx.correlationId,
      });
      return { document };
    }),

  /**
   * INTEGRATION-FINAL-02 — PARECER JURÍDICO do processo: pede o parecer sobre a emissão oficial VIGENTE do documento determinante escolhido
   * (TR, Edital, ETP…). O servidor resolve documento + versão + hash (o cliente só escolhe o TIPO; nada é copiado); pedido ativo para a
   * mesma emissão é reaproveitado (idempotente). Não elabora parecer, não exige aprovação e não decide: o procurador designado responde
   * no módulo Parecer Jurídico. Licença do módulo Parecer aplicada ao PEDIDO interno (parecer externo registrado não passa por aqui).
   */
  requestLegalOpinion: orgRoleProcedure("operator").use(requireModuleLicense("parecer_juridico"))
    .input(z.object({
      processId: z.string().min(1).max(20),
      determinantKind: z.enum(PROCESS_OPINION_DOCUMENT_KINDS),
      requestType: z.enum(["LEGAL_OPINION_INITIAL", "LEGAL_OPINION_FINAL"]).optional(),
      purpose: z.string().max(2000).optional(),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      return requestProcessLegalOpinion({
        organizationId: ctx.organizationId!, processId: input.processId, determinantKind: input.determinantKind,
        requestType: input.requestType ?? "LEGAL_OPINION_INITIAL", requestedBy: ctx.user.id, purpose: input.purpose, correlationId: ctx.correlationId,
      });
    }),

  /** INTEGRATION-FINAL-02 — pareceres do processo × emissão vigente (referência obsoleta sinalizada) e documentos emitidos elegíveis. Somente leitura. */
  legalOpinionTracking: tenantProcedure
    .input(z.object({ processId: z.string().min(1).max(20) }).strict())
    .query(async ({ input, ctx }) => getProcessLegalOpinionTracking({ organizationId: ctx.organizationId!, processId: input.processId })),

  /**
   * C.4B.1 — Resumo da autoridade oficial de um documento (ETP/TR/Edital): hash do rascunho atual
   * × última versão OFICIAL emitida. Permite à UI mostrar a versão emitida e sinalizar divergência.
   */
  officialSummary: tenantProcedure
    .input(z.object({ processId: z.string().min(1), subjectKind: SUBJECT_KIND_INPUT, kind: z.enum(["dfd", "etp", "tr", "edital", "pesquisa_precos", "projeto_basico"]) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const subject = await requireEmissionSubject(input.processId, orgId, input.subjectKind, input.kind);
      return getOfficialPromotionSummary({ organizationId: orgId, processId: input.processId, kind: input.kind, subject });
    }),

  /**
   * C.4B.1 — "Emitir documento oficial": promove o conteúdo ATUAL do rascunho (ETP/TR/Edital) a uma
   * versão IMUTÁVEL `emitido` em official_documents. Decisão HUMANA governada (papel mínimo manager + membership real),
   * integridade por hash, replay-safe idempotente e commit atômico. PROMPT 15.2: inclui o DFD (Licitação e Direta). LICIGOV-FAST: emitir a versão
   * preparatória não é aprovação nem publicação — quem elaborou/revisou e tem competência conclui (sem "terceiro revisor").
   */
  promoteOfficial: tenantProcedure
    .input(z.object({
      processId: z.string().min(1),
      /** PROMPT 15.1 — sujeito tipado: Contratação Direta emite ETP/TR pelo MESMO pipeline (Edital recusado). */
      subjectKind: SUBJECT_KIND_INPUT,
      kind: z.enum(["dfd", "etp", "tr", "edital", "pesquisa_precos", "projeto_basico"]),
      idempotencyKey: z.string().trim().min(1),
      /** OBRIGATÓRIO — hash do rascunho que o emissor revisou/confirmou (integridade da emissão). */
      expectedContentHash: z.string().trim().min(1),
      reason: z.string().trim().min(1).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const subject = await requireEmissionSubject(input.processId, orgId, input.subjectKind, input.kind);
      return promoteOfficialDocument({
        subject,
        organizationId: orgId, processId: input.processId, kind: input.kind,
        actorUserId: ctx.user!.id, actorRole: (ctx.orgMembership?.role ?? null) as never,
        idempotencyKey: input.idempotencyKey, correlationId: ctx.correlationId,
        expectedContentHash: input.expectedContentHash, reason: input.reason ?? null,
        // Institutional Templates — rascunho composto por modelo ⇒ revalidação canônica + M2 na transação da emissão.
        templateIssuance: templateIssuanceHook(),
      });
    }),

  /**
   * Hardening P0 (risco D) — "emitido" tem UM significado: emissão OFICIAL governada (OfficialDocumentLifecycle,
   * manager com membership real; versão preparatória imutável — não é aprovação jurídica nem publicação). Este endpoint NÃO emite documento: apenas PROJETA a etapa ISSUED do processo quando ETP, TR e
   * Edital JÁ possuem versão oficial emitida (ledger official_document_promotions; R10 / SEM-087 B). Faltando
   * qualquer uma → PRECONDITION_FAILED listando o que falta, sem nenhuma escrita.
   * Papel mínimo alinhado à emissão (manager).
   */
  issueProcess: institutionalProcedure("manager")
    .input(z.object({ processId: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const process = await requireProcess(input.processId, orgId);
      // R10 / SEM-087 (B) — ETP, TR e Edital precisam ter versão OFICIAL emitida (ledger). Erro de leitura propaga
      // (fail-closed); a recusa é anterior a qualquer escrita e lista exatamente o que falta.
      const officialByKind = {
        etp: await getLatestOfficialPromotion(orgId, process.id, "etp"),
        tr: await getLatestOfficialPromotion(orgId, process.id, "tr"),
        projeto_basico: await getLatestOfficialPromotion(orgId, process.id, "projeto_basico"),
        edital: await getLatestOfficialPromotion(orgId, process.id, "edital"),
      };
      const refusal = processIssueRefusalMessage(missingOfficialKinds(officialByKind, (await getDefinitionDocumentState(orgId, process.id)).decision));
      if (refusal) throw new TRPCError({ code: "PRECONDITION_FAILED", message: refusal });
      const official = officialByKind.edital!;
      const issued = setStage(process, "ISSUED");
      await updateProcessStage(process.id, orgId, "ISSUED", "emitido", issued.updatedAt);
      await recordProcessEvent({
        // LICIGOV-FAST — marcar a etapa não é aprovação jurídica nem publicação: evento de DECISÃO do gestor (não "approval").
        organizationId: orgId, processId: process.id, eventType: "decision", actor: String(ctx.user!.id),
        summary: `Processo marcado como emitido — Edital oficial v${official.version}.`, refId: official.officialDocumentId, correlationId: ctx.correlationId,
      });
      return { success: true, processId: process.id, status: "emitido" as const, officialEditalVersion: official.version };
    }),
});
