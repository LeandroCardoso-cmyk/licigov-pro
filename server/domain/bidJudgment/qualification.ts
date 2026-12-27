/**
 * Verificação determinística da habilitação: requisito × documentos lidos de UM licitante.
 *
 * Regras de honestidade:
 *  - palavra encontrada nunca basta: "conforme" exige que TODAS as verificações elementares (tipo do documento, titular, prazo,
 *    natureza) passem, com trecho e página; o que depende de julgamento técnico ou semântico fica "inconclusivo";
 *  - "não localizado" fala da busca nas páginas lidas, nunca da inexistência do documento; leitura incompleta ⇒ "inconclusivo";
 *  - nada aqui consulta o órgão emissor: autenticidade fica sempre para conferência.
 */
import { hasInstructionLikeText } from "../dfdFieldProposalContract";
import { formatBRL, parseBRL } from "../money";
import {
  addDays, br, cnpjRoot, cnpjsIn, compareDecimal, datesIn, evidenceAt, findAll, foldKeep, formatCnpj, formatDate, parseDecimal, percent, ratio, rx, sumDecimal, toScaled,
} from "./textTools";
import { normalizeUnit, QUANTITY_RE } from "./requirementMatrix";
import {
  isReadable, type Bidder, type CheckResult, type Evidence, type Finding, type JudgmentSettings, type PageText, type Recommendation, type Requirement, type RequirementKind,
} from "./types";

export const QUALIFICATION_RULES_VERSION = "habilitacao-1";
/** Abaixo disto, um texto obtido por OCR não sustenta "conforme" sozinho. */
export const MIN_OCR_CONFIDENCE = 85;

export type Check = Finding["checks"][number];
export type RuleFinding = Pick<Finding, "result" | "recommendation" | "rationale" | "checks" | "evidences" | "coverageComplete">;
export interface AnalysisInput {
  readonly requirement: Requirement; readonly bidder: Bidder; readonly settings: JudgmentSettings;
  /** Só páginas do pacote de habilitação deste licitante, versões vigentes. */
  readonly pages: readonly PageText[];
  /** Documentos ainda não lidos por inteiro. */
  readonly unreadDocuments: number;
  readonly documentCount: number;
}

const ok = (label: string, detail = ""): Check => ({ label, outcome: "ok", detail });
const bad = (label: string, detail: string): Check => ({ label, outcome: "falha", detail });
const doubt = (label: string, detail: string): Check => ({ label, outcome: "duvida", detail });

const FISCAL: readonly RequirementKind[] = ["cnd_federal", "cnd_estadual", "cnd_municipal", "crf_fgts", "cndt"];
const CERTIFICATE: Readonly<Partial<Record<RequirementKind, RegExp>>> = {
  cnd_federal: rx("certidao [^.]{0,60}(tributos federais|divida ativa da uniao|creditos tributarios federais)|certidao [^.]{0,40}debitos relativos [^.]{0,40}federais"),
  cnd_estadual: rx("(certidao [^.]{0,90}(estadual|estaduais|fazenda publica estadual|receita estadual|secretaria de estado da fazenda))|((receita estadual|secretaria de estado da fazenda)[^.]{0,120}certidao)"),
  cnd_municipal: rx("(certidao [^.]{0,90}(municipal|municipais|tributos municipais))|((prefeitura|municipio|secretaria municipal)[^.]{0,120}certidao)"),
  crf_fgts: rx("certificado de regularidade do fgts"),
  cndt: rx("certidao [^.]{0,60}debitos trabalhistas"),
  falencia: rx("certidao [^.]{0,120}(falencia|recuperacao judicial|concordata)"),
  registro_profissional: rx("certidao [^.]{0,60}(registro|quitacao)[^.]{0,120}(crea|cau|cft|conselho)|(crea|cau|cft|conselho regional)[^.]{0,160}certidao [^.]{0,40}(registro|quitacao)"),
};
const EFFECT_NEGATIVE = rx("positiv[ao] com efeitos? de negativ[ao]");
const POSITIVE = rx("certidao positiva|consta(m)? debitos|situacao[: ]{0,3}irregular");
const NEGATIVE = rx("certidao negativa|nada consta|nao consta(m)?|situacao regular|encontra-se em situacao regular|negativa de debitos");
const VALID_UNTIL = rx("(valid[ao]|validade|vencimento|valida ate)[^\\d]{0,40}(\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}|\\d{1,2}o? de [a-z]+ de \\d{4})( a (\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}))?");
const VALID_DAYS = rx("(valid[ao]|validade)[^\\d]{0,30}(\\d{2,3}) (\\([^)]{1,30}\\) )?dias");
const ISSUED = rx("(emitid[ao]|emissao|expedid[ao]|expedicao)[^.;]{0,60}?(?<!\\d)(\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}|\\d{1,2}o? de [a-z]+ de \\d{4})");
const COVERS_BRANCHES = rx("matriz e (suas |todas as )*filiais|todos os (seus )?estabelecimentos");

const lastDate = (s: string): string | null => { const d = datesIn(s); return d.length ? d[d.length - 1] : null; };

function holderCheck(p: PageText, folded: string, bidder: Bidder): Check {
  const all = cnpjsIn(p.text), label = "Titular do documento";
  if (all.includes(bidder.cnpj)) return ok(label, `CNPJ ${formatCnpj(bidder.cnpj)}`);
  const sameRoot = all.find((c) => cnpjRoot(c) === cnpjRoot(bidder.cnpj));
  if (sameRoot) {
    return findAll(folded, COVERS_BRANCHES).length
      ? ok(label, `Emitido para ${formatCnpj(sameRoot)}, mesma empresa; o próprio documento declara valer para matriz e filiais.`)
      : doubt(label, `Emitido para ${formatCnpj(sameRoot)}, outro estabelecimento da mesma empresa (matriz ou filial). Confira se o instrumento admite.`);
  }
  // Raiz truncada (certidão federal costuma trazer só os oito primeiros dígitos) não identifica o estabelecimento.
  if (all.length) return bad(label, `O CNPJ do documento (${all.slice(0, 3).map(formatCnpj).join(", ")}) não é o do licitante (${formatCnpj(bidder.cnpj)}).`);
  return doubt(label, "Nenhum CNPJ foi lido nesta página.");
}

export function validityOf(p: PageText, folded: string, defaultDays: number | undefined): { until: string | null; issued: string | null; how: string } {
  // "Emitida com base na Portaria nº ..., de 2/10/2014" traz a data da norma, não a da certidão.
  const issuedHit = findAll(folded, ISSUED).find((h) => !/portaria|\blei\b|decreto|com base/.test(folded.slice(h.index, h.index + h.length)));
  const issued = issuedHit ? lastDate(p.text.slice(issuedHit.index, issuedHit.index + issuedHit.length)) : null;
  const until = findAll(folded, VALID_UNTIL).map((h) => lastDate(p.text.slice(h.index, h.index + h.length))).filter((d): d is string => d !== null);
  if (until.length) return { until: until.sort()[until.length - 1], issued, how: "data escrita no documento" };
  const days = VALID_DAYS.exec(folded); VALID_DAYS.lastIndex = 0;
  if (days && issued) return { until: addDays(issued, Number(days[2])), issued, how: `${days[2]} dias a partir da emissão, conforme o documento` };
  if (defaultDays && issued) return { until: addDays(issued, defaultDays), issued, how: `${defaultDays} dias a partir da emissão, conforme o instrumento` };
  return { until: null, issued, how: "" };
}

function validityCheck(v: ReturnType<typeof validityOf>, reference: string | null): Check {
  const label = "Validade no marco da habilitação";
  if (!v.until) return doubt(label, "O prazo de validade não foi lido no documento nem fixado no instrumento.");
  if (!reference) return doubt(label, `Válido até ${formatDate(v.until)}, mas a data de referência da habilitação não foi informada.`);
  if (v.issued && v.issued > reference) return doubt(label, `Emitido em ${formatDate(v.issued)}, depois do marco (${formatDate(reference)}). Avalie se comprova condição existente no marco ou se atualiza documento vencido (Lei 14.133/2021, art. 64).`);
  return v.until >= reference
    ? ok(label, `Válido até ${formatDate(v.until)} (${v.how}); marco em ${formatDate(reference)}.`)
    : bad(label, `Venceu em ${formatDate(v.until)} (${v.how}), antes do marco (${formatDate(reference)}).`);
}

const readingChecks = (p: PageText): Check[] => [
  ...(p.state === "ocr" && (p.confidence ?? 0) < MIN_OCR_CONFIDENCE ? [doubt("Qualidade da leitura", `Página lida por OCR com confiança de ${p.confidence ?? 0}%.`)] : []),
  ...(hasInstructionLikeText(p.text) ? [doubt("Conteúdo da página", "A página contém texto que parece uma instrução para sistemas. Ele não foi obedecido; confira o original.")] : []),
];

interface Candidate { readonly checks: Check[]; readonly evidences: Evidence[] }
const score = (c: Candidate): number => c.checks.reduce((a, x) => a - (x.outcome === "falha" ? 100 : x.outcome === "duvida" ? 1 : 0), 0);

function certificate(i: AnalysisInput, kind: RequirementKind): Candidate[] {
  const re = CERTIFICATE[kind]!;
  return i.pages.flatMap((p) => {
    const f = foldKeep(p.text), hit = findAll(f, re)[0];
    if (!hit) return [];
    const checks: Check[] = [ok("Tipo do documento", `Página ${p.page}`), holderCheck(p, f, i.bidder), validityCheck(validityOf(p, f, i.requirement.params.defaultValidityDays), i.settings.referenceDate)];
    if (kind !== "registro_profissional") {
      const label = "Situação declarada";
      if (kind === "crf_fgts") checks.push(findAll(f, POSITIVE).length ? bad(label, "O documento indica situação irregular.") : ok(label, "Certificado de regularidade."));
      else if (findAll(f, EFFECT_NEGATIVE).length) checks.push(ok(label, "Positiva com efeitos de negativa."));
      else if (findAll(f, POSITIVE).length) checks.push(bad(label, "Certidão positiva: há débito ou registro apontado."));
      else if (findAll(f, NEGATIVE).length) checks.push(ok(label, "Negativa."));
      else checks.push(doubt(label, "A natureza da certidão (negativa ou positiva) não foi lida com segurança."));
    }
    const valid = findAll(f, VALID_UNTIL)[0] ?? findAll(f, VALID_DAYS)[0];
    return [{ checks: [...checks, ...readingChecks(p)], evidences: [evidenceAt(p, hit.index, hit.length), ...(valid ? [evidenceAt(p, valid.index, valid.length, 60)] : [])] }];
  });
}

const DOCUMENT_PATTERNS: Readonly<Partial<Record<RequirementKind, { re: RegExp; pending: string }>>> = {
  ato_constitutivo: { re: rx("contrato social|estatuto social|ato constitutivo|requerimento de empresario|alteracao contratual"), pending: "Confira a compatibilidade do objeto social com a contratação, os poderes de quem assina e a última alteração consolidada." },
  decl_menor: { re: rx("(trabalho noturno, perigoso|menor(es)? de (18|dezoito)|xxxiii do (caput do )?art)"), pending: "Confira a assinatura e se a declaração segue o modelo do instrumento." },
  visita_tecnica: { re: rx("(atestado|declaracao|termo)[^.]{0,60}(visita|vistoria)|conhecimento das condicoes"), pending: "Confira a assinatura e a forma aceita pelo instrumento." },
  vinculo_profissional: { re: rx("carteira de trabalho|\\bctps\\b|contrato de prestacao de servicos|declaracao de (contratacao|disponibilidade|compromisso)|vinculo empregaticio|quadro (tecnico|permanente)"), pending: "Confira se o profissional é o mesmo do acervo técnico e se a forma do vínculo (sócio, empregado, contrato ou declaração de contratação futura) é aceita pelo instrumento." },
};

function declaration(i: AnalysisInput, kind: RequirementKind): Candidate[] {
  const spec = DOCUMENT_PATTERNS[kind]!;
  return i.pages.flatMap((p) => {
    const f = foldKeep(p.text), hit = findAll(f, spec.re)[0];
    return hit ? [{ checks: [ok("Tipo do documento", `Página ${p.page}`), holderCheck(p, f, i.bidder), doubt("Conteúdo", spec.pending), ...readingChecks(p)], evidences: [evidenceAt(p, hit.index, hit.length)] }] : [];
  });
}

function registration(i: AnalysisInput): Candidate[] {
  return i.pages.flatMap((p) => {
    const f = foldKeep(p.text), hit = findAll(f, rx("comprovante de inscricao e de situacao cadastral|cadastro nacional da pessoa juridica"))[0];
    if (!hit || !/situacao\s+cadastral|numero\s+de\s+inscricao/.test(f)) return [];
    const st = /situacao\s+cadastral[^a-z]{0,20}(ativa|baixada|inapta|suspensa|nula)/.exec(f);
    return [{ checks: [ok("Tipo do documento", `Página ${p.page}`), holderCheck(p, f, i.bidder),
      st ? (st[1] === "ativa" ? ok("Situação cadastral", "Ativa.") : bad("Situação cadastral", `Situação ${st[1]}.`)) : doubt("Situação cadastral", "Não foi lida no comprovante."), ...readingChecks(p)],
    evidences: [evidenceAt(p, hit.index, hit.length), ...(st ? [evidenceAt(p, st.index, st[0].length, 40)] : [])] }];
  });
}

/** Atestados: a conta é feita em código; se o objeto é semelhante é julgamento, nunca conclusão automática. */
function attestations(i: AnalysisInput): Candidate[] {
  const { minQuantity, unit, sumAllowed } = i.requirement.params;
  const evidences: Evidence[] = [], amounts: string[] = [], checks: Check[] = [];
  let foreign = 0, branch = false, multiple = false;
  for (const p of i.pages) {
    const f = foldKeep(p.text), hit = findAll(f, rx("atestado (de )?(capacidade|aptidao)|atesta(mos)?[^.]{0,80}(executou|forneceu|prestou|empresa)"))[0];
    if (!hit) continue;
    const holder = holderCheck(p, f, i.bidder);
    if (holder.outcome === "falha") { foreign++; evidences.push(evidenceAt(p, hit.index, hit.length)); continue; }
    if (holder.outcome === "duvida") branch = true;
    checks.push(...readingChecks(p));
    evidences.push(evidenceAt(p, hit.index, hit.length));
    const qs = [...p.text.matchAll(QUANTITY_RE)].filter((q) => !unit || normalizeUnit(q[2]) === unit);
    const values = qs.map((q) => parseDecimal(q[1])).filter((v): v is string => v !== null);
    if (values.length > 1) multiple = true;
    if (values.length) {
      const best = values.reduce((a, b) => (compareDecimal(b, a) > 0 ? b : a)); amounts.push(best);
      const q = qs.find((x) => parseDecimal(x[1]) === best)!; evidences.push(evidenceAt(p, q.index, q[0].length, 60));
    }
  }
  if (evidences.length === 0) return [];
  const usable = amounts.length > 0;
  if (foreign && !usable && !checks.length && !branch) return [{ checks: [bad("Titular do atestado", `${foreign} atestado(s) em nome de outra empresa.`)], evidences: evidences.slice(0, 12) }];
  checks.unshift(ok("Atestado localizado", `${evidences.length} trecho(s).`));
  if (branch) checks.push(doubt("Titular do atestado", "Há atestado em nome de outro estabelecimento ou sem CNPJ legível."));
  if (!minQuantity) checks.push(doubt("Quantidade mínima", "A matriz não tem quantidade mínima para comparar."));
  else if (!usable) checks.push(doubt("Quantidade comprovada", `Nenhuma quantidade em ${unit ?? "unidade compatível"} foi lida nos atestados.`));
  else {
    const top = amounts.reduce((a, b) => (compareDecimal(b, a) > 0 ? b : a)), total = sumDecimal(amounts), u = unit ?? "";
    const label = "Quantidade comprovada";
    if (compareDecimal(top, minQuantity) >= 0) checks.push(ok(label, `Maior atestado: ${br(top)} ${u}; mínimo: ${br(minQuantity)} ${u}.`));
    else if (compareDecimal(total, minQuantity) >= 0) {
      checks.push(sumAllowed === true ? ok(label, `Soma: ${br(total)} ${u}; mínimo: ${br(minQuantity)} ${u}. O instrumento admite somar.`)
        : sumAllowed === false ? bad(label, `Nenhum atestado alcança sozinho ${br(minQuantity)} ${u} e o instrumento não admite soma (soma: ${br(total)}).`)
          : doubt(label, `Só a soma (${br(total)} ${u}) alcança o mínimo de ${br(minQuantity)} ${u}. Confirme se o instrumento admite somar.`));
    } else checks.push(multiple ? doubt(label, `A maior quantidade lida foi ${br(top)} ${u}, abaixo de ${br(minQuantity)}, mas há vários quantitativos na mesma página. Confira o total.`)
      : bad(label, `Quantidade lida nos atestados: ${br(total)} ${u}, abaixo do mínimo de ${br(minQuantity)} ${u}.`));
  }
  checks.push(doubt("Semelhança do objeto", "A semelhança entre o objeto do atestado e o da licitação precisa ser avaliada por pessoa."));
  return [{ checks, evidences: evidences.slice(0, 12) }];
}

const BALANCE = rx("balanco patrimonial");
const YEAR = rx("(exercicio|encerrad[oa]|findo|periodo|31 de dezembro de|31/12/)[^\\n]{0,60}?(20\\d{2})");
function balance(i: AnalysisInput): Candidate[] {
  const pages = i.pages.map((p) => ({ p, f: foldKeep(p.text) })).filter((x) => findAll(x.f, BALANCE).length > 0);
  if (!pages.length) return [];
  const years = [...new Set(pages.flatMap(({ f }) => [...f.matchAll(YEAR)].map((m) => Number(m[2]))))].sort((a, b) => b - a);
  const checks: Check[] = [ok("Tipo do documento", `${pages.length} página(s) de balanço.`)];
  const needed = i.bidder.recentCompany === true ? 1 : 2;
  const label = "Exercícios apresentados";
  if (!years.length) checks.push(doubt(label, "O exercício não foi lido nos balanços."));
  else if (years.length < needed) {
    checks.push(i.bidder.recentCompany === null
      ? doubt(label, `Lido só ${years.join(", ")}. A lei pede os dois últimos exercícios, salvo empresa constituída há menos de dois anos (art. 69, I e § 6º): informe se é o caso.`)
      : bad(label, `Lido só ${years.join(", ")}; a lei pede os dois últimos exercícios (art. 69, I).`));
  } else {
    const ref = i.settings.referenceDate ? Number(i.settings.referenceDate.slice(0, 4)) : null;
    if (ref === null) checks.push(doubt(label, `Lidos: ${years.join(", ")}. Informe a data de referência para saber se são os últimos.`));
    else if (years[0] > ref) checks.push(doubt(label, `Lido o ano ${years[0]}, posterior ao marco. Confira.`));
    else if (years[0] >= ref - 1) checks.push(ok(label, `Lidos: ${years.slice(0, 3).join(", ")}.`));
    else if (years[0] === ref - 2) checks.push(doubt(label, `O mais recente é ${years[0]}. Confira se o de ${ref - 1} já era exigível no marco.`));
    else checks.push(bad(label, `O mais recente é ${years[0]}, anterior aos dois últimos exercícios.`));
  }
  const all = i.pages.map((p) => foldKeep(p.text)).join("\n");
  checks.push(rx("recibo de entrega|escrituracao contabil digital|\\bsped\\b|junta comercial|termo de autenticacao", "").test(all)
    ? ok("Registro ou transmissão", "Há indicação de registro em junta comercial ou de escrituração digital.") : doubt("Registro ou transmissão", "Não foi localizada indicação de registro em junta ou de recibo da escrituração digital."));
  checks.push(...pages.flatMap(({ p }) => readingChecks(p)).slice(0, 4));
  return [{ checks, evidences: pages.slice(0, 6).map(({ p, f }) => { const h = findAll(f, BALANCE)[0]; return evidenceAt(p, h.index, h.length); }) }];
}

const FIGURES = {
  ac: { label: "Ativo circulante", re: rx("ativo circulante") },
  rlp: { label: "Realizável a longo prazo", re: rx("realizavel a longo prazo") },
  at: { label: "Ativo total", re: rx("total do ativo|ativo total") },
  pc: { label: "Passivo circulante", re: rx("passivo circulante") },
  pnc: { label: "Passivo não circulante", re: rx("passivo nao circulante|exigivel a longo prazo") },
  pl: { label: "Patrimônio líquido", re: rx("(total do )?patrimonio liquido") },
} as const;
export type FigureKey = keyof typeof FIGURES;
const MONEY = /\(?-?\d{1,3}(?:\.\d{3})*,\d{2}\)?/g;

/** Contas do balanço: só vale valor na mesma linha do rótulo. Valores diferentes para a mesma conta ⇒ conflito, nunca escolha. */
export function readFigures(pages: readonly PageText[]): { values: Partial<Record<FigureKey, number>>; conflicts: FigureKey[]; columns: boolean; evidences: Evidence[] } {
  const values: Partial<Record<FigureKey, number>> = {}, conflicts = new Set<FigureKey>(), evidences: Evidence[] = []; let columns = false;
  for (const p of pages.filter((x) => findAll(foldKeep(x.text), rx("balanco patrimonial|demonstracoes contabeis")).length)) {
    let offset = 0;
    for (const line of p.text.split("\n")) {
      const f = foldKeep(line);
      for (const [k, spec] of Object.entries(FIGURES) as [FigureKey, (typeof FIGURES)[FigureKey]][]) {
        const h = findAll(f, spec.re)[0]; if (!h) continue;
        const nums: string[] = line.slice(h.index + h.length).match(MONEY) ?? []; if (!nums.length) continue;
        if (nums.length > 1) columns = true;
        const negative = /[(-]/.test(nums[0]); const cents = parseBRL(nums[0].replace(/[()-]/g, "")); if (cents === null) continue;
        const v = negative ? -cents : cents;
        if (values[k] !== undefined && values[k] !== v) conflicts.add(k);
        else if (values[k] === undefined) { values[k] = v; evidences.push(evidenceAt(p, offset + h.index, h.length, 60)); }
      }
      offset += line.length + 1;
    }
  }
  return { values, conflicts: [...conflicts], columns, evidences };
}

export interface IndexResult { readonly name: "LG" | "SG" | "LC"; readonly value: string | null; readonly formula: string; readonly why: string }
export function computeIndices(v: Partial<Record<FigureKey, number>>): IndexResult[] {
  const calc = (name: IndexResult["name"], formula: string, num: (number | undefined)[], den: (number | undefined)[]): IndexResult => {
    if ([...num, ...den].some((x) => x === undefined)) return { name, value: null, formula, why: "Falta conta para o cálculo." };
    const n = num.reduce<bigint>((a, x) => a + BigInt(x!), 0n), d = den.reduce<bigint>((a, x) => a + BigInt(x!), 0n);
    return d <= 0n ? { name, value: null, formula, why: "Denominador zero ou negativo: o índice não pode ser calculado." } : { name, value: ratio(n, d, 4), formula, why: "" };
  };
  return [
    calc("LG", "(ativo circulante + realizável a longo prazo) ÷ (passivo circulante + passivo não circulante)", [v.ac, v.rlp], [v.pc, v.pnc]),
    calc("SG", "ativo total ÷ (passivo circulante + passivo não circulante)", [v.at], [v.pc, v.pnc]),
    calc("LC", "ativo circulante ÷ passivo circulante", [v.ac], [v.pc]),
  ];
}

function financial(i: AnalysisInput, kind: "indices" | "patrimonio_liquido"): Candidate[] {
  const fig = readFigures(i.pages); if (!Object.keys(fig.values).length) return [];
  const checks: Check[] = [];
  if (fig.conflicts.length) checks.push(doubt("Contas do balanço", `Há valores diferentes para ${fig.conflicts.map((k) => FIGURES[k].label.toLowerCase()).join(", ")}. Confira o exercício correto.`));
  if (fig.columns) checks.push(doubt("Colunas do balanço", "Há mais de uma coluna de valores por linha; foi usada a primeira. Confira se é a do último exercício."));
  if (kind === "indices") {
    const min = i.requirement.params.minIndex ?? "";
    for (const x of computeIndices(fig.values)) {
      if (x.value === null) checks.push(doubt(`Índice ${x.name}`, x.why));
      else if (!min) checks.push(doubt(`Índice ${x.name}`, `Calculado: ${br(x.value)}. O mínimo não está na matriz.`));
      else {
        const neg = x.value.startsWith("-"), okValue = !neg && compareDecimal(x.value, min) >= 0;
        checks.push(okValue ? ok(`Índice ${x.name}`, `${br(x.value)} = ${x.formula}; mínimo ${br(min)}.`) : bad(`Índice ${x.name}`, `${br(x.value)} = ${x.formula}; mínimo ${br(min)}.`));
      }
    }
  } else {
    const { minPercentOfEstimate: pct } = i.requirement.params, est = i.settings.estimatedValueCents, pl = fig.values.pl;
    const label = "Patrimônio líquido";
    if (pl === undefined) checks.push(doubt(label, "O patrimônio líquido não foi lido no balanço."));
    else if (!pct || est === null) checks.push(doubt(label, `Lido: ${formatBRL(pl)}. Falta ${!pct ? "o percentual exigido" : "o valor estimado"} para comparar.`));
    else {
      const have = percent(BigInt(pl), BigInt(est));
      const enough = BigInt(pl) * 100n * 10n ** 8n >= BigInt(est) * toScaled(pct);
      const detail = `${formatBRL(pl)}${have === null ? "" : `, ${br(have)}% do valor estimado (${formatBRL(est)})`}; mínimo ${br(pct)}%.`;
      checks.push(est === 0 ? doubt(label, "O valor estimado informado é zero.") : enough ? ok(label, detail) : bad(label, detail));
    }
    if (pct && compareDecimal(pct, "10") > 0) checks.push(doubt("Percentual exigido", `O instrumento pede ${br(pct)}%, acima do limite de 10% da Lei 14.133/2021 (art. 69, § 4º). Leve à autoridade.`));
  }
  return [{ checks, evidences: fig.evidences.slice(0, 12) }];
}

const lotNumbers = (l: string): string[] => l.match(/\d+/g) ?? [];
export function appliesToBidder(r: Requirement, b: Bidder): boolean {
  if (!r.lot || b.lots.length === 0) return true;
  const range = /(\d+)\s*a\s*(\d+)/.exec(r.lot);
  const wanted = range ? Array.from({ length: Math.max(0, Math.min(500, Number(range[2]) - Number(range[1]) + 1)) }, (_, k) => String(Number(range[1]) + k)) : lotNumbers(r.lot).map((n) => String(Number(n)));
  return b.lots.some((l) => lotNumbers(l).some((n) => wanted.includes(String(Number(n)))));
}

export function analyzeRequirement(i: AnalysisInput): RuleFinding {
  const r = i.requirement, readable = i.pages.filter((p) => isReadable(p.state));
  const unread = i.pages.length - readable.length;
  const coverageComplete = i.documentCount > 0 && i.unreadDocuments === 0 && unread === 0;
  const base = { evidences: [] as Evidence[], coverageComplete };
  if (r.applicability === "nao_aplicavel") return { ...base, result: "nao_aplicavel", recommendation: "nenhuma", rationale: "Marcado como não aplicável na matriz.", checks: [] };
  if (!appliesToBidder(r, i.bidder)) return { ...base, result: "nao_aplicavel", recommendation: "nenhuma", rationale: `A exigência é do ${r.lot}, em que este licitante não participa.`, checks: [] };
  if (i.documentCount === 0) return { ...base, result: "nao_analisado", recommendation: "nenhuma", rationale: "Nenhum documento de habilitação foi recebido para este licitante.", checks: [] };
  if (r.kind === "outro") return { ...base, result: "nao_analisado", recommendation: "conferir", rationale: "Exigência fora das regras automáticas: precisa de conferência de uma pessoa ou de análise assistida.", checks: [] };

  const input = { ...i, pages: readable };
  const k = r.kind;
  const candidates = CERTIFICATE[k] ? certificate(input, k) : DOCUMENT_PATTERNS[k] ? declaration(input, k)
    : k === "cnpj" ? registration(input) : k === "atestado" ? attestations(input) : k === "balanco" ? balance(input)
      : k === "indices" || k === "patrimonio_liquido" ? financial(input, k) : [];
  const where = `${readable.length} página(s) lida(s) em ${i.documentCount} documento(s)`;
  if (!candidates.length) {
    if (!coverageComplete) {
      return { ...base, result: "inconclusivo", recommendation: "conferir", checks: [],
        rationale: `Nada foi localizado em ${where}, mas a leitura está incompleta: ${unread} página(s) sem leitura e ${i.unreadDocuments} documento(s) por terminar. Não é possível dizer que o documento falta.` };
    }
    return { ...base, result: "nao_localizado", recommendation: "diligencia", checks: [],
      rationale: `Não localizado em ${where}. Isso não prova que o documento não exista: ele pode ter outro nome ou estar em outro arquivo.` };
  }
  // Entre várias candidatas (documento repetido ou reapresentado), vale a que passa em mais verificações; empate ⇒ a última.
  const best = candidates.reduce((a, b) => (score(b) >= score(a) ? b : a));
  const checks = [...best.checks];
  if (r.applicability === "a_definir") checks.push(doubt("Aplicabilidade", "A matriz ainda não diz se a exigência se aplica."));
  const failed = checks.filter((c) => c.outcome === "falha"), unsure = checks.filter((c) => c.outcome === "duvida");
  const result: CheckResult = failed.length ? "divergencia" : unsure.length ? "inconclusivo" : "conforme";
  const curable = failed.length > 0 && failed.every((c) => c.label === "Situação declarada" || c.label.startsWith("Validade"));
  const recommendation: Recommendation = result === "conforme" ? "nenhuma" : result === "inconclusivo" ? "conferir"
    : FISCAL.includes(k) && i.bidder.size === "me_epp" && curable ? "regularizacao_me_epp" : "diligencia";
  const why = (failed.length ? failed : unsure).map((c) => c.detail).join(" ");
  const authenticity = CERTIFICATE[k] || k === "cnpj" ? " A autenticidade não foi verificada no órgão emissor." : "";
  return {
    result, recommendation, checks, evidences: best.evidences.slice(0, 20), coverageComplete,
    rationale: `${result === "conforme" ? `Todas as ${checks.length} verificações passaram.` : why}${authenticity}`.slice(0, 1500),
  };
}
