/**
 * Verificação determinística da habilitação: requisito × documentos lidos de UM licitante.
 *
 * Regras de honestidade:
 *  - palavra encontrada nunca basta: "conforme" exige que TODAS as verificações elementares (tipo do documento, titular, prazo,
 *    natureza) passem, com trecho e página; o que depende de julgamento técnico ou semântico fica "inconclusivo";
 *  - "não localizado" fala da busca nas páginas lidas, nunca da inexistência do documento; leitura incompleta ⇒ "inconclusivo";
 *  - nada aqui consulta o órgão emissor: autenticidade fica sempre para conferência.
 */
import {
  ageCheck, AGE_LABEL, bad, citedIn, continuationCheck, councilOf, doubt, holderOf, isCertificateKind, issuerOf, natureOf, ok, OTHER_SUBJECT, partsOf, registrationOf, scopeOf, validityCheck, validityOf, voidOf, VALID_DAYS, VALID_UNTIL, VALIDITY_LABEL,
  type CertificateKind, type Check, type DocumentPart, type Validity,
} from "./documentParts";
import { balanceChecks, financialChecks, mentionsBalance } from "./statements";
import { br, compareDecimal, evidenceAt, findAll, fold, foldKeep, looksLikeInstruction, parseDecimal, rx, sumDecimal } from "./textTools";
import { normalizeUnit, QUANTITY_RE } from "./requirementMatrix";
import {
  hasText, isReadable, type Bidder, type CheckResult, type Evidence, type Finding, type JudgmentSettings, type PageText, type Recommendation, type Requirement, type RequirementKind,
} from "./types";

export { computeIndices, readFigures } from "./statements";
export const QUALIFICATION_RULES_VERSION = "habilitacao-5";
/** Abaixo disto, um texto obtido por OCR não sustenta "conforme" sozinho. */
export const MIN_OCR_CONFIDENCE = 85;

export type RuleFinding = Pick<Finding, "result" | "recommendation" | "rationale" | "checks" | "evidences" | "coverageComplete">;
export interface AnalysisInput {
  readonly requirement: Requirement; readonly bidder: Bidder; readonly settings: JudgmentSettings;
  /** Só páginas do pacote de habilitação deste licitante, versões vigentes. */
  readonly pages: readonly PageText[];
  /** Documentos ainda não lidos por inteiro. */
  readonly unreadDocuments: number;
  readonly documentCount: number;
  /** Páginas sem leitura; `analyzeRequirement` as separa de `pages`. */
  readonly unreadPages?: readonly PageText[];
  /** Há retificação que a matriz ainda não consolidou: nada pode ser dado como conforme. */
  readonly pendingCorrection?: boolean;
}

const FISCAL: readonly RequirementKind[] = ["cnd_federal", "cnd_estadual", "cnd_municipal", "crf_fgts", "cndt"];
/** Só para achar MENÇÃO ao documento; o documento em si é reconhecido pelo título. */
const MENTION: Readonly<Record<CertificateKind, RegExp>> = {
  cnd_federal: rx("certidao [^.]{0,60}(tributos federais|divida ativa da uniao|creditos tributarios federais|fazenda (federal|nacional))"),
  cnd_estadual: rx("certidao [^.]{0,90}(estadual|estaduais)"), cnd_municipal: rx("certidao [^.]{0,90}(municipal|municipais)"),
  crf_fgts: rx("certificado de regularidade do fgts|certidao [^.]{0,60}fgts"), cndt: rx("certidao [^.]{0,60}debitos trabalhistas"),
  falencia: rx("certidao [^.]{0,120}(falencia|recuperacao judicial|concordata)"), registro_profissional: rx("(certidao|registro) [^.]{0,120}(\\bcrea\\b|\\bcau\\b|\\bcft\\b|conselho regional)"),
};
const GENERIC_CERTIFICATE = "Tipo do documento";

const readingChecks = (p: PageText): Check[] => [
  ...(p.state === "ocr" && (p.confidence ?? 0) < MIN_OCR_CONFIDENCE ? [doubt("Qualidade da leitura", `Página lida por OCR com confiança de ${p.confidence ?? 0}%.`)] : []),
  ...(isReadable(p.state) ? [] : [doubt("Qualidade da leitura", "A página traz também uma imagem que não foi lida. Confira no original.")]),
  ...(looksLikeInstruction(p.text) ? [doubt("Conteúdo da página", "A página contém texto que parece uma instrução para sistemas. Ele não foi obedecido; confira o original.")] : []),
];

interface Candidate { readonly checks: Check[]; readonly evidences: Evidence[]; readonly validity?: Validity }
const score = (c: Candidate): number => c.checks.reduce((a, x) => a - (x.outcome === "falha" ? 100 : x.outcome === "duvida" ? 1 : 0), 0);
const outcomeOf = (c: Candidate, label: string) => c.checks.find((x) => x.label === label)?.outcome;

/** Enquanto a cláusula tem dúvida em aberto, o prazo dela não acusa ninguém. */
const unsettled = (r: Requirement, c: Check): Check => (c.outcome === "falha" && r.ambiguities.length ? { ...c, outcome: "duvida" } : c);
function certificateCandidate(i: AnalysisInput, part: DocumentPart, kind: CertificateKind): Candidate {
  const validity = validityOf(part, i.requirement.params.defaultValidityDays ?? i.requirement.params.maxAgeDays), maxAge = i.requirement.params.maxAgeDays, valid = findAll(part.folded, VALID_UNTIL)[0] ?? findAll(part.folded, VALID_DAYS)[0], titleLength = part.title.length;
  return {
    validity,
    checks: [ok(GENERIC_CERTIFICATE, `Página ${part.page.page}`), holderOf(part.text, i.bidder), validityCheck(validity, i.settings.referenceDate), ...(maxAge ? [unsettled(i.requirement, ageCheck(validity, maxAge, i.settings.referenceDate))] : []), ...(kind === "registro_profissional" ? [registrationOf(part), ...councilOf(part, `${i.requirement.title} ${i.requirement.excerpt}`)] : [natureOf(part)]), ...scopeOf(part), ...voidOf(part), ...issuerOf(part), ...continuationCheck(part, i.pages, i.unreadPages), ...readingChecks(part.page)],
    evidences: [evidenceAt(part.page, part.titleAt, titleLength), ...(valid ? [evidenceAt(part.page, part.start + valid.index, valid.length, 60)] : [])],
  };
}

/** Linha de certidão positiva que não foi reconhecida como documento deste ou de outro tipo: nunca passa em silêncio. */
const LOOSE_POSITIVE = /^.{0,25}\bpositiva de (debito|falencia|distribui|tributo)/;
function loosePositive(i: AnalysisInput, parts: readonly DocumentPart[], kind: CertificateKind): Check[] {
  for (const p of i.pages) {
    let at = 0;
    for (const raw of p.text.split("\n")) {
      const f = foldKeep(raw).trim(), inside = parts.find((x) => x.page === p && at >= x.start && at < x.end);
      if (LOOSE_POSITIVE.test(f) && !/efeitos? (de )?negativ/.test(f) && inside?.kind !== kind && (!inside || inside.kind === null || !/positiv/.test(inside.title)) && holderOf(inside?.text ?? p.text, i.bidder).outcome !== "falha")
        return [doubt("Outra certidão no pacote", `Página ${p.page}: há uma certidão positiva cujo tipo não foi reconhecido. Confira se é a mesma exigência.`)];
      at += raw.length + 1;
    }
  }
  return [];
}
function certificate(i: AnalysisInput, kind: CertificateKind): Candidate | null {
  const parts = i.pages.flatMap(partsOf), mine = parts.filter((x) => x.kind === kind).map((x) => certificateCandidate(i, x, kind));
  const own = mine.filter((c) => outcomeOf(c, "Titular do documento") !== "falha");
  // Certidão deste licitante cujo tipo não foi reconhecido pode ser justamente esta, mais nova: nesse caso ninguém é acusado.
  const court = /judicia|distribui|civel|civeis|tribunal/, unknown = parts.find((x) => x.form === "certidao" && x.kind === null && !/acervo/.test(x.title) && holderOf(x.text, i.bidder).outcome !== "falha" && (kind === "falencia" ? court.test(x.folded) : !court.test(x.title)));
  if (own.length) {
    const picked = pickCertificate(own, i.settings.referenceDate), rival = unknown && !OTHER_SUBJECT.test(unknown.title) && picked.checks.some((x) => x.outcome === "falha");
    const c = rival ? { ...picked, checks: [...picked.checks.map((x) => (x.outcome === "falha" ? { ...x, outcome: "duvida" as const } : x)), doubt("Outra certidão no pacote", `Página ${unknown.page.page}: há outra certidão, de tipo não reconhecido. Confira se é a versão atual desta.`)] } : picked;
    return { ...c, checks: [...c.checks, ...loosePositive(i, parts, kind)] };
  }
  if (mine.length) return mine[mine.length - 1];
  const re = MENTION[kind];
  const protocol = parts.find((x) => x.form === "protocolo" && findAll(x.folded, re).length);
  if (protocol) return { checks: [bad(GENERIC_CERTIFICATE, `Página ${protocol.page.page}: é um protocolo ou pedido, não a certidão.`)], evidences: [evidenceAt(protocol.page, protocol.titleAt, protocol.title.length)] };
  // Certidão com título que não diz o tipo (nem o emissor): pode ser esta, uma pessoa confere.
  const generic = parts.find((x) => x.form === "certidao" && x.kind === null && findAll(x.folded, re).length);
  if (generic) { const c = certificateCandidate(i, generic, kind); return { ...c, checks: [doubt(GENERIC_CERTIFICATE, `Página ${generic.page.page}: há uma certidão, mas o título não deixa claro de que tipo é.`), ...c.checks.slice(1)] }; }
  for (const p of i.pages) {
    const hit = findAll(foldKeep(p.text), re)[0];
    if (hit) return { checks: [doubt(GENERIC_CERTIFICATE, `Página ${p.page}: há menção a esta certidão, mas o documento em si não foi reconhecido.`)], evidences: [evidenceAt(p, hit.index, hit.length)] };
  }
  // Há certidão deste licitante cujo tipo não foi reconhecido: pode ser esta, então nunca se diz que falta.
  if (unknown) return { checks: [doubt(GENERIC_CERTIFICATE, `Página ${unknown.page.page}: há uma certidão cujo tipo não foi reconhecido ("${unknown.page.text.slice(unknown.titleAt, unknown.titleAt + 90).split("\n")[0].trim()}"). Confira se é esta.`)], evidences: [evidenceAt(unknown.page, unknown.titleAt, unknown.title.length)] };
  return null;
}
/** Mais de uma certidão do mesmo tipo: vale a emissão mais recente até o marco. Sem como ordenar, resultado contrário é dúvida. */
function pickCertificate(all: readonly Candidate[], reference: string | null): Candidate {
  if (all.length === 1) return all[0];
  const best = all.reduce((a, b) => (score(b) >= score(a) ? b : a));
  const substantive = (c: Candidate) => c.checks.some((x) => x.outcome === "falha" && x.label !== VALIDITY_LABEL) || c.checks.some((x) => x.outcome === "duvida" && (x.label === "Situação declarada" || x.label === "Vigência do documento"));
  if (!all.some(substantive)) return best;
  const issued = all.map((c) => c.validity?.issued ?? null), inTime = all.filter((c) => c.validity?.issued && (!reference || c.validity.issued <= reference));
  if (issued.every((d) => d !== null) && inTime.length === all.length) {
    const top = [...all].sort((a, b) => (a.validity!.issued! < b.validity!.issued! ? 1 : -1));
    if (top[0].validity!.issued !== top[1].validity!.issued) return { ...top[0], evidences: [...top[0].evidences, ...top[1].evidences].slice(0, 6) };
  }
  if (all.every(substantive)) return best;
  return { ...best, checks: [...best.checks, doubt("Certidões em conflito", "Há mais de uma certidão deste tipo com resultados diferentes, e a mais recente não foi identificada com segurança.")], evidences: all.flatMap((c) => c.evidences).slice(0, 12) };
}

const DOCUMENT_PATTERNS: Readonly<Partial<Record<RequirementKind, { re: RegExp; pending: string }>>> = {
  ato_constitutivo: { re: rx("contrato social|estatuto social|ato constitutivo|requerimento de empresario|alteracao contratual"), pending: "Confira a compatibilidade do objeto social com a contratação, os poderes de quem assina e a última alteração consolidada." },
  representacao: { re: rx("procuracao|carta de credenciamento|credenciamento de representante|outorga(m)? [^.]{0,40}poderes"), pending: "Confira quem assina, se tem poderes para o ato, a validade e a assinatura da procuração." },
  decl_menor: { re: rx("(trabalho noturno, perigoso|menor(es)? de (18|dezoito)|xxxiii do (caput do )?art)"), pending: "Confira a assinatura e se a declaração segue o modelo do instrumento." },
  visita_tecnica: { re: rx("(atestado|declaracao|termo)[^.]{0,60}(visita|vistoria)|conhecimento das condicoes"), pending: "Confira a assinatura e a forma aceita pelo instrumento." },
  acervo: { re: rx("certidao de acervo tecnico|acervo tecnico|\\bcat\\b [^.]{0,20}\\d"), pending: "Capacidade técnico-profissional é do profissional, não da empresa: confira o nome, o serviço, o registro no conselho e o vínculo com o licitante." },
  vinculo_profissional: { re: rx("carteira de trabalho|\\bctps\\b|contrato de prestacao de servicos|declaracao de (contratacao|disponibilidade|compromisso)|vinculo empregaticio|quadro (tecnico|permanente)"), pending: "Confira se o profissional é o mesmo do acervo técnico e se a forma do vínculo (sócio, empregado, contrato ou declaração de contratação futura) é aceita pelo instrumento." },
};
/** Documento cujo conteúdo depende de leitura de pessoa: nunca sai "conforme" por regra. */
function declaration(i: AnalysisInput, kind: RequirementKind): Candidate[] {
  const spec = DOCUMENT_PATTERNS[kind]!;
  return i.pages.flatMap((p) => {
    const f = foldKeep(p.text), hit = findAll(f, spec.re)[0];
    return hit ? [{ checks: [ok("Tipo do documento", `Página ${p.page}`), citedIn(p, i.bidder), doubt("Conteúdo", spec.pending), ...readingChecks(p)], evidences: [evidenceAt(p, hit.index, hit.length)] }] : [];
  });
}

/** Campo "Situação especial" do comprovante do CNPJ preenchido. */
const SPECIAL_STATUS = /\bfalid[ao]\b|\bfalencia\b|recuperacao\s+(extra)?judicial|situacao\s+especial[^]{0,160}\b(liquidacao|intervencao|espolio|encerramento)\b/;
/** Qualquer valor no campo que não seja a linha de asteriscos. */
function specialStatusFilled(text: string): boolean {
  const lines = text.split("\n").map(foldKeep), at = lines.findIndex((l) => /situacao\s+especial/.test(l) && !/^\W*data da situacao\s+especial/.test(l)); if (at < 0) return false;
  const rest = lines[at].replace(/^.*?situacao\s+especial/, "").replace(/(motivo|data) d[ae] situacao\s+especial/g, "").trim(), next = lines.slice(at + 1).map((l) => l.trim()).find((l) => l && !/^\W*data da situacao\s+especial/.test(l)) ?? "", value = rest.replace(/^[\s:.-]+/, "") || next;
  return /[a-z]{3}/.test(value) && !/^(aprovado|emitido|consulta|pagina|motivo|data)/.test(value);
}
function registration(i: AnalysisInput): Candidate[] {
  const cards = i.pages.flatMap((p) => {
    const f = foldKeep(p.text), hit = findAll(f, rx("comprovante de inscricao e de situacao cadastral|cadastro nacional da pessoa juridica"))[0];
    if (!hit || !/situacao\s+cadastral|numero\s+de\s+inscricao/.test(f)) return [];
    const st = /situacao\s+cadastral[^a-z]{0,20}(ativa|baixada|inapta|suspensa|nula)/.exec(f);
    return [{ checks: [ok("Tipo do documento", `Página ${p.page}`), holderOf(p.text, i.bidder),
      st ? (st[1] === "ativa" ? ok("Situação cadastral", "Ativa.") : bad("Situação cadastral", `Situação ${st[1]}.`)) : doubt("Situação cadastral", "Não foi lida no comprovante."),
      ...(SPECIAL_STATUS.test(f) || specialStatusFilled(p.text) ? [doubt("Situação especial", "O comprovante traz situação especial (como falência, recuperação judicial, liquidação ou intervenção). Confira no original.")] : []), ...readingChecks(p)],
    evidences: [evidenceAt(p, hit.index, hit.length), ...(st ? [evidenceAt(p, st.index, st[0].length, 40)] : [])] }];
  });
  const mine = cards.filter((c) => outcomeOf(c, "Titular do documento") !== "falha"), states = new Set(mine.map((c) => outcomeOf(c, "Situação cadastral")));
  // Dois cartões com situações diferentes: qual é o atual, uma pessoa confere.
  return states.size > 1 ? mine.map((c) => ({ ...c, checks: [...c.checks.filter((x) => x.label !== "Situação cadastral"), doubt("Situação cadastral", "Há mais de um comprovante, com situações diferentes. Confira qual é o mais recente.")] })) : cards;
}

/** Atestados: a conta é feita em código; se o objeto é semelhante é julgamento, nunca conclusão automática. */
function attestations(i: AnalysisInput): Candidate[] {
  const { minQuantity, unit, sumAllowed } = i.requirement.params;
  const evidences: Evidence[] = [], amounts: string[] = [], checks: Check[] = [], seen = new Set<string>();
  let foreign = 0, unclearHolder = false, found = 0, repeated = 0, unknownIssuer = false; const several: string[] = [];
  for (const p of i.pages) {
    const f = foldKeep(p.text), hit = findAll(f, rx("atestado (de )?(capacidade|aptidao)|atesta(mos)?[^.]{0,80}(executou|forneceu|prestou|empresa)"))[0];
    if (!hit) continue;
    const holder = citedIn(p, i.bidder); evidences.push(evidenceAt(p, hit.index, hit.length));
    if (holder.outcome === "falha") { foreign++; continue; }
    // O mesmo atestado juntado duas vezes conta uma vez.
    const same = fold(p.text); if (seen.has(same)) { repeated++; continue; } seen.add(same);
    found++; if (holder.outcome === "duvida") unclearHolder = true;
    checks.push(...readingChecks(p));
    if (findAll(f, rx("rescindid|rescisao|inexecucao|parcialmente executad|execucao parcial|insatisfatori")).length) checks.push(doubt("Execução atestada", `Página ${p.page}: o texto cita rescisão, inexecução ou execução parcial.`));
    if (findAll(f, rx("atesta(mos)? (que )?(a )?nossa|nossa empresa|declaramos que executamos")).length) unknownIssuer = true;
    const qs = [...p.text.matchAll(QUANTITY_RE)].filter((q) => !unit || normalizeUnit(q[2]) === unit);
    const values = [...new Set(qs.map((q) => parseDecimal(q[1])).filter((v): v is string => v !== null))];
    if (qs.length) evidences.push(evidenceAt(p, qs[0].index, qs[0][0].length, 60));
    if (values.length > 1) several.push(`página ${p.page}: ${values.slice(0, 5).map(br).join(", ")}`); else if (values.length) amounts.push(values[0]);
  }
  if (evidences.length === 0) return [];
  if (!found) return [{ checks: [bad("Titular do atestado", `${foreign} atestado(s) em nome de outra empresa.`)], evidences: evidences.slice(0, 12) }];
  checks.unshift(ok("Atestado localizado", `${found} atestado(s)${repeated ? `; ${repeated} repetido(s) não contado(s)` : ""}.`));
  if (unclearHolder) checks.push(doubt("Titular do atestado", "Há atestado em nome de outro estabelecimento ou sem CNPJ legível."));
  if (unknownIssuer) checks.push(doubt("Emitente do atestado", "O texto parece emitido pelo próprio licitante. Atestado é de terceiro."));
  const u = unit ?? "", label = "Quantidade comprovada";
  if (minQuantity && !unit) checks.push(doubt("Unidade exigida", "A matriz não diz a unidade da quantidade mínima: a comparação não prova o atendimento."));
  if (!minQuantity) checks.push(doubt("Quantidade mínima", "A matriz não tem quantidade mínima para comparar."));
  else {
    const top = amounts.length ? amounts.reduce((a, b) => (compareDecimal(b, a) > 0 ? b : a)) : null, total = sumDecimal(amounts);
    if (top !== null && compareDecimal(top, minQuantity) >= 0) checks.push(ok(label, `Maior atestado: ${br(top)} ${u}; mínimo: ${br(minQuantity)} ${u}.`));
    else if (several.length) checks.push(doubt(label, `Há mais de uma quantidade em ${u || "unidade compatível"} no mesmo atestado (${several.slice(0, 4).join("; ")}). Informe qual é a do serviço exigido; mínimo: ${br(minQuantity)} ${u}.`));
    else if (top === null) checks.push(doubt(label, `Nenhuma quantidade em ${u || "unidade compatível"} foi lida nos atestados.`));
    else if (compareDecimal(total, minQuantity) >= 0) {
      checks.push(sumAllowed === true ? ok(label, `Soma: ${br(total)} ${u}; mínimo: ${br(minQuantity)} ${u}. O instrumento admite somar.`)
        : sumAllowed === false ? bad(label, `Nenhum atestado alcança sozinho ${br(minQuantity)} ${u} e o instrumento não admite soma (soma: ${br(total)}).`)
          : doubt(label, `Só a soma (${br(total)} ${u}) alcança o mínimo de ${br(minQuantity)} ${u}. Confirme se o instrumento admite somar.`));
    } else checks.push(bad(label, `Quantidade lida nos atestados: ${br(total)} ${u}, abaixo do mínimo de ${br(minQuantity)} ${u}.`));
  }
  checks.push(doubt("Semelhança do objeto", "A semelhança entre o objeto do atestado e o da licitação precisa ser avaliada por pessoa."));
  return [{ checks, evidences: evidences.slice(0, 12) }];
}

function accounting(i: AnalysisInput, kind: "balanco" | "indices" | "patrimonio_liquido"): Candidate[] {
  const r = kind === "balanco" ? balanceChecks(i) : financialChecks(i, kind);
  if (r) { const pages = i.pages.filter((p) => r.evidences.some((e) => e.documentId === p.documentId && e.page === p.page)); return [{ checks: [...r.checks, ...pages.flatMap(readingChecks).slice(0, 4)], evidences: r.evidences }]; }
  for (const p of i.pages) { const h = mentionsBalance(p); if (h) return [{ checks: [doubt("Tipo do documento", `Página ${p.page}: o balanço é citado, mas a demonstração com as contas e valores não foi reconhecida.`)], evidences: [evidenceAt(p, h.index, h.length)] }]; }
  return [];
}

/** "lote 1 a 3, 7" ⇒ 1, 2, 3 e 7. */
export function lotNumbers(l: string): number[] {
  return [...l.matchAll(/(\d{1,4})(?:\s*(?:a|-|ate|até)\s*(\d{1,4}))?/g)].flatMap((m) => { const a = Number(m[1]), b = m[2] ? Number(m[2]) : a; return b >= a ? Array.from({ length: Math.min(500, b - a + 1) }, (_, k) => a + k) : [a, b]; });
}
const lotWord = (l: string): string | null => /\b(lote|item|iten|grupo)/.exec(fold(l))?.[1].replace("iten", "item") ?? null;
/** Só exclui quando as duas pontas falam da mesma divisão ("lote" com "lote"): na dúvida, a exigência vale. */
export function lotsMatch(a: string, b: string): boolean {
  const x = lotNumbers(a), y = lotNumbers(b), wa = lotWord(a), wb = lotWord(b);
  return !x.length || !y.length || (wa !== null && wb !== null && wa !== wb) || x.some((n) => y.includes(n));
}
const LOT_LIST = /^(?:(lote|item|iten|grupo)s? )?(?:n[o.]* )?\d{1,4}(?: (?:a|ate) \d{1,4})?(?:(?: ?[,;] ?(?:e )?| e )(?:\1s? )?\d{1,4}(?: (?:a|ate) \d{1,4})?)*$/;
/** Intervalo invertido ou enorme não é lido como prova. */
const simpleLots = (l: string): boolean => LOT_LIST.test(l) && [...l.matchAll(/(\d+) (?:a|ate) (\d+)/g)].every((m) => Number(m[2]) >= Number(m[1]) && Number(m[2]) - Number(m[1]) < 500);
/** Prova sobre um lote só serve para o mesmo lote. Só compara números em rótulo simples ("Lote 1", "Lotes 1 a 3"); com qualquer outra palavra ("1A", "cota reservada", "lote 1, item 3"), só vale o rótulo igual. */
export function coversLot(declared: readonly string[], lot: string): boolean {
  const clean = (l: string) => fold(l).replace(/[º°]/g, "o").replace(/\s+/g, " ").trim(), target = clean(lot), all = declared.map(clean); if (all.includes(target)) return true;
  if (!simpleLots(target)) return false;
  const same = all.filter((l) => simpleLots(l) && lotWord(l) === lotWord(target)).flatMap(lotNumbers), wanted = lotNumbers(target);
  return wanted.length > 0 && wanted.every((n) => same.includes(n));
}
/** Dados do certame de que a conclusão depende. Mudou um deles, a conferência feita antes não vale mais. */
export function contextOf(k: RequirementKind, s: JudgmentSettings, b: Bidder): string {
  if (k === "patrimonio_liquido") return `marco ${s.referenceDate ?? "-"}; estimado ${s.estimatedValueCents ?? "-"}`;
  if (k === "balanco") return `marco ${s.referenceDate ?? "-"}; constituição recente ${b.recentCompany ?? "-"}`;
  // Contrato social, atestado, acervo e cartão do CNPJ não vencem; todo o resto pode ter prazo, inclusive o que só uma pessoa confere.
  return ["ato_constitutivo", "atestado", "acervo", "cnpj"].includes(k) ? "" : `marco ${s.referenceDate ?? "-"}`;
}
export const appliesToBidder = (r: Requirement, b: Bidder): boolean => !r.lot || b.lots.length === 0 || b.lots.some((l) => lotsMatch(l, r.lot));

export function analyzeRequirement(i: AnalysisInput): RuleFinding {
  const r = i.requirement, readable = i.pages.filter(hasText);
  const unread = i.pages.filter((p) => !isReadable(p.state)).length;
  const coverageComplete = i.documentCount > 0 && i.unreadDocuments === 0 && unread === 0;
  const base = { evidences: [] as Evidence[], coverageComplete };
  if (r.applicability === "nao_aplicavel") return { ...base, result: "nao_aplicavel", recommendation: "nenhuma", rationale: "Marcado como não aplicável na matriz.", checks: [] };
  if (!appliesToBidder(r, i.bidder)) return { ...base, result: "nao_aplicavel", recommendation: "nenhuma", rationale: `A exigência é do ${r.lot}, em que este licitante não participa.`, checks: [] };
  if (i.documentCount === 0) return { ...base, result: "nao_analisado", recommendation: "nenhuma", rationale: "Nenhum documento de habilitação foi recebido para este licitante.", checks: [] };
  if (r.kind === "outro") return { ...base, result: "nao_analisado", recommendation: "conferir", rationale: "Exigência fora das regras automáticas: precisa de conferência de uma pessoa ou de análise assistida.", checks: [] };

  const input = { ...i, pages: readable, unreadPages: i.pages.filter((p) => !isReadable(p.state)) };
  const k = r.kind;
  const single = isCertificateKind(k) ? certificate(input, k) : null;
  const candidates = isCertificateKind(k) ? (single ? [single] : []) : DOCUMENT_PATTERNS[k] ? declaration(input, k)
    : k === "cnpj" ? registration(input) : k === "atestado" ? attestations(input) : k === "balanco" || k === "indices" || k === "patrimonio_liquido" ? accounting(input, k) : [];
  const where = `${readable.length} página(s) lida(s) em ${i.documentCount} documento(s)`;
  if (!candidates.length) {
    if (!coverageComplete) {
      return { ...base, result: "inconclusivo", recommendation: "conferir", checks: [],
        rationale: `Nada foi localizado em ${where}, mas a leitura está incompleta: ${unread} página(s) sem leitura e ${i.unreadDocuments} documento(s) por terminar. Não é possível dizer que o documento falta.` };
    }
    // Exigência que talvez nem se aplique não vira pedido ao licitante.
    if (r.applicability === "a_definir") return { ...base, result: "inconclusivo", recommendation: "conferir", checks: [doubt("Aplicabilidade", "A matriz ainda não diz se a exigência se aplica.")], rationale: `Não localizado em ${where}, e a exigência só vale em situação específica. Diga na lista de requisitos se ela se aplica.` };
    return { ...base, result: "nao_localizado", recommendation: "diligencia", checks: [],
      rationale: `Não localizado em ${where}. Isso não prova que o documento não exista: ele pode ter outro nome ou estar em outro arquivo.` };
  }
  // Entre várias candidatas (documento repetido ou reapresentado), vale a que passa em mais verificações; empate ⇒ a última.
  const best = candidates.reduce((a, b) => (score(b) >= score(a) ? b : a));
  const checks = [...best.checks];
  if (r.ambiguities.length) checks.push(doubt("Exigência com dúvida em aberto", `A matriz ainda não resolveu: ${r.ambiguities.slice(0, 3).join(" ")}`));
  if (i.pendingCorrection) checks.push(doubt("Retificação não consolidada", "Há retificação do instrumento que ainda não foi conferida na matriz."));
  if (r.applicability === "a_definir") checks.push(doubt("Aplicabilidade", "A matriz ainda não diz se a exigência se aplica."));
  const failed = checks.filter((c) => c.outcome === "falha"), unsure = checks.filter((c) => c.outcome === "duvida");
  const result: CheckResult = failed.length && r.applicability !== "a_definir" ? "divergencia" : unsure.length ? "inconclusivo" : "conforme";
  const curable = failed.length > 0 && failed.every((c) => c.label === "Situação declarada" || c.label === VALIDITY_LABEL || c.label === AGE_LABEL);
  const recommendation: Recommendation = result === "conforme" ? "nenhuma" : result === "inconclusivo" ? "conferir"
    : FISCAL.includes(k) && i.bidder.size === "me_epp" && curable ? "regularizacao_me_epp" : "diligencia";
  const why = (failed.length ? failed : unsure).map((c) => c.detail).join(" ");
  const place = k === "cnd_municipal" ? " Confira se é do município da sede do licitante." : k === "cnd_estadual" ? " Confira se é do estado da sede do licitante." : "";
  const authenticity = isCertificateKind(k) || k === "cnpj" ? ` A autenticidade não foi verificada no órgão emissor.${place}` : "";
  return {
    result, recommendation, checks, evidences: best.evidences.slice(0, 20), coverageComplete,
    rationale: `${result === "conforme" ? `Todas as ${checks.length} verificações passaram.` : why}${authenticity}`.slice(0, 1500),
  };
}
