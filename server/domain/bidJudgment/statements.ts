/** Balanço, demonstração do resultado, índices e patrimônio: leitura literal das contas e cálculo em código. */
import { formatBRL, parseBRL } from "../money";
import { bad, doubt, holderOf, ok, partsOf, type Check } from "./documentParts";
import { br, compareDecimal, datesIn, evidenceAt, findAll, foldKeep, formatDate, percent, ratio, rx, toScaled } from "./textTools";
import type { Bidder, Evidence, JudgmentSettings, PageText, Requirement } from "./types";

export interface StatementInput { readonly requirement: Requirement; readonly bidder: Bidder; readonly settings: JudgmentSettings; readonly pages: readonly PageText[] }

/** Contas aceitas só no começo da linha (com ou sem código contábil): citação em nota explicativa não é conta. */
const START = "^[^a-z0-9]*(?:\\d[\\d.]*\\s+)?(?:total (?:do |da )?)?";
const FIGURES = {
  ac: { label: "Ativo circulante", re: new RegExp(`${START}ativo circulante\\b`) },
  rlp: { label: "Realizável a longo prazo", re: new RegExp(`${START}realizavel a longo prazo\\b`) },
  at: { label: "Ativo total", re: /^[^a-z0-9]*(?:\d[\d.]*\s+)?(total do ativo\b(?! (nao )?circulante)|ativo total\b|ativo\b(?=[\s.:_]*(r\$)?\s*\(?[\d.]+,\d{2}))/ },
  pc: { label: "Passivo circulante", re: new RegExp(`${START}passivo circulante\\b`) },
  pnc: { label: "Passivo não circulante", re: new RegExp(`${START}(?:passivo nao circulante|exigivel a longo prazo)\\b`) },
  pl: { label: "Patrimônio líquido", re: new RegExp(`${START}patrimonio liquido\\b`) },
} as const;
export type FigureKey = keyof typeof FIGURES;

/** Sinal só é aceito quando é inequívoco. Traço solto pode ser separador ou menos: nesse caso o valor não é usado. */
type Reading = { readonly cents: number } | "ambiguo" | null;
/** O início fixo evita reler a mesma sequência de dígitos a cada posição. */
const AMOUNT = /(?<!\d)(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}/g;
export function readAmount(rest: string, side: "ativo" | "passivo"): { readonly value: Reading; readonly count: number } {
  const all = [...rest.matchAll(AMOUNT)]; if (!all.length) return { value: null, count: 0 };
  const m = all[0], cents = parseBRL(m[0]), before = rest.slice(0, m.index).replace(/r\$/gi, "R"), after = rest.slice(m.index + m[0].length, all[1]?.index);
  // Palavra entre o rótulo e o número ("negativo", "em 2025") muda o sentido do valor.
  // "1 234 567,89" (milhar separado por espaço na leitura): o pedaço final não é o valor.
  if (/^\d{3}(\.|,)/.test(m[0]) && /\d[ .]\s*$/.test(rest.slice(0, m.index))) return { value: "ambiguo", count: all.length };
  if (cents === null || /\p{L}/u.test(before.replace(/R/g, ""))) return { value: "ambiguo", count: all.length };
  const open = /\(\s*R?\s*[-–−]?\s*$/.test(before), close = /^\s*[-–−]?\s*\)/.test(after), glued = /[-–−]\s?R?\s?$/.test(before) && (/[-–−]$/.test(before) || /[-–−]R\s?$/.test(before)), trailing = /^[-–−](?!\s*\d)/.test(after);
  const nature = /^\s*\(?\s*([dc])\b\s*\)?/i.exec(after)?.[1].toLowerCase(), opposite = nature !== undefined && nature !== (side === "ativo" ? "d" : "c");
  if (open !== close) return { value: "ambiguo", count: all.length };
  const signs = [open, glued || trailing, opposite].filter(Boolean).length;
  if (signs > 1) return { value: "ambiguo", count: all.length };
  if (!signs && /[-–−]\s*R?\s*$/.test(before)) return { value: "ambiguo", count: all.length };
  return { value: { cents: signs ? -cents : cents }, count: all.length };
}

export interface Figures { readonly values: Partial<Record<FigureKey, number>>; readonly conflicts: FigureKey[]; readonly ambiguous: FigureKey[]; readonly columns: boolean; readonly scaled: boolean; readonly evidences: Evidence[] }
/** Só vale valor na mesma linha do rótulo. Valores diferentes para a mesma conta ⇒ conflito, nunca escolha. */
export function readFigures(pages: readonly PageText[]): Figures {
  const values: Partial<Record<FigureKey, number>> = {}, conflicts = new Set<FigureKey>(), ambiguous = new Set<FigureKey>(), evidences: Evidence[] = []; let columns = false, scaled = false;
  for (const p of pages) {
    if (/em (milhares|milhoes)|em r\$ 1\.000\b(?!,|\.)|r\$ 1\.000,00\)|r\$ ?mil\b|\(mil\)|reais mil|em mil reais/.test(foldKeep(p.text).replace(/ +/g, " "))) scaled = true;
    let offset = 0;
    for (const line of p.text.split("\n")) {
      const f = foldKeep(line);
      for (const [k, spec] of Object.entries(FIGURES) as [FigureKey, (typeof FIGURES)[FigureKey]][]) {
        const h = spec.re.exec(f); if (!h) continue;
        const { value, count } = readAmount(line.slice(h[0].length), k === "ac" || k === "rlp" || k === "at" ? "ativo" : "passivo"); if (value === null) continue;
        if (count > 1) columns = true;
        if (value === "ambiguo") { ambiguous.add(k); continue; }
        if (values[k] !== undefined && values[k] !== value.cents) conflicts.add(k);
        else if (values[k] === undefined) { values[k] = value.cents; evidences.push(evidenceAt(p, offset, h[0].length, 60)); }
      }
      offset += line.length + 1;
    }
  }
  for (const k of ambiguous) delete values[k];
  return { values, conflicts: [...conflicts], ambiguous: [...ambiguous], columns, scaled, evidences };
}

export interface IndexResult { readonly name: "LG" | "SG" | "LC" | "EG"; readonly value: string | null; readonly formula: string; readonly why: string }
export function computeIndices(v: Partial<Record<FigureKey, number>>): IndexResult[] {
  const calc = (name: IndexResult["name"], formula: string, num: (number | undefined)[], den: (number | undefined)[]): IndexResult => {
    if ([...num, ...den].some((x) => x === undefined)) return { name, value: null, formula, why: "Falta conta para o cálculo." };
    if ([...num, ...den].some((x) => x! < 0)) return { name, value: null, formula, why: "Há conta com valor negativo: o índice não foi calculado." };
    const n = num.reduce<bigint>((a, x) => a + BigInt(x!), 0n), d = den.reduce<bigint>((a, x) => a + BigInt(x!), 0n);
    return d <= 0n ? { name, value: null, formula, why: "Denominador zero ou negativo: o índice não pode ser calculado." } : { name, value: ratio(n, d, 4), formula, why: "" };
  };
  return [
    calc("LG", "(ativo circulante + realizável a longo prazo) ÷ (passivo circulante + passivo não circulante)", [v.ac, v.rlp], [v.pc, v.pnc]),
    calc("SG", "ativo total ÷ (passivo circulante + passivo não circulante)", [v.at], [v.pc, v.pnc]),
    calc("LC", "ativo circulante ÷ passivo circulante", [v.ac], [v.pc]),
    calc("EG", "(passivo circulante + passivo não circulante) ÷ ativo total", [v.pc, v.pnc], [v.at]),
  ];
}
/** Compara a razão exata, não o número arredondado que aparece na tela. */
function meets(v: Partial<Record<FigureKey, number>>, name: IndexResult["name"], limit: { op: "min" | "max"; value: string; strict: boolean }): boolean {
  const debt = BigInt(v.pc ?? 0) + BigInt(v.pnc ?? 0);
  const [n, d] = name === "LG" ? [BigInt(v.ac!) + BigInt(v.rlp!), debt] : name === "SG" ? [BigInt(v.at!), debt] : name === "LC" ? [BigInt(v.ac!), BigInt(v.pc!)] : [debt, BigInt(v.at!)];
  const left = n * 10n ** 8n, right = toScaled(limit.value) * d;
  return limit.op === "min" ? (limit.strict ? left > right : left >= right) : limit.strict ? left < right : left <= right;
}

const BALANCE_TITLE = /^[^a-z0-9]{0,4}(balanco patrimonial)\b/, RESULT_TITLE = /^[^a-z0-9]{0,4}(demonstra(cao|coes) d[oe]s? resultados?|\bdre\b)/;
/** Balanço de meio de ano, de abertura ou minuta não é a demonstração do exercício encerrado. */
const NOT_FINAL = /consolidad|nao auditad|sujeit[ao]s? a ajuste|encerramento d[ae]s? atividade|em liquidacao|projetad|provisori|(valores|balanco|resultados?) (estimad|previst)|pro forma|semestr|trimestr|bimestr|janeiro (a|ate) (?!dezembro)|(?<![\d/])0?1\/20\d{2} (a|ate) (?!12\/)|posicao (em|ate) (?!31 ?(\/12|de dezembro))|intermediari|balancete|balanco (patrimonial )?de abertura|\bminuta\b|rascunho|sem assinatura|sem valor/;
const YEAR_LINE = /exercicio|encerrad|findo|periodo|31 de dezembro|31\/12/;
interface Statement { readonly page: PageText; readonly year: number | null; readonly comparative: boolean; /** Por que não parece a demonstração do exercício encerrado em 31/12. */ readonly partial: string | null; readonly at: number; readonly length: number }
/** Demonstração é página com o título no começo da linha e valores: citação do nome não conta. */
export function statementsOf(pages: readonly PageText[], title: RegExp): Statement[] {
  return pages.flatMap((page) => {
    let at = 0, found = -1, length = 0, partial: string | null = null, closed = false; const years = new Set<number>();
    for (const line of page.text.split("\n")) {
      // Data de emissão ou impressão na mesma linha não é o exercício.
      const whole = foldKeep(line), cut = whole.search(/\b(emitid|impress|gerad[ao]|emissao)/), f = cut > 0 ? whole.slice(0, cut) : whole, h = title.exec(f); if (h && found < 0) { found = at; length = line.length; }
      if (YEAR_LINE.test(f) && !/\bnao\b|\bnota\b|\blei\b|anterior/.test(f)) for (const m of f.matchAll(/(?<!\d)20\d{2}(?!\d)/g)) years.add(Number(m[0]));
      if (YEAR_LINE.test(f) && !/\bnao\b|\bnota\b|\blei\b|registrad/.test(f)) { const end = datesIn(line.slice(0, f.length)).sort().pop(); if (end?.endsWith("-12-31")) closed = true; if (end && !end.endsWith("-12-31")) partial ??= `período encerrado em ${formatDate(end)}`; }
      if (f.length <= 160 && NOT_FINAL.test(f)) partial ??= `indicação de "${NOT_FINAL.exec(f)![0]}"`;
      at += line.length + 1;
    }
    if (!closed) partial ??= "não foi lida a data de encerramento em 31/12";
    if (found < 0 || (page.text.match(AMOUNT) ?? []).length < 2) return [];
    const list = [...years].sort((a, b) => b - a); return [{ page, year: list[0] ?? null, comparative: list.length > 1, partial, at: found, length }];
  });
}
const worstHolder = (xs: readonly Statement[], bidder: Bidder): Check => {
  const checks = xs.map((x) => holderOf(x.page.text, bidder)); return checks.find((c) => c.outcome === "falha") ?? checks.find((c) => c.outcome === "duvida") ?? checks[0];
};
const partialCheck = (xs: readonly Statement[]): Check[] => { const p = xs.find((x) => x.partial); return p ? [doubt("Encerramento do exercício", `Página ${p.page.page}: ${p.partial}. Confira se é a demonstração do exercício social encerrado, ou se o estatuto fixa outra data.`)] : []; };
/** Ativo total = passivo + patrimônio líquido. Conta que não fecha, zerada ou não lida ⇒ uma pessoa confere. */
function equationCheck(fig: Figures): Check[] {
  const { at, pc, pnc, pl } = fig.values, label = "Fechamento do balanço";
  if (at === undefined || pc === undefined || pl === undefined) return [doubt(label, "Não foram lidos o ativo total, o passivo circulante e o patrimônio líquido: a demonstração pode estar incompleta.")];
  if (at === 0) return [doubt(label, "O ativo total está zerado.")];
  const other = BigInt(pc) + BigInt(pnc ?? 0) + BigInt(pl), gap = BigInt(at) - other;
  return gap === 0n ? [ok(label, "Ativo igual ao passivo mais o patrimônio líquido.")] : [doubt(label, `O ativo total (${formatBRL(at)}) não é igual à soma do passivo com o patrimônio líquido lidos. Confira se alguma conta ficou de fora.`)];
}
/** Registro só vale na página da própria demonstração, ou em termo do livro ou recibo da escrituração em nome do licitante. */
function registryPages(pages: readonly PageText[], sheets: readonly Statement[], own: readonly PageText[], year: number, bidder: Bidder): PageText[] {
  const bookTerm = /^[^a-z0-9]{0,4}(recibo de entrega de (escrituracao|livro)|termos? de (autenticacao|abertura|encerramento))/;
  return pages.filter((p) => own.includes(p) || (!sheets.some((s) => s.page === p) && p.text.includes(String(year)) && p.text.split("\n").some((l) => bookTerm.test(foldKeep(l).trim())) && holderOf(p.text, bidder).outcome === "ok"));
}
/** Balanço que continua na página seguinte sem repetir o título (ativo numa, passivo na outra). */
const withNext = (sheets: readonly Statement[], pages: readonly PageText[]): PageText[] => [...new Set(sheets.flatMap((s) => {
  const next = pages.find((p) => p.documentId === s.page.documentId && p.page === s.page.page + 1), first = next ? partsOf(next)[0] : undefined;
  // Só conta o que vem antes de outro documento abrir na página.
  const lines = next?.text.slice(0, first?.start).split("\n").map((l) => foldKeep(l).trim()) ?? [];
  return next && lines.some((l) => /^[^a-z0-9]*(\d[\d.]*\s+)?(passivo|patrimonio liquido)\b/.test(l)) && !lines.some((l) => BALANCE_TITLE.test(l) || RESULT_TITLE.test(l)) ? [s.page, next] : [s.page];
}))];
const list = (xs: readonly number[]): string => xs.join(", ");

export function balanceChecks(i: StatementInput): { checks: Check[]; evidences: Evidence[] } | null {
  const sheets = statementsOf(i.pages, BALANCE_TITLE); if (!sheets.length) return null;
  const years = [...new Set(sheets.map((s) => s.year).filter((y): y is number => y !== null))].sort((a, b) => b - a), checks: Check[] = [ok("Tipo do documento", `${sheets.length} página(s) de balanço com valores.`), worstHolder(sheets, i.bidder)];
  const label = "Exercícios apresentados", needed = i.bidder.recentCompany === true ? 1 : 2, ref = i.settings.referenceDate ? Number(i.settings.referenceDate.slice(0, 4)) : null;
  if (!years.length) checks.push(doubt(label, "O exercício não foi lido nos balanços."));
  else if (ref === null) checks.push(doubt(label, `Lidos: ${list(years)}. Informe a data de referência para saber se são os últimos.`));
  else if (years[0] >= ref) checks.push(doubt(label, `Lido o exercício ${years[0]}, que ainda não estava encerrado ou publicado no marco. Confira.`));
  else if (years[0] < ref - 2) checks.push(bad(label, `O mais recente é ${years[0]}, anterior aos dois últimos exercícios.`));
  else if (needed === 2 && !years.includes(years[0] - 1)) {
    checks.push(i.bidder.recentCompany === null || sheets.some((s) => s.comparative)
      ? doubt(label, `Lido: ${list(years)}. Falta balanço próprio de ${years[0] - 1}${sheets.some((s) => s.comparative) ? "; há só coluna comparativa" : ""}. A lei pede os dois últimos exercícios, salvo empresa constituída há menos de dois anos (art. 69, I e § 6º).`)
      : bad(label, `Lido: ${list(years)}; falta o de ${years[0] - 1}. A lei pede os dois últimos exercícios (art. 69, I).`));
  } else if (years[0] === ref - 2) checks.push(doubt(label, `O mais recente é ${years[0]}. Confira se o de ${ref - 1} já era exigível no marco.`));
  else checks.push(ok(label, `Lidos: ${list(years.slice(0, needed))}.`));
  const results = statementsOf(i.pages, RESULT_TITLE), wanted = years.slice(0, needed), missing = wanted.filter((y) => !results.some((r) => r.year === y || (r.comparative && r.year === y + 1)));
  checks.push(!results.length || missing.length ? doubt("Demonstração do resultado", `${results.length ? `Não foi localizada a do exercício ${list(missing)}` : "Não foi localizada"}. O art. 69, I, pede balanço, demonstração do resultado e demais demonstrações.`) : ok("Demonstração do resultado", `Localizada para ${list(wanted)}.`));
  if (results.length) { const h = worstHolder(results, i.bidder); if (h.outcome !== "ok") checks.push({ ...h, label: "Titular da demonstração do resultado" }); }
  checks.push(...partialCheck([...sheets, ...results]));
  for (const y of wanted) { const c = equationCheck(readFigures(withNext(sheets.filter((s) => s.year === y), i.pages)))[0]; checks.push({ ...c, label: `${c.label} de ${y}` }); }
  // Cada exercício precisa do seu registro. Data de registro da empresa (NIRE) ou protocolo não provam o do balanço.
  const digital = /recibo (de (entrega|transmissao)|(de )?(numero|n[o.º°]))|termos? de autenticacao|autenticacao se comprova|gerado pelo sistema publico|(transmitid|autenticad|entregue|enviad)[a-z]*[^\n]{0,60}(\bsped\b|escrituracao)|(\bsped\b|escrituracao)[^\n]{0,60}(transmitid|autenticad|entregue|recibo|\bhash\b)|^\W*(sped( contabil)?|escrituracao contabil digital)( - ecd)?\W*$/, board = /(registrad|autenticad|arquivad|registro|autenticacao)[^\n]{0,60}junta comercial|junta comercial[^\n]{0,60}(registrad|autenticad|arquivad|registro|autenticacao)/;
  const refused = /dispensad|\bisent|\ba ser\b|exigencia|obrigatoriedade|elaboracao|prazo de|desobrigad|optante|\bsera\b|\bdevera\b|\b(nao|sem|falta|pendente|aguardando|protocolo)\b[^\n]{0,40}(registr|autentic|transmiti|entreg|escriturac|junta)/;
  const proves = (l: string, y: number): boolean => { const f = foldKeep(l); return !refused.test(f) && (digital.test(f) || (board.test(f) && !/\bnire\b|contrato|contratua|alteracao|sociedade|estatuto|ata\b/.test(f) && datesIn(l).some((d) => d > `${y}-12-31`))); };
  // Sem data, só vale o registro escrito na folha do próprio balanço, e nunca o da empresa ou do contrato social.
  const stamped = (p: PageText, y: number): boolean => sheets.some((s) => s.year === y && s.page === p) && p.text.split("\n").some((l) => { const f = foldKeep(l); return !refused.test(f) && !datesIn(l).length && /^\W*(registrad|autenticad|arquivad)o[^\n]{0,60}junta comercial[^\n]{0,40}\bsob\b/.test(f) && !/\bnire\b|empresa|sociedade|contrato/.test(f); });
  const registered = (y: number): boolean => { const own = sheets.filter((s) => s.year === y); return registryPages(i.pages, own, withNext(own, i.pages), y, i.bidder).some((p) => stamped(p, y) || p.text.split("\n").some((l, n, all) => proves(l, y) || proves(`${l} ${all[n + 1] ?? ""}`, y))); };
  const loose = wanted.length ? wanted.filter((y) => !registered(y)) : [0];
  checks.push(!loose.length ? ok("Registro ou transmissão", "O próprio balanço, ou o termo ou recibo do livro, indica registro em junta comercial ou escrituração digital.")
    : doubt("Registro ou transmissão", `Não foi localizada indicação de registro em junta ou de recibo da escrituração digital${wanted.length ? ` para ${list(loose)}` : ""}.`));
  return { checks, evidences: [...sheets, ...results].slice(0, 8).map((s) => evidenceAt(s.page, s.at, s.length)) };
}

export function financialChecks(i: StatementInput, kind: "indices" | "patrimonio_liquido"): { checks: Check[]; evidences: Evidence[]; pages: PageText[] } | null {
  const sheets = statementsOf(i.pages, BALANCE_TITLE); if (!sheets.length) return null;
  const years = [...new Set(sheets.map((s) => s.year))].sort((a, b) => (b ?? 0) - (a ?? 0)), last = years[0], used = sheets.filter((s) => s.year === last), fig = readFigures(withNext(used, i.pages));
  const ref = i.settings.referenceDate ? Number(i.settings.referenceDate.slice(0, 4)) : null;
  const checks: Check[] = [worstHolder(used, i.bidder)];
  if (last === null || years.includes(null)) checks.push(doubt("Exercício usado", "O exercício não foi lido em todos os balanços."));
  else if (ref !== null && (last >= ref || last < ref - 1)) checks.push(doubt("Exercício usado", `As contas são do exercício ${last}. Confira se é o último exigível no marco.`));
  else checks.push(ok("Exercício usado", `${last}.`));
  if (fig.conflicts.length) checks.push(doubt("Contas do balanço", `Há valores diferentes para ${fig.conflicts.map((k) => FIGURES[k].label.toLowerCase()).join(", ")}. Confira o exercício correto.`));
  if (fig.ambiguous.length) checks.push(doubt("Sinal das contas", `O sinal de ${fig.ambiguous.map((k) => FIGURES[k].label.toLowerCase()).join(", ")} não foi lido com segurança (positivo ou negativo).`));
  if (fig.columns) checks.push(doubt("Colunas do balanço", "Há mais de uma coluna de valores por linha; foi usada a primeira. Confira se é a do último exercício."));
  checks.push(...partialCheck(used), ...equationCheck(fig).filter((c) => c.outcome !== "ok"));
  if (kind === "indices") {
    const limits = i.requirement.params.indexLimits ?? [], computed = computeIndices(fig.values);
    if (!limits.length) checks.push(doubt("Limites dos índices", "A matriz não traz o limite de nenhum índice."), ...computed.filter((x) => x.value !== null && x.name !== "EG").map((x) => doubt(`Índice ${x.name}`, `Calculado: ${br(x.value!)} = ${x.formula}. Sem limite na matriz para comparar.`)));
    for (const l of limits) {
      const x = computed.find((c) => c.name === l.index)!, word = `${l.op === "min" ? (l.strict ? "deve superar" : "mínimo") : l.strict ? "deve ficar abaixo de" : "máximo"} ${br(l.value)}`;
      if (x.value === null) { checks.push(doubt(`Índice ${x.name}`, x.why)); continue; }
      // Com mais de uma coluna, a primeira pode ser o saldo inicial: não acusa ninguém por ela.
      checks.push((meets(fig.values, l.index, l) ? ok : fig.columns ? doubt : bad)(`Índice ${x.name}`, `${br(x.value)} = ${x.formula}; ${word}.`));
      for (const y of years.slice(1).filter((v): v is number => v !== null)) {
        const older = readFigures(withNext(sheets.filter((s) => s.year === y), i.pages)), o = computeIndices(older.values).find((c) => c.name === l.index)!;
        if (o.value !== null && !meets(older.values, l.index, l)) checks.push(doubt(`Índice ${x.name} em ${y}`, `No exercício ${y} o índice é ${br(o.value)}, fora do limite. Confira se o instrumento cobra também esse exercício.`));
      }
    }
  } else {
    const { minPercentOfEstimate: pct } = i.requirement.params, est = i.settings.estimatedValueCents, pl = fig.values.pl, label = "Patrimônio líquido";
    if (fig.scaled) checks.push(doubt(label, `O balanço usa valores em milhares ou milhões${pl === undefined ? "" : ` (lido: ${formatBRL(pl).replace(/^R\$\s*/, "")})`}. Confira a escala antes de comparar.`));
    else if (pl === undefined) checks.push(doubt(label, "O patrimônio líquido não foi lido na linha da conta. Confira no balanço."));
    else if (!pct || est === null) checks.push(doubt(label, `Lido: ${formatBRL(pl)}. Falta ${!pct ? "o percentual exigido" : "o valor estimado"} para comparar.`));
    else {
      const have = percent(BigInt(pl), BigInt(est)), enough = BigInt(pl) * 100n * 10n ** 8n >= BigInt(est) * toScaled(pct);
      const detail = `${formatBRL(pl)}${have === null ? "" : `, ${br(have)}% do valor estimado (${formatBRL(est)})`}; mínimo ${br(pct)}%.`;
      checks.push(est === 0 ? doubt(label, "O valor estimado informado é zero.") : enough ? ok(label, detail) : fig.columns ? doubt(label, detail) : bad(label, detail));
    }
    if (pct && compareDecimal(pct, "10") > 0) checks.push(doubt("Percentual exigido", `O instrumento pede ${br(pct)}%, acima do limite de 10% da Lei 14.133/2021 (art. 69, § 4º). Leve à autoridade.`));
  }
  return { checks, evidences: (fig.evidences.length ? fig.evidences : used.map((s) => evidenceAt(s.page, s.at, s.length))).slice(0, 12), pages: used.map((s) => s.page) };
}
/** O balanço é citado, mas nenhuma página traz a demonstração com valores. */
export const mentionsBalance = (p: PageText): { index: number; length: number } | null => findAll(foldKeep(p.text), rx("balanco patrimonial"))[0] ?? null;
