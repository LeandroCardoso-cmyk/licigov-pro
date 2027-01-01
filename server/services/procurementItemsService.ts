/**
 * Itens da Contratação — serviço (orquestração). A área é TRANSVERSAL ao processo: funciona qualquer que seja
 * a etapa em que o processo começou (DFD, ETP, Pesquisa, TR, importação). Pesquisa/DFD NÃO são donos dos
 * itens: fornecem CANDIDATOS (evidência) que o servidor confirma; o servidor normalmente só informa a
 * quantidade PREVISTA. A quantidade prevista alimenta o MESMO ledger do Contexto Canônico (#256) —
 * `items.<canonicalItemId>.plannedQuantity`, fonte "user" — sem nenhuma fonte paralela.
 *
 * Garantias: organizationId SEMPRE do contexto autenticado; ids de item/lote/fonte SEMPRE revalidados no
 * servidor; toda escrita numa ÚNICA transação (tudo-ou-nada) com idempotência (replay / CONFLICT em payload
 * divergente) e concorrência otimista por `revision` (STALE_REVISION); auditoria append-only com hashes
 * antes/depois (sem conteúdo integral); nada de IA, fuzzy ou similaridade para identidade ou lote.
 */
import { createHash } from "crypto";
import { TRPCError } from "@trpc/server";
import { assertDirectInstructionWritableTx } from "./directInstructionGuard";
import { getDb } from "../db/connection";
import { serviceLogger } from "./observabilityService";
import { checkIdempotency, saveIdempotencyResult, failIdempotencyKey } from "./idempotencyService";
import { resolveProcurementContext, recordContextAssertions } from "./canonicalContextService";
import {
  listIntelligentItems, getGeneratedDocumentByKind, recordProcessEvent, transitionItemStatusCAS, type ProcurementExecutor,
} from "../db/procurement";
import { getLatestOfficialPromotion } from "../db/officialDocumentPromotions";
import {
  listProcurementItems, listProcurementLots, listItemSourceLinks, listPriceResearchProvenance, lockItem, lockLot, lockLotsByCodeKey, nextItemOrdinal, nextLotOrdinal,
  insertItemIfAbsent, insertLotIfAbsent, updateItemCAS, updateLotCAS, insertSourceLinkIfAbsent, appendItemEvents,
  type ItemEvent,
} from "../db/procurementItems";
import {
  priceResearchCandidateSources, summarizePriceResearchEligibility, dfdCandidateSources, matchCandidates, planCandidateDecisions, parsePlannedQuantity,
  procurementItemId, itemFingerprint, lotCodeKey, formatQuantityBR, governedChangeReason, stateHash, ItemDomainError,
  GOVERNED_CHANGE_REQUIRED, ITEM_PREVIOUSLY_WITHDRAWN, freshLotId, archivedLotCodeKey, parseDfdSourceItemKey,
  checkAdoptSourceQuantity, adoptionNeedsReplaceConfirmation,
  type ItemCandidate, type CandidateDecision, type CandidateSourceType, type ProcurementItem, type ProcurementLot,
  type ItemSourceLink, type ItemProvenance, type GovernanceState, type NeedChange,
  type IntelligentItemSource, type PriceResearchEligibilitySummary,
} from "../domain/procurementItems";
import { factValueHash, itemPath, normalizeText, type CanonicalField, type PriceBlockedReason, type ProcurementCanonicalContext } from "../domain/canonicalProcurementContext";
import { buildDFDPrefill, parseDFD, linkDFDRows, readMarkers } from "../domain/dfdPrefill";
import { compareWithDemand, type DemandDocumentRow, type DemandMatch } from "../domain/demandDocumentQuantities";
import { sumCents } from "../domain/money";
import { readDemandDocument, type DemandDocumentReading } from "./demandDocumentService";
import { intelligentItemIdForProcurementItem } from "../domain/contractItemIntelligence";

const log = serviceLogger("ProcurementItemsService");
const ITEMS_AREA_SOURCE = "items-area";

interface Actor { organizationId: number; processId: string; actorUserId: number; correlationId: string }

function domainError(err: unknown): never {
  if (err instanceof ItemDomainError) {
    const code = ["STALE_CANDIDATES", "CANDIDATE_ALREADY_LINKED", "DUPLICATE_DECISION"].includes(err.code) ? "CONFLICT"
      : ["ITEM_NOT_FOUND", "LOT_NOT_FOUND"].includes(err.code) ? "NOT_FOUND"
        : err.code === ITEM_PREVIOUSLY_WITHDRAWN ? "PRECONDITION_FAILED" : "BAD_REQUEST";
    throw new TRPCError({ code, message: err.message });
  }
  throw err;
}

// ─── Governança ────────────────────────────────────────────────────────────────────────

/**
 * R9 / SEM-050 — a governança é FAIL-CLOSED: erro ao ler emissões oficiais ou documentos aprovados PROPAGA, nunca vira
 * "nada emitido/consumido" ⇒ "define". Nas escritas a recusa é a própria exceção (zero escrita). Na leitura do
 * workspace use `readGovernanceForDisplay`: a tela pode renderizar, mas a governança sai marcada DESCONHECIDA
 * (bloqueada), nunca "sem restrição".
 */
async function loadGovernance(org: number, pid: string, ctx: ProcurementCanonicalContext | null): Promise<GovernanceState> {
  // As leituras da camada de dados devolvem null/vazio SEM banco ("nada emitido") — isso nunca pode virar "sem restrição".
  if (!(await getDb())) throw new Error("GOVERNANCE_UNAVAILABLE: persistência indisponível — governança não verificável.");
  const officialEmittedKinds: string[] = [];
  for (const k of ["etp", "tr", "edital"] as const) {
    if (await getLatestOfficialPromotion(org, pid, k)) officialEmittedKinds.push(k);
  }
  const consumed = new Set<string>();
  for (const k of ["dfd", "etp", "tr", "edital"] as const) {
    const doc = await getGeneratedDocumentByKind(pid, org, k);
    if (!doc || doc.status !== "aprovado") continue;
    for (const key of Object.keys(readMarkers(doc.sources ?? []).prefill)) if (key.startsWith("item:")) consumed.add(key.slice(5));
    // ETP/TR/Edital APROVADO gerado no modo canônico (`qtd:prevista`) consumiu a quantidade PREVISTA de todos
    // os Itens da contratação — mesma regra do DFD (definir 1ª vez um "a definir" continua permitido).
    if (k !== "dfd" && ctx && (doc.sources ?? []).includes("qtd:prevista")) for (const it of ctx.items) consumed.add(it.key);
    if (k === "dfd" && ctx) for (const l of linkDFDRows(parseDFD(doc.content), buildDFDPrefill(ctx).items, doc.sources ?? [])) if (l.itemId) consumed.add(l.itemId);
  }
  return { officialEmittedKinds, itemsConsumedByApproved: consumed };
}

/** Estado de governança para a LEITURA: `known=false` quando qualquer leitura de governança falhou (ou o contexto canônico não pôde ser lido). */
export type GovernanceRead =
  | { known: true; state: GovernanceState }
  | { known: false; state: GovernanceState; failure: "GOVERNANCE_READ_FAILED" | "CONTEXT_UNAVAILABLE" };

const EMPTY_GOVERNANCE: GovernanceState = { officialEmittedKinds: [], itemsConsumedByApproved: new Set<string>() };

/**
 * R9 / SEM-050 (leitura) — NUNCA converte erro em "sem restrição": falha de leitura OU contexto canônico indisponível
 * (ele define o que o ETP/TR/DFD aprovados consumiram) ⇒ `known: false` (o chamador bloqueia ações decisivas).
 */
export async function readGovernanceForDisplay(org: number, pid: string, ctx: ProcurementCanonicalContext | null, correlationId = ""): Promise<GovernanceRead> {
  if (!ctx) {
    log.warn("procurement_items_governance_unknown", { organizationId: org, processId: pid, correlationId, failure: "CONTEXT_UNAVAILABLE" });
    return { known: false, state: EMPTY_GOVERNANCE, failure: "CONTEXT_UNAVAILABLE" };
  }
  try {
    return { known: true, state: await loadGovernance(org, pid, ctx) };
  } catch (err) {
    log.warn("procurement_items_governance_unknown", { organizationId: org, processId: pid, correlationId, failure: "GOVERNANCE_READ_FAILED", error: err instanceof Error ? err.message : String(err) });
    return { known: false, state: EMPTY_GOVERNANCE, failure: "GOVERNANCE_READ_FAILED" };
  }
}

export const GOVERNANCE_UNKNOWN_REASON =
  "Não foi possível verificar se esta necessidade já foi formalizada ou utilizada em documento aprovado (governança desconhecida). Alterações estão bloqueadas até a verificação — tente novamente.";

function assertNotGoverned(state: GovernanceState, change: NeedChange, itemId: string | null): void {
  const reason = governedChangeReason(state, change, itemId);
  if (reason) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${GOVERNED_CHANGE_REQUIRED}: ${reason}` });
}

// ─── Runner de escrita (idempotência + transação única) ──────────────────────────────────

async function runItemsWrite<T>(a: Actor & { op: string; idempotencyKey: string; payload: unknown }, fn: (tx: ProcurementExecutor) => Promise<T>): Promise<{ result: T; replayed: boolean }> {
  const payloadHash = createHash("sha256").update(JSON.stringify({ op: a.op, o: a.organizationId, p: a.processId, x: a.payload })).digest("hex");
  const check = await checkIdempotency(a.idempotencyKey, a.actorUserId, a.organizationId, a.op, payloadHash);
  if (check.status === "completed") {
    if (check.payloadMismatch) throw new TRPCError({ code: "CONFLICT", message: "Idempotency-Key reutilizada com conteúdo diferente — operação recusada." });
    const raw = check.response;
    return { result: (typeof raw === "string" ? JSON.parse(raw) : raw) as T, replayed: true };
  }
  if (check.status === "processing") throw new TRPCError({ code: "CONFLICT", message: "Operação idêntica já em processamento — aguarde a conclusão." });
  const db = await getDb();
  if (!db) {
    await failIdempotencyKey(a.idempotencyKey, a.actorUserId, a.organizationId).catch(() => {});
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Persistência indisponível — nada foi gravado." });
  }
  try {
    let result!: T;
    await db.transaction(async (tx) => {
      // PROMPT 15.1 — instrução da Direta protegida após ratificação: 1ª trava da transação (workspace → item). Licitação: no-op.
      await assertDirectInstructionWritableTx(tx as unknown as ProcurementExecutor, a.organizationId, a.processId, "Alteração dos itens da contratação");
      result = await fn(tx as unknown as ProcurementExecutor);
      await saveIdempotencyResult(a.idempotencyKey, a.actorUserId, a.organizationId, result, tx);
    });
    return { result, replayed: false };
  } catch (err) {
    await failIdempotencyKey(a.idempotencyKey, a.actorUserId, a.organizationId).catch(() => {});
    throw err;
  }
}

function staleRevision(): never {
  throw new TRPCError({ code: "CONFLICT", message: "STALE_REVISION: o item foi alterado por outra pessoa — recarregue antes de salvar." });
}

async function requireItem(tx: ProcurementExecutor, a: Actor, itemId: string, expectedRevision: number): Promise<ProcurementItem> {
  const it = await lockItem(tx, a.organizationId, a.processId, itemId);
  if (!it) throw new TRPCError({ code: "NOT_FOUND", message: "Item inexistente neste processo." });
  if (it.revision !== expectedRevision) staleRevision();
  return it;
}

async function requireLot(tx: ProcurementExecutor, a: Actor, lotId: string): Promise<ProcurementLot> {
  const lot = await lockLot(tx, a.organizationId, a.processId, lotId);
  if (!lot || lot.status !== "active") throw new TRPCError({ code: "NOT_FOUND", message: "Lote inexistente ou arquivado neste processo." });
  return lot;
}

/**
 * R9 / SEM-067 — libera o código de lotes ARQUIVADOS que ainda o reservam (arquivados antes desta correção): renomeia o
 * `code_key` deterministicamente (`archivedLotCodeKey`) sob lock, na transação do chamador, com evento de auditoria.
 */
async function releaseArchivedLotCodes(tx: ProcurementExecutor, a: Actor, codeKey: string, events: ItemEvent[]): Promise<void> {
  for (const lot of await lockLotsByCodeKey(tx, a.organizationId, a.processId, codeKey)) {
    if (lot.status !== "archived") continue;
    const released = archivedLotCodeKey(lot.codeKey, lot.id);
    if (!(await updateLotCAS(tx, a.organizationId, a.processId, lot.id, lot.revision, a.actorUserId, { codeKey: released }))) staleRevision();
    events.push({ lotId: lot.id, eventType: "procurement_lot_code_released", actorUserId: a.actorUserId, beforeHash: stateHash(lot.codeKey), afterHash: stateHash(released), source: "system", reason: "lote arquivado não reserva o código" });
  }
}

/**
 * Quantidade PREVISTA → ledger do Contexto Canônico (fonte "user", confirmada), com superação consciente:
 * `basisValueHash` = o valor vigente que o servidor viu; em CONFLITO, uma afirmação por valor divergente
 * (todas com o mesmo valor novo) — a decisão humana resolve o conflito explicitamente.
 */
async function writePlannedQuantity(tx: ProcurementExecutor, a: Actor, itemId: string, current: CanonicalField | null, value: number | null, revision: number, mode: string): Promise<void> {
  const bases = current?.status === "conflict" && current.conflict?.length
    ? current.conflict.map((c) => stateHashOfFact(c.value))
    : [current?.valueHash ?? null];
  // R10 / SEM-037 — pela porta ÚNICA de escrita do ledger (`recordContextAssertions`): a checagem de política de
  // autoridade (fonte × caminho) vale também aqui; fonte não autorizada é recusada (CONTEXT_SOURCE_NOT_ALLOWED).
  await recordContextAssertions({
    organizationId: a.organizationId, processId: a.processId, correlationId: a.correlationId, executor: tx,
    facts: bases.map((basis, i) => ({
      path: itemPath(itemId, "plannedQuantity"), value, sourceType: "user" as const,
      sourceId: i === 0 ? ITEMS_AREA_SOURCE : `${ITEMS_AREA_SOURCE}#${i}`,
      sourceVersion: `r${revision}:${mode}`, status: "confirmed" as const, actorUserId: a.actorUserId, basisValueHash: basis,
    })),
  });
}

/** Hash de fato (mesma normalização do ledger) — base da superação consciente. */
function stateHashOfFact(v: string | number | null): string { return factValueHash(v); }

function plannedField(ctx: ProcurementCanonicalContext | null, itemId: string): CanonicalField | null {
  return ctx?.items.find((i) => i.key === itemId)?.plannedQuantity ?? null;
}

async function ctxOrNull(a: Actor, executor?: ProcurementExecutor): Promise<ProcurementCanonicalContext | null> {
  return resolveProcurementContext({ organizationId: a.organizationId, processId: a.processId, correlationId: a.correlationId, executor }).catch(() => null);
}

/** R9 / SEM-050 — contexto para GOVERNAR uma escrita: falha de leitura recusa a escrita (fail-closed). */
async function ctxForWrite(a: Actor, executor?: ProcurementExecutor): Promise<ProcurementCanonicalContext> {
  return resolveProcurementContext({ organizationId: a.organizationId, processId: a.processId, correlationId: a.correlationId, executor });
}

// ─── Workspace (leitura) ─────────────────────────────────────────────────────────────────

export interface ItemsWorkspaceItem {
  id: string; description: string; unit: string; lotId: string | null; ordinal: number; status: string; revision: number;
  origin: string; provenance: ItemProvenance;
  plannedQuantity: { value: number | null; status: string; sourceType: string | null; mode: string | null; actorUserId: number | null; updatedAt: string | null };
  /**
   * `sourceQuantity` = valor CONGELADO no vínculo; `currentQuantity`/`sourceFound` (R9 / SEM-049) = valor ATUAL da fonte
   * lido pelo servidor — a UI mostra o diff (vínculo × atual) antes de "Usar N" e confirma o valor atual.
   */
  sources: Array<{
    sourceType: string; sourceId: string; sourceQuantity: number | null; sourceLotCode: string | null; sourceDescription: string; sourceUnit: string;
    currentQuantity: number | null; sourceFound: boolean;
  }>;
  unitReferencePriceCents: number | null; priceAmbiguous: boolean; estimatedTotalCents: number | null;
  /** R9 / SEM-028, SEM-031 — por que o preço vinculado não é autoritativo (null = sem bloqueio). */
  priceBlockedReason: PriceBlockedReason | null;
}

export interface ItemsWorkspace {
  items: ItemsWorkspaceItem[];
  withdrawn: Array<{ id: string; description: string; unit: string }>;
  lots: Array<{ id: string; code: string; name: string; description: string | null; ordinal: number; revision: number; itemCount: number }>;
  hasLots: boolean;
  stats: { itemCount: number; lotCount: number; unassignedItemCount: number; unknownQuantityCount: number; conflictCount: number };
  estimatedTotalCents: number | null;
  contextVersion: number | null; contextDigest: string | null;
  /**
   * R9 / SEM-050 — `state: "unknown"` ⇒ a leitura de governança falhou: `locked` é true (bloqueio decisivo),
   * `officialEmittedKinds` NÃO é confiável (vazio ≠ "nada emitido") e `unknownReason` diz qual leitura falhou.
   */
  governance: { locked: boolean; reason: string | null; officialEmittedKinds: string[]; state: "known" | "unknown"; unknownReason: "GOVERNANCE_READ_FAILED" | "CONTEXT_UNAVAILABLE" | null };
  /**
   * `priceResearchItems` = Itens Inteligentes ELEGÍVEIS (lineage governado); `priceResearchSessionsPending` =
   * sessões de Pesquisa de Preços do processo ainda não promovidas (em revisão/aguardando promoção).
   */
  sources: {
    priceResearchItems: number; priceResearchSessionsPending: number; dfdRows: number;
    /** LICIGOV-FAST-DOC-JOURNEY-01 — por que itens da Pesquisa ainda não estão disponíveis (só contagens, da regra central). `null` = leitura falhou. */
    eligibility: Pick<PriceResearchEligibilitySummary, "intelligentItemCount" | "itemNotApprovedCount" | "manualUnreviewedCount" | "rejectedCount" | "legacyOrUnlinkedCount"> | null;
  };
  /** Quantidades do documento da demanda × itens já cadastrados (ligação inequívoca). `null` = sem tabela utilizável. */
  demand: DemandSideView | null;
}

/** Comparação com a tabela do documento da demanda: evidência para a decisão da pessoa; nada é adotado sozinho. */
export interface DemandSideView { fileName: string; matches: DemandMatch[]; unmatched: DemandDocumentRow[] }

async function demandSide(org: number, pid: string, items: Parameters<typeof compareWithDemand>[1]): Promise<DemandSideView | null> {
  const reading = await readDemandDocument({ organizationId: org, processId: pid }).catch(() => null);
  if (!reading) return null;
  const c = compareWithDemand(reading.rows, items);
  return { fileName: reading.fileName, matches: [...c.matches], unmatched: [...c.unmatched] };
}

/**
 * Itens Inteligentes do processo + proveniência COMPROVADA das pesquisas (tenant-scoped) → elegibilidade
 * central (`priceResearchCandidateEligibility`). Única porta de entrada da Pesquisa como fonte de candidatos.
 */
async function priceResearchEvidence(org: number, pid: string, executor?: ProcurementExecutor) {
  const [iis, prov] = await Promise.all([listIntelligentItems(pid, org), listPriceResearchProvenance(org, pid, executor)]);
  const items: IntelligentItemSource[] = iis.map((i) => ({
    id: i.id, description: i.description, unit: i.unit, quantity: i.quantity, status: i.status, sourceState: i.sourceState,
    approvedBy: i.approvedBy, sourceResearchId: i.sourceResearchId,
    evidenceResearchIds: i.suppliers.map((q) => q.researchId ?? "").filter((x) => x !== ""),
  }));
  const researches = new Map(prov.researches.map((r) => [r.researchId, r]));
  return { items, researches, summary: summarizePriceResearchEligibility(items, researches), sessionsPending: prov.sessionsAwaitingPromotion };
}

/** Vínculo price_research do Item Inteligente derivado do próprio item, ainda sem nenhuma cotação de pesquisa. */
function isPendingDerivedLink(org: number, pid: string, l: { itemId: string; sourceType: string; sourceId: string }, intelligent: readonly IntelligentItemSource[] | null): boolean {
  if (l.sourceType !== "price_research" || l.sourceId !== intelligentItemIdForProcurementItem(org, pid, l.itemId)) return false;
  const ii = intelligent?.find((i) => i.id === l.sourceId);
  return !ii || (ii.evidenceResearchIds ?? []).length === 0;
}

export async function getProcurementItemsWorkspace(a: Omit<Actor, "actorUserId">): Promise<ItemsWorkspace> {
  const t0 = Date.now();
  const actor = { ...a, actorUserId: 0 };
  const [items, lots, links, ctx, research, dfd, demandReading] = await Promise.all([
    listProcurementItems(a.organizationId, a.processId), listProcurementLots(a.organizationId, a.processId),
    listItemSourceLinks(a.organizationId, a.processId), ctxOrNull(actor),
    priceResearchEvidence(a.organizationId, a.processId).catch(() => null),
    getGeneratedDocumentByKind(a.processId, a.organizationId, "dfd").catch(() => null),
    readDemandDocument({ organizationId: a.organizationId, processId: a.processId }).catch(() => null),
  ]);
  const govRead = await readGovernanceForDisplay(a.organizationId, a.processId, ctx, a.correlationId);
  const gov = govRead.state;
  const byCtx = new Map((ctx?.items ?? []).map((i) => [i.key, i]));
  const currentQty = currentSourceQuantities({ links, items, lots, dfd: dfd ?? null, intelligent: research?.items ?? null });
  const active = items.filter((i) => i.status === "active");
  const activeLots = lots.filter((l) => l.status === "active");
  const view: ItemsWorkspaceItem[] = active
    .map((it) => {
      const c = byCtx.get(it.id);
      const pq = c?.plannedQuantity;
      const version = pq?.source?.version ?? null;
      return {
        id: it.id, description: it.description, unit: it.unit, lotId: activeLots.some((l) => l.id === it.lotId) ? it.lotId : null,
        ordinal: it.ordinal, status: it.status, revision: it.revision, origin: it.origin, provenance: it.provenance,
        plannedQuantity: {
          value: pq?.value ?? null, status: pq?.status ?? "unknown", sourceType: pq?.source?.type ?? null,
          mode: version ? version.split(":")[1] ?? null : pq?.source ? "dfd" : null,
          actorUserId: pq?.actorUserId ?? null, updatedAt: pq?.updatedAt ?? null,
        },
        // PROMPT 11 / INT-001 — o vínculo do Item Inteligente DERIVADO (análise técnica sem Pesquisa) só é fonte quando
        // passa a ter cotações; antes disso não é evidência e não aparece como "Pesquisa de Preços".
        sources: links.filter((l) => l.itemId === it.id && !isPendingDerivedLink(a.organizationId, a.processId, l, research?.items ?? null)).map((l) => {
          const k = sourceKey(l.itemId, l.sourceType, l.sourceId);
          return {
            sourceType: l.sourceType, sourceId: l.sourceId, sourceQuantity: l.sourceQuantity, sourceLotCode: l.sourceLotCode,
            sourceDescription: l.sourceDescription, sourceUnit: l.sourceUnit,
            currentQuantity: currentQty.get(k) ?? null, sourceFound: currentQty.has(k),
          };
        }),
        unitReferencePriceCents: c?.priceContext.unitReferencePriceCents ?? null,
        priceAmbiguous: c?.priceContext.priceAmbiguous ?? false,
        priceBlockedReason: c?.priceContext.priceBlockedReason ?? null,
        estimatedTotalCents: c?.estimatedTotalCents ?? null,
      };
    });
  const lotOrder = new Map(activeLots.map((l, i) => [l.id, i]));
  view.sort((x, y) => {
    const lx = x.lotId === null ? Number.MAX_SAFE_INTEGER : lotOrder.get(x.lotId)!;
    const ly = y.lotId === null ? Number.MAX_SAFE_INTEGER : lotOrder.get(y.lotId)!;
    return lx - ly || x.ordinal - y.ordinal || (x.id < y.id ? -1 : 1);
  });
  const totals = view.map((v) => v.estimatedTotalCents);
  const complete = view.length > 0 && totals.every((t) => t !== null);
  // R9 / SEM-050 — governança DESCONHECIDA ⇒ travada (nunca "sem restrição"): a tela renderiza, as ações decisivas não.
  const govReason = govRead.known ? governedChangeReason(gov, "create", null) : GOVERNANCE_UNKNOWN_REASON;
  const out: ItemsWorkspace = {
    items: view,
    withdrawn: items.filter((i) => i.status === "withdrawn").map((i) => ({ id: i.id, description: i.description, unit: i.unit })),
    lots: activeLots.map((l) => ({ id: l.id, code: l.code, name: l.name, description: l.description, ordinal: l.ordinal, revision: l.revision, itemCount: view.filter((v) => v.lotId === l.id).length })),
    hasLots: activeLots.length > 0,
    stats: {
      itemCount: view.length, lotCount: activeLots.length,
      unassignedItemCount: activeLots.length ? view.filter((v) => v.lotId === null).length : 0,
      unknownQuantityCount: view.filter((v) => v.plannedQuantity.value === null).length,
      conflictCount: view.filter((v) => v.plannedQuantity.status === "conflict").length,
    },
    estimatedTotalCents: complete ? sumCents(totals as number[]) : null,
    contextVersion: ctx?.version ?? null, contextDigest: ctx ? ctx.digest.slice(0, 16) : null,
    governance: {
      locked: govReason !== null, reason: govReason, officialEmittedKinds: [...gov.officialEmittedKinds],
      state: govRead.known ? "known" : "unknown", unknownReason: govRead.known ? null : govRead.failure,
    },
    sources: {
      priceResearchItems: research?.summary.eligibleCount ?? 0,
      priceResearchSessionsPending: research?.sessionsPending ?? 0,
      dfdRows: dfd ? unlinkedRows(dfd, items, lots, links).length : 0,
      eligibility: research ? {
        intelligentItemCount: research.summary.intelligentItemCount, itemNotApprovedCount: research.summary.itemNotApprovedCount,
        manualUnreviewedCount: research.summary.manualUnreviewedCount, rejectedCount: research.summary.rejectedCount, legacyOrUnlinkedCount: research.summary.legacyOrUnlinkedCount,
      } : null,
    },
    demand: demandReading ? (() => {
      const c = compareWithDemand(demandReading.rows, view.map((v) => ({ key: v.id, description: v.description, unit: v.unit, quantity: v.plannedQuantity.status === "conflict" ? null : v.plannedQuantity.value })));
      return { fileName: demandReading.fileName, matches: [...c.matches], unmatched: [...c.unmatched] };
    })() : null,
  };
  log.info("procurement_items_workspace_resolved", {
    organizationId: a.organizationId, processId: a.processId, correlationId: a.correlationId,
    itemCount: out.stats.itemCount, lotCount: out.stats.lotCount, unassignedItemCount: out.stats.unassignedItemCount,
    unknownQuantityCount: out.stats.unknownQuantityCount, conflictCount: out.stats.conflictCount,
    candidateCount: out.sources.priceResearchItems + out.sources.dfdRows, durationMs: Date.now() - t0,
  });
  return out;
}

// ─── Candidatos (projeção read-only) ─────────────────────────────────────────────────────

/**
 * Ligação ATUAL das linhas da tabela do DFD aos Itens Canônicos — mesma ligação do DFD assistido, na MESMA ordem de
 * autoridade: linhagem persistida (canonicalItemId) → vínculo de fonte persistido (linha já confirmada como
 * item; R9 / SEM-068: com o ORDINAL da linha quando a chave o tem) → recuperação por fingerprint exato (legado).
 * Cada linha carrega seu `rowOrdinal` (posição 1-based na tabela INTEIRA).
 */
function dfdLinkedRows(
  doc: { id: string; content: string; sources?: string[] | null },
  items: readonly ProcurementItem[], lots: readonly ProcurementLot[], links: readonly ItemSourceLink[],
) {
  const code = new Map(lots.filter((l) => l.status === "active").map((l) => [l.id, l.code]));
  const linkable = items.filter((i) => i.status === "active").map((i) => ({
    key: i.id, fingerprint: i.fingerprint, lotCode: i.lotId ? code.get(i.lotId) ?? null : null,
    description: i.description, unit: i.unit, plannedQuantity: null, qtyOrigin: null, qtyConflict: false,
  }));
  const sourceLinks = links.filter((l) => l.sourceType === "dfd" && l.sourceId === doc.id)
    .map((l) => ({ ...parseDfdSourceItemKey(l.sourceItemKey), itemId: l.itemId }));
  return linkDFDRows(parseDFD(doc.content), linkable, doc.sources ?? [], sourceLinks).map((l, i) => ({ ...l, rowOrdinal: i + 1 }));
}

/** Linhas do DFD sem Item Canônico correspondente. Linha já ligada NÃO volta a ser candidata. */
function unlinkedRows(
  doc: { id: string; content: string; sources?: string[] | null },
  items: readonly ProcurementItem[], lots: readonly ProcurementLot[], links: readonly ItemSourceLink[],
) {
  return dfdLinkedRows(doc, items, lots, links).filter((l) => l.itemId === null).map((l) => ({ ...l.row, rowOrdinal: l.rowOrdinal }));
}

export interface CandidateProjection {
  source: CandidateSourceType;
  candidates: ItemCandidate[];
  sourceDigest: string;
  counts: { sourceItemCount: number; matchedCount: number; newCandidateCount: number; ambiguousCount: number; blockedCount: number };
  /** Pesquisa de Preços: elegibilidade (só contagens) — por que itens existentes NÃO viraram candidatos. */
  eligibility?: PriceResearchEligibilitySummary & { sessionsPending: number };
}

async function projectCandidates(org: number, pid: string, source: CandidateSourceType, executor?: ProcurementExecutor): Promise<CandidateProjection> {
  const [items, lots, links] = await Promise.all([
    listProcurementItems(org, pid, executor), listProcurementLots(org, pid, executor), listItemSourceLinks(org, pid, executor),
  ]);
  let sources;
  let eligibility: CandidateProjection["eligibility"];
  if (source === "price_research") {
    // SOMENTE evidência governada: lineage até sessão promovida (revisão humana aprovada) ou importação manual
    // com Item aprovado por humano. Existir em intelligent_items NÃO basta.
    const ev = await priceResearchEvidence(org, pid, executor);
    sources = priceResearchCandidateSources(ev.items, ev.researches);
    eligibility = { ...ev.summary, sessionsPending: ev.sessionsPending };
  } else {
    const dfd = await getGeneratedDocumentByKind(pid, org, "dfd");
    // Só linhas do DFD que AINDA não correspondem a um Item Canônico (as demais já são o próprio item).
    sources = dfd ? dfdCandidateSources(dfd.id, unlinkedRows(dfd, items, lots, links).map((r) => ({ description: r.description, unit: r.unit, quantity: r.quantity, lotCode: r.lotCode, rowOrdinal: r.rowOrdinal }))) : [];
  }
  const candidates = matchCandidates(sources, items, links, lots);
  const sourceDigest = createHash("sha256").update(JSON.stringify(candidates.map((c) => [c.candidateKey, c.sourceDigest, c.match.status, c.match.candidateItemIds, c.withdrawnItemId ?? null]))).digest("hex").slice(0, 32);
  const counts = {
    sourceItemCount: candidates.length,
    matchedCount: candidates.filter((c) => c.match.status === "linked").length,
    newCandidateCount: candidates.filter((c) => c.match.status === "new").length,
    ambiguousCount: candidates.filter((c) => c.match.status === "ambiguous" || c.match.status === "possible_match").length,
    blockedCount: candidates.filter((c) => c.match.status === "blocked").length,
  };
  return { source, candidates, sourceDigest, counts, ...(eligibility ? { eligibility } : {}) };
}

/** "Preparar itens da contratação" — projeção determinística (mesma fonte ⇒ mesmos candidatos). Não grava nada. */
export async function prepareItemCandidates(a: Omit<Actor, "actorUserId"> & { source: CandidateSourceType }): Promise<CandidateProjection & { demand: DemandSideView | null }> {
  const p = await projectCandidates(a.organizationId, a.processId, a.source);
  const demand = a.source === "price_research"
    ? await demandSide(a.organizationId, a.processId, p.candidates.map((c) => ({ key: c.candidateKey, description: c.description, unit: c.unit, quantity: c.sourceQuantity }))) : null;
  log.info("procurement_items_candidates_prepared", {
    organizationId: a.organizationId, processId: a.processId, correlationId: a.correlationId, source: a.source,
    sourceDigest: p.sourceDigest.slice(0, 16), ...p.counts,
    // Só CONTAGENS (sem descrições): elegíveis × inelegíveis por motivo; sessões ainda não promovidas.
    ...(p.eligibility ? {
      intelligentItemCount: p.eligibility.intelligentItemCount, eligibleCount: p.eligibility.eligibleCount,
      ineligibleCount: p.eligibility.ineligibleCount, rejectedCount: p.eligibility.rejectedCount,
      legacyOrUnlinkedCount: p.eligibility.legacyOrUnlinkedCount, manualUnreviewedCount: p.eligibility.manualUnreviewedCount,
      promotedSessionCount: p.eligibility.promotedSessionCount, pendingReviewSessionCount: p.eligibility.sessionsPending,
    } : {}),
  });
  return { ...p, demand };
}

/** Proveniência da quantidade confirmada quando ela é a do documento da demanda (comparada pelo servidor, nunca declarada pela tela). */
function demandEvidence(reading: DemandDocumentReading | null, item: { description: string; unit: string }, quantity: number | null): Record<string, unknown> | null {
  if (!reading || quantity === null) return null;
  const m = compareWithDemand(reading.rows, [{ key: "x", ...item, quantity }]).matches[0];
  return m?.relation === "equal" ? { demandDocument: { stagingId: reading.stagingId, revision: reading.revision, contentHash: reading.contentHash.slice(0, 16), quantity: m.demandQuantity } } : null;
}

// ─── Confirmar candidatos (transação única) ──────────────────────────────────────────────

/**
 * `alreadyPresent` (R9 / SEM-069): itens/vínculos que JÁ existiam (ativos) e por isso não foram criados de novo — a
 * resposta nunca diz "sucesso" escondendo que nada aconteceu.
 */
export interface ConfirmResult { created: string[]; linked: string[]; skipped: number; lotsCreated: string[]; alreadyPresent: string[] }

export async function confirmItemCandidates(a: Actor & {
  source: CandidateSourceType; expectedSourceDigest: string; decisions: CandidateDecision[]; idempotencyKey: string;
}): Promise<{ result: ConfirmResult; replayed: boolean }> {
  const projection = await projectCandidates(a.organizationId, a.processId, a.source);
  const demand = await readDemandDocument({ organizationId: a.organizationId, processId: a.processId }).catch(() => null);
  return runItemsWrite({ ...a, op: "procurement.items.confirm", payload: { s: a.source, d: a.expectedSourceDigest, x: a.decisions } }, async (tx) => {
    if (projection.sourceDigest !== a.expectedSourceDigest) {
      throw new TRPCError({ code: "CONFLICT", message: "STALE_CANDIDATES: a lista de itens identificados mudou — recarregue e revise novamente." });
    }
    const [items, lots] = await Promise.all([listProcurementItems(a.organizationId, a.processId, tx), listProcurementLots(a.organizationId, a.processId, tx)]);
    let plan;
    try {
      plan = planCandidateDecisions({ organizationId: a.organizationId, processId: a.processId, candidates: projection.candidates, decisions: a.decisions, items, lots });
    } catch (e) { domainError(e); }
    const gov = await loadGovernance(a.organizationId, a.processId, null);
    if (plan.creates.length || plan.lotsToCreate.length) assertNotGoverned(gov, "create", null);

    const events: ItemEvent[] = [];
    const now = new Date().toISOString();
    for (const l of plan.lotsToCreate) {
      // R9 / SEM-067 — lote arquivado (inclusive legado) não reserva o código; o novo lote tem id próprio (freshLotId).
      await releaseArchivedLotCodes(tx, a, l.codeKey, events);
      const ord = await nextLotOrdinal(tx, a.organizationId, a.processId);
      const created = await insertLotIfAbsent(tx, {
        id: l.lotId, organizationId: a.organizationId, processId: a.processId, code: l.code, codeKey: l.codeKey,
        name: `Lote ${l.code}`, description: null, ordinal: ord, status: "active", revision: 1, createdBy: a.actorUserId, updatedBy: a.actorUserId,
      }, a.correlationId);
      // Código tomado por outro lote ATIVO entre a leitura e a escrita: nunca deixar itens apontando para um lote que não
      // foi criado (pertencimento pendente) — recusa e pede recarga.
      if (!created) throw new TRPCError({ code: "CONFLICT", message: "STALE_CANDIDATES: os lotes do processo mudaram — recarregue e revise novamente." });
      events.push({ lotId: l.lotId, eventType: "procurement_lot_created", actorUserId: a.actorUserId, afterHash: stateHash([l.code]), source: "source_structure" });
    }
    const result: ConfirmResult = { created: [], linked: [], skipped: plan.skipped, lotsCreated: plan.lotsToCreate.map((l) => l.lotId), alreadyPresent: [] };
    const link = (itemId: string, c: ItemCandidate): Omit<ItemSourceLink, "createdAt"> => ({
      itemId, sourceType: c.sourceType, sourceId: c.sourceId, sourceItemKey: c.sourceItemKey, sourceDigest: c.sourceDigest,
      sourceQuantity: c.sourceQuantity, sourceDescription: c.description, sourceUnit: c.unit, sourceLotCode: c.sourceLotCode, createdBy: a.actorUserId,
    });
    for (const c of plan.creates) {
      const ord = await nextItemOrdinal(tx, a.organizationId, a.processId);
      const lotId = c.lot.kind === "none" ? null : c.lot.lotId;
      const src = c.candidate.sourceType;
      const provenance: ItemProvenance = {
        description: { source: c.descriptionOverridden ? "user" : src, sourceId: c.candidate.sourceId, sourceValue: c.candidate.description, overriddenBy: c.descriptionOverridden ? a.actorUserId : null, at: now },
        unit: { source: c.unitOverridden ? "user" : src, sourceId: c.candidate.sourceId, sourceValue: c.candidate.unit, overriddenBy: c.unitOverridden ? a.actorUserId : null, at: now },
        lot: { assignedBy: lotId ? a.actorUserId : null, source: c.lot.kind === "source" ? "source_structure" : lotId ? "manual" : null, at: lotId ? now : null },
        manual: null,
      };
      const inserted = await insertItemIfAbsent(tx, {
        id: c.itemId, organizationId: a.organizationId, processId: a.processId, description: c.description, unit: c.unit,
        lotId, ordinal: ord, status: "active", fingerprint: itemFingerprint(c.description, c.unit), origin: src, provenance,
        revision: 1, createdBy: a.actorUserId, updatedBy: a.actorUserId,
      }, a.correlationId);
      if (!inserted) {
        // id determinístico pela origem ⇒ confirmar de novo não duplica. R9 / SEM-069: mas um item RETIRADO com esse id
        // não é "reincluído" em silêncio — recusa explícita (não há transição retirado → ativo).
        const existing = await lockItem(tx, a.organizationId, a.processId, c.itemId);
        if (!existing || existing.status !== "active") {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${ITEM_PREVIOUSLY_WITHDRAWN}: este item já foi retirado da contratação e não é reincluído automaticamente — adicione-o manualmente se a necessidade voltou.` });
        }
        await insertSourceLinkIfAbsent(tx, a.organizationId, a.processId, link(c.itemId, c.candidate), a.correlationId);
        result.alreadyPresent.push(c.itemId);
        continue;
      }
      const linked = await insertSourceLinkIfAbsent(tx, a.organizationId, a.processId, link(c.itemId, c.candidate), a.correlationId);
      result.created.push(c.itemId);
      events.push({ itemId: c.itemId, eventType: "procurement_item_created", actorUserId: a.actorUserId, afterHash: stateHash([c.description, c.unit, lotId]), source: src,
        details: { descriptionOverridden: c.descriptionOverridden, unitOverridden: c.unitOverridden } });
      if (linked) events.push({ itemId: c.itemId, eventType: "procurement_source_item_linked", actorUserId: a.actorUserId, source: src, afterHash: c.candidate.sourceDigest.slice(0, 16) });
      if (lotId) events.push({ itemId: c.itemId, lotId, eventType: "procurement_item_assigned_to_lot", actorUserId: a.actorUserId, source: c.lot.kind === "source" ? "source_structure" : "manual" });
      if (c.quantity !== null) {
        await writePlannedQuantity(tx, a, c.itemId, null, c.quantity, 1, c.quantityMode === "adopted_source" ? `adopted_source:${src}` : "informed");
        events.push({
          itemId: c.itemId, eventType: c.quantityMode === "adopted_source" ? "procurement_source_quantity_adopted" : "procurement_planned_quantity_changed",
          actorUserId: a.actorUserId, beforeHash: stateHash(null), afterHash: stateHash(c.quantity), source: c.quantityMode === "adopted_source" ? src : "user",
          details: c.quantityMode === "adopted_source"
            ? { observed: c.candidate.sourceQuantity, adopted: c.quantity, ...demandEvidence(demand, c, c.quantity) } : demandEvidence(demand, c, c.quantity),
        });
      }
    }
    for (const l of plan.links) {
      if (await insertSourceLinkIfAbsent(tx, a.organizationId, a.processId, link(l.itemId, l.candidate), a.correlationId)) {
        result.linked.push(l.itemId);
        events.push({ itemId: l.itemId, eventType: "procurement_source_item_linked", actorUserId: a.actorUserId, source: l.candidate.sourceType, afterHash: l.candidate.sourceDigest.slice(0, 16), reason: "associado pelo servidor" });
      } else result.alreadyPresent.push(l.itemId); // R9 / SEM-069: vínculo já existia — reportado, não silenciado
    }
    await appendItemEvents(tx, a.organizationId, a.processId, events, a.correlationId);
    if (result.created.length || result.linked.length) {
      await recordProcessEvent({
        organizationId: a.organizationId, processId: a.processId, eventType: "change", actor: String(a.actorUserId),
        summary: `Itens da contratação: ${result.created.length} item(ns) preparado(s) e ${result.linked.length} associado(s) a partir ${a.source === "price_research" ? "da Pesquisa de Preços" : "do DFD"}.`,
        refId: a.processId, correlationId: a.correlationId,
      }, tx);
    }
    log.info("procurement_item_candidate_prepared", {
      organizationId: a.organizationId, processId: a.processId, correlationId: a.correlationId, actorUserId: a.actorUserId, source: a.source,
      created: result.created.length, linked: result.linked.length, skipped: result.skipped, lotsCreated: result.lotsCreated.length,
      alreadyPresent: result.alreadyPresent.length,
    });
    return result;
  });
}

// ─── Item manual ──────────────────────────────────────────────────────────────────────────

export async function createManualItem(a: Actor & {
  description: string; unit: string; plannedQuantity?: string | number | null; lotId?: string | null;
  reason?: string | null; contextDocumentKind?: "dfd" | "etp" | "tr" | "edital" | null; idempotencyKey: string;
}): Promise<{ result: { itemId: string }; replayed: boolean }> {
  const description = normalizeText(a.description);
  const unit = normalizeText(a.unit);
  if (!description || !unit) throw new TRPCError({ code: "BAD_REQUEST", message: "INVALID_ITEM: descrição e unidade são obrigatórias." });
  const q = parsePlannedQuantity(a.plannedQuantity ?? null);
  if (!q.ok) throw new TRPCError({ code: "BAD_REQUEST", message: q.error });
  const contextDocumentId = a.contextDocumentKind
    ? (await getGeneratedDocumentByKind(a.processId, a.organizationId, a.contextDocumentKind))?.id ?? null : null;
  const itemId = procurementItemId(a.organizationId, a.processId, `manual:${a.actorUserId}:${a.idempotencyKey}`);
  return runItemsWrite({ ...a, op: "procurement.items.manual", payload: { description, unit, q: q.value, lot: a.lotId ?? null, r: a.reason ?? null, k: a.contextDocumentKind ?? null } }, async (tx) => {
    assertNotGoverned(await loadGovernance(a.organizationId, a.processId, null), "create", null);
    if (a.lotId) await requireLot(tx, a, a.lotId);
    const now = new Date().toISOString();
    const inserted = await insertItemIfAbsent(tx, {
      id: itemId, organizationId: a.organizationId, processId: a.processId, description, unit, lotId: a.lotId ?? null,
      ordinal: await nextItemOrdinal(tx, a.organizationId, a.processId), status: "active", fingerprint: itemFingerprint(description, unit),
      origin: "manual", revision: 1, createdBy: a.actorUserId, updatedBy: a.actorUserId,
      provenance: {
        description: { source: "manual", sourceId: null, sourceValue: null, overriddenBy: null, at: now },
        unit: { source: "manual", sourceId: null, sourceValue: null, overriddenBy: null, at: now },
        lot: { assignedBy: a.lotId ? a.actorUserId : null, source: a.lotId ? "manual" : null, at: a.lotId ? now : null },
        manual: { reason: a.reason?.trim() || null, contextDocumentId },
      },
    }, a.correlationId);
    if (inserted) {
      const events: ItemEvent[] = [{ itemId, eventType: "procurement_item_added_manually", actorUserId: a.actorUserId, afterHash: stateHash([description, unit, a.lotId ?? null]), source: "manual", reason: a.reason ?? null,
        details: contextDocumentId ? { contextDocumentKind: a.contextDocumentKind } : null }];
      if (a.lotId) events.push({ itemId, lotId: a.lotId, eventType: "procurement_item_assigned_to_lot", actorUserId: a.actorUserId, source: "manual" });
      if (q.value !== null) {
        await writePlannedQuantity(tx, a, itemId, null, q.value, 1, "informed");
        events.push({ itemId, eventType: "procurement_planned_quantity_changed", actorUserId: a.actorUserId, beforeHash: stateHash(null), afterHash: stateHash(q.value), source: "user" });
      }
      await appendItemEvents(tx, a.organizationId, a.processId, events, a.correlationId);
      await recordProcessEvent({ organizationId: a.organizationId, processId: a.processId, eventType: "change", actor: String(a.actorUserId), summary: "Itens da contratação: item adicionado manualmente.", refId: itemId, correlationId: a.correlationId }, tx);
    }
    return { itemId };
  });
}

// ─── Quantidade prevista (informar / "Usar N") ───────────────────────────────────────────

export type QuantityChange =
  | { itemId: string; expectedRevision: number; mode: "informed"; quantity: string | number | null }
  | {
      itemId: string; expectedRevision: number; mode: "adopt_source"; sourceType: CandidateSourceType; sourceId: string;
      /** R9 / SEM-049 — valor ATUAL da fonte que a pessoa viu e confirmou (diff vínculo × atual exibido antes). */
      expectedSourceQuantity?: number | null;
      /** R9 / SEM-055 — confirmação explícita de SUBSTITUIR uma quantidade prevista já definida (antigo → novo). */
      confirmReplace?: boolean;
    };

const sourceKey = (itemId: string, sourceType: string, sourceId: string) => `${itemId}|${sourceType}|${sourceId}`;

/**
 * R9 / SEM-049 — quantidade ATUAL de cada fonte vinculada (chave `sourceKey`), lida no servidor — o
 * `source_quantity` do vínculo é só o valor CONGELADO no momento do vínculo:
 *  - DFD: linha do DFD VIGENTE ligada ao item (mesma ligação do DFD assistido: linhagem → vínculo → fingerprint);
 *    vínculo de outro documento ou linha ausente ⇒ chave ausente (fonte não encontrada);
 *  - Pesquisa de Preços: quantidade atual do Item Inteligente (≤ 0 ⇒ null = sem quantidade).
 */
function currentSourceQuantities(p: {
  links: readonly ItemSourceLink[]; items: readonly ProcurementItem[]; lots: readonly ProcurementLot[];
  dfd: { id: string; content: string; sources?: string[] | null } | null;
  intelligent: ReadonlyArray<{ id: string; quantity: number }> | null;
}): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const dfdRowByItem = new Map<string, number | null>();
  if (p.dfd) for (const r of dfdLinkedRows(p.dfd, p.items, p.lots, p.links)) if (r.itemId) dfdRowByItem.set(r.itemId, r.row.quantity);
  const ii = new Map((p.intelligent ?? []).map((i) => [i.id, Number.isFinite(i.quantity) && i.quantity > 0 ? i.quantity : null]));
  for (const l of p.links) {
    const k = sourceKey(l.itemId, l.sourceType, l.sourceId);
    if (l.sourceType === "dfd") {
      if (p.dfd && p.dfd.id === l.sourceId && dfdRowByItem.has(l.itemId)) out.set(k, dfdRowByItem.get(l.itemId) ?? null);
    } else if (ii.has(l.sourceId)) out.set(k, ii.get(l.sourceId) ?? null);
  }
  return out;
}

const fmtQ = (q: number | string | null | undefined) => (q === null || q === undefined ? "sem quantidade" : typeof q === "number" ? formatQuantityBR(q) : q);

/**
 * Aplica 1..N decisões de quantidade numa ÚNICA transação (a ação "Usar quantidades do documento" é esta
 * mesma operação com N itens escolhidos no preview). "Usar N" = adoção EXPLÍCITA da quantidade vista na
 * fonte vinculada ao item (validada no servidor) — nunca automática. Nova versão do contexto; drafts que
 * consumiram o valor ficam desatualizados; documento aprovado ⇒ GOVERNED_CHANGE_REQUIRED.
 */
export async function setPlannedQuantities(a: Actor & { changes: QuantityChange[]; reason?: string | null; idempotencyKey: string }): Promise<{ result: { updated: string[] }; replayed: boolean }> {
  if (!a.changes.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Nenhuma alteração informada." });
  if (new Set(a.changes.map((c) => c.itemId)).size !== a.changes.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Item repetido na mesma operação." });
  const parsed = a.changes.map((c) => {
    if (c.mode !== "informed") return null;
    const q = parsePlannedQuantity(c.quantity);
    if (!q.ok) throw new TRPCError({ code: "BAD_REQUEST", message: q.error });
    return q.value;
  });
  const demand = await readDemandDocument({ organizationId: a.organizationId, processId: a.processId }).catch(() => null);
  return runItemsWrite({ ...a, op: "procurement.items.quantity", payload: { c: a.changes, r: a.reason ?? null } }, async (tx) => {
    const links = await listItemSourceLinks(a.organizationId, a.processId, tx);
    // R9 / SEM-049 — "Usar N" lê a quantidade ATUAL da fonte (DFD vigente / Item Inteligente), nunca só a congelada.
    const adopting = a.changes.some((c) => c.mode === "adopt_source");
    const currentQty = adopting
      ? await (async () => {
        const [items, lots, dfd, intelligent] = await Promise.all([
          listProcurementItems(a.organizationId, a.processId, tx), listProcurementLots(a.organizationId, a.processId, tx),
          a.changes.some((c) => c.mode === "adopt_source" && c.sourceType === "dfd") ? getGeneratedDocumentByKind(a.processId, a.organizationId, "dfd") : Promise.resolve(null),
          a.changes.some((c) => c.mode === "adopt_source" && c.sourceType === "price_research") ? listIntelligentItems(a.processId, a.organizationId) : Promise.resolve(null),
        ]);
        return currentSourceQuantities({ links, items, lots, dfd: dfd ?? null, intelligent });
      })()
      : new Map<string, number | null>();
    const ctx = await ctxForWrite(a, tx);
    const gov = await loadGovernance(a.organizationId, a.processId, ctx);
    const events: ItemEvent[] = [];
    const updated: string[] = [];
    for (const [i, c] of a.changes.entries()) {
      const it = await requireItem(tx, a, c.itemId, c.expectedRevision);
      if (it.status !== "active") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ITEM_WITHDRAWN: item retirado da contratação." });
      let value: number | null;
      let mode: string;
      let linkedQty: number | null = null;
      if (c.mode === "adopt_source") {
        const l = links.find((x) => x.itemId === it.id && x.sourceType === c.sourceType && x.sourceId === c.sourceId);
        if (!l) throw new TRPCError({ code: "BAD_REQUEST", message: "NO_SOURCE_QUANTITY: a fonte vinculada não informa quantidade para este item." });
        const k = sourceKey(it.id, l.sourceType, l.sourceId);
        const check = checkAdoptSourceQuantity({ linked: l.sourceQuantity, current: currentQty.has(k) ? (currentQty.get(k) ?? null) : undefined, expected: c.expectedSourceQuantity });
        if (!check.ok) {
          if (check.code === "SOURCE_NOT_FOUND") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "SOURCE_NOT_FOUND: a fonte vinculada não foi encontrada no documento vigente — nada foi adotado." });
          if (check.code === "NO_SOURCE_QUANTITY") throw new TRPCError({ code: "BAD_REQUEST", message: "NO_SOURCE_QUANTITY: a fonte vinculada não informa quantidade para este item." });
          throw new TRPCError({ code: "CONFLICT", message: `SOURCE_QUANTITY_CHANGED: a quantidade na fonte mudou (vínculo: ${fmtQ(check.linked)}; atual: ${fmtQ(check.current)}${check.expected !== undefined ? `; você confirmou: ${fmtQ(check.expected)}` : ""}). Confira o valor atual e confirme para usá-lo — nada foi adotado.` });
        }
        value = check.value; linkedQty = l.sourceQuantity; mode = `adopted_source:${l.sourceType}`;
      } else { value = parsed[i]; mode = "informed"; }
      const current = plannedField(ctx, it.id);
      const before = current?.value ?? null;
      if (current?.status !== "conflict" && stateHash(before) === stateHash(value)) continue; // no-op honesto
      // R9 / SEM-055 — "Usar N" não substitui em silêncio uma quantidade prevista JÁ definida: exige confirmação explícita.
      if (c.mode === "adopt_source" && !c.confirmReplace && adoptionNeedsReplaceConfirmation(current ? { value: before, status: current.status } : null)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `REPLACE_CONFIRMATION_REQUIRED: a quantidade prevista já definida (${fmtQ(before)}) seria substituída por ${fmtQ(value)} — confirme a substituição.` });
      }
      assertNotGoverned(gov, before === null && current?.status !== "conflict" ? "quantity_define" : "quantity_change", it.id);
      if (!(await updateItemCAS(tx, a.organizationId, a.processId, it.id, it.revision, a.actorUserId, {}))) staleRevision();
      await writePlannedQuantity(tx, a, it.id, current, value, it.revision + 1, mode);
      updated.push(it.id);
      events.push({
        itemId: it.id, eventType: c.mode === "adopt_source" ? "procurement_source_quantity_adopted" : "procurement_planned_quantity_changed",
        actorUserId: a.actorUserId, beforeHash: stateHash(before), afterHash: stateHash(value),
        source: c.mode === "adopt_source" ? c.sourceType : "user", reason: a.reason ?? null,
        details: c.mode === "adopt_source"
          ? { observed: value, linked: linkedQty, adopted: value, replaced: before !== null && current?.status !== "conflict", ...demandEvidence(demand, it, value) }
          : { resolvedConflict: current?.status === "conflict", ...demandEvidence(demand, it, value) },
      });
    }
    await appendItemEvents(tx, a.organizationId, a.processId, events, a.correlationId);
    if (updated.length) {
      await recordProcessEvent({ organizationId: a.organizationId, processId: a.processId, eventType: "change", actor: String(a.actorUserId),
        summary: `Itens da contratação: quantidade prevista definida/alterada em ${updated.length} item(ns).`, refId: a.processId, correlationId: a.correlationId }, tx);
    }
    return { updated };
  });
}

// ─── Descrição / unidade / retirada ───────────────────────────────────────────────────────

export async function updateProcurementItem(a: Actor & {
  itemId: string; expectedRevision: number; description?: string; unit?: string; reason?: string | null; idempotencyKey: string;
}): Promise<{ result: { itemId: string; revision: number }; replayed: boolean }> {
  return runItemsWrite({ ...a, op: "procurement.items.update", payload: { i: a.itemId, r: a.expectedRevision, d: a.description ?? null, u: a.unit ?? null, why: a.reason ?? null } }, async (tx) => {
    const it = await requireItem(tx, a, a.itemId, a.expectedRevision);
    const description = a.description === undefined ? it.description : normalizeText(a.description);
    const unit = a.unit === undefined ? it.unit : normalizeText(a.unit);
    if (!description || !unit) throw new TRPCError({ code: "BAD_REQUEST", message: "INVALID_ITEM: descrição e unidade são obrigatórias." });
    if (description === it.description && unit === it.unit) return { itemId: it.id, revision: it.revision };
    const gov = await loadGovernance(a.organizationId, a.processId, await ctxForWrite(a, tx));
    if (description !== it.description) assertNotGoverned(gov, "description", it.id);
    if (unit !== it.unit) assertNotGoverned(gov, "unit", it.id);
    const now = new Date().toISOString();
    const provenance: ItemProvenance = {
      ...it.provenance,
      description: description !== it.description ? { ...it.provenance.description, source: "user", overriddenBy: a.actorUserId, at: now } : it.provenance.description,
      unit: unit !== it.unit ? { ...it.provenance.unit, source: "user", overriddenBy: a.actorUserId, at: now } : it.provenance.unit,
    };
    if (!(await updateItemCAS(tx, a.organizationId, a.processId, it.id, it.revision, a.actorUserId, { description, unit, fingerprint: itemFingerprint(description, unit), provenance }))) staleRevision();
    // PROMPT 14.1 / Frente E — mudança MATERIAL da especificação (descrição/unidade normalizadas, o mesmo fingerprint que
    // propõe vínculos) exige reavaliação TÉCNICA: a aprovação dos Itens Inteligentes vinculados foi dada a outra
    // especificação e volta a "em análise" na MESMA transação. Mudança formal (caixa, acentos, espaços) não reabre nada.
    // A aprovação técnica NÃO é reaberta por alteração só financeira (cotações) — ver itemSourceUpdate.
    const material = itemFingerprint(description, unit) !== itemFingerprint(it.description, it.unit);
    const reopened: string[] = [];
    if (material) {
      const linked = [...new Set((await listItemSourceLinks(a.organizationId, a.processId, tx))
        .filter((l) => l.itemId === it.id && l.sourceType === "price_research").map((l) => l.sourceId))].sort();
      for (const iiId of linked) {
        const { applied } = await transitionItemStatusCAS({
          id: iiId, orgId: a.organizationId, fromStatuses: ["aprovado"], toStatus: "em_analise", approvedBy: null, updatedAt: now,
        }, tx);
        if (applied) reopened.push(iiId);
      }
    }
    await appendItemEvents(tx, a.organizationId, a.processId, [{
      itemId: it.id, eventType: "procurement_item_updated", actorUserId: a.actorUserId,
      beforeHash: stateHash([it.description, it.unit]), afterHash: stateHash([description, unit]), source: "user", reason: a.reason ?? null,
      details: { description: description !== it.description, unit: unit !== it.unit, material, technicalReviewReopened: reopened },
    }], a.correlationId);
    if (reopened.length > 0) {
      await recordProcessEvent({
        organizationId: a.organizationId, processId: a.processId, eventType: "update", actor: String(a.actorUserId),
        summary: `Especificação do Item da contratação alterada materialmente: ${reopened.length} Item(ns) Inteligente(s) vinculado(s) voltou(aram) para análise técnica (a aprovação anterior referia-se à especificação anterior; histórico preservado).`,
        correlationId: a.correlationId, idempotencyKey: `item-tech-reopen:${it.id}:${it.revision + 1}`,
      }, tx);
    }
    return { itemId: it.id, revision: it.revision + 1 };
  });
}

/** Retira o item da contratação (nunca hard-delete; motivo obrigatório; histórico e vínculos preservados). */
export async function withdrawProcurementItem(a: Actor & { itemId: string; expectedRevision: number; reason: string; idempotencyKey: string }) {
  if (!a.reason?.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o motivo da retirada." });
  return runItemsWrite({ ...a, op: "procurement.items.withdraw", payload: { i: a.itemId, r: a.expectedRevision, why: a.reason } }, async (tx) => {
    const it = await requireItem(tx, a, a.itemId, a.expectedRevision);
    if (it.status === "withdrawn") return { itemId: it.id };
    assertNotGoverned(await loadGovernance(a.organizationId, a.processId, await ctxForWrite(a, tx)), "withdraw", it.id);
    if (!(await updateItemCAS(tx, a.organizationId, a.processId, it.id, it.revision, a.actorUserId, { status: "withdrawn", withdrawnReason: a.reason.trim() }))) staleRevision();
    await appendItemEvents(tx, a.organizationId, a.processId, [{ itemId: it.id, lotId: it.lotId, eventType: "procurement_item_withdrawn", actorUserId: a.actorUserId, beforeHash: stateHash("active"), afterHash: stateHash("withdrawn"), source: "user", reason: a.reason }], a.correlationId);
    return { itemId: it.id };
  });
}

// ─── Lotes ─────────────────────────────────────────────────────────────────────────────────

export async function createProcurementLot(a: Actor & { code: string; name: string; description?: string | null; idempotencyKey: string }) {
  const code = normalizeText(a.code);
  const name = normalizeText(a.name);
  if (!code || !name) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe código e nome do lote." });
  const codeKey = lotCodeKey(code);
  return runItemsWrite({ ...a, op: "procurement.lots.create", payload: { code, name, d: a.description ?? null } }, async (tx) => {
    assertNotGoverned(await loadGovernance(a.organizationId, a.processId, null), "lot", null);
    // R9 / SEM-067 — lote ARQUIVADO não reserva o código (inclusive os arquivados antes desta correção) e o novo lote
    // ganha id próprio: `manual:<código>` de um arquivado nunca é reaproveitado.
    const events: ItemEvent[] = [];
    await releaseArchivedLotCodes(tx, a, codeKey, events);
    const lotId = freshLotId(a.organizationId, a.processId, `manual:${codeKey}`, (await listProcurementLots(a.organizationId, a.processId, tx)).map((l) => l.id));
    const ok = await insertLotIfAbsent(tx, {
      id: lotId, organizationId: a.organizationId, processId: a.processId, code, codeKey, name, description: a.description?.trim() || null,
      ordinal: await nextLotOrdinal(tx, a.organizationId, a.processId), status: "active", revision: 1, createdBy: a.actorUserId, updatedBy: a.actorUserId,
    }, a.correlationId);
    if (!ok) throw new TRPCError({ code: "CONFLICT", message: "LOT_CODE_EXISTS: já existe um lote com este código neste processo." });
    events.push({ lotId, eventType: "procurement_lot_created", actorUserId: a.actorUserId, afterHash: stateHash([code, name]), source: "manual" });
    await appendItemEvents(tx, a.organizationId, a.processId, events, a.correlationId);
    return { lotId };
  });
}

export async function updateProcurementLot(a: Actor & { lotId: string; expectedRevision: number; code?: string; name?: string; description?: string | null; idempotencyKey: string }) {
  return runItemsWrite({ ...a, op: "procurement.lots.update", payload: { l: a.lotId, r: a.expectedRevision, c: a.code ?? null, n: a.name ?? null, d: a.description ?? null } }, async (tx) => {
    const lot = await requireLot(tx, a, a.lotId);
    if (lot.revision !== a.expectedRevision) staleRevision();
    const code = a.code === undefined ? lot.code : normalizeText(a.code);
    const name = a.name === undefined ? lot.name : normalizeText(a.name);
    if (!code || !name) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe código e nome do lote." });
    const codeKey = lotCodeKey(code);
    const events: ItemEvent[] = [];
    if (codeKey !== lot.codeKey) {
      // R9 / SEM-067 — só lote ATIVO reserva código; arquivado (legado) é liberado na mesma transação.
      if ((await listProcurementLots(a.organizationId, a.processId, tx)).some((l) => l.status === "active" && l.codeKey === codeKey)) {
        throw new TRPCError({ code: "CONFLICT", message: "LOT_CODE_EXISTS: já existe um lote com este código neste processo." });
      }
      await releaseArchivedLotCodes(tx, a, codeKey, events);
    }
    const description = a.description === undefined ? lot.description : a.description?.trim() || null;
    if (!(await updateLotCAS(tx, a.organizationId, a.processId, lot.id, lot.revision, a.actorUserId, { code, codeKey, name, description }))) staleRevision();
    events.push({ lotId: lot.id, eventType: "procurement_lot_updated", actorUserId: a.actorUserId, beforeHash: stateHash([lot.code, lot.name, lot.description]), afterHash: stateHash([code, name, description]), source: "user" });
    await appendItemEvents(tx, a.organizationId, a.processId, events, a.correlationId);
    return { lotId: lot.id };
  });
}

/**
 * Arquiva o lote (nunca hard-delete). Exige lote vazio — itens são movidos explicitamente antes.
 * R9 / SEM-067 — arquivar LIBERA o código: o `code_key` é renomeado deterministicamente (`archivedLotCodeKey`) na
 * MESMA transação (o índice único cobre arquivados; sem migration). O código exibido fica no histórico.
 */
export async function archiveProcurementLot(a: Actor & { lotId: string; expectedRevision: number; reason: string; idempotencyKey: string }) {
  if (!a.reason?.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o motivo do arquivamento." });
  return runItemsWrite({ ...a, op: "procurement.lots.archive", payload: { l: a.lotId, r: a.expectedRevision, why: a.reason } }, async (tx) => {
    const lot = await requireLot(tx, a, a.lotId);
    if (lot.revision !== a.expectedRevision) staleRevision();
    const items = await listProcurementItems(a.organizationId, a.processId, tx);
    if (items.some((i) => i.status === "active" && i.lotId === lot.id)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "LOT_NOT_EMPTY: mova os itens deste lote antes de arquivá-lo." });
    assertNotGoverned(await loadGovernance(a.organizationId, a.processId, null), "lot", null);
    const releasedKey = archivedLotCodeKey(lot.codeKey, lot.id);
    if (!(await updateLotCAS(tx, a.organizationId, a.processId, lot.id, lot.revision, a.actorUserId, { status: "archived", codeKey: releasedKey }))) staleRevision();
    await appendItemEvents(tx, a.organizationId, a.processId, [{
      lotId: lot.id, eventType: "procurement_lot_archived", actorUserId: a.actorUserId, source: "user", reason: a.reason,
      beforeHash: stateHash(lot.codeKey), afterHash: stateHash(releasedKey), details: { codeReleased: true },
    }], a.correlationId);
    return { lotId: lot.id };
  });
}

/** Atribui/move/retira o item de lote. Pertencimento é ESTADO: o id do item não muda. */
export async function assignItemToLot(a: Actor & { itemId: string; expectedRevision: number; lotId: string | null; idempotencyKey: string }) {
  return runItemsWrite({ ...a, op: "procurement.items.lot", payload: { i: a.itemId, r: a.expectedRevision, l: a.lotId } }, async (tx) => {
    const it = await requireItem(tx, a, a.itemId, a.expectedRevision);
    if (it.status !== "active") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ITEM_WITHDRAWN: item retirado da contratação." });
    if (a.lotId) await requireLot(tx, a, a.lotId);
    if (it.lotId === a.lotId) return { itemId: it.id, revision: it.revision };
    assertNotGoverned(await loadGovernance(a.organizationId, a.processId, null), "lot", it.id);
    const now = new Date().toISOString();
    if (!(await updateItemCAS(tx, a.organizationId, a.processId, it.id, it.revision, a.actorUserId, {
      lotId: a.lotId, provenance: { ...it.provenance, lot: { assignedBy: a.lotId ? a.actorUserId : null, source: a.lotId ? "manual" : null, at: now } },
    }))) staleRevision();
    const eventType = it.lotId === null ? "procurement_item_assigned_to_lot" : a.lotId === null ? "procurement_item_unassigned_from_lot" : "procurement_item_moved_between_lots";
    await appendItemEvents(tx, a.organizationId, a.processId, [{ itemId: it.id, lotId: a.lotId ?? it.lotId, eventType, actorUserId: a.actorUserId, beforeHash: stateHash(it.lotId), afterHash: stateHash(a.lotId), source: "manual" }], a.correlationId);
    return { itemId: it.id, revision: it.revision + 1 };
  });
}

/** Reordena (sobe/desce) o item dentro do seu grupo (mesmo lote ou "sem lote"). Ordem persistida (ordinal). */
export async function moveProcurementItem(a: Actor & { itemId: string; expectedRevision: number; direction: "up" | "down"; idempotencyKey: string }) {
  return runItemsWrite({ ...a, op: "procurement.items.move", payload: { i: a.itemId, r: a.expectedRevision, d: a.direction } }, async (tx) => {
    const it = await requireItem(tx, a, a.itemId, a.expectedRevision);
    const group = (await listProcurementItems(a.organizationId, a.processId, tx)).filter((i) => i.status === "active" && i.lotId === it.lotId);
    const idx = group.findIndex((g) => g.id === it.id);
    const other = group[a.direction === "up" ? idx - 1 : idx + 1];
    if (!other) return { itemId: it.id };
    const o = await lockItem(tx, a.organizationId, a.processId, other.id);
    if (!o) staleRevision();
    if (!(await updateItemCAS(tx, a.organizationId, a.processId, it.id, it.revision, a.actorUserId, { ordinal: o.ordinal }))) staleRevision();
    if (!(await updateItemCAS(tx, a.organizationId, a.processId, o.id, o.revision, a.actorUserId, { ordinal: it.ordinal }))) staleRevision();
    await appendItemEvents(tx, a.organizationId, a.processId, [{ itemId: it.id, eventType: "procurement_item_reordered", actorUserId: a.actorUserId, beforeHash: stateHash(it.ordinal), afterHash: stateHash(o.ordinal), source: "user" }], a.correlationId);
    return { itemId: it.id };
  });
}

export async function moveProcurementLot(a: Actor & { lotId: string; expectedRevision: number; direction: "up" | "down"; idempotencyKey: string }) {
  return runItemsWrite({ ...a, op: "procurement.lots.move", payload: { l: a.lotId, r: a.expectedRevision, d: a.direction } }, async (tx) => {
    const lot = await requireLot(tx, a, a.lotId);
    if (lot.revision !== a.expectedRevision) staleRevision();
    const lots = (await listProcurementLots(a.organizationId, a.processId, tx)).filter((l) => l.status === "active");
    const idx = lots.findIndex((l) => l.id === lot.id);
    const other = lots[a.direction === "up" ? idx - 1 : idx + 1];
    if (!other) return { lotId: lot.id };
    const o = await lockLot(tx, a.organizationId, a.processId, other.id);
    if (!o) staleRevision();
    if (!(await updateLotCAS(tx, a.organizationId, a.processId, lot.id, lot.revision, a.actorUserId, { ordinal: o.ordinal }))) staleRevision();
    if (!(await updateLotCAS(tx, a.organizationId, a.processId, o.id, o.revision, a.actorUserId, { ordinal: lot.ordinal }))) staleRevision();
    await appendItemEvents(tx, a.organizationId, a.processId, [{ lotId: lot.id, eventType: "procurement_lot_reordered", actorUserId: a.actorUserId, beforeHash: stateHash(lot.ordinal), afterHash: stateHash(o.ordinal), source: "user" }], a.correlationId);
    return { lotId: lot.id };
  });
}

