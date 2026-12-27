/**
 * LICIGOV-FAST MINUTA ASSISTIDA 01 — linhas do quadro "Fontes consultadas" da Pesquisa de Preços a partir das cotações JÁ cadastradas. Puro, sem I/O.
 *
 * O que entra é só o que está registrado: item, fornecedor, preço, data informada e arquivo importado. Inciso, situação (válido ou excluído) e
 * método continuam decisão de quem pesquisa e nunca são presumidos. Cotação fictícia, sem origem comprovada ou de item rejeitado fica de fora, e o
 * motivo é contado para a tela. Divergência de unidade ou de quantidade aparece na própria linha; nenhuma conversão é feita.
 */
import type { IntelligentItemSupplier } from "./intelligentItem";
import { reaisToCents } from "./money";
import { canonicalUnit, intelligentItemLogicalKey, normalizeDescription } from "./priceQuoteConsolidation";
import type { EffectiveQuoteProvenance } from "./quoteProvenance";

export interface SourceQuote {
  readonly id: string; readonly researchId: string; readonly description: string; readonly unit: string;
  /** 0 = não informada. */
  readonly quantity: number;
  readonly supplier: string; readonly source: string;
  /** 0 = sem preço. */
  readonly valueCents: number;
  readonly observations: string; readonly provenance: EffectiveQuoteProvenance;
}
export interface SourceItem {
  readonly id: string; readonly description: string; readonly unit: string; readonly quantity: number;
  readonly status: string; readonly sourceState: string; readonly suppliers: readonly IntelligentItemSupplier[];
  /** Cotações novas à espera de confirmação em item já decidido. */
  readonly pendingSuppliers?: readonly IntelligentItemSupplier[];
}
/** Item da contratação, na ordem oficial. */
export interface SourceContractItem { readonly description: string; /** `null` = em conflito ou não informada: nada é comparado. */ readonly unit: string | null; readonly plannedQuantity: number | null; readonly intelligentItemIds: readonly string[] }
/** Pesquisa com origem comprovada; `document` só quando veio de arquivo importado e promovido. */
export interface SourceResearch { readonly researchId: string; readonly document: { readonly fileName: string; readonly checksum: string } | null }

export interface PriceSourceRow {
  readonly numero: string; readonly item: string; readonly fonte?: string; readonly dataAcesso?: string; readonly precoUnitario?: number; readonly documentoSuporte?: string;
}
export type SourceExclusion = "ficticia" | "sem_origem" | "item_rejeitado";
export interface PriceSources {
  readonly rows: readonly PriceSourceRow[];
  readonly excluded: Readonly<Record<SourceExclusion, number>>;
  /** Cotações que mudaram depois da revisão do item, ou de item com identidade ambígua: a linha fica, o preço espera a confirmação em Itens Inteligentes. */
  readonly awaitingReview: number;
  readonly withoutPrice: number;
  /** Itens com menos de três cotações com preço (contagem do cadastro, não juízo de validade). */
  readonly fewerThanThree: readonly string[];
}

const MIN_PRICES = 3;
/** Valores técnicos gravados pela importação: não são a fonte pesquisada. */
const TECHNICAL_SOURCE = /^(?:import:.*|colar|manual|pdf|docx|xlsx|xls|csv|ocr|native)?$/i;
/** Nome que a materialização do item grava quando a cotação não traz fornecedor. */
const UNNAMED_SUPPLIER = "Fornecedor não identificado";
const RECORDED_DATE = /^Data: (\d{1,2}\/\d{1,2}\/\d{2,4}(?:,? (?:às )?\d{1,2}[:h]\d{2})?|\d{4}-\d{2}-\d{2})$/;

const flat = (s: string): string => s.replace(/\s+/g, " ").trim();
const recordedDate = (observations: string): string | undefined => observations.split(/ \| | — /).map((s) => RECORDED_DATE.exec(s.trim())?.[1]).find((d) => d !== undefined);
const qty = (n: number): string => n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const milli = (n: number): number => Math.round(n * 1000);

function sourceText(q: SourceQuote): string | undefined {
  const supplier = flat(q.supplier);
  const source = TECHNICAL_SOURCE.test(flat(q.source)) ? "" : flat(q.source);
  const name = supplier && source && supplier !== source ? `${supplier} (origem informada: ${source})` : supplier || source;
  if (!name) return undefined;
  return q.provenance === "suspeita" ? `${name} (possível dado demonstrativo; confira a fonte)` : name;
}

export function buildPriceSources(p: {
  readonly quotes: readonly SourceQuote[]; readonly items: readonly SourceItem[]; readonly contractItems: readonly SourceContractItem[]; readonly researches: readonly SourceResearch[];
}): PriceSources {
  const researches = new Map(p.researches.map((r) => [r.researchId, r]));
  const items = [...p.items].sort((a, b) => compare(a.id, b.id));
  const byKey = new Map(items.map((i) => [intelligentItemLogicalKey(i), i]));
  /** Mesma linha importada, com o fornecedor, o preço e a unidade que o item conhece. Só o id não basta: a correção da pesquisa o reaproveita. */
  const holds = (i: SourceItem, list: readonly IntelligentItemSupplier[] | undefined, q: SourceQuote): boolean => canonicalUnit(i.unit) === canonicalUnit(q.unit)
    && !!list?.some((s) => s.quoteId === q.id && flat(s.name) === (flat(q.supplier) || UNNAMED_SUPPLIER) && reaisToCents(s.value) === q.valueCents);
  const linkOf = (q: SourceQuote): { readonly item?: SourceItem; readonly changed: boolean } => {
    const own = byKey.get(intelligentItemLogicalKey(q));
    const reviewed = own && holds(own, own.suppliers, q) ? own : items.find((i) => holds(i, i.suppliers, q));
    if (reviewed) return { item: reviewed, changed: false };
    const waiting = own && holds(own, own.pendingSuppliers, q) ? own : items.find((i) => holds(i, i.pendingSuppliers, q));
    if (waiting) return { item: waiting, changed: true };
    const decidedBefore = items.some((i) => (i.status === "aprovado" || i.status === "rejeitado") && i.suppliers.some((s) => s.quoteId === q.id));
    const ambiguous = items.some((i) => i.sourceState === "review_required" && normalizeDescription(i.description) === normalizeDescription(q.description));
    return { ...(own ? { item: own } : {}), changed: decidedBefore || ambiguous || (!!own && own.sourceState !== "current") };
  };
  const byDescription = new Map<string, number>();
  p.contractItems.forEach((c, i) => { const d = normalizeDescription(c.description); if (!byDescription.has(d)) byDescription.set(d, i); });

  const excluded: Record<SourceExclusion, number> = { ficticia: 0, sem_origem: 0, item_rejeitado: 0 };
  const kept = p.quotes.flatMap((q) => {
    const { item, changed } = linkOf(q);
    const why: SourceExclusion | null = q.provenance === "ficticia" ? "ficticia" : !researches.has(q.researchId) ? "sem_origem" : item?.status === "rejeitado" ? "item_rejeitado" : null;
    if (why) { excluded[why] += 1; return []; }
    const linked = item ? p.contractItems.findIndex((c) => c.intelligentItemIds.includes(item.id)) : -1;
    const position = linked >= 0 ? linked : byDescription.get(normalizeDescription(q.description)) ?? -1;
    return [{ q, position, changed, key: normalizeDescription(q.description), unit: canonicalUnit(q.unit) }];
  });

  // Mesma descrição cotada em unidades ou quantidades diferentes: sem isto, preço de caixa e de unidade pareceriam comparáveis.
  const variants = new Map<string, Set<string>>();
  for (const k of kept) (variants.get(k.key) ?? variants.set(k.key, new Set()).get(k.key)!).add(`${k.unit}|${milli(k.q.quantity)}`);
  const label = (k: (typeof kept)[number]): string => {
    const text = flat(k.q.description);
    const target = k.position >= 0 ? p.contractItems[k.position] : null;
    if (target && target.unit !== null && canonicalUnit(target.unit) !== k.unit) return `${text} (cotado em ${flat(k.q.unit)}; item da contratação em ${flat(target.unit)})`;
    if (target && target.plannedQuantity !== null && k.q.quantity > 0 && milli(k.q.quantity) !== milli(target.plannedQuantity)) return `${text} (cotado para ${qty(k.q.quantity)}; previsto ${qty(target.plannedQuantity)})`;
    if (!target && variants.get(k.key)!.size > 1) return `${text} (${flat(k.q.unit)}, ${k.q.quantity > 0 ? `quantidade ${qty(k.q.quantity)}` : "quantidade não informada"})`;
    return text;
  };

  // Ordem estável: a dos itens da contratação; depois descrição, unidade, quantidade, fornecedor e identificador.
  const order = (k: (typeof kept)[number]) => (k.position < 0 ? Number.MAX_SAFE_INTEGER : k.position);
  const sorted = [...kept].sort((a, b) => order(a) - order(b) || compare(a.key, b.key) || compare(a.unit, b.unit) || a.q.quantity - b.q.quantity || compare(a.q.supplier, b.q.supplier) || compare(a.q.id, b.q.id));

  const usable = sorted.filter((k) => k.q.valueCents > 0 && !k.changed);
  // Com itens da contratação, conta por item e só na unidade dele; sem eles, por descrição e unidade cotadas.
  const quoted = new Map(sorted.map((k) => [`${k.key}|${k.unit}`, k]));
  const fewerThanThree = p.contractItems.length > 0
    // Item repetido em outro lote, ainda sem vínculo próprio, conta as cotações da mesma descrição.
    ? p.contractItems.filter((c, i) => usable.filter((k) => (k.position === i || (c.intelligentItemIds.length === 0 && k.key === normalizeDescription(c.description))) && (c.unit === null || k.unit === canonicalUnit(c.unit))).length < MIN_PRICES).map((c) => flat(c.description))
    : [...quoted].filter(([id]) => usable.filter((k) => `${k.key}|${k.unit}` === id).length < MIN_PRICES).map(([, k]) => `${flat(k.q.description)} (${flat(k.q.unit)})`);

  return {
    rows: sorted.map((k, i) => {
      const fonte = sourceText(k.q), dataAcesso = recordedDate(k.q.observations), document = researches.get(k.q.researchId)!.document;
      return {
        numero: String(i + 1), item: label(k), ...(fonte ? { fonte } : {}), ...(dataAcesso ? { dataAcesso } : {}),
        ...(k.q.valueCents > 0 && !k.changed ? { precoUnitario: k.q.valueCents } : {}),
        ...(document ? { documentoSuporte: `${flat(document.fileName)} (arquivo importado; SHA-256 ${document.checksum.slice(0, 12)})` } : {}),
      };
    }),
    excluded, awaitingReview: sorted.filter((k) => k.changed).length, withoutPrice: sorted.filter((k) => k.q.valueCents <= 0).length,
    fewerThanThree,
  };
}

/** O que ficou de fora ou espera a pessoa, em uma frase para a tela (`verb`: "entraram" na minuta, "foram sugeridas" na captura). Vazio ⇒ nada a dizer. */
export function describePriceSourceGaps(s: PriceSources, verb: "entraram" | "foram sugeridas" = "entraram"): string {
  const parts = [
    ...(s.excluded.ficticia ? [`${s.excluded.ficticia} declarada(s) fictícia(s) não ${verb}`] : []),
    ...(s.excluded.item_rejeitado ? [`${s.excluded.item_rejeitado} de item rejeitado não ${verb}`] : []),
    ...(s.excluded.sem_origem ? [`${s.excluded.sem_origem} sem origem comprovada não ${verb}`] : []),
    ...(s.awaitingReview ? [`${s.awaitingReview} com mudança depois da revisão do item (confirme em Itens Inteligentes)`] : []),
    ...(s.withoutPrice ? [`${s.withoutPrice} sem preço informado`] : []),
  ];
  return parts.join("; ");
}
