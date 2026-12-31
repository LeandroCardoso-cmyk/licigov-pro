/**
 * BDI, encargos, data-base, regime, cronograma e condições da proposta escritos nos arquivos já lidos. Só lê valor com rótulo;
 * não calcula, não completa e não converte percentual em dinheiro. O que não está escrito continua em branco.
 */
import { parseBRL } from "../money";
import { BDI_PARTS, computeBdi, type BdiParts, type EngineeringInput } from "./engineering";
import { deliveryBelonging, percentBelonging, type ContextLine } from "./factContext";
import { noticeNumbers, sameNumber } from "./noticeSuggestions";
import { splitRow } from "./proposal";
import { factOf, optionAt, type FactOption, type SourcedFact } from "./sourcedFact";
import { compareDecimal, evidenceAt, fold, foldKeep, MONTHS, parseDecimal, PERIOD, toScaled } from "./textTools";
import { hasText, type Evidence, type PageText } from "./types";

export interface ScheduleReading { readonly rows: NonNullable<EngineeringInput["schedule"]>["rows"]; readonly source: Evidence; readonly notes: readonly string[]; readonly sure: boolean }
export interface SheetFacts {
  readonly bdiPercent?: SourcedFact<string>; readonly chargesHourPercent?: SourcedFact<string>; readonly chargesMonthPercent?: SourcedFact<string>;
  readonly priceBase?: SourcedFact<string>; readonly taxRegime?: SourcedFact<"desonerado" | "nao_desonerado">;
  readonly bdiParts?: { readonly value: BdiParts; readonly source: Evidence }; readonly schedule?: ScheduleReading; readonly notes: readonly string[];
}

interface Line { readonly page: PageText; readonly at: number; readonly raw: string; /** Mesmo comprimento de `raw`. */ readonly f: string; readonly cells: string[] }
function linesOf(pages: readonly PageText[]): Line[] {
  const out: Line[] = [];
  for (const page of pages.filter(hasText)) { let at = 0; for (const raw of page.text.split("\n")) { if (raw.trim()) out.push({ page, at, raw, f: foldKeep(raw), cells: splitRow(raw) }); at += raw.length + 1; } }
  return out;
}

const NUM = "(\\d{1,3}(?:[.,]\\d{1,4})?)(?![\\d/])";
const signs = (f: string): number => (f.match(/\d\s*%/g) ?? []).length;
/** Percentual com rótulo na mesma linha. Célula sem "%" e com valor até 1 é provável fração do Excel: pede conferência. */
function percentAfter(l: Line, label: RegExp, reject: RegExp | null = null): FactOption<string>[] {
  const re = new RegExp(`(?:${label.source})([^\\d\\n]{0,45})${NUM}\\s*(%)?`, "g");
  return [...l.f.matchAll(re)].flatMap((m) => {
    const [gap, digits, sign] = m.slice(-3), value = parseDecimal(digits.replace(/^(\d+)\.(\d{1,4})$/, "$1,$2")), context = l.f.slice(Math.max(0, m.index - 12), m.index + m[0].length); if (!value || compareDecimal(value, "0") <= 0 || compareDecimal(value, "400") > 0 || reject?.test(context) || /r\$|custo|preco|valor/.test(gap)) return [];
    const own = l.cells.some((c) => c.replace(/\s*%$/, "") === digits); if (!sign && !gap.includes("%") && !own) return [];
    if (!sign && compareDecimal(value, "1") <= 0) return [optionAt(percentOf(value), l.page, l.at + m.index, m[0].length, `A célula traz ${digits}: foi lida como ${percentOf(value).replace(".", ",")}%. Confira.`)];
    return [optionAt(value, l.page, l.at + m.index, m[0].length)];
  });
}
/** 0.2534 ⇒ 25.34, sem ponto flutuante. */
const percentOf = (fraction: string): string => { const n = toScaled(fraction) * 100n, i = n / 10n ** 8n, d = String(n % 10n ** 8n).padStart(8, "0").replace(/0+$/, ""); return d ? `${i}.${d}` : String(i); };

const TABLES = /\b(sinapi|sicro|orse|cdhu|seinfra|seil|der)\b/, MONTH = new RegExp(`(?<![\\d/])(0?[1-9]|1[0-2])/(20\\d{2})(?!\\d)|\\b(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")})(?:/| de | )(20\\d{2})\\b`);
function priceBases(l: Line): FactOption<string>[] {
  const table = TABLES.exec(l.f), label = /data[- ]?base|(mes|data) de referencia|referencia de precos?/.exec(l.f); if (!table && !label) return [];
  const from = table?.index ?? label!.index, window = l.f.slice(from, from + 80), m = MONTH.exec(window); if (!m) return [];
  const month = m[1] ? m[1].padStart(2, "0") : String(MONTHS.findIndex((x) => x.startsWith(m[3].slice(0, 3))) + 1).padStart(2, "0"), year = m[2] ?? m[4];
  return [optionAt(`${table ? `${table[1].toUpperCase()} ` : ""}${month}/${year}`, l.page, l.at + from, m.index + m[0].length)];
}
function regimes(l: Line): FactOption<"desonerado" | "nao_desonerado">[] {
  // Linha de item com a palavra na descrição não diz o regime da planilha.
  if (l.cells.filter(Boolean).length > 3 || !/regime|encargos|contribuicao|sinapi|orcament|planilha|folha|preco/.test(l.f)) return [];
  const no = /nao[- ]desonerad[oa]|sem desoneracao|\bonerad[oa]/.exec(l.f), yes = /(?<!nao[- ])\bdesonerad[oa]|com desoneracao/.exec(l.f);
  return [...(no ? [optionAt("nao_desonerado" as const, l.page, l.at + no.index, no[0].length)] : []), ...(yes ? [optionAt("desonerado" as const, l.page, l.at + yes.index, yes[0].length)] : [])];
}

/** Rótulo inteiro da célula ou da linha: qualquer palavra a mais ("lucro", "grupo A", "limitado a") pede conferência. */
const BDI_LABEL = /^(taxa de |percentual de |percentual do )?(bonificacao e despesas indiretas|beneficios? e despesas indiretas)?[ (-]*(b\.?d\.?i\.?)?\)?( (adotad[oa]|aplicad[oa]|declarad[oa]|propost[oa]|total|geral|utilizado|do orcamento|da proposta))?( \(?%\)?)?$/, CHARGE_LABEL = (who: string) => new RegExp(`^((encargos|leis) sociais)?[\\s,:(/-]*((sobre|da|de) (a )?mao de obra )?${who}s?\\)?( \\(?%\\)?)?$`);
/** Texto antes do número, sem pontuação solta. */
const labelOf = (l: Line): string => fold(l.f.replace(/\d{1,3}(?:[.,]\d{1,4})?\s*%?.*$/, "")).replace(/[|:=;.\s-]+$/, "").replace(/\s*\|\s*/g, " ").trim();
/** "Horista 113,50% | Mensalista 70,20%": cada número tem o próprio rótulo. */
const PAIR = /^\W*(encargos sociais\W+)?horistas?[\s:|=(%)-]*\d{1,3}([.,]\d{1,4})?\s*%[\s|;,/e-]*mensalistas?[\s:|=(%)-]*\d{1,3}([.,]\d{1,4})?\s*%\W*$/;
const checked = (l: Line, o: FactOption<string>, label: RegExp, note: string): FactOption<string> => (o.doubt || (label.test(labelOf(l)) && signs(l.f) <= 1) || PAIR.test(l.f) ? o : { ...o, doubt: note });

const PART_LABEL: Readonly<Record<keyof BdiParts, RegExp>> = { ac: /^administracao central/, s: /^seguros?$/, r: /^riscos?/, g: /^garantias?$/, df: /^(despesas?|encargos?|custos?) financeir/, l: /^lucro/, t: /^(tributos|impostos)/ };
/** As sete parcelas, só quando todas estão escritas uma vez e a fórmula reproduz o BDI declarado no mesmo arquivo. */
function readParts(lines: readonly Line[], declared: string | undefined): SheetFacts["bdiParts"] {
  if (!declared) return undefined; const cells: Partial<Record<keyof BdiParts, { text: string; line: Line }>> = {};
  for (const l of lines) for (const k of BDI_PARTS) {
    const at = l.cells.findIndex((c) => PART_LABEL[k].test(fold(c).replace(/\s*\([^)]*\)$/, ""))); if (at < 0) continue;
    const value = l.cells.slice(at + 1).find((c) => /^\d{1,3}([.,]\d+)?\s*%?$/.test(c)); if (value === undefined) continue; if (cells[k]) return undefined; cells[k] = { text: value, line: l };
  }
  if (BDI_PARTS.some((k) => !cells[k])) return undefined;
  const plain = Object.fromEntries(BDI_PARTS.map((k) => [k, parseDecimal(cells[k]!.text.replace(/\s*%$/, "").replace(/^(\d+)\.(\d+)$/, "$1,$2")) ?? ""])) as BdiParts; if (Object.values(plain).some((v) => !v)) return undefined;
  const signed = BDI_PARTS.some((k) => cells[k]!.text.includes("%")), first = cells.ac!.line, close = (p: BdiParts) => { const c = computeBdi(p); if (c === null || c.startsWith("-")) return false; const d = toScaled(c) - toScaled(declared); return (d < 0n ? -d : d) <= toScaled("0.05"); };
  const fraction = Object.fromEntries(BDI_PARTS.map((k) => [k, percentOf(plain[k])])) as BdiParts, value = close(plain) ? plain : !signed && close(fraction) ? fraction : null;
  return value ? { value, source: evidenceAt(first.page, first.at, first.raw.length, 0) } : undefined;
}

const amount = (c: string): number | null => (c === "" || /^[-–—]$/.test(c) ? 0 : /%/.test(c) ? null : parseBRL(c));
/** Só o rótulo de total, sem nome de etapa junto: "Total de drenagem" pode ser etapa ou subtotal e quem diz é uma pessoa. */
const TOTAL_ROW = /^(sub ?|valor |custo |preco |valores )?(tota(l|is)|globa(l|is)|parcia(l|is)|simples)( (geral|global|simples|parcial|mensal|do mes|da obra|do periodo|do orcamento|do cronograma|com bdi|sem bdi|r\$|\(?r\$\)?))*\W*$|^(valor |total )?(do |de )?(desembolso|faturamento)( (mensal|do mes|total))?\W*$/;
/** Cronograma: uma etapa por linha e um período por coluna, em dinheiro. Tabela em percentual é avisada, nunca convertida. */
export function readScheduleTable(pages: readonly PageText[]): ScheduleReading | null {
  const lines = linesOf(pages); let tried = 0; for (let i = 0; i < lines.length && tried < 40; i++) {
    const heads = lines[i].cells.map((c) => fold(c)), cols = heads.flatMap((h, k) => (PERIOD.test(h) ? [k] : [])); if (cols.length < 2 && !(cols.length === 1 && /mes/.test(heads[cols[0]]))) continue; tried++;
    const totalAt = heads.findIndex((h) => /^(valor )?total/.test(h)), rows: { name: string; code: string; values: number[] }[] = [], notes: string[] = []; let percent = 0, unread = 0, unmatched = 0, split = false, declared: number[] | null = null;
    for (const l of lines.slice(i + 1)) {
      if (l.page.documentId !== lines[i].page.documentId || /^aba: /.test(l.f)) break; const heading = l.cells.map((c) => fold(c)); const periods = heading.filter((h) => PERIOD.test(h));
      if (periods.length > 1 || (periods.length === 1 && cols.length > 1 && heading.length <= 3)) { if (periods.join() === cols.map((k) => heads[k]).join()) continue; split = true; break; }
      const name = [...l.cells.slice(0, cols[0])].reverse().find((c) => /\p{L}{2,}/u.test(c)) ?? "", raw = cols.map((k) => l.cells[k] ?? ""), values = raw.map(amount);
      if (/acumulad|percentual|^\s*%/.test(l.f)) continue;
      if (raw.some((c) => /%/.test(c))) { percent++; continue; } if (raw.every((c) => c === "")) continue;
      if (TOTAL_ROW.test(fold(name))) { if (!/^sub/.test(fold(name)) && values.every((v) => v !== null)) declared = values as number[]; continue; }
      if (!name || values.some((v) => v === null)) { unread++; continue; }
      const total = totalAt >= 0 && l.cells[totalAt] ? amount(l.cells[totalAt]) : null; if (total !== null && Math.abs(total - (values as number[]).reduce((a, v) => a + v, 0)) > cols.length) unmatched++;
      rows.push({ name: name.slice(0, 200), code: l.cells.find((c) => /^\d{1,3}(\.\d{1,3})*\.?$/.test(c))?.replace(/\.$/, "").replace(/(\.0+)+$/, "") ?? "", values: values as number[] }); if (rows.length === 300) break;
    }
    if (split) return { rows: [], source: evidenceAt(lines[i].page, lines[i].at, lines[i].raw.length, 0), notes: ["O cronograma está dividido em mais de um bloco de meses e não foi montado sozinho. Informe os valores de cada mês."], sure: false };
    // Etapa que é a soma das subetapas entra uma vez só; se a soma não fecha, uma pessoa confere.
    const sumOf = (xs: readonly { values: number[] }[]) => cols.map((_, k) => xs.reduce((a, r) => a + r.values[k], 0)), equal = (a: readonly number[], b: readonly number[], n: number) => a.every((v, k) => Math.abs(v - b[k]) <= n); let nested = rows.some((r) => /^(sub ?)?total\b/.test(fold(r.name))) || rows.some((r, k) => rows.some((_, n) => n >= k + 2 && n <= k + 40 && !rows[k + 1].code.includes(".") && equal(r.values, sumOf(rows.slice(k + 1, n + 1)), n - k)));
    for (const row of rows.filter((r) => r.code && rows.some((o) => o.code.startsWith(`${r.code}.`)))) { const leaves = rows.filter((o) => o.code.startsWith(`${row.code}.`) && !rows.some((x) => x.code.startsWith(`${o.code}.`))); if (equal(row.values, sumOf(leaves), leaves.length)) rows.splice(rows.indexOf(row), 1); else nested = true; }
    for (const row of rows.filter((_, k) => rows.length > 2 && (k === 0 || k === rows.length - 1))) { const rest = rows.filter((o) => o !== row); if (rest.length > 1 && equal(row.values, sumOf(rest), rest.length)) { rows.splice(rows.indexOf(row), 1); notes.push(`A linha “${row.name.slice(0, 60)}” é a soma das outras e não entrou como etapa.`); } }
    if (nested) notes.push("Há subtotal ou etapa com subetapas cuja soma não fecha: confira se algum valor está contado duas vezes.");
    // Fração de planilha (0,25 + 0,75) ou soma 100 em toda etapa é percentual sem o sinal.
    const fractional = rows.length > 0 && rows.every((r) => { const s = r.values.reduce((a, v) => a + v, 0); return s === 100 || s === 10_000; });
    if (!rows.length || fractional) { if (percent || fractional) return { rows: [], source: evidenceAt(lines[i].page, lines[i].at, lines[i].raw.length, 0), notes: ["O cronograma está em percentual e não foi convertido em valores. Informe os valores de cada mês."], sure: false }; continue; }
    if (percent) notes.push(`${percent} linha(s) em percentual ficaram de fora: valem as linhas em reais.`);
    if (unread) notes.push(`${unread} linha(s) do cronograma não foram entendidas. Confira se falta etapa.`);
    if (unmatched) notes.push(`${unmatched} etapa(s) têm total diferente da soma dos meses. Confira no original.`);
    if (declared && declared.some((d, k) => Math.abs(d - rows.reduce((a, r) => a + r.values[k], 0)) > rows.length)) notes.push("O total declarado de algum mês não é a soma das etapas lidas. Confira se há subtotal entre elas.");
    if (lines[i].page.state === "ocr") notes.push("Texto lido da imagem: confira cada valor no original.");
    return { rows: rows.map(({ name, values }) => ({ name, values })), source: evidenceAt(lines[i].page, lines[i].at, lines[i].raw.length, 0), notes, sure: !unread && !unmatched && !nested && notes.every((n) => n.includes("em percentual")) };
  }
  return null;
}

const OTHER_CHARGE = "Pode ser só um grupo dos encargos, ou outro percentual da linha: confira se é o total.";
const UNCLEAR_OWNER = "O texto em volta fala em referência ou limite: confira se o percentual é o desta planilha.";
/** `groups`: páginas por tipo de arquivo, do mais próprio para o menos próprio. Valores diferentes entre eles viram opção. `ofBidder`: arquivos de um licitante, em que número da Administração é só referência. */
export function readSheetFacts(groups: readonly (readonly PageText[])[], ofBidder = true): SheetFacts {
  const lines = groups.flatMap(linesOf), notes: string[] = [], near = (i: number) => lines.slice(Math.max(0, i - 3), i + 1).filter((l) => l.page.documentId === lines[i].page.documentId).some((l) => /encargos|leis sociais/.test(l.f));
  // Percentual que está sob título de terceiro fica de fora; se não dá para dizer de quem é, vira opção com aviso.
  const context: ContextLine[] = lines.map((l) => ({ f: l.f, cells: l.cells, documentId: l.page.documentId })); let referential = 0;
  const owned = (i: number, found: FactOption<string>[]): FactOption<string>[] => found.flatMap((o) => {
    const digits = lines[i].cells.map((c) => c.replace(/\s*%$/, "")).find((c) => parseDecimal(c.replace(/^(\d+)\.(\d{1,4})$/, "$1,$2")) === o.value) ?? "", whose = percentBelonging(context, i, digits, ofBidder, fold);
    if (whose === "alheio") { referential++; return []; } return [whose === "duvida" ? { ...o, doubt: o.doubt || UNCLEAR_OWNER } : o];
  });
  const bdiPercent = factOf(lines.flatMap((l, i) => owned(i, percentAfter(l, /(?<!com |sem |c\/ ?|s\/ ?)\bb\.?d\.?i\b\.?/, /parcela/)).map((o) => (/diferenciad|equipament|fornecimento|material/.test(l.f) ? { ...o, doubt: o.doubt || "Parece BDI diferenciado, só para parte dos itens." } : checked(l, o, BDI_LABEL, "O texto em volta fala de outra coisa além do BDI total: confira se é ele.")))));
  // Planilha que abre os encargos em grupos: "Horista" dentro de um grupo é só a parcela dele.
  const grouped = (i: number) => lines.slice(Math.max(0, i - 8), i).some((x) => x.page.documentId === lines[i].page.documentId && /\bgrupo [a-e]\b/.test(x.f)) && !/total|encargos sociais/.test(lines[i].f), part = (o: FactOption<string>, i: number) => (!o.doubt && grouped(i) ? { ...o, doubt: OTHER_CHARGE } : o);
  const chargesHourPercent = factOf(lines.flatMap((l, i) => (near(i) ? owned(i, percentAfter(l, /\bhoristas?\b/)).map((o) => checked(l, o, CHARGE_LABEL("horista"), OTHER_CHARGE)).map((o) => part(o, i)) : []))), chargesMonthPercent = factOf(lines.flatMap((l, i) => (near(i) ? owned(i, percentAfter(l, /\bmensalistas?\b/)).map((o) => checked(l, o, CHARGE_LABEL("mensalista"), OTHER_CHARGE)).map((o) => part(o, i)) : [])));
  if (!chargesHourPercent && !chargesMonthPercent && lines.some((l) => percentAfter(l, /encargos sociais/).length)) notes.push("O arquivo traz encargos sociais sem dizer se são de horista ou de mensalista: informe no campo certo.");
  if (referential) notes.push("O arquivo cita percentual de referência de terceiro, como o do TCU ou o da Administração: ele não foi usado como dado desta planilha.");
  const priceBase = factOf(lines.flatMap(priceBases)), taxRegime = factOf(lines.flatMap(regimes)), bdiParts = readParts(lines, bdiPercent?.sure ? bdiPercent.options[0].value : undefined);
  // O arquivo de cronograma vale antes do que estiver em outra aba ou documento.
  const own = groups.map(readScheduleTable).filter((x): x is ScheduleReading => !!x), best = own.find((x) => x.rows.length) ?? own[0], other = best && own.some((x) => x !== best && x.rows.length > 0 && JSON.stringify(x.rows.map((r) => r.values)) !== JSON.stringify(best.rows.map((r) => r.values)));
  const schedule = best && other ? { ...best, sure: false, notes: [...best.notes, "Há outro cronograma, com valores diferentes, em outro arquivo. Confira qual vale."] } : best;
  return { ...(bdiPercent ? { bdiPercent } : {}), ...(chargesHourPercent ? { chargesHourPercent } : {}), ...(chargesMonthPercent ? { chargesMonthPercent } : {}), ...(priceBase ? { priceBase } : {}), ...(taxRegime ? { taxRegime } : {}), ...(bdiParts ? { bdiParts } : {}), ...(schedule ? { schedule } : {}), notes };
}

type Around = Parameters<typeof deliveryBelonging>[0];
/** O que está em volta do prazo, com as quebras de linha do original. `f` tem o mesmo comprimento de `text`. */
function aroundOf(text: string, f: string, m: RegExpMatchArray): Around {
  const at = m.index!, end = at + m[0].length, start = text.lastIndexOf("\n", at - 1) + 1, label = /^prazo\s+(?:maximo\s+)?(?:de|para)\s+(?:a\s+)?(?:entrega|fornecimento)/.exec(m[0])?.[0].length ?? 0, stop = text.indexOf("\n", end);
  // Só o bloco logo acima, até a linha em branco: basta para o título e não cresce com o arquivo.
  const from = Math.max(0, start - 600), before = f.slice(from, Math.max(from, start - 1)), rows = text.slice(from, from + before.length).split(/\n\s*\n(?=\s*\S)/).pop()!.trimEnd(), shift = text.slice(from, from + before.length).lastIndexOf(rows), kept = before.slice(Math.max(0, shift), Math.max(0, shift) + rows.length).split("\n").slice(-3);
  return { gap: m[0].slice(label).replace(/\d[\s\S]*$/, ""), line: f.slice(start, at), above: kept.at(-1) ?? "", farther: kept.slice(0, -1), after: f.slice(end, Math.min(end + 80, stop < 0 ? f.length : stop)) };
}

export interface ProposalTermsReading { readonly processNumber?: SourcedFact<string>; readonly deliveryDays?: SourcedFact<number>; readonly warrantyMonths?: SourcedFact<number>; readonly validityDays?: SourcedFact<number> }
/** Condições escritas na proposta ou, para a referência, no edital. */
export function readProposalTerms(pages: readonly PageText[], reference: boolean): ProposalTermsReading {
  const readable = pages.filter(hasText), AMOUNT = "(\\d{1,4})\\s*(?:\\([^)]{1,60}\\)\\s*)?";
  // Rótulo e número na mesma frase, sem outro número entre eles. `accept` devolve falso para descartar e texto para pedir conferência.
  const find = (re: RegExp, accept: (sentence: string, after: string, around: () => Around) => boolean | string) => factOf(readable.flatMap((p) => { const f = foldKeep(p.text); return [...f.matchAll(re)].flatMap((m) => {
    const from = Math.max(f.lastIndexOf(". ", m.index), f.lastIndexOf(".\n", m.index), f.lastIndexOf(";", m.index)) + 1, end = m.index + m[0].length, verdict = accept(f.slice(from, end), /^[^.;\n]{0,60}/.exec(f.slice(end, end + 60))![0], () => aroundOf(p.text, f, m)); if (verdict === false) return [];
    return [optionAt(Number(m[1]), p, m.index, m[0].length, /^[^.;]{0,40}(prorrog|ou\b)/.test(f.slice(end, end + 60)) ? "O texto traz outra condição junto: confira." : verdict === true ? "" : verdict)]; }); }));
  const processNumber = factOf(noticeNumbers(reference ? readable.filter((p) => p.page <= 3) : readable), sameNumber), goods = /produto|mercadoria|\bitens?\b|\bitem\b|\bbens?\b|equipament|fabric|material|defeito/;
  const validityDays = find(new RegExp(`validade[^.;\\d]{0,80}?${AMOUNT}dias(?!\\s+uteis)`, "g"), (t) => !/certid|produto|mercadoria|medicament|aliment|documento|garantia|\bata\b/.test(t) && (/proposta/.test(t) || (!reference && /(^|\n)\s*(prazo de )?validade\s*[:|]/.test(t))) && /validade( (minima|maxima))?( (da|desta|de sua|para a|da presente))?( propostas?)?( comercia(l|is)| de precos?)?( (e|sera|sao|de|nao inferior a|por|no minimo|minima|pelo prazo de|prazo))*[\s:|()-]*\d+[^\d]*$/.test(t));
  const deliveryDays = find(new RegExp(`prazo\\s+(?:maximo\\s+)?(?:de|para)\\s+(?:a\\s+)?(?:entrega|fornecimento)[^.;\\d]{0,60}?${AMOUNT}dias(?!\\s+uteis)`, "g"), (t, _next, around) => {
    if (/amostra|document|habilitac|proposta|recurso|laudo|catalogo|prototip/.test(t)) return false;
    const whose = deliveryBelonging(around()); return whose === "alheio" ? false : whose === "duvida" ? "O prazo pode ser de outra entrega, e não do objeto: confira no texto." : true;
  });
  const warrantyMonths = find(new RegExp(`garantia[^.;\\d]{0,60}?${AMOUNT}meses`, "g"), (t, next) => !/execuc|contrat|proposta|vigencia|caucao/.test(t) && (goods.test(t + next) || /garantia\s*[:|]/.test(t)));
  return { ...(processNumber ? { processNumber } : {}), ...(deliveryDays ? { deliveryDays } : {}), ...(warrantyMonths ? { warrantyMonths } : {}), ...(validityDays ? { validityDays } : {}) };
}
