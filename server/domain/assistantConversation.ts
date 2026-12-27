/**
 * EXP-V21 (frente E) — Conversa contínua do Tira Dúvidas · Domínio puro.
 *
 * A conversa é um ENCADEAMENTO de consultas institucionais já existentes (cada turno é uma `ConsultationRecord`); não há
 * segundo motor, segundo histórico nem segundo grounding. Aqui ficam só regras determinísticas: contexto proporcional, consulta
 * de recuperação de um follow-up, profundidade da resposta, conferência de citações e o que se guarda para reabrir sem reexecutar.
 */
import { createHash } from "crypto";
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
/** Matéria identificável na própria mensagem ("me" solto fica de fora: é pronome em "me dê um exemplo"). */
const TOPIC = /licitac|dispensa|inexig|contrat|pregao|concorrencia|leilao|dialogo competitivo|edital|registro de prec|\bsrp\b|microempres|pequeno porte|\bme ?\/ ?epp\b|\bepp\b|aditivo|habilitac|proposta|julgamento|sancao|sancoes|penalidad|credenciamento|convenio|\bobras?\b|\bservico|\bcompras?\b|\bata\b|recurso|impugnac|impugnar|orcament|garantia|fiscal|pesquisa de prec|termo de referencia|estudo tecnico|\bdfd\b|\betp\b|\btr\b|parecer|\bart(?:igo|\.)? ?\d|\blei (?:n\S* )?\d|decreto|acordao|prejulgado/;
const ANAPHORA = /^(?:mas |entao |nesse|neste|nessa|nesta|mesmo assim|tambem|isso|isto|esse|essa|este|esta)|\b(?:isso|isto|disso|disto|nisso|nesse caso|neste caso|nessa hipotese|nesta hipotese|esse caso|este caso|essa regra|esse prazo|esse valor|esse limite|esse artigo|o mesmo|a mesma|dele|dela|deles|delas|que voce (?:disse|citou|mencionou)|sua resposta)\b/;

/** A mensagem depende do que veio antes? ("E se for obra?" continua; "É obrigatório o ETP na dispensa?" é autônoma.) */
export function isFollowUp(message: string): boolean {
  if (/^\s*e\s/i.test(message)) return true;
  const q = fold(message);
  return ANAPHORA.test(q) || !TOPIC.test(q);
}

/**
 * Consulta usada na RECUPERAÇÃO de fontes. Pergunta autônoma vai sozinha (assunto anterior não contamina a busca); follow-up
 * herda o assunto das perguntas anteriores da PESSOA — nunca o texto gerado pela IA, que é inferência e não vira fonte.
 */
export function buildRetrievalQuery(message: string, priorQuestions: readonly string[]): { query: string; inheritedQuestions: number } {
  const flat = message.replace(/\s+/g, " ").trim();
  if (priorQuestions.length === 0 || !isFollowUp(message)) return { query: flat, inheritedQuestions: 0 };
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
  if (/\b(?:em (?:uma|1|duas|2|poucas) (?:frase|linha|palavra)s?|resum\w*|resposta (?:curta|rapida|direta)|(?:seja )?(?:breve|direto|objetivo)\b|mais curto|sim ou nao)/.test(q)) return "brief";
  if (/\b(?:detalh\w*|passo a passo|aprofund\w*|explicacao completa|explique melhor|com exemplos?|de um exemplo|me de um exemplo|completa(?:mente)?)\b/.test(q)) return "detailed";
  return "standard";
}

/** Cortesia sem pergunta ("obrigado", "ok"): responde sem consultar fontes nem chamar a IA. */
export function isCourtesy(message: string): boolean {
  return /^(?:(?:muito |mt )?obrigad[oa]s?|valeu|ok(?:ay)?|certo|entendi|perfeito|show|otimo|beleza|bom dia|boa tarde|boa noite|ola|oi)(?:[ ,.!]+(?:muito obrigad[oa]|obrigad[oa]|pela ajuda|valeu|tudo bem|bom dia|boa tarde|boa noite))*[ .!?]*$/.test(fold(message));
}

// ── Conferência de citações ──────────────────────────────────────────────────
function citedArticles(text: string): Set<string> {
  const out = new Set<string>();
  const clean = text.replace(/(\d)\.(\d{3})(?!\d)/g, "$1$2");
  for (const m of clean.matchAll(/\b(?:arts?\.?|artigos?)\s*((?:\d{1,4}(?:\s*-\s*[A-Z](?![a-z]))?[ºo°]?(?:\s*(?:,|e|a|ao)\s*(?=\d))?)+)/gi)) {
    for (const n of m[1]!.matchAll(/\d{1,4}/g)) out.add(String(Number(n[0])));
  }
  return out;
}
function citedDecisions(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of text.matchAll(/\b(ac[óo]rd[ãa]o|s[úu]mula|prejulgado|decreto|instru[çc][ãa]o normativa|lei(?: complementar| municipal| estadual| federal)?|portaria|resolu[çc][ãa]o)\s*(?:(?:SEGES(?:\s*\/\s*ME)?|TCU|TCE(?:[-/]\w{2})?|n\.?\s*[ºo°]?|n[úu]mero)\s*)*(\d[\d.]*)/gi)) {
    const digits = m[2]!.replace(/\D/g, "");
    if (digits) out.set(`${fold(m[1]!).split(" ")[0]}:${digits}`, m[0].trim());
  }
  return out;
}

/** Dispositivos citados na resposta que não aparecem em nenhum material fornecido ao modelo. Não corrige o texto: sinaliza. */
export function findUnsupportedCitations(answer: string, material: readonly string[]): string[] {
  const base = material.join("\n");
  const arts = citedArticles(base);
  const decisions = citedDecisions(base);
  const bad = [...citedArticles(answer)].filter((a) => !arts.has(a)).map((a) => `art. ${a}`);
  for (const [k, label] of citedDecisions(answer)) if (!decisions.has(k)) bad.push(label);
  return bad.slice(0, 10);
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
  readonly sources: readonly { title: string; citation: string; authority: string; jurisdiction: string; version: string; passage: string }[];
  readonly createdAt: string;
}

export const FAILED_MESSAGE = "Não consegui concluir esta resposta. Sua pergunta ficou guardada; você pode tentar de novo.";

export function toTurnView(rec: ConsultationRecord, sources: readonly ConsultationSource[], now: number = Date.now()): TurnView {
  const p = readPresentation(rec.contextSnapshot);
  const open = rec.status === "pending" || rec.status === "processing";
  const stale = open && now - Date.parse(rec.updatedAt || rec.createdAt) > TURN_STALE_MS;
  const state = rec.status === "failed" || stale ? "failed" : open ? "processing" : "answered";
  return {
    id: rec.id, turn: rec.conversationTurn ?? 1, question: rec.question, answer: state === "failed" ? FAILED_MESSAGE : rec.answer, state,
    kind: p?.kind ?? "answer",
    // Consulta anterior a esta versão: o selo de 3 estados não foi guardado; sem base é o único que se sabe com certeza.
    evidenceSufficiency: p ? p.evidenceSufficiency : rec.status === "limited" ? "insuficiente" : null,
    limitations: p?.limitations ?? (rec.limitationReason ? [rec.limitationReason] : []),
    observations: p?.observations ?? [], handoff: p?.handoff ?? null, references: p?.references ?? [],
    sources: sources.map((s) => ({ title: s.documentTitle, citation: s.citation, authority: s.authority, jurisdiction: s.jurisdiction, version: s.documentVersion, passage: s.passage })),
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
