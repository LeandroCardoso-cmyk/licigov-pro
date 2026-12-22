/**
 * P0 piloto — CONTEXTO REAL DE AUTORIA do ETP e do TR (generaliza o Context Builder do Edital).
 *
 *   ETP ← processo + DFD (+ itens/pesquisa, se houver)                      [art. 18 da Lei 14.133/2021]
 *   TR  ← processo + DFD + ETP + Itens Inteligentes APROVADOS + cotações +
 *         classificação CONFIRMADA (ledger catmat_decisions)                [art. 6º, XXIII]
 *
 * Hardening P0 — SNAPSHOT CANÔNICO. O contexto é construído em duas etapas:
 *   1) `snapshot` = TUDO (e só) o que a autoria consome: processo (objeto, número), recorte EFETIVO dos
 *      documentos (hash do recorte + cobertura full/partial + seções), itens aprovados (descrição, qtd,
 *      unidade, média em centavos, nº de cotações válidas, classificação confirmada, sugestão, estado da
 *      fonte) com as cotações (fornecedor, marca, modelo, valor) e o nº de itens pendentes;
 *   2) o prompt e o quadro autoritativo são RENDERIZADOS a partir do snapshot.
 *   `sourcesDigest = SHA-256(JSON canônico do snapshot)`. Regra: altera o prompt ⇔ altera o digest
 *   (ordem física das cotações/itens NÃO altera — conjuntos ordenados deterministicamente).
 *
 * Regras mantidas: fonte ausente → `[REVISAR: …]` explícito; números NÃO são da IA (quadro autoritativo do
 * servidor); documento importado ≡ documento gerado; tenant-scoped.
 *
 * Contexto Canônico: processo com Itens da contratação ⇒ ETP/TR (e o Edital, em `editalContext`) consomem a
 * MESMA projeção (`canonicalDocumentItems`): quantidade = PREVISTA, nunca a da cotação.
 */
import { listIntelligentItems } from "../../db/procurement";
import { getContractingSubjectView } from "../../db/contractingSubject";
import { isEmptyDerivedIntelligentItem } from "../../domain/contractItemIntelligence";
import { getLatestCatmatDecisionsForItems } from "../../db/catmatGovernance";
import {
  AUTHORITATIVE_ITEMS_CONTRACT_VERSION, computeItemEstimates, renderAuthoritativeItemsBlock, formatQuantityOrReview, quoteCountText,
  fictitiousQuotesReviewText, suspectedQuotesReviewText, type AuthoritativeItemInput, type AuthoritativeItemsEstimate,
} from "../../domain/authoritativeItems";
import { formatBRL, reaisToCents } from "../../domain/money";
import { draftContentHash } from "../../domain/generatedDocument";
import { canonicalDigest, selectDocumentExcerpt, sha256Hex, type CanonicalValue } from "../../domain/canonicalJson";
import { listProcurementItems } from "../../db/procurementItems";
import { resolveProcurementContext } from "../canonicalContextService";
import { fictitiousPriceBlocker } from "../priceGovernanceService";
import { authorityLabel, authorityMarker, resolveAuthoritativeUpstream, type AuthoritativeUpstream, type UpstreamAuthority } from "./upstreamAuthority";
import { sourceDigestMarkers, sourceHash, type SourceKey } from "../../domain/sourceDigests";
import type { ProcurementCanonicalContext } from "../../domain/canonicalProcurementContext";
import { globalEstimateText } from "../../../shared/estimateLabel";

export const AUTHORING_CONTEXT_VERSION = "authoring-context/2.0";

/** Orçamento (caracteres) do recorte de cada documento-base no contexto da autoria. */
export const AUTHORING_DOC_BUDGET = 6000;
const MAX_ITEMS_IN_PROMPT = 60;

export type ContextualKind = "etp" | "tr";

export interface UpstreamDoc {
  readonly present: boolean;
  readonly status: string | null;
  readonly contentHash: string | null;
  readonly content: string;
  /** "import" quando o rascunho veio de um documento importado (informativo; não muda o tratamento). */
  readonly origin: "import" | "generated" | "manual" | null;
  /** R9 / SEM-039 — autoridade da fonte consumida (emitido > aprovado > rascunho); ausente em chamadores legados. */
  readonly authority?: UpstreamAuthority;
  readonly version?: number | null;
}

/** Cotação consumida pela autoria (apenas campos renderizados). */
export interface ContextQuote {
  readonly quoteId: string;
  readonly supplier: string;
  readonly brand: string;
  readonly model: string;
  /** Centavos; null = sem preço (não entra na média nem na contagem). */
  readonly valueCents: number | null;
}

/** Item aprovado com os dados necessários à autoria (já resolvidos). */
export interface ContextItem extends AuthoritativeItemInput {
  readonly quotes: readonly ContextQuote[];
  /** current | source_changed | review_required */
  readonly sourceState: string;
  /** Modo canônico: código do lote do Item da contratação (pertencimento; nunca identidade). */
  readonly lotCode?: string | null;
}

export interface DocumentAuthoringInputs {
  readonly organizationId: number;
  readonly processId: string;
  readonly kind: ContextualKind;
  readonly object: string;
  readonly processObject: string | null;
  readonly processNumber: string | null;
  readonly dfd: UpstreamDoc | null;
  readonly etp: UpstreamDoc | null;
  readonly approvedItems: readonly ContextItem[];
  /** Itens ainda não aprovados (o TR usa SÓ os aprovados; a contagem aparece no prompt ⇒ entra no digest). */
  readonly pendingItemCount: number;
  /**
   * Contexto Canônico (ETP/TR) — presente ⇔ o processo tem Itens da contratação. Nesse modo `approvedItems`
   * já vem dos ITENS CANÔNICOS (`canonicalDocumentItems`: quantidade = PREVISTA; preço = referência
   * vinculada) e a ordem é a oficial (lote → ordinal).
   */
  readonly canonical?: CanonicalItemsState;
}

/** Estado do modo canônico dos documentos (ver `canonicalDocumentItems`). */
export interface CanonicalItemsState {
  readonly contextDigest: string;
  /** Itens canônicos SEM quantidade prevista (ou em conflito). TR/Edital: bloqueiam; ETP: "[a definir]". */
  readonly missingPlannedQuantity: ReadonlyArray<{ id: string; description: string }>;
  /** Itens Inteligentes aprovados que NÃO estão vinculados a nenhum item da contratação (nunca necessidade). */
  readonly unlinkedApprovedItemCount: number;
  /**
   * PROMPT 14.1 / Frente D — contagem pelo VÍNCULO EFETIVO (Item da contratação ↔ Item Inteligente), nunca por subtração
   * entre entidades diferentes. Cada Item da contratação cai em exatamente uma categoria. Fora do digest (só exibição).
   */
  readonly itemLinkCounts?: ItemLinkCounts;
}

export interface ItemLinkCounts {
  /** Itens da contratação com ao menos um Item Inteligente APROVADO vinculado. */
  readonly withApprovedIntelligentItem: number;
  /** Itens da contratação com Item Inteligente vinculado, mas nenhum aprovado (em análise). */
  readonly linkedPendingApproval: number;
  /** Itens da contratação sem nenhum Item Inteligente vigente vinculado. */
  readonly withoutIntelligentItem: number;
}

export interface SourceVersion {
  readonly present: boolean; readonly status: string | null; readonly contentHash: string | null; readonly origin: string | null;
  /** Cobertura do recorte consumido: full | partial (null quando ausente). */
  readonly coverage: "full" | "partial" | null;
}

export interface DocumentAuthoringContext {
  readonly contractVersion: typeof AUTHORING_CONTEXT_VERSION;
  readonly kind: ContextualKind;
  readonly promptContext: string;
  readonly usedSources: string[];
  readonly missing: string[];
  readonly sourcesDigest: string;
  /** O snapshot canônico (o que efetivamente alimentou prompt + quadro). */
  readonly snapshot: CanonicalValue;
  readonly sourceVersions: { dfd: SourceVersion; etp: SourceVersion };
  readonly lineageMarkers: string[];
  readonly authoritativeBlock: string | null;
  readonly estimate: AuthoritativeItemsEstimate;
  readonly pendingItemCount: number;
  /**
   * PROMPT 14 / INT-036..037 — nº de Itens Inteligentes efetivamente APROVADOS (decisão humana). No modo canônico
   * `estimate.itemCount` conta os Itens da contratação (aprovados ou não) — nunca usar como "aprovados".
   */
  readonly approvedIntelligentItemCount?: number;
  /** "canonical_planned" = quantidade PREVISTA dos Itens da contratação; "legacy" = quantidade da cotação (processos sem Itens Canônicos). */
  readonly quantitySource: "canonical_planned" | "legacy";
  readonly canonical: CanonicalItemsState | null;
  /**
   * R6 / PR-13 (SEM-008, INV-09) — itens aprovados da Pesquisa cuja ÚNICA quantidade é a da COTAÇÃO (modo legado,
   * sem Itens da contratação). > 0 ⇒ TR/Edital fail-closed: quantidade cotada nunca vira necessidade.
   */
  readonly legacyQuotedItemCount: number;
  /** R9 / SEM-029 — objeto digitado que DIVERGE de `process.object` (ignorado; mudar o objeto é ação explícita no processo). */
  readonly objectProposal: { current: string; proposed: string; source: "client_input" } | null;
  /** R9 / SEM-047 — hash POR FONTE (conteúdo integral da fonte autoritativa); gravado como `srcd:` na geração. */
  readonly sourceDigests: Partial<Record<SourceKey, string>>;
}

function short(hash: string | null): string {
  return hash ? hash.slice(0, 12) : "none";
}

function docSnapshot(doc: UpstreamDoc | null): { snap: CanonicalValue; excerpt: ReturnType<typeof selectDocumentExcerpt> | null } {
  if (!doc?.present || !doc.content.trim()) return { snap: null, excerpt: null };
  const excerpt = selectDocumentExcerpt(doc.content, AUTHORING_DOC_BUDGET);
  return {
    excerpt,
    snap: {
      excerptHash: sha256Hex(excerpt.text), coverage: excerpt.coverage, totalChars: excerpt.totalChars,
      usedChars: excerpt.usedChars, status: doc.status ?? null, origin: doc.origin ?? null,
    },
  };
}

function versionOf(doc: UpstreamDoc | null, coverage: "full" | "partial" | null): SourceVersion {
  return { present: !!doc?.present, status: doc?.status ?? null, contentHash: doc?.contentHash ?? null, origin: doc?.origin ?? null, coverage };
}

/** Ordem determinística pelo CONTEÚDO renderizado (não por id): reordenar/reidentificar não muda nada. */
const quoteKey = (q: ContextQuote) => JSON.stringify([q.supplier.trim(), q.brand.trim(), q.model.trim(), q.valueCents]);
const sortQuotes = (qs: readonly ContextQuote[]) => [...qs].sort((a, b) => (quoteKey(a) < quoteKey(b) ? -1 : quoteKey(a) > quoteKey(b) ? 1 : 0));

/**
 * Builder PURO (sem IO, determinístico): snapshot canônico → prompt + quadro + digest.
 */
export function buildDocumentAuthoringContext(input: DocumentAuthoringInputs): DocumentAuthoringContext {
  // R9 / SEM-029 — o objeto AUTORITATIVO é `process.object`. O objeto digitado no navegador só é usado quando o processo
  // não tem objeto (legado); se diverge, é uma PROPOSTA ignorada (exposta em `objectProposal`), nunca 2ª autoridade.
  const objeto = input.processObject?.trim() || input.object?.trim() || "";
  const proposedObject = input.object?.trim() ?? "";
  const objectProposal = input.processObject?.trim() && proposedObject && proposedObject !== input.processObject.trim()
    ? { current: input.processObject.trim(), proposed: proposedObject, source: "client_input" as const } : null;
  const dfd = docSnapshot(input.dfd);
  const etp = input.kind === "tr" ? docSnapshot(input.etp) : { snap: null, excerpt: null };
  const canonical = input.canonical ?? null;
  const estimate = computeItemEstimates(input.approvedItems, { preserveOrder: !!canonical });
  const byId = new Map(input.approvedItems.map((i) => [i.id, i]));
  const undefinedQty = new Set((canonical?.missingPlannedQuantity ?? []).map((m) => m.id));

  // (1) SNAPSHOT canônico — itens na ordem determinística do quadro; cotações por quoteId.
  const snapshot: CanonicalValue = {
    v: AUTHORING_CONTEXT_VERSION, iv: AUTHORITATIVE_ITEMS_CONTRACT_VERSION,
    o: input.organizationId, p: input.processId, k: input.kind,
    process: { object: objeto, processNumber: input.processNumber ?? null },
    dfd: dfd.snap, etp: etp.snap,
    items: estimate.rows.map((r) => {
      const src = byId.get(r.id)!;
      return {
        id: r.id, description: r.description.trim(), quantity: r.quantity, unit: r.unit.trim(),
        averagePriceCents: r.averagePriceCents, quoteCount: r.quoteCount,
        // M8 hardening: só quando há cotação fictícia (renderizada) — sem ela, snapshot byte-idêntico.
        ...(r.fictitiousQuoteCount ? { fq: r.fictitiousQuoteCount } : {}),
        ...(r.suspectedQuoteCount ? { sus: r.suspectedQuoteCount } : {}),
        confirmedCatalogCode: r.confirmedCatalogCode ?? null, suggested: !!r.suggestedCatalogCode,
        sourceState: src.sourceState,
        // Só campos RENDERIZADOS no prompt (o quoteId não aparece no prompt ⇒ não entra no digest).
        quotes: sortQuotes(src.quotes).map((q) => ({ supplier: q.supplier.trim(), brand: q.brand.trim(), model: q.model.trim(), valueCents: q.valueCents })),
        // Lote (pertencimento) só no modo canônico: legado byte-idêntico.
        ...(canonical ? { lot: src.lotCode ?? null } : {}),
      };
    }),
    pendingItemCount: input.pendingItemCount,
    // Modo canônico: a quantidade é a PREVISTA e entra no digest (replay/CONFLICT/SOURCE_CHANGED). Chaves só
    // presentes neste modo ⇒ o snapshot (e o digest) dos processos legados permanece byte-idêntico.
    ...(canonical ? {
      qs: "canonical_planned",
      missingPlanned: canonical.missingPlannedQuantity.map((m) => m.id).sort(),
      unlinked: canonical.unlinkedApprovedItemCount,
    } : {}),
  };
  const sourcesDigest = canonicalDigest(snapshot);

  // (2) Renderização a partir do snapshot.
  const usedSources: string[] = [];
  const missing: string[] = [];
  const lines: string[] = ["## Processo", `- Objeto: ${objeto || "[REVISAR: objeto não informado]"}`];
  if (!objeto) missing.push("objeto");
  if (input.processNumber) lines.push(`- Número do processo: ${input.processNumber}`);
  lines.push("");

  const renderDoc = (label: string, key: "dfd" | "etp", doc: UpstreamDoc | null, ex: ReturnType<typeof selectDocumentExcerpt> | null) => {
    if (doc && ex) {
      usedSources.push(key);
      const cov = ex.coverage === "full"
        ? "cobertura: integral"
        : `cobertura: PARCIAL — ${ex.usedChars} de ${ex.totalChars} caracteres; todas as ${ex.sections.length} seção(ões) representadas`;
      const state = doc.authority ? authorityLabel(doc) : (doc.status ?? "?");
      lines.push(`## Base — ${label} (estado: ${state}${doc.origin === "import" ? ", importado e revisado" : ""}; ${cov})`);
      lines.push(ex.text, "");
    } else {
      missing.push(key);
      lines.push(`## Base — ${label}`);
      lines.push(`[REVISAR: ${label} não localizado no processo — NÃO inferir o conteúdo; sinalizar a lacuna na seção correspondente]`, "");
    }
  };
  renderDoc("Documento de Formalização da Demanda (DFD)", "dfd", input.dfd, dfd.excerpt);
  if (input.kind === "tr") renderDoc("Estudo Técnico Preliminar (ETP)", "etp", input.etp, etp.excerpt);

  if (estimate.itemCount > 0) {
    usedSources.push("itens");
    if (estimate.quoteCount > 0) usedSources.push("pesquisa_precos");
    const shown = estimate.rows.slice(0, MAX_ITEMS_IN_PROMPT);
    lines.push(canonical
      ? `## Itens da contratação (${estimate.itemCount}${estimate.itemCount > MAX_ITEMS_IN_PROMPT ? `, exibindo ${MAX_ITEMS_IN_PROMPT}; o quadro do sistema traz todos` : ""}) — quantidade PREVISTA; referência, NÃO redigir valores`
      : `## Itens Inteligentes aprovados (${estimate.itemCount}${estimate.itemCount > MAX_ITEMS_IN_PROMPT ? `, exibindo ${MAX_ITEMS_IN_PROMPT}; o quadro do sistema traz todos` : ""}) — referência, NÃO redigir valores`);
    for (const r of shown) {
      const src = byId.get(r.id)!;
      const catalog = r.confirmedCatalogCode ? ` · catálogo confirmado: ${r.confirmedCatalogCode}` : " · catálogo: a revisar";
      const flag = src.sourceState !== "current" ? " · [REVISAR: fonte da pesquisa alterada após a decisão]" : "";
      const fict = (r.fictitiousQuoteCount ? ` · ${fictitiousQuotesReviewText(r.fictitiousQuoteCount)}` : "")
        + (r.suspectedQuoteCount ? ` · ${suspectedQuotesReviewText(r.suspectedQuoteCount)}` : "");
      lines.push(`- Item ${r.index}: ${r.description || "[item sem descrição]"} — ${canonicalQuantityText(r, canonical !== null, undefinedQty)}${canonical && src.lotCode ? ` · lote ${src.lotCode}` : ""} · ${quoteCountText(r.quoteCount, r.fictitiousQuoteCount, r.suspectedQuoteCount)}${catalog}${flag}${fict}`);
      for (const q of sortQuotes(src.quotes)) {
        const bm = [q.brand.trim(), q.model.trim()].filter(Boolean).join(" / ");
        lines.push(`  - ${q.supplier.trim() || "Fornecedor não identificado"}${bm ? ` (${bm})` : ""}: ${q.valueCents !== null && q.valueCents > 0 ? formatBRL(q.valueCents) : "sem preço"}`);
      }
      if (src.sourceState !== "current") missing.push(`fonte_alterada:${r.index}`);
    }
    lines.push(undefinedQty.size > 0
      // Estimativa parcial NUNCA é apresentada como global (e a quantidade da Pesquisa nunca completa a lacuna).
      ? `- Valor estimado global: [REVISAR: ${undefinedQty.size} item(ns) sem quantidade prevista em "Itens da contratação" — estimativa não calculada; NÃO inferir quantidades]`
      // PROMPT 08 / D-5 — sem preço de referência o total é INDISPONÍVEL (texto M8), nunca "R$ 0,00".
      : `- ${globalEstimateText(estimate).available ? globalEstimateText(estimate).text : `Valor estimado global: [REVISAR: ${globalEstimateText(estimate).text}]`}`, "");
    if (undefinedQty.size > 0) missing.push("quantidade_prevista");
  } else {
    missing.push("itens");
    lines.push("## Itens Inteligentes aprovados");
    lines.push(input.kind === "tr"
      ? "[REVISAR: nenhum Item Inteligente aprovado — quantitativos, especificações e estimativa de valor dependem da Pesquisa de Preços e da aprovação dos itens]"
      : "(sem pesquisa de preços consolidada ainda — o levantamento de mercado deve indicar as fontes a consultar)");
    lines.push("");
  }
  if (input.pendingItemCount > 0) {
    lines.push(`> Há ${input.pendingItemCount} Item(ns) Inteligente(s) ainda NÃO aprovado(s) — não considerados.`, "");
  }
  if (canonical && canonical.unlinkedApprovedItemCount > 0) {
    lines.push(`> Há ${canonical.unlinkedApprovedItemCount} Item(ns) Inteligente(s) aprovado(s) da Pesquisa NÃO vinculado(s) aos Itens da contratação — NÃO representam a necessidade; não considerados.`, "");
  }

  const sourceVersions = {
    dfd: versionOf(input.dfd, dfd.excerpt?.coverage ?? null),
    etp: versionOf(input.kind === "tr" ? input.etp : null, etp.excerpt?.coverage ?? null),
  };
  // R9 / SEM-047 — hash POR FONTE: conteúdo INTEGRAL (não o recorte), sem contagem de pendentes nem status/origem.
  const docHash = (d: UpstreamDoc | null) => (d?.present && d.contentHash ? d.contentHash.slice(0, 12) : "ausente");
  const itemsSnap = snapshot as { items?: unknown; qs?: unknown; missingPlanned?: unknown; unlinked?: unknown };
  const sourceDigests: Partial<Record<SourceKey, string>> = {
    processo: sourceHash({ obj: objeto, pn: input.processNumber ?? null }),
    dfd: docHash(input.dfd),
    ...(input.kind === "tr" ? { etp: docHash(input.etp) } : {}),
    itens: sourceHash({ items: itemsSnap.items ?? [], qs: itemsSnap.qs ?? null, mp: itemsSnap.missingPlanned ?? null, un: itemsSnap.unlinked ?? null }),
  };
  const lineageMarkers = [
    `srcdigest:${sourcesDigest.slice(0, 16)}`,
    ...sourceDigestMarkers(sourceDigests),
    authorityMarker("dfd", input.dfd),
    ...(input.kind === "tr" ? [authorityMarker("etp", input.etp)] : []),
    `ctx:${AUTHORING_CONTEXT_VERSION}`,
    `base:dfd@${short(sourceVersions.dfd.contentHash)}`,
    ...(sourceVersions.dfd.coverage ? [`coverage:dfd=${sourceVersions.dfd.coverage}`] : []),
    ...(input.kind === "tr" ? [`base:etp@${short(sourceVersions.etp.contentHash)}`] : []),
    ...(input.kind === "tr" && sourceVersions.etp.coverage ? [`coverage:etp=${sourceVersions.etp.coverage}`] : []),
    `itens:${estimate.itemCount}`,
    `cotacoes:${estimate.quoteCount}`,
    ...(canonical ? ["qtd:prevista", `ctxdigest:${canonical.contextDigest.slice(0, 16)}`] : []),
  ];

  return {
    contractVersion: AUTHORING_CONTEXT_VERSION, kind: input.kind,
    promptContext: lines.join("\n"),
    usedSources, missing, sourcesDigest, snapshot, sourceVersions, lineageMarkers,
    // R9 / SEM-080 — o ETP também traz o quadro autoritativo quando há Itens da contratação (quantidade PREVISTA);
    // no modo legado o ETP não recebe quadro (a quantidade seria a cotada — SEM-008).
    authoritativeBlock: input.kind === "tr" || canonical
      ? renderAuthoritativeItemsBlock(estimate, canonical ? { quantitySource: "canonical_planned" } : {})
      : null,
    estimate, pendingItemCount: input.pendingItemCount,
    quantitySource: canonical ? "canonical_planned" : "legacy", canonical,
    legacyQuotedItemCount: canonical ? 0 : input.approvedItems.length,
    objectProposal,
    sourceDigests,
  };
}

/** Texto da quantidade de um item no prompt: PREVISTA no modo canônico ("[a definir]" se ausente); legado = cotação. */
function canonicalQuantityText(r: { id: string; quantity: number; unit: string }, canonical: boolean, undefinedQty: ReadonlySet<string>): string {
  // R6 / PR-13 (SEM-008): no modo legado a quantidade é a da COTAÇÃO — dita como tal, nunca como necessidade.
  // R10 / SEM-090 — quantidade ausente (0 armazenado) nunca é dita como "0".
  if (!canonical) return `${formatQuantityOrReview(r.quantity)} ${r.unit} (quantidade da cotação — não confirmada como necessidade)`;
  if (undefinedQty.has(r.id)) return `quantidade prevista: [a definir] (${r.unit}) — NÃO inferir nem usar a quantidade da Pesquisa`;
  return `${formatQuantityOrReview(r.quantity)} ${r.unit} (quantidade prevista)`;
}

/**
 * PROJEÇÃO DOCUMENTAL ÚNICA dos Itens da contratação — consumida por ETP, TR e Edital (nenhum documento tem
 * regra própria de quantidade). Pura e determinística:
 *  - id = canonicalItemId; ordem oficial (lote → ordinal); `lotCode` = pertencimento;
 *  - quantidade = `plannedQuantity` (necessidade). NUNCA `sourceQuantity`/`intelligent_items.quantity`;
 *  - preço = `unitReferencePriceCents` já vinculado ao item (consumido do Item Inteligente aprovado; sem
 *    regra nova; ambíguo ⇒ sem preço, [REVISAR]); estimativa = prevista × referência (no quadro);
 *  - cotações/classificação = as dos Itens Inteligentes APROVADOS vinculados ao item (evidência).
 * Sem quantidade prevista (ou em conflito) ⇒ listado em `missingPlannedQuantity` (TR/Edital bloqueiam; ETP
 * exibe "[a definir]"). Item Inteligente aprovado sem vínculo ⇒ `unlinkedApprovedItemCount` (nunca necessidade).
 */
export function canonicalDocumentItems(
  ctx: ProcurementCanonicalContext,
  approved: readonly ContextItem[],
): { items: ContextItem[]; state: CanonicalItemsState } {
  const byII = new Map(approved.map((i) => [i.id, i]));
  const lotCode = new Map((ctx.lots ?? []).map((l) => [l.id, l.code]));
  const linked = new Set<string>();
  const missing: Array<{ id: string; description: string }> = [];
  const linkCounts = { withApprovedIntelligentItem: 0, linkedPendingApproval: 0, withoutIntelligentItem: 0 };
  const items = ctx.items.map((it) => {
    const evid = it.priceContext.intelligentItemIds.map((id) => byII.get(id)).filter((x): x is ContextItem => !!x);
    evid.forEach((e) => linked.add(e.id));
    // `intelligentItemIds` = vínculos efetivos com Itens Inteligentes existentes e não rejeitados (aprovados ou não).
    if (evid.length > 0) linkCounts.withApprovedIntelligentItem++;
    else if (it.priceContext.intelligentItemIds.length > 0) linkCounts.linkedPendingApproval++;
    else linkCounts.withoutIntelligentItem++;
    const description = String(it.description.value ?? "");
    const planned = it.plannedQuantity.status === "conflict" ? null : it.plannedQuantity.value;
    if (planned === null || !(planned > 0)) missing.push({ id: it.key, description });
    const catalogs = [...new Set(evid.map((e) => e.confirmedCatalogCode).filter((c): c is string => !!c))];
    return {
      id: it.key, description, unit: String(it.unit.value ?? ""),
      quantity: planned !== null && planned > 0 ? planned : 0,
      averagePriceCents: it.priceContext.unitReferencePriceCents ?? 0,
      // PROMPT 08 / D-5 — ausência ≠ zero informado.
      priceInformed: it.priceContext.unitReferencePriceCents !== null && it.priceContext.unitReferencePriceCents !== undefined,
      priceBlockedReason: it.priceContext.priceBlockedReason,
      quoteCount: evid.reduce((n, e) => n + e.quoteCount, 0),
      fictitiousQuoteCount: evid.reduce((n, e) => n + (e.fictitiousQuoteCount ?? 0), 0),
      suspectedQuoteCount: evid.reduce((n, e) => n + (e.suspectedQuoteCount ?? 0), 0),
      confirmedCatalogCode: catalogs.length === 1 ? catalogs[0] : null,
      suggestedCatalogCode: evid.find((e) => e.suggestedCatalogCode)?.suggestedCatalogCode ?? null,
      sourceState: evid.find((e) => e.sourceState !== "current")?.sourceState ?? "current",
      quotes: evid.flatMap((e) => e.quotes),
      lotCode: it.lotId ? lotCode.get(it.lotId) ?? null : null,
    } satisfies ContextItem;
  });
  return {
    items,
    state: {
      contextDigest: ctx.digest,
      missingPlannedQuantity: missing,
      unlinkedApprovedItemCount: approved.filter((a) => !linked.has(a.id)).length,
      itemLinkCounts: linkCounts,
    },
  };
}

/**
 * GATE DETERMINÍSTICO (sem feature flag), compartilhado por ETP/TR/Edital: o processo tem Itens da contratação
 * ATIVOS ⇒ modo canônico obrigatório (projeção única acima, via `resolveProcurementContext`); sem Itens
 * Canônicos ⇒ `null` (modo legado inalterado). Tenant-scoped: (organizationId, processId) do servidor.
 */
export async function resolveCanonicalDocumentItems(
  params: { organizationId: number; processId: string },
  approved: readonly ContextItem[],
): Promise<{ items: ContextItem[]; state: CanonicalItemsState } | null> {
  const active = (await listProcurementItems(params.organizationId, params.processId)).some((i) => i.status === "active");
  if (!active) return null;
  const ctx = await resolveProcurementContext({ organizationId: params.organizationId, processId: params.processId });
  return canonicalDocumentItems(ctx, approved);
}

function toUpstream(doc: AuthoritativeUpstream | null): UpstreamDoc | null {
  if (!doc) return null;
  const present = !!doc.content && doc.content.trim().length > 0;
  return {
    present, status: doc.status ?? null,
    contentHash: present ? draftContentHash(doc.content) : null,
    content: doc.content ?? "", origin: doc.origin,
    authority: doc.authority, version: doc.version,
  };
}

/** Classificação CONFIRMADA = decisão humana vigente `confirmado`/`substituido` com código. */
export function confirmedCatalogFromDecision(d: { decision: string; catmatCode: string | null } | undefined): string | null {
  if (!d) return null;
  return (d.decision === "confirmado" || d.decision === "substituido") && d.catmatCode ? d.catmatCode : null;
}

/**
 * Itens Inteligentes APROVADOS com a classificação CONFIRMADA por decisão humana vigente (tenant-scoped). Base única do modo
 * canônico dos documentos (ETP/TR/Edital e das fontes dos Modelos Institucionais): quem consome nunca refaz esta leitura.
 */
export async function loadApprovedContextItems(params: {
  organizationId: number; processId: string;
}): Promise<{ approvedItems: ContextItem[]; pendingItemCount: number }> {
  const items = await listIntelligentItems(params.processId, params.organizationId);
  const approved = items.filter((i) => i.status === "aprovado");
  const decisions = await getLatestCatmatDecisionsForItems(approved.map((i) => i.id), params.organizationId);
  // M8 (política de 20/10/2026): cotação fictícia nunca forma preço de referência — mesmo bloqueio do contexto
  // canônico (`FICTITIOUS_SOURCE`), salvo homologação sintética autorizada no backend. A mudança entra no digest.
  const priceBlocked = await fictitiousPriceBlocker(params.organizationId, approved);
  const approvedItems: ContextItem[] = approved.map((i) => ({
    id: i.id, description: i.description, quantity: i.quantity, unit: i.unit,
    ...(priceBlocked(i)
      ? { averagePriceCents: 0, priceBlockedReason: "FICTITIOUS_SOURCE" }
      : { averagePriceCents: i.averagePriceCents }),
    quoteCount: i.quoteCount, fictitiousQuoteCount: i.fictitiousQuoteCount, suspectedQuoteCount: i.suspectedQuoteCount,
    confirmedCatalogCode: confirmedCatalogFromDecision(decisions.get(i.id)),
    suggestedCatalogCode: i.suggestedCATMAT,
    sourceState: i.sourceState ?? "current",
    quotes: i.suppliers.map((s, idx) => ({
      quoteId: s.quoteId ?? `legacy:${idx}:${s.name}:${s.value}`,
      supplier: s.name ?? "", brand: s.brand ?? "", model: s.model ?? "",
      valueCents: Number(s.value) > 0 ? reaisToCents(s.value) : null,
    })),
  }));
  // PROMPT 11 (auditoria) — Item Inteligente derivado sem cotação (análise técnica sem Pesquisa) não é "item da pesquisa pendente":
  // não entra na contagem (nem, portanto, no digest das fontes — rascunhos anteriores não viram "fonte alterada" por isso).
  return { approvedItems, pendingItemCount: items.filter((i) => i.status !== "aprovado" && i.status !== "rejeitado" && !isEmptyDerivedIntelligentItem(i)).length };
}

/**
 * Resolve as fontes (TENANT-SCOPED) e monta o contexto. Documento/itens de outro tenant retornam vazio
 * (tratados como ausentes, nunca vazam).
 */
export async function resolveDocumentAuthoringContext(params: {
  organizationId: number; processId: string; kind: ContextualKind; object: string;
}): Promise<DocumentAuthoringContext> {
  const [process, dfd, etp, loaded] = await Promise.all([
    // PROMPT 15 — sujeito tipado (Licitação ou Direta): só número/objeto são lidos.
    getContractingSubjectView(params.organizationId, params.processId),
    // R9 / SEM-039 — fonte AUTORITATIVA a montante (versão emitida quando existir; senão o rascunho, rotulado).
    resolveAuthoritativeUpstream(params.organizationId, params.processId, "dfd"),
    params.kind === "tr" ? resolveAuthoritativeUpstream(params.organizationId, params.processId, "etp") : Promise.resolve(null),
    loadApprovedContextItems(params),
  ]);
  const { approvedItems, pendingItemCount } = loaded;
  // Modo canônico (ETP e TR) pelo gate determinístico compartilhado; sem Itens Canônicos ⇒ legado inalterado.
  const projected = await resolveCanonicalDocumentItems(params, approvedItems);
  const built = buildDocumentAuthoringContext({
    organizationId: params.organizationId, processId: params.processId, kind: params.kind,
    object: params.object, processObject: process?.object ?? null, processNumber: process?.processNumber ?? null,
    dfd: toUpstream(dfd), etp: toUpstream(etp), approvedItems: projected?.items ?? approvedItems,
    pendingItemCount,
    canonical: projected?.state,
  });
  return { ...built, approvedIntelligentItemCount: approvedItems.length }; // `approvedItems` = só os APROVADOS (loadApprovedContextItems)
}

/** Digest gravado no documento (marcador `srcdigest:`), ou null. */
export function storedSourcesDigest(sources: readonly string[] | null | undefined): string | null {
  return (sources ?? []).find((s) => s.startsWith("srcdigest:"))?.slice("srcdigest:".length) ?? null;
}
