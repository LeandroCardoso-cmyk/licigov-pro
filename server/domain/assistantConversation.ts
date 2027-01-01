/**
 * EXP-V21 (frente E) — Conversa contínua do Tira Dúvidas · Domínio puro.
 *
 * A conversa é um ENCADEAMENTO de consultas institucionais já existentes (cada turno é uma `ConsultationRecord`); não há
 * segundo motor, segundo histórico nem segundo grounding. Aqui ficam só regras determinísticas: contexto proporcional, consulta
 * de recuperação de um follow-up, profundidade da resposta, conferência de citações e o que se guarda para reabrir sem reexecutar.
 */
import { createHash } from "crypto";
import { CONSULTATION_COST_REFUSED } from "./consultationCostGuard";
import type { ConsultationRecord, ConsultationSource, EvidenceSufficiency } from "./institutionalConsultation";
import type { HandoffDecision } from "./assistantHandoff";

export const MESSAGE_MAX_CHARS = 2000;
export const CONVERSATION_PRIOR_TURNS = 3;
const PRIOR_ANSWER_CHARS = 600;
const PRIOR_QUESTION_CHARS = 300;
const OLDER_QUESTIONS = 8;
/** Um turno em processamento por mais que isto foi interrompido (queda do servidor): a pessoa pode reenviar. */
export const TURN_STALE_MS = 5 * 60_000;

const hash = (s: string, n: number): string => createHash("sha256").update(s).digest("hex").slice(0, n);
/** Chave do turno: mesma pessoa + mesma chave do cliente ⇒ mesmo turno (envio duplicado não gasta de novo). */
export const computeTurnId = (orgId: number, userId: number, clientKey: string): string => hash(`turn:${orgId}:${userId}:${clientKey}`, 20);
export const computeConversationId = (orgId: number, userId: number, clientKey: string): string => hash(`conv:${orgId}:${userId}:${clientKey}`, 20);

/** Limpa a mensagem preservando as quebras de linha digitadas pela pessoa. */
export function sanitizeMessage(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").replace(new RegExp("[\\u0000-\\u0009\\u000B-\\u001F\\u007F]", "g"), " ")
    .replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function conversationTitle(message: string): string {
  const t = message.replace(/\s+/g, " ").trim();
  return t.length <= 90 ? t : `${t.slice(0, 89).trimEnd()}…`;
}

const fold = (s: string): string => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

// ── Follow-up ────────────────────────────────────────────────────────────────
/** Matéria que se sustenta sozinha ("me" solto fica de fora: é pronome em "me dê um exemplo"). */
const TOPIC = /dispensa|inexig|contratac\w+ direta|prorrog|reajust|reequilibr|rescis|extinc|pregao|concorrencia|leilao|dialogo competitivo|edital|registro de prec|\bsrp\b|microempres|pequeno porte|\bme ?\/ ?epp\b|\bepp\b|aditivo|habilitac|sancao|sancoes|penalidad|credenciamento|convenio|recurso|impugnac|impugnar|garantia|fiscaliz|pesquisa de prec|termo de referencia|estudo tecnico|\bdfd\b|\betp\b|\btr\b|parecer|\bart(?:igo|\.)? ?\d|\blei (?:n\S* )?\d|decreto|acordao|prejulgado/;
/** Matéria que, numa frase curta, costuma só qualificar o assunto anterior ("Para obras?", "Qual o limite para compras?"). */
const QUALIFIER = /licitac|contrat|proposta|julgamento|\bobras?\b|\bservico|\bcompras?\b|\bata\b|orcament|fiscal/;
const SHORT_WORDS = 8;
const ANAPHORA = /^(?:mas |entao |nesse|neste|nessa|nesta|mesmo assim|tambem|isso|isto|esse|essa|este|esta)|\b(?:isso|isto|disso|disto|nisso|nesse caso|neste caso|nessa hipotese|nesta hipotese|esse caso|este caso|essa regra|esse prazo|esse valor|esse limite|esse artigo|o mesmo|a mesma|dele|dela|deles|delas|que voce (?:disse|citou|mencionou)|sua resposta)\b/;

/** A mensagem depende do que veio antes? ("E se for obra?" continua; "É obrigatório o ETP na dispensa?" é autônoma.) */
export function isFollowUp(message: string): boolean {
  if (/^\s*e\s/i.test(message)) return true;
  const q = fold(message);
  if (ANAPHORA.test(q)) return true;
  return !TOPIC.test(q) && (!QUALIFIER.test(q) || q.split(" ").length <= SHORT_WORDS);
}

/**
 * Consulta usada na RECUPERAÇÃO de fontes. Pergunta autônoma vai sozinha (assunto anterior não contamina a busca); follow-up
 * herda o assunto das perguntas anteriores da PESSOA — nunca o texto gerado pela IA, que é inferência e não vira fonte.
 */
export function buildRetrievalQuery(message: string, priorQuestions: readonly string[], answersClarification = false): { query: string; inheritedQuestions: number } {
  const flat = message.replace(/\s+/g, " ").trim();
  // Resposta a um pedido de esclarecimento completa a pergunta anterior, mesmo que pareça autônoma ("dispensa").
  if (priorQuestions.length === 0 || (!answersClarification && !isFollowUp(message))) return { query: flat, inheritedQuestions: 0 };
  const inherited: string[] = [];
  for (const q of [...priorQuestions].reverse()) {
    inherited.unshift(q.replace(/\s+/g, " ").trim().slice(0, PRIOR_QUESTION_CHARS));
    if (!isFollowUp(q)) break; // chegou na pergunta que define o assunto
    if (inherited.length >= CONVERSATION_PRIOR_TURNS) break;
  }
  return { query: `${inherited.join(" ")} ${flat}`.slice(0, MESSAGE_MAX_CHARS), inheritedQuestions: inherited.length };
}

/** Bloco de contexto da conversa: últimos turnos resumidos + perguntas mais antigas em uma linha. */
export function renderConversationBlock(turns: readonly { question: string; answer: string }[]): string | null {
  if (turns.length === 0) return null;
  const cut = (s: string, n: number): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n).trimEnd()}… (resumido)` : t; };
  const recent = turns.slice(-CONVERSATION_PRIOR_TURNS);
  const older = turns.slice(0, -CONVERSATION_PRIOR_TURNS).slice(-OLDER_QUESTIONS);
  const lines: string[] = [];
  if (older.length) lines.push(`Perguntas mais antigas: ${older.map((t) => `"${cut(t.question, 120)}"`).join("; ")}`);
  for (const t of recent) lines.push(`Pessoa: ${cut(t.question, PRIOR_QUESTION_CHARS)}\nResposta anterior: ${cut(t.answer, PRIOR_ANSWER_CHARS)}`);
  return lines.join("\n\n");
}

// ── Profundidade da resposta ─────────────────────────────────────────────────
export type AnswerDepth = "brief" | "standard" | "detailed";
export function detectAnswerDepth(message: string): AnswerDepth {
  const q = fold(message);
  if (/\b(?:em (?:uma|1|duas|2|poucas) (?:frase|linha|palavra)s?|resum\w*|resposta (?:curta|rapida|direta)|seja (?:mais )?(?:breve|direto|objetivo)\b|mais curto|sim ou nao)/.test(q)) return "brief";
  if (/\b(?:detalh\w*|passo a passo|aprofund\w*|explicacao completa|explique melhor|com exemplos?|de um exemplo|me de um exemplo|(?:resposta|orientacao) completa)\b/.test(q)) return "detailed";
  return "standard";
}

/** Cortesia sem pergunta ("obrigado", "ok"): responde sem consultar fontes nem chamar a IA. */
export function isCourtesy(message: string): boolean {
  return /^(?:(?:muito |mt )?obrigad[oa]s?|valeu|ok(?:ay)?|certo|entendi|perfeito|show|otimo|beleza|bom dia|boa tarde|boa noite|ola|oi)(?:[ ,.!]+(?:muito obrigad[oa]|obrigad[oa]|pela ajuda|valeu|tudo bem|bom dia|boa tarde|boa noite))*[ .!?]*$/.test(fold(message));
}

// ── Conferência de citações ──────────────────────────────────────────────────
/** Negrito, itálico e código não mudam a citação: "art. **300**" é o art. 300. */
const plainText = (t: string): string => t.replace(/[*_`]+/g, "");
/** "art. 75 e 2 anexos" cita um artigo só: número seguido de palavra no plural é quantidade. "Art. 75 e 300 tratam…" cita dois. */
const QUANTITY = /^(?:\s*\([^()\n]{1,30}\))?\s+(?:(?!(?:incisos|al[ií]neas|par[áa]grafos|ambos|todos|depois|mais|menos|nestes|nestas|desses|dessas|destes|destas|suas|seus|pelos|pelas|ap[óo]s)(?!\p{L}))\p{Ll}{3,}s|mil|por cento)(?!\p{L})/u;
function citedArticles(text: string): Set<string> {
  const out = new Set<string>();
  const clean = plainText(text).replace(/(\d)\.(\d{3})(?!\d)/g, "$1$2");
  for (const m of clean.matchAll(/\b(arts?\.?|artigos?)\s*((?:\d{1,4}(?:\s*-\s*[A-Z](?![a-z]))?[ºo°]?(?:\s*(?:,|;|e|ou|a|ao|\/(?!(?:19|20)\d\d))\s*(?=\d))?)+)/gi)) {
    const numbers = [...m[2]!.matchAll(/\d{1,4}/g)].map((n) => String(Number(n[0])));
    const singular = !/s\.?$/i.test(m[1]!);
    // No plural, só depois de a lista já ter fechado: "arts. 72 e 75, 3 orçamentos".
    const closed = singular || /\de?\s*(?:e|ou)\s*\d[^,;]*[,;]\s*\d+\S?$/i.test(m[2]!.trim());
    const quantity = QUANTITY.test(clean.slice(m.index! + m[0].trimEnd().length, m.index! + m[0].length + 50));
    if (numbers.length > 1 && ((singular && m[2]!.includes(";")) || (closed && quantity))) numbers.pop();
    for (const n of numbers) out.add(n);
  }
  return out;
}
const KIND = "ac[óo]rd[ãa]os?|ac[óo]rd[õo]es|s[úu]mulas?|prejulgados?|decretos?(?:-lei)?|medidas? provis[óo]rias?|instru[çc](?:[ãa]o|[õo]es) normativas?|orienta[çc](?:[ãa]o|[õo]es) normativas?|leis?|portarias?|resolu[çc](?:[ãa]o|[õo]es)";
const KIND_AT = new RegExp(`(?<![\\p{L}\\d])(?:${KIND})(?![\\p{L}\\d])`, "giu");
/** Palavras que podem ficar entre o tipo da norma e o número. Lista fechada; qualquer outra encerra a leitura. */
const BETWEEN = new Set(("n no numero numeros do da dos das de seges slti me mpog mgi mp tcu tce tcm tj stf stj cnj agu cgu pge plenario primeira segunda camara federal federais estadual estaduais municipal municipais complementar complementares "
  + "ordinaria legislativo legislativos vinculante vinculantes conjunta interministerial tribunal contas uniao estado parana conselho nacional justica superior supremo advocacia geral pr sp mg rs sc rj").split(" "));
/** Siglas em maiúsculas viram o nome da norma ("in", "mp" minúsculos são outra coisa). */
const expandAcronyms = (t: string): string => plainText(t).replace(/\bAc\.(?=\s{0,3}(?:TCU|n|\d))/g, "Acórdão").replace(/\bIN\b(?=[^.;\n]{0,30}\d)/g, "Instrução Normativa").replace(/\bLC\b(?=\s{0,3}(?:n\S{0,3}\s{0,3})?\d)/g, "Lei Complementar").replace(/\bMP\b(?=\s{0,3}(?:n\S{0,3}\s{0,3})?\d)/g, "Medida Provisória");
const kindOf = (raw: string): string => fold(raw).split(/[ -]/)[0]!.replace(/oes$/, "ao").replace(/^acordaos$/, "acordao").replace(/s$/, "");

interface NormMention { readonly key: string; readonly year: number | null; readonly label: string; readonly start: number; readonly end: number }
/** Ano da norma: "/2021", "/21" ou ", de 1º de abril de 2021". */
function yearOf(raw: string, after: string): number | null {
  const y = raw.split("/")[1]?.replace(/\D/g, "") || /^[\s,]{0,3}de\s(?:\d{1,2}[ºo°]?\sde\s\p{L}{4,9}\sde\s)?(\d{4})(?!\d)/iu.exec(after)?.[1];
  if (!y) return null;
  return y.length === 2 ? Number(y) + (Number(y) > 50 ? 1900 : 2000) : Number(y);
}
/**
 * Normas e decisões citadas, por percurso de palavras (custo linear: o texto pode vir de um anexo hostil).
 * "Acórdão do Tribunal de Contas da União nº 1234/2020" e "Leis nº 8.987 e 9.999" são lidos; "lei de 1º de abril" não é citação.
 */
function normMentions(text: string): NormMention[] {
  const out: NormMention[] = [];
  for (const m of text.matchAll(KIND_AT)) {
    const start = m.index!;
    const from = start + m[0].length;
    const window = text.slice(from, from + 120);
    const plural = /s$/i.test(m[0].split(/[\s-]/)[0]!);
    let found = false;
    let words = 0;
    let previous = "";
    for (const t of window.matchAll(/\d[\d.]*(?:\/\d{2,4})?[ºª°]?|[\p{L}ºª°]+\.?[ºª°]?|[^\s]/gu)) {
      const raw = t[0];
      if (/^\d/.test(raw)) {
        if (/[ºª°]$/.test(raw)) { if (/^[12]/.test(raw) && raw.length === 2 && previous !== "de") { previous = "camara"; continue; } break; }
        const digits = raw.split("/")[0]!.replace(/\D/g, "");
        const end = from + t.index! + raw.length;
        out.push({ key: `${kindOf(m[0])}:${digits}`, year: yearOf(raw, text.slice(end, end + 40)), label: `${m[0]} ${found ? "" : window.slice(0, t.index)}${raw}`.replace(/\s+/g, " ").replace(/[./]$/, "").trim(), start, end });
        found = true; previous = "#";
        continue;
      }
      if (found) { if (plural && (raw === "," || raw.toLowerCase() === "e" || raw.toLowerCase() === "ou")) { previous = raw; continue; } break; }
      if (raw === "(" && /^\(\s?n/i.test(window.slice(t.index))) continue;
      if (/^[-–/]$/.test(raw)) { if (/^[-–]\s+\d{1,3}\s+\p{Ll}/u.test(window.slice(t.index))) break; continue; } // "a lei - 60 dias úteis"
      const word = fold(raw).replace(/[ºª°.]/g, "");
      if (!BETWEEN.has(word) || ++words > 10 || (raw.endsWith(".") && word !== "n")) break;
      previous = word;
    }
  }
  return out;
}
interface CitedNorm { readonly label: string; readonly years: Set<number> }
function citedDecisions(text: string): Map<string, CitedNorm> {
  const out = new Map<string, CitedNorm>();
  for (const x of normMentions(expandAcronyms(text))) {
    const known = out.get(x.key) ?? { label: x.label, years: new Set<number>() };
    if (x.year !== null) known.years.add(x.year);
    out.set(x.key, known);
  }
  return out;
}

export interface CitedNormMention {
  readonly key: string; readonly year: number | null; readonly label: string;
  /** O nome da norma e as palavras que vêm logo depois, sem acento: é onde aparecem o órgão e a esfera. */
  readonly context: string;
}
/** Normas e decisões citadas em um texto ("lei:14133", "acordao:1234"), na ordem em que aparecem e sem repetição. */
export function citedNorms(text: string): CitedNormMention[] {
  const t = expandAcronyms(text);
  const all = normMentions(t);
  const seen = new Set<string>();
  return all.map((x, i) => {
    const after = t.slice(x.end, Math.min(x.end + 45, all[i + 1]?.start ?? Infinity)).split(/[?!;,]|\.\s/)[0]!;
    return { key: x.key, year: x.year, label: x.label, context: fold(t.slice(x.start, x.end) + after) };
  }).filter((x) => { const k = `${x.key}|${x.context}`; return !seen.has(k) && !!seen.add(k); });
}

/** O que pode ficar entre o artigo e o diploma: "art. 75, § 1º, inciso II, alínea a, da Lei…". */
const SUBDIVISION = /^(?:§+|\d{1,3}[ºo°]?|[ivxlcdm]+|incisos?|al[ií]neas?|["“'‘]?[a-z]["”'’]?|caput|par[áa]grafos?|[úu]nico|e)?$/i;
/** "arts. 72 e 73 da Lei nº 8.666": o artigo pertence a um diploma, e o número sozinho não basta. */
function articlesByNorm(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const t = expandAcronyms(text);
  const norms = normMentions(t);
  let next = 0; // artigos e normas vêm na ordem do texto: um só percurso
  for (const m of t.matchAll(/\bart(?:igo)?s?\.?\s{0,3}(\d{1,4}(?:[^\S\n]?(?:,|e|ou|\/)[^\S\n]?\d{1,4}){0,8})(?!\d)[ºo°]?/gi)) {
    const from = m.index! + m[0].length;
    while (next < norms.length && norms[next]!.start <= from) next++;
    const norm = norms[next];
    if (!norm || norm.start > from + 60) continue;
    const link = /^([\s\S]*?)[\s,]+d[ao]s?\s*$/.exec(t.slice(from, norm.start));
    if (!link || !link[1]!.split(/[\s,]+/).every((w) => SUBDIVISION.test(w))) continue;
    for (const n of m[1]!.matchAll(/\d{1,4}/g)) out.set(`${Number(n[0])}@${norm.key}`, `art. ${Number(n[0])}, ${norm.label}`);
  }
  return out;
}

/** Norma do acervo fornecida ao modelo: título e textos lidos. */
export interface CitedSource { readonly title: string; readonly text: string }

/** Dispositivos citados na resposta que não aparecem em nenhum material fornecido ao modelo. Não corrige o texto: sinaliza. */
export function findUnsupportedCitations(answer: string, material: readonly string[], sources: readonly CitedSource[] = []): string[] {
  const base = [...material, ...sources.flatMap((x) => [x.title, x.text])].join("\n");
  const arts = citedArticles(base);
  const decisions = citedDecisions(base);
  const bad = [...citedArticles(answer)].filter((a) => !arts.has(a)).map((a) => `art. ${a}`);
  for (const [k, cited] of citedDecisions(answer)) {
    const known = decisions.get(k);
    // Mesmo número com outro ano é outra norma. Sem ano em um dos lados, não há o que confrontar.
    if (!known || (known.years.size > 0 && [...cited.years].some((y) => !known.years.has(y)))) bad.push(cited.label);
  }
  if (sources.length > 0) {
    const pairs = articlesByNorm(base);
    for (const [k, label] of articlesByNorm(answer)) {
      const [art, norm] = k.split("@") as [string, string];
      if (pairs.has(k) || bad.includes(`art. ${art}`) || !decisions.has(norm)) continue;
      const own = sources.filter((x) => citedDecisions(x.title).has(norm));
      if (!own.some((x) => citedArticles(x.text).has(art))) bad.push(label);
    }
  }
  return bad.slice(0, 10);
}

/**
 * A própria resposta declara que as FONTES não bastam? O selo não pode dizer o contrário. "Não há norma que proíba…" é conclusão
 * jurídica, não falta de base, e fica de fora.
 */
export function declaresInsufficiency(answer: string): boolean {
  const q = fold(answer).slice(0, 400);
  const basis = "(?:evidencias?|trechos?|fontes?|acervo|informac\\w+|(?:fundamento suficiente|base (?:oficial|suficiente|documental|normativa))(?! para (?!responder|afirmar|concluir|confirmar|informar|orientar)))\\b";
  // "Não há base normativa para exigir marca" e "não foi encontrada irregularidade" são conclusões.
  // "Não há" só vale quando o que falta é a própria base; "não há limite de fontes de pesquisa" é resposta.
  return new RegExp(`\\bnao (?:ha|existem?|tenho|disponho)[, ]+(?:(?:n[ao]s?|em|de|as?|os?|nenhum\\w*|qualquer|quaisquer|mais|elementos|dados|suficientes?) )*${basis}`).test(q)
    || new RegExp(`\\bnao (?:encontrei|localizei|identifiquei|foi possivel)\\b[^.]{0,60}\\b${basis}`).test(q)
    || /\bnao (?:foi|foram) (?:localizad|encontrad|identificad)[ao]s?\b(?! (?:nenhum\w* |qualquer |quaisquer )?(?:irregularidad|impediment|vicio|falha|erro|problema|ilegalidad|inconsistenc|divergenc))/.test(q)
    || /\bnao consta[mr]?\b[^.]{0,30}\b(?:evidencias|trechos|fontes|acervo|material)\b/.test(q)
    || /\bnao (?:encontrei|localizei|identifiquei)\b[^.]{0,40}\bnormas?\b/.test(q)
    || /\b(?:evidencias|trechos|fontes|acervo|material)\b[^.]{0,50}\bnao (?:trat|sao suficient|permitem (?:responder|concluir|afirmar)|abord|mencion|traz|cont[ei]|inform|respond|esclarec)/.test(q)
    || /\b(?:evidencias|trechos|fontes)\b[^.]{0,30}\binsuficient/.test(q);
}

// ── Reabertura ───────────────────────────────────────────────────────────────
export type TurnKind = "answer" | "clarification" | "handoff" | "courtesy";

export interface TurnReferenceUse {
  readonly kind: "attachment" | "process";
  readonly id: string;
  readonly label: string;
  /** Hash do conteúdo lido (anexo) — fixa a revisão consultada. */
  readonly contentHash?: string;
  readonly coverage: string;
  readonly excerpts: readonly { readonly locator: string; readonly text: string }[];
}

/** De onde veio a fonte e o que a pessoa precisa saber antes de citá-la. */
export interface SourceProvenance {
  /** "Norma", "Orientação técnica", "Entendimento de tribunal de contas" ou "Norma municipal". */
  readonly nature: string;
  /** Endereço oficial; vazio quando o acervo não registra um. */
  readonly url: string;
  readonly note: string;
}

/** O que a tela mostrou naquele momento, guardado junto do snapshot para reabrir sem nova execução. */
export interface TurnPresentation {
  readonly v: 1;
  readonly kind: TurnKind;
  readonly evidenceSufficiency: EvidenceSufficiency | null;
  readonly limitations: readonly string[];
  readonly observations: readonly string[];
  readonly depth: AnswerDepth;
  readonly retrievalQuery: string | null;
  readonly priorTurnsUsed: number;
  readonly handoff: HandoffDecision | null;
  readonly references: readonly TurnReferenceUse[];
  /** A IA foi chamada neste turno? (reabrir nunca chama) */
  readonly aiCalled: boolean;
  /** Natureza, endereço e situação de cada fonte, por documento. Ausente em turnos anteriores à curadoria. */
  readonly sourceProvenance?: Readonly<Record<string, SourceProvenance>>;
}

export function readPresentation(snapshot: string | null): TurnPresentation | null {
  if (!snapshot) return null;
  try {
    const p = (JSON.parse(snapshot) as { presentation?: TurnPresentation }).presentation;
    return p && p.v === 1 ? p : null;
  } catch { return null; }
}

export interface TurnView {
  readonly id: string;
  readonly turn: number;
  readonly question: string;
  readonly answer: string;
  readonly state: "processing" | "answered" | "failed";
  readonly kind: TurnKind;
  readonly evidenceSufficiency: EvidenceSufficiency | null;
  readonly limitations: readonly string[];
  readonly observations: readonly string[];
  readonly handoff: HandoffDecision | null;
  readonly references: readonly TurnReferenceUse[];
  readonly sources: readonly { title: string; citation: string; authority: string; jurisdiction: string; version: string; passage: string; nature: string; url: string; note: string }[];
  readonly createdAt: string;
}

export const FAILED_MESSAGE = "Não consegui concluir esta resposta. Sua pergunta ficou guardada; você pode tentar de novo.";

export function toTurnView(rec: ConsultationRecord, sources: readonly ConsultationSource[], now: number = Date.now()): TurnView {
  const p = readPresentation(rec.contextSnapshot);
  const open = rec.status === "pending" || rec.status === "processing";
  const stale = open && now - Date.parse(rec.updatedAt || rec.createdAt) > TURN_STALE_MS;
  const state = rec.status === "failed" || stale ? "failed" : open ? "processing" : "answered";
  // Recusa por limite de custo tem texto próprio, escrito para a pessoa; qualquer outra falha segue com a mensagem genérica.
  const failure = rec.status === "failed" && rec.errorCode === CONSULTATION_COST_REFUSED && rec.errorMessage ? rec.errorMessage : FAILED_MESSAGE;
  return {
    id: rec.id, turn: rec.conversationTurn ?? 1, question: rec.question, answer: state === "failed" ? failure : rec.answer, state,
    kind: p?.kind ?? "answer",
    // Consulta anterior a esta versão: o selo de 3 estados não foi guardado; sem base é o único que se sabe com certeza.
    evidenceSufficiency: p ? p.evidenceSufficiency : rec.status === "limited" ? "insuficiente" : null,
    limitations: p?.limitations ?? (rec.limitationReason ? [rec.limitationReason] : []),
    observations: p?.observations ?? [], handoff: p?.handoff ?? null, references: p?.references ?? [],
    sources: sources.map((s) => {
      const from = p?.sourceProvenance?.[s.documentId];
      return { title: s.documentTitle, citation: s.citation, authority: s.authority, jurisdiction: s.jurisdiction, version: s.documentVersion, passage: s.passage, nature: from?.nature ?? "", url: from?.url ?? "", note: from?.note ?? "" };
    }),
    createdAt: rec.createdAt,
  };
}

// ── Persistência ─────────────────────────────────────────────────────────────
export interface ConversationRecord {
  readonly id: string;
  readonly organizationId: number;
  readonly userId: number;
  readonly title: string;
  readonly turnCount: number;
  readonly processId: string | null;
  readonly createdAt: string;
  readonly lastMessageAt: string;
}

export type AttachmentStatus = "ready" | "partial" | "unreadable" | "removed";
export interface AttachmentBlock { readonly page: number | null; readonly text: string }
export interface AttachmentRecord {
  readonly id: string;
  readonly organizationId: number;
  readonly userId: number;
  readonly conversationId: string | null;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly contentHash: string;
  readonly status: AttachmentStatus;
  readonly statusDetail: string;
  readonly pagesTotal: number | null;
  readonly pagesWithText: number | null;
  readonly blocks: readonly AttachmentBlock[] | null;
  readonly createdAt: string;
}

export interface ConversationOwner { readonly organizationId: number; readonly userId: number }

export type ClaimResult =
  | { readonly status: "claimed"; readonly turn: number }
  | { readonly status: "busy" };

/** Toda leitura e escrita exige o DONO (órgão + usuário): conversa e anexo são pessoais. */
export interface ConversationRepository {
  /** Cria se ainda não existir (reenvio da mesma mensagem não duplica a conversa). */
  ensureConversation(c: ConversationRecord): Promise<void>;
  findConversation(owner: ConversationOwner, id: string): Promise<ConversationRecord | null>;
  listConversations(owner: ConversationOwner, opts: { limit: number; offset: number }): Promise<ConversationRecord[]>;
  setProcess(owner: ConversationOwner, id: string, processId: string | null): Promise<void>;
  /** Reserva o próximo turno e grava a pergunta na MESMA transação; outro turno em andamento ⇒ `busy`. */
  claimTurn(owner: ConversationOwner, conversationId: string, record: ConsultationRecord, staleBefore: string): Promise<ClaimResult>;
  listTurns(owner: ConversationOwner, conversationId: string): Promise<ConsultationRecord[]>;
  /** Consultas avulsas anteriores à conversa contínua, só do próprio usuário. */
  listStandalone(owner: ConversationOwner, limit: number): Promise<ConsultationRecord[]>;
  saveAttachment(a: AttachmentRecord): Promise<void>;
  listAttachments(owner: ConversationOwner, filter: { conversationId?: string; ids?: readonly string[] }): Promise<AttachmentRecord[]>;
  bindAttachments(owner: ConversationOwner, ids: readonly string[], conversationId: string): Promise<void>;
  /** Apaga o texto extraído; ficam nome, hash e o que já foi citado nas respostas. */
  removeAttachment(owner: ConversationOwner, id: string): Promise<void>;
}
