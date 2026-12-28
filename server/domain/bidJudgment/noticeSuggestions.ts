/** Dados do certame lidos do edital: número, data da sessão, valor estimado e se é obra. Sem IA; nada é gravado aqui. */
import { parseBRL } from "../money";
import { factOf, optionAt, type FactOption, type SourcedFact } from "./sourcedFact";
import { datesIn, fold } from "./textTools";
import { hasText, type PageText } from "./types";

export type Suggestion =
  | { readonly field: "noticeNumber" | "referenceDate" } & SourcedFact<string>
  | { readonly field: "estimatedValueCents" } & SourcedFact<number>
  | { readonly field: "engineeringWork" } & SourcedFact<boolean>;

/** Capa e primeiras páginas: adiante, o edital cita outros certames e modelos. */
const FRONT_PAGES = 3;
const NUMBER = /(preg[ãa]o|concorr[êe]ncia|dispensa|inexigibilidade|credenciamento|leil[ãa]o|concurso|chamamento|chamada)(?:\s+(?:eletr[ôo]nic[ao]|presencial|p[úu]blic[ao]|de\s+licita[çc][ãa]o))*\s*(?:srp\s*)?(?:n[º°o.]{0,2}\s*)?(\d{1,5})\s*\/\s*(\d{4})(?!\d)/giu;
const MODALITY: Readonly<Record<string, string>> = { pregao: "Pregão", concorrencia: "Concorrência", dispensa: "Dispensa", inexigibilidade: "Inexigibilidade", credenciamento: "Credenciamento", leilao: "Leilão", concurso: "Concurso", chamamento: "Chamamento", chamada: "Chamada" };
export function noticeNumbers(pages: readonly PageText[]): FactOption<string>[] {
  return pages.filter(hasText).flatMap((p) => [...p.text.matchAll(NUMBER)].map((m) => optionAt(`${MODALITY[fold(m[1])] ?? m[1]} ${m[2]}/${m[3]}`, p, m.index, m[0].length)));
}
export const sameNumber = (v: string): string => v.replace(/^\D+/, "").replace(/^0+(?=\d)/, "");

/** No título do documento o número é o do próprio certame; no meio de uma frase pode ser o de outro. */
const TITLE = /^[#*>\s"“]*(?:(?:edital|aviso|minuta|preâmbulo|primeira|segunda|terceira|retifica[çc][ãa]o|errata|republica[çc][ãa]o|licita[çc][ãa]o|modalidade|d[eoa]s?|n[º°o.]*|\d+|[-–:|/*])[\s:|]*)*$/iu;
function isTitle(text: string, at: number): boolean {
  const start = text.lastIndexOf("\n", at - 1) + 1, prefix = text.slice(start, at), above = fold(text.slice(0, start).trimEnd().split("\n").at(-1) ?? "");
  // A linha de cima que termina em "do" continua nesta: "Republicação do / Pregão nº…".
  if (/\b(d[aeo]s?|ao?|n[ao]|em|pel[ao]|referente|ref\.?)$/.test(above) || /republica|fracassad|desert|revogad|anulad|referente|oriund|origem/.test(fold(prefix))) return false;
  return TITLE.test(prefix) || (prefix.length <= 120 && /\p{Lu}{3}/u.test(prefix) && !/\p{Ll}/u.test(prefix));
}
function ownNumbers(pages: readonly PageText[]): FactOption<string>[] {
  return pages.filter(hasText).flatMap((p) => [...p.text.matchAll(NUMBER)].map((m) => optionAt(`${MODALITY[fold(m[1])] ?? m[1]} ${m[2]}/${m[3]}`, p, m.index, m[0].length, isTitle(p.text, m.index) ? "" : "O número aparece no meio do texto: confira se é o deste certame.")));
}

const SESSION = /(?:abertura|in[íi]cio|realiza[çc][ãa]o)\s+d[aoe]s?\s+(?:sess[ãa]o|certame|disputa|licita[çc][ãa]o|propostas)|data\s+d[ae]\s+(?:sess[ãa]o|abertura)|sess[ãa]o\s+p[úu]blica/giu;
/** Entre o rótulo e a data só cabem palavras de ligação: lei, portaria ou outro prazo no meio quebram a ligação. */
const TO_DATE = /^(?:[\s|:,*()–-]|p[úu]blica|de\s+pre[çc]os|disputa|lances|eletr[ôo]nica|presencial|ser[áa]|realizad[ao]|ocorrer[áa]|d[oae]s?|n[oa]|em|[àa]s?|dia|data|e|hor[áa]rio|hora|\d{1,2}\s*(?:h|:)\s*(?:\d{2})?\s*(?:min|h)?|horas|certame|licita[çc][ãa]o|propostas|disputa|(?:segunda|ter[çc]a|quarta|quinta|sexta)(?:-feira)?)*$/iu;
const DATE_AT = /\d{1,2}[/.]\d{1,2}[/.]\d{4}|\d{1,2}[º°]?\s+de\s+\p{L}+\s+de\s+\d{4}/iu, OTHER_DEADLINE = /impugna|esclareciment|audi[êe]ncia|visita|vistoria|consulta|antes|at[ée]\b|limite|publica(?:d|ç)|portaria|decreto|\blei\b|recebimento/iu;
function sessionDates(pages: readonly PageText[]): FactOption<string>[] {
  return pages.filter(hasText).flatMap((p) => [...p.text.matchAll(SESSION)].flatMap((m) => {
    const from = m.index + m[0].length, window = p.text.slice(from, from + 110), at = DATE_AT.exec(window); if (!at || !TO_DATE.test(window.slice(0, at.index))) return [];
    const line = p.text.slice(p.text.lastIndexOf("\n", m.index - 1) + 1, m.index).split(/[.;](?=\s)/).at(-1)!; if (OTHER_DEADLINE.test(line)) return [];
    const date = datesIn(at[0])[0], rest = p.text.slice(from + at.index + at[0].length, from + at.index + at[0].length + 100).split(/[.;](?=\s)/)[0];
    return date ? [optionAt(date, p, m.index, m[0].length + at.index + at[0].length, /cancel|adiad|suspen|transferid|remarcad|revogad|anulad|fracassad|desert|\bfoi\b|para\s+(o\s+dia\s+)?\d/i.test(rest) ? "O texto fala em mudança ou cancelamento da sessão: confira a data que vale." : "")] : [];
  }));
}

const ESTIMATE = /valor\s+(?:(?:total|global|m[áa]ximo)\s+(?!\s*[:|]))*(?:estimado|m[áa]ximo(?=\s*[:|])|de\s+refer[êe]ncia|or[çc]ado|m[áa]ximo\s+(?:aceit[áa]vel|admitido|da\s+(?:contrata[çc][ãa]o|licita[çc][ãa]o)))[^.|;]{0,90}?(?:\|\s*)?R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/giu;
/** O valor estimado citado como base de outra conta não é o valor estimado. */
const DERIVED = /%|por cento|equivale|ou seja|correspond|patrim|capital|garantia|cau[çc][ãa]o|multa|parcela/iu;
/** Entre "valor estimado" e o número só cabe a própria contratação. */
const OWN_VALUE = /^valor(?:[\s:|(),-]|total|global|maximo|estimado|orcado|aceitavel|admitido|referencia|contratacao|licitacao|certame|objeto|obra|servicos?(?! de)|presente|pel[ao]|administracao|sigiloso|importancia|perfaz|sera|fixado|em|d[aeo]|dest[ae]|para|e|a|o)*$/;
function estimates(pages: readonly PageText[]): FactOption<number>[] {
  return pages.filter(hasText).flatMap((p) => [...p.text.matchAll(ESTIMATE)].flatMap((m) => {
    const before = p.text.slice(Math.max(0, m.index - 160), m.index).split(/[.;](?=\s)/).at(-1)!, cents = parseBRL(m[1]); if (!cents || /unit[áa]ri|por\s+(item|lote)/i.test(m[0]) || DERIVED.test(before) || DERIVED.test(m[0])) return [];
    const around = p.text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40);
    return [optionAt(cents, p, m.index, m[0].length, /\[REVISAR/i.test(around) ? "O edital marca este valor para revisão." : /\bcotas?\b|mensa(l|is)|por\s+m[êe]s|\banua(l|is)|anterior|vigente|m[ãa]o\s+de\s+obra|materia(l|is)\b|di[áa]ri[ao]|por\s+hora/i.test(around) ? "O valor pode ser só de uma parte, de um período ou de outro contrato." : !OWN_VALUE.test(fold(m[0].slice(0, m[0].search(/R\$/)))) ? "O texto diz a que o valor se refere: confira se é a contratação inteira." : /\b(lotes?|item|grupo|etapa)\b/i.test(around) ? "O valor pode ser de um lote ou item." : "")];
  }));
}

const WORKS = /\bobras?\b|engenharia|paviment|recape|construc|reforma|edificac|drenagem/, WORK_REGIME = /empreitada (por|integral)|\bbdi\b|planilha orcamentaria/;
function engineering(pages: readonly PageText[], processObject: string): FactOption<boolean>[] {
  const regime = pages.some((p) => WORK_REGIME.test(fold(p.text)));
  return pages.filter(hasText).flatMap((p) => { const m = /objeto\s*:?[^.;]{5,240}/iu.exec(p.text); if (!m) return [];
    const f = `${fold(m[0])} ${fold(processObject)}`.replace(/mao[- ]de[- ]obra/g, " "); if (!WORKS.test(f) || /aquisic|fornecimento de/.test(f)) return [];
    return [optionAt(true, p, m.index, Math.min(m[0].length, 160), /limpeza|vigilancia|manutencao|locacao|consultoria|software|sistema|licenca de uso|assessoria|treinamento|elaboracao|estofad|mobiliari|seguro|transporte|\bcursos?\b/.test(f) ? "O objeto também fala em serviço comum: confirme se é de engenharia." : regime ? "" : "O objeto parece obra, mas o edital não fala em empreitada, BDI nem planilha orçamentária.")]; }).slice(0, 1);
}

export function suggestSettings(pages: readonly PageText[], processObject = ""): Suggestion[] {
  // O documento mais novo vem primeiro: retificação de data aparece antes da data original, e as duas ficam à vista.
  const order = [...new Set(pages.map((p) => p.documentId))].reverse(), recent = order.flatMap((id) => pages.filter((p) => p.documentId === id)), front = recent.filter((p) => p.page <= FRONT_PAGES);
  const number = factOf(ownNumbers(front), sameNumber), date = factOf(sessionDates(front)), value = factOf(estimates(recent)), works = factOf(engineering(front, processObject));
  return [...(number ? [{ field: "noticeNumber" as const, ...number }] : []), ...(date ? [{ field: "referenceDate" as const, ...date }] : []), ...(value ? [{ field: "estimatedValueCents" as const, ...value }] : []), ...(works ? [{ field: "engineeringWork" as const, ...works }] : [])];
}
