/**
 * TIRA-DUVIDAS-KNOWLEDGE-CLOSURE-02 — leitura determinística da pergunta: temas curados, artigos e normas citados, matéria.
 * Não decide mérito; só escolhe quais fontes conferidas o modelo vai ler e quais avisos a resposta precisa levar.
 */
import { parseLegalReferences } from "../institutionalIntegration/canonicalLocator";
import { citedNorms, type CitedNormMention } from "../assistantConversation";
import { KNOWLEDGE_TOPICS, LEI_14133, type KnowledgeTopic } from "./catalog";

export const foldText = (s: string): string => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

export const MAX_TOPICS = 3;

/** Palavra da matéria usada em outro sentido: "banda larga", "recurso de multa de trânsito", "concurso público". */
const OTHER_SENSE = /banda larga|transito|conselho tutelar|concurso publico|concurso da prefeitura|inscricao (?:d[oe]|no) concurso|concurso para (?:professor|medic|cargo)|atestado (?:medic|de saude)|carro oficial|veiculo oficial|\bdiarias?\b|\bnomea|\bexonera|estagiari|consorcio (?:public|intermunicipal)|licenca[- ](?:medica|maternidade|paternidade|premio)|processo seletivo|\bbalancas?\b/;

/** "Concurso público para professor: qual o prazo?": a palavra está em outro sentido e nada mais liga a pergunta a uma contratação. */
function isOnlyOtherSense(text: string): boolean {
  const q = foldText(text);
  return OTHER_SENSE.test(q) && !/licita|contrat|dispens|inexig|edital|preg(?:ao|oeir)|\bata\b|compr|adquir|fornecedor/.test(q.replace(new RegExp(OTHER_SENSE.source, "g"), " "));
}

/** Temas da pergunta atual primeiro; os herdados das perguntas anteriores só completam. */
export function matchTopics(question: string, retrievalQuery: string): KnowledgeTopic[] {
  const pick = (text: string): KnowledgeTopic[] => {
    const q = foldText(text).replace(new RegExp(OTHER_SENSE.source, "g"), " ");
    if (isOnlyOtherSense(text)) return [];
    const hit = KNOWLEDGE_TOPICS.filter((t) => t.pattern.test(q));
    const ids = new Set(hit.map((t) => t.id));
    return hit.filter((t) => !(t.yieldsTo ?? []).some((x) => ids.has(x)));
  };
  const now = pick(question);
  const inherited = retrievalQuery === question ? [] : pick(retrievalQuery).filter((t) => !now.includes(t) && !now.some((n) => t.yieldsTo?.includes(n.id)));
  return [...now, ...inherited].slice(0, MAX_TOPICS);
}

/** Palavras que não dizem o que a pessoa quer saber. */
const FILLER = new Set(("qual quais quando onde quem como quanto quantos quantas posso pode podem devo deve devem preciso precisa precisam existe fazer faco feito feita para pela pelo pelas pelos sobre esse essa isso este esta isto nesse nessa neste "
  + "nesta mais menos muito entao ainda agora hoje caso lei leis artigo artigos diga responda confirma certo esta estao seria sera sao tenho temos tem minha minhas meu meus nosso nossa voce favor explique explicar quero saber duvida dizer diz fala "
  + "trata municipio prefeitura orgao publico publica administracao depois antes outro outra outros outras mesmo mesma todos todas cada algum alguma uma uns umas com sem por dos das nos nas que").split(" "));
/**
 * As fontes lidas tratam do que foi perguntado? Conta as palavras de conteúdo da pergunta que aparecem nos trechos (mesmo radical) ou
 * que fizeram o tema casar. "Trocar a marca depois de ganhar" casa com o tema marca, mas metade da pergunta fica sem fonte.
 */
export function coversQuestion(question: string, sourceText: string, topics: readonly KnowledgeTopic[]): boolean {
  const q = foldText(question);
  const words = [...new Set(q.replace(/[^a-z0-9 ]/g, " ").split(" ").filter((w) => w.length > 3 && !/^\d+$/.test(w) && !FILLER.has(w)))];
  if (words.length === 0) return true;
  const source = foldText(sourceText);
  const matched = topics.map((t) => `${t.pattern.exec(q)?.[0] ?? ""} ${foldText(t.tema)}`).join(" ");
  const stem = (w: string): string => w.slice(0, Math.max(4, Math.min(6, w.length - 2)));
  return words.filter((w) => source.includes(stem(w)) || matched.includes(stem(w))).length / words.length >= COVERAGE_MIN;
}
const COVERAGE_MIN = 0.7;

/** Matéria do Tira-Dúvidas. Sem nenhum destes termos, o casamento de palavras com a lei é coincidência ("receita de bolo"). */
const DOMAIN = /licita|contrat|edital|editais|preg[ao]|dispens|inexig|fornecedor|\bata\b|registro de prec|aditiv|empenh|orcament|cotac|proposta|habilit|sanc|penalid|multa|recurso|impugn|administrac|administrativ|servidor|secretari|prefeit|vereador|autoridade|assin|gestor|empresa|despesa|document|municip|prefeitura|orgao|secretaria|publica|publico|\blei\b|\bart(?:igo|\.)|decreto|norma|jurisprud|tribunal|\btc[eu]\b|acordao|sumula|prejulgado|\betp\b|\btr\b|\bdfd\b|\bpca\b|\bpncp\b|\bsrp\b|\bepp\b|microempres|pequeno porte|parecer|fiscal d|fiscaliz|garantia|obra|servico|compra|aquisic|comprar|adquirir|credenci|convenio|process|certame|julgament|lance|objeto|entrega|pagamento|colocado|empreiteir|construtora|\bpag(?:ar|o|a|ou)\b|adiantad|\blotes?\b|\bitens\b|vencedor|\bbdi\b|reforma|preco|comprei|comprou|vender|homolog|adjudic|sessao|prazo|vigencia|prorrog|reajust|rescis|consulta/;
/** Assuntos de outro ramo que usam palavras da matéria ("nota fiscal", "serviço"). O Tira-Dúvidas não responde por eles. */
const OTHER_FIELD = /\bicms\b|\bipva\b|\biptu\b|\biss(?:qn)?\b|imposto|tributa|aposentador|ferias|folha de pagamento|13o salario|decimo terceiro|receita de (?:bolo|pao|comida|massa|torta)|previsao do tempo|futebol/;

export function isOutsideDomain(question: string, retrievalQuery: string): boolean {
  const q = foldText(retrievalQuery);
  const own = foldText(question);
  const strong = /licita|contrat|dispens|inexig|edital|pregao|14\.?133|empresa|fornecedor|terceiriz/.test(own);
  return !DOMAIN.test(q) || isOnlyOtherSense(question) || (OTHER_FIELD.test(own) && !strong);
}

export interface CitedArticle { readonly norm: string; readonly art: string; readonly parts: readonly string[] }
export interface QuestionCitations {
  /** Artigos de normas que estão no acervo deste órgão. */
  readonly articles: readonly CitedArticle[];
  /** Normas e decisões citadas que não estão nele. */
  readonly missing: readonly CitedNormMention[];
  /** normId das normas citadas que estão. */
  readonly known: readonly string[];
  /** Há mais artigos citados do que os lidos. */
  readonly moreArticles: boolean;
  /** Súmulas citadas só pelo número: o acervo tem uma do TCU com ele, mas outro tribunal também pode ter. */
  readonly assumedIssuer: readonly string[];
}

const MAX_CITED_ARTICLES = 4;
const REVOKED_KEYS = new Set(["lei:8666", "lei:10520"]);
export const isRevokedNorm = (n: CitedNormMention): boolean => REVOKED_KEYS.has(n.key);

/** "lei-municipal-769-2021-moreira-sales" ⇒ { kind: "lei", local: true, number: "769", year: 2021 }. */
function idParts(normId: string): { kind: string; local: boolean; number: string; year: number | null } | null {
  const m = /^([a-z]+(?:-[a-z]+)*?)-(\d+)(?:-(\d{4}))?(?:-|$)/.exec(normId);
  if (!m) return null;
  const head = m[1]!;
  const kind = head.startsWith("lc") ? "lc" : head.startsWith("in") ? "instrucao" : head.split("-")[0]!;
  return { kind, local: head.includes("municipal"), number: m[2]!, year: m[3] ? Number(m[3]) : null };
}
const OTHER_COURT = /\bstj\b|\bstf\b|\btst\b|\btrf|\btj|superior tribunal|supremo|vinculante|\bagu\b|\btc[em]\b|tribunal de contas do/;
/** O número só identifica a norma junto do órgão e da esfera: a Súmula 272 do STJ não é a do TCU; o decreto do estado não é o federal. */
function isSameNorm(m: CitedNormMention, normId: string): boolean {
  const id = idParts(normId);
  const [kind, number] = m.key.split(":") as [string, string];
  if (!id || id.number !== number || (m.year !== null && id.year !== null && id.year !== m.year)) return false;
  const local = /municipal|municipio|prefeitura/.test(m.context);
  const state = /estadual|do estado|distrital/.test(m.context);
  if (kind === "lei") {
    if (id.kind !== "lei" && id.kind !== "lc") return false;
    if (/complementar/.test(m.context) && id.kind !== "lc") return false;
    return state ? false : local === id.local || (!local && id.local);
  }
  if (kind !== id.kind) return false;
  if (kind === "sumula") return !OTHER_COURT.test(m.context);
  if (kind === "prejulgado") return !/\btcu\b|\bstj\b|\bstf\b/.test(m.context);
  return !local && !state;
}

/** `available`: normId das fontes que ESTE órgão pode consultar, mais as fichas. */
export function citationsInQuestion(question: string, available: readonly string[]): QuestionCitations {
  const mentions = citedNorms(question);
  const find = (m: CitedNormMention): string | undefined => available.find((id) => isSameNorm(m, id));
  const missing = mentions.filter((m) => !find(m));
  const known = [...new Set(mentions.flatMap((m) => find(m) ?? []))];
  const articles: CitedArticle[] = [];
  for (const r of parseLegalReferences(question)) {
    const number = r.diplomaHint ? /-(\d+)-/.exec(`${r.diplomaHint}-`)?.[1] : null;
    // Com diploma: só a norma citada que corresponde. Sem ele: a única citada na pergunta; sem nenhuma, a lei geral da matéria.
    const named = number ? mentions.filter((m) => m.key.endsWith(`:${number}`)).map(find) : mentions.length === 0 ? [LEI_14133] : mentions.length === 1 ? [find(mentions[0]!)] : [];
    const norm = named.length > 0 && named.every((x) => x === named[0]) ? named[0] : undefined;
    if (norm && !articles.some((a) => a.norm === norm && a.art === r.article.toUpperCase())) articles.push({ norm, art: r.article.toUpperCase(), parts: partsOf(r.segments) });
  }
  return { articles: articles.slice(0, MAX_CITED_ARTICLES), missing, known, moreArticles: articles.length > MAX_CITED_ARTICLES,
    assumedIssuer: mentions.filter((m) => m.key.startsWith("sumula:") && find(m) && !/\btcu\b|tribunal de contas da uniao/.test(m.context)).map((m) => m.label) };
}

/** ["art-75","par-1","inc-ii"] ⇒ ["§ 1º.II"]. */
function partsOf(segments: readonly string[]): string[] {
  const path = segments.slice(1).flatMap((s) => {
    const [k, v = ""] = [s.slice(0, s.indexOf("-")), s.slice(s.indexOf("-") + 1)];
    if (k === "par") return v === "unico" ? ["parágrafo único"] : [`§ ${v}${Number(v) < 10 ? "º" : ""}`];
    return k === "inc" ? [v.toUpperCase()] : k === "al" ? [v] : [];
  });
  return path.length ? ["caput", path.join(".")] : [];
}
