/**
 * Sprint 5.1 — Processo Licitatório Persistence Repository
 *
 * Persistência real (Drizzle/MySQL) do processo, pesquisa de preços, itens
 * inteligentes, CATMAT, recomendações, riscos, histórico, timeline e documentos.
 * Padrão getDb(): degrada graciosamente sem DB. Multi-tenant por organization_id.
 */

import { identityAdmits, registerContractingSubjectTx } from "./contractingSubject";
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { createHash, randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { getDb } from "./connection";
import { toDbDatetime, fromDbDatetime } from "./institutionalConsultations";
import {
  procurementProcessesTable,
  priceResearchTable,
  priceResearchItemsTable,
  intelligentItemsTable,
  itemCatmatMatchesTable,
  itemRecommendationsTable,
  itemRisksTable,
  itemHistoryTable,
  processTimelineTable,
  generatedDocumentsTable,
  generatedDocumentEditsTable,
  procurementItemSourceLinksTable,
  procurementItemsTable,
} from "../../drizzle/schema";
import { draftContentHash } from "../domain/generatedDocument";
import { withHumanEditMarker } from "../domain/humanEditMarker";
import { ProcessAlreadyExistsError } from "../domain/processCreateContract";
import { reaisToCents } from "../domain/money";
import { normalizeCatalogDescription } from "../domain/officialCatalog";
import type { ProcurementWorkspace, ProcessStage, ProcessStatus, StartOption } from "../domain/procurementProcess";
import { FICTITIOUS_QUOTE_MARKER, type PriceResearchWorkspace, type PriceResearchItem } from "../domain/priceResearch";
import { countProvenance, effectiveQuoteProvenance, isQuoteProvenanceKind, type QuoteProvenanceCounts } from "../domain/quoteProvenance";
import type { IntelligentProcurementItem, ItemStatus, IntelligentItemSupplier } from "../domain/intelligentItem";
import type { CATMATMatch } from "../domain/catmatMatching";
import type { ItemRecommendation, ItemRisk } from "../domain/itemRecommendation";
import type { GeneratedDocument } from "../domain/generatedDocument";

// C.4A — executor aceita a conexão (db) ou uma transação (tx), permitindo compor a persistência
// documental atomicamente (insertGeneratedDocument + official + timeline + idempotency numa única tx).
// Quando ausente, usa getDb() — assinatura compatível com todos os callers existentes.
type ProcDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type ProcurementExecutor = ProcDb | Parameters<Parameters<ProcDb["transaction"]>[0]>[0];

function parseArr<T>(raw: string | null): T[] {
  if (!raw) return [];
  try { const p = JSON.parse(raw); return Array.isArray(p) ? p as T[] : []; } catch { return []; }
}

/**
 * Conversão de data na FRONTEIRA DO BANCO (reutiliza os helpers oficiais do
 * projeto — mesma convenção do repositório de consultas institucionais).
 *
 * Causa-raiz da falha de criação do Processo Licitatório canônico (PR B): o
 * domínio produz timestamps via `new Date().toISOString()` (com separador `T` e
 * sufixo `Z`), que colunas MySQL `DATETIME(3)` em modo estrito rejeitam
 * ("Incorrect datetime value"). O pipeline legado nunca inseria datetime
 * explícito (usava o default do banco), por isso o bug só aparece no fluxo
 * canônico recém-conectado. `toDb` normaliza na escrita; `fromDbDatetime` volta
 * a ISO na leitura (round-trip). Timestamps do domínio são sempre ISO válidos.
 */
const toDb = (iso: string): string => toDbDatetime(iso) ?? iso;
const fromDb = (v: string): string => fromDbDatetime(v) ?? v;

// ─── Process ─────────────────────────────────────────────────────────────────

/**
 * ER_DUP_ENTRY (1062) do MySQL/MariaDB, inclusive encapsulado pelo driver/drizzle (`cause`).
 * R3 / PR-05 — usado pelos criadores canônicos para traduzir colisão de chave natural em CONFLICT.
 */
export function isDuplicateKeyError(err: unknown): boolean {
  let e: unknown = err;
  for (let i = 0; i < 4 && e; i++) {
    const x = e as { code?: string; errno?: number; cause?: unknown };
    if (x.code === "ER_DUP_ENTRY" || x.errno === 1062) return true;
    e = x.cause;
  }
  return false;
}

/**
 * R3 / PR-05 (SEM-002) — CRIA o processo com INSERT PURO. Nunca é upsert: antes, `onDuplicateKeyUpdate`
 * devolvia um processo existente (mesmo emitido) à etapa inicial/"rascunho" e trocava a modalidade.
 * Colisão da PK determinística (`plp:org:número` = chave natural) ⇒ `ProcessAlreadyExistsError`, sem escrita.
 * Contrato completo em `server/domain/processCreateContract.ts`.
 */
export async function insertProcess(p: ProcurementWorkspace, executor?: ProcurementExecutor): Promise<ProcurementWorkspace | null> {
  const db = executor ?? await getDb();
  if (!db) return null;
  try {
    await db.insert(procurementProcessesTable).values({
      id: p.id, organizationId: p.organizationId, processNumber: p.processNumber, object: p.object,
      modality: p.modality, currentStage: p.currentStage, status: p.status, startOption: p.startOption,
      responsibleUser: p.responsibleUser, participants: JSON.stringify(p.participants),
      activeCopilots: JSON.stringify(p.activeCopilots), correlationId: p.correlationId,
      createdAt: toDb(p.createdAt), updatedAt: toDb(p.updatedAt),
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) throw new ProcessAlreadyExistsError(p.id);
    throw err;
  }
  return p;
}

/**
 * DATA-039 (Bloco D) — cria o processo e o SEU evento inicial de timeline ATOMICAMENTE.
 * Evita estado parcial (processo sem evento de criação, ou evento sem processo) em caso de falha
 * entre os dois writes.
 *
 * R3 / PR-05 — a unicidade é ESTRUTURAL (sem check-then-insert / sem janela TOCTOU): o processo tem id
 * DETERMINÍSTICO `plp:org:número` (PRIMARY KEY) e é criado por INSERT PURO. Uma segunda criação — sequencial
 * ou CONCORRENTE — colide na PK; a transação inteira é revertida e a função lança `ProcessAlreadyExistsError`
 * sem escrever nada (processo, evento ou efeitos de `withinTx`). Decidir entre convergência (retry idempotente
 * da mesma criação) e CONFLICT é responsabilidade do router, que relê o existente (ver processCreateContract).
 * Multi-tenant: o id inclui `organizationId`, então tenants distintos com o mesmo número nunca colidem.
 *
 * FAIL-CLOSED: operação AUTORITATIVA de criação — se o banco estiver indisponível, LANÇA (não finge
 * sucesso). Um "sucesso fantasma" quebraria auditabilidade/determinismo/rastreabilidade. O erro é
 * genérico (sem detalhe de infraestrutura/secret); o router traduz para mensagem institucional e loga
 * o técnico com correlationId. Mesma política das escritas autoritativas do documentVersionService.
 */
export async function createProcessWithInitialEvent(
  p: ProcurementWorkspace,
  event: { eventType: string; actor: string; summary: string; refId?: string; correlationId: string },
  /** Contexto Canônico — efeitos adicionais na MESMA transação (ex.: fatos informados na criação). */
  withinTx?: (tx: ProcurementExecutor) => Promise<void>,
): Promise<ProcurementWorkspace> {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível — criação de processo não persistida (fail-closed).");
  await db.transaction(async (tx) => {
    await insertProcess(p, tx); // INSERT puro: colisão ⇒ ProcessAlreadyExistsError ⇒ rollback de tudo
    // PROMPT 15 — identidade tipada registrada na MESMA transação (id já de outro domínio ⇒ rollback de tudo).
    await registerContractingSubjectTx(tx, { organizationId: p.organizationId, kind: "licitacao", id: p.id, correlationId: p.correlationId });
    await recordProcessEvent({
      organizationId: p.organizationId, processId: p.id,
      eventType: event.eventType, actor: event.actor, summary: event.summary,
      refId: event.refId, correlationId: event.correlationId,
      idempotencyKey: "initial", // evento SINGLETON de criação — id estável
    }, tx);
    if (withinTx) await withinTx(tx);
  });
  return p;
}

export async function getProcess(id: string, orgId: number): Promise<ProcurementWorkspace | null> {
  const db = await getDb();
  if (!db) return null;
  // Pilot Reset B2/B3 (0313): só a geração ATIVA é resolvida pelos caminhos de trabalho. Gerações superadas,
  // descartadas, canceladas ou arquivadas são históricas e imutáveis — nenhuma mutação as alcança por aqui (o
  // histórico é lido pelo router de lifecycle).
  const rows = await db.select().from(procurementProcessesTable)
    .where(and(
      eq(procurementProcessesTable.id, id), eq(procurementProcessesTable.organizationId, orgId),
      eq(procurementProcessesTable.lifecycleState, "active"),
    )).limit(1);
  if (rows.length === 0) return null;
  // PROMPT 15 — identidade tipada: id registrado em outro domínio/órgão, ambíguo ou conflitante NÃO resolve como Licitação
  // (fail-closed); id legado não registrado resolve só se não existir também como workspace da Contratação Direta.
  if (!(await identityAdmits(db, { kind: "licitacao", id, organizationId: orgId }))) return null;
  const r = rows[0];
  return {
    id: r.id, organizationId: r.organizationId, processNumber: r.processNumber, object: r.object ?? "",
    modality: r.modality, currentStage: r.currentStage as ProcessStage, status: r.status as ProcessStatus,
    startOption: r.startOption as StartOption, responsibleUser: r.responsibleUser,
    participants: parseArr<number>(r.participants), activeCopilots: parseArr<ProcurementWorkspace["activeCopilots"][number]>(r.activeCopilots),
    correlationId: r.correlationId, createdAt: fromDb(r.createdAt), updatedAt: fromDb(r.updatedAt),
  };
}

export async function listProcesses(orgId: number, limit = 50): Promise<Array<{ id: string; processNumber: string; object: string; modality: string | null; currentStage: string; status: string; updatedAt: string }>> {
  const db = await getDb();
  if (!db) return [];
  // Ordenação determinística: updatedAt desc + id como desempate estável
  // (a Central depende de ordem previsível — Escopo 3 da PR B).
  const rows = await db.select().from(procurementProcessesTable)
    .where(and(eq(procurementProcessesTable.organizationId, orgId), eq(procurementProcessesTable.lifecycleState, "active")))
    .orderBy(desc(procurementProcessesTable.updatedAt), asc(procurementProcessesTable.id)).limit(limit);
  return rows.map(r => ({ id: r.id, processNumber: r.processNumber, object: r.object ?? "", modality: r.modality, currentStage: r.currentStage, status: r.status, updatedAt: fromDb(r.updatedAt) }));
}

/** Trava (FOR UPDATE) o processo ATIVO do órgão dentro da transação; false = inexistente neste órgão. */
export async function lockActiveProcessTx(tx: ProcurementExecutor, orgId: number, processId: string): Promise<boolean> {
  const rows = await tx.select({ id: procurementProcessesTable.id }).from(procurementProcessesTable)
    .where(and(eq(procurementProcessesTable.organizationId, orgId), eq(procurementProcessesTable.id, processId), eq(procurementProcessesTable.lifecycleState, "active")))
    .for("update").limit(1);
  return rows.length > 0;
}

/** Processos ATIVOS da organização entre os ids informados (tenant-scoped; ids de outra organização não retornam). */
export async function listActiveProcessRefsByIds(orgId: number, ids: readonly string[]): Promise<Array<{ id: string; processNumber: string; object: string }>> {
  if (ids.length === 0) return [];
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select({ id: procurementProcessesTable.id, processNumber: procurementProcessesTable.processNumber, object: procurementProcessesTable.object })
    .from(procurementProcessesTable)
    .where(and(eq(procurementProcessesTable.organizationId, orgId), eq(procurementProcessesTable.lifecycleState, "active"), inArray(procurementProcessesTable.id, [...ids])));
  return rows.map((r) => ({ id: r.id, processNumber: r.processNumber, object: r.object ?? "" }));
}

export async function updateProcessStage(id: string, orgId: number, stage: string, status: string, updatedAt: string): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  await db.update(procurementProcessesTable).set({ currentStage: stage, status, updatedAt: toDb(updatedAt) })
    .where(and(eq(procurementProcessesTable.id, id), eq(procurementProcessesTable.organizationId, orgId), eq(procurementProcessesTable.lifecycleState, "active")));
  return true;
}

// ─── Price research ────────────────────────────────────────────────────────

export async function insertResearch(r: PriceResearchWorkspace, executor?: ProcurementExecutor): Promise<PriceResearchWorkspace | null> {
  const db = executor ?? await getDb();
  if (!db) return null;
  await db.insert(priceResearchTable).values({
    id: r.id, organizationId: r.organizationId, processId: r.processId, source: r.source,
    itemCount: r.itemCount, correlationId: r.correlationId, createdAt: toDb(r.createdAt),
  }).onDuplicateKeyUpdate({ set: { itemCount: r.itemCount } });
  return r;
}

/**
 * M8 — proveniência na REIMPORTAÇÃO da mesma linha (espelho SQL de `mergeReimportedProvenance`): declaração nova de
 * `ficticia` prevalece; mesmo fornecedor + valor já `ficticia`/`verificada` mantém (remover a nota do texto não torna
 * real uma fictícia; reimportar não apaga verificação); conteúdo econômico diferente ⇒ vale a nova. Avaliada ANTES
 * de `supplier`/`value` no mesmo UPDATE (MySQL aplica as atribuições da esquerda para a direita), comparando com a
 * linha EXISTENTE.
 */
export function provenanceOnReimportSql() {
  const t = priceResearchItemsTable;
  return sql`CASE WHEN VALUES(provenance_kind) = 'ficticia' THEN 'ficticia' WHEN ${t.supplier} = VALUES(supplier) AND ${t.value} = VALUES(value) AND ${t.provenanceKind} IN ('ficticia', 'verificada') THEN ${t.provenanceKind} ELSE VALUES(provenance_kind) END`;
}

export async function insertResearchItem(it: PriceResearchItem, executor?: ProcurementExecutor): Promise<PriceResearchItem | null> {
  const db = executor ?? await getDb();
  if (!db) return null;
  await db.insert(priceResearchItemsTable).values({
    id: it.id, organizationId: it.organizationId, researchId: it.researchId, processId: it.processId,
    description: it.description, quantity: String(it.quantity), unit: it.unit, supplier: it.supplier,
    brand: it.brand, model: it.model, value: String(it.value), observations: it.observations,
    source: it.source, provenanceKind: it.provenanceKind, createdAt: toDb(it.createdAt),
  // Hardening P0 — reimportação converge TODO o conteúdo da cotação (antes só valor/quantidade: fornecedor,
  // marca etc. ficavam defasados em relação ao Item Inteligente).
  }).onDuplicateKeyUpdate({ set: {
    provenanceKind: provenanceOnReimportSql(),
    value: String(it.value), quantity: String(it.quantity), description: it.description, unit: it.unit,
    supplier: it.supplier, brand: it.brand, model: it.model, observations: it.observations, source: it.source,
  } });
  return it;
}

/**
 * DATA-039 (Bloco D) — persiste o cabeçalho da pesquisa de preços e TODOS os seus itens brutos
 * ATOMICAMENTE. Uma pesquisa com itens faltando (falha no meio do laço) é um estado corrompido;
 * a transação garante tudo-ou-nada. O enriquecimento (Itens Inteligentes) e o evento de timeline
 * permanecem FORA da transação por serem DERIVADOS/re-executáveis (idempotentes por id) e por
 * envolverem operação pesada (CATMAT/IA) que não deve manter uma transação de banco aberta.
 * Idempotente por onDuplicateKeyUpdate.
 *
 * FAIL-CLOSED: escrita AUTORITATIVA — se o banco estiver indisponível, LANÇA (não finge sucesso).
 * Erro genérico (sem infraestrutura/secret); o router sanitiza e loga o técnico com correlationId.
 */
export async function insertResearchWithItems(
  r: PriceResearchWorkspace,
  items: readonly PriceResearchItem[],
): Promise<PriceResearchWorkspace> {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível — importação de pesquisa não persistida (fail-closed).");
  await db.transaction(async (tx) => {
    await insertResearch(r, tx);
    for (const it of items) await insertResearchItem(it, tx);
  });
  return r;
}

// ─── Intelligent items ────────────────────────────────────────────────────

export async function insertIntelligentItem(it: IntelligentProcurementItem): Promise<IntelligentProcurementItem | null> {
  const db = await getDb();
  if (!db) return null;
  await db.insert(intelligentItemsTable).values({
    id: it.id, organizationId: it.organizationId, processId: it.processId, sourceResearchId: it.sourceResearchId,
    description: it.description, quantity: String(it.quantity), unit: it.unit, averagePrice: String(it.averagePrice),
    suppliers: JSON.stringify(it.suppliers), suggestedCatmat: it.suggestedCATMAT,
    alternativeCatmat: JSON.stringify(it.alternativeCATMAT), specifications: JSON.stringify(it.specifications),
    risks: JSON.stringify(it.risks), recommendations: JSON.stringify(it.recommendations),
    status: it.status, approvedBy: it.approvedBy, correlationId: it.correlationId,
    createdAt: toDb(it.createdAt), updatedAt: toDb(it.updatedAt),
  // P0 piloto — reinserção do MESMO item lógico NUNCA reverte decisão humana: status/approvedBy/CATMAT
  // (antes eram sobrescritos, e um item `aprovado` voltava a `pendente` numa reimportação).
  }).onDuplicateKeyUpdate({ set: { updatedAt: toDb(it.updatedAt) } });
  return it;
}

export async function getIntelligentItem(id: string, orgId: number): Promise<IntelligentProcurementItem | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(intelligentItemsTable)
    .where(and(eq(intelligentItemsTable.id, id), eq(intelligentItemsTable.organizationId, orgId))).limit(1);
  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    id: r.id, organizationId: r.organizationId, processId: r.processId, sourceResearchId: r.sourceResearchId,
    description: r.description ?? "", quantity: Number(r.quantity), unit: r.unit, averagePrice: Number(r.averagePrice),
    suppliers: parseArr<IntelligentItemSupplier>(r.suppliers), suggestedCATMAT: r.suggestedCatmat ?? null,
    alternativeCATMAT: parseArr<string>(r.alternativeCatmat), specifications: parseArr<string>(r.specifications),
    risks: parseArr<string>(r.risks), recommendations: parseArr<string>(r.recommendations),
    status: r.status as ItemStatus, approvedBy: r.approvedBy ?? null, correlationId: r.correlationId,
    createdAt: fromDb(r.createdAt), updatedAt: fromDb(r.updatedAt),
  };
}

/**
 * Itens Inteligentes do processo (tenant-scoped). `averagePrice` em REAIS (DECIMAL(14,2)) — NUNCA centavos.
 * P0 piloto — campos ADITIVOS: `averagePriceCents` (contrato monetário: reaisToCents, sem /100), fornecedores
 * (cotações que compõem a média), `quoteCount` e `enrichmentStatus`.
 */
/**
 * Proveniência gravada de uma cotação (coluna 0319) + marcador textual LEGADO (só fallback de leitura) + o conteúdo
 * econômico ATUAL da linha (fornecedor/valor), para vincular a proveniência ao conteúdo que o item realmente usa.
 */
export interface StoredQuoteProvenance {
  readonly stored: string | null; readonly legacyMarker: boolean;
  readonly supplier?: string; readonly valueCents?: number; readonly legacyNotes?: string | null;
}

/**
 * M8 — proveniência (tenant-scoped) das cotações canônicas referidas pelos fornecedores dos Itens Inteligentes.
 * Somente leitura; a coluna `provenance_kind` é a fonte da verdade, o marcador textual só vale para linhas legadas.
 */
export async function listQuoteProvenance(orgId: number, quoteIds: readonly string[], executor?: ProcurementExecutor): Promise<Map<string, StoredQuoteProvenance>> {
  const ids = [...new Set(quoteIds.filter(Boolean))];
  const db = executor ?? await getDb();
  if (!db || ids.length === 0) return new Map();
  const rows = await db.select({
    id: priceResearchItemsTable.id, kind: priceResearchItemsTable.provenanceKind, obs: priceResearchItemsTable.observations,
    supplier: priceResearchItemsTable.supplier, value: priceResearchItemsTable.value,
  }).from(priceResearchItemsTable)
    .where(and(eq(priceResearchItemsTable.organizationId, orgId), inArray(priceResearchItemsTable.id, ids)));
  return new Map(rows.map((r) => {
    const obs = r.obs ?? "";
    const legacyMarker = obs.includes(FICTITIOUS_QUOTE_MARKER);
    return [r.id, {
      stored: r.kind ?? null, legacyMarker, supplier: r.supplier ?? "", valueCents: reaisToCents(r.value),
      ...(legacyMarker ? { legacyNotes: obs.split(FICTITIOUS_QUOTE_MARKER).join(" ") } : {}),
    }];
  }));
}

/** Contagem, por proveniência EFETIVA, das cotações COM PREÇO (as que compõem a média) de um Item Inteligente. */
export function quoteProvenanceCounts(
  suppliers: readonly IntelligentItemSupplier[], provenance: ReadonlyMap<string, StoredQuoteProvenance>,
): QuoteProvenanceCounts {
  return countProvenance(suppliers.filter((x) => Number(x.value) > 0).map((x) => {
    const row = x.quoteId ? provenance.get(x.quoteId) : undefined;
    // A proveniência da LINHA só descreve o retrato do item quando o conteúdo econômico coincide (um item decidido
    // preserva o retrato antigo enquanto a linha pode ter sido reimportada com outro fornecedor/valor).
    const sameContent = !row || row.supplier === undefined
      || ((row.supplier ?? "").trim() === (x.name ?? "").trim() && row.valueCents === reaisToCents(x.value));
    const snapshot = isQuoteProvenanceKind(x.provenanceKind) ? x.provenanceKind : null;
    const stored = sameContent
      ? (row?.stored === "ficticia" ? "ficticia" : snapshot ?? row?.stored ?? null)
      : snapshot;
    return effectiveQuoteProvenance({
      stored, supplierName: x.name, legacyMarker: sameContent ? row?.legacyMarker : false, legacyNotes: row?.legacyNotes,
    });
  }));
}

/**
 * M8 (emenda de integridade) — FRONTEIRA DECISIVA da elegibilidade de preço na EMISSÃO, dentro da transação do chamador:
 * trava as fontes do processo (FOR SHARE, locks de REGISTRO por chave primária das linhas existentes — sem gap/next-key
 * lock, sem contenção com outros processos/órgãos) e conta, a partir das MESMAS leituras com trava (que veem o último
 * estado CONFIRMADO, independentemente do snapshot da transação), os itens cujo preço deriva de cotação fictícia — sem
 * conexões extras do pool. Ordem ESTÁVEL de aquisição, a mesma dos escritores:
 *   1. price_research_items (upsert de cotação: importação/promoção) →
 *   2. intelligent_items (materialização FOR UPDATE, aprovação CAS, atualização de fonte) →
 *   3. procurement_items (Itens da contratação: status ativo) →
 *   4. procurement_item_source_links (vínculos existentes).
 * Linha NOVA (cotação/item/vínculo ainda inexistente) não fundamenta o conteúdo revisado que está sendo emitido. Espera,
 * timeout ou deadlock ⇒ retry governado/erro explícito — nunca fail-open. Regra idêntica a `fictitiousPriceItemCount`
 * (modo legado: itens aprovados com fictícia; canônico: itens ativos vinculados a evidência aprovada com preço e fictícia).
 */
export async function lockedFictitiousPriceItemCount(
  tx: ProcurementExecutor, orgId: number, processId: string, demonstrativeAllowed: boolean,
): Promise<number> {
  const scopeIds = async <T extends { id: unknown }>(rows: Promise<T[]>) => (await rows).map((r) => r.id);
  const quoteIds = await scopeIds(tx.select({ id: priceResearchItemsTable.id }).from(priceResearchItemsTable)
    .where(and(eq(priceResearchItemsTable.organizationId, orgId), eq(priceResearchItemsTable.processId, processId))));
  const quotes = quoteIds.length ? await tx.select({
    id: priceResearchItemsTable.id, kind: priceResearchItemsTable.provenanceKind, obs: priceResearchItemsTable.observations,
    supplier: priceResearchItemsTable.supplier, value: priceResearchItemsTable.value,
  }).from(priceResearchItemsTable).where(inArray(priceResearchItemsTable.id, quoteIds as string[])).for("share") : [];
  const itemIds = await scopeIds(tx.select({ id: intelligentItemsTable.id }).from(intelligentItemsTable)
    .where(and(eq(intelligentItemsTable.organizationId, orgId), eq(intelligentItemsTable.processId, processId))));
  const items = itemIds.length ? await tx.select({
    id: intelligentItemsTable.id, status: intelligentItemsTable.status, suppliers: intelligentItemsTable.suppliers, averagePrice: intelligentItemsTable.averagePrice,
  }).from(intelligentItemsTable).where(inArray(intelligentItemsTable.id, itemIds as string[])).for("share") : [];
  const pItemIds = await scopeIds(tx.select({ id: procurementItemsTable.id }).from(procurementItemsTable)
    .where(and(eq(procurementItemsTable.organizationId, orgId), eq(procurementItemsTable.processId, processId))));
  const pItems = pItemIds.length ? await tx.select({ id: procurementItemsTable.id, status: procurementItemsTable.status })
    .from(procurementItemsTable).where(inArray(procurementItemsTable.id, pItemIds as string[])).for("share") : [];
  const linkIds = await scopeIds(tx.select({ id: procurementItemSourceLinksTable.id }).from(procurementItemSourceLinksTable)
    .where(and(eq(procurementItemSourceLinksTable.organizationId, orgId), eq(procurementItemSourceLinksTable.processId, processId))));
  const links = linkIds.length ? await tx.select({ itemId: procurementItemSourceLinksTable.itemId, sourceType: procurementItemSourceLinksTable.sourceType, sourceId: procurementItemSourceLinksTable.sourceId })
    .from(procurementItemSourceLinksTable).where(inArray(procurementItemSourceLinksTable.id, linkIds as number[])).for("share") : [];
  if (demonstrativeAllowed) return 0;

  const provenance = new Map<string, StoredQuoteProvenance>(quotes.map((r) => {
    const obs = r.obs ?? "";
    const legacyMarker = obs.includes(FICTITIOUS_QUOTE_MARKER);
    return [r.id, {
      stored: r.kind ?? null, legacyMarker, supplier: r.supplier ?? "", valueCents: reaisToCents(r.value),
      ...(legacyMarker ? { legacyNotes: obs.split(FICTITIOUS_QUOTE_MARKER).join(" ") } : {}),
    }];
  }));
  const approved = items.filter((i) => i.status === "aprovado").map((i) => {
    const suppliers = parseArr<IntelligentItemSupplier>(i.suppliers);
    return {
      id: i.id, fictitious: quoteProvenanceCounts(suppliers, provenance).ficticia,
      priced: reaisToCents(i.averagePrice) > 0 && suppliers.some((x) => Number(x.value) > 0),
    };
  });
  const active = new Set(pItems.filter((p) => p.status === "active").map((p) => p.id));
  if (active.size === 0) return approved.filter((a) => a.fictitious > 0).length;
  const blockedEvidence = new Set(approved.filter((a) => a.fictitious > 0 && a.priced).map((a) => a.id));
  const blockedItems = new Set(links.filter((l) => l.sourceType === "price_research" && active.has(l.itemId) && blockedEvidence.has(l.sourceId)).map((l) => l.itemId));
  return blockedItems.size;
}

export async function listIntelligentItems(processId: string, orgId: number): Promise<Array<{
  id: string; description: string; quantity: number; unit: string; averagePrice: number; suggestedCATMAT: string | null; status: string;
  averagePriceCents: number; suppliers: IntelligentItemSupplier[]; quoteCount: number; fictitiousQuoteCount: number;
  /** M8 — cotações LEGADAS com o marcador antigo sem declaração explícita: [REVISAR] no documento, sem bloqueio. */
  suspectedQuoteCount: number;
  /** M8 — cotações com preço por proveniência efetiva (fictícias nunca compõem referência institucional). */
  quoteProvenance: QuoteProvenanceCounts;
  enrichmentStatus: string; sourceResearchId: string;
  sourceState: string; sourceStateReason: string | null; pendingQuoteCount: number | null; approvedBy: number | null;
}>> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(intelligentItemsTable)
    .where(and(eq(intelligentItemsTable.processId, processId), eq(intelligentItemsTable.organizationId, orgId)));
  const provenance = await listQuoteProvenance(orgId, rows.flatMap((r) => parseArr<IntelligentItemSupplier>(r.suppliers).map((x) => x.quoteId ?? "")));
  return rows.map(r => {
    const suppliers = parseArr<IntelligentItemSupplier>(r.suppliers);
    const pending = r.pendingSuppliers ? parseArr<IntelligentItemSupplier>(r.pendingSuppliers) : null;
    const quoteProvenance = quoteProvenanceCounts(suppliers, provenance);
    return {
      fictitiousQuoteCount: quoteProvenance.ficticia, suspectedQuoteCount: quoteProvenance.suspeita, quoteProvenance,
      id: r.id, description: r.description ?? "", quantity: Number(r.quantity), unit: r.unit, averagePrice: Number(r.averagePrice),
      suggestedCATMAT: r.suggestedCatmat ?? null, status: r.status,
      averagePriceCents: reaisToCents(r.averagePrice), suppliers,
      // Hardening P0 — "Baseado em N cotações" conta só cotações VÁLIDAS (com preço), as que entram na média.
      quoteCount: suppliers.filter((x) => Number(x.value) > 0).length,
      enrichmentStatus: r.enrichmentStatus ?? "done", sourceResearchId: r.sourceResearchId,
      sourceState: r.sourceState ?? "current", sourceStateReason: r.sourceStateReason ?? null,
      pendingQuoteCount: pending ? pending.filter((x) => Number(x.value) > 0).length : null,
      approvedBy: r.approvedBy ?? null,
    };
  });
}

/**
 * R9 / SEM-054 — estado da FONTE do item (`current` | `source_changed` | `review_required`), tenant-scoped.
 * `null` ⇒ item inexistente neste tenant.
 */
export async function getIntelligentItemSourceState(
  id: string, orgId: number, executor?: ProcurementExecutor,
): Promise<{ sourceState: string; sourceStateReason: string | null } | null> {
  const db = executor ?? await getDb();
  if (!db) return null;
  const rows = await db.select({ sourceState: intelligentItemsTable.sourceState, sourceStateReason: intelligentItemsTable.sourceStateReason })
    .from(intelligentItemsTable)
    .where(and(eq(intelligentItemsTable.id, id), eq(intelligentItemsTable.organizationId, orgId))).limit(1);
  return rows[0] ? { sourceState: rows[0].sourceState ?? "current", sourceStateReason: rows[0].sourceStateReason ?? null } : null;
}

export async function updateItemStatus(id: string, orgId: number, status: ItemStatus, approvedBy: number | null, updatedAt: string): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  await db.update(intelligentItemsTable).set({ status, approvedBy, updatedAt: toDb(updatedAt) })
    .where(and(eq(intelligentItemsTable.id, id), eq(intelligentItemsTable.organizationId, orgId)));
  return true;
}

/**
 * Transição ATÔMICA de status do item (compare-and-set). Aplica `toStatus` apenas se o
 * status atual estiver em `fromStatuses` — na MESMA sentença SQL:
 *   UPDATE intelligent_items SET status = ? … WHERE id = ? AND organization_id = ? AND status IN (…)
 * Retorna `applied=true` somente quando ESTA escrita venceu a transição (linha efetivamente
 * alterada). Sob concorrência, apenas UMA requisição obtém `applied=true`; as demais recebem
 * `false` (0 linhas afetadas) e devem reconsultar o item. Tenant-scoped por `organization_id`.
 */
export async function transitionItemStatusCAS(params: {
  id: string; orgId: number; fromStatuses: ItemStatus[]; toStatus: ItemStatus;
  approvedBy: number | null; updatedAt: string;
  /**
   * R9 / SEM-054 — condiciona a transição ao `source_state` (na MESMA sentença SQL): a aprovação só vence o
   * CAS com a fonte vigente (`current`); uma materialização concorrente que sinalize `source_changed`/
   * `review_required` faz o CAS perder (0 linhas) em vez de aprovar números desatualizados.
   */
  requireSourceState?: string;
}, executor?: ProcurementExecutor): Promise<{ applied: boolean }> {
  const db = executor ?? await getDb();
  if (!db) return { applied: false };
  if (params.fromStatuses.length === 0) return { applied: false };
  const result = await db.update(intelligentItemsTable)
    .set({ status: params.toStatus, approvedBy: params.approvedBy, updatedAt: toDb(params.updatedAt) })
    .where(and(
      eq(intelligentItemsTable.id, params.id),
      eq(intelligentItemsTable.organizationId, params.orgId),
      inArray(intelligentItemsTable.status, params.fromStatuses),
      ...(params.requireSourceState !== undefined ? [eq(intelligentItemsTable.sourceState, params.requireSourceState)] : []),
    ));
  const affected = (result[0] as { affectedRows?: number })?.affectedRows ?? 0;
  return { applied: affected > 0 };
}

export async function updateItemCatmat(id: string, orgId: number, catmat: string, updatedAt: string, executor?: ProcurementExecutor): Promise<boolean> {
  const db = executor ?? await getDb();
  if (!db) return false;
  await db.update(intelligentItemsTable).set({ suggestedCatmat: catmat, updatedAt: toDb(updatedAt) })
    .where(and(eq(intelligentItemsTable.id, id), eq(intelligentItemsTable.organizationId, orgId)));
  return true;
}

// ─── CATMAT matches ────────────────────────────────────────────────────────

export async function insertCatmatMatch(m: CATMATMatch, executor?: ProcurementExecutor): Promise<CATMATMatch | null> {
  const db = executor ?? await getDb();
  if (!db) return null;
  await db.insert(itemCatmatMatchesTable).values({
    id: m.id, organizationId: m.organizationId, itemId: m.itemId, catmatCode: m.catmatCode,
    catmatDescription: m.catmatDescription, score: String(m.score), matchRank: m.rank,
    decision: m.decision, correlationId: m.correlationId, createdAt: toDb(m.createdAt),
  }).onDuplicateKeyUpdate({ set: { decision: m.decision } });
  return m;
}

/**
 * M8 hardening — grava o resultado de uma busca oficial CONCLUÍDA como o conjunto `busca_atual` do item, numa transação
 * com o item travado (buscas concorrentes não se misturam):
 *   1. candidatos anteriores (`busca_atual`/legado `sugerido`) fora desta busca ⇒ `historico` (linha preservada);
 *      `keepCodes` = códigos que a busca não conseguiu reavaliar (fonte indisponível) ⇒ estado mantido, nunca inventado;
 *   2. candidatos desta busca ⇒ `busca_atual` (posição/score desta busca), exceto `codigo_verificado` (verificação manual
 *      não é rebaixada nem requalificada por busca).
 * Nada é apagado; o ledger de decisões não é tocado. Retorna quantos candidatos passaram a histórico.
 */
export async function recordCatalogSearchMatches(p: {
  organizationId: number; itemId: string; matches: readonly CATMATMatch[]; keepCodes?: readonly string[];
}): Promise<{ demoted: number; identityConflicts: string[] }> {
  const db = await getDb();
  if (!db) return { demoted: 0, identityConflicts: [] };
  return db.transaction(async (tx) => {
    await lockIntelligentItemForClassification(p.itemId, p.organizationId, tx);
    // Identidade: a linha da sugestão é (órgão, item, código) — sem o catálogo. Mesmo código já registrado com OUTRA
    // descrição oficial (o homônimo do outro catálogo, ou redação anterior) nunca é promovido nem reaproveitado.
    const conflicts = await catmatIdentityConflicts(tx, p.organizationId, p.matches);
    const accepted = p.matches.filter((m) => !conflicts.has(m.id));
    const keepCodes = [...new Set([...accepted.map((m) => m.catmatCode), ...(p.keepCodes ?? [])])];
    const scope = and(
      eq(itemCatmatMatchesTable.itemId, p.itemId), eq(itemCatmatMatchesTable.organizationId, p.organizationId),
      inArray(itemCatmatMatchesTable.decision, ["busca_atual", "sugerido"]),
    );
    const [res] = await tx.update(itemCatmatMatchesTable).set({ decision: "historico" })
      .where(keepCodes.length > 0 ? and(scope, notInArray(itemCatmatMatchesTable.catmatCode, keepCodes)) : scope);
    for (const m of accepted) {
      await tx.insert(itemCatmatMatchesTable).values({
        id: m.id, organizationId: m.organizationId, itemId: m.itemId, catmatCode: m.catmatCode,
        catmatDescription: m.catmatDescription, score: String(m.score), matchRank: m.rank,
        decision: "busca_atual", correlationId: m.correlationId, createdAt: toDb(m.createdAt),
      }).onDuplicateKeyUpdate({ set: {
        decision: sql`IF(${itemCatmatMatchesTable.decision} = 'codigo_verificado', 'codigo_verificado', 'busca_atual')`,
        matchRank: m.rank, score: String(m.score),
      } });
    }
    return {
      demoted: Number((res as { affectedRows?: number }).affectedRows ?? 0),
      identityConflicts: p.matches.filter((m) => conflicts.has(m.id)).map((m) => m.catmatCode),
    };
  });
}

/** Ids cujas linhas já existem com OUTRA descrição oficial (normalizada) — nunca reutilizadas para este resultado. */
async function catmatIdentityConflicts(tx: ProcurementExecutor, orgId: number, matches: readonly CATMATMatch[]): Promise<Set<string>> {
  if (matches.length === 0) return new Set();
  const existing = await tx.select({ id: itemCatmatMatchesTable.id, d: itemCatmatMatchesTable.catmatDescription })
    .from(itemCatmatMatchesTable)
    .where(and(eq(itemCatmatMatchesTable.organizationId, orgId), inArray(itemCatmatMatchesTable.id, matches.map((m) => m.id))));
  const byId = new Map(existing.map((r) => [r.id, normalizeCatalogDescription(r.d ?? "")]));
  return new Set(matches.filter((m) => byId.has(m.id) && byId.get(m.id) !== normalizeCatalogDescription(m.catmatDescription)).map((m) => m.id));
}

/**
 * "Verificar código": registra o código verificado na fonte como `codigo_verificado`, sob o lock do item. Mesmo código já
 * registrado com outra descrição oficial ⇒ `identityConflict` e nada muda (nunca apresenta o item de outro catálogo).
 */
export async function recordVerifiedCodeMatch(m: CATMATMatch): Promise<{ identityConflict: boolean }> {
  const db = await getDb();
  if (!db) return { identityConflict: false };
  return db.transaction(async (tx) => {
    await lockIntelligentItemForClassification(m.itemId, m.organizationId, tx);
    if ((await catmatIdentityConflicts(tx, m.organizationId, [m])).size > 0) return { identityConflict: true };
    await insertCatmatMatch({ ...m, decision: "codigo_verificado" }, tx);
    return { identityConflict: false };
  });
}

/**
 * Trava a linha do Item Inteligente (tenant-scoped) até o fim da transação — lock ÚNICO de serialização das escritas de
 * classificação do item (busca oficial, "Verificar código" e decisão governada). Ordem de aquisição em todas elas:
 * 1º intelligent_items (este lock) → 2º item_catmat_matches → 3º catalog_entries (leitura compartilhada) → 4º catmat_decisions.
 * `false` ⇒ item inexistente neste órgão.
 */
export async function lockIntelligentItemForClassification(itemId: string, orgId: number, executor: ProcurementExecutor): Promise<boolean> {
  const rows = await executor.select({ id: intelligentItemsTable.id }).from(intelligentItemsTable)
    .where(and(eq(intelligentItemsTable.id, itemId), eq(intelligentItemsTable.organizationId, orgId))).for("update");
  return rows.length > 0;
}

export async function listCatmatMatches(itemId: string, orgId: number, executor?: ProcurementExecutor): Promise<Array<{ id: string; catmatCode: string; catmatDescription: string; score: number; rank: number; decision: string }>> {
  const db = executor ?? await getDb();
  if (!db) return [];
  const rows = await db.select().from(itemCatmatMatchesTable)
    .where(and(eq(itemCatmatMatchesTable.itemId, itemId), eq(itemCatmatMatchesTable.organizationId, orgId)))
    .orderBy(asc(itemCatmatMatchesTable.matchRank));
  return rows.map(r => ({ id: r.id, catmatCode: r.catmatCode, catmatDescription: r.catmatDescription ?? "", score: Number(r.score), rank: r.matchRank, decision: r.decision }));
}

export async function updateMatchDecision(id: string, orgId: number, decision: string): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  // Mesmo lock de serialização das escritas de classificação do item (busca, "Verificar código", decisão governada).
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ itemId: itemCatmatMatchesTable.itemId }).from(itemCatmatMatchesTable)
      .where(and(eq(itemCatmatMatchesTable.id, id), eq(itemCatmatMatchesTable.organizationId, orgId))).limit(1);
    if (!row) return false;
    await lockIntelligentItemForClassification(row.itemId, orgId, tx);
    await tx.update(itemCatmatMatchesTable).set({ decision })
      .where(and(eq(itemCatmatMatchesTable.id, id), eq(itemCatmatMatchesTable.organizationId, orgId)));
    return true;
  });
}

// ─── Recommendations & risks ─────────────────────────────────────────────────

export async function insertItemRecommendation(rec: ItemRecommendation): Promise<ItemRecommendation | null> {
  const db = await getDb();
  if (!db) return null;
  await db.insert(itemRecommendationsTable).values({
    id: rec.id, organizationId: rec.organizationId, itemId: rec.itemId, recType: rec.type,
    summary: rec.summary, reasoning: rec.reasoning, explainability: rec.explainability,
    provenance: rec.provenance, confidence: String(rec.confidence),
    accepted: rec.accepted === null ? null : (rec.accepted ? 1 : 0), correlationId: rec.correlationId, createdAt: toDb(rec.createdAt),
  }).onDuplicateKeyUpdate({ set: { accepted: rec.accepted === null ? null : (rec.accepted ? 1 : 0) } });
  return rec;
}

export async function listRecommendations(itemId: string, orgId: number): Promise<Array<{ id: string; type: string; summary: string; reasoning: string; explainability: string; provenance: string; confidence: number; accepted: boolean | null }>> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(itemRecommendationsTable)
    .where(and(eq(itemRecommendationsTable.itemId, itemId), eq(itemRecommendationsTable.organizationId, orgId)));
  return rows.map(r => ({ id: r.id, type: r.recType, summary: r.summary ?? "", reasoning: r.reasoning ?? "", explainability: r.explainability ?? "", provenance: r.provenance, confidence: Number(r.confidence), accepted: r.accepted === null ? null : r.accepted === 1 }));
}

export async function insertItemRisk(risk: ItemRisk): Promise<ItemRisk | null> {
  const db = await getDb();
  if (!db) return null;
  await db.insert(itemRisksTable).values({
    id: risk.id, organizationId: risk.organizationId, itemId: risk.itemId, riskType: risk.type,
    severity: risk.severity, description: risk.description, explanation: risk.explanation,
    correlationId: risk.correlationId, createdAt: toDb(risk.createdAt),
  }).onDuplicateKeyUpdate({ set: { severity: risk.severity } });
  return risk;
}

export async function listItemRisks(itemId: string, orgId: number): Promise<Array<{ id: string; type: string; severity: string; description: string; explanation: string }>> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(itemRisksTable)
    .where(and(eq(itemRisksTable.itemId, itemId), eq(itemRisksTable.organizationId, orgId)));
  return rows.map(r => ({ id: r.id, type: r.riskType, severity: r.severity, description: r.description ?? "", explanation: r.explanation ?? "" }));
}

export async function listItemHistory(processId: string, orgId: number): Promise<Array<{ id: string; object: string; year: number; winningSupplier: string; homologatedPrice: number; catmatUsed: string; outcome: string }>> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(itemHistoryTable)
    .where(and(eq(itemHistoryTable.processId, processId), eq(itemHistoryTable.organizationId, orgId)));
  return rows.map(r => ({ id: r.id, object: r.object ?? "", year: r.year, winningSupplier: r.winningSupplier, homologatedPrice: Number(r.homologatedPrice), catmatUsed: r.catmatUsed, outcome: r.outcome }));
}

// ─── Timeline ─────────────────────────────────────────────────────────────

export async function recordProcessEvent(params: {
  organizationId: number; processId: string; eventType: string; actor: string; summary: string; refId?: string; correlationId: string;
  /**
   * DATA-039 — chave de idempotência OPCIONAL para eventos SINGLETON (ex.: criação de processo).
   * Quando fornecida, o id do evento é derivado dela (INDEPENDENTE da ordem), então retries — inclusive
   * CONCORRENTES — colidem no MESMO id: a PRIMARY KEY + onDuplicateKeyUpdate garante EXATAMENTE UM
   * registro de forma ESTRUTURAL no banco (sem check-then-insert / sem janela TOCTOU). Sem a chave, o
   * comportamento append-only por ordem é preservado (contrato inalterado para os demais eventos).
   */
  idempotencyKey?: string;
}, executor?: ProcurementExecutor): Promise<void> {
  const db = executor ?? await getDb();
  if (!db) return;
  const existing = await db.select({ id: processTimelineTable.id }).from(processTimelineTable)
    .where(and(eq(processTimelineTable.processId, params.processId), eq(processTimelineTable.organizationId, params.organizationId)));
  const order = existing.length;
  // id ESTÁVEL (idempotencyKey) para eventos singleton; senão, id ÚNICO POR EVENTO (aleatório). Espaços de hash
  // disjuntos por prefixo ("ptl-key:" × "ptl-evt:") — nunca colidem entre si.
  //
  // R9 / SEM-076 — antes o id sem chave era `sha256(org:process:ORDEM:tipo)`: dois eventos concorrentes do mesmo
  // tipo liam a mesma contagem, caíam no MESMO id e o upsert SOBRESCREVIA o `summary` do primeiro (histórico
  // reescrito). Agora cada evento tem id próprio (append-only real; `eventOrder` pode empatar sob concorrência e a
  // leitura desempata por createdAt/id) e o evento singleton com chave é "insert-or-ignore": o retry NUNCA reescreve
  // o resumo original.
  const id = params.idempotencyKey
    ? createHash("sha256").update(`ptl-key:${params.organizationId}:${params.processId}:${params.eventType}:${params.idempotencyKey}`).digest("hex").slice(0, 20)
    : createHash("sha256").update(`ptl-evt:${params.organizationId}:${params.processId}:${randomUUID()}`).digest("hex").slice(0, 20);
  const row = {
    id, organizationId: params.organizationId, processId: params.processId, eventOrder: order,
    eventType: params.eventType, actor: params.actor, summary: params.summary, refId: params.refId ?? "",
    correlationId: params.correlationId,
    // PROMPT 13 — instante gravado EXPLICITAMENTE em UTC (antes dependia do fuso da sessão MySQL via DEFAULT), coerente com a
    // leitura (`fromDb` acrescenta "Z") e com a linha do tempo dos demais domínios.
    createdAt: toDbDatetime(new Date().toISOString()) ?? undefined,
  };
  if (params.idempotencyKey) {
    await db.insert(processTimelineTable).values(row).onDuplicateKeyUpdate({ set: { id: sql`id` } });
  } else {
    await db.insert(processTimelineTable).values(row);
  }
}

export async function listProcessTimeline(processId: string, orgId: number): Promise<Array<{ id: string; order: number; eventType: string; actor: string; summary: string; refId: string; createdAt: string }>> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(processTimelineTable)
    .where(and(eq(processTimelineTable.processId, processId), eq(processTimelineTable.organizationId, orgId)))
    .orderBy(asc(processTimelineTable.eventOrder), asc(processTimelineTable.createdAt), asc(processTimelineTable.id));
  return rows.map(r => ({ id: r.id, order: r.eventOrder, eventType: r.eventType, actor: r.actor, summary: r.summary ?? "", refId: r.refId, createdAt: fromDb(r.createdAt) }));
}

/**
 * SEM-058 — eventos de timeline de um tipo e referência (ex.: a sugestão de IA gerada), SEMPRE escopados por
 * (organização, processo). Devolve também a correlação do evento (liga o aceite à proveniência da execução).
 */
export async function listProcessEventsByRef(processId: string, orgId: number, eventType: string, refId: string): Promise<Array<{ id: string; actor: string; summary: string; correlationId: string }>> {
  const db = await getDb();
  if (!db || !refId) return [];
  const rows = await db.select().from(processTimelineTable)
    .where(and(
      eq(processTimelineTable.processId, processId), eq(processTimelineTable.organizationId, orgId),
      eq(processTimelineTable.eventType, eventType), eq(processTimelineTable.refId, refId),
    ))
    .orderBy(desc(processTimelineTable.eventOrder), desc(processTimelineTable.createdAt), desc(processTimelineTable.id));
  return rows.map((r) => ({ id: r.id, actor: r.actor, summary: r.summary ?? "", correlationId: r.correlationId }));
}

// ─── Generated documents ─────────────────────────────────────────────────────

export async function insertGeneratedDocument(d: GeneratedDocument, executor?: ProcurementExecutor): Promise<GeneratedDocument | null> {
  const db = executor ?? await getDb();
  if (!db) return null;
  // C.4B.3A — `author_user_id` é o ORIGINADOR ESTÁVEL: gravado só no INSERT (criação), NUNCA
  // sobrescrito no update. O update preserva a autoria original e apenas atualiza conteúdo/status
  // (a proveniência da alteração material — último ator + ledger — é responsabilidade de
  // applyDraftContentMutationTx, não deste upsert de baixo nível).
  await db.insert(generatedDocumentsTable).values({
    id: d.id, organizationId: d.organizationId, processId: d.processId, kind: d.kind, title: d.title,
    content: d.content, status: d.status, sources: JSON.stringify(d.sources), modality: d.modality,
    form: d.form, platform: d.platform, legalJustification: d.legalJustification,
    // PR-09 / R5 (0311) — critério de julgamento / regime de execução do Edital (null = requer revisão).
    judgmentCriterion: d.judgmentCriterion ?? null, executionRegime: d.executionRegime ?? null,
    authorUserId: d.authorUserId,
    lastSubstantiveActorUserId: d.lastSubstantiveActorUserId, lastSubstantiveAt: d.lastSubstantiveAt ? toDb(d.lastSubstantiveAt) : null,
    correlationId: d.correlationId, createdAt: toDb(d.createdAt), updatedAt: toDb(d.updatedAt),
  }).onDuplicateKeyUpdate({ set: { content: d.content, status: d.status, updatedAt: toDb(d.updatedAt) } });
  return d;
}

// C.4B.3A — operações materiais registradas no ledger:
//   ai_regenerate   = ETP/TR/Edital gerados/regenerados por IA (Kernel/copilotos);
//   dfd_regenerate  = regeneração DETERMINÍSTICA (template, sem IA) do DFD "criar do zero";
//   dfd_manual_edit = edição humana manual do DFD (saveDFD governado);
//   human_edit      = reservado para o editor humano de ETP/TR/Edital (C.4B.3B).
//   import_promote  = P0 piloto — documento IMPORTADO (DFD/ETP/TR) promovido a rascunho (criação);
//   import_replace  = P0 piloto — substituição EXPLÍCITA e confirmada do rascunho por documento importado.
//   dfd_context_reconcile = Contexto Canônico — "Atualizar no rascunho" (ação explícita, campo a campo);
//   dfd_ai_draft    = (legado, pré-SEM-058) rascunho de IA gravado direto na justificativa do DFD — não é mais emitido;
//   dfd_ai_accept   = SEM-058 — ACEITE HUMANO explícito de sugestão de IA para a justificativa do DFD (conteúdo humano).
export type DraftEditOperation =
  | "human_edit" | "ai_regenerate" | "dfd_regenerate" | "dfd_manual_edit"
  | "import_promote" | "import_replace" | "dfd_context_reconcile" | "dfd_ai_draft" | "dfd_ai_accept"
  // Institutional Templates — rascunho CRIADO por composição governada de modelo (M1); a criação entra no ledger.
  | "template_compose";

/**
 * C.4B.3A — Estado de PARTIDA esperado (concorrência), com AUSÊNCIA explícita (sem null ambíguo):
 *   - `absent`  → o ator começou sem rascunho (1ª geração). Se sob lock já existir → CONFLICT
 *     (não converte silenciosamente uma 1ª geração concorrente em regeneração; o originador vencedor
 *     permanece);
 *   - `present` → o ator começou de um conteúdo cujo hash é `contentHash`; se o hash vigente sob lock
 *     divergir → CONFLICT (não sobrescreve alteração concorrente).
 */
export type DraftExpectedState = { type: "absent" } | { type: "present"; contentHash: string };

export interface DraftMutationInput {
  organizationId: number;
  processId: string;
  kind: string;
  /**
   * OPERATIONAL-CLOSURE-01 (Frente B) — rascunho identificado pelo `doc.id` (além de org + processo + tipo): vários rascunhos do MESMO tipo
   * no processo, um por sujeito documental (ex.: um contrato cada). Ausente ⇒ o rascunho único do processo + tipo (comportamento anterior).
   */
  targetById?: boolean;
  actorUserId: number;
  /** Conteúdo/estado alvo. Em criação é o documento completo (author = actor). Em atualização o
   *  conteúdo é aplicado e o originador é PRESERVADO (o author do `doc` é ignorado). */
  doc: GeneratedDocument;
  operation: DraftEditOperation;
  /** Estado de partida capturado no início do attempt, revalidado SOB LOCK. */
  expectedState: DraftExpectedState;
  idempotencyKey: string;
  correlationId: string;
  reason?: string | null;
  /**
   * P0 piloto — registra também a CRIAÇÃO no ledger (previous_content_hash vazio). Por padrão a criação não
   * gera linha (contrato C.4B.3A preservado); a promoção de documento importado exige rastro desde a origem.
   */
  ledgerOnCreate?: boolean;
}

/** Resultado + SNAPSHOT CANÔNICO persistido (Blocker 2): a resposta cacheável reflete EXATAMENTE o
 *  estado de generated_documents após a operação — originador preservado, último ator conforme no-op. */
export interface DraftMutationResult { created: boolean; changed: boolean; document: GeneratedDocument; }

type GeneratedDocRow = typeof generatedDocumentsTable.$inferSelect;

/** Mapeia a LINHA persistida (sob lock) para o snapshot canônico de domínio. */
function rowToGeneratedDocument(r: GeneratedDocRow): GeneratedDocument {
  return {
    id: r.id, processId: r.processId, organizationId: r.organizationId, kind: r.kind as GeneratedDocument["kind"],
    title: r.title, content: r.content ?? "", status: r.status as GeneratedDocument["status"],
    sources: parseArr<string>(r.sources), modality: r.modality as GeneratedDocument["modality"],
    form: r.form as GeneratedDocument["form"], platform: r.platform as GeneratedDocument["platform"],
    legalJustification: r.legalJustification ?? "",
    judgmentCriterion: r.judgmentCriterion ?? null, executionRegime: r.executionRegime ?? null,
    authorUserId: r.authorUserId ?? null,
    lastSubstantiveActorUserId: r.lastSubstantiveActorUserId ?? null,
    lastSubstantiveAt: r.lastSubstantiveAt ? fromDb(r.lastSubstantiveAt) : null,
    correlationId: r.correlationId, createdAt: fromDb(r.createdAt), updatedAt: fromDb(r.updatedAt),
  };
}

/**
 * C.4B.3A — Mutação governada do conteúdo do rascunho DENTRO de uma transação:
 *   1. SELECT ... FOR UPDATE (lock de linha) tenant-scoped por (org, process, kind);
 *   2. revalida o estado de partida (`expectedState`) SOB LOCK — ausência-esperada-mas-presente,
 *      presença-esperada-mas-ausente, ou hash divergente → CONFLICT (sem overwrite, sem ledger errado);
 *   3. no-op determinístico quando o hash não muda (sem ledger, sem alterar último ator);
 *   4. quando muda: atualiza conteúdo, PRESERVA `author_user_id`, define último ator substantivo,
 *      e faz APPEND no ledger imutável `generated_document_edits` (com previous_content + hashes);
 *   5. criação quando `expectedState.type === "absent"` e o rascunho ainda não existe (author = actor).
 * Retorna o SNAPSHOT CANÔNICO persistido. Nenhum partial commit: chamada dentro da transação do caller.
 */
export async function applyDraftContentMutationTx(
  tx: ProcurementExecutor,
  input: DraftMutationInput,
): Promise<DraftMutationResult> {
  const { organizationId, processId, kind, actorUserId, doc, expectedState } = input;
  const rows = await tx.select().from(generatedDocumentsTable)
    .where(and(
      eq(generatedDocumentsTable.processId, processId),
      eq(generatedDocumentsTable.organizationId, organizationId),
      eq(generatedDocumentsTable.kind, kind),
      ...(input.targetById ? [eq(generatedDocumentsTable.id, doc.id)] : []),
    )).for("update").limit(1);

  const now = new Date().toISOString();
  const newHash = draftContentHash(doc.content);

  if (rows.length === 0) {
    // Esperava conteúdo existente (edição/regeneração), mas não há → estado divergente.
    if (expectedState.type === "present") {
      throw new TRPCError({ code: "CONFLICT", message: "O rascunho esperado não existe mais — recarregue antes de continuar." });
    }
    // expectedState absent + ausência real → criação (author = originador; último ator = criador).
    const created: GeneratedDocument = {
      ...doc, authorUserId: actorUserId, lastSubstantiveActorUserId: actorUserId,
      lastSubstantiveAt: now, createdAt: doc.createdAt || now, updatedAt: now,
    };
    await insertGeneratedDocument(created, tx);
    if (input.ledgerOnCreate) {
      await tx.insert(generatedDocumentEditsTable).values({
        organizationId, processId, generatedDocumentId: created.id, kind,
        actorUserId, previousContentHash: "", newContentHash: newHash,
        previousContent: null, operation: input.operation,
        reason: input.reason ?? null, correlationId: input.correlationId,
        idempotencyKey: input.idempotencyKey, createdAt: toDb(now),
      });
    }
    return { created: true, changed: true, document: created };
  }

  const existing = rows[0];
  const currentContent = existing.content ?? "";
  const currentHash = draftContentHash(currentContent);

  // Ausência-esperada-mas-presente: 1ª geração concorrente já criou o rascunho → CONFLICT (o originador
  // vencedor permanece; não converte silenciosamente em regeneração/overwrite).
  if (expectedState.type === "absent") {
    throw new TRPCError({ code: "CONFLICT", message: "O rascunho já foi criado por outra operação — recarregue antes de continuar." });
  }
  // Concorrência otimista revalidada SOB LOCK (não substituível pela verificação fora da transação).
  if (expectedState.contentHash !== currentHash) {
    throw new TRPCError({ code: "CONFLICT", message: "O rascunho mudou desde o carregamento — recarregue e revise antes de salvar." });
  }

  // C.4B.3B — EDIÇÃO HUMANA (human_edit) é CONTENT-ONLY: o usuário editou apenas o conteúdo, então
  // toda a demais metadata da LINHA BLOQUEADA (title/status/sources/modality/form/platform/
  // legalJustification/author/correlation/createdAt) é PRESERVADA; altera-se só content + último ator +
  // updatedAt. Regeneração/DFD-save (ai_regenerate/dfd_regenerate/dfd_manual_edit) mantêm a semântica
  // anterior (reconstroem o doc). Em ambos o originador é preservado.
  const contentOnly = input.operation === "human_edit";

  // PR-09 (SEM-009) — parâmetros do Edital (modalidade/forma/plataforma/justificativa + critério de julgamento
  // e regime de execução, 0311) são estado SUBSTANTIVO: uma troca explícita com conteúdo idêntico NÃO pode ser
  // descartada como no-op.
  const parametersChanged = !contentOnly && (
    (existing.modality ?? null) !== (doc.modality ?? null) || (existing.form ?? null) !== (doc.form ?? null)
    || (existing.platform ?? null) !== (doc.platform ?? null)
    || (existing.legalJustification ?? "") !== (doc.legalJustification ?? "")
    || (existing.judgmentCriterion ?? null) !== (doc.judgmentCriterion ?? null)
    || (existing.executionRegime ?? null) !== (doc.executionRegime ?? null)
  );

  // No-op determinístico: mesmo conteúdo em bytes (e mesmos parâmetros) → não muda último ator nem cria
  // ledger. Snapshot = atual.
  if (newHash === currentHash && !parametersChanged) {
    // R9 / SEM-047 — regeneração com texto IDÊNTICO ainda é uma leitura NOVA das fontes: os marcadores de lineage
    // (`srcd:`/`srcdigest:`/`autoridade:`…) passam a refletir as fontes consumidas agora; sem isso o documento ficava
    // "fonte alterada" para sempre. Não é alteração substantiva: sem ledger, sem mudar último ator nem updatedAt.
    const freshSources = JSON.stringify(doc.sources);
    if (!contentOnly && (existing.sources ?? "[]") !== freshSources) {
      await tx.update(generatedDocumentsTable).set({ sources: freshSources })
        .where(and(eq(generatedDocumentsTable.id, existing.id), eq(generatedDocumentsTable.organizationId, organizationId)));
      return { created: false, changed: false, document: { ...rowToGeneratedDocument(existing), sources: [...doc.sources] } };
    }
    return { created: false, changed: false, document: rowToGeneratedDocument(existing) };
  }
  // R10 / SEM-044 — a edição humana deixa MARCADOR (origem humana + ator + hash) em `sources`, preservando a lineage de
  // geração; sem isso um rascunho reescrito por pessoa continuava "gerado". Mesma transação do ledger abaixo.
  const humanSources = contentOnly ? withHumanEditMarker(parseArr<string>(existing.sources), actorUserId, newHash) : [];
  await tx.update(generatedDocumentsTable).set(
    contentOnly
      ? { content: doc.content, sources: JSON.stringify(humanSources), lastSubstantiveActorUserId: actorUserId, lastSubstantiveAt: toDb(now), updatedAt: toDb(now) }
      : {
          title: doc.title, content: doc.content, status: doc.status, sources: JSON.stringify(doc.sources),
          modality: doc.modality, form: doc.form, platform: doc.platform, legalJustification: doc.legalJustification,
          judgmentCriterion: doc.judgmentCriterion ?? null, executionRegime: doc.executionRegime ?? null,
          lastSubstantiveActorUserId: actorUserId, lastSubstantiveAt: toDb(now), updatedAt: toDb(now),
        },
  ).where(and(
    eq(generatedDocumentsTable.id, existing.id),
    eq(generatedDocumentsTable.organizationId, organizationId),
  ));

  await tx.insert(generatedDocumentEditsTable).values({
    organizationId, processId, generatedDocumentId: existing.id, kind,
    actorUserId, previousContentHash: currentHash, newContentHash: newHash,
    previousContent: currentContent, operation: input.operation,
    reason: input.reason ?? null, correlationId: input.correlationId,
    idempotencyKey: input.idempotencyKey, createdAt: toDb(now),
  });

  // Snapshot CANÔNICO: reflete EXATAMENTE o que ficou persistido.
  //  - human_edit (content-only): tudo da LINHA existente, alterando só content/último ator/updatedAt;
  //  - demais: o `doc` da operação + originador/correlation/createdAt PERSISTIDOS (não os do `doc`).
  const document: GeneratedDocument = contentOnly
    ? { ...rowToGeneratedDocument(existing), content: doc.content, sources: humanSources, lastSubstantiveActorUserId: actorUserId, lastSubstantiveAt: now, updatedAt: now }
    : {
        ...doc, id: existing.id, authorUserId: existing.authorUserId ?? null,
        lastSubstantiveActorUserId: actorUserId, lastSubstantiveAt: now,
        correlationId: existing.correlationId, createdAt: fromDb(existing.createdAt), updatedAt: now,
      };
  return { created: false, changed: true, document };
}

export async function listGeneratedDocuments(processId: string, orgId: number): Promise<Array<{ id: string; kind: string; title: string; status: string }>> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(generatedDocumentsTable)
    .where(and(eq(generatedDocumentsTable.processId, processId), eq(generatedDocumentsTable.organizationId, orgId)));
  return rows.map(r => ({ id: r.id, kind: r.kind, title: r.title, status: r.status }));
}

/**
 * OPERATIONAL-READINESS-02 (C3) — tipos de documento com MINUTA elaborada (conteúdo não vazio) por processo, tenant-scoped, para o
 * Centro de Operações distinguir elaboração documental de marco administrativo formal. Somente leitura; não altera etapa nem status.
 */
export async function listDraftedDocumentKindsByProcess(orgId: number, processIds: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (processIds.length === 0) return out;
  const db = await getDb();
  if (!db) return out;
  const rows = await db.select({ processId: generatedDocumentsTable.processId, kind: generatedDocumentsTable.kind })
    .from(generatedDocumentsTable)
    .where(and(
      eq(generatedDocumentsTable.organizationId, orgId),
      inArray(generatedDocumentsTable.processId, [...processIds]),
      sql`CHAR_LENGTH(TRIM(${generatedDocumentsTable.content})) > 0`,
    ));
  for (const r of rows) {
    const list = out.get(r.processId) ?? [];
    if (!list.includes(r.kind)) list.push(r.kind);
    out.set(r.processId, list);
  }
  return out;
}

/** Carrega um documento gerado (com conteúdo) por processo + kind, tenant-scoped. */
export async function getGeneratedDocumentByKind(
  processId: string, orgId: number, kind: string,
): Promise<{
  id: string; kind: string; title: string; content: string; status: string; sources: string[];
  authorUserId: number | null; lastSubstantiveActorUserId: number | null; updatedAt: string;
  /** PR-09 (SEM-009) — parâmetros persistidos do Edital (null nos demais kinds / antes da decisão). */
  modality: string | null; form: string | null; platform: string | null;
  /** PR-09 / R5 (0311) — critério de julgamento / regime de execução persistidos (null = requer revisão). */
  judgmentCriterion: string | null; executionRegime: string | null;
} | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(generatedDocumentsTable)
    .where(and(
      eq(generatedDocumentsTable.processId, processId),
      eq(generatedDocumentsTable.organizationId, orgId),
      eq(generatedDocumentsTable.kind, kind),
    )).limit(1);
  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    id: r.id, kind: r.kind, title: r.title, content: r.content ?? "", status: r.status,
    // A2 — `sources` carrega os marcadores de fundamentação (grounding:…, evidencias:…) da geração.
    sources: parseArr<string>(r.sources),
    authorUserId: r.authorUserId ?? null, lastSubstantiveActorUserId: r.lastSubstantiveActorUserId ?? null,
    updatedAt: fromDb(r.updatedAt),
    modality: r.modality ?? null, form: r.form ?? null, platform: r.platform ?? null,
    judgmentCriterion: r.judgmentCriterion ?? null, executionRegime: r.executionRegime ?? null,
  };
}

/**
 * PR-09 (SEM-014) — ÚLTIMA linha do ledger append-only `generated_document_edits` do rascunho canônico
 * (org + processo + kind; tenant-scoped). Descreve QUEM/COMO produziu o conteúdo vigente (operação + hash
 * resultante) — base da recusa de regeneração sobre conteúdo humano. Read-only; sem DB ⇒ null.
 */
/**
 * PROMPT 15.2 — o conteúdo atual do rascunho DESCENDE de uma importação? Percorre o ledger de edições (mais recente
 * primeiro): uma operação de importação ⇒ true; uma regeneração/composição COMPLETA (o texto foi refeito do zero) ⇒ false.
 * Edições humanas, reconciliações e aceites de IA preservam a descendência (o texto continua sendo o importado, ajustado).
 * O marcador `origem:import` em `sources` some na primeira edição; este é o registro durável.
 */
export async function draftDescendsFromImport(processId: string, orgId: number, kind: string): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const rows = await db.select({ operation: generatedDocumentEditsTable.operation }).from(generatedDocumentEditsTable)
    .where(and(
      eq(generatedDocumentEditsTable.organizationId, orgId),
      eq(generatedDocumentEditsTable.processId, processId),
      eq(generatedDocumentEditsTable.kind, kind),
    ))
    .orderBy(desc(generatedDocumentEditsTable.id))
    .limit(200);
  for (const r of rows) {
    if (r.operation === "import_promote" || r.operation === "import_replace") return true;
    if (r.operation === "ai_regenerate" || r.operation === "dfd_regenerate" || r.operation === "template_compose") return false;
  }
  return false;
}

export async function getLatestDraftEdit(
  processId: string, orgId: number, kind: string,
): Promise<{ operation: string; actorUserId: number; newContentHash: string; createdAt: string } | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select({
    operation: generatedDocumentEditsTable.operation,
    actorUserId: generatedDocumentEditsTable.actorUserId,
    newContentHash: generatedDocumentEditsTable.newContentHash,
    createdAt: generatedDocumentEditsTable.createdAt,
  }).from(generatedDocumentEditsTable)
    .where(and(
      eq(generatedDocumentEditsTable.organizationId, orgId),
      eq(generatedDocumentEditsTable.processId, processId),
      eq(generatedDocumentEditsTable.kind, kind),
    ))
    .orderBy(desc(generatedDocumentEditsTable.id))
    .limit(1);
  if (rows.length === 0) return null;
  const r = rows[0];
  return { operation: r.operation, actorUserId: r.actorUserId, newContentHash: r.newContentHash, createdAt: fromDb(r.createdAt) };
}


/**
 * PP-STRUCTURED-CAPTURE-01 — cotações já cadastradas do processo (tenant-scoped), como SUGESTÃO de fontes da Pesquisa de Preços.
 * Leitura apenas: nada é gravado, nenhuma cotação é promovida a verificada. Fonte declarada fictícia fica de fora (nunca fundamenta referência).
 */
export async function listProcessQuotesForSources(orgId: number, processId: string): Promise<{ rows: Array<{ id: string; description: string; supplier: string; valueCents: number; provenanceKind: string | null }>; excludedFictitious: number }> {
  const db = await getDb();
  if (!db) return { rows: [], excludedFictitious: 0 };
  const t = priceResearchItemsTable;
  const found = await db.select({ id: t.id, description: t.description, supplier: t.supplier, value: t.value, kind: t.provenanceKind, obs: t.observations })
    .from(t).where(and(eq(t.organizationId, orgId), eq(t.processId, processId))).orderBy(t.createdAt, t.id).limit(500);
  // Proveniência EFETIVA (mesma regra do resto do módulo): nome do fornecedor que declara fictício e legado marcado também ficam de fora.
  const kept = found.filter((q) => {
    const obs = q.obs ?? "";
    const legacyMarker = obs.includes(FICTITIOUS_QUOTE_MARKER);
    return effectiveQuoteProvenance({ stored: q.kind, supplierName: q.supplier, legacyMarker, ...(legacyMarker ? { legacyNotes: obs.split(FICTITIOUS_QUOTE_MARKER).join(" ") } : {}) }) !== "ficticia";
  });
  return {
    rows: kept.map((q) => ({ id: q.id, description: q.description ?? "", supplier: q.supplier ?? "", valueCents: reaisToCents(q.value), provenanceKind: q.kind })),
    excludedFictitious: found.length - kept.length,
  };
}
