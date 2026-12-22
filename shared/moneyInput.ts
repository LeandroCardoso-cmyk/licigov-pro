/**
 * Entrada monetária em REAIS digitada pelo usuário ⇄ CENTAVOS inteiros — regra ÚNICA de cliente e servidor.
 *
 * ADMIN-UX-02 (UX-13): o parser nasceu no servidor (`server/domain/commercialCommitmentAmount.ts`, ADMIN-0.1/ADMIN-2)
 * e foi movido para `shared/` sem mudança de comportamento, para que a interface normalize o campo ("1500,5" ⇒
 * "1.500,50") e calcule prévias com exatamente a mesma regra que o servidor aplica ao gravar. O servidor reexporta
 * estes símbolos; o valor de verdade continua sendo o inteiro em centavos calculado no servidor.
 *
 * Formas ACEITAS (sem ambiguidade; nunca arredonda silenciosamente):
 *   - decimal canônico (o que `<input type="number">` produz): "1500", "1500.5", "1500.50"
 *   - pt-BR sem milhar: "1500,50"
 *   - pt-BR com milhar bem-formado: "1.500", "1.500,50", "12.345.678,90"; grupo inicial com zero ("0.500") é recusado.
 *   - prefixo opcional "R$" e espaços nas bordas.
 * RECUSADAS: vazio, negativo, zero (salvo `allowZero`), mais de 2 casas decimais, separadores mal-formados
 * ("1,234", "1.50.0"), texto e valores acima do teto.
 *
 * Puro e determinístico (sem IO, sem Intl/locale, sem ponto flutuante).
 */
export type Cents = number;

/** Limite físico da coluna `proposal_requests.valorEmpenho` (INT assinado do MySQL), em centavos. */
export const COMMITMENT_AMOUNT_MAX_CENTS: Cents = 2_147_483_647;

/**
 * ADMIN-2 — teto dos valores comerciais do Control Center (propostas e contratos em `BIGINT`): R$ 1.000.000.000,00.
 * Bem abaixo de `Number.MAX_SAFE_INTEGER` (aritmética inteira exata em JS) e muito acima de qualquer contrato real.
 */
export const COMMERCIAL_AMOUNT_MAX_CENTS: Cents = 100_000_000_000;

export type CommitmentAmountRejection = "empty" | "negative" | "zero" | "too_many_decimals" | "invalid" | "too_large";

export type CommitmentAmountResult =
  | { readonly ok: true; readonly cents: Cents }
  | { readonly ok: false; readonly reason: CommitmentAmountRejection };

export interface MoneyParseOptions {
  /** Limite superior em centavos (padrão: `COMMITMENT_AMOUNT_MAX_CENTS`, a coluna INT do empenho legado). */
  readonly maxCents?: Cents;
  /** Aceita zero (ex.: valor mensal de contrato sem mensalidade). Padrão: recusa. */
  readonly allowZero?: boolean;
}

const CANONICAL = /^(\d+)(?:\.(\d{1,2}))?$/; // "1500", "1500.5", "1500.50"
const BR_PLAIN = /^(\d+)(?:,(\d{1,2}))?$/; // "1500,50"
const BR_GROUPED = /^([1-9]\d{0,2}(?:\.\d{3})+)(?:,(\d{1,2}))?$/; // "1.500", "1.500,50" (grupo inicial sem zero à esquerda)

/** Inteiro + até 2 casas → centavos exatos (BigInt), ou null além de `Number.MAX_SAFE_INTEGER`. */
function toCents(intPart: string, frac: string | undefined): Cents | null {
  const value = BigInt(intPart) * 100n + BigInt((frac ?? "").padEnd(2, "0"));
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

/** Converte o texto digitado (reais) em centavos inteiros, ou recusa com motivo estável. */
export function parseCommitmentAmountToCents(input: string, options: MoneyParseOptions = {}): CommitmentAmountResult {
  const maxCents = options.maxCents ?? COMMITMENT_AMOUNT_MAX_CENTS;
  let s = String(input ?? "").replace(/ /g, " ").trim();
  if (s === "") return { ok: false, reason: "empty" };
  s = s.replace(/^R\$\s*/i, "").trim();
  if (s.startsWith("-")) return { ok: false, reason: "negative" };

  let parts: [string, string | undefined] | null = null;
  let m: RegExpExecArray | null;
  if ((m = BR_GROUPED.exec(s))) parts = [m[1].replace(/\./g, ""), m[2]];
  else if ((m = CANONICAL.exec(s))) parts = [m[1], m[2]];
  else if ((m = BR_PLAIN.exec(s))) parts = [m[1], m[2]];

  if (parts === null) {
    // Distingue "casas demais" (ex.: "1500.505", "1.500,505") de lixo, para mensagem útil.
    if (/^[\d.]*\d[.,]\d{3,}$/.test(s) && !BR_GROUPED.test(s)) return { ok: false, reason: "too_many_decimals" };
    return { ok: false, reason: "invalid" };
  }
  const cents = toCents(parts[0], parts[1]);
  if (cents === null) return { ok: false, reason: "too_large" };
  if (cents === 0 && !options.allowZero) return { ok: false, reason: "zero" };
  if (cents > maxCents) return { ok: false, reason: "too_large" };
  return { ok: true, cents };
}

/** Centavos inteiros → texto editável pt-BR com milhar ("1.500,50"), sem "R$". Vazio para nulo/inválido. */
export function formatCentsAsReaisInput(cents: number | null | undefined): string {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return "";
  const safe = Math.trunc(cents);
  const abs = Math.abs(safe);
  const int = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${safe < 0 ? "-" : ""}${int},${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Normalização ao sair do campo: se o texto é um valor aceito, devolve-o no padrão "1.500,50"; senão devolve o
 * texto como está (o erro é apontado na validação/gravação, nunca "corrigido" por suposição).
 */
export function normalizeReaisInput(text: string, options: MoneyParseOptions = {}): string {
  const parsed = parseCommitmentAmountToCents(text, { allowZero: true, ...options });
  return parsed.ok ? formatCentsAsReaisInput(parsed.cents) : text;
}

/** Prévia em centavos para o texto digitado (mesma regra do servidor), ou null quando não é um valor aceito. */
export function previewReaisInputCents(text: string, options: MoneyParseOptions = {}): Cents | null {
  const parsed = parseCommitmentAmountToCents(text, options);
  return parsed.ok ? parsed.cents : null;
}
