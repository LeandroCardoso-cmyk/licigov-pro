/**
 * Conferência de planilha de obra ou serviço de engenharia: fechamento, BDI, encargos, comparação com o orçamento e cronograma.
 *
 * Só aritmética reproduzível, com a conta à vista. Aponta diferença e risco e recomenda apoio de responsável técnico; nunca
 * conclui fraude, jogo de planilha ou inexequibilidade. A fórmula de BDI é a usual na referência federal e está marcada como
 * "a conferir" até ser cotejada na fonte primária por responsável técnico: o resultado não sustenta decisão sozinho.
 */
import { z } from "zod";
import { formatBRL, multiplyQuantityCents } from "../money";
import { itemKey } from "./proposal";
import { br, compareDecimal, decimalPercentToScaled, ratio } from "./textTools";
import { decimalText, type JudgmentSettings } from "./types";

const cents = z.number().int().nonnegative();
export const budgetLineSchema = z.object({
  code: z.string().trim().min(1).max(30), description: z.string().trim().max(600), unit: z.string().trim().max(20), quantity: decimalText.nullable(),
  /** Custo unitário, sem BDI. */
  costCents: cents.nullable(), /** Preço unitário, com BDI. */ priceCents: cents.nullable(), totalCents: cents.nullable(), isGroup: z.boolean(),
}).strict();
export type BudgetLine = z.infer<typeof budgetLineSchema>;
export const BDI_PARTS = ["ac", "s", "r", "g", "df", "l", "t"] as const;
export const BDI_PART_LABEL: Readonly<Record<(typeof BDI_PARTS)[number], string>> = { ac: "Administração central", s: "Seguros", r: "Riscos", g: "Garantias", df: "Despesas financeiras", l: "Lucro", t: "Tributos" };
const bdiPartsSchema = z.object({ ac: decimalText, s: decimalText, r: decimalText, g: decimalText, df: decimalText, l: decimalText, t: decimalText }).strict();
export const scheduleSchema = z.object({ rows: z.array(z.object({ name: z.string().trim().min(1).max(200), values: z.array(cents).min(1).max(120) }).strict()).min(1).max(300) }).strict();
export const engineeringInputSchema = z.object({
  lines: z.array(budgetLineSchema).max(3000), declaredTotalCents: cents.nullable(), bdiPercent: decimalText.nullable(), bdiParts: bdiPartsSchema.nullable(),
  chargesHourPercent: decimalText.nullable(), chargesMonthPercent: decimalText.nullable(), schedule: scheduleSchema.nullable(),
  /** Data-base dos preços e regime de contribuição, como declarados na planilha. */
  priceBase: z.string().trim().max(60), taxRegime: z.enum(["", "desonerado", "nao_desonerado"]),
}).strict();
export type EngineeringInput = z.infer<typeof engineeringInputSchema>;
export type BdiParts = z.infer<typeof bdiPartsSchema>;

export type EngineeringSeverity = "divergencia" | "risco" | "conferir" | "informacao";
export interface EngineeringPoint { readonly code: string; readonly area: "Planilha" | "BDI" | "Encargos" | "Orçamento" | "Cronograma"; readonly severity: EngineeringSeverity; readonly message: string; readonly basis: string }
export interface CurvePoint { readonly period: number; readonly proposalPercent: string; readonly referencePercent: string | null; readonly deviationPp: string | null }
export interface EngineeringAnalysis {
  readonly points: readonly EngineeringPoint[]; readonly curve: readonly CurvePoint[];
  readonly totals: { readonly proposalCents: number | null; readonly referenceCents: number | null; readonly ratioPercent: string | null };
  readonly bdi: { readonly computedPercent: string | null; readonly formula: string; readonly status: "a_conferir" };
  readonly recommendation: string;
}

export const BDI_FORMULA = "[(1 + AC + S + R + G) × (1 + DF) × (1 + L) ÷ (1 - T) - 1] × 100";
const ONE = 10n ** 12n; // fração com 12 casas
const frac = (percentText: string): bigint => decimalPercentToScaled(percentText);

/** BDI pela fórmula acima, com duas casas; tributo de 100% ou mais ⇒ nulo (denominador zero ou negativo). */
export function computeBdi(p: BdiParts): string | null {
  const num = (ONE + frac(p.ac) + frac(p.s) + frac(p.r) + frac(p.g)) * (ONE + frac(p.df)) * (ONE + frac(p.l)), den = ONE - frac(p.t);
  if (den <= 0n) return null;
  return ratio((num - den * ONE * ONE) * 100n, den * ONE * ONE, 2);
}

const withBdi = (costCents: number, bdi: string, times = 1): number => {
  let n = BigInt(costCents), d = 1n; for (let k = 0; k < times; k++) { n *= ONE + frac(bdi); d *= ONE; }
  return Number((2n * n + d) / (2n * d));
};
const lineTotal = (l: BudgetLine): number | null => l.totalCents ?? (l.quantity !== null && l.priceCents !== null ? multiplyQuantityCents(l.quantity, l.priceCents) : null);
const leaves = (e: EngineeringInput): BudgetLine[] => e.lines.filter((l) => !l.isGroup);
export function budgetTotal(e: EngineeringInput): number | null {
  const xs = leaves(e); if (!xs.length) return e.declaredTotalCents; let t = 0;
  for (const l of xs) { const v = lineTotal(l); if (v === null) return null; t += v; } return t;
}
const pp = (x: bigint): string => ratio(x, 10n ** 4n, 2)!;
/** Percentual com quatro casas, em inteiro. */
const share = (part: bigint, whole: bigint): bigint => (2n * part * 10n ** 6n + whole) / (2n * whole);

export function analyzeEngineering(p: { proposal: EngineeringInput; reference: EngineeringInput | null; settings: JudgmentSettings; alertPp: string }): EngineeringAnalysis {
  const raw: Omit<EngineeringPoint, "code">[] = []; const push = (x: Omit<EngineeringPoint, "code">) => { raw.push(x); };
  const { proposal, reference } = p, tol = p.settings.toleranceCents;
  closing(proposal, tol, push);
  const computed = bdi(proposal, reference, push);
  charges(proposal, reference, push);
  const total = budgetTotal(proposal), refTotal = reference ? budgetTotal(reference) : null;
  comparability(proposal, reference, push);
  budget(proposal, reference, total, refTotal, p.settings, push);
  const curve = schedule(proposal, reference, total, tol, p.alertPp, push);
  return {
    points: raw.map((x, i) => ({ ...x, code: `E-${String(i + 1).padStart(2, "0")}` })), curve,
    totals: { proposalCents: total, referenceCents: refTotal, ratioPercent: total !== null && refTotal ? ratio(BigInt(total) * 100n, BigInt(refTotal), 2) : null },
    bdi: { computedPercent: computed, formula: BDI_FORMULA, status: "a_conferir" },
    recommendation: raw.some((x) => x.severity !== "informacao")
      ? "Leve os pontos ao responsável técnico antes de qualquer decisão. Diferença ou concentração não prova irregularidade."
      : "Nenhuma diferença foi apontada pelas contas feitas. A avaliação técnica continua necessária.",
  };
}
type Push = (x: Omit<EngineeringPoint, "code">) => void;

function closing(e: EngineeringInput, tol: number, push: Push): void {
  const area = "Planilha" as const;
  for (const l of leaves(e)) {
    if (l.quantity === null || l.priceCents === null || l.totalCents === null) { push({ area, severity: "conferir", message: `Item ${l.code}: falta quantidade, preço ou total; a conta não foi feita.`, basis: "" }); continue; }
    const calc = multiplyQuantityCents(l.quantity, l.priceCents), d = Math.abs(calc - l.totalCents);
    if (d > 0) push({ area, severity: d <= tol ? "informacao" : "divergencia", message: `Item ${l.code}: o total declarado é ${formatBRL(l.totalCents)} e a conta dá ${formatBRL(calc)}${d <= tol ? " (dentro da tolerância)" : ""}.`, basis: `${br(l.quantity)} × ${formatBRL(l.priceCents)}` });
  }
  for (const g of e.lines.filter((l) => l.isGroup && l.totalCents !== null)) {
    const prefix = `${g.code.replace(/\.$/, "")}.`, kids = leaves(e).filter((l) => l.code.startsWith(prefix)); if (!kids.length) continue;
    const vs = kids.map(lineTotal); if (vs.some((v) => v === null)) { push({ area, severity: "conferir", message: `Subtotal ${g.code}: há item sem total; o subtotal não foi conferido.`, basis: "" }); continue; }
    const s = vs.reduce<number>((a, v) => a + v!, 0);
    if (Math.abs(s - g.totalCents!) > tol) push({ area, severity: "divergencia", message: `Subtotal ${g.code} (${g.description}): declarado ${formatBRL(g.totalCents!)}, soma dos itens ${formatBRL(s)}.`, basis: `${kids.length} itens` });
  }
  const t = budgetTotal(e);
  if (t !== null && e.declaredTotalCents !== null && Math.abs(t - e.declaredTotalCents) > tol) {
    const b = e.bdiPercent, twice = b !== null && compareDecimal(b, "0") > 0 && Math.abs(withBdi(t, b) - e.declaredTotalCents) <= Math.max(tol, 1);
    push({ area: twice ? "BDI" : area, severity: "divergencia",
      message: twice ? `O total declarado (${formatBRL(e.declaredTotalCents)}) equivale à soma dos itens (${formatBRL(t)}) com o BDI de ${br(b!)}% aplicado de novo. Confira se os preços unitários já incluem BDI.` : `Total declarado ${formatBRL(e.declaredTotalCents)}, soma dos itens ${formatBRL(t)}.`, basis: "Soma dos itens, sem os subtotais" });
  }
}

function bdi(e: EngineeringInput, r: EngineeringInput | null, push: Push): string | null {
  const area = "BDI" as const; let computed: string | null = null;
  if (e.bdiParts) {
    computed = computeBdi(e.bdiParts);
    if (computed === null) push({ area, severity: "conferir", message: "Os tributos informados somam 100% ou mais: o BDI não pode ser calculado.", basis: BDI_FORMULA });
    else if (e.bdiPercent !== null && computed !== ratio(frac(e.bdiPercent) * 100n, ONE, 2)) push({ area, severity: "conferir", message: `BDI declarado: ${br(e.bdiPercent)}%; pela composição informada: ${br(computed)}%.`, basis: `${BDI_FORMULA}. Fórmula a conferir em fonte primária.` });
  }
  const b = e.bdiPercent;
  if (b !== null && compareDecimal(b, "0") > 0) {
    const checked = leaves(e).filter((l) => l.costCents !== null && l.costCents > 0 && l.priceCents !== null);
    const off = checked.filter((l) => Math.abs(withBdi(l.costCents!, b) - l.priceCents!) > 1);
    const twice = off.filter((l) => Math.abs(withBdi(l.costCents!, b, 2) - l.priceCents!) <= 1);
    if (twice.length) push({ area, severity: "divergencia", message: `Em ${twice.length} item(ns) o preço equivale ao custo com o BDI aplicado duas vezes: ${codes(twice)}.`, basis: `Custo × (1 + ${br(b)}%)²` });
    const other = off.filter((l) => !twice.includes(l));
    if (other.length) push({ area, severity: "conferir", message: `Em ${other.length} de ${checked.length} item(ns) o preço não corresponde ao custo mais o BDI de ${br(b)}%: ${codes(other)}. Confira se há BDI diferenciado.`, basis: `Custo × (1 + ${br(b)}%), tolerância de R$ 0,01` });
  } else if (b === null && leaves(e).length) push({ area, severity: "conferir", message: "O percentual de BDI não foi informado.", basis: "" });
  if (r && r.bdiPercent !== null && b !== null && compareDecimal(b, r.bdiPercent) !== 0) push({ area, severity: "informacao", message: `BDI da proposta: ${br(b)}%; do orçamento: ${br(r.bdiPercent)}%.`, basis: "" });
  return computed;
}
const codes = (xs: readonly BudgetLine[]): string => xs.slice(0, 8).map((l) => l.code).join(", ") + (xs.length > 8 ? ` e mais ${xs.length - 8}` : "");

function charges(e: EngineeringInput, r: EngineeringInput | null, push: Push): void {
  for (const [name, mine, ref] of [["horista", e.chargesHourPercent, r?.chargesHourPercent ?? null], ["mensalista", e.chargesMonthPercent, r?.chargesMonthPercent ?? null]] as const) {
    if (ref !== null && mine === null) push({ area: "Encargos", severity: "conferir", message: `Encargos sociais (${name}): o orçamento usa ${br(ref)}% e a proposta não informa.`, basis: "" });
    else if (ref !== null && mine !== null && compareDecimal(mine, ref) !== 0) push({ area: "Encargos", severity: "conferir", message: `Encargos sociais (${name}): proposta ${br(mine)}%, orçamento ${br(ref)}%. Confira o regime de desoneração e a composição.`, basis: "" });
  }
}

/** Preços de datas ou regimes diferentes não são comparáveis sem ajuste: avisar antes de qualquer conclusão. */
function comparability(e: EngineeringInput, r: EngineeringInput | null, push: Push): void {
  if (!r) return; const word = { "": "não informado", desonerado: "desonerado", nao_desonerado: "não desonerado" } as const;
  if (r.priceBase && e.priceBase.toLowerCase() !== r.priceBase.toLowerCase()) push({ area: "Orçamento", severity: "conferir", message: `Data-base dos preços: orçamento, ${r.priceBase}; proposta, ${e.priceBase || "não informada"}. Confira antes de comparar.`, basis: "" });
  if (r.taxRegime && e.taxRegime !== r.taxRegime) push({ area: "Encargos", severity: "conferir", message: `Regime de contribuição: orçamento, ${word[r.taxRegime]}; proposta, ${word[e.taxRegime]}. Encargos e BDI mudam com o regime.`, basis: "" });
}

function budget(e: EngineeringInput, r: EngineeringInput | null, total: number | null, refTotal: number | null, s: JudgmentSettings, push: Push): void {
  const area = "Orçamento" as const;
  if (!r) { push({ area, severity: "conferir", message: "Sem orçamento de referência: a comparação de preços não foi feita.", basis: "" }); return; }
  let excess = 0; const R = new Map(leaves(r).map((l) => [itemKey({ lot: "", number: l.code }), l])), over: BudgetLine[] = []; const seen = new Set<string>();
  for (const l of leaves(e)) {
    const k = itemKey({ lot: "", number: l.code }), o = R.get(k); seen.add(k);
    if (!o) { push({ area, severity: "divergencia", message: `Item ${l.code} da proposta não existe no orçamento.`, basis: "" }); continue; }
    if (l.quantity !== null && o.quantity !== null && compareDecimal(l.quantity, o.quantity) !== 0) push({ area, severity: "divergencia", message: `Item ${l.code}: quantidade ${br(l.quantity)} na proposta e ${br(o.quantity)} no orçamento.`, basis: "" });
    if (l.priceCents !== null && o.priceCents !== null && l.priceCents > o.priceCents) { over.push(l); if (l.quantity !== null) excess += multiplyQuantityCents(l.quantity, l.priceCents - o.priceCents); }
  }
  const missing = leaves(r).filter((l) => !seen.has(itemKey({ lot: "", number: l.code })));
  if (missing.length) push({ area, severity: "divergencia", message: `${missing.length} item(ns) do orçamento não estão na proposta: ${codes(missing)}.`, basis: "" });
  if (over.length) {
    const below = total !== null && refTotal !== null && total <= refTotal;
    push({ area, severity: below ? "risco" : "conferir", message: `${over.length} item(ns) com preço unitário acima do orçamento: ${codes(over)}. Nas quantidades da proposta, a diferença é de ${formatBRL(excess)}.${below ? " O total da proposta não supera o do orçamento: há itens acima compensados por itens abaixo, o que pesa em futuros aditivos de quantidade." : ""}`, basis: "Comparação de preços unitários" });
  }
  const est = s.estimatedValueCents ?? refTotal;
  if (s.engineeringWork && s.estimatedValueCents && refTotal !== null && Math.abs(s.estimatedValueCents - refTotal) > s.toleranceCents) push({ area, severity: "conferir", message: `O valor estimado do certame é ${formatBRL(s.estimatedValueCents)} e o orçamento informado soma ${formatBRL(refTotal)}. Os percentuais de 75% e 85% usam o valor estimado: confira se os dois tratam do mesmo lote ou objeto.`, basis: "" });
  if (!s.engineeringWork || total === null || !est) return;
  const pct = ratio(BigInt(total) * 100n, BigInt(est), 2)!;
  if (BigInt(total) * 100n < BigInt(est) * 75n) push({ area, severity: "risco", message: `A proposta vale ${br(pct)}% do valor orçado, abaixo de 75%. A lei trata essa faixa como indício de inexequibilidade em obras e serviços de engenharia; antes de decidir, avalie diligência para o licitante demonstrar que consegue executar.`, basis: "Lei 14.133/2021, art. 59, §§ 2º e 4º. Entendimento dos tribunais de contas a conferir em fonte primária." });
  if (BigInt(total) * 100n < BigInt(est) * 85n) push({ area, severity: "conferir", message: `A proposta vale ${br(pct)}% do valor orçado, abaixo de 85%: se contratada, a lei prevê garantia adicional. Diferença entre o orçado e a proposta: ${formatBRL(est - total)}.`, basis: "Lei 14.133/2021, art. 59, § 5º" });
}

const columnTotals = (e: EngineeringInput): bigint[] | null => {
  const s = e.schedule; if (!s) return null; const n = Math.max(...s.rows.map((r) => r.values.length));
  return Array.from({ length: n }, (_, k) => s.rows.reduce((a, r) => a + BigInt(r.values[k] ?? 0), 0n));
};
const cumulative = (cols: readonly bigint[]): bigint[] | null => {
  const whole = cols.reduce((a, x) => a + x, 0n); if (whole === 0n) return null; let acc = 0n; return cols.map((x) => { acc += x; return share(acc, whole); });
};
/** Curva da referência no mesmo ponto do prazo (interpolação linear quando o número de períodos difere). */
function referenceAt(curve: readonly bigint[], k: number, n: number): bigint {
  const num = BigInt(k * curve.length), den = BigInt(n), i = Number(num / den), rest = num % den;
  const a = i === 0 ? 0n : curve[i - 1]; if (rest === 0n) return a; return a + ((curve[i] - a) * rest) / den;
}

function schedule(e: EngineeringInput, r: EngineeringInput | null, total: number | null, tol: number, alertPp: string, push: Push): CurvePoint[] {
  const area = "Cronograma" as const, cols = columnTotals(e); if (!cols) return [];
  const whole = cols.reduce((a, x) => a + x, 0n);
  if (total !== null && Math.abs(Number(whole) - total) > tol) push({ area, severity: "divergencia", message: `O cronograma soma ${formatBRL(Number(whole))} e a planilha soma ${formatBRL(total)}.`, basis: "" });
  const mine = cumulative(cols);
  if (!mine) { push({ area, severity: "conferir", message: "O cronograma soma zero: a curva não pode ser calculada.", basis: "" }); return []; }
  const refCols = r ? columnTotals(r) : null, ref = refCols ? cumulative(refCols) : null;
  if (r?.schedule && !ref) push({ area, severity: "conferir", message: "O cronograma do orçamento soma zero: não há curva para comparar.", basis: "" });
  if (ref && ref.length !== mine.length) push({ area, severity: "conferir", message: `A proposta tem ${mine.length} período(s) e o orçamento, ${ref.length}. A comparação foi feita pela fração do prazo.`, basis: "Interpolação linear da curva acumulada" });
  const deviations = mine.map((m, k) => (ref ? m - referenceAt(ref, k + 1, mine.length) : null));
  const top = deviations.reduce<{ d: bigint; k: number } | null>((a, d, k) => (d !== null && d > 0n && (!a || d > a.d) ? { d, k } : a), null);
  if (top) {
    const over = top.d >= (decimalPercentToScaled(alertPp) * 10n ** 6n) / ONE;
    push({ area, severity: over ? "risco" : "informacao", message: `A proposta concentra desembolso no início: até o período ${top.k + 1}, ${br(pp(mine[top.k]))}% acumulados contra ${br(pp(mine[top.k] - top.d))}% no orçamento (+${br(pp(top.d))} p.p., cerca de ${formatBRL(Number((top.d * whole) / 10n ** 6n))} antecipados).`, basis: `Curvas acumuladas normalizadas. Alerta configurado em ${br(alertPp)} p.p., sem valor normativo.` });
  }
  return mine.map((m, k) => ({ period: k + 1, proposalPercent: pp(m), referencePercent: ref ? pp(m - deviations[k]!) : null, deviationPp: ref ? pp(deviations[k]!) : null }));
}
