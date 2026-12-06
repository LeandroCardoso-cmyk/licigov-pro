/**
 * PROMPT 11 / INT-001 — Itens Inteligentes a partir dos Itens da contratação (sem depender da Pesquisa de Preços).
 *
 * Reutiliza o núcleo existente (sem segundo núcleo de itens):
 *  - `intelligent_items` recebe, para cada Item da contratação ATIVO ainda sem evidência vinculada, um Item Inteligente
 *    DERIVADO (id determinístico — `intelligentItemIdForProcurementItem`), sem cotações e sem preço (status `pendente`);
 *  - o vínculo é o MESMO já usado pela Pesquisa (`procurement_item_source_links`, `sourceType = price_research`,
 *    `sourceId = id do Item Inteligente`): quando cotações chegarem e forem reconciliadas no item derivado (regra de
 *    identidade existente — legado único com a mesma descrição), o preço flui ao Item da contratação pelo caminho
 *    canônico (`priceLinks` do contexto) e o candidato aparece como "já vinculado" — sem duplicidade;
 *  - CATMAT/CATSER, recomendações, riscos e o painel do item passam a funcionar porque operam sobre o id do Item
 *    Inteligente.
 *
 * Garantias: organizationId SEMPRE do contexto; escrita numa transação com retry de deadlock; inserts idempotentes
 * (PK/UNIQUE + no-op) — replays e chamadas concorrentes convergem; nenhum preço é criado (média 0 ⇒ "sem preço",
 * nunca R$ 0,00 de referência — o contexto canônico exige cotação aprovada com valor); itens decididos ou com
 * cotações NUNCA são reescritos aqui.
 */
import { businessDomainOfSubject } from "../db/contractingSubject";
import { createHash } from "crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { catmatDecisionsTable, intelligentItemsTable } from "../../drizzle/schema";
import { getDb } from "../db/connection";
import { toDbDatetime } from "../db/institutionalConsultations";
import { listProcurementItems, listProcurementLots, listItemSourceLinks, insertSourceLinkIfAbsent, lockItem } from "../db/procurementItems";
import type { ProcurementExecutor } from "../db/procurement";
import { getIntelligentItem, recordProcessEvent } from "../db/procurement";
import { itemFingerprint } from "../domain/procurementItems";
import { intelligentItemLogicalKey } from "../domain/priceQuoteConsolidation";
import {
  intelligentItemIdForProcurementItem, isEmptyDerivedIntelligentItem, analyzeItemSpecification, specificationSuggestions, reviewImprovedDescription,
  type ItemSpecificationAnalysis,
} from "../domain/contractItemIntelligence";
import { runTransactionWithDeadlockRetry } from "./transactionDeadlockRetry";
import { executeCognitiveTask } from "./aiExecutionEngine";
import { ITEM_DESCRIPTION_RESPONSE_SCHEMA, interpretItemDescriptionOutput } from "../domain/itemDescriptionProposalContract";
import { serviceLogger } from "./observabilityService";

const log = serviceLogger("ContractItemIntelligenceService");
const h = (s: string, n: number) => createHash("sha256").update(s).digest("hex").slice(0, n);

/** Mesma chave de fonte que `priceResearchCandidateSources` calcula para o Item Inteligente (match exato do vínculo). */
export function derivedSourceItemKey(description: string, unit: string): string {
  return h(intelligentItemLogicalKey({ description, unit, quantity: null }), 32);
}

export interface ContractItemsSyncResult {
  readonly created: string[];
  readonly refreshed: string[];
  readonly linkedToExisting: number;
  readonly activeContractItems: number;
}

export interface ContractItemsSyncState {
  /** Itens da contratação ativos sem Item Inteligente vinculado (aguardando preparação para análise). */
  readonly pendingContractItems: number;
  /** Mapa Item Inteligente → Item da contratação, com a POSIÇÃO OFICIAL (1-based, lote → ordinal) do item ativo. */
  readonly links: ReadonlyMap<string, { procurementItemId: string; ordinal: number; lotId: string | null; status: string }>;
  /** Itens Inteligentes DERIVADOS cujo Item da contratação foi retirado (ocultados da análise; decisão preservada). */
  readonly withdrawnDerived: ReadonlySet<string>;
  /** Derivados cujo Item da contratação já tem Item Inteligente da Pesquisa vinculado (evidência real substitui a análise sem preço). */
  readonly supersededDerived: ReadonlySet<string>;
  /** PROMPT 15 — especificação VIGENTE do Item da contratação ativo de cada Item Inteligente DERIVADO (divergência ⇒ análise desatualizada). */
  readonly derivedSpecification: ReadonlyMap<string, { description: string; unit: string }>;
}

/** PROMPT 15 — comparação MATERIAL de especificação. */
// Reutiliza o MESMO critério de materialidade do PROMPT 14.1 (`itemFingerprint`: caixa, espaços e pontuação final são formais).
export function specificationDiverges(a: { description: string | null; unit: string | null }, b: { description: string; unit: string }): boolean {
  return itemFingerprint(a.description ?? "", a.unit ?? "") !== itemFingerprint(b.description, b.unit);
}

/** PROMPT 15 — digest da especificação VIGENTE do Item da contratação (a UI devolve o que exibiu ao aprovar). */
export function specificationDigest(spec: { description: string; unit: string }): string {
  return h(itemFingerprint(spec.description, spec.unit), 24);
}

/**
 * PROMPT 15 — a aprovação técnica vale para a especificação que o aprovador VIU. Quando o Item da contratação mudou
 * materialmente depois da preparação do Item Inteligente (a reabertura em si é o mecanismo do PROMPT 14.1 — `updateItem`
 * devolve o item a "em análise"), a nova aprovação só é aceita se vier vinculada ao digest da especificação VIGENTE exibida
 * pela listagem (`specificationDivergence.digest`). Sem ele (tela antiga, aba desatualizada) ⇒ recusa explícita com a
 * diferença: uma aprovação nunca é registrada sobre a descrição desatualizada sem que a vigente tenha sido apresentada.
 * Devolve a especificação vigente avaliada (para o registro do evento) ou null quando não há divergência.
 */
export async function assertDerivedSpecificationAcknowledged(
  organizationId: number, item: { id: string; processId: string; description: string | null; unit: string | null }, acknowledgedDigest: string | null,
  /** PROMPT 15.1 / Frente B — dentro da transação da aprovação: o Item da contratação de origem é relido SOB LOCK (FOR UPDATE),
   *  a mesma trava de `updateProcurementItem` — a especificação confirmada é a persistida no commit, sem janela. */
  executor?: ProcurementExecutor,
): Promise<{ description: string; unit: string } | null> {
  const items = (await listProcurementItems(organizationId, item.processId, executor)).filter((i) => i.status === "active");
  const candidate = items.find((i) => intelligentItemIdForProcurementItem(organizationId, item.processId, i.id) === item.id);
  const locked = candidate && executor ? await lockItem(executor, organizationId, item.processId, candidate.id) : null;
  const source = executor ? (locked && locked.status === "active" ? locked : null) : candidate;
  if (!source || !specificationDiverges(item, source)) return null;
  if (acknowledgedDigest && acknowledgedDigest === specificationDigest(source)) return { description: source.description, unit: source.unit };
  throw new TRPCError({
    code: "PRECONDITION_FAILED",
    message: `A especificação do Item da contratação mudou depois da preparação desta análise (vigente: "${source.description}" / ${source.unit}). Recarregue a lista e aprove a especificação vigente exibida.`,
  });
}

/**
 * Estado de leitura (sem escrita): quais Itens Inteligentes estão vinculados a quais Itens da contratação e quantos
 * itens ainda aguardam preparação. Usado pela listagem para ordenar pela ordem oficial e orientar o estado vazio.
 */
export async function readContractItemsSyncState(organizationId: number, processId: string): Promise<ContractItemsSyncState> {
  const [items, links, lots] = await Promise.all([
    listProcurementItems(organizationId, processId), listItemSourceLinks(organizationId, processId), listProcurementLots(organizationId, processId),
  ]);
  // PROMPT 11 / DOC-008 — posição OFICIAL (mesma do contexto canônico/DFD): lotes ativos por ordinal → sem lote → ordinal → id.
  const lotOrder = new Map(lots.filter((l) => l.status === "active").sort((a, b) => a.ordinal - b.ordinal).map((l, i) => [l.id, i]));
  const official = items.filter((i) => i.status === "active").sort((a, b) => {
    const la = a.lotId !== null && lotOrder.has(a.lotId) ? lotOrder.get(a.lotId)! : Number.MAX_SAFE_INTEGER;
    const lb = b.lotId !== null && lotOrder.has(b.lotId) ? lotOrder.get(b.lotId)! : Number.MAX_SAFE_INTEGER;
    return la - lb || a.ordinal - b.ordinal || (a.id < b.id ? -1 : 1);
  });
  const position = new Map(official.map((it, i) => [it.id, i + 1]));
  const byId = new Map(items.map((i) => [i.id, { ...i, ordinal: position.get(i.id) ?? i.ordinal }]));
  const map = new Map<string, { procurementItemId: string; ordinal: number; lotId: string | null; status: string }>();
  const linkedItems = new Set<string>();
  const researchLinked = new Set<string>();
  for (const l of links) {
    if (l.sourceType !== "price_research") continue;
    const it = byId.get(l.itemId);
    if (!it) continue;
    linkedItems.add(it.id);
    if (l.sourceId !== intelligentItemIdForProcurementItem(organizationId, processId, it.id)) researchLinked.add(it.id);
    if (!map.has(l.sourceId) || it.status === "active") map.set(l.sourceId, { procurementItemId: it.id, ordinal: it.ordinal, lotId: it.lotId, status: it.status });
  }
  // Auditoria P1 — Item da contratação que JÁ tem Item Inteligente da Pesquisa vinculado: o derivado (análise técnica sem preço) foi
  // substituído pela evidência real; sai da listagem (nada é apagado; o chamador ainda o oculta só se não houver decisão própria).
  const supersededDerived = new Set<string>([...researchLinked].map((pi) => intelligentItemIdForProcurementItem(organizationId, processId, pi)));
  const derivedSpecification = new Map(items.filter((i) => i.status === "active")
    .map((i) => [intelligentItemIdForProcurementItem(organizationId, processId, i.id), { description: i.description, unit: i.unit }] as const));
  const withdrawnDerived = new Set<string>();
  for (const it of items) {
    if (it.status !== "active") withdrawnDerived.add(intelligentItemIdForProcurementItem(organizationId, processId, it.id));
  }
  const pendingContractItems = items.filter((i) => i.status === "active" && !linkedItems.has(i.id)).length;
  return { pendingContractItems, links: map, withdrawnDerived, supersededDerived, derivedSpecification };
}

/**
 * Prepara para análise técnica os Itens da contratação ativos que ainda não têm Item Inteligente vinculado.
 * Idempotente e seguro sob concorrência. Atualiza descrição/unidade do derivado SÓ enquanto ele não tem cotações nem
 * decisão (pendente/em análise) — depois disso a descrição do Item da contratação muda pelo caminho governado e a
 * análise acompanha na próxima preparação.
 */
export async function syncContractItemsToIntelligence(p: {
  organizationId: number; processId: string; actorUserId: number; correlationId: string;
}): Promise<ContractItemsSyncResult> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Persistência indisponível; nada foi preparado." });
  const org = p.organizationId;
  const pid = p.processId;
  const now = toDbDatetime(new Date().toISOString()) ?? new Date().toISOString();

  const result = await runTransactionWithDeadlockRetry({ label: "contract_items.sync_intelligence", organizationId: org, correlationId: p.correlationId }, () => db.transaction(async (tx) => {
    const items = (await listProcurementItems(org, pid, tx)).filter((i) => i.status === "active");
    const links = await listItemSourceLinks(org, pid, tx);
    const priceLinked = new Set(links.filter((l) => l.sourceType === "price_research").map((l) => l.itemId));
    const derivedIds = items.map((i) => intelligentItemIdForProcurementItem(org, pid, i.id));
    const existing = derivedIds.length === 0 ? [] : await tx.select().from(intelligentItemsTable)
      .where(and(eq(intelligentItemsTable.organizationId, org), eq(intelligentItemsTable.processId, pid), inArray(intelligentItemsTable.id, derivedIds)))
      .for("update");
    const existingById = new Map(existing.map((r) => [r.id, r]));
    // Auditoria P1 — item com classificação já DECIDIDA (ledger) nunca tem a descrição reescrita em silêncio.
    const decidedCatalog = new Set(derivedIds.length === 0 ? [] : (await tx.select({ itemId: catmatDecisionsTable.itemId }).from(catmatDecisionsTable)
      .where(and(eq(catmatDecisionsTable.organizationId, org), inArray(catmatDecisionsTable.itemId, derivedIds)))).map((r) => r.itemId));
    // Vínculo do derivado já existente para o item (um ÚNICO vínculo por item — nunca um novo a cada edição de descrição).
    const derivedLinked = new Set(links.filter((l) => l.sourceType === "price_research" && l.sourceId === intelligentItemIdForProcurementItem(org, pid, l.itemId)).map((l) => l.itemId));
    const created: string[] = [];
    const refreshed: string[] = [];
    let linkedToExisting = 0;

    for (const it of items) {
      const id = intelligentItemIdForProcurementItem(org, pid, it.id);
      const row = existingById.get(id);
      if (!row) {
        // Item que veio da Pesquisa (ou já analisado por outro Item Inteligente): a evidência já existe — nada a criar.
        if (priceLinked.has(it.id)) { linkedToExisting++; continue; }
        const analysis = analyzeItemSpecification({ description: it.description, unit: it.unit });
        await tx.insert(intelligentItemsTable).values({
          id, organizationId: org, processId: pid, sourceResearchId: "",
          description: it.description, quantity: "0", unit: it.unit.slice(0, 30), averagePrice: "0",
          suppliers: "[]", suggestedCatmat: null, alternativeCatmat: "[]",
          specifications: JSON.stringify(specificationSuggestions(analysis)), risks: "[]", recommendations: "[]",
          status: "pendente", approvedBy: null, enrichmentStatus: "done", sourceState: "current",
          correlationId: p.correlationId.slice(0, 64), createdAt: now, updatedAt: now,
        }).onDuplicateKeyUpdate({ set: { id: sql`${intelligentItemsTable.id}` } });
        created.push(id);
      } else {
        const noQuotes = isEmptyDerivedIntelligentItem(row);
        const undecided = (row.status === "pendente" || row.status === "em_analise") && !row.suggestedCatmat && !decidedCatalog.has(id);
        if (noQuotes && undecided && (row.description !== it.description || row.unit !== it.unit)) {
          const analysis = analyzeItemSpecification({ description: it.description, unit: it.unit });
          await tx.update(intelligentItemsTable).set({
            description: it.description, unit: it.unit.slice(0, 30),
            specifications: JSON.stringify(specificationSuggestions(analysis)), updatedAt: now,
          }).where(and(eq(intelligentItemsTable.id, id), eq(intelligentItemsTable.organizationId, org)));
          refreshed.push(id);
        }
      }
      if (derivedLinked.has(it.id)) continue;
      // Chave da fonte = descrição/unidade do Item Inteligente como ficou (o casamento posterior também usa o sourceId estável).
      const desc = row && !refreshed.includes(id) ? (row.description ?? it.description) : it.description;
      const unit = row && !refreshed.includes(id) ? row.unit : it.unit;
      await insertSourceLinkIfAbsent(tx, org, pid, {
        itemId: it.id, sourceType: "price_research", sourceId: id, sourceItemKey: derivedSourceItemKey(desc, unit),
        sourceDigest: h(JSON.stringify([desc, unit, null]), 32), sourceQuantity: null,
        sourceDescription: desc, sourceUnit: unit, sourceLotCode: null, createdBy: p.actorUserId,
      }, p.correlationId);
    }
    if (created.length > 0) {
      await recordProcessEvent({
        organizationId: org, processId: pid, eventType: "update", actor: String(p.actorUserId),
        summary: `Itens Inteligentes: ${created.length} item(ns) da contratação preparado(s) para análise técnica (sem depender da Pesquisa de Preços).`,
        correlationId: p.correlationId, idempotencyKey: `contract-items-sync:${pid}:${h(created.sort().join(","), 24)}`,
      }, tx);
    }
    return { created, refreshed, linkedToExisting, activeContractItems: items.length };
  }));
  log.info("contract_items_sync", { organizationId: org, processId: pid, correlationId: p.correlationId, created: result.created.length, refreshed: result.refreshed.length });
  return result;
}

/** Pós-escrita best-effort (Itens da contratação criados/editados): nunca derruba a operação principal. */
export async function syncContractItemsBestEffort(p: { organizationId: number; processId: string; actorUserId: number; correlationId: string }): Promise<void> {
  try {
    await syncContractItemsToIntelligence(p);
  } catch (err) {
    log.warn("contract_items_sync_failed", { organizationId: p.organizationId, processId: p.processId, correlationId: p.correlationId, error: err instanceof Error ? err.message : String(err) });
  }
}

export interface DescriptionImprovementProposal {
  readonly itemId: string;
  readonly procurementItemId: string | null;
  readonly original: string;
  readonly proposed: string;
  readonly alerts: readonly string[];
  /** Atributos que a Administração ainda precisa definir (contrato da IA; nunca viram fato). */
  readonly pending: readonly string[];
  /** Proveniência: execução cognitiva (AIExecutionEngine) e versão do contrato de saída. */
  readonly executionId: string;
  readonly contractVersion: string;
  readonly analysis: ItemSpecificationAnalysis;
  /** Natureza: proposta da IA — só vira fato quando a pessoa aplica (edição governada do Item da contratação). */
  readonly nature: "proposta_ia";
}

/** Orçamento de saída da proposta (um parágrafo + pendências) e da ÚNICA nova tentativa após corte por limite. */
const PROPOSAL_OUTPUT_TOKENS = 1536;
const PROPOSAL_RETRY_OUTPUT_TOKENS = 3072;

/**
 * Proposta de descrição aprimorada (IA supervisionada, via Cognitive Kernel). NADA é gravado: a tela compara original ×
 * proposta, mostra os alertas e a pessoa decide aplicar pela edição governada do Item da contratação (CAS por revisão).
 */
export async function proposeItemDescriptionImprovement(p: {
  organizationId: number; itemId: string; actorUserId: number; correlationId: string;
}): Promise<DescriptionImprovementProposal> {
  const item = await getIntelligentItem(p.itemId, p.organizationId);
  if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "Item não encontrado." });
  const state = await readContractItemsSyncState(p.organizationId, item.processId);
  const link = state.links.get(item.id) ?? null;
  // Auditoria P1 — a proposta parte do texto que SERÁ substituído: a descrição vigente do Item da contratação vinculado.
  const contractItem = link && link.status === "active"
    ? (await listProcurementItems(p.organizationId, item.processId)).find((x) => x.id === link.procurementItemId) ?? null : null;
  const baseDescription = contractItem?.description ?? item.description;
  const baseUnit = contractItem?.unit ?? item.unit;
  const analysis = analyzeItemSpecification({ description: baseDescription, unit: baseUnit });
  const findings = analysis.findings.map((f) => `- ${f.message} Sugestão: ${f.suggestion}`).join("\n") || "- Nenhuma lacuna evidente.";
  const query = `Você é especialista em especificação técnica de itens para contratações públicas (Lei nº 14.133/2021, art. 40, § 1º, e art. 41).

DESCRIÇÃO ATUAL DO ITEM: ${baseDescription}
UNIDADE DE FORNECIMENTO: ${baseUnit}
CATEGORIA RECONHECIDA: ${analysis.category ?? "não identificada"}
LACUNAS IDENTIFICADAS PELA ANÁLISE TÉCNICA:
${findings}

Reescreva a descrição do item em UM parágrafo objetivo, no padrão "OBJETO, característica 1, característica 2, …", para permitir julgamento objetivo das propostas e verificação no recebimento.
Regras obrigatórias:
1. Preserve todas as características já informadas. Não indique marca nem modelo; não use termos subjetivos ("boa qualidade", "primeira linha").
2. NÃO invente medidas, quantidades, prazos ou valores que não estejam na descrição atual. Onde um atributo essencial faltar, escreva o marcador [definir: nome do atributo] (pode indicar o valor usual entre parênteses como sugestão, ex.: "[definir: gramatura (usual 75 g/m²)]").
3. Requisitos proporcionais ao objeto — sem excesso que restrinja a competição.
Responda com o JSON do schema: "descricao" (a descrição reescrita, completa, terminada em ponto final) e "pendencias" (atributos a definir pela Administração).`;
  // PROMPT 14 (Frente D) — contrato estruturado + integridade ANTES da apresentação. Orçamento compatível com UM
  // parágrafo (o teto de 512 tokens cortava a resposta); no máximo UMA nova tentativa, e só quando o provider cortou
  // por limite de tokens (custo limitado). Resposta inválida NUNCA vira proposta: a descrição original é preservada.
  // Auditoria P14 (P1) — cada tentativa tem correlationId PRÓPRIO: o id da execução deriva de tenant+correlationId+replayHash,
  // e reutilizá-lo fazia a proveniência da 2ª tentativa ser descartada (o ledger guardava só a resposta truncada).
  // PROMPT 15 — proveniência no domínio REAL do sujeito do item (Licitação ou Contratação Direta).
  const subjectDomain = await businessDomainOfSubject(p.organizationId, item.processId);
  const run = (maxOutputTokens: number, attempt: number) => executeCognitiveTask({
    task: "DOCUMENT_IMPROVEMENT", tenantId: p.organizationId, userId: String(p.actorUserId),
    correlationId: attempt === 1 ? p.correlationId : `${p.correlationId}:retry${attempt - 1}`,
    businessDomain: subjectDomain, query, responseType: "text", maxOutputTokens, processId: item.processId,
    responseSchema: ITEM_DESCRIPTION_RESPONSE_SCHEMA as unknown as { name: string; schema: Record<string, unknown> },
  });
  let exec = await run(PROPOSAL_OUTPUT_TOKENS, 1);
  let attempts = 1;
  if (exec.context.outcome.finishReason === "max_tokens") { exec = await run(PROPOSAL_RETRY_OUTPUT_TOKENS, 2); attempts = 2; }
  const out = interpretItemDescriptionOutput({
    raw: exec.response.content, finishReason: exec.context.outcome.finishReason, originalDescription: baseDescription,
  });
  if (!out.ok) {
    log.warn("item_description_proposal_rejected", { reason: out.reason, attempts, correlationId: p.correlationId, contractVersion: out.contractVersion });
    throw new TRPCError({ code: "UNPROCESSABLE_CONTENT", message: out.message, cause: { reason: out.reason } });
  }
  const proposed = out.description;
  return {
    itemId: item.id, procurementItemId: contractItem?.id ?? null, original: baseDescription, proposed,
    pending: out.pending, executionId: exec.context.id, contractVersion: out.contractVersion,
    alerts: reviewImprovedDescription(baseDescription, proposed), analysis, nature: "proposta_ia",
  };
}
