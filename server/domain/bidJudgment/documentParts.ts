/**
 * Divide a página lida em documentos e lê, em cada um, tipo, titular, natureza, situação e prazo.
 *
 * Uma página pode trazer dois documentos, a guia de um terceiro ou o protocolo do pedido. Por isso cada dado é lido só dentro
 * do próprio documento, e cada documento tem um único tipo. Sinal contraditório vira dúvida: nunca se escolhe o lado favorável.
 */
import { addDays, cnpjRoot, cnpjsIn, datesIn, daysBetween, findAll, foldKeep, formatCnpj, formatDate, rx } from "./textTools";
import type { Bidder, Finding, PageText, RequirementKind } from "./types";

export type Check = Finding["checks"][number];
export const ok = (label: string, detail = ""): Check => ({ label, outcome: "ok", detail: detail.slice(0, 500) });
export const bad = (label: string, detail: string): Check => ({ label, outcome: "falha", detail: detail.slice(0, 500) });
export const doubt = (label: string, detail: string): Check => ({ label, outcome: "duvida", detail: detail.slice(0, 500) });

export const CERTIFICATE_KINDS = ["cnd_federal", "cnd_estadual", "cnd_municipal", "crf_fgts", "cndt", "falencia", "registro_profissional"] as const satisfies readonly RequirementKind[];
export type CertificateKind = (typeof CERTIFICATE_KINDS)[number];
export const isCertificateKind = (k: RequirementKind): k is CertificateKind => (CERTIFICATE_KINDS as readonly string[]).includes(k);

export interface DocumentPart {
  readonly page: PageText; /** Posição do título e do trecho dentro da página. */ readonly titleAt: number; readonly start: number; readonly end: number;
  readonly text: string; readonly folded: string; /** Título, sem acento. */ readonly title: string;
  readonly form: "certidao" | "protocolo" | "declaracao" | "outro"; readonly kind: CertificateKind | null;
}

interface Line { readonly at: number; readonly raw: string; readonly f: string }
const linesOf = (t: string): Line[] => { let at = 0; return t.split("\n").map((raw) => { const l = { at, raw, f: foldKeep(raw).trim() }; at += raw.length + 1; return l; }); };
const lead = "^[^a-z0-9]{0,4}";
const CERTIFICATE_TITLE = new RegExp(`${lead}(certidao|certificado|cndt?\\b|crf\\b)`);
const CERTIFICATE_WORDS = /negativa|positiva|regularidade|debito|nada consta|falencia|recuperacao judicial|concordata|registro|quitacao|distribui|tribut|fiscal|judicial|civel|^[^a-z0-9]{0,4}cndt?\b/;
/** Frase do corpo que começa com "Certidão ...": não abre documento novo. */
const SENTENCE = /^[^a-z0-9]{0,4}(certidao|certificado)( negativa| positiva)?( de debitos)? (emitid|expedid|e? ?valid|so |sera|tem |nao |obtid|pode|deve|requerid|solicitad|anterior|acima|via |(numero|n[o.º]*) ?[\d./-]+,? (foi|e|esta|sera|emitid|expedid|valid))/;
/** "CERTIDÃO" ou "CERTIDÃO Nº 55/2027" sozinha: o que ela é vem na linha seguinte. */
const BARE_TITLE = /^[^a-z0-9]{0,4}(certidao|certificado)( (numero|n[o.º°]*)? ?[\d./-]+)?[^a-z0-9]*$/;
/** Modelo de certidão estadual cujo título não tem a palavra "certidão". */
const DEBT_TITLE = new RegExp(`${lead}debitos tributarios (nao )?inscritos`);
const PROTOCOL_TITLE = new RegExp(`${lead}(protocolo|comprovante de (solicitacao|protocolo|requerimento|agendamento)|recibo (de|do) (solicitacao|protocolo|requerimento|pedido)|requerimento (de|para) (certidao|emissao)|requerimento$|solicitacao (de|para)|pedido de (certidao|emissao))`);
const DECLARATION_TITLE = new RegExp(`${lead}(declaracao|declaracoes|termo de (declaracao|compromisso))`);
const OTHER_TITLE = new RegExp(`${lead}(guia de|boleto|gps\\b|darf\\b|documento de arrecadacao|atestado|contrato social|balanco patrimonial|demonstra(cao|coes) d|comprovante de inscricao|procuracao|proposta|nota fiscal|recibo de entrega|indice\\b|sumario\\b)`);
const ISSUER = /prefeitura|municipio de|governo|secretaria|ministerio|receita (federal|estadual)|poder judiciario|tribunal|justica|caixa economica|republica federativa|conselho (regional|federal)|\bestado d[aoe]\b|procuradoria|comarca|distribuidor/;

const ISSUER_LINE = /^[^a-z0-9]{0,4}(estado d[aoe] |prefeitura|municipio de|governo|secretaria|ministerio|receita|poder judiciario|tribunal|justica|procuradoria|conselho)/;

const titleForm = (l: Line, next: string): DocumentPart["form"] | null => {
  const upper = /^[^\p{L}\d]*\p{Lu}/u.test(l.raw); if (!upper || l.f.length > 220) return null;
  if (PROTOCOL_TITLE.test(l.f)) return "protocolo";
  if (DECLARATION_TITLE.test(l.f)) return "declaracao";
  // Linha toda em maiúsculas é título, ainda que siga "emitida em ..." nela mesma.
  const capitals = !/\p{Ll}/u.test(l.raw), named = CERTIFICATE_WORDS.test(l.f) || (BARE_TITLE.test(l.f) && CERTIFICATE_WORDS.test(next));
  if (CERTIFICATE_TITLE.test(l.f) && named && (capitals || BARE_TITLE.test(l.f) || !SENTENCE.test(l.f))) return "certidao";
  if (DEBT_TITLE.test(l.f)) return "certidao";
  return OTHER_TITLE.test(l.f) ? "outro" : null;
};

const COUNCILS: readonly [string, RegExp][] = [
  ["CREA", /\bcrea\b|engenharia/], ["CAU", /\bcau\b|arquitetura/], ["CFT", /\bcft\b|\bcrt\b|tecnicos industriais/], ["CRA", /\bcra\b|conselho (regional|federal) de administracao/], ["CRC", /\bcrc\b|contabilidade/],
  ["CRQ", /\bcrq\b|quimica/], ["CRMV", /\bcrmv\b|medicina veterinaria/], ["CRM", /\bcrm\b|conselho (regional|federal) de medicina(?! veterinaria)/], ["CRF", /conselho (regional|federal) de farmacia/], ["COREN", /\bcoren\b|enfermagem/],
  ["CRO", /\bcro\b|odontologia/], ["CRN", /\bcrn\b|nutri(cao|cionistas)/], ["CRBIO", /\bcrbio\b|biologia/], ["OAB", /\boab\b|ordem dos advogados/],
];
export const councilsOf = (folded: string): string[] => COUNCILS.filter(([, re]) => re.test(folded)).map(([n]) => n);

/** Certidão de outro assunto do mesmo emissor: não prova a regularidade fiscal da empresa. */
export const OTHER_SUBJECT = /ambienta|(?<!dados )cadastra(l|is)|contribuicao de melhoria|alvara|posturas|\bcustas\b|\bder\b|penalidade|sanc(ao|oes)|impediment|inidone|licitar|\bagua\b|esgoto|transito|\bobras?\b|construcao civil|^(?!.*(\bicms\b|\biss|\biptu\b|tribut)).*\b(itbi|itcmd|ipva|multas?)\b|regularidade tecnica|farmac|sanitari|criminal|criminais|eleitora|protesto|antecedente|imovel rural|territorial rural|contribuicoes previdenciarias|baixa de|localizacao|uso do solo|numero oficial|tempo de|contribuicao previdenciaria de servidor/;
/** Título que fala de tributo ou débito em geral; "certidão negativa" sozinha também serve. */
const TAX_TITLE = /debito|tribut|fiscal|fazenda|divida ativa|\biss(qn)?\b|imposto|\biptu\b|\bicms\b|quitacao|negativa (municipal|estadual|federal)|^[^a-z0-9]*(certidao|certificado|cndt?)( conjunta)?( estadual| municipal| federal)?( negativa| positiva)?( com efeitos? de negativa)?( de regularidade)?\W*((numero|n[o.º°]*)? ?[\d./-]+)?\W*$/;
/** Tipo pela ordem do mais específico ao mais geral. O emissor só decide quando o título não diz. */
function classify(title: string, issuer: string, above = issuer): CertificateKind | null {
  // "Certidão de Distribuições Cíveis" pode ou não abranger falência: quem decide é a pessoa.
  if (/falencia|recuperacao judicial|concordata/.test(title)) return "falencia";
  if (/debitos trabalhistas|\bcndt\b/.test(title)) return "cndt";
  const both = `${issuer} ${title}`;
  if (/fgts|fundo de garantia/.test(title) || (/\bcrf\b/.test(title) && /fgts|fundo de garantia|caixa economica/.test(both))) return "crf_fgts";
  if ((councilsOf(both).length > 0 || /conselho (regional|federal)/.test(both)) && /registro|quitacao/.test(title)) return "registro_profissional";
  if (/justica|judiciario|tribunal|distribuidor|judicial|civel/.test(both) && !/fazenda|tribut/.test(both)) return null;
  if (OTHER_SUBJECT.test(title) || !TAX_TITLE.test(title)) return null;
  // Saneamento, meio ambiente e trânsito emitem certidão própria com o nome do órgão no topo.
  if (/agua e esgoto|servico autonomo|companhia de agua|\bsaae\b|saneamento|instituto (de )?(agua|previdencia)|previdencia (social )?d[oe]s? (servidor|municip)|bombeiros|estradas de rodagem|\bder\b|procon|meio ambiente|ambienta|\bdetran\b|fornecedores/.test(above) && !/tribut|municipa(l|is)|estadua(l|is)/.test(title)) return null;
  if (/tributos federais|divida ativa da uniao|creditos tributarios federais|fazenda nacional/.test(title)) return "cnd_federal";
  const state = /estadua(l|is)|\bicms\b|divida ativa do estado/.test(title), city = /municipa(l|is)|\biptu\b|mobiliari|\biss(qn)?\b/.test(title);
  if (state !== city) return state ? "cnd_estadual" : "cnd_municipal";
  if (state && city) return null;
  if (/prefeitura|municipio de|secretaria municipal/.test(issuer)) return "cnd_municipal";
  if (/secretaria de estado|receita estadual|governo do estado|fazenda publica estadual|procuradoria.geral do estado|secretaria da fazenda[^.]{0,40} do estado/.test(issuer)) return "cnd_estadual";
  return /receita federal|procuradoria-geral da fazenda nacional/.test(issuer) ? "cnd_federal" : null;
}

/** Documentos de uma página. Texto antes do primeiro título (continuação da página anterior) não pertence a nenhum. */
export function partsOf(page: PageText): DocumentPart[] {
  const lines = linesOf(page.text), marks: { i: number; first: number; form: DocumentPart["form"] }[] = [];
  lines.forEach((l, i) => {
    const form = titleForm(l, lines[i + 1]?.f ?? ""); if (!form) return;
    // O nome da certidão logo abaixo de "PROTOCOLO" diz o que foi pedido, não é a certidão.
    // Título em duas linhas ("CERTIDÃO NEGATIVA" / "Certidão de débitos trabalhistas") continua o mesmo documento.
    const prev = marks[marks.length - 1]; if (prev && form === "certidao" && (prev.form === "certidao" ? i - prev.i <= 1 : prev.form === "protocolo" && i - prev.i <= 3)) return;
    let first = i; const floor = prev ? prev.i + 1 : 0;
    while (first > floor && i - first < 6 && (ISSUER.test(lines[first - 1].f) || !lines[first - 1].f)) first--;
    marks.push({ i, first, form });
  });
  return marks.map((m, k) => {
    const start = lines[m.first].at, end = k + 1 < marks.length ? lines[marks[k + 1].first].at : page.text.length;
    const text = page.text.slice(start, end), last = k + 1 < marks.length ? marks[k + 1].first : lines.length;
    let title = lines[m.i].f; const stop = /[.;:]|\bcnpj\b|\bnome\b|razao social|inscricao|certificamos|contribuinte|este documento|esta certidao|\bnao (?!inscrit)/;
    for (let j = m.i + 1; j < Math.min(last, m.i + 4); j++) { if (!lines[j].f || stop.test(lines[j].f) || stop.test(title)) break; title += ` ${lines[j].f}`; }
    const cut = title.search(/[.;:]|\bnao (?!inscrit)|este documento|esta certidao/); if (cut > 0) title = title.slice(0, cut);
    const issuer = lines.slice(m.first, m.i).map((l) => l.f).join(" ");
    // Emissor longe do título (endereço no meio, ou só no rodapé): só consultado quando o título e o topo não bastam.
    const floor = k ? marks[k - 1].i + 1 : 0, above = lines.slice(floor, m.i).map((l) => l.f).join(" "), around = [...lines.slice(floor, m.i), ...lines.slice(m.i + 1, last)].filter((l) => l.f.length <= 90 && ISSUER_LINE.test(l.f)).map((l) => l.f).join(" ");
    return { page, titleAt: lines[m.i].at, start, end, text, folded: foldKeep(text), title, form: m.form, kind: m.form === "certidao" ? classify(title, issuer, above) ?? (around ? classify(title, `${issuer} ${around}`, above) : null) ?? (/registro|quitacao/.test(title) && /conselho\s+(regional|federal)/.test(foldKeep(text)) ? "registro_profissional" : null) : null };
  });
}

// ─── Titular ─────────────────────────────────────────────────────────────────

/** Papel de quem aparece ao lado do titular: só vale na mesma linha do CNPJ. */
const SIDE_ROLE = /representante|representad[ao] p|\bsoci[ao]s?\b|administrador/;
/** "Representante legal:" sozinho na linha: quem vem na linha de baixo é o representante. */
const ROLE_LABEL = /(representante( legal)?|soci[ao]s?( administradora?)?|administradora?)\s*:\s*$/;
const NOT_HOLDER = /solicitante|requerente|juntad|procurador|contador|contabil|emitente|sacado|usuario|consulente|responsavel pel[ao] (emissao|consulta)/;
const ISSUER_FIELD = /prefeitura|municipio|secretaria|ministerio|conselho|tribunal|caixa economica|governo|orgao/;
export const COVERS_BRANCHES = rx("matriz e (suas |todas as )*filiais|todos os (seus )?estabelecimentos");
const NAME_FIELD = /^\W*(?:nome(?: empresarial| ou razao social)?|razao social|nome\/razao social|empresa|contribuinte|empregador)\s*:\s*(?=\S)/;
const namesIn = (t: string): string[] => t.split("\n").flatMap((l) => { const m = NAME_FIELD.exec(foldKeep(l)); return m ? [l.slice(m[0].length)] : []; });
const words = (s: string): string[] => (foldKeep(s).match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !["ltda", "eireli", "epp", "cnpj", "empresa", "sociedade", "limitada", "unipessoal", "industria", "comercio", "servicos"].includes(w));

/** Campo de CNPJ com letra no lugar de dígito (leitura ruim, ou o formato alfanumérico, que esta versão não confere). */
const READ_CNPJ = /(?<!\d)(\d{2}\.?\d{3}\.?\d{3}(\s?\/\s?\d{4}\s?-?\s?\d{2})?|\d{14}|\d{3}\.?\d{3}\.?\d{3}-?\d{2})(?![\d?]|[.,/-][\d?]|[a-z])/;
/** Rótulo "CNPJ" seguido de número que não forma um CNPJ: dígito faltando, separador trocado ou letra no lugar de dígito. */
function unreadCnpj(folded: string): boolean {
  return [...folded.matchAll(/\bcnpj\b/g)].some((m) => {
    const end = m.index + 4, from = folded.lastIndexOf("\n", m.index) + 1; if (NOT_HOLDER.test(folded.slice(from, end)) || SIDE_ROLE.test(folded.slice(from, end))) return false;
    const field = folded.slice(end, end + 45).replace(/^[^a-z0-9]*\n/, "").split("\n")[0];
    return !READ_CNPJ.test(field) && (field.slice(0, 34).match(/\d/g) ?? []).length >= 6;
  });
}
/** O CNPJ do licitante precisa estar no campo do titular; citado como solicitante ou ao lado de outra empresa, não identifica. */
export function holderOf(text: string, bidder: Bidder): Check {
  const label = "Titular do documento", folded = foldKeep(text), holders = new Set<string>(); let onlyCited = false;
  const re = /(?<!\d)\d{2}\.?\d{3}\.?\d{3}(?:\s?\/\s?\d{4}\s?-?\s?\d{2}|\d{6})?(?!\d|[.,/-]\d)/g;
  for (const m of text.matchAll(re)) {
    const digits = m[0].replace(/\D/g, ""), full = digits.length === 14;
    // Só a raiz ("12.345.678") vale como CNPJ quando o campo diz isso.
    const lineStart = text.lastIndexOf("\n", m.index - 1), before = folded.slice(Math.max(0, text.lastIndexOf("\n", Math.max(0, lineStart - 1)), m.index - 120), m.index);
    if (!full && !/cnpj( raiz| base)?[^a-z0-9]{0,12}$/.test(before)) continue;
    // Só dígitos, sem barra: pode ser protocolo; vale apenas no campo CNPJ.
    if (full && !m[0].includes("/") && !/cnpj([ /]*(mf|no?|numero|do contribuinte|base)\b)?[^a-z0-9]{0,12}$/.test(before)) continue;
    if (NOT_HOLDER.test(before) || SIDE_ROLE.test(folded.slice(lineStart + 1, m.index)) || ROLE_LABEL.test(before.slice(0, Math.max(0, before.length - (m.index - lineStart))))) { if (cnpjRoot(digits) === cnpjRoot(bidder.cnpj)) onlyCited = true; continue; }
    if (cnpjRoot(digits) !== cnpjRoot(bidder.cnpj) && ISSUER_FIELD.test(before)) continue;
    holders.add(digits);
  }
  const mine = [...holders].filter((c) => cnpjRoot(c) === cnpjRoot(bidder.cnpj)), others = [...holders].filter((c) => cnpjRoot(c) !== cnpjRoot(bidder.cnpj));
  const show = (xs: string[]) => xs.slice(0, 3).map((c) => (c.length === 14 ? formatCnpj(c) : c)).join(", ");
  if (unreadCnpj(text.split("\n").map(foldKeep).join("\n"))) return doubt(label, "Há um CNPJ que não foi lido por inteiro neste documento. Confira no original se o titular é o licitante.");
  if (others.length && !mine.length) return bad(label, `O CNPJ do documento (${show(others)}) não é o do licitante (${formatCnpj(bidder.cnpj)}).`);
  if (others.length) return doubt(label, `O documento cita mais de uma empresa (${show([...mine, ...others])}). Confira quem é o titular.`);
  if (!mine.length) return doubt(label, onlyCited ? "O CNPJ do licitante aparece só como solicitante ou emitente, não como titular." : "Nenhum CNPJ de titular foi lido neste documento.");
  const names = namesIn(text).filter((n) => words(n).length), own = words(bidder.name);
  if (names.length && own.length && !names.some((n) => words(n).some((w) => own.includes(w)))) return doubt(label, `O CNPJ é o do licitante, mas o nome no documento é "${names[0].trim().slice(0, 120)}". Confira.`);
  if (mine.includes(bidder.cnpj)) return ok(label, `CNPJ ${formatCnpj(bidder.cnpj)}`);
  return findAll(folded, COVERS_BRANCHES).length
    ? ok(label, `Emitido para ${show(mine)}, mesma empresa; o próprio documento declara valer para matriz e filiais.`)
    : doubt(label, `Emitido para ${show(mine)}, outro estabelecimento da mesma empresa (matriz ou filial). Confira se o instrumento admite.`);
}
/** Para documento que cita várias partes por natureza (atestado, contrato): basta o licitante estar citado. */
export function citedIn(p: PageText, bidder: Bidder): Check {
  const all = cnpjsIn(p.text), label = "Titular do documento";
  if (all.includes(bidder.cnpj)) return ok(label, `CNPJ ${formatCnpj(bidder.cnpj)}`);
  if (all.some((c) => cnpjRoot(c) === cnpjRoot(bidder.cnpj))) return doubt(label, "Consta outro estabelecimento da mesma empresa (matriz ou filial). Confira se o instrumento admite.");
  return all.length ? bad(label, `O CNPJ do documento (${all.slice(0, 3).map(formatCnpj).join(", ")}) não é o do licitante (${formatCnpj(bidder.cnpj)}).`) : doubt(label, "Nenhum CNPJ foi lido nesta página.");
}

// ─── Natureza e situação ─────────────────────────────────────────────────────

const DENIED = "(?<!(nao|nada|nem|sem|inexist[a-z]*|deixa(m)? de) )";
const ADVERSE = rx(`${DENIED}\\bconsta(m|r)? (a |o |as |os |em seu nome |contra |a existencia de |registro de |[a-z]+ ){0,4}?(debito|pendencia|distribui|aca?o|acoes|processo|inscri|divida|registro|pedido|falencia)|${DENIED}\\bconsta(m)? (do|no|como inadimplente no|como inadimplente do) (banco nacional|cadastro de inadimplentes)|${DENIED}\\b(ha|possui|foram (encontrad|localizad|identificad)[ao]s?|foi (encontrad|localizad|identificad)[ao]) (a |o |as |os |em seu nome |[a-z]+ ){0,3}?(debito|processo|acao|acoes|pendencia|distribui|pedido|divida)|${DENIED}\\bexiste(m)? (a |o |as |os |[a-z]+ ){0,3}?(debito|pendencia|distribui|acao|acoes|processo|divida|pedido)|situacao[: ]{0,3}irregular|nao (esta|se encontra|encontra-se) (em situacao )?regular`);
const FAVOURABLE = rx("nada consta|nao consta(m)?|nao existe(m)?|inexiste(m)?|situacao regular|encontra-se regular");
const EFFECT = /positiv[ao]\b[^.]{0,140}? com efeitos? (de |da )?negativ[ao]/;
/** Ressalva no corpo ou número de processo: numa certidão de distribuição, quase sempre é ação existente. */
/** Em certidão de falência, verbo de existência sem negação basta para uma pessoa conferir, mesmo havendo "nada consta" em outro trecho. */
const INSOLVENCY = rx(`${DENIED}\\bconsta(m|r)?\\b|(falencia|recuperacao judicial|recuperacao extrajudicial|concordata) ?[:-] ?consta|\\b(tramita|deferid|decretad|ajuizad|homologad|distribuida (a |o )?(acao|pedido|recuperacao|falencia)|figura como|em curso|em andamento|convolad)`);
const RESERVATION = rx("\\b(porem|exceto|entretanto|todavia|contudo)\\b|(?<!\\d)\\d{7}-\\d{2}\\.\\d{4}\\.\\d");

/** Frases do corpo. Campo novo ("Recuperação judicial: ...") e adversativa abrem frase: a negação de uma não vale para a outra. */
function sentencesOf(part: DocumentPart): string[] {
  const body = part.text.slice(part.titleAt - part.start + part.title.length);
  return body.split("\n").map((l) => foldKeep(l).replace(/\s+/g, " ").trim()).join("\n").replace(/\n(?=[^\n:]{2,45}:)/g, ". ").replace(/\n/g, " ").split(/[.;](?=\s|$)|\b(?:mas|porem|exceto|contudo|entretanto|todavia|embora|salvo|a nao ser|(?:a|com) excecao|(?:e )?(?:que )?ha(?= (?:a |o |uma? |\d|recuperac|falencia|pedido|registro|processo|acao|debito))(?<!nao ha)|havendo|existindo|tendo sido|(?<!nao )constando|ressalvad[ao]s?(?= [ao]s? (?:recuperac|falenc|acao|acoes|autos|processo|pedido)))\b/).map((s) => s.trim()).filter(Boolean);
}
const NEGATION = /\b(livre|nao|nada|sem|nenhuma?|nem|inexist\w*|isent\w*|ressalvad\w*|ausencia|negativa)\b/;
/** Texto padrão sobre direitos futuros ou sobre o alcance da certidão: não descreve débito existente. */
const BOILERPLATE = /\bressalv|\breserv(a|ad[ao])\b|direito de|\bpodera|venham? a|vier(em)? a|nao (exclui|impede|substitui|abrange|dispensa)|^(inclusive|esta certidao (abrange|compreende|refere-se)|abrange|compreende|refere-se)|\bcertidao\b[^.;]{0,120}\b(abrange|alcanca(ndo)?|compreende|refere-se)\b|^(tributos|debitos) (pesquisados|abrangidos) ?:/;
const EXISTS = /\bconsta(m|ndo)?\b|\bexiste|\bpossui|\bha\b/;
/** Valor em dinheiro diferente de zero; taxa de emissão e capital social não são débito. */
const MONEY = /r\$ ?(?=[\d.,]*[1-9])\d/, NOT_DEBT_MONEY = /valor d[oa] (documento|certidao|guia)|\btaxa|emolument|custas|capital|preco/;
const RISK = /(?<!certidao )\bvencid[ao]s?\b|\ba quitar\b|\bsem quitacao\b|\bnao regularizou|\bem cobranca\b|\bexecuc(ao|oes) fisca|\binscrit[ao]s? (em|na) divida ativa|\bparcelamento (rescindid|cancelad|em atraso)|\bcobranca (administrativa|judicial|extrajudicial|amigavel)|\bnao (foi |foram )?(quitad|recolhid|pag)[ao]|\bauto de infracao|(?<!nao )(?<!nao esta )\b(incluid|inscrit)[ao]s? n[oa] (banco nacional|cadastro de (inadimpl|devedor))|^situacao[^a-z0-9:]*: ?(bloquead|irregular|pendente|suspens|vencid|cancelad)|\bem (debito|atraso|aberto)\b|(?<!pessoas naturais e juridicas )inadimplen|inadimplid|\bdevedora?\b|\bcom debitos?\b|\bnao pag[ao]\b|total (devido|d[eo]s? debitos?)[^a-z0-9]*(r\$ ?)?[1-9]|^debitos? em aberto|^(resultado|situacao|tipo|natureza) ?: ?positiv(?!.{0,30}efeito)|\bconstatada a existencia|\bsaldo a pagar|\bpor pagar\b|\bdeve (o )?(iss|iptu|tribut|imposto)|\batrasad[ao]|\b(foram|foi) (apurad|constatad|encontrad|verificad|identificad)[ao]s? debitos?|\d,\d\d (em )?aberto\b|\birregular|\bpendentes?\b|\bpendencias?\b|debitos?(\(s\))? ?: ?(sim|existent|consta)|apresenta(m)? (debito|pendencia)|consta(\(m\)|m)? (debito|pendencia)/;
const INSOLVENCY_WORD = /falencia|\brecuperac(ao|oes) (judicia|extrajudicia)|concordata|insolvencia/;
/** "Pendências: nenhuma": a negação vem depois do rótulo. */
const DENIED_AFTER = /^[^a-z0-9:]*:[^a-z0-9]*(nenhum|nao|nada|inexist|zero|0(?![\d,.]*[1-9])|r\$ ?0)/;
/** "Natureza: falência e recuperação judicial" só diz o que foi pesquisado. */
const SEARCH_LABEL = /^(natureza|tipo|finalidade|especie|classe|pesquisa|assunto|modelo|abrangencia)[^:]{0,40}:/;
const RUNNING = /em tramite|\bconcedid|\bautos n/;
const DENIES_EXISTENCE = /nada const|nao const|nao exist|inexist|\bnao ha\b|nenhum|negativ|nao (foi|foram) (encontrad|localizad|identificad|distribuid)|nao (possui|figura|responde)/;
const INSOLVENCY_STATE = /administra(cao|dor) judicial|\bsoerguimento|nomead[ao] pelo juizo|assembleia (geral )?de credores|liquidacao (judicial|extrajudicial)|\bquebra\b|(regime de|em) recuperacao|plano (de recuperacao )?(judicial )?(aprovad|homologad)/;
/** Sinal contrário que não esteja sob negação na própria frase. Na falta de prova, devolve a frase para uma pessoa conferir. */
export function contraryOf(part: DocumentPart, only?: RegExp): string | null {
  for (const s of sentencesOf(part)) {
    if (only && !only.test(s)) continue;
    const boiler = BOILERPLATE.test(s) && !EXISTS.test(s) && !MONEY.test(s), m = boiler ? null : RISK.exec(s); if (!boiler && part.kind !== "falencia" && part.kind !== "registro_profissional" && MONEY.test(s) && !NOT_DEBT_MONEY.test(s) && !NEGATION.test(s)) return s;
    if (part.kind === "falencia" && INSOLVENCY_STATE.test(s) && !DENIES_EXISTENCE.test(s)) return s;
    if (m && (/^nao/.test(m[0]) || !NEGATION.test(s.slice(0, m.index))) && !DENIED_AFTER.test(s.slice(m.index + m[0].length))) return s;
    if (part.kind === "falencia" && ((!SEARCH_LABEL.test(s) && INSOLVENCY_WORD.test(s) && !DENIES_EXISTENCE.test(s)) || (RUNNING.test(s) && !DENIES_EXISTENCE.test(s)) || /(?<!\d)\d{1,3} (\([^)]*\) )?(processo|acao|acoes|registro|distribuic|ocorrencia)/.test(s))) return s;
  }
  return null;
}

/** O texto do órgão que afirma a regularidade. Sem ele, o título "negativa" sozinho não sustenta "conforme". */
const AFFIRMS = /(debitos?|pendencias?|restric(ao|oes)|ocorrencias?)[^.;:]{0,20}: ?(nenhum|nada|inexist)|\bnada (consta|deve|const|tem a pagar)|situacao (fiscal )?(de )?regular\b|\bregular (perante|com|junto|quanto)|\bquites?\b|\bem dia\b|debitos?( em aberto)? ?: ?(0(?![\d,.]*[1-9])|nao\b|r\$ ?0,00)/;
/** Negação que fala de débito, registro ou ação: "não possui valor fiscal" não afirma nada sobre a empresa. */
const DEBT_NOUN = "(debitos?(\\(s\\))?|pendencias?|dividas?|inscric(ao|oes)|registros?|distribuic(ao|oes)|acao|acoes|processos?|feitos?|devedora?|devedores|creditos? tributarios?|inadimplen[a-z]+)";
/** Só verbo de existência conta: "não quitou os débitos" e "não faz jus, por possuir débitos" dizem o contrário. */
const DENIAL = "(nada|nenhuma?|nem|inexist[a-z]*|ausencia|sem|isent[ao]|livre|nao (se |lhe |mais )?(ha|haver|havendo|consta(m|ndo|r|rem)?(\\(m\\))?|exist[a-z]*|possu[a-z]*|tem|ter|tendo|apresent[a-z]*(?= ((qualquer|quaisquer|nenhuma?) )?(debito|pendenc|registro|inscric))|(encontr|ach|localiz|figur|pend|remanesc|identific|detect|acus|verific)[a-z]*|ser|e|(foi|foram) (constatad|encontrad|localizad|identificad|apurad|registrad|detectad|verificad)[ao]s?))";
const DENIES_DEBT = new RegExp(`\\b${DENIAL}(?![a-z])[^.;]{0,90}?\\b${DEBT_NOUN}`);
const NOT_ABOUT_DEBT = /\b(por|em razao|em virtude|devido|face)\b|suficiente|nao (substitui|exclui|impede|abrange|inclui|compreende|dispensa|vale|serve)|nao (foi|foram) (verificad|pesquisad|consultad|analisad|possivel)|direito de|venham? a/;
/** Olha só o trecho entre a negação e o débito: a ressalva de direitos na mesma frase não desfaz a afirmação do órgão. */
function deniesDebt(s: string): boolean {
  for (let from = 0; ; ) { const m = DENIES_DEBT.exec(s.slice(from)); if (!m) return false; if (!NOT_ABOUT_DEBT.test(m[0])) return true; from += m.index + 3; }
}
/** Consulta que não terminou não é resposta. */
const NOT_DONE = /nao (e|foi|pode ser) (possivel|certificad|emitid|liberad)|nao esta (livre|isent|quite)|nao (foi|foram) (possivel (concluir|emitir|realizar|consultar|verificar|obter)|pesquisad|consultad|analisad)|tente (novamente|mais tarde)|sistema indisponivel/;
/** Lê a natureza no título; o corpo só confirma ou levanta dúvida. */
export function natureOf(part: DocumentPart): Check {
  const label = "Situação declarada", { title, folded } = part, adverse = findAll(folded, ADVERSE).length > 0, good = findAll(folded, FAVOURABLE).length > 0;
  if (EFFECT.test(title)) return ok(label, "Positiva com efeitos de negativa.");
  if (part.kind === "crf_fgts" && findAll(folded, rx("nao sao suficientes|impediment")).length) return doubt(label, "O documento cita impedimento ou informações insuficientes. Confira na Caixa.");
  const positive = /positiv[ao]/.test(title), negative = /negativ[ao]/.test(title);
  if (positive && negative) return doubt(label, "O título cita as duas naturezas, positiva e negativa. Confira no original.");
  if (positive) return bad(label, "Certidão positiva: há débito ou registro apontado.");
  const contrary = !adverse ? contraryOf(part) : null;
  if (contrary) return doubt(label, `O texto traz um sinal que precisa de conferência: "${contrary.slice(0, 160)}".`);
  if (part.kind === "falencia" && !adverse && (findAll(folded, RESERVATION).length || findAll(folded, INSOLVENCY).length)) return doubt(label, "O texto traz ressalva ou número de processo. Confira se há ação de falência ou recuperação judicial.");
  const said = sentencesOf(part);
  if (said.some((s) => NOT_DONE.test(s))) return doubt(label, "O texto diz que a consulta ou a pesquisa não foi concluída. Confira no original.");
  const affirmed = said.some((s) => AFFIRMS.test(s) || deniesDebt(s));
  if (!adverse && !affirmed && (part.kind === "crf_fgts" || negative)) return doubt(label, "O título indica regularidade, mas o texto do órgão que a afirma não foi lido. Confira no original.");
  if (part.kind === "crf_fgts") return adverse ? bad(label, "O documento indica situação irregular.") : ok(label, "Certificado de regularidade.");
  if (negative) return adverse ? doubt(label, "O título é de certidão negativa, mas o texto cita débito, ação ou pendência. Confira no original.") : ok(label, "Negativa.");
  if (adverse && good) return doubt(label, "O texto traz sinais contrários (algo consta e algo não consta). Confira no original.");
  if (adverse) return bad(label, "O texto indica débito, ação ou registro em nome do titular.");
  return good ? ok(label, "Nada consta, segundo o texto.") : doubt(label, "A natureza da certidão (negativa ou positiva) não foi lida com segurança.");
}
/** A página seguinte pode ser contrato, planilha ou carteira de trabalho: só interessa frase que fale de tributo, débito ou insolvência. */
const TAX_TALK = /debito|parcelamento|\bcreditos? (tribut|venc)|divida|tribut|\biss(qn)?\b|\biptu\b|imposto|fiscal|fazenda|falencia|recuperacao|liquidacao|\bsituacao\b/;
/** Texto da página seguinte antes de qualquer título: continuação do último documento da página. */
export function continuationCheck(part: DocumentPart, pages: readonly PageText[], unread: readonly PageText[] = []): Check[] {
  if (part.end !== part.page.text.length) return [];
  // Segue até a página que abre outro documento.
  for (let n = part.page.page + 1; n <= part.page.page + 10; n++) {
    const next = pages.find((p) => p.documentId === part.page.documentId && p.page === n);
    // Página seguinte sem leitura pode trazer justamente a ressalva.
    if (unread.some((p) => p.documentId === part.page.documentId && p.page === n)) return [doubt("Continuação do documento", `A página ${n}, logo depois desta certidão, não foi lida. Confira no original se ela continua o documento.`)];
    if (!next) return [];
    const first = partsOf(next)[0], lead = foldKeep(next.text.slice(0, first ? first.start : 3000));
    const other = /^[^a-z0-9]{0,4}(\d+a? )?(cadastro nacional|comprovante|instrumento|[a-z]+ alteracao|alteracao|estatuto|contrato)/.test(lead), body = next.text.slice(0, lead.length);
    if (findAll(lead, ADVERSE).length || (!other && n === part.page.page + 1 && contraryOf({ ...part, text: body, folded: lead, start: 0, titleAt: 0, title: "" }, TAX_TALK))) return [doubt("Continuação do documento", `A página ${n} cita débito, ação ou pendência. Confira se é continuação desta certidão.`)];
    if (first || other) return [];
  }
  return [];
}
/** Certidão de conselho profissional: registro ativo e anuidade em dia. */
export function registrationOf(part: DocumentPart): Check {
  const label = "Situação do registro", f = part.folded;
  // Advertência padrão ("será cancelado se...") não conta; baixa de responsável técnico é de outra pessoa, então só levanta dúvida.
  const off = findAll(f, rx("(registro|situacao|inscricao)[^.]{0,40}(cancelad|suspens|interromp|baixad|inativ|irregular|bloquead)")).filter((m) => !/\b(sera|podera|sob pena)\b/.test(f.slice(m.index, m.index + m.length)));
  if (off.some((m) => !/responsavel|profissional/.test(f.slice(Math.max(0, m.index - 90), m.index + m.length)))) return bad(label, "O registro consta como cancelado, suspenso, baixado ou irregular.");
  if (off.length) return doubt(label, "Há registro de responsável técnico baixado, suspenso ou cancelado. Confira se é o atual.");
  if (findAll(f, rx(`${DENIED}(com |possui |consta(m)? |ha )(debitos?|anuidades? em (atraso|aberto)|pendencias?)`)).length) return bad(label, "O documento aponta débito ou pendência no conselho.");
  const contrary = contraryOf(part) ?? (findAll(f, rx("nao (foi )?(pag|quitad)[ao]|(quitacao|quite)\\s*:\\s*nao|debitos?\\s*:\\s*(?!nao|nada|nenhum|inexist|r\\$\\s*0|0|\\s)|sem responsavel tecnico|responsave(l|is) tecnicos?\\s*:\\s*(nenhum|nao\\b|sem\\b)|nao (possui|tem|ha|consta|mantem)((?!debito|\\bnem\\b|restric|pendenc|anuidade)[^.]){0,45}responsave(l|is)|\\bvencid[ao]")).length ? "débito, vencimento ou falta de responsável técnico" : null) ?? (findAll(f, rx("nao (se encontra |esta |encontra-se )?(quite|em dia|regular)")).length ? "não quite" : null);
  if (contrary) return doubt(label, `O texto traz um sinal que precisa de conferência: "${contrary.slice(0, 160)}".`);
  // Registro ativo e anuidade em dia são duas provas: uma não supre a outra.
  const active = findAll(f, rx("registro ativo|situacao[: ]{0,3}(ativ|regular)|encontra-se (regular|registrad|ativ)|regularmente (registrad|inscrit)")).length > 0;
  const paid = /negativa de debito|quitacao/.test(part.title) || findAll(f, rx("\\bquite\\b|quites|nao (possui|consta(m)?|ha|se encontra em|esta em|encontra-se em) debitos?|em dia com")).length > 0;
  return active && paid ? ok(label, "Ativo e sem débito apontado.") : doubt(label, `${active ? "A quitação das anuidades" : "A situação do registro"} não foi lida com segurança.`);
}
/** O registro precisa ser do conselho que a exigência nomeia, e da empresa quando a certidão é de pessoa jurídica. */
export function councilOf(part: DocumentPart, demanded: string): Check[] {
  const label = "Conselho profissional", top = part.folded.slice(0, part.titleAt - part.start) + part.title, mine = councilsOf(top).length ? councilsOf(top) : councilsOf(part.folded), asked = councilsOf(foldKeep(demanded)), checks: Check[] = [];
  if (!asked.length) checks.push(doubt(label, "A exigência não diz de qual conselho é o registro. Confira se é a entidade competente para o serviço."));
  else if (!mine.length) checks.push(doubt(label, "O conselho emissor não foi lido no documento."));
  else checks.push(mine.some((c) => asked.includes(c)) ? ok(label, mine.join(", ")) : bad(label, `O documento é do ${mine.join(", ")}; a exigência cita ${asked.join(" ou ")}.`));
  // Só "pessoa jurídica" ou "empresa" no título diz que o registro é da empresa: citar o CNPJ não basta.
  if (!/pessoa juridica|\bempresa\b/.test(part.title) && !findAll(part.folded, rx("pessoa juridica registrada|registro (de|da) (pessoa juridica|empresa)")).length) checks.push(doubt("Titular do registro", "O título não diz que o registro é da empresa (pessoa jurídica). Confira se não é o do profissional."));
  return checks;
}
/** Certidão que cobre só parte do que se exige: imóvel (IPTU) ou apenas os débitos inscritos, ou não inscritos. */
export function scopeOf(part: DocumentPart): Check[] {
  const label = "Abrangência da certidão";
  if (part.kind === "cnd_municipal" && /\biptu\b|\bimove(l|is)\b|\bimobiliari/.test(part.title)) return [doubt(label, "A certidão trata de imóvel. Confira se cobre os tributos da empresa.")];
  if (findAll(part.folded, rx("(somente|apenas|exclusivamente|unicamente)[^.]{0,60}(inscrit|iptu|imove(l|is)|imobiliari)|tributos?\\s*:\\s*iptu")).length) return [doubt(label, "O texto diz que a certidão cobre só parte dos débitos. Confira se atende à exigência.")];
  const flat = part.folded.replace(/\s+/g, " ");
  if (/^cnd_/.test(part.kind ?? "") && /inscricao imobiliaria|imovel rural|(relativ|relacao|referente)[a-z]* a[o]? imovel|imovel acima|tarifas? de agua/.test(flat)) return [doubt(label, "A certidão trata de um imóvel ou de tarifa. Confira se cobre os tributos da empresa.")];
  if ((part.kind === "cnd_municipal" || part.kind === "cnd_estadual") && /divida ativa/.test(part.title) && !/ e (de |a |da |na |em )*divida ativa/.test(part.title)) return [doubt(label, "A certidão cobre só débitos inscritos em dívida ativa. Confira se a exigência também pede os não inscritos.")];
  if (part.kind === "cnd_estadual" && /inscrit/.test(part.title)) return [doubt(label, "A certidão cobre só parte dos débitos (inscritos ou não inscritos em dívida ativa). Confira se a outra parte foi apresentada.")];
  return [];
}
/** "Cancelada", "sem efeito" e afins; "exigibilidade suspensa" e o aviso de rasura são texto padrão e não contam. */
export function voidOf(part: DocumentPart): Check[] {
  const line = part.folded.length ? part.text.split("\n").map((l) => foldKeep(l).trim()).some((l) => l.length <= 70 && /cancelad[ao]|sem efeito|\banulad[ao]|\brevogad[ao]|sem validade|\binvalid[ao]\b|\bamostra\b|\bmodelo\b/.test(l) && !/tornara|exigibilidade|rasura|emenda|registro/.test(l)) : false;
  return line || findAll(part.folded, rx("(certidao|certificado|documento)((?!exigibilidade)[^.]){0,40}(foi |esta |encontra-se )?(cancelad[ao]|anulad[ao]|revogad[ao]|suspens[ao]|tornad[ao] sem efeito)|nao (vale|serve|tem valor|substitui) (como |a )?(certidao|comprovante|documento oficial)|(certidao|documento) sem valor|nao (e |tem )?(valid[ao]|validade|serve) para (fins de |participa[a-z]* (em|de) )?licitac")).length
    ? [doubt("Vigência do documento", "O documento traz indicação de cancelado, suspenso, sem efeito ou sem valor de certidão. Confira no órgão emissor.")] : [];
}

/** Certidão é ato de órgão: papel do próprio licitante não prova regularidade. */
export function issuerOf(part: DocumentPart): Check[] {
  return ISSUER.test(foldKeep(part.page.text)) || /\.(gov|jus|leg)\.br\b|fazenda (publica|municipal|estadual|nacional)|tribunal|municipio/.test(foldKeep(part.page.text)) ? [] : [doubt("Órgão emissor", "O órgão que emitiu a certidão não foi lido nesta página. Confira no original.")];
}

// ─── Prazo ───────────────────────────────────────────────────────────────────

const DAY = "(\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}|\\d{1,2}o? de [a-z]+ de \\d{4})";
export const VALID_UNTIL = rx(`(\\bvalid[ao]\\b|\\bvalidade\\b|\\bvencimento\\b|\\bexpira(?:ra)?\\b|\\bvence(?:ra)?\\b|\\bvigente ate\\b|\\beficacia (?:ate|por)\\b)[^\\d.;]{0,40}${DAY}( (a|ate) (\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}))?`);
export const VALID_DAYS = rx("(\\bvalid[ao]\\b|\\bvalidade\\b|\\bprazo de\\b|\\beficacia por\\b|\\bvigencia (?:de|por)\\b)[^\\d.;]{0,30}(\\d{2,3}) (\\([^)]{1,30}\\) )?dias");
const ISSUED = rx(`(emitid[ao]|emissao|expedid[ao]|expedicao|liberacao)[^.;]{0,60}?(?<!\\d)${DAY}`);
/** "Moreira, 15 de março de 2027" sozinha na linha, ou "Data: 15/03/2027": data do documento, ainda que sem a palavra "emitida". */
const DATED_LINE = /^[^a-z0-9]*(?:data(?: d[ae] (?:emissao|expedicao|liberacao|certidao))?\s*:|[a-z][a-z' ]{2,40}(?:\s*[-/(]\s*[a-z]{2}\)?)?\s*,(?:\s*(?:em|aos))?)\s*(?=\d)/;
const NOT_A_TERM = /autentic|conferid|verificad|consult|impress|emiti|emissao|expedi/;
/** Data de norma citada no texto ("nos termos da Instrução Normativa nº 3, de 10/02/2015") não é a da certidão. */
const NORM = /portaria|\blei\b|decreto|com base|instruca|resoluca|provimento|\bato\b|norma|nos termos|conforme|regulament|codigo|convenio|deliberaca/;
const NOT_THE_DOCUMENT = /carteira|guia|boleto|parcela|proximo|pagamento|anuidade|\bart\b/;

export interface Validity { readonly until: string | null; readonly issued: string | null; /** A mais tardia das datas de emissão lidas. */ readonly latest: string | null; readonly how: string; readonly conflict: readonly string[] }
export function validityOf(part: Pick<DocumentPart, "text" | "folded">, defaultDays: number | undefined): Validity {
  const { text, folded } = part, near = (i: number) => folded.slice(Math.max(0, i - 30), i).split(/[.;]\s/).pop() ?? "";
  // "Emitida com base na Portaria nº ..., de 2/10/2014" traz a data da norma, não a da certidão.
  const issuedAll = [...new Set(findAll(folded, ISSUED).filter((h) => !NORM.test(folded.slice(h.index, h.index + h.length)) && !NOT_THE_DOCUMENT.test(near(h.index)))
    .map((h) => datesIn(text.slice(h.index, h.index + h.length))[0]).filter((d) => !!d))];
  const terms = findAll(folded, VALID_UNTIL).filter((h) => { const s = folded.slice(h.index, h.index + h.length); return !NOT_THE_DOCUMENT.test(near(h.index)) && !NOT_THE_DOCUMENT.test(s) && !NOT_A_TERM.test(s); }).map((h) => datesIn(text.slice(h.index, h.index + h.length)));
  // "Validade: 15/03/2027 a 13/04/2027": o primeiro dia é a emissão.
  if (!issuedAll.length) issuedAll.push(...new Set(terms.filter((d) => d.length > 1).map((d) => d[0])));
  for (const d of new Set(text.split("\n").filter((l) => l.length <= 120 && DATED_LINE.test(foldKeep(l))).flatMap((l) => datesIn(l).slice(0, 1)))) if (!issuedAll.includes(d)) issuedAll.push(d);
  // Emissão e assinatura em dias próximos são o mesmo ato; datas distantes não dizem qual é a emissão.
  const latest = issuedAll.length ? issuedAll.reduce((a, b) => (b > a ? b : a)) : null, issued = latest && issuedAll.every((d) => daysBetween(d, latest) <= 3) ? latest : null;
  const until = [...new Set(terms.filter((d) => d.length).map((d) => d[d.length - 1]))];
  if (until.length > 1) return { until: null, issued, latest, how: "", conflict: until.sort() };
  const days = [...new Set([...folded.matchAll(VALID_DAYS)].map((m) => m[2]))];
  if (until.length) {
    const byDays = days.length === 1 && issued ? addDays(issued, Number(days[0])) : null;
    if (days.length > 1 || (byDays && Math.abs(daysBetween(byDays, until[0])) > 2)) return { until: null, issued, latest, how: "", conflict: [until[0], ...days.map((d) => `${d} dias`)] };
    return { until: until[0], issued, latest, how: "data escrita no documento", conflict: [] };
  }
  if (days.length > 1) return { until: null, issued, latest, how: "", conflict: days.map((d) => `${d} dias`) };
  if (days.length && issued) return { until: addDays(issued, Number(days[0])), issued, latest, how: `${days[0]} dias a partir da emissão, conforme o documento`, conflict: [] };
  // A certidão fala em prazo próprio que não foi lido ("trinta dias", "até 19/02/27"): o supletivo do edital não entra no lugar.
  if (/(validade|vigencia)[^a-z0-9]{0,4}(de|por|ate|e de|da certidao)?[^a-z0-9]{0,4}(\d|um |dois |tres |seis |trinta|sessenta|noventa|cento)|\bvalid[ao] (somente |apenas )?(por|ate|pelo)\b|\b(vence|expira)(ra)?\b|\beficacia (de|por|ate|limitada)\b|\bvigente (ate|por)\b|\bcaduca|\butilizavel (ate|por)\b|\bprazo ?: ?\d|\bvencimento (em|ate)\b|validade pelo prazo|prazo de validade[^.;]{0,30}(\d|trinta|sessenta|noventa|mes)/.test(folded.replace(/\s+/g, " "))) return { until: null, issued, latest, how: "", conflict: [] };
  if (defaultDays && issued) return { until: addDays(issued, defaultDays), issued, latest, how: `${defaultDays} dias a partir da emissão, conforme o instrumento`, conflict: [] };
  return { until: null, issued, latest, how: "", conflict: [] };
}
export const AGE_LABEL = "Limite de emissão do instrumento";
/** "Expedida nos últimos 90 dias" vale sempre, ainda que a certidão traga prazo maior. */
export function ageCheck(v: Validity, maxDays: number, reference: string | null): Check {
  if (!v.issued || !reference) return doubt(AGE_LABEL, `O instrumento só aceita emissão nos últimos ${maxDays} dias, e a data de emissão${reference ? "" : " ou o marco"} não foi lida.`);
  const age = daysBetween(v.issued, reference);
  return age <= maxDays ? ok(AGE_LABEL, `Emitido em ${formatDate(v.issued)}, ${Math.max(0, age)} dia(s) antes do marco; limite de ${maxDays}.`) : bad(AGE_LABEL, `Emitido em ${formatDate(v.issued)}, ${age} dias antes do marco; o instrumento aceita até ${maxDays}.`);
}
export const VALIDITY_LABEL = "Validade no marco da habilitação";
export function validityCheck(v: Validity, reference: string | null): Check {
  const label = VALIDITY_LABEL;
  if (v.conflict.length) return doubt(label, `O documento traz prazos diferentes (${v.conflict.map((d) => (/^\d{4}-/.test(d) ? formatDate(d) : d)).join(", ")}). Confira qual é o da certidão.`);
  if (!v.until) return doubt(label, "O prazo de validade não foi lido no documento nem fixado no instrumento.");
  if (!reference) return doubt(label, `Válido até ${formatDate(v.until)}, mas a data de referência da habilitação não foi informada.`);
  if (v.latest && v.latest > reference) return doubt(label, `Emitido em ${formatDate(v.latest)}, depois do marco (${formatDate(reference)}). Avalie se comprova condição existente no marco ou se atualiza documento vencido (Lei 14.133/2021, art. 64).`);
  if (!v.issued && v.until >= reference) return doubt(label, `Válido até ${formatDate(v.until)}, mas a data de emissão não foi lida com segurança. Confira se é anterior ao marco (${formatDate(reference)}).`);
  return v.until >= reference
    ? ok(label, `Válido até ${formatDate(v.until)} (${v.how}); marco em ${formatDate(reference)}.`)
    : bad(label, `Venceu em ${formatDate(v.until)} (${v.how}), antes do marco (${formatDate(reference)}).`);
}
