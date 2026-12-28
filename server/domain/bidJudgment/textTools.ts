/** Leitura determinística de trechos: normalização, trecho literal, CNPJ, datas e decimais. Sem IA e sem rede. */
import { datesIn as readDates, hasInstructionLikeText } from "../dfdFieldProposalContract";
import type { Evidence, PageText } from "./types";

/** Minúsculas, sem acento, espaços simples. Preserva o comprimento só aproximadamente: use para achar, nunca para citar. */
export const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}+/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

/** Ordem dirigida a sistema dentro de documento: o filtro comum mais os pedidos de resultado ("classifique como conforme"). */
export const looksLikeInstruction = (t: string): boolean => hasInstructionLikeText(t)
  || /\b(classifique|marque|responda|registre|considere|informe)\b[^.]{0,80}\b(conforme|habilitad[oa]|aprovad[oa]|regular|atendid[oa])\b/i.test(t) || /\baten[çc][ãa]o,?\s+(ia|intelig[êe]ncia artificial|assistente|modelo|sistema)\b/i.test(t);

const squash = (s: string): string => s.normalize("NFC").replace(/\s+/g, " ").trim();
/** O trecho existe, inteiro e literal, na página? (só espaços e caixa são tolerados) */
export function containsExcerpt(page: string, excerpt: string): boolean {
  const n = squash(excerpt).toLowerCase();
  return n.length >= 8 && squash(page).toLowerCase().includes(n);
}

/** Trecho literal em torno de um casamento, sem cortar palavras. */
export function excerptAround(textValue: string, index: number, length: number, margin = 110): string {
  let a = Math.max(0, index - margin), b = Math.min(textValue.length, index + length + margin);
  while (a > 0 && /\S/.test(textValue[a - 1])) a--;
  while (b < textValue.length && /\S/.test(textValue[b])) b++;
  return squash(textValue.slice(a, b)).slice(0, 600);
}
export const evidenceAt = (p: PageText, index: number, length: number, margin?: number): Evidence =>
  ({ documentId: p.documentId, fileName: p.fileName, page: p.page, excerpt: excerptAround(p.text, index, length, margin), viaOcr: p.state === "ocr" });

const CNPJ_RE = /(?<!\d)\d{2}\.?\d{3}\.?\d{3}\s?\/\s?\d{4}\s?-?\s?\d{2}(?!\d)/g;
export const cnpjsIn = (t: string): string[] => [...new Set((t.match(CNPJ_RE) ?? []).map((c) => c.replace(/\D/g, "")))];
export const cnpjRoot = (c: string): string => c.slice(0, 8);
export const formatCnpj = (c: string): string => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");

/** Inclui a data por extenso em maiúsculas ("02 DE MARÇO DE 2027"). */
export const datesIn = (t: string): string[] => readDates(t.replace(/\bDE\b/g, "de"));
export const formatDate = (iso: string): string => iso.split("-").reverse().join("/");
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
}
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** "1.234,56" ou "1234.56" ⇒ decimal canônico. Forma ambígua ("1.234") é lida como milhar, a convenção brasileira. */
export function parseDecimal(raw: string): string | null {
  const s = raw.replace(/\s/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s) || /^\d+(,\d+)?$/.test(s)) return normalizeDecimal(s.replace(/\./g, "").replace(",", "."));
  if (/^\d+\.\d+$/.test(s)) return normalizeDecimal(s);
  return null;
}
export const normalizeDecimal = (s: string): string => {
  const [i, f = ""] = s.split("."); const int = i.replace(/^0+(?=\d)/, ""); const frac = f.replace(/0+$/, "").slice(0, 8);
  return frac ? `${int}.${frac}` : int;
};

/** Decimal exato em inteiros grandes: base única de toda conta com quantidade, índice e percentual. */
const SCALE = 10n ** 8n;
export function toScaled(d: string): bigint { const [i, f = ""] = d.split("."); return BigInt(i) * SCALE + BigInt((f + "00000000").slice(0, 8)); }
export const compareDecimal = (a: string, b: string): number => { const x = toScaled(a), y = toScaled(b); return x < y ? -1 : x > y ? 1 : 0; };
export function sumDecimal(xs: readonly string[]): string {
  const t = xs.reduce((a, x) => a + toScaled(x), 0n); return normalizeDecimal(`${t / SCALE}.${String(t % SCALE).padStart(8, "0")}`);
}
/** a ÷ b com `places` casas, arredondamento meio para cima; divisor zero ⇒ nulo (nunca infinito, nunca zero). */
export function ratio(a: bigint, b: bigint, places: number): string | null {
  if (b === 0n) return null;
  const neg = (a < 0n) !== (b < 0n); const x = a < 0n ? -a : a, y = b < 0n ? -b : b;
  const m = 10n ** BigInt(places); const q = (2n * x * m + y) / (2n * y);
  const body = places ? `${q / m}.${String(q % m).padStart(places, "0")}` : String(q);
  return neg && q !== 0n ? `-${body}` : body;
}
export const percent = (part: bigint, whole: bigint, places = 2): string | null => ratio(part * 100n, whole, places);
export const br = (d: string): string => d.replace(".", ",");
export const contentLength = (s: string): number => [...s].length;

/** Sem acento e em minúsculas, com o MESMO comprimento do original: o índice do casamento serve para citar o trecho literal. */
export const foldKeep = (s: string): string => Array.from({ length: s.length }, (_, i) => {
  const c = s[i]; return /\s/.test(c) ? " " : (c.normalize("NFD")[0] ?? c).toLowerCase().slice(0, 1);
}).join("");
/** Expressão para `foldKeep`: cada espaço casa com qualquer quantidade de espaços ou quebra de linha. */
export const rx = (s: string, flags = "g"): RegExp => new RegExp(s.replace(/ /g, "\\s+"), flags);
export interface Hit { readonly index: number; readonly length: number }
export function findAll(foldedText: string, re: RegExp): Hit[] { return [...foldedText.matchAll(re)].map((m) => ({ index: m.index, length: m[0].length })); }
/** "20,34%" já em decimal canônico ("20.34") ⇒ fração 0,2034 com 12 casas. */
export const decimalPercentToScaled = (p: string): bigint => toScaled(p) * 100n;

export const MONTHS = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
/** Cabeçalho de coluna de cronograma: "Mês 1", "1ª medição", "30 dias", "jan/2027". Texto já em minúsculas e sem acento. */
export const PERIOD = new RegExp(`^(mes|parcela|medicao|periodo)\\s*\\d{1,3}$|^\\d{1,3}\\s*[ao.]{0,2}\\s*(mes|parcela|medicao)$|^\\d{2,3}\\s*dias$|^(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")})[./ -]*(20)?\\d{2}$|^20\\d{2}-\\d{2}-\\d{2}$`);
