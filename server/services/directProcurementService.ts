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
import { getCurrentDecision } from "../db/institutionalDecisions";
import type { InstitutionalDecision } from "../domain/institutionalDecision";
import { assertKernelAccess } from "./kernelAccessService";
import { generateOfficialDocument } from "./documentEngineService";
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
import { recordProcessEvent } from "../db/procurement";
import { timelineActor } from "../domain/timelineActor";
import { getDb } from "../db/connection";
import {
  lockDirectWorkspaceForImport, findDirectPriceImport, insertDirectPriceImportTx, listDirectPriceImports, listDirectPriceImportItems,
} from "../db/directPriceImport";
import { checkIdempotency, saveIdempotencyResult, failIdempotencyKey } from "./idempotencyService";
import { type DirectProcurementWorkspace } from "../domain/directProcurementWorkspace";
import type { CopilotType } from "../domain/institutionalCopilot";
import {
  JUSTIFICATION_RESPONSE_SCHEMA, JustificationSuggestionContractError, parseJustificationSuggestionOutput,
  justificationRetrievalQuery, justificationTaskInstructions, flagUndeclaredFacts, removeRejectedReferences, canonicalizeCitationsForValidation,
  type JustificationProcessFacts,
} from "../domain/directProcurementJustificationSuggestion";
import { getAuthoringLegalIndex } from "./authoring/authoringCorpus";
import { validateCitedLegalReferences } from "./authoring/legalReferenceValidationService";
import { deriveCopilotAnalysisState, type CopilotAnalysisSummary } from "@shared/copilotAnalysis";
import {
  createContractJustification, createPriceJustification,
  createGeneratedPublication, baseRequiredDocuments, createRequiredDocument,
  type PublicationKind,
} from "../domain/directProcurementJustifications";
import {
  getDirectProcurementWorkspace, upsertContractJustification, upsertPriceJustification,
  insertGeneratedPublication, insertRequiredDocument, listRequiredDocuments, getDirectProcedure,
  getContractJustification, getPriceJustification, listLinkedContractsForDirect, listProposalCollections,
  getRequiredDocument, updateRequiredDocumentStatus, recordRequiredDocumentAttachment, type RequiredDocumentRow,
} from "../db/directProcurement";
import { createHash } from "crypto";
import { discardEvidenceFile, storeEvidenceFile } from "./evidenceStorageService";
import { isAllowedTaskAttachmentMime, sanitizeAttachmentFileName, validateTaskAttachment } from "../domain/taskAttachmentPolicy";
import {
  REQUIRED_DOCUMENT_MESSAGES, planRequiredDocumentStatusChange, requiredDocumentStorageKey, checklistPublicationGate,
  CHECKLIST_NOT_CONFIGURED,
  type RequiredDocumentStatus,
} from "../domain/requiredDocumentEvidence";

const DOMAIN = "contratacao_direta" as const;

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
const JUSTIFICATION_MAX_OUTPUT_TOKENS = 4096;

async function requireWorkspace(id: string, orgId: number): Promise<DirectProcurementWorkspace> {
  const ws = await getDirectProcurementWorkspace(id, orgId);
  if (!ws) throw new Error("Processo de contratação direta não encontrado.");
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
export async function generateContractJustification(params: {
  workspaceId: string;
  organizationId: number;
  correlationId: string;
  /** R9 / SEM-076 — quem pediu a sugestão (ator da timeline). */
  actorUserId?: number;
  invoke?: (prompt: string) => Promise<string>;
}): Promise<{ suggestion: ContractJustificationSuggestion | null; justification: Awaited<ReturnType<typeof getContractJustification>>; recommendation: Recommendation }> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  assertKernelAccess(DOMAIN, "institutional_rag");
  assertKernelAccess(DOMAIN, "copilot_infrastructure");

  // IA-025 — dados contextuais JÁ disponíveis do processo (declarados/registrados), sempre do próprio tenant.
  const [price, proposals] = await Promise.all([
    getPriceJustification(ws.id, params.organizationId),
    listProposalCollections(ws.id, params.organizationId),
  ]);
  const facts: JustificationProcessFacts = {
    processNumber: ws.processNumber, object: ws.object, procurementType: ws.procurementType,
    procedureType: ws.procedureType, legalBasis: ws.legalBasis ?? "",
    referenceValue: price && price.referenceValue > 0 ? price.referenceValue : null,
    referenceValueOrigin: price ? (price.source === "pesquisa" ? "pesquisa de preços registrada" : "valor declarado pelo servidor") : null,
    proposalCount: proposals.length,
  };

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
  });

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
    sources.length > 0 ? `Base normativa recuperada: ${sources.join("; ")}.` : "Nenhum trecho normativo recuperado.",
    analysis.evidence.institutional > 0 ? `${analysis.evidence.institutional} evidência(s) do conhecimento institucional do órgão.` : "Nenhuma evidência institucional do órgão foi encontrada (sem histórico recuperado).",
    removedReferences > 0 ? `${removedReferences} citação(ões) não localizada(s) no corpus oficial foram removidas.` : "",
    flaggedFacts > 0 ? `${flaggedFacts} número(s)/valor(es) não declarados no processo foram marcados [REVISAR].` : "",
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
  return {
    suggestion,
    justification: await getContractJustification(ws.id, params.organizationId),
    recommendation: {
      reasoning,
      explainability,
      provenance: `copilotos:${orchestration.selectedCopilots.join(",")} · fontes: ${sources.length > 0 ? "corpus normativo oficial" : "nenhuma"}${analysis.evidence.institutional > 0 ? " + conhecimento institucional do órgão" : ""}`,
      analysis: effectiveAnalysis,
      sources,
      pendingFacts,
      rejectable: true,
    },
  };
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
  const justification = await upsertContractJustification(draft);
  await generateOfficialDocument({
    organizationId: params.organizationId, businessDomain: DOMAIN, documentType: "justificativa_contratacao",
    origin: ws.id, title: `Justificativa da Contratação — ${ws.processNumber}`,
    content: `# Justificativa da Contratação\n\n## Necessidade\n${f.need}\n\n## Interesse público\n${f.publicInterest || "—"}\n\n## Motivação\n${f.motivation}\n\n## Fundamento\n${f.legalFoundation}\n\n## Benefícios\n${f.benefits || "—"}\n\n## Alternativas\n${f.alternatives || "—"}`,
    author: String(params.actorUserId), correlationId: params.correlationId,
    metadata: { acceptedBy: params.actorUserId, basedOnSuggestion: params.basedOnSuggestion },
  });
  await recordProcessEvent({
    organizationId: params.organizationId, processId: ws.id, eventType: "decision",
    actor: String(params.actorUserId), summary: `Justificativa da contratação registrada pelo servidor${params.basedOnSuggestion ? " (a partir de sugestão revisada)" : ""}.`, refId: draft.id, correlationId: params.correlationId,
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
export async function assertPriceLineageStillEligible(workspaceId: string, organizationId: number, refs: readonly string[]): Promise<void> {
  const { lineage } = splitLineage(refs);
  if (!lineage || lineage.kind !== "pesquisa") return;
  const { verified } = await loadGovernedPriceResearches(workspaceId, organizationId);
  const research = verified.find((r) => r.researchId === lineage.researchId);
  if (!research) return; // integridade/ausência já tratadas no registro; nada a recalcular aqui
  if (!research.summary.ok) {
    if (research.summary.code === PRICE_RESEARCH_FICTITIOUS) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Publicação bloqueada: a pesquisa que fundamenta a Justificativa de Preço não sustenta valor oficial (${research.summary.detail}). Registre novamente a justificativa de preço; nada foi publicado (${PRICE_RESEARCH_FICTITIOUS}).` });
    }
    return;
  }
  const current = research.summary.summary.values[lineage.method];
  if (!proposalMatchesServerValue(current, lineage.computedValue)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Publicação bloqueada: o valor da Justificativa de Preço (R$ ${lineage.computedValue.toFixed(2)}) não corresponde mais à pesquisa com a proveniência atual das cotações (R$ ${current.toFixed(2)}; cotações fictícias são excluídas). Registre novamente a justificativa de preço; nada foi publicado (${PRICE_RESEARCH_FICTITIOUS}).` });
  }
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
  if ((params.documentReferences ?? []).some(isLineageToken)) {
    return refuse("BAD_REQUEST", "Referência documental inválida (prefixo reservado ao sistema).", PRICE_LINEAGE_NOT_ALLOWED);
  }
  if (params.source !== "pesquisa" && (params.researchId || params.method)) {
    return refuse("BAD_REQUEST", "Pesquisa e método só se aplicam à justificativa baseada em pesquisa de preços.", PRICE_LINEAGE_NOT_ALLOWED);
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
    documentReferences: [encodeLineage(lineage), ...(params.documentReferences ?? [])], correlationId: params.correlationId,
  });
  const priceJustification = await upsertPriceJustification(draft);

  // V1 — projeta a justificativa de PREÇO no Document Engine (pipeline ÚNICO), fiel aos dados
  // EFETIVAMENTE persistidos (fonte, valor de referência, linhagem, texto). Não cria decisão jurídica autônoma
  // nem inventa informação ausente — apenas materializa o que foi registrado.
  const sourceLabel = draft.source === "pesquisa" ? "Pesquisa de Preços"
    : draft.source === "documento" ? "Documento de referência" : "Registro do servidor";
  await generateOfficialDocument({
    organizationId: params.organizationId, businessDomain: DOMAIN, documentType: "justificativa_preco",
    origin: ws.id, title: `Justificativa de Preço — ${ws.processNumber}`,
    content: `# Justificativa de Preço\nProcesso: ${ws.processNumber} · Objeto: ${ws.object}\nFonte: ${sourceLabel}\nValor de referência: R$ ${draft.referenceValue.toFixed(2)}\n\n## Origem do valor\n${describeLineage(lineage)}\n\n## Fundamentação\n${draft.justification || "—"}\n\n> Documento gerado a partir dos dados persistidos. Revisão obrigatória pelo servidor competente.`,
    author: params.actorUserId ? String(params.actorUserId) : "sistema", correlationId: params.correlationId,
    metadata: {
      source: draft.source, referenceValue: draft.referenceValue, researchId: researchId || null, acceptedBy: params.actorUserId ?? null,
      lineage: lineage.kind === "pesquisa"
        ? { kind: lineage.kind, contentHash: lineage.contentHash, hashVersion: lineage.hashVersion, quoteCount: lineage.quoteCount, method: lineage.method, computedValue: lineage.computedValue }
        : { kind: lineage.kind },
    },
  });

  await recordProcessEvent({
    organizationId: params.organizationId, processId: ws.id, eventType: "change",
    actor: timelineActor(params.actorUserId), summary: `Justificativa do preço registrada (${params.source}). ${describeLineage(lineage)}`, refId: draft.id, correlationId: params.correlationId,
  });
  return { priceJustification, lineage };
}

// ─── Documentação Obrigatória (checklist dinâmico) ────────────────────────────

/** Semeia o checklist dinâmico conforme modalidade/fundamento (idempotente). */
export async function seedRequiredDocuments(params: {
  workspaceId: string;
  organizationId: number;
  correlationId: string;
}): Promise<RequiredDocumentRow[]> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  const existing = await listRequiredDocuments(ws.id, params.organizationId);
  if (existing.length > 0) return existing;
  const names = baseRequiredDocuments(ws.procurementType);
  let index = 0;
  for (const name of names) {
    const doc = createRequiredDocument({ organizationId: params.organizationId, workspaceId: ws.id, name, index: index++, correlationId: params.correlationId });
    await insertRequiredDocument(doc);
  }
  return listRequiredDocuments(ws.id, params.organizationId);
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
  const plan = planRequiredDocumentStatusChange(doc, ws.id, params.status);
  if (!plan.ok) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${REQUIRED_DOCUMENT_MESSAGES[plan.code]} (${plan.code})` });
  }
  await updateRequiredDocumentStatus(doc.id, ws.id, params.organizationId, plan.next, params.actorUserId);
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

  const contentHash = createHash("sha256").update(params.content).digest("hex");
  const key = requiredDocumentStorageKey(ws.id, sanitizeAttachmentFileName(params.fileName), Date.now());
  const stored = await storeEvidenceFile({ key, content: params.content, mimeType: params.mimeType });
  try {
    await recordRequiredDocumentAttachment({
      id: doc.id, workspaceId: ws.id, organizationId: params.organizationId, storageKey: stored.key, contentHash,
      sizeBytes: params.content.length, mimeType: params.mimeType, actorUserId: params.actorUserId,
    });
  } catch (e) {
    await discardEvidenceFile(stored.key);
    throw e;
  }
  await recordProcessEvent({
    organizationId: params.organizationId, processId: ws.id, eventType: "change", actor: String(params.actorUserId),
    summary: `Documento obrigatório "${doc.name}" anexado (sha256 ${contentHash.slice(0, 12)}…, ${params.content.length} bytes).`, refId: doc.id, correlationId: params.correlationId,
  });
  const document = await getRequiredDocument(doc.id, ws.id, params.organizationId);
  return { document: document!, contentHash };
}

// ─── Parecer Jurídico (REUTILIZA o Institutional Request Engine) ──────────────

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
}): Promise<{ requestId: string }> {
  const ws = await requireWorkspace(params.workspaceId, params.organizationId);
  const result = await requestInstitutionalReview({
    organizationId: params.organizationId,
    sourceDomain: "contratacao_direta",
    destinationDomain: "parecer_juridico",
    requestType: "LEGAL_OPINION_INITIAL",
    referenceProcessId: ws.id,
    title: `Parecer jurídico — Contratação Direta ${ws.processNumber}`,
    description: `Análise jurídica da ${ws.procurementType} referente a "${ws.object}".`,
    priority: "alta",
    requestedBy: params.requestedBy,
    documents: params.documents,
    correlationId: params.correlationId,
  });
  await recordProcessEvent({
    organizationId: params.organizationId, processId: ws.id, eventType: "change",
    actor: String(params.requestedBy), summary: "Parecer jurídico solicitado ao domínio Parecer Jurídico.", refId: result.request.id, correlationId: params.correlationId,
  });
  return { requestId: result.request.id };
}

/**
 * Disponibiliza automaticamente o parecer retornado (sem upload/download): lê a
 * resposta institucional e as referências documentais associadas à solicitação.
 */
export async function getLegalOpinionResult(requestId: string, orgId: number): Promise<LegalOpinionReadResult> {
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

  // NEW-029 — FAIL-CLOSED: o checklist configurado de documentos obrigatórios precisa estar VALIDADO (com evidência
  // real) antes de publicar. O `pending` do workspace deixou de ser só informativo.
  const checklist = checklistPublicationGate(await listRequiredDocuments(ws.id, params.organizationId), ws.id);
  if (!checklist.ok) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: checklist.code === CHECKLIST_NOT_CONFIGURED
        ? `Publicação bloqueada: o checklist de documentos obrigatórios ainda não foi configurado para este processo (${CHECKLIST_NOT_CONFIGURED}).`
        : `Publicação bloqueada: documentos obrigatórios sem validação — ${checklist.pending.join("; ")} (${checklist.code}).`,
    });
  }

  // R9 / SEM-064 — extrato só de contrato REGISTRADO (decidido ANTES de qualquer escrita).
  let contract: Awaited<ReturnType<typeof listLinkedContractsForDirect>>[number] | null = null;
  if (params.includeContractExtract) {
    const eligible = (await listLinkedContractsForDirect(params.organizationId, ws.id)).filter((c) => c.status !== "minuta" && c.contractNumber.trim() !== "");
    if (eligible.length === 0) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Extrato bloqueado: não há contrato registrado (fora de minuta) vinculado a esta contratação direta; nada foi gerado (${CONTRACT_EXTRACT_NO_CONTRACT}).` });
    }
    if (eligible.length > 1) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Extrato bloqueado: há mais de um contrato vinculado a esta contratação direta; nada foi gerado (${CONTRACT_EXTRACT_AMBIGUOUS}).` });
    }
    contract = eligible[0];
  }

  const kinds: PublicationKind[] = ["aviso", "ratificacao"];
  if (contract) kinds.push("extrato_contrato");
  if (procedure?.procedureType === "presencial") kinds.push("instrucoes", "cronograma");

  // A Ratificação materializa a DECISÃO REAL persistida (autoridade responsável, decisão, justificativa
  // e evidências) + referências às justificativas de contratação e de preço já registradas.
  const contractJustification = await getContractJustification(ws.id, params.organizationId);
  const priceJustification = await getPriceJustification(ws.id, params.organizationId);
  await assertPriceLineageStillEligible(ws.id, params.organizationId, priceJustification?.documentReferences ?? []);

  const out: Array<{ id: string; kind: string; title: string }> = [];
  const contents: string[] = [];
  for (const kind of kinds) {
    const genericContent = `# ${titleForKind(kind)}\nProcesso: ${ws.processNumber} · Modalidade: ${ws.procurementType} · Fundamento: ${ws.legalBasis || "—"}\nProcedimento: ${procedure?.procedureType ?? "indefinido"}${procedure?.platform ? ` · Plataforma: ${procedure.platform}` : ""}\n\n> Documento gerado a partir do fluxo. Revisão obrigatória pelo servidor competente.`;
    const content = kind === "ratificacao"
      ? buildRatificationContent(ws, ratification, contractJustification, priceJustification)
      : kind === "extrato_contrato" && contract
        ? buildContractExtractContent(ws, contract)
        : genericContent;
    const pub = createGeneratedPublication({
      organizationId: params.organizationId, workspaceId: ws.id, kind,
      title: `${titleForKind(kind)} — ${ws.processNumber}`,
      content,
      correlationId: params.correlationId,
    });
    await insertGeneratedPublication(pub);
    // RC-3 — publicação oficial pelo pipeline ÚNICO (Document Engine).
    const officialType = kind === "ratificacao" ? "ratificacao" : kind === "extrato_contrato" ? "extrato_contrato" : "aviso";
    await generateOfficialDocument({
      organizationId: params.organizationId, businessDomain: DOMAIN, documentType: officialType,
      origin: ws.id, title: pub.title, content: pub.content, author: "sistema", correlationId: params.correlationId,
      metadata: { kind, modality: ws.procurementType, ...(kind === "extrato_contrato" && contract ? { contractId: contract.id } : {}) },
    });
    out.push({ id: pub.id, kind, title: pub.title });
    contents.push(`${kind}:${content}`);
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
): string {
  return [
    `# Extrato de Contrato`,
    `Contrato nº ${c.contractNumber} · Origem: Contratação Direta ${ws.processNumber} (${ws.procurementType}) · Fundamento: ${ws.legalBasis || "—"}`,
    `Contratado: ${c.contractor || "—"}`,
    `Objeto: ${c.object || "—"}`,
    `Valor: R$ ${c.value.toFixed(2)} · Prazo/vigência: ${c.term || "—"} · Situação no sistema: ${c.status}`,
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
