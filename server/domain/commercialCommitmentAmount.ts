/**
 * ADMIN-0.1 — contrato monetário do EMPENHO RECEBIDO pela empresa fornecedora (`proposal_requests.valorEmpenho`).
 *
 * Contrato explícito (interface → API → persistência):
 *   - Interface envia TEXTO em REAIS (`valorEmpenhoReais`), exatamente como digitado (ex.: "1500.50", "1.500,50").
 *   - O SERVIDOR converte para CENTAVOS INTEIROS, de forma determinística, sem ponto flutuante
 *     (reutiliza `canonicalDecimalToCents` do contrato monetário canônico — `server/domain/money.ts`).
 *   - Persistência: `proposal_requests.valorEmpenho` é `INT` documentado em CENTAVOS (`drizzle/schema.ts`).
 *
 * Antes: a interface enviava `parseFloat(...)` (reais, número com float) e o backend gravava sem converter numa coluna
 * de centavos — R$ 1.500,50 virava `1501` (100× menor, centavos arredondados pelo MySQL).
 *
 * Formas ACEITAS (sem ambiguidade; nunca arredonda silenciosamente):
 *   - decimal canônico (o que `<input type="number">` produz): "1500", "1500.5", "1500.50"
 *   - pt-BR sem milhar: "1500,50"
 *   - pt-BR com milhar bem-formado: "1.500", "1.500,50", "12.345.678,90"  (ponto = milhar, como em `money.ts`);
 *     grupo inicial com zero ("0.500") não é milhar: é recusado por ter 3 casas decimais.
 *   - prefixo opcional "R$" e espaços nas bordas.
 * RECUSADAS: vazio, negativo, zero, mais de 2 casas decimais, separadores mal-formados ("1,234", "1.50.0"),
 * texto, e valores acima do limite da coluna INT (2.147.483.647 centavos = R$ 21.474.836,47).
 *
 * Puro e determinístico (sem IO, sem Intl/locale).
 */
import { canonicalDecimalToCents, type Cents } from "./money";

/** Limite físico da coluna `proposal_requests.valorEmpenho` (INT assinado do MySQL), em centavos. */
export const COMMITMENT_AMOUNT_MAX_CENTS: Cents = 2_147_483_647;

export type CommitmentAmountRejection = "empty" | "negative" | "zero" | "too_many_decimals" | "invalid" | "too_large";

export type CommitmentAmountResult =
  | { readonly ok: true; readonly cents: Cents }
  | { readonly ok: false; readonly reason: CommitmentAmountRejection };

const CANONICAL = /^(\d+)(?:\.(\d{1,2}))?$/; // "1500", "1500.5", "1500.50"
const BR_PLAIN = /^(\d+)(?:,(\d{1,2}))?$/; // "1500,50"
const BR_GROUPED = /^([1-9]\d{0,2}(?:\.\d{3})+)(?:,(\d{1,2}))?$/; // "1.500", "1.500,50" (grupo inicial sem zero à esquerda)

/** Converte o texto digitado (reais) em centavos inteiros, ou recusa com motivo estável. */
export function parseCommitmentAmountToCents(input: string): CommitmentAmountResult {
  let s = String(input ?? "").replace(/ /g, " ").trim();
  if (s === "") return { ok: false, reason: "empty" };
  s = s.replace(/^R\$\s*/i, "").trim();
  if (s.startsWith("-")) return { ok: false, reason: "negative" };

  let canonical: string | null = null;
  let m: RegExpExecArray | null;
  if ((m = BR_GROUPED.exec(s))) canonical = `${m[1].replace(/\./g, "")}${m[2] ? `.${m[2]}` : ""}`;
  else if ((m = CANONICAL.exec(s))) canonical = `${m[1]}${m[2] ? `.${m[2]}` : ""}`;
  else if ((m = BR_PLAIN.exec(s))) canonical = `${m[1]}${m[2] ? `.${m[2]}` : ""}`;

  if (canonical === null) {
    // Distingue "casas demais" (ex.: "1500.505", "1.500,505") de lixo, para mensagem útil.
    if (/^[\d.]*\d[.,]\d{3,}$/.test(s) && !BR_GROUPED.test(s)) return { ok: false, reason: "too_many_decimals" };
    return { ok: false, reason: "invalid" };
  }
  const cents = canonicalDecimalToCents(canonical);
  if (cents === null) return { ok: false, reason: "too_large" }; // além de Number.MAX_SAFE_INTEGER
  if (cents === 0) return { ok: false, reason: "zero" };
  if (cents > COMMITMENT_AMOUNT_MAX_CENTS) return { ok: false, reason: "too_large" };
  return { ok: true, cents };
}

/** Mensagem pt-BR (sem eco do valor recebido) para cada recusa. */
export const COMMITMENT_AMOUNT_MESSAGES: Record<CommitmentAmountRejection, string> = {
  empty: "Informe o valor do empenho.",
  negative: "O valor do empenho não pode ser negativo.",
  zero: "O valor do empenho deve ser maior que zero.",
  too_many_decimals: "O valor do empenho aceita no máximo 2 casas decimais (centavos).",
  invalid: "Valor do empenho inválido. Use, por exemplo, 1500,50 ou 1.500,50.",
  too_large: "O valor do empenho excede o limite suportado (R$ 21.474.836,47).",
};
