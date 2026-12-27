/**
 * Divide a página lida em documentos e lê, em cada um, tipo, titular, natureza, situação e prazo.
 *
 * Uma página pode trazer dois documentos, a guia de um terceiro ou o protocolo do pedido. Por isso cada dado é lido só dentro
 * do próprio documento, e cada documento tem um único tipo. Sinal contraditório vira dúvida: nunca se escolhe o lado favorável.
 */
import { addDays, cnpjRoot, cnpjsIn, datesIn, findAll, foldKeep, formatCnpj, formatDate, rx } from "./textTools";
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
const CERTIFICATE_WORDS = /negativa|positiva|regularidade|debito|falencia|recuperacao judicial|concordata|registro|quitacao|distribui|tributos|judicial|civel/;
/** Frase do corpo que começa com "Certidão ...": não abre documento novo. */
const SENTENCE = /^[^a-z0-9]{0,4}(certidao|certificado)( negativa| positiva)?( de debitos)? (emitid|expedid|e? ?valid|so |sera|tem |nao |obtid|pode|deve|requerid|solicitad|anterior|acima|numero|n[o.º]|via )/;
const PROTOCOL_TITLE = new RegExp(`${lead}(protocolo|comprovante de (solicitacao|protocolo|requerimento|agendamento)|recibo (de|do) (solicitacao|protocolo|requerimento|pedido)|requerimento (de|para) (certidao|emissao)|requerimento$|solicitacao (de|para)|pedido de (certidao|emissao))`);
const DECLARATION_TITLE = new RegExp(`${lead}(declaracao|declaracoes|termo de (declaracao|compromisso))`);
const OTHER_TITLE = new RegExp(`${lead}(guia de|boleto|gps\\b|darf\\b|documento de arrecadacao|atestado|contrato social|balanco patrimonial|demonstra(cao|coes) d|comprovante de inscricao|procuracao|proposta|nota fiscal|recibo de entrega|indice\\b|sumario\\b)`);
const ISSUER = /prefeitura|municipio de|governo|secretaria|ministerio|receita (federal|estadual)|poder judiciario|tribunal|justica|caixa economica|republica federativa|conselho (regional|federal)|\bestado d[aoe]\b|procuradoria|comarca|distribuidor/;

const titleForm = (l: Line): DocumentPart["form"] | null => {
  const upper = /^[^\p{L}\d]*\p{Lu}/u.test(l.raw); if (!upper || l.f.length > 220) return null;
  if (PROTOCOL_TITLE.test(l.f)) return "protocolo";
  if (DECLARATION_TITLE.test(l.f)) return "declaracao";
  if (CERTIFICATE_TITLE.test(l.f) && CERTIFICATE_WORDS.test(l.f) && !SENTENCE.test(l.f)) return "certidao";
  return OTHER_TITLE.test(l.f) ? "outro" : null;
};

/** Tipo pela ordem do mais específico ao mais geral. O emissor só decide quando o título não diz. */
function classify(title: string, issuer: string): CertificateKind | null {
  if (/falencia|recuperacao judicial|concordata/.test(title)) return "falencia";
  if (/debitos trabalhistas|\bcndt\b/.test(title)) return "cndt";
  if (/fgts|\bcrf\b|fundo de garantia/.test(title)) return "crf_fgts";
  const both = `${issuer} ${title}`;
  if (/\bcrea\b|\bcau\b|\bcft\b|conselho (regional|federal)/.test(both) && /registro|quitacao/.test(title)) return "registro_profissional";
  if (/justica|judiciario|tribunal|distribuidor|judicial|civel/.test(both) && !/fazenda|tribut/.test(both)) return null;
  if (/tributos federais|divida ativa da uniao|creditos tributarios federais|fazenda nacional/.test(title)) return "cnd_federal";
  const state = /estadua(l|is)|\bicms\b/.test(title), city = /municipa(l|is)|\biptu\b|mobiliari|\biss(qn)?\b/.test(title);
  if (state !== city) return state ? "cnd_estadual" : "cnd_municipal";
  if (state && city) return null;
  if (/prefeitura|municipio de|secretaria municipal/.test(issuer)) return "cnd_municipal";
  if (/secretaria de estado|receita estadual|governo do estado|fazenda publica estadual/.test(issuer)) return "cnd_estadual";
  return /receita federal|procuradoria-geral da fazenda nacional/.test(issuer) ? "cnd_federal" : null;
}

/** Documentos de uma página. Texto antes do primeiro título (continuação da página anterior) não pertence a nenhum. */
export function partsOf(page: PageText): DocumentPart[] {
  const lines = linesOf(page.text), marks: { i: number; first: number; form: DocumentPart["form"] }[] = [];
  lines.forEach((l, i) => {
    const form = titleForm(l); if (!form) return;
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
    let title = lines[m.i].f; const stop = /[.;:]|\bcnpj\b|\bnome\b|razao social|inscricao|certificamos|contribuinte|este documento|esta certidao|\bnao /;
    for (let j = m.i + 1; j < Math.min(last, m.i + 4); j++) { if (!lines[j].f || stop.test(lines[j].f) || stop.test(title)) break; title += ` ${lines[j].f}`; }
    const cut = title.search(/[.;:]|\bnao |este documento|esta certidao/); if (cut > 0) title = title.slice(0, cut);
    const issuer = lines.slice(m.first, m.i).map((l) => l.f).join(" ");
    return { page, titleAt: lines[m.i].at, start, end, text, folded: foldKeep(text), title, form: m.form, kind: m.form === "certidao" ? classify(title, issuer) : null };
  });
}

// ─── Titular ─────────────────────────────────────────────────────────────────

const NOT_HOLDER = /solicitante|requerente|juntad|procurador|contador|contabil|emitente|sacado|usuario|consulente|responsavel pel[ao] (emissao|consulta)/;
const ISSUER_FIELD = /prefeitura|municipio|secretaria|ministerio|conselho|tribunal|caixa economica|governo|orgao/;
export const COVERS_BRANCHES = rx("matriz e (suas |todas as )*filiais|todos os (seus )?estabelecimentos");
const NAME_FIELD = /^\W*(?:nome(?: empresarial| ou razao social)?|razao social|nome\/razao social|empresa|contribuinte|empregador)\s*:\s*(?=\S)/;
const namesIn = (t: string): string[] => t.split("\n").flatMap((l) => { const m = NAME_FIELD.exec(foldKeep(l)); return m ? [l.slice(m[0].length)] : []; });
const words = (s: string): string[] => (foldKeep(s).match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !["ltda", "eireli", "epp", "cnpj", "empresa", "sociedade", "limitada", "unipessoal", "industria", "comercio", "servicos"].includes(w));

/** O CNPJ do licitante precisa estar no campo do titular; citado como solicitante ou ao lado de outra empresa, não identifica. */
export function holderOf(text: string, bidder: Bidder): Check {
  const label = "Titular do documento", folded = foldKeep(text), holders = new Set<string>(); let onlyCited = false;
  const re = /(?<!\d)\d{2}\.?\d{3}\.?\d{3}(?:\s?\/\s?\d{4}\s?-?\s?\d{2})?(?!\d|[.,/-]\d)/g;
  for (const m of text.matchAll(re)) {
    const digits = m[0].replace(/\D/g, ""), full = digits.length === 14;
    // Só a raiz ("12.345.678") vale como CNPJ quando o campo diz isso.
    const lineStart = text.lastIndexOf("\n", m.index - 1), before = folded.slice(Math.max(0, text.lastIndexOf("\n", Math.max(0, lineStart - 1)), m.index - 120), m.index);
    if (!full && !/cnpj[^a-z0-9]{0,12}$/.test(before)) continue;
    if (NOT_HOLDER.test(before)) { if (cnpjRoot(digits) === cnpjRoot(bidder.cnpj)) onlyCited = true; continue; }
    if (cnpjRoot(digits) !== cnpjRoot(bidder.cnpj) && ISSUER_FIELD.test(before)) continue;
    holders.add(digits);
  }
  const mine = [...holders].filter((c) => cnpjRoot(c) === cnpjRoot(bidder.cnpj)), others = [...holders].filter((c) => cnpjRoot(c) !== cnpjRoot(bidder.cnpj));
  const show = (xs: string[]) => xs.slice(0, 3).map((c) => (c.length === 14 ? formatCnpj(c) : c)).join(", ");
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
const ADVERSE = rx(`${DENIED}\\bconsta(m)? (a |o |as |os |em seu nome |contra |a existencia de |registro de |[a-z]+ ){0,4}?(debito|pendencia|distribui|aca?o|acoes|processo|inscri|divida|registro|pedido|falencia)|${DENIED}\\bexiste(m)? (a |o |as |os |[a-z]+ ){0,3}?(debito|pendencia|distribui|acao|acoes|processo|divida|pedido)|situacao[: ]{0,3}irregular|nao (esta|se encontra|encontra-se) (em situacao )?regular`);
const FAVOURABLE = rx("nada consta|nao consta(m)?|nao existe(m)?|inexiste(m)?|situacao regular|encontra-se regular");
const EFFECT = /positiv[ao] com efeitos? (de |da )?negativ[ao]/;

/** Lê a natureza no título; o corpo só confirma ou levanta dúvida. */
export function natureOf(part: DocumentPart): Check {
  const label = "Situação declarada", { title, folded } = part, adverse = findAll(folded, ADVERSE).length > 0, good = findAll(folded, FAVOURABLE).length > 0;
  if (EFFECT.test(title)) return ok(label, "Positiva com efeitos de negativa.");
  const positive = /positiv[ao]/.test(title), negative = /negativ[ao]/.test(title);
  if (positive && negative) return doubt(label, "O título cita as duas naturezas, positiva e negativa. Confira no original.");
  if (positive) return bad(label, "Certidão positiva: há débito ou registro apontado.");
  if (part.kind === "crf_fgts") return adverse ? bad(label, "O documento indica situação irregular.") : ok(label, "Certificado de regularidade.");
  if (negative) return adverse ? doubt(label, "O título é de certidão negativa, mas o texto cita débito, ação ou pendência. Confira no original.") : ok(label, "Negativa.");
  if (adverse && good) return doubt(label, "O texto traz sinais contrários (algo consta e algo não consta). Confira no original.");
  if (adverse) return bad(label, "O texto indica débito, ação ou registro em nome do titular.");
  return good ? ok(label, "Nada consta, segundo o texto.") : doubt(label, "A natureza da certidão (negativa ou positiva) não foi lida com segurança.");
}
/** Certidão de conselho profissional: registro ativo e anuidade em dia. */
export function registrationOf(part: DocumentPart): Check {
  const label = "Situação do registro", f = part.folded;
  if (findAll(f, rx("(registro|situacao|inscricao)[^.]{0,40}(cancelad|suspens|interromp|baixad|inativ|irregular)")).length) return bad(label, "O registro consta como cancelado, suspenso, baixado ou irregular.");
  if (findAll(f, rx(`${DENIED}(com |possui |consta(m)? |ha )(debitos?|anuidades? em (atraso|aberto)|pendencias?)`)).length) return bad(label, "O documento aponta débito ou pendência no conselho.");
  return findAll(f, rx("quite|nao (possui|consta(m)?|ha) debitos?|em dia|registro ativo|situacao[: ]{0,3}(ativ|regular)|encontra-se regular|regularmente registrad")).length
    ? ok(label, "Ativo e sem débito apontado.") : doubt(label, "A situação do registro e das anuidades não foi lida com segurança.");
}
/** "Cancelada", "sem efeito" e afins; "exigibilidade suspensa" e o aviso de rasura são texto padrão e não contam. */
export function voidOf(part: DocumentPart): Check[] {
  const line = part.folded.length ? part.text.split("\n").map((l) => foldKeep(l).trim()).some((l) => l.length <= 70 && /cancelad[ao]|sem efeito|\banulad[ao]|\brevogad[ao]|sem validade|\binvalid[ao]\b|\bamostra\b|\bmodelo\b/.test(l) && !/tornara|exigibilidade|rasura|emenda|registro/.test(l)) : false;
  return line || findAll(part.folded, rx("(certidao|certificado|documento)[^.]{0,40}(foi |esta |encontra-se )?(cancelad[ao]|anulad[ao]|revogad[ao]|suspens[ao]|tornad[ao] sem efeito)")).length
    ? [doubt("Vigência do documento", "O documento traz indicação de cancelado, suspenso ou sem efeito. Confira no órgão emissor.")] : [];
}

// ─── Prazo ───────────────────────────────────────────────────────────────────

const DAY = "(\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}|\\d{1,2}o? de [a-z]+ de \\d{4})";
export const VALID_UNTIL = rx(`(valid[ao]|validade|vencimento|valida ate)[^\\d]{0,40}${DAY}( (a|ate) (\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}))?`);
export const VALID_DAYS = rx("(valid[ao]|validade)[^\\d]{0,30}(\\d{2,3}) (\\([^)]{1,30}\\) )?dias");
const ISSUED = rx(`(emitid[ao]|emissao|expedid[ao]|expedicao)[^.;]{0,60}?(?<!\\d)${DAY}`);
const NOT_THE_DOCUMENT = /guia|boleto|parcela|proximo|pagamento|anuidade|\bart\b/;
const lastDate = (s: string): string | null => { const d = datesIn(s); return d.length ? d[d.length - 1] : null; };

export interface Validity { readonly until: string | null; readonly issued: string | null; readonly how: string; readonly conflict: readonly string[] }
export function validityOf(part: Pick<DocumentPart, "text" | "folded">, defaultDays: number | undefined): Validity {
  const { text, folded } = part, near = (i: number) => folded.slice(Math.max(0, i - 30), i);
  // "Emitida com base na Portaria nº ..., de 2/10/2014" traz a data da norma, não a da certidão.
  const issuedAll = [...new Set(findAll(folded, ISSUED).filter((h) => !/portaria|\blei\b|decreto|com base/.test(folded.slice(h.index, h.index + h.length)) && !NOT_THE_DOCUMENT.test(near(h.index)))
    .map((h) => datesIn(text.slice(h.index, h.index + h.length))[0]).filter((d) => !!d))];
  const issued = issuedAll.length === 1 ? issuedAll[0] : null;
  const until = [...new Set(findAll(folded, VALID_UNTIL).filter((h) => !NOT_THE_DOCUMENT.test(near(h.index)) && !NOT_THE_DOCUMENT.test(folded.slice(h.index, h.index + h.length)))
    .map((h) => lastDate(text.slice(h.index, h.index + h.length))).filter((d): d is string => d !== null))];
  if (until.length > 1) return { until: null, issued, how: "", conflict: until.sort() };
  if (until.length) return { until: until[0], issued, how: "data escrita no documento", conflict: [] };
  const days = [...new Set([...folded.matchAll(VALID_DAYS)].map((m) => m[2]))];
  if (days.length > 1) return { until: null, issued, how: "", conflict: days.map((d) => `${d} dias`) };
  if (days.length && issued) return { until: addDays(issued, Number(days[0])), issued, how: `${days[0]} dias a partir da emissão, conforme o documento`, conflict: [] };
  if (defaultDays && issued) return { until: addDays(issued, defaultDays), issued, how: `${defaultDays} dias a partir da emissão, conforme o instrumento`, conflict: [] };
  return { until: null, issued, how: "", conflict: [] };
}
export const VALIDITY_LABEL = "Validade no marco da habilitação";
export function validityCheck(v: Validity, reference: string | null): Check {
  const label = VALIDITY_LABEL;
  if (v.conflict.length) return doubt(label, `O documento traz prazos diferentes (${v.conflict.map((d) => (/^\d{4}-/.test(d) ? formatDate(d) : d)).join(", ")}). Confira qual é o da certidão.`);
  if (!v.until) return doubt(label, "O prazo de validade não foi lido no documento nem fixado no instrumento.");
  if (!reference) return doubt(label, `Válido até ${formatDate(v.until)}, mas a data de referência da habilitação não foi informada.`);
  if (v.issued && v.issued > reference) return doubt(label, `Emitido em ${formatDate(v.issued)}, depois do marco (${formatDate(reference)}). Avalie se comprova condição existente no marco ou se atualiza documento vencido (Lei 14.133/2021, art. 64).`);
  return v.until >= reference
    ? ok(label, `Válido até ${formatDate(v.until)} (${v.how}); marco em ${formatDate(reference)}.`)
    : bad(label, `Venceu em ${formatDate(v.until)} (${v.how}), antes do marco (${formatDate(reference)}).`);
}
