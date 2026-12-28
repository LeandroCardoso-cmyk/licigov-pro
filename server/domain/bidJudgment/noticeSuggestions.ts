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

const SESSION = /(?:abertura|in[íi]cio|realiza[çc][ãa]o)\s+d[aoe]s?\s+(?:sess[ãa]o|certame|disputa|licita[çc][ãa]o|propostas)|data\s+d[ae]\s+(?:sess[ãa]o|abertura)|sess[ãa]o\s+p[úu]blica/giu;
function sessionDates(pages: readonly PageText[]): FactOption<string>[] {
  return pages.filter(hasText).flatMap((p) => [...p.text.matchAll(SESSION)].flatMap((m) => {
    // Até o fim da frase: "contado da abertura da sessão pública." não traz data.
    const from = m.index + m[0].length, window = p.text.slice(from, from + 90).split(/\.(?:\s|$)|;/)[0], date = datesIn(window)[0];
    return date ? [optionAt(date, p, m.index, m[0].length + Math.min(window.length, 40), /impugna|esclareciment|at[ée]\b/i.test(window.slice(0, 40)) ? "A data está perto de outro prazo: confira se é a da sessão." : "")] : [];
  }));
}

const ESTIMATE = /valor\s+(?:(?:total|global|m[áa]ximo)\s+)*(?:estimado|de\s+refer[êe]ncia|m[áa]ximo|or[çc]ado)[^.|;]{0,90}?(?:\|\s*)?R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/giu;
function estimates(pages: readonly PageText[]): FactOption<number>[] {
  return pages.filter(hasText).flatMap((p) => [...p.text.matchAll(ESTIMATE)].flatMap((m) => {
    const cents = parseBRL(m[1]); if (!cents || /unit[áa]ri|por\s+(item|lote)/i.test(m[0])) return [];
    const around = p.text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40);
    return [optionAt(cents, p, m.index, m[0].length, /\[REVISAR/i.test(around) ? "O edital marca este valor para revisão." : /\b(lote|item)\s*(n[º°o.]*\s*)?\d/i.test(around) ? "O valor pode ser de um lote ou item." : "")];
  }));
}

const WORKS = /\bobras?\b|engenharia|paviment|recape|construc|reforma|edificac|drenagem/, WORK_REGIME = /empreitada (por|integral)|\bbdi\b|planilha orcamentaria/;
function engineering(pages: readonly PageText[], processObject: string): FactOption<boolean>[] {
  const regime = pages.some((p) => WORK_REGIME.test(fold(p.text)));
  return pages.filter(hasText).flatMap((p) => { const m = /objeto\s*:?[^.;]{5,240}/iu.exec(p.text); if (!m) return [];
    const f = `${fold(m[0])} ${fold(processObject)}`; return WORKS.test(f) && !/aquisic|fornecimento de/.test(f) ? [optionAt(true, p, m.index, Math.min(m[0].length, 160), regime ? "" : "O objeto parece obra, mas o edital não fala em empreitada, BDI nem planilha orçamentária.")] : []; }).slice(0, 1);
}

export function suggestSettings(pages: readonly PageText[], processObject = ""): Suggestion[] {
  // O documento mais novo vem primeiro: retificação de data aparece antes da data original, e as duas ficam à vista.
  const order = [...new Set(pages.map((p) => p.documentId))].reverse(), recent = order.flatMap((id) => pages.filter((p) => p.documentId === id)), front = recent.filter((p) => p.page <= FRONT_PAGES);
  const number = factOf(noticeNumbers(front), sameNumber), date = factOf(sessionDates(front)), value = factOf(estimates(recent)), works = factOf(engineering(front, processObject));
  return [...(number ? [{ field: "noticeNumber" as const, ...number }] : []), ...(date ? [{ field: "referenceDate" as const, ...date }] : []), ...(value ? [{ field: "estimatedValueCents" as const, ...value }] : []), ...(works ? [{ field: "engineeringWork" as const, ...works }] : [])];
}
