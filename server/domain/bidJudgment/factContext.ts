/**
 * De quem é o número: contexto em volta de um percentual ou prazo já localizado. Serve para que o dado de terceiro (referência do
 * TCU, orçamento da Administração) ou de outra entrega (divulgação, garantia contratual) não preencha o campo do licitante.
 * Comprovadamente alheio ⇒ fora. Não dá para dizer ⇒ opção com aviso, para a pessoa escolher. Textos já sem acento e em minúsculas.
 */

/** `proprio`: nada indica terceiro; `alheio`: é comprovadamente de outro; `duvida`: uma pessoa precisa dizer. */
export type Belonging = "proprio" | "alheio" | "duvida";

/** Parâmetro de controle: nunca é o BDI de quem fez o orçamento. */
const CONTROL = /\btcu\b|tribunal de contas|\bacordaos?\b/;
/** Só na planilha do licitante: o número da Administração é a referência, não o declarado. No orçamento do certame, é o próprio. */
const WHO = "(?:administracao|orgao|municipio|prefeitura)", SUBJECT = "(?:bdis?|percentua(?:l|is)|taxas?|valor(?:es)?|orcamentos?|planilhas?|composic(?:ao|oes)|quadros?|parametros?|encargos)";
const OFFICIAL = new RegExp(`\\b${SUBJECT}(?: sociais| orcamentaria| do bdi| de bdi)?(?: de| d[ao])? referencia(?:l|is)?\\b|^referencia(?:l|is)?\\W*$|^referencia\\W+(?:d[aeo] )?${WHO}\\b|\\breferencia d[aeo] (?:${WHO}|(?:edital|orcamento|licitacao)\\W*$)|\\borcamento (?:base|estimad[oa]|d[aeo] (?:${WHO}|edital))|\\b(?:bdi|percentua(?:l|is)|valor(?:es)?|planilha) d[aeo] (?:${WHO}|edital)\\b`);
/** "Referência para edificações": pode ser parâmetro; "Referência: Edital 3/2026" ou "Referência de preços", não. */
const MAYBE = /^referencia(l|is)? (para|a|n[ao]s?|d[aeo]s?) (?!precos?|custos?)/;
const RANGE = /\blimites?\b|\bmaxim[oa]s?\b|\bminim[oa]s?\b|\bteto\b|\bfaixas?\b|\bquartil|\bmedian?[oa]s?\b/;
const OWN = /\bpropost[ao]s?\b|licitante|proponente|\bnoss[ao]s?\b|adotad|aplicad|declarad|\bempresa\b|contratada/;
/** "Orçamento base: SINAPI 10/2026" traz a própria informação: pode ser só a origem dos preços. Acórdão ou TCU citado como método de cálculo; só o título que fala em referência é, com certeza, o número de controle. */
const CONTROL_FIGURE = /referenc|parametro/;
/** Frase que explica o próprio cálculo ("conforme referência do TCU") não é título de bloco de terceiro. */
const EXPLAINS = /conforme|segundo|com base|observ|segue|atend|limitad|dentro|abaixo|inferior|considerand|utiliz|calculad|parametrizad/;

/** O que um título diz sobre os números que vêm embaixo dele; nulo quando não diz nada. */
export function headingBelonging(heading: string, ofBidder: boolean): Belonging | null {
  const h = heading.replace(/\s+/g, " ").trim(), own = OWN.test(h), third = CONTROL.test(h) || (ofBidder && OFFICIAL.test(h));
  if (third) return own || EXPLAINS.test(h) || (CONTROL.test(h) ? !CONTROL_FIGURE.test(h) : /:\s*\S/.test(h)) || h.split(" ").length > 10 ? "duvida" : "alheio";
  return RANGE.test(h) || (ofBidder && !own && MAYBE.test(h)) ? "duvida" : own ? "proprio" : null;
}

export interface ContextLine { readonly f: string; readonly cells: readonly string[]; readonly documentId: string }
/** Linhas acima em que ainda se procura o título do bloco. As parcelas do BDI, linhas com número, não contam. */
const REACH = 6, FARTHEST = 40;
const hasFigure = (s: string): boolean => /\d\s*%|\d[.,]\d/.test(s);
/** A quem pertence o percentual da linha `at`, pelos títulos acima dela, pela coluna da tabela e pela aba da planilha. */
export function percentBelonging(lines: readonly ContextLine[], at: number, digits: string, ofBidder: boolean, folded: (s: string) => string): Belonging {
  const line = lines[at], next = lines[at + 1], column = line.cells.findIndex((c) => c.replace(/\s*%$/, "") === digits);
  const same = (l: ContextLine | undefined): l is ContextLine => !!l && l.documentId === line.documentId, isTab = (l: ContextLine) => /^aba: /.test(l.f);
  let between = false, frame = false, seen = 0, found: Belonging | null = null;
  for (let i = at - 1; i >= 0 && at - i <= FARTHEST && seen < REACH && found === null; i--) {
    const l = lines[i]; if (!same(l) || isTab(l)) break; if (!hasFigure(l.f)) seen++;
    const filled = l.cells.filter(Boolean);
    if (filled.length > 1 && frame && hasFigure(l.f)) { found = "proprio"; continue; }
    if (filled.length > 1) { // Cabeçalho de tabela: vale o que está escrito na coluna do número.
      const title = column > 0 && l.cells.length === line.cells.length && !hasFigure(l.f) ? headingBelonging(folded(l.cells[column] ?? ""), ofBidder) : null;
      if (title) found = title; else between = true; continue;
    }
    // Quadro novo depois de outro número: o bloco de cima já terminou.
    if (hasFigure(l.f)) { if (frame) found = "proprio"; between = true; continue; }
    const says = headingBelonging(l.f, ofBidder);
    if (says) found = says === "alheio" && between ? "duvida" : says;
    else if (/\bbdi\b|composicao|orcament|planilha|encargos/.test(l.f)) frame = between = true; // Título de quadro não diz de quem é: se logo acima houver referência, alguém confere.
    else between = true;
  }
  if (found === null || found === "proprio") {
    // A aba inteira pode ser a referência, por mais longe que o nome dela esteja.
    for (let i = at - 1; i >= 0 && same(lines[i]); i--) if (isTab(lines[i])) { const tab = headingBelonging(lines[i].f.slice(5), ofBidder); if (tab && tab !== "proprio") return found === "proprio" ? "duvida" : tab; break; }
    if (same(next) && /^\s*(\(|\*|fonte\b|obs)/.test(next.f) && headingBelonging(next.f, ofBidder) && headingBelonging(next.f, ofBidder) !== "proprio") return "duvida";
  }
  return found ?? "proprio";
}

/** Entregas que não são o objeto, e outros prazos que a leitura pode alcançar logo depois do rótulo. */
const OTHER_DELIVERY = /divulgac|propagand|publicitari|\bmarketing\b|\bgarantias?\b|\bcauc(ao|oes)\b|\bseguros?\b|\bapolices?\b|\bfiancas?\b|amostra|document|propostas?\b|relatori|\blaudos?\b|catalogo|prototip|\bmanua(l|is)\b|certid|certificad|\bnotas? fisca(l|is)\b|\bfaturas?\b|cronograma|planilha|\bas built\b|habilitac|recursos?\b|comprovante|pagamento|validade|vigencia/;
/** Entregas que quase nunca são o objeto: citadas logo antes do prazo, mesmo com quantidade ou valor, pedem conferência. */
const APART = /divulgac|propagand|publicitari|\bmarketing\b|\bgarantia (contratual|d[ae] execucao)|\bcauc(ao|oes)\b|seguro[- ]garantia|\bapolices?\b|\bfiancas?\b|amostra|prototip/;
/** Parte do objeto ou peça que pode ser ou não o objeto: uma pessoa diz. */
const PARTIAL = /\bparcelas?\b|\blotes?\b|\betapas?\b|\bparcia(l|is)\b|\bprimeir[oa]s?\b|\bsegund[oa]s?\b|\bultim[oa]s?\b|\bremessas?\b|\bcomplementar|\bacessorios?\b|\breposic|\bsubstitu|\blay-?outs?\b|\bartes?\b|\bfolders?\b|\bfolhetos?\b|\bpanfletos?\b|\bcartaz(es)?\b|\bbanners?\b|\bbrindes?\b|\bconvites?\b|\bprojetos?\b|\bchaves?\b/;
/** Palavras que não dão nome ao que é entregue. */
const LINK = /(?<![a-z])(?:a|as|o|os|e|de|da|das|do|dos|ao|aos|para|por|prazo|entrega|respectiv[oa]s?|materia(?:l|is)(?: (?:grafic|impress|promociona)[a-z]+)?)(?![a-z])/g;
const starts = (t: string): string => t.replace(/^[\s:|(=–—-]+/, "");
/** Condição completa na própria linha ("Garantia: 12 meses", "Pagamento: à vista", outro prazo já com o número) não é título do prazo seguinte. */
const heads = (t: string): boolean => !/\bprazo\b[^\d]*\d+[^\d]*dias/.test(t) && (APART.test(t) || (OTHER_DELIVERY.test(t) && !/\d|:\s*\S|\bconforme\b|de acordo/.test(t)));
/** O prazo é do objeto? `gap` vai do rótulo "prazo de entrega" ao número; `line` e `above`, o que vem antes; `after`, o que vem depois. */
export function deliveryBelonging(p: { gap: string; line: string; above: string; after: string; /** Linhas antes de `above`, no mesmo bloco. */ farther?: readonly string[] }): Belonging {
  const text = starts(p.gap), end = text.search(/[:|,()=–—]/), head = end < 0 ? text : text.slice(0, end), rest = end < 0 ? "" : text.slice(end), other = OTHER_DELIVERY.exec(head);
  // "Material de divulgação" é outra entrega; "equipamentos e manuais" ainda é o objeto, com algo junto.
  if (other) return /[a-z]{3,}/.test(head.slice(0, other.index).replace(LINK, " ")) ? "duvida" : "alheio";
  const about = /^\s*(?:corridos)?[\s,(–—-]*(?:para|referentes?|relativ[oa]s?|quanto|n[oa] caso)\b([^,;:]{0,45})/.exec(p.after);
  if (about && OTHER_DELIVERY.test(about[1])) return "alheio";
  if (/^\s*(?:corridos)?\s*(?:d[aeo]s?|para)\s+(?:[ao]s?\s+)?(?:materia(?:l|is)\s+|pecas\s+)?(?:de\s+)?/.test(p.after)) { const thing = p.after.replace(/^\s*(?:corridos)?\s*(?:d[aeo]s?|para)\s+(?:[ao]s?\s+)?(?:materia(?:l|is)\s+|pecas\s+)?(?:de\s+)?/, ""); if ([APART, PARTIAL].some((re) => thing.search(re) === 0)) return "duvida"; }
  // "5 dias (material de divulgação)": o complemento solto diz de que entrega se fala; "(contados da garantia)" e "- Garantia: 12 meses", não.
  const aside = /^\s*(?:corridos)?\s*[(–—-]\s*(?!cont|apos|a partir|depois|conforme|segundo|d[aeo]s?\b)([^):;.\d\n]{3,60})(?:\)|[.;]|$)/.exec(p.after);
  if (aside && OTHER_DELIVERY.test(aside[1])) return "duvida";
  const cells = p.line.split(/[|;]/), last = cells.pop() ?? "";
  if (OTHER_DELIVERY.test(rest) || cells.some(heads) || APART.test(last) || OTHER_DELIVERY.test(last.replace(/^.*\d/, "")) || heads(p.above) || (p.farther ?? []).some((t) => APART.test(t) && heads(t))) return "duvida";
  return PARTIAL.test(head) || PARTIAL.test(rest) ? "duvida" : "proprio";
}
