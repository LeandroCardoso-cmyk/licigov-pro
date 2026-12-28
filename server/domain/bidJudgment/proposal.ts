/**
 * Proposta inicial × proposta ajustada × referência do certame, por item. Conta exata em centavos.
 * Nada aqui declara preço aceitável, inexequível ou proposta desclassificada: mostra diferenças, com o valor dos dois lados.
 */
import { formatBRL, multiplyQuantityCents, parseBRL } from "../money";
import { normalizeUnit } from "./requirementMatrix";
import { br, compareDecimal, fold, normalizeDecimal, parseDecimal, percent, PERIOD } from "./textTools";
import type { JudgmentSettings, PriceItem, Proposal } from "./types";

export type Severity = "divergencia" | "conferir" | "informacao";
export interface ProposalPoint { readonly code: string; readonly item: string; readonly severity: Severity; readonly field: string; readonly message: string }
export interface ProposalComparison {
  readonly points: readonly ProposalPoint[];
  readonly rows: readonly { readonly key: string; readonly reference: PriceItem | null; readonly initial: PriceItem | null; readonly adjusted: PriceItem | null }[];
  readonly totals: { readonly referenceCents: number | null; readonly initialCents: number | null; readonly adjustedCents: number | null; readonly finalBidCents: number | null };
}

/** "01.01", "1,1" (coluna numérica da planilha) e "1.1" são o mesmo item. */
const codeOf = (n: string): string => n.trim().toLowerCase().replace(/^item\s+/, "").replace(/[.)º°-]+$/, "").replace(/^\d+(,\d+)+$/, (x) => x.replace(/,/g, ".")).split(".").map((s) => s.replace(/^0+(?=\d)/, "")).join(".");
export const itemKey = (i: Pick<PriceItem, "lot" | "number">): string => `${(fold(i.lot).match(/\d+/)?.[0] ?? fold(i.lot)).replace(/^0+(?=\d)/, "")}/${codeOf(i.number)}`;
const nameOf = (i: Pick<PriceItem, "lot" | "number">): string => (i.lot ? `${i.lot}, item ${i.number}` : `Item ${i.number}`);
const lineTotal = (i: PriceItem): number | null => (i.quantity !== null && i.unitCents !== null ? multiplyQuantityCents(i.quantity, i.unitCents) : i.totalCents);
export const sumItems = (p: Pick<Proposal, "items">): number | null => {
  if (!p.items.length) return null; let t = 0;
  for (const i of p.items) { const v = i.totalCents ?? lineTotal(i); if (v === null) return null; t += v; }
  return t;
};

function arithmetic(p: Proposal, stage: string, tolerance: number, push: (x: Omit<ProposalPoint, "code">) => void): void {
  for (const i of p.items) {
    if (i.quantity !== null && i.unitCents !== null && i.totalCents !== null) {
      const calc = multiplyQuantityCents(i.quantity, i.unitCents), d = i.totalCents - calc;
      if (d !== 0) push({ item: nameOf(i), field: "Total do item", severity: Math.abs(d) <= tolerance ? "informacao" : "divergencia",
        message: `${stage}: ${br(i.quantity)} × ${formatBRL(i.unitCents)} = ${formatBRL(calc)}, mas consta ${formatBRL(i.totalCents)} (diferença de ${formatBRL(Math.abs(d))}${Math.abs(d) <= tolerance ? ", dentro da tolerância" : ""}).` });
    } else push({ item: nameOf(i), field: "Total do item", severity: "conferir", message: `${stage}: falta quantidade, preço unitário ou total; a conta não foi feita.` });
  }
  for (const l of p.lotTotals) {
    const items = p.items.filter((i) => itemKey({ lot: i.lot, number: "" }) === itemKey({ lot: l.lot, number: "" })), s = sumItems({ items });
    if (s === null) push({ item: l.lot, field: "Subtotal", severity: "conferir", message: `${stage}: o subtotal não pôde ser conferido.` });
    else if (Math.abs(s - l.totalCents) > tolerance) push({ item: l.lot, field: "Subtotal", severity: "divergencia", message: `${stage}: a soma dos itens é ${formatBRL(s)}, mas o subtotal declarado é ${formatBRL(l.totalCents)}.` });
  }
  const s = sumItems(p);
  if (p.declaredTotalCents !== null && s !== null && Math.abs(s - p.declaredTotalCents) > tolerance) push({ item: "Proposta", field: "Total geral", severity: "divergencia", message: `${stage}: a soma dos itens é ${formatBRL(s)}, mas o total declarado é ${formatBRL(p.declaredTotalCents)}.` });
  const seen = new Set<string>();
  for (const i of p.items) { const k = itemKey(i); if (seen.has(k)) push({ item: nameOf(i), field: "Item repetido", severity: "divergencia", message: `${stage}: o item aparece mais de uma vez.` }); seen.add(k); }
}

/** Proposta que não escreve o lote casa pelo número do item, desde que ele não se repita entre os lotes da referência. */
function withLots(x: Proposal | null, reference: Proposal | null): Proposal | null {
  if (!x || !reference || x.items.some((i) => i.lot) || !reference.items.some((i) => i.lot)) return x;
  const byNumber = new Map(reference.items.map((i) => [itemKey({ lot: "", number: i.number }), i.lot])); if (byNumber.size !== reference.items.length) return x;
  return { ...x, items: x.items.map((i) => ({ ...i, lot: byNumber.get(itemKey(i)) ?? "" })) };
}

export function compareProposal(p: { reference: Proposal | null; initial: Proposal | null; adjusted: Proposal | null; finalBidCents: number | null; settings: JudgmentSettings }): ProposalComparison {
  const raw: Omit<ProposalPoint, "code">[] = []; const push = (x: Omit<ProposalPoint, "code">) => { raw.push(x); };
  const tol = p.settings.toleranceCents, { reference } = p, initial = withLots(p.initial, reference), adjusted = withLots(p.adjusted, reference), current = adjusted ?? initial;
  if (initial) arithmetic(initial, "Proposta inicial", tol, push);
  if (adjusted) arithmetic(adjusted, "Proposta ajustada", tol, push);
  const index = (x: Proposal | null) => new Map((x?.items ?? []).map((i) => [itemKey(i), i]));
  const R = index(reference), I = index(initial), A = index(adjusted);
  const keys = [...new Set([...R.keys(), ...I.keys(), ...A.keys()])];
  const rows = keys.map((key) => ({ key, reference: R.get(key) ?? null, initial: I.get(key) ?? null, adjusted: A.get(key) ?? null }));
  for (const { reference: r, initial: i, adjusted: a } of rows) {
    const c = a ?? i;
    if (c && reference && !r) push({ item: nameOf(c), field: "Item", severity: "divergencia", message: "O item da proposta não existe na referência do certame." });
    if (i && adjusted && !a) push({ item: nameOf(i), field: "Item", severity: "divergencia", message: "O item consta na proposta inicial e não consta na ajustada." });
    if (a && initial && !i) push({ item: nameOf(a), field: "Item", severity: "divergencia", message: "O item consta na proposta ajustada e não constava na inicial." });
    if (c && r) {
      if (c.quantity === null || r.quantity === null) push({ item: nameOf(c), field: "Quantidade", severity: "conferir", message: "Quantidade ausente em um dos lados." });
      else if (compareDecimal(c.quantity, r.quantity) !== 0) push({ item: nameOf(c), field: "Quantidade", severity: "divergencia", message: `Proposta: ${br(c.quantity)}; referência: ${br(r.quantity)}.` });
      if (!c.unit || !r.unit) push({ item: nameOf(c), field: "Unidade", severity: "conferir", message: "Unidade ausente em um dos lados." });
      else if (normalizeUnit(c.unit) !== normalizeUnit(r.unit)) push({ item: nameOf(c), field: "Unidade", severity: "divergencia", message: `Proposta: ${c.unit}; referência: ${r.unit}. Confira se há conversão ou outra embalagem.` });
      if (c.unitCents !== null && r.unitCents !== null && c.unitCents > r.unitCents) push({ item: nameOf(c), field: "Preço unitário", severity: "conferir", message: `Proposta: ${formatBRL(c.unitCents)}, acima da referência de ${formatBRL(r.unitCents)}. Confira o critério de aceitabilidade do instrumento.` });
      if (fold(c.description) !== fold(r.description)) push({ item: nameOf(c), field: "Descrição", severity: "conferir", message: c.description ? "O texto da proposta não é igual ao da referência: confira a especificação." : "A proposta não traz a descrição do item." });
    }
    for (const [x, stage] of [[i, "Proposta inicial"], [a, "Proposta ajustada"]] as const) if (x && x.unitCents === 0) push({ item: nameOf(x), field: "Preço unitário", severity: "conferir", message: `${stage}: preço unitário zero. Confira se é erro ou item sem custo.` });
    if (i && a) {
      if (fold(i.description) !== fold(a.description)) push({ item: nameOf(a), field: "Descrição", severity: "conferir", message: "A descrição mudou da proposta inicial para a ajustada. Compare as duas." });
      if (i.unit && a.unit && normalizeUnit(i.unit) !== normalizeUnit(a.unit)) push({ item: nameOf(a), field: "Unidade", severity: "divergencia", message: `Inicial: ${i.unit}; ajustada: ${a.unit}.` });
      for (const [field, x, y] of [["Marca", i.brand, a.brand], ["Modelo", i.model, a.model]] as const) {
        if (fold(x) !== fold(y)) push({ item: nameOf(a), field, severity: x && y ? "divergencia" : "conferir", message: `Inicial: ${x || "não informado"}; ajustada: ${y || "não informado"}.` });
      }
      if (i.unitCents !== null && a.unitCents !== null && a.unitCents > i.unitCents) push({ item: nameOf(a), field: "Preço unitário", severity: "divergencia", message: `O preço unitário subiu de ${formatBRL(i.unitCents)} para ${formatBRL(a.unitCents)} na proposta ajustada.` });
      if (i.quantity !== null && a.quantity !== null && compareDecimal(i.quantity, a.quantity) !== 0) push({ item: nameOf(a), field: "Quantidade", severity: "divergencia", message: `Inicial: ${br(i.quantity)}; ajustada: ${br(a.quantity)}.` });
    }
  }
  if (reference && current) for (const { reference: r, initial: i, adjusted: a } of rows) if (r && !i && !a) push({ item: nameOf(r), field: "Item", severity: "conferir", message: "Item da referência sem proposta deste licitante. Confira se ele disputa este lote ou item." });
  const cs = current ? current.declaredTotalCents ?? sumItems(current) : null;
  if (p.finalBidCents !== null && adjusted && cs !== null && cs > p.finalBidCents + tol) push({ item: "Proposta", field: "Lance final", severity: "divergencia", message: `A proposta ajustada totaliza ${formatBRL(cs)}, acima do lance final declarado de ${formatBRL(p.finalBidCents)}.` });
  if (p.finalBidCents !== null && !adjusted && cs !== null && cs > p.finalBidCents + tol) push({ item: "Proposta", field: "Lance final", severity: "conferir", message: `A proposta inicial é de ${formatBRL(cs)} e o lance final declarado, de ${formatBRL(p.finalBidCents)}. Falta a proposta ajustada ao lance.` });
  if (current) terms(current, reference, p.settings, push);
  if (initial && adjusted) changedTerms(initial, adjusted, push);
  return {
    points: raw.map((x, n) => ({ ...x, code: `V-${String(n + 1).padStart(2, "0")}` })), rows,
    totals: { referenceCents: reference ? sumItems(reference) : null, initialCents: initial ? sumItems(initial) : null, adjustedCents: adjusted ? sumItems(adjusted) : null, finalBidCents: p.finalBidCents },
  };
}

function terms(c: Proposal, r: Proposal | null, s: JudgmentSettings, push: (x: Omit<ProposalPoint, "code">) => void): void {
  const at = "Condições", digits = (x: string) => (x.match(/\d+/g) ?? []).map((d) => d.replace(/^0+(?=\d)/, "")).join("/");
  if (s.noticeNumber && c.terms.processNumber && digits(c.terms.processNumber) !== digits(s.noticeNumber)) push({ item: at, field: "Número do certame", severity: "divergencia", message: `A proposta cita ${c.terms.processNumber}; o certame é ${s.noticeNumber}.` });
  if (!r) return;
  const cmp = (field: string, mine: number | null, ref: number | null, unit: string, worse: "maior" | "menor") => {
    if (ref === null) return;
    if (mine === null) push({ item: at, field, severity: "conferir", message: `A referência pede ${ref} ${unit}; a proposta não informa.` });
    else if (worse === "maior" ? mine > ref : mine < ref) push({ item: at, field, severity: "divergencia", message: `Proposta: ${mine} ${unit}; referência: ${ref} ${unit}.` });
  };
  cmp("Prazo de entrega", c.terms.deliveryDays, r.terms.deliveryDays, "dias", "maior");
  cmp("Garantia", c.terms.warrantyMonths, r.terms.warrantyMonths, "meses", "menor");
  cmp("Validade da proposta", c.terms.validityDays, r.terms.validityDays, "dias", "menor");
  if (r.terms.packaging && fold(r.terms.packaging) !== fold(c.terms.packaging)) push({ item: at, field: "Embalagem", severity: "conferir", message: `Referência: ${r.terms.packaging}; proposta: ${c.terms.packaging || "não informada"}.` });
}

/** Condição que mudou da inicial para a ajustada aparece sempre, mesmo sem referência do certame. */
function changedTerms(i: Proposal, a: Proposal, push: (x: Omit<ProposalPoint, "code">) => void): void {
  const show = (v: number | string | null, unit: string) => (v === null || v === "" ? "não informado" : `${v}${unit}`);
  for (const [field, x, y, unit] of [["Prazo de entrega", i.terms.deliveryDays, a.terms.deliveryDays, " dias"], ["Garantia", i.terms.warrantyMonths, a.terms.warrantyMonths, " meses"], ["Validade da proposta", i.terms.validityDays, a.terms.validityDays, " dias"], ["Embalagem", i.terms.packaging, a.terms.packaging, ""]] as const) {
    if (typeof x === "string" ? fold(x) !== fold(String(y)) : x !== y) push({ item: "Condições", field, severity: x === null || x === "" || y === null || y === "" ? "conferir" : "divergencia", message: `Inicial: ${show(x, unit)}; ajustada: ${show(y, unit)}.` });
  }
}

// ─── Leitura de tabela (planilha ou texto colado) ────────────────────────────

type Cell = string | number | boolean | Date | null | undefined;
const HEADERS: readonly { readonly field: "number" | "lot" | "description" | "unit" | "quantity" | "costCents" | "unitCents" | "totalCents" | "brand" | "model"; readonly re: RegExp }[] = [
  { field: "lot", re: /^(lote|grupo)\b/ }, { field: "number", re: /^(item|no|n|cod(igo)?|ordem)\b\.?/ }, { field: "description", re: /descricao|especificacao|objeto|servico|produto/ },
  { field: "costCents", re: /custo[^a-z]*(unit|unitario)|(unit|unitario)[^a-z]*(sem|s\/)[^a-z]*bdi/ },
  { field: "unitCents", re: /(preco|valor|vlr|custo)[^a-z]*(unit|unitario)|^(unitario|p\.? ?unit)/ }, { field: "totalCents", re: /(preco|valor|vlr|custo)[^a-z]*total|^total/ },
  { field: "unit", re: /^(un|und|unid|unidade|medida)\b/ }, { field: "quantity", re: /^(qtd|qtde|quant|quantidade)/ }, { field: "brand", re: /^marca/ }, { field: "model", re: /^modelo/ },
];
const cellText = (c: Cell): string => (c === null || c === undefined ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : String(c).trim());
const cellDecimal = (c: Cell): string | null => (typeof c === "number" ? (Number.isFinite(c) && c >= 0 && c < 1e15 ? normalizeDecimal(c.toFixed(8)) : null) : parseDecimal(cellText(c)));
const cellCents = (c: Cell): number | null => {
  if (typeof c === "number") { if (!Number.isFinite(c) || c < 0 || c > 1e13) return null; return multiplyQuantityCents(c, 100); }
  const t = cellText(c); return t ? parseBRL(t) : null;
};

/** Linha da planilha com o que a proposta por item não guarda: custo sem BDI e se é etapa (subtotal). */
export interface SheetLine { readonly code: string; readonly description: string; readonly unit: string; readonly quantity: string | null; readonly costCents: number | null; readonly priceCents: number | null; readonly totalCents: number | null; readonly isGroup: boolean }
export interface ItemTable { items: PriceItem[]; lines: SheetLine[]; lotTotals: Proposal["lotTotals"]; declaredTotalCents: number | null; notes: string[] }
/** Linhas de itens de uma matriz de células. Sem cabeçalho reconhecido ⇒ nenhuma linha (nunca adivinha coluna). */
export function readItemTable(rows: readonly (readonly Cell[])[]): ItemTable {
  const notes: string[] = []; type Columns = Partial<Record<(typeof HEADERS)[number]["field"], number>>; let columns: Columns = {}, start = -1;
  const headerOf = (row: readonly Cell[]): Columns | null => {
    const found: Columns = {};
    row.forEach((c, k) => { const f = fold(cellText(c)); const h = f && HEADERS.find((x) => x.re.test(f) && found[x.field] === undefined); if (h) found[h.field] = k; });
    // Só há coluna de custo: ela é o preço da tabela.
    if (found.costCents !== undefined && found.unitCents === undefined) { found.unitCents = found.costCents; delete found.costCents; }
    return found.description !== undefined && (found.unitCents !== undefined || found.totalCents !== undefined) ? found : null;
  };
  /** Etapa por linha e período por coluna, sem quantidade nem preço unitário. */
  const isSchedule = (row: readonly Cell[], found = headerOf(row)): boolean => found?.quantity === undefined && found?.unitCents === undefined && row.filter((c) => PERIOD.test(fold(cellText(c)))).length >= 2;
  const tabOf = (row: readonly Cell[]): string | null => /^aba: (.*)$/.exec(fold(row.map(cellText).join(" ")))?.[1] ?? null;
  for (let r = 0; r < Math.min(rows.length, 60) && start < 0; r++) { const found = headerOf(rows[r]); if (found && !isSchedule(rows[r], found)) { columns = found; start = r + 1; } }
  if (start < 0) return { items: [], lines: [], lotTotals: [], declaredTotalCents: null, notes: ["Não foi encontrada a linha de cabeçalho com descrição e preço."] };
  const at = (row: readonly Cell[], f: keyof typeof columns): Cell => (columns[f] === undefined ? null : row[columns[f]!]);
  const items: PriceItem[] = [], costs: (number | null)[] = [], lotTotals: Proposal["lotTotals"] = [], /** Quantos itens já haviam sido lidos em cada subtotal. */ marks: number[] = []; let lot = "", declaredTotalCents: number | null = null, skipped = 0, inexact = 0, discount = false, schedule = false, scheduled = 0, lostTotal = false, tab = rows.slice(0, start).map(tabOf).filter((x) => x !== null).at(-1) ?? "";
  /** Linha com descrição, quantidade e preço cuja conta fecha: é item, mesmo depois de um cronograma. */
  const itemLike = (row: readonly Cell[]): boolean => { const q = cellDecimal(at(row, "quantity")), u = cellCents(at(row, "unitCents")), t = cellCents(at(row, "totalCents")); if (!/\p{L}/u.test(cellText(at(row, "description"))) || !q || u === null || t === null || t === 0) return false; return Math.abs((multiplyQuantityCents(Number(q), u) ?? -1e15) - t) <= Math.max(1, t / 100); };
  for (const row of rows.slice(start)) {
    const joined = fold(row.map(cellText).join(" ")); if (!joined) continue;
    // Cronograma no mesmo arquivo não é lista de itens: fica de fora até outra aba ou outro cabeçalho de itens.
    const nextTab = tabOf(row), head = headerOf(row);
    if (isSchedule(row, head)) schedule = true; else if ((nextTab !== null && nextTab !== tab) || (head && Object.keys(head).length >= 3 && !row.some((c) => PERIOD.test(fold(cellText(c))))) || itemLike(row)) schedule = false;
    if (nextTab !== null) tab = nextTab;
    if (schedule) {
      scheduled++;
      // Depois do cronograma, o total só é o da proposta quando fecha com os itens; senão, uma pessoa confere.
      if (/^(total geral|valor (total|global))\b/.test(joined)) { const last = [...row].reverse().map(cellCents).find((v) => v !== null) ?? null, sum = items.reduce((a, i) => a + (i.totalCents ?? 0), 0); if (last !== null && declaredTotalCents === null) { if (Math.abs(last - sum) <= items.length) declaredTotalCents = last; else lostTotal = true; } }
      continue;
    }
    const total = cellCents(at(row, "totalCents"));
    const header = /^(lote|grupo)\s*(?:n[o.]*\s*)?(\d+)/.exec(joined);
    if (/^(sub ?total|total)|\b(sub ?total|total geral|valor global|(soma|valor) d[ao] (etapa|fase|meta|grupo))\b/.test(joined) && cellText(at(row, "quantity")) === "") {
      const last = [...row].reverse().map(cellCents).find((v) => v !== null) ?? null;
      if (last !== null) { if (/sub ?total|(total|soma|valor) d[aoe] (lote|etapa|fase|meta|grupo)/.test(joined)) { lotTotals.push({ lot, totalCents: last }); marks.push(items.length); } else declaredTotalCents = last; }
      continue;
    }
    // Desconto não soma: sem saber como ele entra na conta, o total declarado deixa de ser conferido.
    if (/^(\W|\d)*desconto\b/.test(joined) && cellText(at(row, "quantity")) === "") { discount = true; continue; }
    if (header && cellText(at(row, "quantity")) === "" && total === null) { lot = `Lote ${header[2]}`; continue; }
    const description = cellText(at(row, "description")), unitCents = cellCents(at(row, "unitCents"));
    if (!description || (unitCents === null && total === null)) { skipped++; continue; }
    const own = cellText(at(row, "lot"));
    // Preço com mais de duas casas (ou número ambíguo) não vira valor em silêncio.
    if (["unitCents", "totalCents"].some((f) => { const c = at(row, f as "unitCents"); return typeof c === "number" ? Math.abs(c * 100 - Math.round(c * 100)) > 1e-6 : /\d,\d{3,}$/.test(cellText(c)); })) inexact++;
    costs.push(cellCents(at(row, "costCents")));
    items.push({
      number: (cellText(at(row, "number")) || String(items.length + 1)).slice(0, 20), lot: (own ? (/^\d+$/.test(own) ? `Lote ${own}` : own) : lot).slice(0, 40), description: description.slice(0, 2000),
      unit: cellText(at(row, "unit")).slice(0, 20), quantity: cellDecimal(at(row, "quantity")), unitCents, totalCents: total, brand: cellText(at(row, "brand")).slice(0, 160), model: cellText(at(row, "model")).slice(0, 160),
    });
    if (items.length >= 3000) { notes.push("A tabela passa de 3.000 itens: só os primeiros foram lidos."); break; }
  }
  if (columns.number === undefined) notes.push("A tabela não tem coluna de item: foi usada a ordem das linhas.");
  if (scheduled) notes.push(`O cronograma que está no mesmo arquivo não entrou na lista de itens (${scheduled} linha(s)). Confira se nenhum item ou total ficou entre elas.`);
  if (lostTotal) notes.push("Há um total depois do cronograma que não fecha com os itens lidos: confira o total declarado no original.");
  if (skipped) notes.push(`${skipped} linha(s) sem descrição ou sem preço foram ignoradas.`);
  if (inexact) notes.push(`${inexact} linha(s) têm preço com mais de duas casas decimais: o valor foi arredondado ou não foi lido. Confira no original.`);
  // Etapa encabeça outras linhas ("1" ou "1.0" com "1.1"). É subtotal quando não tem quantidade ou quando seu valor é a soma das filhas.
  // A planilha eletrônica entrega a coluna numérica como 1,1.
  const code = (i: PriceItem) => `${i.lot}|${i.number.trim().replace(/^\d+(,\d+)+$/, (n) => n.replace(/,/g, ".")).replace(/\.$/, "").replace(/(\.0+)+$/, "").split(".").map((s) => s.replace(/^0+(?=\d)/, "")).join(".")}`;
  const codes = items.map(code), below = codes.map((c) => codes.flatMap((d, j) => (d.startsWith(`${c}.`) ? [j] : []))), leaves = below.map((xs) => xs.filter((j) => !below[j].length));
  const sums = leaves.map((xs) => { let t = 0; for (const j of xs) { const v = items[j].totalCents; if (v === null) return null; t += v; } return t; });
  /** Etapa sem código que ligue às filhas ("I", "Etapa 1"): sem quantidade nem unitário, com valor igual à soma das linhas até a próxima etapa. */
  const named = (i: PriceItem) => /^([ivxlc]+|(etapa|meta|fase|grupo)\b.*)\.?$/i.test(i.number.trim());
  const heads = (i: PriceItem) => i.totalCents !== null && ((i.quantity === null && i.unitCents === null) || (named(i) && (i.quantity === null || i.quantity === "1")));
  const sumsNext = (k: number): boolean => { let t = 0, n = 0; for (let j = k + 1; j < items.length && !heads(items[j]); j++) { const v = items[j].totalCents; if (v === null) return false; t += v; n++; } return n > 0 && Math.abs(t - items[k].totalCents!) <= n; };
  const isGroup = items.map((i, k) => (heads(i) && sumsNext(k)) || (below[k].length > 0 && (i.quantity === null || (i.totalCents !== null && sums[k] !== null && Math.abs(i.totalCents - sums[k]!) <= leaves[k].length))));
  const unsure = items.filter((_, k) => !isGroup[k] && (below[k].length > 0 || heads(items[k]))).map((i) => i.number);
  if (unsure.length) notes.push(`A(s) linha(s) ${unsure.slice(0, 10).join(", ")} parece(m) etapa, mas o valor não é a soma das linhas abaixo: entraram como item. Confira.`);
  const lines = items.map((i, k) => ({ code: (i.lot ? `${i.lot} ${i.number}` : i.number).slice(0, 30), description: i.description.slice(0, 600), unit: i.unit, quantity: i.quantity, costCents: costs[k], priceCents: i.unitCents, totalCents: i.totalCents, isGroup: isGroup[k] }));
  if (isGroup.some(Boolean)) notes.push(`${isGroup.filter(Boolean).length} linha(s) de etapa foram tratadas como subtotal, não como item: ${items.filter((_, k) => isGroup[k]).slice(0, 10).map((i) => i.number).join(", ")}. Confira se alguma é item de verdade.`);
  if (discount) { notes.push("Há linha de desconto: ela não entrou como item e o total declarado não foi conferido pela soma."); declaredTotalCents = null; }
  // Vários subtotais (ou um com linhas depois dele, como o BDI) sem lote são por etapa: cada um cobre só as linhas desde o anterior.
  const perStage = lotTotals.map((t, n) => ({ t, n })).filter(({ t, n }) => lotTotals.filter((x) => x.lot === t.lot).length > 1 || items.slice(marks[n]).some((i) => i.lot === t.lot));
  for (const { t, n } of perStage) {
    const from = n ? marks[n - 1] : 0, own = items.slice(from, marks[n]).filter((_, k) => !isGroup[from + k]), sum = own.reduce((a, i) => a + (i.totalCents ?? 0), 0);
    if (Math.abs(sum - t.totalCents) > own.length) notes.push(`O subtotal de ${formatBRL(t.totalCents)} não fecha com as linhas acima dele, que somam ${formatBRL(sum)}. Confira.`);
  }
  const single = lotTotals.filter((t) => !perStage.some((x) => x.t === t));
  return { items: items.filter((_, k) => !isGroup[k]), lines, lotTotals: single, declaredTotalCents, notes };
}

/** Uma linha de texto em células: tabulação, barra, ponto e vírgula (CSV brasileiro, com ou sem aspas) ou colunas espaçadas. */
export function splitRow(l: string): string[] {
  if (l.includes("\t")) return l.split("\t").map((s) => s.trim());
  if (l.includes("|")) return l.replace(/^\s*\||\|\s*$/g, "").split("|").map((s) => s.trim());
  if (l.includes(";")) return [...l.matchAll(/(?:^|;)\s*(?:"((?:[^"]|"")*)"|([^;]*))/g)].map((m) => (m[1] !== undefined ? m[1].replace(/""/g, "\"") : m[2] ?? "").trim());
  return l.split(/\s{2,}/).map((s) => s.trim());
}
export const readPastedTable = (textValue: string): ItemTable => readItemTable(textValue.split(/\r?\n/).filter((l) => l.trim()).map(splitRow));
export const shareOf = (part: number, whole: number): string | null => percent(BigInt(part), BigInt(whole));
