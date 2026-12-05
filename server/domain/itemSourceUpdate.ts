/**
 * R9 / SEM-052 — PRÉVIA e TOKEN de estado esperado para "Aplicar cotações atualizadas" (puro, determinístico).
 *
 * Aplicar as cotações pendentes (`pending_suppliers`) troca o conjunto de cotações e a média do item. PROMPT 14: a
 * aprovação TÉCNICA é preservada (a aplicação confirmada é a decisão financeira); uma REJEIÇÃO volta a `em_analise`. Isso nunca
 * pode acontecer num clique: o usuário vê ANTES, por item, o comparativo atual × proposto (nº de cotações
 * válidas, média em centavos, cotações incluídas/removidas/alteradas) e a revogação; a confirmação envia o
 * `expectedStateToken` da prévia que viu. O servidor recalcula o token sob lock da linha e:
 *   - token igual            → aplica exatamente o que foi mostrado;
 *   - token diferente        → CONFLICT (o estado mudou depois da prévia; nada é aplicado);
 *   - já aplicado (replay)   → reconhece pelo componente "alvo" do token e responde sem novo efeito.
 *
 * Formato do token: `sui1.<pré-estado>.<alvo>` — `pré-estado` cobre id, status, conjunto atual, média atual e
 * conjunto proposto; `alvo` cobre só id + conjunto proposto (o que o conjunto atual passa a ser após aplicar).
 */
import { createHash } from "crypto";
import { averageCents, type Cents } from "./money";
import { quoteSetSignature, validQuotes, withContentHash, type PriceQuote } from "./priceQuoteConsolidation";

export const SOURCE_UPDATE_TOKEN_VERSION = "sui1";

export interface SourceUpdateQuoteView {
  readonly quoteId: string;
  readonly supplier: string;
  /** Centavos; `null` = cotação sem preço (não entra na média). */
  readonly valueCents: Cents | null;
}

export interface SourceUpdateChangedQuote {
  readonly quoteId: string;
  readonly supplier: string;
  readonly beforeCents: Cents | null;
  readonly afterCents: Cents | null;
}

export interface SourceUpdateSide {
  /** Cotações COM PREÇO (as que entram na média). Não significa "válidas para referência" (ver `fictitiousQuoteCount`). */
  readonly quoteCount: number;
  /**
   * PROMPT 14 / INT-031..033 — média das cotações com preço; `null` quando NÃO há cotação com preço (valor inexistente
   * é "indisponível", nunca R$ 0,00).
   */
  readonly averageCents: Cents | null;
  /** Das `quoteCount`, quantas são de fonte FICTÍCIA/sintética (valor demonstrativo — nunca referência oficial). */
  readonly fictitiousQuoteCount: number;
  readonly quotes: readonly SourceUpdateQuoteView[];
}

export interface SourceUpdatePreview {
  readonly itemId: string;
  readonly description: string;
  readonly status: string;
  /**
   * Decisão humana que será REVOGADA ao aplicar, ou `null`. PROMPT 14 / INT-030 / GOV-061: uma alteração
   * EXCLUSIVAMENTE financeira (cotações) não revoga a aprovação TÉCNICA do item — a aplicação confirmada é a decisão
   * financeira humana (prévia + token). Só a REJEIÇÃO é reaberta (pode ter sido motivada pelos preços antigos).
   */
  readonly revokesDecision: "rejeitado" | null;
  /** A aprovação técnica (especificação) permanece válida — as cotações novas são confirmadas por esta ação. */
  readonly preservesTechnicalDecision: boolean;
  /** Status resultante após aplicar. */
  readonly statusAfter: string;
  readonly current: SourceUpdateSide;
  readonly proposed: SourceUpdateSide;
  /** Variação da média; `null` quando não há média anterior (nunca calculada contra valor inexistente). */
  readonly averageDeltaCents: Cents | null;
  readonly added: readonly SourceUpdateQuoteView[];
  readonly removed: readonly SourceUpdateQuoteView[];
  readonly changed: readonly SourceUpdateChangedQuote[];
  readonly expectedStateToken: string;
}

const h32 = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 32);

/**
 * PROMPT 14 / INT-030 — aplicar cotações atualizadas só REABRE uma rejeição. A aprovação técnica é preservada: a nova
 * base de preços é confirmada pela própria aplicação (decisão financeira humana com prévia), nunca herdada em silêncio.
 */
export function sourceUpdateRevokesDecision(status: string): boolean {
  return status === "rejeitado";
}

/** Componente "alvo" do token: id + conjunto de cotações que passa a valer após aplicar. */
export function sourceUpdateTargetHash(itemId: string, targetQuotes: readonly PriceQuote[]): string {
  return h32(JSON.stringify([SOURCE_UPDATE_TOKEN_VERSION, "target", itemId, quoteSetSignature(targetQuotes)]));
}

export function sourceUpdateToken(p: {
  itemId: string; status: string; currentQuotes: readonly PriceQuote[]; currentAverageCents: Cents; pendingQuotes: readonly PriceQuote[];
}): string {
  const pre = h32(JSON.stringify([
    SOURCE_UPDATE_TOKEN_VERSION, "pre", p.itemId, p.status, quoteSetSignature(p.currentQuotes), p.currentAverageCents,
    quoteSetSignature(p.pendingQuotes),
  ]));
  return `${SOURCE_UPDATE_TOKEN_VERSION}.${pre}.${sourceUpdateTargetHash(p.itemId, p.pendingQuotes)}`;
}

/** Componente "alvo" de um token bem-formado, ou `null`. */
export function parseSourceUpdateToken(token: string): { pre: string; target: string } | null {
  const m = /^sui1\.([a-f0-9]{32})\.([a-f0-9]{32})$/.exec(token);
  return m ? { pre: m[1], target: m[2] } : null;
}

const view = (q: PriceQuote): SourceUpdateQuoteView => ({ quoteId: q.quoteId, supplier: q.supplier, valueCents: q.valueCents });

function side(quotes: readonly PriceQuote[], avg: Cents): SourceUpdateSide {
  const valid = validQuotes(quotes);
  return {
    quoteCount: valid.length, averageCents: valid.length > 0 ? avg : null,
    fictitiousQuoteCount: valid.filter((q) => q.provenanceKind === "ficticia").length,
    quotes: quotes.map(view),
  };
}

/**
 * Prévia do que "Aplicar cotações atualizadas" faria. `currentAverageCents` é a média PERSISTIDA do item
 * (a que vale hoje); a proposta é recalculada das cotações pendentes (mesma regra de `applyItemSourceUpdate`).
 */
export function buildSourceUpdatePreview(p: {
  itemId: string; description: string; status: string;
  currentQuotes: readonly PriceQuote[]; currentAverageCents: Cents; pendingQuotes: readonly PriceQuote[];
}): SourceUpdatePreview {
  const proposedAvg = averageCents(validQuotes(p.pendingQuotes).map((q) => q.valueCents as Cents));
  const cur = new Map(p.currentQuotes.map((q) => [q.quoteId, withContentHash(q)]));
  const pen = new Map(p.pendingQuotes.map((q) => [q.quoteId, withContentHash(q)]));
  const added = p.pendingQuotes.filter((q) => !cur.has(q.quoteId)).map(view);
  const removed = p.currentQuotes.filter((q) => !pen.has(q.quoteId)).map(view);
  const changed: SourceUpdateChangedQuote[] = [];
  for (const [id, after] of pen) {
    const before = cur.get(id);
    if (before && before.contentHash !== after.contentHash) {
      changed.push({ quoteId: id, supplier: after.supplier, beforeCents: before.valueCents, afterCents: after.valueCents });
    }
  }
  const revokes = sourceUpdateRevokesDecision(p.status);
  const current = side(p.currentQuotes, p.currentAverageCents);
  const proposed = side(p.pendingQuotes, proposedAvg);
  return {
    itemId: p.itemId, description: p.description, status: p.status,
    revokesDecision: revokes ? "rejeitado" : null,
    preservesTechnicalDecision: p.status === "aprovado",
    statusAfter: revokes ? "em_analise" : p.status,
    current, proposed,
    averageDeltaCents: current.averageCents !== null && proposed.averageCents !== null ? proposed.averageCents - current.averageCents : null,
    added, removed, changed,
    expectedStateToken: sourceUpdateToken(p),
  };
}

const brlOrNull = (c: Cents | null): string => c === null ? "indisponível" : `R$ ${(c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * PROMPT 14 / INT-034..035 — texto do evento de auditoria da aplicação de cotações. Nunca chama cotação de "válida"
 * (cotação com preço ≠ válida para referência), nunca registra R$ 0,00 como média anterior inexistente e explicita
 * as cotações fictícias (valor demonstrativo). Eventos ANTERIORES são imutáveis e não são reescritos.
 */
export function sourceUpdateEventSummary(p: { description: string; status: string; preview: SourceUpdatePreview }): string {
  const { current, proposed } = p.preview;
  const before = current.averageCents === null ? "sem média anterior" : `média anterior ${brlOrNull(current.averageCents)}`;
  const fict = proposed.fictitiousQuoteCount > 0
    ? ` — ${proposed.fictitiousQuoteCount} cotação(ões) de fonte fictícia: média DEMONSTRATIVA, não constitui referência de preço`
    : "";
  const decision = sourceUpdateRevokesDecision(p.status)
    ? " — rejeição anterior reaberta; item volta a análise"
    : p.status === "aprovado" ? " — aprovação técnica preservada; nova base de preços confirmada por esta ação" : "";
  return `Cotações atualizadas aplicadas ao item "${p.description.slice(0, 80)}" (confirmado: ${current.quoteCount}→${proposed.quoteCount} cotação(ões) com preço; ${before}; média proposta ${brlOrNull(proposed.averageCents)}${fict})${decision}.`;
}
