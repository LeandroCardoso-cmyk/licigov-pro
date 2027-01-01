/**
 * FASE 5 — Direct Procurement Service (Contratação Direta)
 *
 * Orquestra o ciclo de Dispensa/Inexigibilidade. REUTILIZA integralmente:
 * Price Research Workspace, Institutional Request Engine (→ Parecer Jurídico),
 * Timeline Engine, Multi-Copilot Orchestrator e Document Engine — nunca duplica
 * infraestrutura. Todo acesso ao Kernel via kernelAccessService. Degrada sem DB.
 *
 * Toda recomendação carrega reasoning, explainability, provenance, confidence e
 * pode ser rejeitada. Nenhuma funcionalidade de Future Evolution é implementada.
 */

import { TRPCError } from "@trpc/server";
import { brasiliaDateIso } from "../domain/brazilianDateTime";
import { assertDirectInstructionWritable, assertDirectInstructionWritableTx, getDirectInstructionState, runUnderDirectInstruction, runWithDirectInstructionLock, withRatificationStillApplicable } from "./directInstructionGuard";
import { DIRECT_INSTRUCTION_PROTECTED } from "../domain/directInstructionGovernance";
import { findHypothesis, hypothesesFor, planChecklistSync, type DirectLegalHypothesis } from "../domain/directLegalBasisCatalog";
import { resolveNormativeLimit, type NormativeLimit } from "./legalFrameworkAssistant";
import { lastDayOfWindow } from "../domain/legalReference/readiness";
import { getCurrentDecision, listDecisions } from "../db/institutionalDecisions";
import {
  DIRECT_LEGAL_RECORD_SUBJECT, assessExternalBinding, evaluateLegalOpinionCompliance, parseExternalLegalEvidence,
  type ExternalBindingCorrespondence, type ExternalLegalRecordView, type LegalOpinionCompliance,
} from "../domain/externalLegalOpinion";
import { listLegalOpinionRequestsForOrigin } from "../db/institutionalRequests";
import {
  ACTIVE_REQUEST_STATUSES, AUTHORIZATION_CHECKLIST_ITEM, DIRECT_LEGAL_OPINION_LABELS, directLegalOpinionState, type DirectLegalOpinionState,
  assessMaterialCorrespondence, contractItemsDigest, contractItemsDigestV2, directMaterialFingerprintSource, EVIDENCE_SNAPSHOT_PREFIX, MATERIAL_FP_DOCUMENT_ID, preparatoryContentDigest, MATERIAL_FP_VERSION, MATERIAL_FP_VERSION_CURRENT,
} from "../domain/directLegalOpinionTracking";
import type { InstitutionalDecision } from "../domain/institutionalDecision";
import { assertKernelAccess } from "./kernelAccessService";
import { generateOfficialDocument } from "./documentEngineService";
import { getLatestByOrigin } from "../db/officialDocuments";
import { formatCNPJ, validateCNPJ } from "./cnpjValidator";
import { orchestrateMultiCopilot } from "./workspaceOrchestratorService";
import { requestInstitutionalReview, readLegalOpinionForConsumer, type LegalOpinionReadResult } from "./institutionalRequestService";
import { FICTITIOUS_QUOTE_MARKER, type PriceResearchSource } from "../domain/priceResearch";
import { effectiveQuoteProvenance } from "../domain/quoteProvenance";
import { demonstrativePricesAllowed } from "./priceGovernanceService";
import {
  planDirectPriceImport, computeDirectPriceImportPayloadHash, computeDirectPriceImportContentHash, deriveDirectPriceImportId,
} from "../domain/directPriceImport";
import {
  PRICE_REFERENCE_METHODS, PRICE_METHOD_LABELS, PRICE_RESEARCH_REQUIRED, PRICE_RESEARCH_AMBIGUOUS, PRICE_RESEARCH_NOT_FOUND,
  PRICE_RESEARCH_INTEGRITY, PRICE_RESEARCH_INCONSISTENT, PRICE_RESEARCH_FICTITIOUS, PRICE_METHOD_REQUIRED, PRICE_REFERENCE_DIVERGES, PRICE_LINEAGE_NOT_ALLOWED,
  summarizePriceResearch, proposalMatchesServerValue, buildResearchLineage, encodeLineage, isLineageToken, describeLineage, splitLineage,
  type PriceReferenceMethod, type PriceResearchSummary, type PriceLineage,
} from "../domain/directPriceReference";
import { getGeneratedDocumentByKind, recordProcessEvent } from "../db/procurement";
import { listProcurementItems } from "../db/procurementItems";
import { timelineActor } from "../domain/timelineActor";
import { getDb } from "../db/connection";
import { resolveProcurementContext } from "./canonicalContextService";
import type { ProcurementExecutor } from "../db/procurement";
import {
  lockDirectWorkspaceForImport, findDirectPriceImport, insertDirectPriceImportTx, listDirectPriceImports, listDirectPriceImportItems,
} from "../db/directPriceImport";
import { checkIdempotency, saveIdempotencyResult, failIdempotencyKey } from "./idempotencyService";
// OPERATIONAL-READINESS-02 (Frente B) — envelope preventivo da sugestão de justificativa (mesmos mecanismos da AI-COST-ENFORCEMENT-01).
import {
  openCognitiveBudget, assertBudgetFeasible, isCognitiveBudgetRefusal,
  COGNITIVE_OPERATION_BUDGETS_USD, COGNITIVE_BUDGET_EXCEEDED, COGNITIVE_BUDGET_BREACHED,
} from "./cognitiveCostBudget";
import { plannedOutputCostFloorMicroUsd } from "./aiExecutionEngine";
import { COPILOT_TASK } from "./copilotReasoningService";
import { type DirectProcurementWorkspace } from "../domain/directProcurementWorkspace";
import type { CopilotType } from "../domain/institutionalCopilot";
import {
  JUSTIFICATION_RESPONSE_SCHEMA, JustificationSuggestionContractError, parseJustificationSuggestionOutput,
  justificationRetrievalQuery, justificationTaskInstructions, flagUndeclaredFacts, removeRejectedReferences, canonicalizeCitationsForValidation,
  formatReais, type JustificationProcessFacts,
} from "../domain/directProcurementJustificationSuggestion";
import { getAuthoringLegalIndex } from "./authoring/authoringCorpus";
import { validateCitedLegalReferences } from "./authoring/legalReferenceValidationService";
import { deriveCopilotAnalysisState, type CopilotAnalysisSummary } from "@shared/copilotAnalysis";
import {
  createContractJustification, createPriceJustification,
  createGeneratedPublication, createRequiredDocument,
  type PublicationKind,
} from "../domain/directProcurementJustifications";
import {
  getDirectProcurementWorkspace, upsertContractJustification, upsertPriceJustification,
  insertGeneratedPublication, insertRequiredDocument, listRequiredDocuments, getDirectProcedure,
  getContractJustification, getPriceJustification, listLinkedContractsForDirect, listProposalCollections,
  getRequiredDocument, updateRequiredDocumentStatus, updateRequiredDocumentRequired, recordRequiredDocumentAttachment, type RequiredDocumentRow,
} from "../db/directProcurement";
import { createHash } from "crypto";
import { compensateStoredObject, evidenceDownloadUrl, storeEvidenceFile } from "./evidenceStorageService";
import { CONTRACT_ACTIVATION_SUBJECT } from "../domain/contractLifecycle";
import { isAllowedTaskAttachmentMime, sanitizeAttachmentFileName, validateTaskAttachment } from "../domain/taskAttachmentPolicy";
import {
  REQUIRED_DOCUMENT_MESSAGES, planRequiredDocumentStatusChange, requiredDocumentStorageKey, checklistPublicationGate, isServerIssuedReference,
  CHECKLIST_NOT_CONFIGURED,
  type RequiredDocumentStatus,
} from "../domain/requiredDocumentEvidence";

const DOMAIN = "contratacao_direta" as const;
const COPILOT_LABEL: Record<string, string> = { juridico: "jurídico", planejamento: "planejamento", tr_intelligence: "termo de referência", pesquisa_precos: "pesquisa de preços", contratos: "contratos" };

export interface Recommendation {
  readonly reasoning: string;
  readonly explainability: string;
  readonly provenance: string;
  /** GOV-018/019 — estado veraz da análise + cobertura de evidências (sem percentual sintético de "confiança"). */
  readonly analysis: CopilotAnalysisSummary;
  /** Citações normativas REAIS recuperadas do corpus oficial. */
  readonly sources: readonly string[];
  /** Fatos que a IA indicou como necessários e não informados no processo. */
  readonly pendingFacts: readonly string[];
  readonly rejectable: true;
}

/** Prompt 12 (IA-026) — uma execução cognitiva estruturada para a sugestão de justificativa. */
const JUSTIFICATION_COPILOTS: CopilotType[] = ["agente_contratacao"];
export const JUSTIFICATION_MAX_OUTPUT_TOKENS = 4096;
/** OPERATIONAL-READINESS-02 — operação de idempotência do COMANDO (a sugestão não persiste nada; o replay devolve a mesma sugestão). */
export const DIRECT_JUSTIFICATION_SUGGEST_OP = "direct.justification.suggest";

async function requireWorkspace(id: string, orgId: number): Promise<DirectProcurementWorkspace> {
  const ws = await getDirectProcurementWorkspace(id, orgId);
  // PROMPT 13 — NOT_FOUND (antes Error genérico ⇒ INTERNAL_SERVER_ERROR em leituras de outro órgão).
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Processo de contratação direta não encontrado nesta organização." });
  return ws;
}

// ─── Pesquisa de Preços (REUTILIZA o Price Research Workspace) ─────────────────

/** Operação registrada na idempotência (escopo do hash de payload). */
export const DIRECT_PRICE_IMPORT_OP = "directProcurement.importPriceResearch";

export interface DirectPriceImportResult {
  /** Mantido por compatibilidade com o cliente (= importId). */
  readonly researchId: string;
  readonly importId: string;
  readonly itemCount: number;
  readonly contentHash: string;
  readonly source: string;
  /** true ⇒ o MESMO conteúdo já havia sido importado neste workspace: convergiu, nada foi escrito. */
  readonly deduplicated: boolean;
  /** true ⇒ resposta da idempotência (mesma chave + mesmo payload), sem reexecução. */
  readonly replayed: boolean;
}

function isDuplicateEntry(err: unknown): boolean {
  for (let e: unknown = err, i = 0; e && typeof e === "object" && i < 4; e = (e as { cause?: unknown }).cause, i++) {
    if ((e as { code?: string }).code === "ER_DUP_ENTRY") return true;
  }
  return false;
}

function reviveImport(raw: unknown): Omit<DirectPriceImportResult, "replayed"> {
  const v = (typeof raw === "string" ? JSON.parse(raw) : raw) as Omit<DirectPriceImportResult, "replayed">;
  return { researchId: v.researchId, importId: v.importId, itemCount: v.itemCount, contentHash: v.contentHash, source: v.source, deduplicated: v.deduplicated };
}

/**
 * R2 / PR-04A — LEG-014 / FCC-01 — Importação GOVERNADA de pesquisa de preços na Contratação Direta.
 *
 * Contrato:
 *   - identidade EXPLÍCITA por importação (importId = f(org, workspace, contentHash)); cotações com ids
 *     escopados à importação — nunca reaproveita/sobrescreve a pesquisa ou as cotações de outra importação;
 *   - idempotência (reuso de checkIdempotency/saveIdempotencyResult/failIdempotencyKey): mesma chave +
 *     mesmo payload ⇒ converge (mesmo resultado persistido, `replayed`); mesma chave + payload diferente ⇒
 *     CONFLICT; chave em processamento ⇒ CONFLICT;
 *   - dedup governada: mesmo conteúdo (contentHash) sob NOVA chave ⇒ converge para a importação existente
 *     (`deduplicated: true`), sem escrita nem evento; conteúdo diferente ⇒ coexiste;
 *   - transação LOCAL e determinística (lock do workspace + pesquisa + cotações + evento de timeline +
 *     conclusão da chave). Nada de IA, rede, storage, e-mail ou webhook;
 *   - linhagem: fonte, importId, contentHash, correlationId e ator (evento `process_timeline` com
 *     actor = usuário autenticado, refId = importId; chave de idempotência por (org, usuário));
 *   - tenant fail-closed: workspace revalidado por (id, org) sob lock; ausente ⇒ NOT_FOUND neutro;
 *   - FAIL-CLOSED sem DB (escrita autoritativa — nunca sucesso simulado).
 */
export async function importDirectPriceResearch(params: {
  workspaceId: string;
  organizationId: number;
  source: PriceResearchSource;
  text: string;
  idempotencyKey: string;
  actorUserId: number;
  correlationId: string;
}): Promise<DirectPriceImportResult> {
  const plan = planDirectPriceImport({
    workspaceId: params.workspaceId, organizationId: params.organizationId, source: params.source,
    text: params.text, correlationId: params.correlationId,
  });
  if (plan.items.length === 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Nenhuma cotação reconhecida no conteúdo informado (use: descrição;qtd;un;valor[;fornecedor])." });
  }
  if (plan.blocking.length > 0) {
    // M8-PRICE-IMPORT-001: leitura ambígua ⇒ nada gravado (nunca itens/cotações por presunção).
    throw new TRPCError({ code: "BAD_REQUEST", message: `Pesquisa de preços ambígua — nada foi importado. ${plan.blocking.slice(0, 5).map((b) => b.message).join(" ")}`.slice(0, 900) });
  }
  const payloadHash = computeDirectPriceImportPayloadHash({
    operation: DIRECT_PRICE_IMPORT_OP, organizationId: params.organizationId, workspaceId: params.workspaceId,
    source: params.source, contentHash: plan.contentHash,
  });

  const db = await getDb();
  if (!db) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Persistência indisponível — importação recusada (nada salvo)." });
  }

  const check = await checkIdempotency(params.idempotencyKey, params.actorUserId, params.organizationId, DIRECT_PRICE_IMPORT_OP, payloadHash);
  if (check.status === "completed") {
    if (check.payloadMismatch) {
      throw new TRPCError({ code: "CONFLICT", message: "Idempotency-Key reutilizada com conteúdo diferente — importação recusada." });
    }
    return { ...reviveImport(check.response), replayed: true };
  }
  if (check.status === "processing") {
    throw new TRPCError({ code: "CONFLICT", message: "Uma importação idêntica já está em processamento para esta chave — aguarde a conclusão." });
  }

  const key = { key: params.idempotencyKey, user: params.actorUserId, org: params.organizationId };
  const dedupResult = (existing: { importId: string; itemCount: number; source: string }): Omit<DirectPriceImportResult, "replayed"> => ({
    researchId: existing.importId, importId: existing.importId, itemCount: existing.itemCount,
    contentHash: plan.contentHash, source: existing.source, deduplicated: true,
  });

  const runTx = async (): Promise<Omit<DirectPriceImportResult, "replayed">> => {
    let result!: Omit<DirectPriceImportResult, "replayed">;
    await db.transaction(async (tx) => {
      if (!(await lockDirectWorkspaceForImport(tx, params.workspaceId, params.organizationId))) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Processo de contratação direta não encontrado nesta organização." });
      }
      const existing = await findDirectPriceImport(tx, plan.importId, params.organizationId, params.workspaceId);
      if (existing) {
        // Dedup governada: mesmo conteúdo já importado — converge, sem escrita/evento (nada mudou).
        result = dedupResult(existing);
      } else {
        // PROMPT 15.1 — nova importação é fato material: recusada com a instrução protegida (o workspace já está travado).
        await assertDirectInstructionWritableTx(tx as unknown as ProcurementExecutor, params.organizationId, params.workspaceId, "Importação de pesquisa de preços");
        await insertDirectPriceImportTx(tx, plan.research, plan.items);
        await recordProcessEvent({
          organizationId: params.organizationId, processId: params.workspaceId, eventType: "change",
          actor: String(params.actorUserId),
          summary: `Pesquisa de preços importada (${params.source}): ${plan.items.length} cotação(ões). importId=${plan.importId} contentHash=${plan.contentHash}`,
          refId: plan.importId, correlationId: params.correlationId.slice(0, 64),
          // evento SINGLETON por importação (id derivado do importId — nunca duplica)
          idempotencyKey: `direct_price_import:${plan.importId}`,
        }, tx);
        result = {
          researchId: plan.importId, importId: plan.importId, itemCount: plan.items.length,
          contentHash: plan.contentHash, source: params.source, deduplicated: false,
        };
      }
      await saveIdempotencyResult(key.key, key.user, key.org, result, tx);
    });
    return result;
  };

  try {
    try {
      return { ...(await runTx()), replayed: false };
    } catch (err) {
      // Corrida estrutural (mesmo conteúdo, outra chave, commit simultâneo): a PK recusou o 2º INSERT e a
      // transação fez rollback. Reexecuta UMA vez: agora a importação existe ⇒ converge (dedup).
      if (!isDuplicateEntry(err)) throw err;
      return { ...(await runTx()), replayed: false };
    }
  } catch (err) {
    await failIdempotencyKey(key.key, key.user, key.org).catch(() => {});
    throw err;
  }
}

// ─── Justificativa da Contratação (copilotos = SUGESTÃO; registro = aceite humano) ─────

/** R5 / PR-11 (SEM-021) — texto mínimo exigido nos campos centrais do registro. */
const MIN_JUSTIFICATION_CHARS = 10;
export const JUSTIFICATION_FIELDS_REQUIRED = "JUSTIFICATION_FIELDS_REQUIRED";
export const HUMAN_ACCEPTANCE_REQUIRED = "HUMAN_APPROVAL_REQUIRED";

export interface ContractJustificationSuggestion {
  readonly need: string; readonly publicInterest: string; readonly motivation: string;
  readonly legalFoundation: string; readonly benefits: string; readonly alternatives: string;
}

/**
 * R5 / PR-11 (SEM-021) — os copilotos produzem SÓ uma SUGESTÃO: nada é persistido como justificativa e nenhum
 * documento oficial é gerado aqui (antes: upsert sobre a justificativa existente + documento oficial com autor
 * "multi_copilot", sem aceite). A timeline registra apenas que uma sugestão foi gerada (sem conteúdo).
 *
 * Prompt 12 (GOV-017..020, IA-024..026) — a sugestão é a RESPOSTA EFETIVA da IA, estruturada e validada:
 *  - contexto = fatos DECLARADOS do processo + base normativa REAL (corpus oficial) + conhecimento institucional do
 *    próprio órgão (KG); nenhuma evidência fictícia;
 *  - UMA execução cognitiva (copiloto Agente de Contratação, structured output) em vez de três execuções livres cujas
 *    respostas eram descartadas — o Jurídico é coberto pela base normativa recuperada e pela validação das citações;
 *  - output fora do contrato, falha ou indisponibilidade da IA ⇒ `suggestion: null` e estado explícito (nada vai ao
 *    formulário); citações inexistentes no corpus são removidas; nº de processo/valor não declarado ⇒ [REVISAR];
 *  - sem percentual de "confiança": o estado da análise e a cobertura de evidências são informados como são.
 */
/**
 * RH-01 (GOV-053/054/055, IA-044/045/048) — contexto adicional da sugestão: parâmetro normativo do fundamento (resolvido
 * no conjunto governado na data de hoje), itens/quantitativos e pesquisa registrados (com a natureza das cotações) e
 * propostas declaradas. Só dados do próprio processo/tenant; nada é inventado quando ausente.
 */
async function justificationContextFacts(
  ws: DirectProcurementWorkspace, organizationId: number, lineage: PriceLineage | null,
  proposals: Awaited<ReturnType<typeof listProposalCollections>>,
): Promise<Pick<JustificationProcessFacts, "normativeParameters" | "items" | "priceResearch" | "proposals">> {
  const hypothesis = findHypothesis(ws.procurementType, ws.legalBasis);
  const normativeParameters = hypothesis?.canonicalLocator
    ? [await resolveNormativeLimit(hypothesis.canonicalLocator, todayIso())].map((l) => ({
        status: l.status, text: describeNormativeLimit(l), valueCents: l.status === "verificado" ? l.valueCents : null,
      }))
    : [];
  const { verified } = await loadGovernedPriceResearches(ws.id, organizationId).catch(() => ({ verified: [] as GovernedPriceResearch[] }));
  const research = (lineage?.kind === "pesquisa" ? verified.find((r) => r.researchId === lineage.researchId) : undefined)
    ?? (verified.length === 1 ? verified[0] : undefined);
  let priceResearch: JustificationProcessFacts["priceResearch"] = null;
  let items: JustificationProcessFacts["items"] = [];
  if (research) {
    if (research.summary.ok) {
      const sm = research.summary.summary;
      items = sm.items.map((i) => ({ description: i.description, quantity: i.quantity, unit: i.unit }));
      priceResearch = {
        nature: sm.demonstrativeQuoteCount > 0 ? "demonstrativa" : "oficial", quoteCount: sm.quoteCount, itemCount: sm.itemCount,
        totals: sm.demonstrativeQuoteCount > 0 || sm.quoteCount > 0 ? { ...sm.values } : null,
        detail: sm.excludedFictitiousQuoteCount > 0 ? `${sm.excludedFictitiousQuoteCount} cotação(ões) fictícia(s) excluída(s) do cálculo` : "",
      };
    } else {
      priceResearch = { nature: "sem_valor_oficial", quoteCount: research.quoteCount, itemCount: 0, totals: null, detail: research.summary.detail };
    }
  }
  return {
    normativeParameters, items, priceResearch,
    proposals: proposals.map((p) => ({ supplierName: p.supplierName, value: Number(p.proposalValue) > 0 ? Number(p.proposalValue) : null })),
  };
}

export async function generateContractJustification(params: {
  workspaceId: string;
  organizationId: number;
  correlationId: string;
  /** R9 / SEM-076 — quem pediu a sugestão (ator da timeline). */
  actorUserId?: number;
  /**
   * OPERATIONAL-READINESS-02 — chave idempotente do COMANDO (exigida pela API). Mesma chave + mesmos fatos ⇒ a sugestão já produzida é
   * devolvida sem nova execução cognitiva; fatos diferentes ⇒ CONFLICT; em andamento ⇒ CONFLICT; falha ⇒ a chave é liberada (retomada).
   */
  idempotencyKey?: string;
  invoke?: (prompt: string) => Promise<string>;
}): Promise<{ suggestion: ContractJustificationSuggestion | null; justification: Awaited<ReturnType<typeof getContractJustification>>; recommendation: Recommendation; replayed?: boolean }> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  assertKernelAccess(DOMAIN, "institutional_rag");
  assertKernelAccess(DOMAIN, "copilot_infrastructure");

  // IA-025 — dados contextuais JÁ disponíveis do processo (declarados/registrados), sempre do próprio tenant.
  const [price, proposals] = await Promise.all([
    getPriceJustification(ws.id, params.organizationId),
    listProposalCollections(ws.id, params.organizationId),
  ]);
  // PROMPT 13 / 15.5 — o valor histórico só chega à IA se AINDA for válido (linhagem reavaliada com a proveniência atual).
  const priceReuse = await evaluatePriceReferenceForReuse(ws.id, params.organizationId, price);
  const facts: JustificationProcessFacts = {
    processNumber: ws.processNumber, object: ws.object, procurementType: ws.procurementType,
    procedureType: ws.procedureType, legalBasis: ws.legalBasis ?? "",
    referenceValue: priceReuse.value,
    referenceValueOrigin: priceReuse.status === "vigente" ? "pesquisa de preços registrada (revalidada)" : priceReuse.status === "declarada" ? priceReuse.origin : null,
    proposalCount: proposals.length,
    referenceValueSuspendedReason: priceReuse.status === "suspensa" ? `${priceReuse.reason}` : null,
    ...(await justificationContextFacts(ws, params.organizationId, price?.lineage ?? null, proposals)),
  };

  // ── Idempotência do comando (mecanismo existente `idempotency_keys`; nenhuma infraestrutura nova) ──────────────────────
  const replayKey = params.idempotencyKey && params.actorUserId && params.actorUserId > 0
    ? { key: params.idempotencyKey, user: params.actorUserId, org: params.organizationId } : null;
  if (replayKey) {
    const payloadHash = createHash("sha256").update(JSON.stringify({
      op: DIRECT_JUSTIFICATION_SUGGEST_OP, org: params.organizationId, ws: ws.id, facts,
    })).digest("hex");
    const check = await checkIdempotency(replayKey.key, replayKey.user, replayKey.org, DIRECT_JUSTIFICATION_SUGGEST_OP, payloadHash);
    if (check.status === "completed") {
      if (check.payloadMismatch) throw new TRPCError({ code: "CONFLICT", message: "Chave de sugestão reutilizada com dados do processo diferentes — gere uma nova sugestão." });
      const cached = check.response as { suggestion: ContractJustificationSuggestion | null; recommendation: Recommendation };
      return { suggestion: cached.suggestion, recommendation: cached.recommendation, justification: await getContractJustification(ws.id, params.organizationId), replayed: true };
    }
    if (check.status === "processing") throw new TRPCError({ code: "CONFLICT", message: "Uma sugestão de justificativa já está em processamento para esta solicitação — aguarde a conclusão." });
  }
  const releaseKey = async (): Promise<void> => { if (replayKey) await failIdempotencyKey(replayKey.key, replayKey.user, replayKey.org).catch(() => undefined); };

  try {
  // ── Envelope financeiro PREVENTIVO (só no pipeline oficial; o seam `invoke` de teste não chama provider pago) ─────────
  const costBudget = params.invoke ? undefined : openCognitiveBudget({
    tenantId: params.organizationId, operation: "direct_justification_suggestion",
    correlationId: params.correlationId, limitUsd: COGNITIVE_OPERATION_BUDGETS_USD.direct_justification_suggestion,
  });
  if (costBudget) {
    try {
      assertBudgetFeasible(costBudget, plannedOutputCostFloorMicroUsd(JUSTIFICATION_COPILOTS.map((c) => COPILOT_TASK[c]), JUSTIFICATION_MAX_OUTPUT_TOKENS), "direct_justification_suggestion");
    } catch (err) {
      if (isCognitiveBudgetRefusal(err)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Sugestão não iniciada: ${err.message}. Nenhuma chamada de IA foi feita.` });
      throw err;
    }
  }

  const orchestration = await orchestrateMultiCopilot({
    organizationId: params.organizationId,
    request: justificationRetrievalQuery(facts),
    instructions: justificationTaskInstructions(facts),
    copilotTypes: JUSTIFICATION_COPILOTS,
    correlationId: params.correlationId,
    invoke: params.invoke,
    responseSchema: JUSTIFICATION_RESPONSE_SCHEMA,
    maxOutputTokens: JUSTIFICATION_MAX_OUTPUT_TOKENS,
    actorUserId: params.actorUserId,
    costBudget,
  });
  // Recusa do orçamento (reserva antes da chamada) ou teto violado: o orquestrador converte em `failed`; aqui vira recusa explícita.
  if (costBudget && (costBudget.refusals.length > 0 || costBudget.breached)) {
    const code = costBudget.refusals[0]?.code ?? (costBudget.breached ? COGNITIVE_BUDGET_BREACHED : COGNITIVE_BUDGET_EXCEEDED);
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Sugestão não gerada: ${code} — orçamento de IA da operação insuficiente ou teto violado; nada foi registrado.` });
  }

  const analysis = orchestration.consolidated.analysis;
  const run = orchestration.perCopilot[0];
  let suggestion: ContractJustificationSuggestion | null = null;
  let pendingFacts: string[] = [];
  let rationale = "";
  let contractIssue: string | null = null;
  let removedReferences = 0;
  let flaggedFacts = 0;
  if (run && run.execution.status === "completed") {
    try {
      const out = parseJustificationSuggestionOutput(run.execution.responseText);
      const index = getAuthoringLegalIndex();
      const clean = (text: string): string => {
        // Valida POR SENTENÇA: o validador do corpus reconhece uma referência por trecho; num parágrafo com várias
        // citações, as seguintes escapariam da conferência.
        // A sentença é conferida na forma canônica ("Lei Federal", "de 1º de abril de 2021", número sem ano) para que
        // uma citação correta não seja removida nem uma falsa escape por variação de escrita.
        const rejected = text.split(/(?<=;)\s+|(?<=[\p{L}\d)\]]\.)\s+(?=\p{Lu})/u)
          .flatMap((sentence) => validateCitedLegalReferences(index, canonicalizeCitationsForValidation(sentence, index.diplomas.keys())).rejected);
        removedReferences += rejected.length;
        const flagged = flagUndeclaredFacts(removeRejectedReferences(text, rejected), facts);
        flaggedFacts += flagged.flagged;
        return flagged.text.trim();
      };
      suggestion = {
        need: clean(out.need), publicInterest: clean(out.publicInterest), motivation: clean(out.motivation),
        legalFoundation: clean(out.legalFoundation), benefits: clean(out.benefits), alternatives: clean(out.alternatives),
      };
      pendingFacts = out.pendingFacts.map((p) => p.trim()).filter(Boolean);
      rationale = clean(out.rationale);
    } catch (err) {
      // Fail-closed: resposta fora do contrato NUNCA vira sugestão no formulário.
      contractIssue = err instanceof JustificationSuggestionContractError ? "formato" : "processamento";
      console.warn(`[direct-justification] resposta da IA rejeitada tenant=${params.organizationId} correlationId=${params.correlationId} motivo=${contractIssue}`);
    }
  }

  const sources = [...new Set(orchestration.consolidated.legalBasis)].slice(0, 6);
  const reasoning = suggestion
    ? (rationale || "Sugestão estruturada pela IA a partir dos dados declarados do processo e da base normativa recuperada.")
    : contractIssue
      ? "A IA respondeu fora do formato esperado; a resposta foi descartada e nenhuma sugestão foi produzida. Tente novamente ou redija a justificativa."
      : "A análise da IA não foi concluída (falha ou indisponibilidade); nenhuma sugestão foi produzida. Redija a justificativa ou tente novamente.";
  const explainability = [
    sources.length > 0 ? `Fontes oficiais recuperadas: ${sources.join("; ")}.` : "Nenhum trecho de fonte oficial recuperado.",
    analysis.evidence.institutional > 0 ? `${analysis.evidence.institutional} evidência(s) do conhecimento institucional do órgão.` : "Nenhuma evidência institucional do órgão foi encontrada (sem histórico recuperado).",
    removedReferences > 0 ? `${removedReferences} citação(ões) não localizada(s) no corpus oficial foram removidas.` : "",
    flaggedFacts > 0 ? `${flaggedFacts} número(s)/valor(es) não declarados no processo ou divergentes do parâmetro legal verificado foram marcados [REVISAR].` : "",
    ...(facts.normativeParameters ?? []).map((n) => `Parâmetro legal de valor: ${n.text}.`),
  ].filter(Boolean).join(" ");
  const effectiveAnalysis: CopilotAnalysisSummary = contractIssue
    ? { ...analysis, state: deriveCopilotAnalysisState({ requested: analysis.copilotsRequested, completed: 0, evidence: analysis.evidence }), copilotsCompleted: 0, copilotsFailed: analysis.copilotsRequested }
    : analysis;

  await recordProcessEvent({
    organizationId: params.organizationId, processId: ws.id, eventType: "recommendation",
    actor: timelineActor(params.actorUserId),
    summary: suggestion
      ? "Sugestão de justificativa gerada pela IA (não aceita; nada foi registrado)."
      : "Sugestão de justificativa solicitada, sem análise concluída da IA (nada foi registrado).",
    refId: ws.id, correlationId: params.correlationId,
  });
  const recommendation: Recommendation = {
      reasoning,
      explainability,
      // RH-01 / UX-188 — origem em linguagem administrativa (antes "copilotos:juridico,… · fontes: …").
      provenance: `Dados registrados neste processo${sources.length > 0 ? ", trechos do acervo normativo oficial" : ""}${analysis.evidence.institutional > 0 ? " e conhecimento institucional do próprio órgão" : ""}; parâmetros legais de valor do conjunto de referência governado. Assistentes consultados: ${orchestration.selectedCopilots.map((c) => COPILOT_LABEL[c] ?? c).join(", ")}.`,
      analysis: effectiveAnalysis,
      sources,
      pendingFacts,
      rejectable: true,
  };
  // Só uma sugestão efetivamente produzida é fixada na chave; sem sugestão (falha/indisponibilidade) a chave é liberada para retomada.
  if (replayKey) {
    if (suggestion) await saveIdempotencyResult(replayKey.key, replayKey.user, replayKey.org, { suggestion, recommendation });
    else await releaseKey();
  }
  return { suggestion, justification: await getContractJustification(ws.id, params.organizationId), recommendation };
  } catch (err) {
    await releaseKey();
    throw err;
  }
}

/**
 * R5 / PR-11 (SEM-021) — ACEITE HUMANO: a pessoa revisa (sugestão ou texto próprio) e registra a justificativa. Só
 * então a justificativa é persistida e o documento oficial é gerado, com o autor humano. Campos centrais em branco ⇒
 * recusa antes de qualquer escrita (salvar vazio nunca sobrescreve).
 */
export async function acceptContractJustification(params: {
  workspaceId: string;
  organizationId: number;
  actorUserId: number;
  fields: ContractJustificationSuggestion;
  basedOnSuggestion: boolean;
  correlationId: string;
}): Promise<{ justification: Awaited<ReturnType<typeof upsertContractJustification>> }> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  const f = Object.fromEntries(Object.entries(params.fields).map(([k, v]) => [k, String(v ?? "").trim()])) as unknown as ContractJustificationSuggestion;
  const missing = (["need", "motivation", "legalFoundation"] as const).filter((k) => f[k].length < MIN_JUSTIFICATION_CHARS);
  if (missing.length) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Preencha necessidade, motivação e fundamento (mín. ${MIN_JUSTIFICATION_CHARS} caracteres cada) antes de registrar; nada foi gravado (${JUSTIFICATION_FIELDS_REQUIRED}).` });
  }
  const draft = createContractJustification({
    organizationId: params.organizationId, workspaceId: ws.id, ...f, correlationId: params.correlationId,
  });
  // PROMPT 15.2 / Frente D — justificativa (motivação/fundamento) é fato MATERIAL: sob a guarda transacional da instrução.
  const justification = await runUnderDirectInstruction(params.organizationId, ws.id, "Aceite da justificativa da contratação", params.correlationId, async (tx) => {
  const saved = await upsertContractJustification(draft, tx);
  await generateOfficialDocument({
    organizationId: params.organizationId, businessDomain: DOMAIN, documentType: "justificativa_contratacao",
    origin: ws.id, title: `Justificativa da Contratação — ${ws.processNumber}`,
    content: `# Justificativa da Contratação\n\n## Necessidade\n${f.need}\n\n## Interesse público\n${f.publicInterest || "—"}\n\n## Motivação\n${f.motivation}\n\n## Fundamento\n${f.legalFoundation}\n\n## Benefícios\n${f.benefits || "—"}\n\n## Alternativas\n${f.alternatives || "—"}`,
    author: String(params.actorUserId), correlationId: params.correlationId,
    metadata: { acceptedBy: params.actorUserId, basedOnSuggestion: params.basedOnSuggestion },
  }, tx as never);
  await recordProcessEvent({
    organizationId: params.organizationId, processId: ws.id, eventType: "decision",
    actor: String(params.actorUserId), summary: `Justificativa da contratação registrada pelo servidor${params.basedOnSuggestion ? " (a partir de sugestão revisada)" : ""}.`, refId: draft.id, correlationId: params.correlationId,
  }, tx);
  return saved;
  });
  return { justification };
}

// ─── Justificativa do Preço ───────────────────────────────────────────────────

/** Pesquisa governada (PR-04A) verificada e resumida pelo servidor — fonte do valor de referência. */
export interface GovernedPriceResearch {
  readonly researchId: string;
  readonly contentHash: string;
  readonly importedAt: string;
  readonly importSource: string;
  readonly quoteCount: number;
  readonly summary: ReturnType<typeof summarizePriceResearch>;
}

/**
 * R9 / SEM-042 — pesquisas de preço GOVERNADAS do workspace (tenant-scoped), cada uma VERIFICADA: o contentHash é
 * recomputado das cotações persistidas e o id tem de ser o derivado dele (`deriveDirectPriceImportId`) — linhas
 * legadas ou alteradas não passam. `integrityFailed` lista ids que existem mas não verificam (recusa explícita).
 */
async function loadGovernedPriceResearches(workspaceId: string, organizationId: number): Promise<{ verified: GovernedPriceResearch[]; integrityFailed: string[] }> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Persistência indisponível — pesquisa de preços não verificada (nada salvo)." });
  const imports = await listDirectPriceImports(db, organizationId, workspaceId);
  const verified: GovernedPriceResearch[] = [];
  const integrityFailed: string[] = [];
  let demonstrativeAllowed: boolean | null = null;
  for (const imp of imports) {
    const items = await listDirectPriceImportItems(db, imp.importId, organizationId);
    const contentHash = computeDirectPriceImportContentHash(items);
    const governed = deriveDirectPriceImportId(organizationId, workspaceId, contentHash) === imp.importId && items.length === imp.itemCount;
    if (!governed) { integrityFailed.push(imp.importId); continue; }
    // M8 (política de 20/10/2026): cotação fictícia é excluída do valor de referência (salvo homologação sintética
    // autorizada no backend). A proveniência NÃO entra no contentHash: a identidade da importação não muda.
    const fictitious = items.map((it) => effectiveQuoteProvenance({
      stored: it.provenanceKind, supplierName: it.supplier, legacyMarker: it.observations.includes(FICTITIOUS_QUOTE_MARKER),
      legacyNotes: it.observations.split(FICTITIOUS_QUOTE_MARKER).join(" "),
    }) === "ficticia");
    if (fictitious.some(Boolean) && demonstrativeAllowed === null) demonstrativeAllowed = await demonstrativePricesAllowed(organizationId);
    const rows = items.map((it, i) => ({ ...it, fictitious: fictitious[i] && demonstrativeAllowed !== true, demonstrative: fictitious[i] && demonstrativeAllowed === true }));
    verified.push({ researchId: imp.importId, contentHash, importedAt: imp.createdAt, importSource: imp.source, quoteCount: items.length, summary: summarizePriceResearch(rows) });
  }
  return { verified, integrityFailed };
}

/** Leitura para o formulário: pesquisas verificadas + estatísticas CALCULADAS PELO SERVIDOR (nada vem do cliente). */
export async function listPriceResearchesForJustification(workspaceId: string, organizationId: number): Promise<Array<{
  researchId: string; contentHash: string; importedAt: string; importSource: string; quoteCount: number;
  consistent: boolean; inconsistencyDetail: string | null; itemCount: number; minQuotesPerItem: number;
  values: PriceResearchSummary["values"] | null;
  /** M8 — cotações fictícias excluídas do cálculo (0 = nenhuma). */
  excludedFictitiousQuoteCount: number;
}>> {
  const { verified } = await loadGovernedPriceResearches(workspaceId, organizationId);
  return verified.map((r) => r.summary.ok
    ? { researchId: r.researchId, contentHash: r.contentHash, importedAt: r.importedAt, importSource: r.importSource, quoteCount: r.quoteCount, consistent: true, inconsistencyDetail: null, itemCount: r.summary.summary.itemCount, minQuotesPerItem: r.summary.summary.minQuotesPerItem, values: r.summary.summary.values, excludedFictitiousQuoteCount: r.summary.summary.excludedFictitiousQuoteCount }
    : { researchId: r.researchId, contentHash: r.contentHash, importedAt: r.importedAt, importSource: r.importSource, quoteCount: r.quoteCount, consistent: false, inconsistencyDetail: r.summary.detail, itemCount: 0, minQuotesPerItem: 0, values: null, excludedFictitiousQuoteCount: 0 });
}

/**
 * M8 (política de 20/10/2026) — a Ratificação reaproveita o valor da Justificativa de Preço registrada. Antes de publicar,
 * a pesquisa da LINHAGEM é recalculada com a proveniência ATUAL: se o valor não se sustenta (só fictícias, ou o valor
 * mudaria por exclusão de cotação fictícia — ex.: justificativa legada anterior à política), a publicação é recusada e a
 * justificativa precisa ser registrada de novo. Justificativa declarada/sem linhagem de pesquisa não é afetada.
 */
/**
 * PROMPT 13 / 15.5 — situação ATUAL da referência de preço registrada, para qualquer REAPROVEITAMENTO (IA, minutas, publicação).
 * Fonte única: a pesquisa da LINHAGEM é recalculada com a proveniência atual das cotações (fictícias excluídas). O registro
 * histórico NUNCA é alterado; só se decide se ele ainda pode ser usado como preço VIGENTE.
 *  - `vigente`: linhagem de pesquisa íntegra e valor ainda sustentado;
 *  - `declarada`: valor declarado pelo servidor (manual/documento) — natureza declarada, não verificada pelo sistema;
 *  - `suspensa`: valor histórico que deixou de se sustentar (pesquisa só fictícia, valor alterado pela exclusão de fictícias,
 *    ou pesquisa de origem não localizada/íntegra) — não reaproveitar como preço vigente;
 *  - `indisponivel`: não há referência registrada (nunca R$ 0,00).
 */
export type PriceReferenceReuse =
  | { readonly status: "vigente"; readonly value: number; readonly origin: "pesquisa" }
  | { readonly status: "declarada"; readonly value: number; readonly origin: string }
  | { readonly status: "suspensa"; readonly value: null; readonly historicalValue: number; readonly reason: string; readonly code: "FICTITIOUS" | "VALUE_CHANGED" | "SOURCE_MISSING" }
  | { readonly status: "indisponivel"; readonly value: null; readonly reason: string };

export async function evaluatePriceReferenceForReuse(
  workspaceId: string, organizationId: number,
  price: { referenceValue: number; source: string; documentReferences?: readonly string[] | null; lineage?: PriceLineage | null } | null | undefined,
): Promise<PriceReferenceReuse> {
  if (!price || !(Number(price.referenceValue) > 0)) return { status: "indisponivel", value: null, reason: "Nenhuma justificativa de preço registrada." };
  // A leitura do banco (`getPriceJustification`) já separa a linhagem do token reservado; referências cruas ainda o contêm.
  const lineage = price.lineage ?? splitLineage(price.documentReferences ?? []).lineage;
  if (!lineage || lineage.kind !== "pesquisa") {
    // Auditoria P13 — valor declarado com base em DOCUMENTO do checklist: se o arquivo foi substituído depois (hash atual ≠
    // hash registrado), o documento que sustentava o valor não é mais o mesmo ⇒ suspenso até nova justificativa.
    const evidence = (price.documentReferences ?? []).filter((r) => r.startsWith(PRICE_EVIDENCE_PREFIX))
      .map((r) => r.slice(PRICE_EVIDENCE_PREFIX.length).split(":")).filter((x) => x.length === 2);
    if (evidence.length > 0) {
      const checklist = await listRequiredDocuments(workspaceId, organizationId);
      const changed = evidence.filter(([id, hash]) => checklist.find((d) => d.id === id)?.contentHash !== hash);
      if (changed.length > 0) {
        return { status: "suspensa", value: null, historicalValue: Number(price.referenceValue), code: "SOURCE_MISSING", reason: "o documento que fundamentava o valor declarado foi substituído ou removido do checklist depois da justificativa." };
      }
    }
    const origin = price.source === "documento" ? "valor declarado com base em documento anexado"
      : price.source === "pesquisa" ? "valor registrado sem linhagem verificável (registro anterior à rastreabilidade)" : "valor declarado pelo servidor";
    return { status: "declarada", value: Number(price.referenceValue), origin };
  }
  const { verified } = await loadGovernedPriceResearches(workspaceId, organizationId);
  const research = verified.find((r) => r.researchId === lineage.researchId);
  const historicalValue = Number(price.referenceValue);
  if (!research) {
    return { status: "suspensa", value: null, historicalValue, code: "SOURCE_MISSING", reason: "a pesquisa de preços que fundamentava o valor não foi localizada ou não passou na verificação de integridade." };
  }
  if (!research.summary.ok) {
    if (research.summary.code === PRICE_RESEARCH_FICTITIOUS) {
      return { status: "suspensa", value: null, historicalValue, code: "FICTITIOUS", reason: `a pesquisa que fundamentava o valor não sustenta valor oficial (${research.summary.detail}).` };
    }
    return { status: "suspensa", value: null, historicalValue, code: "SOURCE_MISSING", reason: `a pesquisa de origem está inconsistente (${research.summary.detail}).` };
  }
  const current = research.summary.summary.values[lineage.method];
  if (!proposalMatchesServerValue(current, lineage.computedValue)) {
    return { status: "suspensa", value: null, historicalValue, code: "VALUE_CHANGED", reason: `o valor registrado (R$ ${lineage.computedValue.toFixed(2)}) não corresponde mais à pesquisa com a proveniência atual das cotações (R$ ${current.toFixed(2)}; cotações fictícias são excluídas).` };
  }
  return { status: "vigente", value: historicalValue, origin: "pesquisa" };
}

/**
 * M8 (política de 20/10/2026) — a Ratificação reaproveita o valor da Justificativa de Preço registrada. Antes de publicar,
 * a pesquisa da LINHAGEM é recalculada com a proveniência ATUAL: se o valor não se sustenta (só fictícias, ou o valor
 * mudaria por exclusão de cotação fictícia — ex.: justificativa legada anterior à política), a publicação é recusada e a
 * justificativa precisa ser registrada de novo. Justificativa declarada/sem linhagem de pesquisa não é afetada.
 * PROMPT 13 — mesma avaliação de `evaluatePriceReferenceForReuse` (fonte única); comportamento da publicação preservado.
 */
export async function assertPriceLineageStillEligible(workspaceId: string, organizationId: number, refs: readonly string[]): Promise<void> {
  const { lineage } = splitLineage(refs);
  if (!lineage || lineage.kind !== "pesquisa") return;
  const r = await evaluatePriceReferenceForReuse(workspaceId, organizationId, { referenceValue: lineage.computedValue, source: "pesquisa", documentReferences: refs });
  if (r.status !== "suspensa" || r.code === "SOURCE_MISSING") return; // integridade/ausência já tratadas no registro
  throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Publicação bloqueada: ${r.reason.charAt(0).toUpperCase()}${r.reason.slice(1)} Registre novamente a justificativa de preço; nada foi publicado (${PRICE_RESEARCH_FICTITIOUS}).` });
}

const refuse = (code: "BAD_REQUEST" | "PRECONDITION_FAILED" | "NOT_FOUND", message: string, token: string): never => {
  throw new TRPCError({ code, message: `${message} Nada foi gravado (${token}).` });
};

/**
 * R9 / SEM-042 — justificativa do PREÇO com LINHAGEM. Contrato:
 *   - source "pesquisa": o valor de referência é CALCULADO PELO SERVIDOR a partir das cotações da importação governada
 *     (PR-04A) pelo método ESCOLHIDO pela pessoa (sem método padrão); o valor do cliente é só uma PROPOSTA — se divergir
 *     do valor do servidor ⇒ recusa. Registra a linhagem (id da pesquisa, contentHash, versão do hash, nº de cotações,
 *     método, valor calculado). Sem pesquisa / ambígua / adulterada / inconsistente ⇒ recusa (zero escritas);
 *   - source "manual"/"documento": o valor é DECLARADO pela pessoa e registrado como tal (sem pesquisa vinculada; o
 *     sistema não o verifica). `researchId`/`method` não se aplicam;
 *   - nenhuma "confiança"/"Baseado na Pesquisa…" fixa: só fatos verificáveis. Sem IA neste caminho.
 * Toda recusa ocorre ANTES de qualquer escrita; escrita = justificativa + documento oficial + evento (ator humano).
 */
export const PRICE_EVIDENCE_REQUIRED = "PRICE_EVIDENCE_REQUIRED";
const PRICE_EVIDENCE_PREFIX = "evidencia-checklist:";

export async function generatePriceJustification(params: {
  workspaceId: string;
  organizationId: number;
  source: "pesquisa" | "manual" | "documento";
  justification?: string;
  /** Proposta do cliente. Para "pesquisa" é só comparada com o valor do servidor; para os demais é o valor DECLARADO. */
  referenceValue?: number;
  researchId?: string;
  /** Método escolhido pela pessoa (obrigatório para "pesquisa"). */
  method?: PriceReferenceMethod;
  documentReferences?: string[];
  correlationId: string;
  /** R5 / PR-11 — aceite humano explícito do registro oficial. */
  confirmOfficial?: boolean;
  actorUserId?: number;
}): Promise<{ priceJustification: Awaited<ReturnType<typeof upsertPriceJustification>>; lineage: PriceLineage }> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  assertKernelAccess(DOMAIN, "institutional_rag");
  // R5 / PR-11 (SEM-022) — formulário vazio nunca sobrescreve nem emite documento oficial.
  if ((params.justification ?? "").trim().length < MIN_JUSTIFICATION_CHARS) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Informe a fundamentação (mín. ${MIN_JUSTIFICATION_CHARS} caracteres); nada foi gravado (${JUSTIFICATION_FIELDS_REQUIRED}).` });
  }
  if (params.source !== "pesquisa" && !(Number(params.referenceValue) > 0)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Informe um valor de referência maior que zero; nada foi gravado (${JUSTIFICATION_FIELDS_REQUIRED}).` });
  }
  if (params.confirmOfficial !== true) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Confirme explicitamente que esta é a justificativa de preço institucional antes de registrá-la; nada foi gravado (${HUMAN_ACCEPTANCE_REQUIRED}).` });
  }
  // A linhagem só é emitida pelo servidor: o cliente não pode forjar o token reservado nas referências documentais.
  if ((params.documentReferences ?? []).some((r) => isLineageToken(r) || r.startsWith(PRICE_EVIDENCE_PREFIX))) {
    return refuse("BAD_REQUEST", "Referência documental inválida (prefixo reservado ao sistema).", PRICE_LINEAGE_NOT_ALLOWED);
  }
  if (params.source !== "pesquisa" && (params.researchId || params.method)) {
    return refuse("BAD_REQUEST", "Pesquisa e método só se aplicam à justificativa baseada em pesquisa de preços.", PRICE_LINEAGE_NOT_ALLOWED);
  }

  // PROMPT 13 / Frente C — fonte "documento": o valor DECLARADO tem de apontar evidência REAL anexada ao checklist deste processo
  // (antes era idêntica à "manual"). As referências são ids de itens do checklist; persistidas com o hash do arquivo (lineage).
  let documentRefs = params.documentReferences ?? [];
  let evidenceLines: string[] = [];
  if (params.source === "documento") {
    if (documentRefs.length === 0) {
      return refuse("BAD_REQUEST", "Selecione ao menos um documento anexado no checklist que fundamente o valor (ex.: proposta, nota fiscal, contrato anterior).", PRICE_EVIDENCE_REQUIRED);
    }
    const checklist = await listRequiredDocuments(ws.id, params.organizationId);
    const picked = [...new Set(documentRefs)].map((id) => checklist.find((d) => d.id === id));
    if (picked.some((d) => !d || !d.contentHash || !isServerIssuedReference(d.documentReference, ws.id))) {
      return refuse("BAD_REQUEST", "Referência documental inválida: use somente documentos com arquivo anexado ao checklist deste processo.", PRICE_EVIDENCE_REQUIRED);
    }
    documentRefs = picked.map((d) => `${PRICE_EVIDENCE_PREFIX}${d!.id}:${d!.contentHash}`);
    evidenceLines = picked.map((d) => `- ${d!.name}: ${d!.fileName ?? "arquivo"} (sha256 ${d!.contentHash.slice(0, 12)}…)`);
  }

  let lineage: PriceLineage;
  let referenceValue: number;
  let researchId = "";
  if (params.source === "pesquisa") {
    if (!params.method || !PRICE_REFERENCE_METHODS.includes(params.method)) {
      return refuse("BAD_REQUEST", `Escolha o método de cálculo do valor de referência (${PRICE_REFERENCE_METHODS.map((m) => PRICE_METHOD_LABELS[m]).join(", ")}); o sistema não define um método padrão.`, PRICE_METHOD_REQUIRED);
    }
    const { verified, integrityFailed } = await loadGovernedPriceResearches(ws.id, params.organizationId);
    let research: GovernedPriceResearch | undefined;
    if (params.researchId) {
      research = verified.find((r) => r.researchId === params.researchId);
      if (!research) {
        if (integrityFailed.includes(params.researchId)) return refuse("PRECONDITION_FAILED", "A pesquisa de preços informada não confere com as cotações persistidas (integridade).", PRICE_RESEARCH_INTEGRITY);
        return refuse("NOT_FOUND", "Pesquisa de preços não encontrada neste processo.", PRICE_RESEARCH_NOT_FOUND);
      }
    } else if (verified.length === 0) {
      return refuse("PRECONDITION_FAILED", "Importe a pesquisa de preços deste processo antes de justificar o preço por pesquisa.", PRICE_RESEARCH_REQUIRED);
    } else if (verified.length > 1) {
      return refuse("PRECONDITION_FAILED", "Há mais de uma pesquisa de preços neste processo; informe qual delas fundamenta o preço.", PRICE_RESEARCH_AMBIGUOUS);
    } else {
      research = verified[0];
    }
    if (!research.summary.ok) {
      if (research.summary.code === PRICE_RESEARCH_FICTITIOUS) {
        return refuse("PRECONDITION_FAILED", `A pesquisa de preços não fundamenta um valor de referência oficial: ${research.summary.detail}. Importe cotações reais ou registre uma justificativa manual.`, PRICE_RESEARCH_FICTITIOUS);
      }
      return refuse("PRECONDITION_FAILED", `A pesquisa de preços não permite calcular um valor (${research.summary.detail}).`, PRICE_RESEARCH_INCONSISTENT);
    }
    const serverValue = research.summary.summary.values[params.method];
    const proposed = params.referenceValue === undefined || params.referenceValue === null ? null : Number(params.referenceValue);
    if (proposed !== null && !proposalMatchesServerValue(proposed, serverValue)) {
      return refuse("PRECONDITION_FAILED", `O valor informado (R$ ${proposed.toFixed(2)}) difere do valor calculado pelo sistema a partir da pesquisa (${PRICE_METHOD_LABELS[params.method]}: R$ ${serverValue.toFixed(2)}). Para um valor diferente, registre-o como justificativa manual.`, PRICE_REFERENCE_DIVERGES);
    }
    lineage = buildResearchLineage({
      researchId: research.researchId, contentHash: research.contentHash, importedAt: research.importedAt, importSource: research.importSource,
      summary: research.summary.summary, method: params.method, proposedValue: proposed,
    });
    referenceValue = serverValue;
    researchId = research.researchId;
  } else {
    referenceValue = Number(params.referenceValue);
    lineage = { kind: "declarado", declaredValue: referenceValue, declaredByUserId: params.actorUserId ?? null };
  }

  const draft = createPriceJustification({
    organizationId: params.organizationId, workspaceId: ws.id, source: params.source,
    justification: params.justification, referenceValue, researchId,
    documentReferences: [encodeLineage(lineage), ...documentRefs], correlationId: params.correlationId,
  });
  // PROMPT 15.2 / Frente D — preço e sua justificativa são fatos MATERIAIS: sob a guarda transacional da instrução.
  const priceJustification = await runUnderDirectInstruction(params.organizationId, ws.id, "Registro da justificativa de preço", params.correlationId, async (tx) => {
  const saved = await upsertPriceJustification(draft, tx);

  // V1 — projeta a justificativa de PREÇO no Document Engine (pipeline ÚNICO), fiel aos dados
  // EFETIVAMENTE persistidos (fonte, valor de referência, linhagem, texto). Não cria decisão jurídica autônoma
  // nem inventa informação ausente — apenas materializa o que foi registrado.
  const sourceLabel = draft.source === "pesquisa" ? "Pesquisa de Preços"
    : draft.source === "documento" ? "Documento de referência" : "Registro do servidor";
  await generateOfficialDocument({
    organizationId: params.organizationId, businessDomain: DOMAIN, documentType: "justificativa_preco",
    origin: ws.id, title: `Justificativa de Preço — ${ws.processNumber}`,
    content: `# Justificativa de Preço\nProcesso: ${ws.processNumber} · Objeto: ${ws.object}\nFonte: ${sourceLabel}\nValor de referência: R$ ${draft.referenceValue.toFixed(2)}\n\n## Origem do valor\n${describeLineage(lineage)}${evidenceLines.length ? `\n\n## Documentos de referência\n${evidenceLines.join("\n")}` : ""}\n\n## Fundamentação\n${draft.justification || "—"}\n\n> Documento gerado a partir dos dados persistidos. Revisão obrigatória pelo servidor competente.`,
    author: params.actorUserId ? String(params.actorUserId) : "sistema", correlationId: params.correlationId,
    metadata: {
      source: draft.source, referenceValue: draft.referenceValue, researchId: researchId || null, acceptedBy: params.actorUserId ?? null,
      lineage: lineage.kind === "pesquisa"
        ? { kind: lineage.kind, contentHash: lineage.contentHash, hashVersion: lineage.hashVersion, quoteCount: lineage.quoteCount, method: lineage.method, computedValue: lineage.computedValue }
        : { kind: lineage.kind },
    },
  }, tx as never);

  await recordProcessEvent({
    organizationId: params.organizationId, processId: ws.id, eventType: "change",
    actor: timelineActor(params.actorUserId), summary: `Justificativa do preço registrada (${params.source}). ${describeLineage(lineage)}`, refId: draft.id, correlationId: params.correlationId,
  }, tx);
  return saved;
  });
  return { priceJustification, lineage };
}

// ─── Documentação Obrigatória (checklist dinâmico) ────────────────────────────

/** Semeia o checklist dinâmico conforme modalidade/fundamento (idempotente). */
export async function seedRequiredDocuments(params: {
  workspaceId: string;
  organizationId: number;
  correlationId: string;
  actorUserId?: number;
}): Promise<RequiredDocumentRow[]> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  return syncContextualChecklist(ws, params.organizationId, params.correlationId, params.actorUserId ?? null);
}

/**
 * PROMPT 13 / Frente E — checklist CONTEXTUAL (art. 72 + requisitos da hipótese legal: ex. art. 74, III, f ⇒ notória
 * especialização, profissionais, inviabilidade de competição, conteúdo programático…). Sincronização ADITIVA e idempotente:
 * só acrescenta itens ausentes (ids determinísticos por nome); nunca remove, renomeia nem altera itens existentes, anexos ou
 * validações (processos em andamento preservados). Sem hipótese reconhecida ⇒ checklist base do tipo.
 */
/** Chave do evento singleton da geração inicial do checklist (C6). */
export const CHECKLIST_INITIAL_EVENT_KEY = "direct-checklist-initial";

export async function syncContextualChecklist(
  ws: { id: string; procurementType: "dispensa" | "inexigibilidade"; legalBasis?: string | null }, organizationId: number, correlationId: string, actorUserId: number | null,
): Promise<RequiredDocumentRow[]> {
  // PROMPT 16 / J3 — o fundamento é RELIDO (o chamador pode ter um objeto anterior a um `selectLegalBasis` concorrente).
  const fresh = await getDirectProcurementWorkspace(ws.id, organizationId);
  const legalBasis = fresh ? fresh.legalBasis ?? "" : ws.legalBasis ?? "";
  const existing = await listRequiredDocuments(ws.id, organizationId);
  const plan = planChecklistSync(existing, ws.procurementType, legalBasis);
  if (!plan.add.length && !plan.makeOptional.length && !plan.makeRequired.length) return existing;
  let index = existing.length;
  for (const name of plan.add) {
    await insertRequiredDocument(createRequiredDocument({ organizationId, workspaceId: ws.id, name, index: index++, correlationId }));
  }
  const byName = new Map(existing.map((d) => [d.name, d]));
  for (const name of plan.makeRequired) await updateRequiredDocumentRequired(byName.get(name)!.id, ws.id, organizationId, true);
  // PROMPT 16 / J3 — acrescentar ou voltar a exigir é complementação (só torna a instrução mais exigente). REBAIXAR uma exigência
  // a opcional enfraquece a base da decisão: só com a instrução EDITÁVEL, decidido sob a MESMA trava da ratificação/reabertura.
  // Instrução protegida ⇒ a exigência fica como está (nada é rebaixado em silêncio) e a timeline registra o adiamento.
  let deferredOptional: string[] = [];
  if (plan.makeOptional.length) {
    await runWithDirectInstructionLock(organizationId, ws.id, correlationId, async (tx, requireWritable) => {
      try { requireWritable("Rebaixamento de exigência do checklist"); } catch { deferredOptional = plan.makeOptional; return; }
      for (const name of plan.makeOptional) await updateRequiredDocumentRequired(byName.get(name)!.id, ws.id, organizationId, false, tx);
    });
  }
  const demoted = plan.makeOptional.filter((n) => !deferredOptional.includes(n));
  // OPERATIONAL-READINESS-02 (C6) — a 1ª geração determinística do checklist passa a ser rastreável. Evento SINGLETON (chave estável
  // por processo ⇒ id determinístico + insert-or-ignore): replay ou duas 1ªs sincronizações concorrentes produzem EXATAMENTE um evento.
  // Só nasce quando os requisitos são efetivamente criados agora (nenhum evento histórico é simulado para checklists já existentes).
  if (existing.length === 0 && plan.add.length > 0) {
    await recordProcessEvent({
      organizationId, processId: ws.id, eventType: "change", actor: actorUserId ? String(actorUserId) : "sistema",
      summary: `Checklist inicial gerado para o fundamento ${legalBasis || "informado"}: ${plan.add.length} requisito(s) (${plan.add.join("; ")}).`,
      refId: ws.id, correlationId, idempotencyKey: CHECKLIST_INITIAL_EVENT_KEY,
    });
  }
  // Só o adiamento (nada mudou) não gera evento a cada sincronização: a timeline registra mudanças efetivas.
  if (existing.length > 0 && (plan.add.length || demoted.length || plan.makeRequired.length)) {
    const parts = [
      plan.add.length ? `${plan.add.length} requisito(s) acrescentado(s) (${plan.add.join("; ")})` : "",
      demoted.length ? `${demoted.length} requisito(s) que não se aplicam a este fundamento passaram a opcionais, preservados com eventual anexo (${demoted.join("; ")})` : "",
      deferredOptional.length ? `${deferredOptional.length} requisito(s) continuam exigidos porque a instrução está protegida pela ratificação; reabra a instrução para ajustá-los (${deferredOptional.join("; ")})` : "",
      plan.makeRequired.length ? `${plan.makeRequired.length} requisito(s) voltaram a ser exigidos (${plan.makeRequired.join("; ")})` : "",
    ].filter(Boolean);
    await recordProcessEvent({
      organizationId, processId: ws.id, eventType: "change", actor: actorUserId ? String(actorUserId) : "sistema",
      summary: `Checklist atualizado para o fundamento ${legalBasis || "informado"}: ${parts.join("; ")}.`,
      refId: ws.id, correlationId,
    });
  }
  return listRequiredDocuments(ws.id, organizationId);
}

/**
 * PROMPT 13 / Frente B — orientação do enquadramento: hipóteses do tipo, a hipótese reconhecida no fundamento persistido,
 * alertas e, para dispensa por valor, conferência informativa com o LIMITE GOVERNADO vigente (conjunto de referência). Nunca
 * declara que os requisitos foram atendidos; limite indisponível ⇒ informado como tal (nunca valor hardcoded).
 */
export async function getLegalBasisGuidance(workspaceId: string, organizationId: number, asOfDate: string = todayIso()): Promise<{
  hypotheses: DirectLegalHypothesis[]; selected: DirectLegalHypothesis | null;
  /** RH-01 — parâmetro normativo (limite) resolvido no conjunto governado na data de referência; null sem limite aplicável. */
  normativeLimit: NormativeLimit | null;
  limitCheck: { status: "dentro" | "acima" | "sem_limite" | "indisponivel" | "sem_valor"; message: string } | null;
}> {
  const ws = await requireWorkspace(workspaceId, organizationId);
  const selected = findHypothesis(ws.procurementType, ws.legalBasis);
  let limitCheck: { status: "dentro" | "acima" | "sem_limite" | "indisponivel" | "sem_valor"; message: string } | null = null;
  let normativeLimit: NormativeLimit | null = null;
  if (selected?.canonicalLocator) {
    normativeLimit = await resolveNormativeLimit(selected.canonicalLocator, asOfDate);
    const reuse = await evaluatePriceReferenceForReuse(ws.id, organizationId, await getPriceJustification(ws.id, organizationId));
    limitCheck = compareWithNormativeLimit(normativeLimit, reuse.value);
  }
  return { hypotheses: hypothesesFor(ws.procurementType), selected, normativeLimit, limitCheck };
}

/** Data de referência normativa: calendário de Brasília (não UTC) — ver `brasiliaDateIso`. */
const todayIso = (): string => brasiliaDateIso();

/** Texto do parâmetro normativo verificado: valor, dispositivo, ato de origem, vigência e data de referência. */
export function describeNormativeLimit(l: NormativeLimit): string {
  if (l.status === "verificado") {
    return `${formatReais(l.valueCents / 100)} — limite de ${l.display} vigente em ${formatIsoDate(l.asOfDate)} (${l.sourceIdentifier}; vigência desde ${formatIsoDate(l.effectiveFrom)}${l.effectiveTo ? ` até ${formatIsoDate(lastDayOfWindow(l.effectiveTo))}` : ""})`;
  }
  if (l.status === "sem_limite") return `${l.display}: sem limite de valor aplicável`;
  return `limite legal vigente em ${formatIsoDate(l.asOfDate)} NÃO VERIFICADO (${l.reason})`;
}
const formatIsoDate = (d: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);

/** Conferência INFORMATIVA de um valor FACTUAL (referência registrada) contra o parâmetro NORMATIVO verificado. */
export function compareWithNormativeLimit(l: NormativeLimit, value: number | null): { status: "dentro" | "acima" | "sem_limite" | "indisponivel" | "sem_valor"; message: string } {
  if (l.status === "indisponivel") return { status: "indisponivel", message: `Limite legal não verificado: ${l.reason}. Confira o valor atualizado (art. 182) na fonte oficial antes de enquadrar — o sistema não presume um valor.` };
  if (l.status === "sem_limite") return { status: "sem_limite", message: `${l.display}: sem limite de valor aplicável.` };
  const limitText = describeNormativeLimit(l);
  if (value === null) return { status: "sem_valor", message: `Parâmetro normativo: ${limitText}. Sem valor de referência válido registrado: a conferência será feita após a justificativa de preço.` };
  const cents = Math.round(value * 100);
  // Art. 75, I e II: "valores INFERIORES a" — igualdade não enquadra (mesma regra de `assessArt75Value`).
  return cents >= l.valueCents
    ? { status: "acima", message: `Valor de referência registrado (${formatReais(value)}) não é inferior ao limite: ${limitText}.` }
    : { status: "dentro", message: `Valor de referência registrado (${formatReais(value)}) inferior ao limite: ${limitText}. Falta conferir o somatório do exercício (art. 75, § 1º).` };
}

/**
 * R7 / PR-16 (SEM-020) — muda o status de um item do checklist SEM upload. "anexado" só via
 * `attachRequiredDocument` (upload real); "validado" exige evidência real (chave emitida pelo servidor + hash).
 * A referência nunca vem do cliente.
 */
export async function setRequiredDocumentStatus(params: {
  workspaceId: string; organizationId: number; documentId: string; status: RequiredDocumentStatus; actorUserId: number; correlationId: string;
}): Promise<RequiredDocumentRow[]> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  const doc = await getRequiredDocument(params.documentId, ws.id, params.organizationId);
  if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Documento do checklist não encontrado neste processo." });
  // PROMPT 13 / Frente J — o item "Autorização da autoridade competente" só é VALIDADO com a decisão da autoridade registrada
  // ("ratificado", manager+ com membership real): anexar a evidência do ato é operacional; validá-lo não pode ser um clique
  // de operador sem ato registrado.
  if (params.status === "validado" && doc.name === AUTHORIZATION_CHECKLIST_ITEM) {
    const decision = await getCurrentDecision(null, params.organizationId, "direct_procurement.ratification", ws.id);
    if (!decision || decision.outcome !== "ratificado") {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: `A autorização só pode ser validada depois do registro da decisão da autoridade competente (Autorização/Ratificação) com resultado "ratificado". Nada foi alterado (${AUTHORIZATION_DECISION_REQUIRED}).` });
    }
    // PROMPT 15.1 — ratificação REABERTA não se aplica à instrução atual: a validação exige nova decisão da autoridade.
    if (!(await getDirectInstructionState(params.organizationId, ws.id))?.ratificationApplies) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: `A instrução foi reaberta depois da ratificação: a autorização só pode ser validada após nova decisão da autoridade competente. Nada foi alterado (${AUTHORIZATION_DECISION_REQUIRED}).` });
    }
  }
  const plan = planRequiredDocumentStatusChange(doc, ws.id, params.status);
  if (!plan.ok) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${REQUIRED_DOCUMENT_MESSAGES[plan.code]} (${plan.code})` });
  }
  // PROMPT 15.2 / Frente H — RETIRAR a validação de uma evidência altera a base material da decisão: só com a instrução editável
  // (sob a guarda transacional). Validar (inclusive a evidência do próprio ato, depois da ratificação) é complementação legítima.
  // Decidido sobre a linha RELIDA SOB TRAVA (auditoria P15.2): uma validação concorrente não escapa da guarda.
  await runWithDirectInstructionLock(params.organizationId, ws.id, params.correlationId, async (tx, requireWritable) => {
    const locked = tx ? await getRequiredDocument(doc.id, ws.id, params.organizationId, tx) : doc;
    if (!locked) throw new TRPCError({ code: "NOT_FOUND", message: "Documento do checklist não encontrado neste processo." });
    if (locked.status === "validado" && plan.next !== "validado") requireWritable("Retirada da validação de documento obrigatório");
    await updateRequiredDocumentStatus(doc.id, ws.id, params.organizationId, plan.next, params.actorUserId, tx);
  });
  await recordProcessEvent({
    organizationId: params.organizationId, processId: ws.id, eventType: "change", actor: String(params.actorUserId),
    summary: `Documento obrigatório "${doc.name}" ${plan.next === "validado" ? "validado" : "pendenciado"}.`, refId: doc.id, correlationId: params.correlationId,
  });
  return listRequiredDocuments(ws.id, params.organizationId);
}

/**
 * R7 / PR-16 (SEM-020) — ANEXAR = upload REAL: valida MIME/magic-bytes/tamanho (mesma política dos anexos de tarefa),
 * grava no S3 com chave `contratacao_direta/{workspace}/{ts}-{arquivo}`, registra SHA-256/tamanho/MIME/autor. Falha de
 * persistência ⇒ compensação (remove o objeto). Cross-tenant/workspace ⇒ NOT_FOUND antes de qualquer upload.
 */
export async function attachRequiredDocument(params: {
  workspaceId: string; organizationId: number; documentId: string; fileName: string; mimeType: string; content: Buffer;
  actorUserId: number; correlationId: string;
}): Promise<{ document: RequiredDocumentRow; contentHash: string }> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  const doc = await getRequiredDocument(params.documentId, ws.id, params.organizationId);
  if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Documento do checklist não encontrado neste processo." });
  if (!isAllowedTaskAttachmentMime(params.mimeType)) throw new TRPCError({ code: "BAD_REQUEST", message: "Tipo de arquivo não permitido." });
  const validation = validateTaskAttachment(params.content, params.mimeType);
  if (!validation.valid) throw new TRPCError({ code: "BAD_REQUEST", message: validation.reason ?? "Arquivo inválido." });

  // PROMPT 15.2 / Frente H — primeiro anexo = COMPLEMENTAÇÃO (permitida mesmo com a instrução protegida: nova evidência, datada
  // agora). SUBSTITUIR um anexo existente troca a evidência que pode ter fundamentado a decisão: exige instrução editável
  // (recusa antes do upload; revalidada sob a guarda transacional no registro).
  const replacing = !!doc.contentHash;
  if (replacing) await assertDirectInstructionWritable(params.organizationId, ws.id, "Substituição de evidência de documento obrigatório");
  const contentHash = createHash("sha256").update(params.content).digest("hex");
  const key = requiredDocumentStorageKey(ws.id, sanitizeAttachmentFileName(params.fileName), Date.now());
  const stored = await storeEvidenceFile({ key, content: params.content, mimeType: params.mimeType });
  // ADMIN-6 / P2-5 — erro dentro do callback ⇒ rollback certo; erro depois dele (COMMIT) é ambíguo ⇒ objeto preservado.
  let callbackCompleted = false;
  try {
    const attachment = {
      id: doc.id, workspaceId: ws.id, organizationId: params.organizationId, storageKey: stored.key, contentHash,
      sizeBytes: params.content.length, mimeType: params.mimeType, actorUserId: params.actorUserId,
    };
    // Natureza decidida sobre a linha RELIDA SOB TRAVA (auditoria P15.2): dois "primeiros" anexos concorrentes não se
    // substituem sem guarda — o segundo encontra o hash do primeiro e passa a ser substituição.
    await runWithDirectInstructionLock(params.organizationId, ws.id, params.correlationId, async (tx, requireWritable) => {
      callbackCompleted = false;
      const locked = tx ? await getRequiredDocument(doc.id, ws.id, params.organizationId, tx) : doc;
      if (!locked) throw new TRPCError({ code: "NOT_FOUND", message: "Documento do checklist não encontrado neste processo." });
      if (locked.contentHash || replacing) requireWritable("Substituição de evidência de documento obrigatório");
      await recordRequiredDocumentAttachment(attachment, tx);
      callbackCompleted = true;
    });
  } catch (e) {
    await compensateStoredObject(stored.key, {
      notCommitted: !callbackCompleted, context: { flow: "direct_required_document", organizationId: params.organizationId, correlationId: params.correlationId },
    });
    throw e;
  }
  // PROMPT 13 — substituição preserva o objeto anterior no storage e deixa na timeline o hash/arquivo substituído (histórico).
  const replaced = doc.contentHash ? ` — substitui ${doc.fileName ?? "anexo anterior"} (sha256 ${doc.contentHash.slice(0, 12)}…, preservado)` : "";
  await recordProcessEvent({
    organizationId: params.organizationId, processId: ws.id, eventType: "change", actor: String(params.actorUserId),
    summary: `Documento obrigatório "${doc.name}" anexado: ${sanitizeAttachmentFileName(params.fileName)} (sha256 ${contentHash.slice(0, 12)}…, ${params.content.length} bytes)${replaced}.`, refId: doc.id, correlationId: params.correlationId,
  });
  const document = await getRequiredDocument(doc.id, ws.id, params.organizationId);
  return { document: document!, contentHash };
}

/** PROMPT 13 — download do anexo REAL do checklist: tenant/workspace verificados; só chave emitida pelo servidor. */
export async function getRequiredDocumentDownload(params: { workspaceId: string; organizationId: number; documentId: string }): Promise<{ url: string; fileName: string; contentHash: string }> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  const doc = await getRequiredDocument(params.documentId, ws.id, params.organizationId);
  if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Documento do checklist não encontrado neste processo." });
  if (!doc.contentHash || !isServerIssuedReference(doc.documentReference, ws.id)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Este item não tem arquivo anexado." });
  }
  const fileName = doc.fileName ?? "documento";
  const { url } = await evidenceDownloadUrl(doc.documentReference, fileName);
  return { url, fileName, contentHash: doc.contentHash };
}

// ─── Parecer Jurídico (REUTILIZA o Institutional Request Engine) ──────────────

export const DIRECT_LEGAL_OPINION_REQUIRED = "DIRECT_LEGAL_OPINION_REQUIRED";
export const AUTHORIZATION_DECISION_REQUIRED = "AUTHORIZATION_DECISION_REQUIRED";

/**
 * Solicita o parecer jurídico ao Business Domain Parecer Jurídico via Institutional
 * Request Engine (LEGAL_OPINION_INITIAL). NUNCA gera parecer neste módulo.
 */
export async function requestLegalOpinion(params: {
  workspaceId: string;
  organizationId: number;
  requestedBy: number;
  documents?: Array<{ documentId: string; title?: string; version?: number }>;
  correlationId: string;
  /** PROMPT 13 — finalidade/observações do encaminhamento (texto do solicitante). */
  purpose?: string;
}): Promise<{ requestId: string; replayed: boolean }> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  // PROMPT 13 / Frente F — IDEMPOTÊNCIA: com solicitação ATIVA no Parecer Jurídico, um novo clique devolve a mesma solicitação
  // (antes cada clique criava outra, pois a identidade derivava do correlationId da chamada).
  const existing = await listLegalOpinionRequestsForOrigin(params.organizationId, "contratacao_direta", ws.id);
  const active = existing.find((r) => ACTIVE_REQUEST_STATUSES.has(r.status));
  if (active) return { requestId: active.id, replayed: true };

  // Contexto da contratação por REFERÊNCIA e com a natureza de cada informação (declarado ≠ verificado; demonstrativo ≠ oficial).
  const [docs, price] = await Promise.all([listRequiredDocuments(ws.id, params.organizationId), getPriceJustification(ws.id, params.organizationId)]);
  const priceReuse = await evaluatePriceReferenceForReuse(ws.id, params.organizationId, price);
  // Auditoria P13 — só evidência REAL (chave do servidor + hash) vai como referência; contagem só dos itens EXIGIDOS.
  const evidenceDocs = docs.filter((d) => d.status !== "pendente" && !!d.contentHash && isServerIssuedReference(d.documentReference, ws.id));
  const requiredDocs = docs.filter((d) => d.required);
  const pending = requiredDocs.filter((d) => d.status !== "validado").map((d) => d.name);
  const priceLine = priceReuse.status === "vigente" ? `Valor de referência: R$ ${priceReuse.value.toFixed(2)} (pesquisa de preços registrada e revalidada).`
    : priceReuse.status === "declarada" ? `Valor de referência: R$ ${priceReuse.value.toFixed(2)} (${priceReuse.origin}; não verificado pelo sistema).`
      : priceReuse.status === "suspensa" ? `Valor de referência SUSPENSO: ${priceReuse.reason}`
        : "Valor de referência: não registrado.";
  const description = [
    `Análise jurídica da ${ws.procurementType} referente a "${ws.object}".`,
    `Fundamento legal preliminar (indicado pelo setor, a confirmar): ${ws.legalBasis || "não indicado"}.`,
    priceLine,
    `Checklist: ${requiredDocs.length - pending.length}/${requiredDocs.length} documento(s) exigido(s) validado(s)${pending.length ? `; pendentes: ${pending.join("; ")}` : ""}.`,
    params.purpose?.trim() ? `Finalidade/observações do solicitante: ${params.purpose.trim().slice(0, 2000)}` : "",
  ].filter(Boolean).join("\n");
  // PROMPT 14.1 / Frente C — VÍNCULO MATERIAL do pedido: o estado analisado (enquadramento, objeto, contratado, preço) e o
  // hash de cada evidência ficam no snapshot das referências (calculado pelo SERVIDOR; o solicitante não o informa). O
  // parecer só fundamenta a contratação enquanto esse estado corresponder ao atual (getDirectLegalOpinionTracking).
  const material = await currentDirectMaterialState(ws, params.organizationId, { docs, priceReuse });
  // Auditoria 14.1 (P2) — as evidências do SERVIDOR (com hash) entram sempre; documentos informados pelo solicitante são
  // acrescentados sem substituí-las (ids reservados ou já cobertos pelo servidor são descartados).
  const serverEvidence = evidenceDocs.map((d) => ({
    documentId: d.id, snapshotSource: `${EVIDENCE_SNAPSHOT_PREFIX}${d.contentHash}`,
    title: `${d.name} — ${d.fileName ?? "arquivo"} (sha256 ${d.contentHash.slice(0, 12)}…; ${d.status === "validado" ? "validado" : "anexado, não validado"})`,
  }));
  const serverIds = new Set<string>([MATERIAL_FP_DOCUMENT_ID, ...serverEvidence.map((d) => d.documentId)]);
  const callerDocs = (params.documents ?? []).filter((d) => !serverIds.has(d.documentId));
  const documents = [
    ...serverEvidence,
    ...callerDocs,
    {
      // PROMPT 15.1 — pedidos novos registram o vínculo v2 (inclui quantidade prevista e lote dos itens).
      documentId: MATERIAL_FP_DOCUMENT_ID, version: MATERIAL_FP_VERSION_CURRENT, snapshotSource: material.source,
      title: "Referência técnica — estado material da contratação no momento do pedido (enquadramento, objeto, contratado e preço)",
    },
  ];

  const result = await requestInstitutionalReview({
    organizationId: params.organizationId,
    sourceDomain: "contratacao_direta",
    destinationDomain: "parecer_juridico",
    requestType: "LEGAL_OPINION_INITIAL",
    referenceProcessId: ws.id,
    title: `Parecer jurídico — Contratação Direta ${ws.processNumber}`,
    description,
    priority: "alta",
    requestedBy: params.requestedBy,
    documents,
    // Auditoria P13 — identidade DETERMINÍSTICA por ciclo de solicitação (n-ésima deste processo): dois cliques simultâneos
    // convergem para a MESMA solicitação (o id deriva desta chave), em vez de duas linhas.
    correlationId: `direct-legal-cycle:${ws.id}:${existing.length + 1}`.slice(0, 64),
  });
  await recordProcessEvent({
    organizationId: params.organizationId, processId: ws.id, eventType: "change",
    actor: String(params.requestedBy), summary: "Parecer jurídico solicitado ao domínio Parecer Jurídico.", refId: result.request.id, correlationId: params.correlationId,
    idempotencyKey: `direct-legal-request:${result.request.id}`,
  });
  return { requestId: result.request.id, replayed: false };
}

/**
 * PROMPT 13 / Frente F — acompanhamento REAL do parecer no processo de origem (fonte única: solicitação institucional +
 * proveniência do parecer). Sem acesso à área reservada do parecerista; o solicitante não precisa assumir o trabalho.
 */
export async function getDirectLegalOpinionTracking(workspaceId: string, organizationId: number): Promise<{
  state: DirectLegalOpinionState; label: string; requestId: string | null; requestStatus: string | null;
  requestedAt: string | null; updatedAt: string | null; totalRequests: number; canRequest: boolean;
  /** Conclusão do parecer governado (favorável, desfavorável, com ressalvas…) — informativa; a decisão é da autoridade. */
  conclusion: string | null;
  opinion: LegalOpinionReadResult | null;
}> {
  const ws = await requireWorkspace(workspaceId, organizationId);
  const requests = await listLegalOpinionRequestsForOrigin(organizationId, "contratacao_direta", ws.id);
  const latest = requests[0] ?? null;
  // Auditoria P13 — um parecer GOVERNADO de qualquer solicitação deste processo continua no histórico (uma solicitação nova
  // não o "apaga"). PROMPT 14.1 / Frente C — mas só SATISFAZ o requisito o parecer cujo estado material analisado
  // corresponde ao atual; o divergente e o anterior à verificação (sem vínculo) ficam preservados e sinalizados.
  let opinion: LegalOpinionReadResult | null = null;
  let source = latest;
  let matched = false;
  let fallback: { r: typeof latest; o: LegalOpinionReadResult; state: "parecer_desatualizado" | "parecer_sem_vinculo_material"; reasons: readonly string[] } | null = null;
  let material: Awaited<ReturnType<typeof currentDirectMaterialState>> | null = null;
  let limitations: readonly string[] = [];
  for (const r of requests) {
    const o = await readLegalOpinionForConsumer(r.id, organizationId, "contratacao_direta");
    if (r === latest) opinion = o;
    if (o.legalOpinion.status !== "GOVERNED_LEGAL_OPINION") continue;
    material ??= await currentDirectMaterialState(ws, organizationId);
    const c = assessMaterialCorrespondence({
      references: o.documents, originDomain: "contratacao_direta", currentMaterialSource: material.source,
      currentMaterialSourceByVersion: material.sources, currentEvidence: material.evidence,
    });
    if (c.kind === "matches") { opinion = o; source = r; matched = true; limitations = c.limitations ?? []; break; }
    if (!fallback || (fallback.state === "parecer_sem_vinculo_material" && c.kind === "diverges")) {
      fallback = { r, o, state: c.kind === "diverges" ? "parecer_desatualizado" : "parecer_sem_vinculo_material", reasons: c.kind === "diverges" ? c.reasons : [] };
    }
  }
  let state: DirectLegalOpinionState;
  let reasons: readonly string[] = [];
  if (matched) state = directLegalOpinionState(source?.status ?? null, true);
  else if (fallback && !(latest && ACTIVE_REQUEST_STATUSES.has(latest.status))) {
    // Sem nova solicitação em andamento: a situação é a do parecer anterior (preservado), com a causa da divergência.
    opinion = fallback.o; source = fallback.r; state = fallback.state; reasons = fallback.reasons;
  } else state = directLegalOpinionState(source?.status ?? null, false);
  const governed = opinion?.legalOpinion.status === "GOVERNED_LEGAL_OPINION";
  const conclusion = governed ? (opinion?.response?.responseStatus ?? null) : null;
  return {
    state, label: DIRECT_LEGAL_OPINION_LABELS[state] + (reasons.length ? ` (${reasons.join("; ")})` : "")
      + (limitations.length ? ` — atenção: ${limitations.join("; ")}` : "")
      + (conclusion ? ` — conclusão: ${LEGAL_CONCLUSION_LABELS[conclusion] ?? conclusion}` : ""),
    requestId: source?.id ?? null, requestStatus: source?.status ?? null,
    requestedAt: source?.createdAt ?? null, updatedAt: source?.updatedAt ?? null, totalRequests: requests.length,
    canRequest: !matched && (!latest || !ACTIVE_REQUEST_STATUSES.has(latest.status)), conclusion, opinion,
  };
}

/**
 * PROMPT 16 / LICIGOV-MODULAR — atendimento da exigência jurídica da Contratação Direta: parecer interno (Parecer Jurídico) OU
 * registro externo corrente (parecer anexado/referenciado ou dispensa fundamentada) ainda correspondente ao estado material.
 * Leitura tenant-scoped; nada é gravado. A licença comercial NÃO é consultada (exigência jurídica ≠ contratação de módulo).
 */
export async function getDirectLegalOpinionCompliance(workspaceId: string, organizationId: number): Promise<{
  compliance: LegalOpinionCompliance;
  internal: Awaited<ReturnType<typeof getDirectLegalOpinionTracking>>;
  external: (InstitutionalDecision & { view: ExternalLegalRecordView; correspondence: ExternalBindingCorrespondence }) | null;
  externalHistory: InstitutionalDecision[];
}> {
  const ws = await requireWorkspace(workspaceId, organizationId);
  const [internal, history] = await Promise.all([
    getDirectLegalOpinionTracking(ws.id, organizationId),
    listDecisions(organizationId, DIRECT_LEGAL_RECORD_SUBJECT, ws.id),
  ]);
  const current = history.length ? history[history.length - 1] : null;
  const view = current ? parseExternalLegalEvidence(current.outcome, current.evidence) : null;
  let external: (InstitutionalDecision & { view: ExternalLegalRecordView; correspondence: ExternalBindingCorrespondence }) | null = null;
  if (current && view) {
    const material = await currentDirectMaterialState(ws, organizationId);
    external = { ...current, view, correspondence: assessExternalBinding(view, DOMAIN, material.sources) };
  }
  const compliance = evaluateLegalOpinionCompliance({
    required: ws.flags.requiresLegalOpinion, internalSatisfied: internal.state === "parecer_disponivel",
    external: external ? { id: external.id, view: external.view, correspondence: external.correspondence } : null,
  });
  return { compliance, internal, external, externalHistory: history };
}

/** PROMPT 16 — fontes do estado material atual (por versão de fórmula) para vincular um registro externo. Somente leitura. */
export async function currentDirectMaterialSources(workspaceId: string, organizationId: number): Promise<{ current: string; version: number; sources: ReadonlyMap<number, string> }> {
  const ws = await requireWorkspace(workspaceId, organizationId);
  const material = await currentDirectMaterialState(ws, organizationId);
  return { current: material.source, version: MATERIAL_FP_VERSION_CURRENT, sources: material.sources };
}

/**
 * PROMPT 14.1 / Frente C — estado MATERIAL atual da contratação direta (fonte do fingerprint) e hash atual de cada
 * documento do checklist. Leitura tenant-scoped; nada é gravado.
 */
async function currentDirectMaterialState(
  ws: Awaited<ReturnType<typeof requireWorkspace>>, organizationId: number,
  preloaded?: { docs: Awaited<ReturnType<typeof listRequiredDocuments>>; priceReuse: PriceReferenceReuse },
): Promise<{ source: string; sources: ReadonlyMap<number, string>; evidence: ReadonlyMap<string, string | null> }> {
  const docs = preloaded?.docs ?? await listRequiredDocuments(ws.id, organizationId);
  const priceReuse = preloaded?.priceReuse ?? await evaluatePriceReferenceForReuse(ws.id, organizationId, await getPriceJustification(ws.id, organizationId));
  const choiceDoc = await getLatestByOrigin(organizationId, DOMAIN, ws.id, "razao_escolha");
  const choice = choiceDoc ? toContractorChoice(choiceDoc) : null;
  // PROMPT 15 — DFD/ETP/TR (motor documental compartilhado) e Itens da contratação integram o estado material do parecer.
  const [dfd, etp, tr, items] = await Promise.all([
    getGeneratedDocumentByKind(ws.id, organizationId, "dfd"), getGeneratedDocumentByKind(ws.id, organizationId, "etp"),
    getGeneratedDocumentByKind(ws.id, organizationId, "tr"), listProcurementItems(organizationId, ws.id),
  ]);
  // PROMPT 15.1 / Frente A — quantidade PREVISTA vem da fonte autoritativa única (Contexto Canônico, `items.<id>.plannedQuantity`);
  // sem segundo cálculo. Só é lida quando há itens; falha de leitura ⇒ erro (fail-closed: correspondência não presumida).
  const qtyById = new Map<string, number | string | null>();
  if (items.some((i) => i.status === "active")) {
    const ctx = await resolveProcurementContext({ organizationId, processId: ws.id, correlationId: `direct-material:${ws.id}` });
    for (const ci of ctx.items) qtyById.set(ci.key, (ci.plannedQuantity?.value ?? null) as number | string | null);
  }
  // PROMPT 15.2 / Frente F — valor ATUAL da proposta selecionada (fórmula v3); a proposta pode ser regravada com outro valor.
  const selectedProposal = choice?.selectedProposalId
    ? (await listProposalCollections(ws.id, organizationId)).find((p) => p.id === choice.selectedProposalId) ?? null : null;
  const base = {
    procurementType: ws.procurementType, legalBasis: ws.legalBasis ?? null, object: ws.object ?? null,
    contractor: choice ? {
      name: choice.contractorName, document: choice.contractorDocument, selectedProposalId: choice.selectedProposalId,
      proposalValue: selectedProposal ? selectedProposal.proposalValue : null,
    } : null,
    price: { status: priceReuse.status, value: priceReuse.value },
  };
  const docsDigest = { dfd: preparatoryContentDigest(dfd?.content), etp: preparatoryContentDigest(etp?.content), tr: preparatoryContentDigest(tr?.content) };
  // v1: fórmula do PROMPT 15 (preservada byte a byte para pedidos v1); v2 (corrente): + quantidade prevista e lote.
  const v1 = directMaterialFingerprintSource({ ...base, preparatory: { ...docsDigest, items: contractItemsDigest(items) } }, MATERIAL_FP_VERSION);
  const v2State = {
    ...base, preparatory: { ...docsDigest, items: contractItemsDigestV2(items.map((i) => ({ ...i, plannedQuantity: qtyById.get(i.id) ?? null }))) },
  };
  // v2: + quantidade prevista e lote (PROMPT 15.1); v3 (corrente): + valor da proposta selecionada (PROMPT 15.2).
  const v2 = directMaterialFingerprintSource(v2State, 2);
  const v3 = directMaterialFingerprintSource(v2State, MATERIAL_FP_VERSION_CURRENT);
  return {
    source: v3, sources: new Map([[MATERIAL_FP_VERSION, v1], [2, v2], [MATERIAL_FP_VERSION_CURRENT, v3]]),
    evidence: new Map(docs.map((d) => [d.id, d.contentHash || null])),
  };
}

const LEGAL_CONCLUSION_LABELS: Record<string, string> = {
  favoravel: "favorável", desfavoravel: "desfavorável", com_ressalvas: "favorável com ressalvas", informativo: "informativo", concluido: "concluído",
};

/**
 * Disponibiliza automaticamente o parecer retornado (sem upload/download): lê a
 * resposta institucional e as referências documentais associadas à solicitação.
 */
export async function getLegalOpinionResult(requestId: string, orgId: number, workspaceId: string): Promise<LegalOpinionReadResult> {
  // PROMPT 15.1 / Frente J — a solicitação precisa pertencer a ESTE workspace (mesma origem e mesmo processo de referência):
  // o parecer de outra contratação do órgão nunca é apresentado/usado como próprio. Ausente ⇒ NOT_FOUND neutro.
  const own = await listLegalOpinionRequestsForOrigin(orgId, "contratacao_direta", workspaceId);
  if (!own.some((r) => r.id === requestId)) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Solicitação de parecer não encontrada para esta contratação." });
  }
  // NEW-007 — só a resposta com origem governada (Parecer Jurídico, procurador designado) pedida por esta origem é parecer.
  return readLegalOpinionForConsumer(requestId, orgId, "contratacao_direta");
}

// ─── Publicação (Document Engine) ─────────────────────────────────────────────

export const CONTRACT_EXTRACT_NO_CONTRACT = "CONTRACT_EXTRACT_NO_CONTRACT";
export const CONTRACT_EXTRACT_AMBIGUOUS = "CONTRACT_EXTRACT_AMBIGUOUS";

export interface GeneratedPublicationsResult {
  readonly publications: Array<{ id: string; kind: string; title: string }>;
  /** "generated" = extrato gerado a partir de contrato REGISTRADO; "not_requested" = nenhum extrato foi gerado nem afirmado. */
  readonly contractExtract: "generated" | "not_requested";
}

/**
 * Gera as publicações conforme modalidade e procedimento. Reutiliza Document Engine.
 *
 * R9 / SEM-064 — o EXTRATO DE CONTRATO não é mais gerado por padrão: antes saía sempre, com texto genérico, mesmo sem
 * contrato (extrato de um contrato que não existe). Agora só com `includeContractExtract` E exatamente um contrato
 * REGISTRADO vinculado a esta contratação direta (origem `contratacao_direta`, fora de "minuta"/"arquivado", com número);
 * o conteúdo vem dos dados do contrato. Sem contrato ⇒ PRECONDITION_FAILED `CONTRACT_EXTRACT_NO_CONTRACT`; mais de um ⇒
 * `CONTRACT_EXTRACT_AMBIGUOUS` — antes de QUALQUER escrita. A publicação do aviso/ratificação não depende do contrato.
 */
export async function generatePublications(params: {
  workspaceId: string;
  organizationId: number;
  correlationId: string;
  /** Pede o extrato do contrato vinculado (opt-in; nunca implícito). */
  includeContractExtract?: boolean;
  /** C3 — quando há mais de um contrato registrado (ex.: credenciamento), o extrato é DO contrato escolhido; nunca presumido. */
  contractId?: string;
  /** Humano que publica (ator da timeline). */
  actorUserId?: number;
}): Promise<GeneratedPublicationsResult> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  assertKernelAccess(DOMAIN, "document_engine");
  const procedure = await getDirectProcedure(ws.id, params.organizationId);

  // V1 hardening — FAIL-CLOSED antes de publicar a Ratificação: exige decisão HUMANA real
  // `ratificado` persistida. Sem ratificação, ou com `nao_ratificado`, nunca se materializa um
  // `official_documents.documentType = ratificacao` (o Termo de Ratificação é ato institucional,
  // jamais texto de preenchimento). O caller não avança para PUBLICATION porque este erro propaga.
  // R4 / PR-07 — a decisão que vale é a CORRENTE do ledger append-only (0312), com autoridade declarada, data e
  // referência do ato. Linhas legadas de `ratifications` (pré-0312, sem esses dados) são histórico e NÃO bastam
  // para publicar (fail-closed: nada é fabricado a partir delas).
  const ratification = await getCurrentDecision(null, params.organizationId, "direct_procurement.ratification", ws.id);
  if (!ratification) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Publicação bloqueada: a decisão de ratificação ainda não foi registrada com a autoridade declarada, a data e a referência do ato.",
    });
  }
  if (ratification.outcome !== "ratificado") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `Publicação bloqueada: a decisão registrada é "${ratification.outcome}". Somente uma ratificação "ratificado" permite publicar.`,
    });
  }
  // PROMPT 15.1 / Frente C — a ratificação só fundamenta a publicação se ainda se aplicar à instrução ATUAL (não reaberta).
  const instruction = await getDirectInstructionState(params.organizationId, ws.id);
  if (!instruction?.ratificationApplies) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `Publicação bloqueada: a instrução foi reaberta depois da ratificação (rev. ${ratification.revision}); a decisão anterior está preservada, mas não se aplica à instrução atual. Registre nova decisão da autoridade competente. Nada foi publicado (${DIRECT_INSTRUCTION_PROTECTED}).`,
    });
  }

  // NEW-029 — FAIL-CLOSED: o checklist configurado de documentos obrigatórios precisa estar VALIDADO (com evidência
  // real) antes de publicar. O `pending` do workspace deixou de ser só informativo.
  // Auditoria P13 (LICIGOV-FAST) — "Razão da escolha do contratado" é atendida pelo documento registrado (razao_escolha) no
  // motor documental: não exige um segundo upload da mesma informação.
  const contractorChoice = await getLatestByOrigin(params.organizationId, DOMAIN, ws.id, "razao_escolha");
  const gateDocs = (await listRequiredDocuments(ws.id, params.organizationId))
    .filter((d) => !(contractorChoice && d.name === CONTRACTOR_CHOICE_CHECKLIST_ITEM));
  const checklist = checklistPublicationGate(gateDocs, ws.id);
  if (!checklist.ok) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: checklist.code === CHECKLIST_NOT_CONFIGURED
        ? `Publicação bloqueada: o checklist de documentos obrigatórios ainda não foi configurado para este processo (${CHECKLIST_NOT_CONFIGURED}).`
        : `Publicação bloqueada: documentos obrigatórios sem validação — ${checklist.pending.join("; ")} (${checklist.code}).`,
    });
  }

  // PROMPT 13 / Frente J — com parecer jurídico EXIGIDO no fluxo (`requiresLegalOpinion`), a publicação exige parecer GOVERNADO
  // (assinado e devolvido pelo procurador designado) para esta contratação. Antes a flag só pulava a etapa e a publicação
  // seguia sem parecer. Dispensar a análise é decisão explícita e auditada (configureFlags, manager+), nunca presunção.
  // PROMPT 16 / LICIGOV-MODULAR — a exigência é JURÍDICA, não comercial: é atendida pelo parecer interno governado OU pelo parecer
  // EXTERNO registrado (anexado/referenciado) OU pela dispensa fundamentada registrada, desde que o registro ainda corresponda ao
  // estado material atual. A licença do módulo Parecer Jurídico não entra nesta decisão (nem para exigir, nem para dispensar).
  let legalExternalRecordId: string | null = null;
  if (ws.flags.requiresLegalOpinion) {
    const legal = await getDirectLegalOpinionCompliance(ws.id, params.organizationId);
    if (!legal.compliance.satisfied) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: `Publicação bloqueada: ${legal.compliance.message} (situação do parecer interno: ${legal.internal.label}). Nada foi publicado (${DIRECT_LEGAL_OPINION_REQUIRED}).`,
      });
    }
    legalExternalRecordId = legal.compliance.externalRecordId;
  }

  // R9 / SEM-064 — extrato só de contrato REGISTRADO (decidido ANTES de qualquer escrita).
  let contract: Awaited<ReturnType<typeof listLinkedContractsForDirect>>[number] | null = null;
  if (params.includeContractExtract) {
    const eligible = (await listLinkedContractsForDirect(params.organizationId, ws.id)).filter((c) => c.status !== "minuta" && c.contractNumber.trim() !== "");
    if (eligible.length === 0) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Extrato bloqueado: não há contrato registrado (fora de minuta) vinculado a esta contratação direta; nada foi gerado (${CONTRACT_EXTRACT_NO_CONTRACT}).` });
    }
    if (eligible.length > 1 && params.contractId) {
      const chosen = eligible.find((c) => c.id === params.contractId);
      if (!chosen) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Extrato bloqueado: o contrato escolhido não é um contrato registrado desta contratação direta; nada foi gerado (${CONTRACT_EXTRACT_NO_CONTRACT}).` });
      contract = chosen;
    } else if (eligible.length > 1) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Extrato bloqueado: há mais de um contrato vinculado a esta contratação direta; nada foi gerado (${CONTRACT_EXTRACT_AMBIGUOUS}).` });
    }
    contract = contract ?? eligible[0];
  }

  const kinds: PublicationKind[] = ["aviso", "ratificacao"];
  if (contract) kinds.push("extrato_contrato");
  if (procedure?.procedureType === "presencial") kinds.push("instrucoes", "cronograma");

  // A Ratificação materializa a DECISÃO REAL persistida (autoridade responsável, decisão, justificativa
  // e evidências) + referências às justificativas de contratação e de preço já registradas.
  const contractJustification = await getContractJustification(ws.id, params.organizationId);
  const priceJustification = await getPriceJustification(ws.id, params.organizationId);
  await assertPriceLineageStillEligible(ws.id, params.organizationId, priceJustification?.documentReferences ?? []);

  const contractActivation = contract ? await getCurrentDecision(null, params.organizationId, CONTRACT_ACTIVATION_SUBJECT, contract.id) : null;

  const out: Array<{ id: string; kind: string; title: string }> = [];
  const contents: string[] = [];
  const pubs = kinds.map((kind) => {
    const genericContent = `# ${titleForKind(kind)}\nProcesso: ${ws.processNumber} · Modalidade: ${ws.procurementType} · Fundamento: ${ws.legalBasis || "—"}\nProcedimento: ${procedure?.procedureType ?? "indefinido"}${procedure?.platform ? ` · Plataforma: ${procedure.platform}` : ""}\n\n> Documento gerado a partir do fluxo. Revisão obrigatória pelo servidor competente.`;
    const content = kind === "ratificacao"
      ? buildRatificationContent(ws, ratification, contractJustification, priceJustification)
      : kind === "extrato_contrato" && contract
        ? buildContractExtractContent(ws, contract, contractActivation)
        : genericContent;
    return {
      kind,
      pub: createGeneratedPublication({
        organizationId: params.organizationId, workspaceId: ws.id, kind,
        title: `${titleForKind(kind)} — ${ws.processNumber}`,
        content,
        correlationId: params.correlationId,
      }),
    };
  });
  // PROMPT 15.1 (auditoria) — os atos de publicação são gravados sob o lock do workspace, com a ratificação revalidada.
  await withRatificationStillApplicable(params.organizationId, ws.id, ratification.id, async (tx) => {
    // PROMPT 16 — o registro externo que atendeu à exigência é REVALIDADO sob a mesma trava (um novo registro concorrente o supera).
    if (legalExternalRecordId) {
      const current = await getCurrentDecision(tx, params.organizationId, DIRECT_LEGAL_RECORD_SUBJECT, ws.id, { locking: true });
      if (current?.id !== legalExternalRecordId) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Publicação bloqueada: o registro do parecer jurídico mudou durante a publicação. Nada foi publicado (${DIRECT_LEGAL_OPINION_REQUIRED}).` });
      }
    }
    for (const { pub } of pubs) await insertGeneratedPublication(pub, tx);
  });
  for (const { kind, pub } of pubs) {
    // RC-3 — publicação oficial pelo pipeline ÚNICO (Document Engine).
    const officialType = kind === "ratificacao" ? "ratificacao" : kind === "extrato_contrato" ? "extrato_contrato" : "aviso";
    await generateOfficialDocument({
      organizationId: params.organizationId, businessDomain: DOMAIN, documentType: officialType,
      origin: ws.id, title: pub.title, content: pub.content, author: "sistema", correlationId: params.correlationId,
      metadata: { kind, modality: ws.procurementType, ...(kind === "extrato_contrato" && contract ? { contractId: contract.id } : {}) },
    });
    out.push({ id: pub.id, kind, title: pub.title });
    contents.push(`${kind}:${pub.content}`);
  }
  // Evento SINGLETON por (decisão corrente + conteúdo publicado): o replay idêntico não duplica o evento; conteúdo
  // novo (ex.: nova revisão da ratificação) gera outro. Ator = o humano que publicou (nunca "sistema" quando há ator).
  const publishKey = createHash("sha256").update(`${ratification.id}\n${contents.join("\n")}`).digest("hex").slice(0, 32);
  await recordProcessEvent({
    organizationId: params.organizationId, processId: ws.id, eventType: "decision",
    actor: timelineActor(params.actorUserId), summary: `Publicações geradas: ${out.map(o => o.kind).join(", ")}.${contract ? " Extrato de contrato gerado a partir do contrato registrado." : " Extrato de contrato não gerado (não solicitado)."}`,
    refId: ws.id, correlationId: params.correlationId, idempotencyKey: `publish:${publishKey}`,
  });
  return { publications: out, contractExtract: contract ? "generated" : "not_requested" };
}

/** Extrato a partir dos dados do contrato REGISTRADO (nunca texto genérico; ausências aparecem como "—"). */
function buildContractExtractContent(
  ws: { processNumber: string; procurementType: string; legalBasis: string | null },
  c: { id: string; contractNumber: string; contractor: string; object: string; value: number; term: string; status: string },
  activation: { decidedAt: string; basisReference: string } | null,
): string {
  return [
    `# Extrato de Contrato`,
    `Contrato nº ${c.contractNumber} · Origem: Contratação Direta ${ws.processNumber} (${ws.procurementType}) · Fundamento: ${ws.legalBasis || "—"}`,
    `Contratado: ${c.contractor || "—"}`,
    `Objeto: ${c.object || "—"}`,
    `Valor: R$ ${c.value.toFixed(2)} · Prazo/vigência: ${c.term || "—"} · Situação no sistema: ${c.status}`,
    // A data e o instrumento são os declarados no registro da formalização; sem ela, o extrato diz que a assinatura não foi registrada.
    activation
      ? `Assinatura: ${activation.decidedAt.slice(0, 10).split("-").reverse().join("/")} · Instrumento: ${activation.basisReference} (declarados no registro da formalização)`
      : `Assinatura: não registrada no sistema — completar antes de divulgar`,
    ``,
    `> Gerado a partir do contrato registrado (id ${c.id}). Revisão obrigatória pelo servidor competente.`,
  ].join("\n");
}

/**
 * Materializa o Termo de Ratificação a partir da DECISÃO e justificativas REAIS persistidas pelo
 * servidor (nunca texto genérico quando há decisão registrada). Não cria decisão jurídica autônoma
 * nem inventa informação ausente: quando algo ainda não foi registrado, sinaliza a pendência.
 */
function buildRatificationContent(
  ws: { processNumber: string; procurementType: string; legalBasis: string | null; object: string },
  ratification: InstitutionalDecision | null,
  contractJustification: { need: string; legalFoundation: string } | null,
  priceJustification: { source: string; referenceValue: number; justification: string } | null,
): string {
  const lines: string[] = [
    `# Termo de Ratificação`,
    `Processo: ${ws.processNumber} · Modalidade: ${ws.procurementType} · Fundamento: ${ws.legalBasis || "—"}`,
    `Objeto: ${ws.object}`,
    ``,
  ];
  if (ratification) {
    lines.push(
      `## Decisão`,
      `Autoridade (declarada no registro): ${ratification.decidedByName} — ${ratification.decidedByRole}`,
      `Decisão: ${ratification.outcome}`,
      `Data do ato: ${ratification.decidedAt} · Referência: ${ratification.basisReference}`,
      `Registrada por (usuário id): ${ratification.recordedByUserId} · Revisão: ${ratification.revision}`,
      `> A competência da autoridade declarada não é validada pelo sistema (política jurídica pendente).`,
      ``,
      `## Justificativa da Ratificação`,
      ratification.reason || "—",
    );
    if (ratification.evidence.length > 0) {
      lines.push(``, `## Evidências`, ...ratification.evidence.map(e => `- ${e}`));
    }
  } else {
    lines.push(`> Ratificação ainda não registrada pela autoridade competente.`);
  }
  if (contractJustification) {
    lines.push(``, `## Fundamentação da Contratação`, `Necessidade: ${contractJustification.need}`, `Fundamento legal: ${contractJustification.legalFoundation}`);
  }
  if (priceJustification) {
    lines.push(``, `## Justificativa de Preço`, `Fonte: ${priceJustification.source} · Valor de referência: R$ ${priceJustification.referenceValue.toFixed(2)}`, priceJustification.justification || "—");
  }
  lines.push(``, `> Documento gerado a partir dos dados persistidos. Revisão obrigatória pelo servidor competente.`);
  return lines.join("\n");
}

function titleForKind(kind: PublicationKind): string {
  switch (kind) {
    case "aviso": return "Aviso de Contratação Direta";
    case "ratificacao": return "Termo de Ratificação";
    case "extrato_contrato": return "Extrato de Contrato";
    case "instrucoes": return "Instruções aos Interessados";
    case "cronograma": return "Cronograma";
  }
}

// ─── Razão da escolha do contratado (art. 72, VI) ─────────────────────────────

export const CONTRACTOR_CHOICE_INVALID = "CONTRACTOR_CHOICE_INVALID";
export const CONTRACTOR_CHOICE_CHECKLIST_ITEM = "Razão da escolha do contratado (art. 72, VI)";
const MIN_CHOICE_REASON_CHARS = 30;

export interface ContractorChoice {
  readonly documentId: string;
  readonly version: number;
  readonly contractorName: string;
  readonly contractorDocument: string | null;
  readonly selectedProposalId: string | null;
  readonly reason: string;
  readonly recordedBy: string;
  readonly recordedAt: string;
}

/** Valida CPF (11) ou CNPJ (14) pelos dígitos verificadores; vazio ⇒ null (não informado). */
export function normalizeContractorDocument(raw: string | null | undefined): { ok: true; value: string | null } | { ok: false; error: string } {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (!digits) return { ok: true, value: null };
  if (digits.length === 14) {
    const r = validateCNPJ(digits);
    return r.isValid ? { ok: true, value: formatCNPJ(digits) } : { ok: false, error: r.error ?? "CNPJ inválido." };
  }
  if (digits.length === 11) {
    if (/^(\d)\1{10}$/.test(digits)) return { ok: false, error: "CPF inválido." };
    const dv = (len: number) => {
      let sum = 0;
      for (let i = 0; i < len; i++) sum += Number(digits[i]) * (len + 1 - i);
      const r = (sum * 10) % 11;
      return r === 10 ? 0 : r;
    };
    if (dv(9) !== Number(digits[9]) || dv(10) !== Number(digits[10])) return { ok: false, error: "CPF inválido." };
    return { ok: true, value: `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}` };
  }
  return { ok: false, error: "Informe um CNPJ (14 dígitos) ou CPF (11 dígitos)." };
}

/**
 * PROMPT 13 / Frente D — registra a RAZÃO DA ESCOLHA do contratado (art. 72, VI), na dispensa e na inexigibilidade.
 * Gera nova VERSÃO do documento `razao_escolha` no motor documental (não emitido; a decisão continua sendo da autoridade
 * na ratificação). Na dispensa com propostas, a escolha deve apontar uma proposta registrada do próprio processo.
 */
export async function recordContractorChoice(params: {
  workspaceId: string; organizationId: number; actorUserId: number; correlationId: string;
  selectedProposalId?: string | null; contractorName?: string | null; contractorDocument?: string | null; reason: string;
}): Promise<{ choice: ContractorChoice }> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  const reason = params.reason.trim();
  if (reason.length < MIN_CHOICE_REASON_CHARS) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Descreva a razão da escolha (mín. ${MIN_CHOICE_REASON_CHARS} caracteres); nada foi gravado (${CONTRACTOR_CHOICE_INVALID}).` });
  }
  let name = (params.contractorName ?? "").trim();
  let docRaw = params.contractorDocument ?? null;
  let selectedProposalId: string | null = null;
  if (params.selectedProposalId) {
    const proposals = await listProposalCollections(ws.id, params.organizationId);
    const p = proposals.find((x) => x.id === params.selectedProposalId);
    if (!p) throw new TRPCError({ code: "NOT_FOUND", message: `Proposta não encontrada neste processo (${CONTRACTOR_CHOICE_INVALID}).` });
    // Auditoria P13 — com proposta escolhida, o contratado É o fornecedor da proposta (nunca nome/documento divergentes).
    selectedProposalId = p.id;
    name = p.supplierName;
    docRaw = p.supplierDocument || null;
  }
  if (name.length < 2) throw new TRPCError({ code: "BAD_REQUEST", message: `Identifique o futuro contratado (nome ou proposta registrada) (${CONTRACTOR_CHOICE_INVALID}).` });
  const doc = normalizeContractorDocument(docRaw);
  if (!doc.ok) throw new TRPCError({ code: "BAD_REQUEST", message: `${doc.error} (${CONTRACTOR_CHOICE_INVALID})` });
  const typeLabel = ws.procurementType === "inexigibilidade" ? "Inexigibilidade" : "Dispensa";
  // PROMPT 15.2 / Frente D — o contratado é fato MATERIAL: gravado sob a guarda transacional da instrução (ratificação concorrente).
  const official = await runUnderDirectInstruction(params.organizationId, ws.id, "Registro da razão da escolha do contratado", params.correlationId, async (tx) => {
  const created = await generateOfficialDocument({
    organizationId: params.organizationId, businessDomain: DOMAIN, documentType: "razao_escolha",
    origin: ws.id, title: `Razão da Escolha do Contratado — ${ws.processNumber}`,
    content: `# Razão da Escolha do Contratado\n\n**Processo:** ${ws.processNumber} (${typeLabel})\n\n**Futuro contratado:** ${name}${doc.value ? ` — ${doc.value}` : ""}\n\n## Razão da escolha (art. 72, VI, da Lei nº 14.133/2021)\n${reason}`,
    author: String(params.actorUserId), correlationId: params.correlationId,
    metadata: { recordedBy: params.actorUserId, contractorName: name, contractorDocument: doc.value, selectedProposalId, reason },
  }, tx as never);
  await recordProcessEvent({
    // Instrução, não ato decisório (a decisão é da autoridade na ratificação).
    organizationId: params.organizationId, processId: ws.id, eventType: "change", actor: String(params.actorUserId),
    summary: `Razão da escolha do contratado registrada: ${name} (versão ${created.version}).`, refId: created.id, correlationId: params.correlationId,
  }, tx);
  return created;
  });
  return { choice: toContractorChoice(official) };
}

function toContractorChoice(d: { id: string; version: number; content: string; metadata: Record<string, unknown>; author: string; createdAt: string }): ContractorChoice {
  const m = d.metadata ?? {};
  const reason = typeof m.reason === "string" ? m.reason : (d.content.split(/## Razão da escolha[^\n]*\n/)[1]?.trim() ?? "");
  return {
    documentId: d.id, version: d.version, contractorName: String(m.contractorName ?? ""),
    contractorDocument: (m.contractorDocument as string | null) ?? null, selectedProposalId: (m.selectedProposalId as string | null) ?? null,
    reason, recordedBy: d.author, recordedAt: d.createdAt,
  };
}

/** Última versão registrada da razão da escolha (ou null). */
export async function getContractorChoice(workspaceId: string, organizationId: number): Promise<ContractorChoice | null> {
  const ws = await requireWorkspace(workspaceId, organizationId);
  const latest = await getLatestByOrigin(organizationId, DOMAIN, ws.id, "razao_escolha");
  return latest ? toContractorChoice(latest) : null;
}
