/**
 * Ordem das fases para orientar a navegação da Central: regra geral (propostas, julgamento, habilitação) ou inversão prevista no
 * edital (Lei 14.133/2021, arts. 17 e 63). Só organiza a tela e diz de onde veio cada dado. Não declara que a inversão é válida, não
 * registra ato e não bloqueia etapa: na falta ou no conflito de dados vale a ordem geral, com aviso para uma pessoa conferir.
 */
import { evidenceAt, foldKeep } from "./textTools";
import { plain } from "./drafts";
import { coversLot } from "./qualification";
import { hasText, type Bidder, type DeclaredFact, type Evidence, type PageText, type Requirement } from "./types";

export type PhaseOrder = "convencional" | "invertida";
/** `definida`: há fonte e nada a contradiz; `regra_geral`: nada foi informado; `a_confirmar`: fonte incompleta ou em conflito. */
export type SequenceStatus = "definida" | "regra_geral" | "a_confirmar";
/** Decisão registrada por uma pessoa na Configuração do certame, com a revisão; `indisponivel` ⇒ existe ou pode existir, mas não foi lida. */
export type CertameDecision = { readonly status: "registrada"; readonly inverted: boolean; readonly revision: number } | { readonly status: "ausente" } | { readonly status: "indisponivel" };
export interface PhaseSequence { readonly order: PhaseOrder; readonly status: SequenceStatus; readonly notes: readonly string[]; readonly sources: readonly Evidence[] }

/** O que o edital em vigor diz: afirmação de cada ordem, menção que não decide e trecho que alguém precisa conferir. */
export interface NoticePhases { readonly inverted: readonly Evidence[]; readonly conventional: readonly Evidence[]; readonly mentioned: readonly Evidence[]; readonly unclear: readonly Evidence[] }

const PHASE = "(?:fase|etapa)s? d[ae] habilitacao(?: d[aeo]s? (?:licitantes?|proponentes?|empresas?))?", WILL = "(?:sera|ocorrera|dar-se-a|acontecera|tera inicio|iniciara|iniciar-se-a)";
/** Entre o verbo e a outra fase só cabem palavras de ligação: "antecederá a assinatura do contrato" não fala de julgamento. */
const LINKS = "(?:(?:aos?|as?|os?|de|d[ao]s?|e|fases?|etapas?|apresentacao|abertura|classificacao|envio|sessao|disputa|encerramento|conclusao|termino),? )*", NOT_APPEAL = "(?! d[aeo]s? (?:recursos?|impugnac))";
/** "antecederá, nos termos do art. 17, § 1º, as fases…" */
const ASIDE = "(?:, (?:nos termos|na forma|conforme|consoante|segundo|com (?:base|fundamento|fulcro)|de acordo|por forca|excepcionalmente|motivadamente|mediante)[^;]{0,120}?,)?", BARE = "(?<!documentos? (?:de|da|para) (?:a )?)\\bhabilitacao";
const of = (s: string) => new RegExp(s.replace(/ /g, "\\s+"), "g");
const BEFORE = of(`(?:${PHASE}|${BARE})${ASIDE}(?: (nao))? (?:antecedera|precedera|antecede|precede)${ASIDE} ${LINKS}(?:propostas?|lances?|julgamento)\\b${NOT_APPEAL}|${PHASE}${ASIDE}(?: (nao))? ${WILL}(?: realizada)? (?:antes|previamente|anteriormente) ${LINKS}(?:propostas?|lances?|julgamento)\\b${NOT_APPEAL}`);
const AFTER = of(`${PHASE}${ASIDE}(?: (nao))? (?:${WILL}(?: realizada)? (?:somente |apenas )?(?:apos|posteriormente|depois)|sucedera) ${LINKS}(?:lances?|julgamento)\\b${NOT_APPEAL}|fases? (?:de lances e )?(?:de |do )?julgamento(?: (nao))? (?:antecedera|precedera) (?:a |as )?(?:fase |etapa )?(?:de |da )?habilitacao`);
/** Redação que parece inverter, mas não diz tudo: fases pelo inciso da lei ou "a habilitação ocorrerá antes das propostas". Alguém confere. */
const LOOSE = of(`(?:${PHASE}|${BARE})(?: nao)? (?:antecedera|precedera|antecede|precede)(?![^.;]{0,90}(?:contrat|recurso|homologac|adjudicac))[^;]{0,90}?(?:incisos? (?:iii|iv)|propostas?|lances?|julgamento)\\b${NOT_APPEAL}|${BARE}${ASIDE}(?: nao)? ${WILL}(?: realizada| efetuada| processada| analisada| verificada| procedida| feita)? (?:antes|previamente|anteriormente) ${LINKS}(?:propostas?|lances?|julgamento)\\b${NOT_APPEAL}|julgamento(?: d[aeo]s? (?:propostas?|lances?))?(?: nao)? ${WILL}(?: realizado)? (?:apos|depois) ${LINKS}habilitacao|\\b(?:ordem das )?fases(?: nao)? (?:sera|serao|fica|ficam) invertidas?`);
/** Só a palavra não basta: "inversão de fases" já quis dizer o contrário na lei antiga do pregão. */
const WORD = of("inversao (?:da ordem )?(?:d[ae]s? )?fases"), DENIED = /(?:\bnao (?:havera|se aplica|sera adotada|sera admitida|ocorrera|adota|adotara|sera utilizada)|\bsem)(?: a)?\s*$/;
const CONDITION = /\bpoder(a|ao|ia)\b|facultad|\bpodendo\b|\bcaso\b|(?<!-)\bse\b(?!-)|\bquando\b|\bnas? licitac(ao|oes) em que\b|hipotese|eventual|desde que|\bsalvo\b|\bexceto\b/, ELSEWHERE = /(licitacao|certame|edital|pregao|concorrencia|minuta|versao) anterior|outr[ao] (licitacao|certame|edital)|fracassad|revogad|anulad/;
/** Depois da afirmação, qualquer condição ou alcance parcial tira a certeza. */
const LIMITS = /\bdesde que\b|\bquando\b|\bcaso\b|(?<!-)\bse\b(?!-)|\bsalvo\b|\bexceto\b|hipotese|\bsomente\b|\bapenas\b|exclusivamente|facultad|\bpoder(a|ao|ia)\b|\b(lotes?|grupos?|itens|item)\b/, PARTLY = /\b(?:para|n?os?|aos?|dos?) (?:os? )?(?:lotes?|itens|item|grupos?)\b|\bsomente\b|\bapenas\b|exclusivamente|a criterio/, FOLLOWS = /^[.;]\s*(?:\d[\d.]*\s*)?(?:est[ae]|ess[ae]|tal|a presente) (?:regra|inversao|disposicao|previsao|ordem)[^.;]*(?:\bapenas|\bsomente|exclusiv|\blotes?\b|\bitens\b|nao se aplica|nao vale)/, FORBIDS = /vedad|proibid|impedid|inadmiss|nao se admit|nao (e|sera) (admitid|permitid)/;
/** Pergunta ou quadrinho de marcar não é previsão. */
const ASKED = /\?|\([ x]?\)|\bresposta\b/;
const REWRITES = /onde se le|leia-se|suprim|exclu[ií]|sem efeito|(?<!sem )altera|nova redacao|retific|revoga/;
/** Trecho lido da página seguinte e alcance da frase em volta do achado, para texto sem pontuação não travar a leitura. */
const TAIL = 500, REACH = 2000;

/** Ponto de abreviatura ("art. 17", "nº.") não termina a frase. */
const STOP = /(?<!\b(?:arts?|incs?|al|n|no|par))\.(?=\s|$)|;(?=\s|$)/, STOPS = new RegExp(STOP.source, "g");
const sentenceStart = (s: string): number => { let at = 0; for (const m of s.matchAll(STOPS)) at = m.index + 1; return at; };
/** Páginas na ordem em que chegaram, só do edital e das retificações em vigor. */
export function readNoticePhases(pages: readonly PageText[]): NoticePhases {
  const out = { inverted: [] as Evidence[], conventional: [] as Evidence[], mentioned: [] as Evidence[], unclear: [] as Evidence[] }, live = pages.filter(hasText), clauses: { id: string; documentId: string; evidence: Evidence }[] = [];
  live.forEach((p, k) => {
    // Frase que continua na página seguinte: a leitura vai até ela, mas a origem é a página em que a frase começa.
    const next = live[k + 1], own = foldKeep(p.text), f = next && next.documentId === p.documentId && next.page === p.page + 1 ? `${own} ${foldKeep(next.text.slice(0, TAIL))}` : own;
    const read = new Set<number>(), visit = (re: RegExp, kind: "inverted" | "conventional" | "word" | "loose") => { for (const m of f.matchAll(re)) {
      if (m.index >= own.length || (kind === "loose" && read.has(m.index))) continue; read.add(m.index);
      const from = Math.max(0, m.index - REACH), end = m.index + m[0].length, near = f.slice(from, m.index), before = near.slice(sentenceStart(near)), rest = f.slice(end, end + REACH), stop = rest.search(STOP), sentence = before + m[0] + (stop < 0 ? rest : rest.slice(0, stop));
      const evidence = evidenceAt(p, m.index, Math.min(m[0].length, own.length - m.index), 60), negative = kind === "word" ? DENIED.test(before) : m.slice(1).some(Boolean);
      const list = REWRITES.test(sentence) ? "unclear" : CONDITION.test(before) || CONDITION.test(m[0]) || ELSEWHERE.test(sentence) ? "mentioned" : kind === "word" ? (negative ? "conventional" : "unclear") : kind === "loose" || negative || FORBIDS.test(before) || PARTLY.test(before) || (stop >= 0 && FOLLOWS.test(rest.slice(stop))) || ASKED.test(rest.slice(0, 200)) || LIMITS.test(sentence.slice(before.length + m[0].length)) ? "unclear" : kind;
      out[list].push(p.state === "ocr" && list === "inverted" ? { ...evidence, viaOcr: true } : evidence);
      const id = /(?:^|\n)[^\S\n]*[*#]*(\d{1,3}(?:\.\d{1,3})+)\.?(?!\d)[^\n]*$/.exec(p.text.slice(0, m.index))?.[1]; if (list === "inverted" && id) clauses.push({ id, documentId: p.documentId, evidence });
    } };
    visit(BEFORE, "inverted"); visit(AFTER, "conventional"); visit(WORD, "word"); visit(LOOSE, "loose");
  });
  // A retificação pode mexer no item da inversão só pelo número, sem repetir o texto.
  for (const c of clauses) for (const p of live.filter((x) => x.documentId !== c.documentId)) { const at = new RegExp(`\\b(?:item|itens|subitem|clausula)\\b[^.;\\n]{0,40}?(?<![\\d.])${c.id.replace(/\./g, "\\.")}(?!\\d|\\.\\d)`).exec(foldKeep(p.text)); if (at) out.unclear.push(evidenceAt(p, at.index, at[0].length, 60)); }
  return out;
}

const REGULAR = "Regra geral da Lei 14.133/2021 (art. 17): propostas e julgamento antes da habilitação.", MOTIVE = "O ato motivado que a lei pede (art. 17, § 1º) não foi conferido aqui.";
const COMMON = /preg[aã]o|concorr[eê]ncia/i;
export interface SequenceInput { readonly decision: CertameDecision; readonly notice: NoticePhases; /** Edital e retificações em vigor já lidos por inteiro? */ readonly reading: "nenhum" | "incompleto" | "completo"; readonly modality: string }
export function resolveSequence(p: SequenceInput): PhaseSequence {
  const { decision: d, notice: n } = p, says = n.inverted.length > 0, denies = n.conventional.length > 0, registered = d.status === "registrada" ? `Configuração do certame, revisão ${d.revision}` : "";
  const rite = p.modality.trim() && !COMMON.test(p.modality) ? ["A modalidade deste processo pode ter rito próprio: aqui a ordem serve só para navegar."] : [];
  const make = (order: PhaseOrder, status: SequenceStatus, notes: string[], sources: readonly Evidence[] = []): PhaseSequence => ({ order, status, notes: [...notes, ...rite], sources: sources.slice(0, 4) });
  const confirm = (why: string, sources: readonly Evidence[] = []) => make("convencional", "a_confirmar", [why, "Até alguém conferir, a tela segue a regra geral: propostas e julgamento antes da habilitação."], sources);
  if (says && denies) return confirm("O edital traz trechos diferentes sobre a ordem das fases.", [...n.inverted, ...n.conventional]);
  if (d.status === "registrada" && d.inverted) {
    if (denies) return confirm(`A ${registered} indica inversão das fases, mas o edital diz o contrário.`, n.conventional);
    if (!says) return confirm(p.reading === "nenhum" ? `A ${registered} indica inversão das fases. Falta o edital lido aqui: a inversão precisa estar prevista nele.` : `A ${registered} indica inversão das fases, mas a previsão não foi localizada no edital lido.`, n.unclear);
  }
  if (says) {
    if (d.status === "registrada" && !d.inverted) return confirm(`O edital prevê a habilitação antes do julgamento, mas a ${registered} indica que não há inversão.`, n.inverted);
    if (d.status === "indisponivel") return confirm("O edital prevê a habilitação antes do julgamento, mas não foi possível consultar a Configuração do certame.", n.inverted);
    if (n.unclear.length) return confirm("O edital prevê a habilitação antes do julgamento, mas outro trecho ou retificação pode mudar isso.", [...n.inverted, ...n.unclear]);
    if (p.reading !== "completo") return confirm("O edital prevê a habilitação antes do julgamento, mas ainda há edital ou retificação sem leitura completa.", n.inverted);
    if (n.inverted.every((e) => e.viaOcr)) return confirm("A previsão de inversão foi lida de uma imagem do edital.", n.inverted);
    return make("invertida", "definida", [`Conforme previsão no edital${registered ? ` e na ${registered}` : ""}. ${MOTIVE}`], n.inverted);
  }
  if (n.unclear.length) return confirm("O edital ou uma retificação fala em mudança na ordem das fases, sem deixar claro qual vale.", n.unclear);
  if (denies) return make("convencional", "definida", ["Conforme o edital."], n.conventional);
  if (d.status === "registrada") return make("convencional", "definida", [`Conforme a ${registered}, sem inversão.`]);
  const gap = p.reading === "nenhum" ? "O edital ainda não foi lido aqui." : p.reading === "incompleto" ? "Há edital ou retificação sem leitura completa: a previsão de inversão pode estar no que falta." : n.mentioned.length ? "O edital só menciona a possibilidade de inversão, sem adotá-la." : "Nenhuma previsão de inversão foi localizada no edital.";
  return make("convencional", "regra_geral", [`${REGULAR} ${gap}${d.status === "indisponivel" ? " Não foi possível consultar a Configuração do certame." : ""}`], n.mentioned.slice(0, 1));
}

/** Regularidade com as Fazendas: em qualquer ordem de fases, só é exigida depois do julgamento e do mais bem classificado (art. 63, III). */
const FISCAL: readonly Requirement["kind"][] = ["cnd_federal", "cnd_estadual", "cnd_municipal"];
export const isFiscal = (r: Pick<Requirement, "kind">): boolean => FISCAL.includes(r.kind);
/**
 * O que os atos registrados dizem do julgamento deste licitante, lote a lote. É só informação: a Central não guarda a classificação
 * final, e aceitação de proposta não a comprova. Por isso o ponto fiscal nunca entra sozinho num pedido: quem escolhe é a pessoa.
 */
export function judgmentNote(bidder: Pick<Bidder, "lots">, facts: readonly Pick<DeclaredFact, "type" | "lot">[]): string {
  const of = (type: DeclaredFact["type"]) => [...new Set(facts.filter((f) => f.type === type).map((f) => f.lot.trim()))].sort();
  const accepted = of("aceitacao"), out = of("desclassificacao"), named = accepted.filter(Boolean), missing = bidder.lots.filter((l) => !coversLot(named, l)), notes: string[] = [];
  const list = (lots: readonly string[]) => `${lots.slice(0, 10).map((l) => plain(l) || "sem indicar lote").join(", ")}${lots.length > 10 ? ` e mais ${lots.length - 10}` : ""}`;
  if (!accepted.length) notes.push("Nenhuma aceitação de proposta está registrada para este licitante.");
  if (named.length) notes.push(`Aceitação de proposta registrada para: ${list(named)}. ${missing.length ? `Sem aceitação registrada especificamente para: ${list(missing)}.` : bidder.lots.length ? "" : "Ela não vale para outro lote ou item."}`.trim());
  if (accepted.includes("")) notes.push("Há aceitação de proposta registrada sem indicar lote ou item: confira a que ela se refere.");
  if (out.length) notes.push(`Há desclassificação registrada${out.some(Boolean) ? ` (${list(out)})` : ""}: confira a situação antes de pedir.`);
  notes.push(`${accepted.length ? "Aceitação não comprova a classificação final. " : ""}A Central não registra a classificação final: confira na ata do certame, por lote ou item.`);
  return notes.join(" ");
}
/** Regra e situação numa frase só, para tela, minuta, relatório e consulta. */
export const FISCAL_RULE = "Em qualquer ordem de fases, a regularidade fiscal só é exigida depois do julgamento das propostas e apenas do licitante mais bem classificado (Lei 14.133/2021, art. 63, III). A falta dela antes disso não é, por si só, descumprimento.";
