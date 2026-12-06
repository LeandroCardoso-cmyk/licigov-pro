/**
 * Sprint 5.1 — Item Intelligence Service (principal diferencial)
 *
 * Transforma itens da pesquisa de preços em Itens Inteligentes: sugere CATMAT
 * (ranking, nunca automático), especificações, riscos e recomendações — cada uma
 * com reasoning, explainability, provenance, confidence e possibilidade de rejeição.
 * Acesso ao Kernel (RAG/KG) exclusivamente via kernelAccessService. Graceful sem DB.
 */

import { assertDerivedSpecificationAcknowledged } from "./contractItemIntelligenceService";
import { TRPCError } from "@trpc/server";
import type { ProcurementExecutor } from "../db/procurement";
import { runTransactionWithDeadlockRetry } from "./transactionDeadlockRetry";
import { assertDirectInstructionWritableTx } from "./directInstructionGuard";
import { getDb } from "../db/connection";
import { assertKernelAccess } from "./kernelAccessService";
import { searchKnowledgeNodes } from "../db/knowledgeGraph";
import type { PriceResearchItem } from "../domain/priceResearch";
import { averageValue } from "../domain/priceResearch";
import {
  createIntelligentItem,
  itemTransitionSources,
  type IntelligentProcurementItem,
  type ItemStatus,
} from "../domain/intelligentItem";
import { suggestedAndAlternatives, type CATMATMatch } from "../domain/catmatMatching";
import { listVerifiedSuggestions, type VerifiedSuggestion } from "./itemCatalogClassificationService";
import {
  createItemRecommendation,
  createItemRisk,
  detectPriceOutlier,
  type ItemRecommendation,
  type ItemRisk,
} from "../domain/itemRecommendation";
import {
  insertIntelligentItem,
  insertCatmatMatch,
  listQuoteProvenance,
  quoteProvenanceCounts,
  insertItemRecommendation,
  insertItemRisk,
  getIntelligentItem,
  transitionItemStatusCAS,
  getIntelligentItemSourceState,
  recordProcessEvent,
  listRecommendations,
  listItemRisks,
  listItemHistory,
} from "../db/procurement";
import { deriveItemRisks, describeQuoteSet, type QuoteProvenanceCounts } from "../domain/quoteProvenance";
import { demonstrativePricesAllowed } from "./priceGovernanceService";
import {
  findPriceOutliers, itemApprovalBlock, itemApprovalBlockMessage, type ItemApprovalBlock, type PriceOutlier,
} from "@shared/itemApprovalGate";
import { reaisToCents } from "../domain/money";

const DOMAIN = "processo_licitatorio" as const;

/**
 * R9 / SEM-054 — APROVAR exige fonte vigente: item `source_changed` (pesquisa mudou após a decisão) ou
 * `review_required` (identidade ambígua) é RECUSADO com PRECONDITION_FAILED e código estável
 * (`ITEM_SOURCE_CHANGED` / `ITEM_IDENTITY_REVIEW_REQUIRED`) — inclusive no replay de um item já aprovado,
 * para nunca reconfirmar em silêncio números que o servidor sabe estarem desatualizados. A resolução é
 * explícita: aplicar as cotações atualizadas (com confirmação) ou resolver a identidade. A checagem também
 * está DENTRO do CAS (`source_state = 'current'`), fechando a corrida com uma materialização concorrente.
 */
async function assertApprovableSource(itemId: string, orgId: number): Promise<void> {
  const st = await getIntelligentItemSourceState(itemId, orgId);
  const block = st ? itemApprovalBlock(st.sourceState) : null;
  if (block) throw new TRPCError({ code: "PRECONDITION_FAILED", message: itemApprovalBlockMessage(block) });
}

/**
 * Transição GOVERNADA e CONCORRÊNCIA-SEGURA do status de um Item Inteligente
 * (aprovar/rejeitar). Usa compare-and-set atômico no banco — a fronteira real de
 * concorrência — em vez de ler-e-depois-escrever. Contrato (replay-safe, auditável,
 * timeline determinística):
 *
 *  - item já no estado-alvo (clique duplicado/replay) → sucesso, SEM novo evento;
 *  - esta requisição VENCEU a transição (1 linha afetada) → aplica o CAS e registra EXATAMENTE UM
 *    evento NA MESMA TRANSAÇÃO MySQL (atômico: ou ambos comitam, ou ambos sofrem rollback);
 *  - perdeu a corrida (0 linhas): reconsulta FORA da transação — se já está no alvo → converge
 *    (sucesso, SEM evento); se em estado incompatível → TRPCError CONFLICT;
 *  - item inexistente → TRPCError NOT_FOUND; falhas inesperadas continuam propagando.
 *
 * A atomicidade CAS+evento impede commit parcial (estado mudado sem o evento institucional
 * correspondente), preservando auditabilidade e replay safety mesmo em falha do registro do evento.
 * `recordProcessEvent` só é chamado quando ESTA requisição venceu a transição. Tenant isolation
 * preservado (todas as operações escopadas por `orgId`).
 */
export async function applyGovernedItemTransition(params: {
  itemId: string;
  orgId: number;
  target: ItemStatus;
  approvedBy: number | null;
  actorUserId: number;
  correlationId: string;
  eventType: string;
  summary: (description: string) => string;
  /** PROMPT 15 — digest da especificação vigente exibida ao aprovador (só exigido quando há divergência). */
  acknowledgedSpecificationDigest?: string | null;
}): Promise<{ success: true; itemId: string; status: ItemStatus }> {
  const { itemId, orgId, target } = params;
  const item = await getIntelligentItem(itemId, orgId);
  if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "Item não encontrado." });
  const approving = target === "aprovado";
  if (approving) await assertApprovableSource(item.id, orgId);
  // PROMPT 15 — nova aprovação nunca recai sobre especificação desatualizada sem que a VIGENTE tenha sido apresentada.
  const precheckedSpec = approving && item.status !== target
    ? await assertDerivedSpecificationAcknowledged(orgId, item, params.acknowledgedSpecificationDigest ?? null)
    : null;
  // Convergência idempotente: já no estado-alvo (replay/duplo clique) — sem novo efeito nem evento.
  if (item.status === target) return { success: true, itemId: item.id, status: target };

  const db = await getDb();
  if (!db) throw new TRPCError({ code: "NOT_FOUND", message: "Item não encontrado." });

  // CAS vencedor + evento na MESMA transação: se o registro do evento falhar, o CAS sofre ROLLBACK
  // junto (sem estado alterado e sem evento ausente). O CAS perdedor não registra evento e a
  // transação comita sem mudanças.
  let evaluatedSpec = precheckedSpec;
  const applied = await runTransactionWithDeadlockRetry({ label: "item_intelligence.transition", organizationId: orgId, correlationId: params.correlationId }, () => db.transaction(async (raw) => {
    const tx = raw as unknown as ProcurementExecutor;
    // PROMPT 15.1 — Direta protegida após ratificação: decisão técnica sobre item é alteração material (1ª trava; Licitação: no-op).
    await assertDirectInstructionWritableTx(tx, orgId, item.processId, "Decisão técnica sobre o Item Inteligente");
    // PROMPT 15.1 / Frente B — a especificação confirmada é conferida SOB LOCK do Item da contratação de origem, na MESMA
    // transação do CAS: uma edição concorrente ou comitou antes (⇒ divergência ⇒ recusa sem o digest vigente) ou espera
    // este commit (⇒ reabre o Item Inteligente aprovado pela regra do 14.1). Nunca aprovação sobre especificação não vista.
    if (approving) evaluatedSpec = await assertDerivedSpecificationAcknowledged(orgId, item, params.acknowledgedSpecificationDigest ?? null, tx);
    const res = await transitionItemStatusCAS({
      id: item.id, orgId, fromStatuses: itemTransitionSources(target), toStatus: target,
      approvedBy: params.approvedBy, updatedAt: new Date().toISOString(),
      ...(approving ? { requireSourceState: "current" } : {}),
    }, tx);
    if (res.applied) {
      await recordProcessEvent({
        organizationId: orgId, processId: item.processId, eventType: params.eventType,
        actor: String(params.actorUserId),
        // PROMPT 15 — o registro diz QUAL especificação foi avaliada quando a vigente difere da descrição preparada.
        summary: evaluatedSpec ? `${params.summary(evaluatedSpec.description)} (especificação vigente do Item da contratação; descrição preparada anterior: ${item.description})` : params.summary(item.description),
        refId: item.id, correlationId: params.correlationId,
      }, tx);
    }
    return res.applied;
  }));

  if (applied) return { success: true, itemId: item.id, status: target };

  // Perdeu a corrida (0 linhas afetadas): reconsulta a fronteira de persistência, fora da transação.
  const fresh = await getIntelligentItem(item.id, orgId);
  if (!fresh) throw new TRPCError({ code: "NOT_FOUND", message: "Item não encontrado." });
  // R9 / SEM-054 — perdeu o CAS porque a fonte deixou de estar vigente: recusa explícita, nunca "convergiu".
  if (approving) await assertApprovableSource(fresh.id, orgId);
  if (fresh.status === target) return { success: true, itemId: fresh.id, status: target }; // convergiu, sem evento
  throw new TRPCError({ code: "CONFLICT", message: `Não é possível levar o item do estado "${fresh.status}" para "${target}".` });
}

/**
 * Candidatos CATMAT/CATSER NÃO são gerados aqui: vêm SÓ do catálogo oficial, pela ação "Buscar classificação"
 * (`itemCatalogClassificationService`). O gerador local por hash (códigos de formato CATMAT sem existência comprovada)
 * foi retirado do fluxo operacional.
 */

/** Sugere especificações mínimas/equivalentes de forma determinística. */
export function suggestSpecifications(description: string): string[] {
  return [
    `Especificação mínima: ${description} conforme padrão de mercado.`,
    `Alternativa equivalente: aceitar ${description} de qualidade e função equivalentes.`,
    `Evitar excesso de especificação que restrinja a competitividade.`,
  ];
}

export interface EnrichedItem {
  readonly item: IntelligentProcurementItem;
  readonly catmatMatches: CATMATMatch[];
  readonly recommendations: ItemRecommendation[];
  readonly risks: ItemRisk[];
}

/** Cria e enriquece um Item Inteligente a partir de itens de pesquisa. */
export async function enrichItem(params: {
  organizationId: number;
  processId: string;
  researchId: string;
  description: string;
  quantity: number;
  unit: string;
  supplierValues: Array<{ name: string; value: number }>;
  correlationId: string;
}): Promise<EnrichedItem> {
  assertKernelAccess(DOMAIN, "procurement_knowledge_graph");

  const avg = averageValue(params.supplierValues.map((s, i) => ({
    id: String(i), researchId: params.researchId, processId: params.processId,
    organizationId: params.organizationId, description: params.description, quantity: params.quantity,
    unit: params.unit, supplier: s.name, brand: "", model: "", value: s.value, observations: "", source: "", createdAt: "",
  } as PriceResearchItem)));

  // CATMAT/CATSER: nenhum candidato no enriquecimento — a classificação fica pendente até "Buscar classificação"
  // (catálogo oficial) e decisão humana. Nada é sugerido sem fonte verificável.
  const matches: CATMATMatch[] = [];
  const { suggested, alternatives } = suggestedAndAlternatives(matches);

  // Riscos: preço fora da curva
  const risks: ItemRisk[] = [];
  const outlier = detectPriceOutlier(params.supplierValues.map(s => s.value));
  if (outlier.outlier) {
    risks.push(createItemRisk({
      itemId: "pending", organizationId: params.organizationId, type: "preco_fora_da_curva",
      severity: "alto", description: "Um dos preços desvia mais de 50% da média.",
      explanation: `Média ${outlier.average.toFixed(2)}. Verifique a fonte antes de usar.`,
      correlationId: params.correlationId,
    }));
  }
  if (params.supplierValues.length < 3) {
    risks.push(createItemRisk({
      itemId: "pending", organizationId: params.organizationId, type: "baixa_competitividade",
      severity: "medio", description: "Menos de 3 fornecedores na pesquisa.",
      explanation: "Amostra pequena pode comprometer a estimativa. Recomenda-se ampliar as fontes.",
      correlationId: params.correlationId,
    }));
  }

  const specifications = suggestSpecifications(params.description);

  const item = createIntelligentItem({
    processId: params.processId, organizationId: params.organizationId, sourceResearchId: params.researchId,
    description: params.description, quantity: params.quantity, unit: params.unit, averagePrice: avg,
    suppliers: params.supplierValues, suggestedCATMAT: suggested?.catmatCode ?? null,
    alternativeCATMAT: alternatives.map(a => a.catmatCode), specifications,
    risks: risks.map(r => r.description), recommendations: [], correlationId: params.correlationId,
  });

  // Recomendações fundamentadas (reasoning/explainability/provenance/confidence/rejectable)
  const recommendations: ItemRecommendation[] = [];
  recommendations.push(createItemRecommendation({
    itemId: item.id, organizationId: params.organizationId, type: "especificacao",
    summary: "Usar especificação mínima com equivalentes.",
    reasoning: "Reduz risco de direcionamento e amplia competitividade.",
    explainability: "Baseado em boas práticas da Lei 14.133/2021.",
    provenance: "kernel", confidence: 0.7, correlationId: params.correlationId,
  }));

  // Persistência (graceful)
  const finalMatches = matches.map(m => ({ ...m, itemId: item.id }));
  const finalRisks = risks.map(r => ({ ...r, itemId: item.id }));
  await insertIntelligentItem(item);
  for (const m of finalMatches) await insertCatmatMatch(m);
  for (const rec of recommendations) await insertItemRecommendation(rec);
  for (const r of finalRisks) await insertItemRisk(r);

  return { item, catmatMatches: finalMatches, recommendations, risks: finalRisks };
}

/**
 * Monta o Item Panel (os 13 blocos): pesquisa, histórico, CATMAT sugerido +
 * alternativas, especificações, riscos, recomendações (reasoning/explainability), etc.
 */
export async function getItemPanel(itemId: string, organizationId: number): Promise<{
  item: IntelligentProcurementItem | null;
  /** Sugestões persistidas com verificação contra a evidência oficial (`verified`, fonte, tipo, data da consulta). */
  catmat: VerifiedSuggestion[];
  recommendations: Array<{ id: string; type: string; summary: string; reasoning: string; explainability: string; provenance: string; confidence: number; accepted: boolean | null }>;
  risks: Array<{ id: string; type: string; severity: string; description: string; explanation: string }>;
  history: Array<{ id: string; object: string; year: number; winningSupplier: string; homologatedPrice: number; catmatUsed: string; outcome: string }>;
  graphNodeIds: string[];
  /**
   * R9 / SEM-054 — o que a aprovação confirmaria: estado da fonte, bloqueio (se houver), preço que vira a
   * referência canônica (média das cotações válidas, CENTAVOS) e cotações fora da curva.
   */
  governance: {
    sourceState: string; sourceStateReason: string | null; approvalBlock: ItemApprovalBlock | null;
    referencePriceCents: number; validQuoteCount: number; priceOutliers: PriceOutlier[];
    /** M8 hardening — cotações com preço de fonte FICTÍCIA (demonstrativas). */
    fictitiousQuoteCount: number;
    /** M8 (política de 20/10/2026) — contagem por proveniência efetiva das cotações com preço. */
    quoteProvenance: QuoteProvenanceCounts | null;
    /** Texto honesto do conjunto de cotações (nunca "válidas" só por ter preço). */
    quoteSetText: string;
    /**
     * `FICTITIOUS_SOURCE` ⇒ o preço médio deste item NÃO vira referência institucional nem entra em documento oficial
     * (a aprovação operacional continua disponível). null ⇒ sem bloqueio (inclui homologação sintética autorizada).
     */
    referenceBlockedReason: "FICTITIOUS_SOURCE" | null;
  } | null;
}> {
  const item = await getIntelligentItem(itemId, organizationId);
  const [catmat, recommendations, risks] = await Promise.all([
    listVerifiedSuggestions(itemId, organizationId),
    listRecommendations(itemId, organizationId),
    listItemRisks(itemId, organizationId),
  ]);
  const history = item ? await listItemHistory(item.processId, organizationId) : [];
  const graphNodes = item ? await searchKnowledgeNodes(organizationId, { query: item.description, limit: 8 }) : [];
  const source = item ? await getIntelligentItemSourceState(item.id, organizationId) : null;
  // Fornecedores persistidos em REAIS → CENTAVOS explicitamente (contrato monetário do cliente).
  const quotesCents = item ? item.suppliers.map(s => ({ name: s.name, valueCents: reaisToCents(s.value) })) : [];
  const provenance = item ? await listQuoteProvenance(organizationId, item.suppliers.map(s => s.quoteId ?? "")) : new Map();
  const quoteProvenance = item ? quoteProvenanceCounts(item.suppliers, provenance) : null;
  const referenceBlocked = (quoteProvenance?.ficticia ?? 0) > 0 && !(await demonstrativePricesAllowed(organizationId));
  const governance = item ? {
    sourceState: source?.sourceState ?? "current", sourceStateReason: source?.sourceStateReason ?? null,
    approvalBlock: itemApprovalBlock(source?.sourceState ?? "current"),
    referencePriceCents: reaisToCents(item.averagePrice),
    validQuoteCount: quotesCents.filter(q => q.valueCents > 0).length,
    priceOutliers: findPriceOutliers(quotesCents),
    fictitiousQuoteCount: quoteProvenance?.ficticia ?? 0,
    quoteProvenance,
    quoteSetText: quoteProvenance ? describeQuoteSet(quoteProvenance) : "",
    referenceBlockedReason: referenceBlocked ? "FICTITIOUS_SOURCE" as const : null,
  } : null;
  return { item, catmat, recommendations, risks: item ? deriveItemRisks(item.id, risks, quoteProvenance) : risks, history, graphNodeIds: graphNodes.map(n => n.id), governance };
}
