/**
 * FASE 5 — Direct Procurement Router (Contratação Direta, operacional).
 *
 * Conduz o servidor por Dispensa/Inexigibilidade num Workspace próprio. Reutiliza
 * Price Research, Institutional Request Engine (→ Parecer Jurídico), Timeline e
 * Document Engine. Multi-tenant. Adaptive Process Engine controla
 * as etapas condicionais (DFD, pesquisa, propostas, parecer).
 *
 * NEW-005 — RBAC institucional (matriz congelada em ./directProcurementRbacMatrix.ts):
 *   READ (loadProcess, listProcesses, getLegalOpinion)                      → tenantProcedure
 *   DRAFT_WRITE / EVIDENCE_WRITE (createProcess, importDFD, selectLegalBasis,
 *     characterizeNeed, importPriceResearch, configureProcedure, registerProposal,
 *     generateJustification, generatePriceJustification, validateDocuments,
 *     requestLegalOpinion)                                                  → orgRoleProcedure("operator")
 *   WORKFLOW_CONFIGURATION (configureFlags)                                 → orgRoleProcedure("manager")
 *   INSTITUTIONAL_DECISION (ratify)                                         → orgRoleProcedure("manager")
 *   PUBLICATION (publish)                                                   → orgRoleProcedure("manager")
 *   LEGACY_TO_DISABLE (updateStage, LEG-011)                                → desligado por PR-02
 * `manager` é só o PISO técnico de RBAC — não é a afirmação de autoridade legalmente competente.
 * Autoridade competente, decidedBy × recordedBy e SoD pertencem ao PR-07.
 */
import { requireModuleLicense } from "../services/moduleLicenseEnforcement";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { ContractingSubjectConflictError } from "../db/contractingSubject";
import { preparatoryDocumentGuidance } from "../domain/contractingSubject";
import { throwLegacyEndpointDisabled } from "../services/legacyEndpointGuard";
import { router, tenantProcedure, orgRoleProcedure, institutionalProcedure, assertInstitutionalRoleAtLeast } from "../_core/trpc";
import { recordDirectExternalLegalOpinion, getDirectExternalLegalOpinionDownload } from "../services/externalLegalOpinionService";
import { EXTERNAL_LEGAL_CONCLUSIONS, EXTERNAL_LEGAL_OUTCOMES } from "../domain/externalLegalOpinion";
import {
  createDirectProcurementWorkspace, setDirectStage, DIRECT_STAGE_ORDER, markDirectPublicationsGenerated, markDirectPublicityDeclared, deriveDirectProcurementStatus, describeFlagChange,
  setLegalBasis,
  type DirectStartOption, type DirectProcurementType, type DirectProcurementWorkspace, type DirectProcurementStatus, type DirectProcurementStage,
} from "../domain/directProcurementWorkspace";
import {
  createDirectProcurementProcedure, createProposalCollection, createProposalDocument,
  suggestLegalBasis,
  type ProcedureMode, type ElectronicPlatform, type PresentialReceiptMethod, type ProposalDocumentKind,
} from "../domain/directProcurementProcedure";
import {
  PROCESS_ALREADY_EXISTS, ProcessAlreadyExistsError, DIRECT_PROCUREMENT_ALREADY_EXISTS_MESSAGE, directProcurementCreateMismatches,
} from "../domain/processCreateContract";
import { serviceLogger } from "../services/observabilityService";
import { brasiliaDateIso } from "../domain/brazilianDateTime";
import { recordDirectInstructionReopening, recordDirectProcurementRatification, recordDirectProcurementPublicity } from "../services/institutionalDecisionService";
import { listDecisions } from "../db/institutionalDecisions";
import {
  createDirectProcurementWorkspaceWithInitialEvent,
  updateDirectWorkspaceColumnsTx, getDirectProcurementWorkspace, listDirectProcurementWorkspaces,
  updateDirectProcurementStage, insertDirectProcedure, getDirectProcedure,
  insertProposalCollection, listProposalCollections, insertProposalDocument,
  getRatification, getContractJustification, getPriceJustification, listRequiredDocuments, listGeneratedPublications,
  getRecordedActsForWorkspaces, updateDirectWorkspaceFlagsWithEvent, listLinkedContractsForDirect,
} from "../db/directProcurement";
import { timelineActor } from "../domain/timelineActor";
import { countOfficialPromotions, getLatestOfficialPromotion } from "../db/officialDocumentPromotions";
import { assertDirectInstructionWritable, assertDirectInstructionWritableTx, withDirectInstructionWritable, getDirectInstructionState, runUnderDirectInstruction } from "../services/directInstructionGuard";
import { PRICE_REFERENCE_METHODS } from "../domain/directPriceReference";
import { getDirectInstructionComposition } from "../services/directInstructionCompositionService";
import { getGeneratedDocumentByKind, recordProcessEvent, listProcessTimeline } from "../db/procurement";
import {
  importDirectPriceResearch, recordContractorChoice, getContractorChoice, getRequiredDocumentDownload, evaluatePriceReferenceForReuse, normalizeContractorDocument, generateContractJustification, generatePriceJustification, acceptContractJustification, listPriceResearchesForJustification,
  seedRequiredDocuments, requestLegalOpinion, getLegalOpinionResult, getDirectLegalOpinionTracking, getDirectLegalOpinionCompliance, syncContextualChecklist, getLegalBasisGuidance, generatePublications,
  setRequiredDocumentStatus, attachRequiredDocument,
} from "../services/directProcurementService";
import { MAX_TASK_ATTACHMENT_BASE64_CHARS } from "../domain/taskAttachmentPolicy";

const START_OPTIONS = ["criar_dfd", "importar_dfd", "importar_pdf", "importar_memorando", "importar_oficio", "sem_dfd"] as const;
const PROCUREMENT_TYPES = ["dispensa", "inexigibilidade"] as const;
const STAGES = ["NEW", "DFD", "LEGAL_BASIS", "NEED_CHARACTERIZATION", "PRICE_RESEARCH", "PROCEDURE", "PROPOSAL_COLLECTION", "CONTRACT_JUSTIFICATION", "PRICE_JUSTIFICATION", "REQUIRED_DOCUMENTS", "LEGAL_OPINION", "RATIFICATION", "PUBLICATION", "CONTRACT", "ARCHIVED"] as const;
const PROCEDURE_MODES = ["eletronico", "presencial"] as const;
const PLATFORMS = ["compras_gov", "bll", "licitanet", "portal_proprio", "outra"] as const;
const RECEIPT_METHODS = ["email", "protocolo", "entrega_presencial", "outro"] as const;
const PRICE_SOURCES = ["pdf", "docx", "xlsx", "csv", "colar", "manual"] as const;
const DOC_STATUSES = ["pendente", "anexado", "validado"] as const;
const PROPOSAL_DOC_KINDS = ["proposta_pdf", "email", "protocolo", "outro"] as const;

async function requireWs(id: string, orgId: number) {
  const ws = await getDirectProcurementWorkspace(id, orgId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Processo de contratação direta não encontrado nesta organização." });
  return ws;
}

const log = serviceLogger("directProcurementRouter");
/** Pin EXATO de documento oficial escolhido por pessoa (id + versão + hash) — mesmo formato da rota comum de composição. */
const INSTRUCTION_PIN = z.object({ documentId: z.string().min(1).max(40), version: z.number().int().min(1), contentHash: z.string().regex(/^[0-9a-f]{64}$/) }).strict();

type StatusBasis = Omit<ReturnType<typeof deriveDirectProcurementStatus>, "status"> & { storedStatus: DirectProcurementStatus };
type PublicationRow = { id: string; kind: string; title: string; createdAt: string; unbacked: boolean };

/** R9 / SEM-042 — tokens estáveis da recusa "sem registro persistido" (nunca um sucesso falso). */
export const DIRECT_NEED_NOT_PERSISTED = "DIRECT_NEED_NOT_PERSISTED";
export const DIRECT_DFD_IMPORT_NOT_PERSISTED = "DIRECT_DFD_IMPORT_NOT_PERSISTED";

/**
 * R3 / PR-05 (SEM-003) — a criação colidiu com a chave natural (org + número). NADA foi escrito. Relê o
 * existente NO ÓRGÃO do contexto e decide SEM ESCREVER (contrato: server/domain/processCreateContract.ts):
 * retry idempotente da MESMA criação (mesmo ator + payload normalizado idêntico) ⇒ devolve o workspace
 * PERSISTIDO com `created: false`; qualquer outro caso ⇒ CONFLICT `PROCESS_ALREADY_EXISTS`.
 */
async function resolveExistingDirectCreate(p: {
  organizationId: number; workspaceId: string; actorUserId: number; correlationId: string; startedAt: number;
  request: { object: string; procurementType: string; startOption: string; legalBasis?: string };
}): Promise<{ workspace: DirectProcurementWorkspace; created: false }> {
  const existing = await getDirectProcurementWorkspace(p.workspaceId, p.organizationId);
  const mismatches = existing
    ? directProcurementCreateMismatches(existing, { actorUserId: p.actorUserId, ...p.request })
    : ["missing"];
  if (existing && mismatches.length === 0) {
    log.info("create_process_replayed", {
      organizationId: p.organizationId, workspaceId: existing.id, actorUserId: p.actorUserId, correlationId: p.correlationId,
      outcome: "IDEMPOTENT_CONVERGENCE", durationMs: Date.now() - p.startedAt,
    });
    return { workspace: existing, created: false };
  }
  // Só NOMES de campo divergentes (sem valores/PII); o workspace existente não é tocado.
  log.warn("create_process_conflict", {
    organizationId: p.organizationId, workspaceId: p.workspaceId, actorUserId: p.actorUserId, correlationId: p.correlationId,
    outcome: "CONFLICT", reason: PROCESS_ALREADY_EXISTS, mismatches, durationMs: Date.now() - p.startedAt,
  });
  throw new TRPCError({ code: "CONFLICT", message: DIRECT_PROCUREMENT_ALREADY_EXISTS_MESSAGE });
}

const PROCEDURE_EVENT_LABEL: Record<string, string> = { eletronico: "eletrônica", presencial: "presencial" };
const PLATFORM_EVENT_LABEL: Record<string, string> = { compras_gov: "Compras.gov.br", bll: "BLL", licitanet: "Licitanet", portal_proprio: "portal próprio", outra: "outra" };

export const directProcurementRouter = router({
  createProcess: orgRoleProcedure("operator").use(requireModuleLicense("contratacao_direta"))
    .input(z.object({
      processNumber: z.string().min(1),
      object: z.string().min(1),
      procurementType: z.enum(PROCUREMENT_TYPES),
      startOption: z.enum(START_OPTIONS),
      legalBasis: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const startedAt = Date.now();
      const orgId = ctx.organizationId!;
      const ws = createDirectProcurementWorkspace({
        organizationId: orgId, processNumber: input.processNumber, object: input.object,
        procurementType: input.procurementType as DirectProcurementType, startOption: input.startOption as DirectStartOption,
        legalBasis: input.legalBasis, responsibleUser: ctx.user.id, correlationId: ctx.correlationId,
      });
      // R3 / PR-05 (SEM-003) — Create ≠ Reset: INSERT PURO + evento inicial na MESMA transação. Número já
      // existente no órgão ⇒ nada é escrito; converge (retry idempotente da mesma criação) ou CONFLICT.
      try {
        await createDirectProcurementWorkspaceWithInitialEvent(ws, {
          actor: String(ctx.user.id), summary: `Contratação direta ${ws.processNumber} (${ws.procurementType}) criada.`, correlationId: ctx.correlationId,
        });
      } catch (err) {
        if (err instanceof ProcessAlreadyExistsError) {
          return resolveExistingDirectCreate({
            organizationId: orgId, workspaceId: err.processId, actorUserId: ctx.user.id, correlationId: ctx.correlationId, startedAt,
            request: { object: input.object, procurementType: input.procurementType, startOption: input.startOption, legalBasis: input.legalBasis },
          });
        }
        // PROMPT 15 — o id já pertence a outro domínio de contratação: nada foi escrito (rollback); nunca reaproveita o id.
        if (err instanceof ContractingSubjectConflictError) {
          throw new TRPCError({ code: "CONFLICT", message: "Não foi possível criar a contratação com este número. Use outro número ou contate o suporte." });
        }
        throw err;
      }
      log.info("create_process_created", {
        organizationId: orgId, workspaceId: ws.id, actorUserId: ctx.user.id, correlationId: ctx.correlationId,
        outcome: "CREATED", durationMs: Date.now() - startedAt,
      });
      return { workspace: ws, created: true };
    }),

  loadProcess: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const workspace = await getDirectProcurementWorkspace(input.workspaceId, orgId);
      if (!workspace) return { workspace: null, statusBasis: null as StatusBasis | null, procedure: null, proposals: [], requiredDocuments: [], publications: [] as PublicationRow[], timeline: [], linkedContracts: [] as Array<{ id: string; contractNumber: string; status: string }> };
      const [procedure, proposals, requiredDocuments, publications, timeline, acts, linkedContracts] = await Promise.all([
        getDirectProcedure(input.workspaceId, orgId),
        listProposalCollections(input.workspaceId, orgId),
        listRequiredDocuments(input.workspaceId, orgId),
        listGeneratedPublications(input.workspaceId, orgId),
        listProcessTimeline(input.workspaceId, orgId),
        getRecordedActsForWorkspaces(orgId, [input.workspaceId]),
        listLinkedContractsForDirect(orgId, input.workspaceId),
      ]);
      // R9 / SEM-064 — o status exibido vem dos ATOS REGISTRADOS (ledger + publicações), não do ponteiro de etapa.
      const { status, ...basis } = deriveDirectProcurementStatus(workspace, acts.get(input.workspaceId) ?? { ratification: null, publicationCount: 0 });
      const hasContract = linkedContracts.some((c) => c.status !== "minuta" && c.contractNumber.trim() !== "");
      return {
        workspace: { ...workspace, status },
        statusBasis: { ...basis, storedStatus: workspace.status } as StatusBasis | null,
        procedure, proposals, requiredDocuments,
        // C3 — contratos derivados (registrados) desta contratação, para a jornada mostrar o vínculo.
        linkedContracts: linkedContracts.map((c) => ({ id: c.id, contractNumber: c.contractNumber, status: c.status })),
        // Extrato gerado antes da correção (texto genérico, sem contrato) fica visível MAS marcado como sem lastro.
        publications: publications.map((p): PublicationRow => ({ ...p, unbacked: p.kind === "extrato_contrato" && !hasContract })),
        timeline,
      };
    }),

  listProcesses: tenantProcedure
    .input(z.object({ limit: z.number().min(1).max(100).optional() }).optional())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const rows = await listDirectProcurementWorkspaces(orgId, input?.limit ?? 50);
      const acts = await getRecordedActsForWorkspaces(orgId, rows.map((r) => r.id));
      // R9 / SEM-064 — status derivado dos atos registrados (a coluna gravada segue em `storedStatus`, para auditoria).
      const workspaces = rows.map((r) => {
        const d = deriveDirectProcurementStatus(
          { status: r.status as DirectProcurementStatus, currentStage: r.currentStage as DirectProcurementStage },
          acts.get(r.id) ?? { ratification: null, publicationCount: 0 },
        );
        return { ...r, status: d.status as string, storedStatus: r.status, ratificationBasis: d.ratification, publicationBasis: d.publication };
      });
      return { workspaces, total: workspaces.length };
    }),

  updateStage: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1), stage: z.enum(STAGES).optional() }))
    .mutation(async ({ ctx }) => {
      // R2 / LEG-011 (FCC-02) — desligamento governado: salto genérico de etapa com tenantProcedure
      // simples, fora das transições canônicas. Recusa ANTES de qualquer efeito.
      throwLegacyEndpointDisabled("directProcurement.updateStage", "LEG-011", ctx, "as transições canônicas (ratify/publish)");
    }),

  /**
   * R9 / SEM-042 — SEM registro persistido: a Contratação Direta não tem repositório de DFD importado (nem tabela, nem
   * migration neste ciclo). Antes, a chamada montava um DFD EM MEMÓRIA, gravava só um evento "DFD importado" e devolvia
   * `{ dfd }` — sucesso falso (o conteúdo se perdia). Agora recusa de forma ESTÁVEL antes de qualquer escrita
   * (zero linhas, zero evento). O RBAC (operator+) e o tenant (workspace do órgão ou NOT_FOUND) continuam valendo. O DFD do
   * Processo Licitatório (`procurementProcess.importDFD`) é outro caminho, persistido, e não muda.
   */
  importDFD: orgRoleProcedure("operator")
    .input(z.object({ workspaceId: z.string().min(1), source: z.enum(["pdf", "docx", "oficio", "memorando"]), fields: z.record(z.string(), z.string()).optional() }))
    .mutation(async ({ input, ctx }): Promise<{ dfd: { id: string } }> => {
      const orgId = ctx.organizationId!;
      const ws = await requireWs(input.workspaceId, orgId);
      log.warn("direct_dfd_import_not_persisted", { organizationId: orgId, workspaceId: ws.id, actorUserId: ctx.user.id, correlationId: ctx.correlationId, outcome: "REFUSED_NOT_PERSISTED" });
      throw new TRPCError({ code: "NOT_IMPLEMENTED", message: `A importação de DFD na contratação direta ainda não possui registro persistido; nada foi gravado (${DIRECT_DFD_IMPORT_NOT_PERSISTED}).` });
    }),

  selectLegalBasis: orgRoleProcedure("operator")
    .input(z.object({ workspaceId: z.string().min(1), legalBasis: z.string().min(1), justification: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const ws = await requireWs(input.workspaceId, orgId);
      const updated = setLegalBasis(ws, input.legalBasis.trim());
      // PROMPT 15.1 — fundamento legal é fato material: guarda da instrução + UPDATE estreito + evento na MESMA transação.
      await withDirectInstructionWritable(orgId, ws.id, "Alteração do fundamento legal", async (tx) => {
        await updateDirectWorkspaceColumnsTx(tx, ws.id, orgId, { legalBasis: updated.legalBasis ?? "" });
        await recordProcessEvent({ organizationId: orgId, processId: ws.id, eventType: "decision", actor: String(ctx.user.id), summary: `Fundamento legal preliminar indicado: ${input.legalBasis.trim()} (enquadramento a confirmar pela autoridade competente).${input.justification ? " " + input.justification : ""}`, refId: ws.id, correlationId: ctx.correlationId }, tx);
      });
      // PROMPT 13 — checklist já configurado acompanha a hipótese (sincronização aditiva; nada removido).
      if ((await listRequiredDocuments(ws.id, orgId)).length > 0) await syncContextualChecklist(updated, orgId, ctx.correlationId, ctx.user.id);
      return { workspace: updated, suggestions: suggestLegalBasis(ws.procurementType) };
    }),

  /**
   * PROMPT 15 — DOCUMENTOS PREPARATÓRIOS (DFD/ETP/TR) da Contratação Direta no motor documental COMPARTILHADO: orientação de
   * aplicabilidade (art. 72, I — determinística, não vinculante; nenhuma IA decide dispensa de documento) e situação das minutas
   * do próprio workspace. A elaboração usa os MESMOS endpoints do motor (`procurementProcess.*` com `subjectKind: "direta"`).
   */
  getPreparatoryDocuments: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const ws = await requireWs(input.workspaceId, orgId);
      const docs = await Promise.all((["dfd", "etp", "tr"] as const).map(async (kind) => {
        const [d, latest] = await Promise.all([
          getGeneratedDocumentByKind(ws.id, orgId, kind),
          // PROMPT 15.1 / Frente L + PROMPT 15.2 — versão oficial emitida (ledger de promoção; DFD/ETP/TR, como na Licitação).
          getLatestOfficialPromotion(orgId, ws.id, kind),
        ]);
        const official = latest ? { version: latest.version, emissionNumber: Math.max(1, await countOfficialPromotions(orgId, ws.id, kind)) } : null;
        return { kind, document: d && d.content.trim() ? { id: d.id, status: d.status, updatedAt: d.updatedAt } : null, official };
      }));
      const existing = new Set(docs.filter((d) => d.document).map((d) => d.kind));
      return {
        guidance: preparatoryDocumentGuidance({ usesDFD: ws.flags.usesDFD, existing }), documents: docs,
        // PROMPT 15.1 / Frente C — a tela reflete o que o backend aceita (instrução protegida ⇒ edição recusada).
        instruction: await getDirectInstructionState(orgId, ws.id),
      };
    }),

  /**
   * DIRECT-PROCUREMENT-COMPOSITION-FAST-01 — minuta da Instrução da Contratação Direta pelo motor documental compartilhado: modelo vinculado
   * (revisão exata), versões oficiais citáveis (a escolha do pin é humana), pendências da composição (pré-verificação sem escrita) e a
   * minuta vigente com sua revisão. Somente leitura: não compõe, não chama IA, não altera etapa nem emite. A composição em si usa a rota
   * comum `institutionalTemplates.compose.generate` (RBAC, M1, idempotência e guarda da instrução protegida inalterados).
   */
  getInstructionComposition: tenantProcedure
    .input(z.object({
      workspaceId: z.string().min(1),
      officialPins: z.object(Object.fromEntries((["TR", "ETP", "DFD", "PESQUISA", "PROJETO_BASICO"] as const).map((k) => [k, INSTRUCTION_PIN.optional()])) as Record<"TR" | "ETP" | "DFD" | "PESQUISA" | "PROJETO_BASICO", z.ZodOptional<typeof INSTRUCTION_PIN>>).strict().optional(),
    }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const ws = await requireWs(input.workspaceId, orgId);
      return getDirectInstructionComposition({
        organizationId: orgId, workspaceId: ws.id, actorUserId: ctx.user!.id, correlationId: ctx.correlationId ?? "",
        ...(input.officialPins ? { officialPins: input.officialPins } : {}),
      });
    }),

  /** PROMPT 13 / Frente B — hipóteses estruturadas, hipótese reconhecida e conferência informativa do limite governado. */
  getLegalBasisGuidance: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1) }))
    .query(async ({ input, ctx }) => getLegalBasisGuidance(input.workspaceId, ctx.organizationId!)),

  /**
   * R9 / SEM-042 — SEM registro persistido: não existe repositório da caracterização da necessidade (nem tabela, nem
   * migration neste ciclo). Antes, a chamada construía o objeto em memória, gravava só um evento "Necessidade
   * caracterizada." e a tela mostrava "Necessidade registrada." — sucesso falso (o texto e o valor estimado se perdiam).
   * Agora recusa de forma ESTÁVEL antes de qualquer escrita; a UI deixou de oferecer o formulário. A necessidade
   * institucional é registrada por `acceptJustification` (aceite humano, persistida).
   */
  characterizeNeed: orgRoleProcedure("operator")
    .input(z.object({ workspaceId: z.string().min(1), description: z.string().optional(), justification: z.string().optional(), estimatedValue: z.number().optional() }))
    .mutation(async ({ input, ctx }): Promise<{ need: { workspaceId: string } }> => {
      const orgId = ctx.organizationId!;
      const ws = await requireWs(input.workspaceId, orgId);
      log.warn("direct_need_characterization_not_persisted", { organizationId: orgId, workspaceId: ws.id, actorUserId: ctx.user.id, correlationId: ctx.correlationId, outcome: "REFUSED_NOT_PERSISTED" });
      throw new TRPCError({ code: "NOT_IMPLEMENTED", message: `A caracterização da necessidade ainda não possui registro persistido; nada foi gravado (${DIRECT_NEED_NOT_PERSISTED}). Registre a necessidade na Justificativa da Contratação.` });
    }),

  // R2 / PR-04A — LEG-014 / FCC-01: importação GOVERNADA (identidade explícita por importação, idempotência,
  // contentHash + dedup, transação local, linhagem, evento persistido). Escrita ⇒ operator+ (viewer NÃO
  // escreve — mesmo RBAC de procurementProcess.importPriceResearch). Workspace por (id, org do contexto):
  // outro órgão ⇒ NOT_FOUND neutro, sem escrita.
  importPriceResearch: orgRoleProcedure("operator")
    .input(z.object({
      workspaceId: z.string().min(1),
      source: z.enum(PRICE_SOURCES),
      text: z.string().min(1),
      idempotencyKey: z.string().trim().min(8).max(128),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      try {
        return await importDirectPriceResearch({
          workspaceId: input.workspaceId, organizationId: orgId, source: input.source, text: input.text,
          idempotencyKey: input.idempotencyKey, actorUserId: ctx.user!.id, correlationId: ctx.correlationId,
        });
      } catch (err) {
        if (err instanceof TRPCError) throw err; // NOT_FOUND / CONFLICT / BAD_REQUEST do contrato
        log.error("direct_price_import_persist_failed", {
          organizationId: orgId, userId: ctx.user!.id, workspaceId: input.workspaceId,
          source: input.source, correlationId: ctx.correlationId,
          error: err instanceof Error ? err.message : String(err),
        });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Não foi possível importar a pesquisa de preços. Tente novamente; se persistir, contate o suporte.",
        });
      }
    }),

  configureProcedure: orgRoleProcedure("operator")
    .input(z.object({
      workspaceId: z.string().min(1),
      procedureType: z.enum(PROCEDURE_MODES),
      platform: z.enum(PLATFORMS).optional(),
      receiptMethod: z.enum(RECEIPT_METHODS).optional(),
      instructions: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const ws = await requireWs(input.workspaceId, orgId);
      const procedure = createDirectProcurementProcedure({
        organizationId: orgId, workspaceId: ws.id, procedureType: input.procedureType as ProcedureMode,
        platform: input.platform as ElectronicPlatform | undefined, receiptMethod: input.receiptMethod as PresentialReceiptMethod | undefined,
        instructions: input.instructions, correlationId: ctx.correlationId,
      });
      // PROMPT 13 — evento SÓ quando a configuração muda (duplo clique/reenvio do mesmo valor gerava dois registros "Procedimento: …").
      const previous = await getDirectProcedure(ws.id, orgId);
      const unchanged = !!previous && previous.procedureType === procedure.procedureType && (previous.platform ?? null) === (procedure.platform ?? null)
        && (previous.receiptMethod ?? null) === (procedure.receiptMethod ?? null) && (previous.instructions ?? "") === (procedure.instructions ?? "");
      if (unchanged) return { procedure: previous, unchanged: true };
      // PROMPT 15.1 — guarda da instrução antes de qualquer escrita; o workspace muda só na coluna do procedimento.
      await withDirectInstructionWritable(orgId, ws.id, "Alteração da forma de condução", async (tx) => {
        await updateDirectWorkspaceColumnsTx(tx, ws.id, orgId, { procedureType: input.procedureType });
        await insertDirectProcedure(procedure, tx);
        await recordProcessEvent({ organizationId: orgId, processId: ws.id, eventType: "decision", actor: String(ctx.user.id), summary: `Forma de condução definida: ${PROCEDURE_EVENT_LABEL[input.procedureType] ?? input.procedureType}${input.platform ? ` — plataforma ${PLATFORM_EVENT_LABEL[input.platform] ?? input.platform}` : ""}${input.receiptMethod ? ` — recebimento por ${input.receiptMethod}` : ""}.`, refId: procedure.id, correlationId: ctx.correlationId }, tx);
      });
      return { procedure, unchanged: false };
    }),

  registerProposal: orgRoleProcedure("operator")
    .input(z.object({
      workspaceId: z.string().min(1),
      supplierName: z.string().min(1),
      supplierDocument: z.string().optional(),
      proposalValue: z.number().nonnegative().optional(),
      protocol: z.string().optional(),
      /** C3 — canal pelo qual a proposta foi RECEBIDA (padrão "protocolo"). */
      receivedVia: z.enum(["email", "protocolo", "entrega_presencial", "outro"]).optional(),
      index: z.number().optional(),
      documents: z.array(z.object({ kind: z.enum(PROPOSAL_DOC_KINDS), title: z.string(), documentReference: z.string() })).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const ws = await requireWs(input.workspaceId, orgId);
      // PROMPT 13 — CNPJ/CPF validado (dígitos verificadores) quando informado; formatado de forma canônica.
      await assertDirectInstructionWritable(orgId, input.workspaceId, "Registro de proposta");
      const supplierDoc = normalizeContractorDocument(input.supplierDocument);
      if (!supplierDoc.ok) throw new TRPCError({ code: "BAD_REQUEST", message: `${supplierDoc.error} Nada foi gravado.` });
      const proposal = createProposalCollection({
        organizationId: orgId, workspaceId: ws.id, supplierName: input.supplierName.trim(), supplierDocument: supplierDoc.value ?? undefined,
        proposalValue: input.proposalValue, protocol: input.protocol, receivedVia: input.receivedVia, index: input.index, correlationId: ctx.correlationId,
      });
      // PROMPT 15.2 / Frente D — proposta (fornecedor/valor) é fato MATERIAL: gravada sob a guarda transacional da instrução.
      await runUnderDirectInstruction(orgId, ws.id, "Registro de proposta", ctx.correlationId, async (tx) => {
        await insertProposalCollection(proposal, tx);
        for (const d of input.documents ?? []) {
          const doc = createProposalDocument({ organizationId: orgId, proposalId: proposal.id, workspaceId: ws.id, kind: d.kind as ProposalDocumentKind, title: d.title, documentReference: d.documentReference, correlationId: ctx.correlationId });
          await insertProposalDocument(doc, tx);
        }
        await recordProcessEvent({ organizationId: orgId, processId: ws.id, eventType: "change", actor: String(ctx.user.id), summary: `Proposta registrada: ${input.supplierName}.`, refId: proposal.id, correlationId: ctx.correlationId }, tx);
      });
      return { proposal };
    }),

  /** PROMPT 13 / Frente D — razão da escolha do contratado (art. 72, VI): nova versão documental + evento. */
  recordContractorChoice: orgRoleProcedure("operator")
    .input(z.object({
      workspaceId: z.string().min(1),
      selectedProposalId: z.string().max(64).optional(),
      contractorName: z.string().max(300).optional(),
      contractorDocument: z.string().max(30).optional(),
      reason: z.string().max(20000),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      await assertDirectInstructionWritable(orgId, input.workspaceId, "Registro da razão da escolha do contratado");
      return recordContractorChoice({ ...input, organizationId: orgId, actorUserId: ctx.user.id, correlationId: ctx.correlationId });
    }),

  getContractorChoice: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      return { choice: await getContractorChoice(input.workspaceId, orgId) };
    }),

  // OPERATIONAL-READINESS-02 (Frente B) — chave idempotente EXIGIDA: retry/duplo clique com a mesma chave e os mesmos fatos devolve a
  // sugestão já produzida, sem nova execução cognitiva; o envelope de custo preventivo é aplicado no serviço.
  generateJustification: orgRoleProcedure("operator")
    .input(z.object({ workspaceId: z.string().min(1), idempotencyKey: z.string().min(8).max(64) }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      await assertDirectInstructionWritable(orgId, input.workspaceId, "Geração da justificativa da contratação");
      return generateContractJustification({ workspaceId: input.workspaceId, organizationId: orgId, correlationId: ctx.correlationId, actorUserId: ctx.user!.id, idempotencyKey: input.idempotencyKey });
    }),

  generatePriceJustification: orgRoleProcedure("operator")
    .input(z.object({
      workspaceId: z.string().min(1),
      source: z.enum(["pesquisa", "manual", "documento"]),
      justification: z.string().max(20000).optional(),
      /** R9 / SEM-042 — "pesquisa": só uma PROPOSTA comparada com o valor do servidor; demais fontes: valor DECLARADO. */
      referenceValue: z.number().optional(),
      researchId: z.string().max(20).optional(),
      /** R9 / SEM-042 — método de cálculo escolhido pela pessoa (obrigatório com source "pesquisa"; sem padrão). */
      method: z.enum(PRICE_REFERENCE_METHODS).optional(),
      documentReferences: z.array(z.string()).optional(),
      /** R5 / PR-11 (SEM-022) — aceite humano explícito do registro oficial. */
      confirmOfficial: z.boolean().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      await assertDirectInstructionWritable(orgId, input.workspaceId, "Registro da justificativa de preço");
      return generatePriceJustification({ workspaceId: input.workspaceId, organizationId: orgId, source: input.source, justification: input.justification, referenceValue: input.referenceValue, researchId: input.researchId, method: input.method, documentReferences: input.documentReferences, correlationId: ctx.correlationId, confirmOfficial: input.confirmOfficial, actorUserId: ctx.user.id });
    }),

  /**
   * R5 / PR-11 (SEM-021) — ACEITE HUMANO da justificativa da contratação (a partir da sugestão revisada ou de texto
   * próprio). Só aqui a justificativa é persistida e o documento oficial é gerado, com autor humano.
   */
  acceptJustification: orgRoleProcedure("operator")
    .input(z.object({
      workspaceId: z.string().min(1),
      need: z.string().max(20000), publicInterest: z.string().max(20000), motivation: z.string().max(20000),
      legalFoundation: z.string().max(20000), benefits: z.string().max(20000), alternatives: z.string().max(20000),
      basedOnSuggestion: z.boolean(),
      confirmAccept: z.literal(true),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      await assertDirectInstructionWritable(orgId, input.workspaceId, "Aceite da justificativa da contratação");
      const { workspaceId, basedOnSuggestion, confirmAccept: _confirm, ...fields } = input;
      return acceptContractJustification({ workspaceId, organizationId: orgId, actorUserId: ctx.user.id, fields, basedOnSuggestion, correlationId: ctx.correlationId });
    }),

  /** R5 / PR-11 — justificativas PERSISTIDAS (fonte da hidratação dos formulários; leitura tenant). */
  getJustifications: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      const [contract, price, priceResearches] = await Promise.all([
        getContractJustification(input.workspaceId, orgId), getPriceJustification(input.workspaceId, orgId),
        // R9 / SEM-042 — pesquisas verificadas + valores CALCULADOS PELO SERVIDOR (o cliente só os exibe).
        listPriceResearchesForJustification(input.workspaceId, orgId),
      ]);
      // PROMPT 13 / 15.5 — situação do valor registrado para REUSO (vigente / declarado / suspenso com motivo / indisponível).
      const priceReuse = await evaluatePriceReferenceForReuse(input.workspaceId, orgId, price);
      return { contract, price, priceResearches, priceReuse };
    }),

  /**
   * R7 / PR-16 (SEM-020) — sem `documentId`: semeia o checklist. Com `documentId`+`status`: "pendente"/"validado"
   * (validar exige anexo REAL); "anexado" só via `attachRequiredDocument`. A referência do cliente é IGNORADA.
   */
  validateDocuments: orgRoleProcedure("operator")
    .input(z.object({ workspaceId: z.string().min(1), documentId: z.string().optional(), status: z.enum(DOC_STATUSES).optional(), documentReference: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      const documents = input.documentId && input.status
        ? await setRequiredDocumentStatus({ workspaceId: input.workspaceId, organizationId: orgId, documentId: input.documentId, status: input.status, actorUserId: ctx.user.id, correlationId: ctx.correlationId })
        : await seedRequiredDocuments({ workspaceId: input.workspaceId, organizationId: orgId, correlationId: ctx.correlationId, actorUserId: ctx.user.id });
      return { documents, pending: documents.filter(d => d.required && d.status === "pendente").length };
    }),

  /** R7 / PR-16 (SEM-020) — anexar = upload REAL (base64 → S3 pelo servidor, SHA-256). Nunca URL/referência do cliente. */
  attachRequiredDocument: orgRoleProcedure("operator")
    .input(z.object({
      workspaceId: z.string().min(1), documentId: z.string().min(1),
      fileName: z.string().min(1).max(255).regex(/^[^\\/]+$/, "Nome de arquivo inválido"),
      fileBase64: z.string().min(1).max(MAX_TASK_ATTACHMENT_BASE64_CHARS),
      mimeType: z.string().min(1).max(120),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      return attachRequiredDocument({
        workspaceId: input.workspaceId, organizationId: orgId, documentId: input.documentId, fileName: input.fileName,
        mimeType: input.mimeType, content: Buffer.from(input.fileBase64, "base64"), actorUserId: ctx.user.id, correlationId: ctx.correlationId,
      });
    }),

  /** PROMPT 13 — URL assinada (5 min) do anexo real do checklist; leitura tenant (qualquer membro que vê o processo). */
  getRequiredDocumentDownload: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1), documentId: z.string().min(1) }))
    .query(async ({ input, ctx }) => getRequiredDocumentDownload({ workspaceId: input.workspaceId, organizationId: ctx.organizationId!, documentId: input.documentId })),

  requestLegalOpinion: orgRoleProcedure("operator").use(requireModuleLicense("parecer_juridico"))
    .input(z.object({
      workspaceId: z.string().min(1), purpose: z.string().max(2000).optional(),
      documents: z.array(z.object({ documentId: z.string(), title: z.string().optional(), version: z.number().optional() })).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const ws = await requireWs(input.workspaceId, orgId);
      const { requestId, replayed } = await requestLegalOpinion({ workspaceId: ws.id, organizationId: orgId, requestedBy: ctx.user.id, documents: input.documents, purpose: input.purpose, correlationId: ctx.correlationId });
      // PROMPT 13 — a etapa só AVANÇA para Parecer Jurídico; nunca regride um processo já em Ratificação/Publicação/Contrato.
      if (!replayed && DIRECT_STAGE_ORDER.indexOf(ws.currentStage) < DIRECT_STAGE_ORDER.indexOf("LEGAL_OPINION")) {
        const moved = setDirectStage(ws, "LEGAL_OPINION");
        await updateDirectProcurementStage(ws.id, orgId, moved.currentStage, moved.status, moved.updatedAt);
      }
      return { requestId, replayed, status: "aguardando_parecer" as const };
    }),

  /** PROMPT 13 / Frente F — situação real do parecer desta contratação (leitura; viewer consulta). */
  getLegalOpinionTracking: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1) }))
    .query(async ({ input, ctx }) => getDirectLegalOpinionTracking(input.workspaceId, ctx.organizationId!)),

  /**
   * PROMPT 16 / LICIGOV-MODULAR — atendimento da exigência jurídica (parecer interno OU externo registrado OU dispensa fundamentada),
   * com o histórico dos registros externos. Leitura tenant (viewer consulta). Não depende da licença do Parecer Jurídico.
   */
  getLegalOpinionCompliance: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const r = await getDirectLegalOpinionCompliance(input.workspaceId, ctx.organizationId!);
      return {
        compliance: r.compliance, internalState: r.internal.state, internalLabel: r.internal.label,
        external: r.external, externalHistory: r.externalHistory,
        currentRevision: r.externalHistory.length ? r.externalHistory[r.externalHistory.length - 1].revision : 0,
      };
    }),

  /**
   * PROMPT 16 / LICIGOV-MODULAR — REGISTRO de parecer jurídico EXTERNO (arquivo anexado ou referência institucional) ou de DISPENSA
   * fundamentada da análise, no próprio módulo da Contratação Direta. Registro de ato externo (ledger append-only, CAS, idempotência):
   * não é parecer do sistema; autor informado ≠ quem registrou; sem assinatura nem conteúdo "verificados". Membership REAL exigida
   * (a projeção do admin de plataforma não registra ato do órgão). Dispensa ⇒ piso manager (mesmo piso de desligar a exigência).
   */
  recordExternalLegalOpinion: institutionalProcedure("operator")
    .input(z.object({
      workspaceId: z.string().min(1),
      outcome: z.enum(EXTERNAL_LEGAL_OUTCOMES),
      reference: z.string().max(500),
      authorName: z.string().max(255),
      authorRole: z.string().max(255).optional(),
      actDate: z.string().max(10),
      conclusion: z.enum(EXTERNAL_LEGAL_CONCLUSIONS).optional(),
      notes: z.string().max(4000).optional(),
      file: z.object({
        fileName: z.string().min(1).max(255).regex(/^[^\\/]+$/, "Nome de arquivo inválido"),
        fileBase64: z.string().min(1).max(MAX_TASK_ATTACHMENT_BASE64_CHARS),
        mimeType: z.string().min(1).max(120),
      }).optional(),
      expectedRevision: z.number().int().min(0),
      idempotencyKey: z.string().min(8).max(128),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      if (input.outcome === "analise_dispensada") assertInstitutionalRoleAtLeast(ctx, "manager", "directProcurement.recordExternalLegalOpinion:dispensa");
      return recordDirectExternalLegalOpinion({
        organizationId: orgId, workspaceId: input.workspaceId, outcome: input.outcome, reference: input.reference,
        authorName: input.authorName, authorRole: input.authorRole ?? null, actDate: input.actDate, conclusion: input.conclusion ?? null,
        notes: input.notes ?? null,
        file: input.file ? { fileName: input.file.fileName, mimeType: input.file.mimeType, content: Buffer.from(input.file.fileBase64, "base64") } : null,
        recordedByUserId: ctx.user.id, expectedRevision: input.expectedRevision, idempotencyKey: input.idempotencyKey, correlationId: ctx.correlationId,
      });
    }),

  /** PROMPT 16 — URL assinada (5 min) do arquivo de um registro de parecer externo deste processo (leitura tenant). */
  getExternalLegalOpinionDownload: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1), decisionId: z.string().min(1) }))
    .query(async ({ input, ctx }) => getDirectExternalLegalOpinionDownload({ organizationId: ctx.organizationId!, workspaceId: input.workspaceId, decisionId: input.decisionId })),

  getLegalOpinion: tenantProcedure
    // PROMPT 15.1 / Frente J — a leitura é DO WORKSPACE: a solicitação precisa ser desta contratação (origem contratacao_direta,
    // reference_process_id = workspace); outra contratação/domínio/órgão ⇒ NOT_FOUND neutro. A Caixa Institucional e o
    // procurador continuam lendo pela própria trilha (institutionalRequest.*), sem ACL paralela.
    .input(z.object({ workspaceId: z.string().min(1), requestId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const ws = await requireWs(input.workspaceId, orgId);
      return getLegalOpinionResult(input.requestId, orgId, ws.id);
    }),

  // NEW-005 — INSTITUTIONAL_DECISION: piso técnico manager+. NÃO define autoridade competente; quem decide
  // (decidedBy) × quem registra (recordedBy) e a segregação de funções são do PR-07 (semântica inalterada aqui).
  /**
   * R4 / PR-07 (SEM-004) — registro GOVERNADO da decisão de ratificação no ledger append-only
   * (`institutional_decisions`, 0312). Sem resultado padrão; autoridade DECLARADA (nome, cargo, data e referência do
   * ato) separada de quem registra (usuário autenticado); revisão com CAS (`expectedRevision`); nova decisão supera a
   * anterior explicitamente (histórico preservado); idempotência por chave (INV-11). manager+ continua sendo só o
   * PISO TÉCNICO de quem registra (NEW-005) — a competência jurídica da autoridade NÃO é validada pelo sistema
   * (R4.2 pendente ⇒ `authorityValidation = NOT_VALIDATED_POLICY_PENDING`).
   */
  ratify: institutionalProcedure("manager")
    .input(z.object({
      workspaceId: z.string().min(1),
      decision: z.enum(["ratificado", "nao_ratificado"]),
      decidedByName: z.string().max(255),
      decidedByRole: z.string().max(255),
      decidedAt: z.string().max(10),
      basisReference: z.string().max(500),
      justification: z.string().max(20000),
      evidence: z.array(z.string().max(2000)).max(50).optional(),
      expectedRevision: z.number().int().min(0),
      idempotencyKey: z.string().min(8).max(128),
    }))
    .mutation(async ({ input, ctx }) => {
      const result = await recordDirectProcurementRatification({
        organizationId: ctx.organizationId!, subjectType: "direct_procurement.ratification", subjectId: input.workspaceId,
        decisionType: "ratification", outcome: input.decision, decidedByName: input.decidedByName,
        decidedByRole: input.decidedByRole, decidedByUserId: null, decidedAt: input.decidedAt,
        basisReference: input.basisReference, reason: input.justification, evidence: input.evidence ?? [],
        recordedByUserId: ctx.user.id, expectedRevision: input.expectedRevision, idempotencyKey: input.idempotencyKey,
        correlationId: ctx.correlationId,
      });
      return { decision: result.decision, replayed: result.replayed };
    }),

  /**
   * C3 — DIVULGAÇÃO DECLARADA da contratação direta (registro de ato externo; o sistema não publica). manager+ como piso técnico (como a ratificação);
   * exige ratificação corrente "ratificado"; CAS por revisão + idempotência; nova divulgação supera a anterior. "Gerar documentos" não equivale a divulgar.
   */
  recordPublicity: institutionalProcedure("manager")
    .input(z.object({
      workspaceId: z.string().min(1), authorityName: z.string().max(255), authorityRole: z.string().max(255),
      reference: z.string().max(300), publishedOn: z.string().max(10), basisNote: z.string().max(2000).optional(),
      expectedRevision: z.number().int().min(0), idempotencyKey: z.string().min(8).max(128),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      const result = await recordDirectProcurementPublicity({
        organizationId: orgId, workspaceId: input.workspaceId, recordedByUserId: ctx.user.id, correlationId: ctx.correlationId,
        idempotencyKey: input.idempotencyKey, expectedRevision: input.expectedRevision, authorityName: input.authorityName, authorityRole: input.authorityRole,
        reference: input.reference, publishedOn: input.publishedOn, basisNote: input.basisNote, today: brasiliaDateIso(),
      });
      // Divulgação declarada gravada no ledger ⇒ ponteiro `publicado` (a leitura sempre revalida pelo ato). Replay não reescreve.
      if (!result.replayed) {
        const moved = markDirectPublicityDeclared(await requireWs(input.workspaceId, orgId));
        await updateDirectProcurementStage(moved.id, orgId, moved.currentStage, moved.status, moved.updatedAt);
      }
      return { decision: result.decision, replayed: result.replayed };
    }),

  /** C3 — divulgações declaradas (histórico append-only) e a vigente. Somente leitura, escopo do órgão. */
  getPublicity: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      const history = await listDecisions(orgId, "direct_procurement.publicity", input.workspaceId);
      return { history, current: history.length ? history[history.length - 1] : null, currentRevision: history.length ? history[history.length - 1].revision : 0 };
    }),

  /**
   * PROMPT 15.1 / Frente C — situação da INSTRUÇÃO derivada dos atos registrados (ledger + publicações + contratos registrados):
   * em elaboração / protegida (ratificada) / reaberta / histórica. A interface reflete o que o backend efetivamente aceita.
   */
  getInstructionGovernance: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      const [state, reopenings] = await Promise.all([
        getDirectInstructionState(orgId, input.workspaceId),
        listDecisions(orgId, "direct_procurement.instruction_reopening", input.workspaceId),
      ]);
      return {
        state, reopenings,
        currentReopeningRevision: reopenings.length ? reopenings[reopenings.length - 1].revision : 0,
      };
    }),

  /**
   * PROMPT 15.1 / Frente D — REABERTURA GOVERNADA da instrução ratificada (mesmo ledger de decisões; manager+ como piso técnico,
   * igual à ratificação). Exige justificativa e identificação do responsável; preserva parecer, ratificação, documentos e
   * histórico. Não é revogação, anulação, nova autorização nem retificação — atos jurídicos seguem seus fluxos próprios.
   */
  reopenInstruction: institutionalProcedure("manager")
    .input(z.object({
      workspaceId: z.string().min(1),
      decidedByName: z.string().max(255),
      decidedByRole: z.string().max(255),
      decidedAt: z.string().max(10),
      basisReference: z.string().max(500),
      justification: z.string().max(20000),
      evidence: z.array(z.string().max(2000)).max(50).optional(),
      expectedRevision: z.number().int().min(0),
      idempotencyKey: z.string().min(8).max(128),
    }))
    .mutation(async ({ input, ctx }) => {
      const result = await recordDirectInstructionReopening({
        organizationId: ctx.organizationId!, subjectId: input.workspaceId, decidedByName: input.decidedByName,
        decidedByRole: input.decidedByRole, decidedByUserId: null, decidedAt: input.decidedAt, basisReference: input.basisReference,
        reason: input.justification, evidence: input.evidence ?? [], recordedByUserId: ctx.user.id,
        expectedRevision: input.expectedRevision, idempotencyKey: input.idempotencyKey, correlationId: ctx.correlationId,
      });
      return { decision: result.decision, replayed: result.replayed };
    }),

  /** R4 / PR-07 — decisão de ratificação corrente + histórico (revisões superadas) + legado pré-0312 (somente leitura). */
  getRatificationDecision: tenantProcedure
    .input(z.object({ workspaceId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      const history = await listDecisions(orgId, "direct_procurement.ratification", input.workspaceId);
      const legacy = await getRatification(input.workspaceId, orgId);
      return {
        current: history.length ? history[history.length - 1] : null,
        history,
        legacyRatification: legacy ? { decision: legacy.decision, ratifiedAt: legacy.ratifiedAt, recordedBy: legacy.responsible } : null,
        currentRevision: history.length ? history[history.length - 1].revision : 0,
      };
    }),

  // NEW-005 — PUBLICATION: piso técnico manager+ (mesma ressalva do ratify: autoridade competente = PR-07).
  // SEM-060 — EFEITO REAL (rótulo da UI = efeito): gera as publicações E move o processo para a etapa PUBLICATION.
  publish: institutionalProcedure("manager")
    .input(z.object({
      workspaceId: z.string().min(1),
      /** R9 / SEM-064 — opt-in: extrato do contrato REGISTRADO e vinculado (sem contrato ⇒ recusa estável, zero escritas). */
      includeContractExtract: z.boolean().optional(),
      /** C3 — contrato escolhido quando há mais de um registrado (credenciamento). */
      contractId: z.string().min(1).max(40).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const ws = await requireWs(input.workspaceId, orgId);
      const { publications, contractExtract } = await generatePublications({
        workspaceId: ws.id, organizationId: orgId, correlationId: ctx.correlationId,
        includeContractExtract: input.includeContractExtract === true, contractId: input.contractId, actorUserId: ctx.user.id,
      });
      // As publicações JÁ estão gravadas (ato registrado): o ponteiro vai para a etapa PUBLICATION, mas o status NÃO passa a
      // `publicado` — gerar documentos não é divulgar (a divulgação é declarada em `recordPublicity`).
      const moved = markDirectPublicationsGenerated(ws);
      await updateDirectProcurementStage(ws.id, orgId, moved.currentStage, moved.status, moved.updatedAt);
      // SEM-060 — a resposta declara a transição efetiva (a UI e os testes não presumem a etapa).
      return { publications, contractExtract, stage: moved.currentStage };
    }),

  // NEW-005 — WORKFLOW_CONFIGURATION: muda exigências do fluxo (ex.: requiresLegalOpinion) ⇒ piso manager+.
  configureFlags: institutionalProcedure("manager")
    .input(z.object({ workspaceId: z.string().min(1), usesDFD: z.boolean().optional(), requiresPriceResearch: z.boolean().optional(), requiresProposalCollection: z.boolean().optional(), requiresLegalOpinion: z.boolean().optional() }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireWs(input.workspaceId, orgId);
      const { workspaceId: _workspaceId, ...flags } = input;
      // R9 / SEM-064 — a mudança de flags deixa EVENTO de timeline (antes → depois, ator humano, correlationId), na
      // mesma transação do UPDATE; desligar `requiresLegalOpinion` é destacado como decisão. Sem mudança ⇒ sem escrita.
      const result = await updateDirectWorkspaceFlagsWithEvent({
        workspaceId: input.workspaceId, organizationId: orgId, patch: flags,
        actor: timelineActor(ctx.user.id), correlationId: ctx.correlationId, describe: describeFlagChange,
        // PROMPT 15.1 (auditoria) — exigências do fluxo (parecer, pesquisa, propostas) mudam o gate da publicação: depois da
        // ratificação só com reabertura. A guarda relê o workspace já travado nesta transação (mesma linha, mesmo lock).
        assertChangeAllowed: (tx) => assertDirectInstructionWritableTx(tx, orgId, input.workspaceId, "Alteração das exigências do fluxo"),
      });
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Processo de contratação direta não encontrado nesta organização." });
      if (result.changed) {
        log.info("direct_flags_configured", {
          organizationId: orgId, workspaceId: input.workspaceId, actorUserId: ctx.user.id, correlationId: ctx.correlationId,
          legalOpinionRequiredBefore: result.before.requiresLegalOpinion, legalOpinionRequiredAfter: result.after.requiresLegalOpinion,
        });
      }
      const workspace = await requireWs(input.workspaceId, orgId);
      return { workspace, changed: result.changed };
    }),
});
