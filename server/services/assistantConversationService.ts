/**
 * EXP-V21 (frente E) — Conversa contínua do Tira Dúvidas · Serviço.
 *
 * Encadeia consultas institucionais existentes (`answerConsultation`): mesma recuperação de fontes, mesmo AIExecutionEngine, mesmo
 * medidor de uso e mesma persistência. Este serviço só decide o que acompanha a pergunta e garante que:
 *  - reabrir uma conversa é LEITURA (nenhuma chamada de IA);
 *  - reenviar a mesma mensagem não gasta de novo;
 *  - nada fora das tabelas da consulta é escrito — processo, requisito, julgamento e documento são só leitura ou encaminhamento.
 */
import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import {
  ATTACHMENTS_PER_CONVERSATION, REFERENCE_TOTAL_CHARS, buildAttachmentMaterial, maskBlocks, renderMaterial, selectExcerpts, type ReferenceMaterial,
} from "../domain/assistantReferences";
import {
  MESSAGE_MAX_CHARS, TURN_STALE_MS, buildRetrievalQuery, computeConversationId, computeTurnId, conversationTitle, detectAnswerDepth,
  isCourtesy, readPresentation, renderConversationBlock, sanitizeMessage, toTurnView,
  type AttachmentRecord, type ConversationOwner, type ConversationRecord, type TurnPresentation, type TurnView,
} from "../domain/assistantConversation";
import { detectHandoff, type HandoffAvailability, type HandoffDecision } from "../domain/assistantHandoff";
import { CONSULTATION_DOMAIN_CODE, computeAnswerId, normalizeQuestion, type ConsultationRecord } from "../domain/institutionalConsultation";
import { getGeneratedDocumentByKind, getProcess, listGeneratedDocuments } from "../db/procurement";
import { answerConsultation } from "./institutionalConsultationService";
import { getConsultationRepository } from "./institutionalConsultationRepository";
import { getConversationRepository } from "./assistantConversationRepository";
import { serviceLogger } from "./observabilityService";

const log = serviceLogger("AssistantConversation");

/** Leitura do processo vinculado. Injetável em teste; em produção usa SÓ consultas de leitura já existentes e escopadas por órgão. */
export interface ProcessReader {
  getProcess: (id: string, orgId: number) => Promise<{ id: string; processNumber: string; object: string; modality: string | null; currentStage: string; status: string } | null>;
  listDocuments: (id: string, orgId: number) => Promise<{ kind: string; title: string; status: string }[]>;
  getDocument: (id: string, orgId: number, kind: string) => Promise<{ title: string; content: string; status: string; updatedAt: string } | null>;
}
const defaultProcessReader: ProcessReader = { getProcess, listDocuments: listGeneratedDocuments, getDocument: getGeneratedDocumentByKind };
let _processReader: ProcessReader = defaultProcessReader;
export function setProcessReaderForTests(r: ProcessReader | null): void { _processReader = r ?? defaultProcessReader; }

const STAGE_LABEL: Record<string, string> = {
  NEW_PROCESS: "Novo processo", DFD: "DFD", ETP: "ETP", PRICE_RESEARCH: "Pesquisa de preços", ITEM_WORKSPACE: "Itens", TR: "Termo de Referência",
  NOTICE: "Edital", REVIEW: "Revisão", ISSUED: "Emitido", ARCHIVED: "Arquivado",
};
const DOC_STATUS_LABEL: Record<string, string> = { rascunho: "em elaboração", em_revisao: "em revisão", aprovado: "aprovado" };
const READABLE_KINDS = ["dfd", "etp", "tr", "edital"] as const;

/** Conversa é relida inteira ao abrir; o teto evita uma tela e uma consulta sem limite. */
const TURNS_PER_CONVERSATION = 100;

/** Texto que vai à IA e à telemetria sem CPF, e-mail e telefone. A mensagem original fica só no registro da própria pessoa. */
const forPrompt = (text: string): string => maskBlocks([{ page: null, text }]).blocks[0]?.text ?? "(texto omitido: continha dados pessoais que não puderam ser separados)";

const notFound = (what: string): TRPCError => new TRPCError({ code: "NOT_FOUND", message: `${what} não encontrada.` });

export interface SendMessageParams {
  readonly owner: ConversationOwner;
  readonly message: string;
  /** Chave gerada pela tela para ESTE envio; repetir a chave devolve o mesmo turno. */
  readonly clientKey: string;
  /** Chaves de tentativas anteriores DESTA mensagem: se uma delas chegou a ser atendida, devolve aquele turno em vez de gastar de novo. */
  readonly replacesKeys?: readonly string[];
  readonly correlationId: string;
  readonly conversationId?: string | null;
  readonly attachmentIds?: readonly string[];
  /** Só na criação da conversa; depois use `linkProcess`. */
  readonly processId?: string | null;
  readonly handoffAvailability?: HandoffAvailability;
  readonly now?: () => number;
}
export interface SendMessageResult { readonly conversation: ConversationRecord; readonly turn: TurnView }

export async function sendMessage(p: SendMessageParams): Promise<SendMessageResult> {
  const repo = getConversationRepository();
  const now = p.now ?? Date.now;
  const { owner } = p;
  const message = sanitizeMessage(p.message);
  if (message.length < 2) throw new TRPCError({ code: "BAD_REQUEST", message: "Escreva sua dúvida." });
  if (message.length > MESSAGE_MAX_CHARS) throw new TRPCError({ code: "BAD_REQUEST", message: `A mensagem passa de ${MESSAGE_MAX_CHARS} caracteres. Resuma ou anexe o documento.` });

  const turnId = computeTurnId(owner.organizationId, owner.userId, p.clientKey);
  const repeated = await loadRepeated(owner, turnId, message, p.conversationId ?? null);
  if (repeated) return repeated;
  for (const key of p.replacesKeys ?? []) {
    const id = computeTurnId(owner.organizationId, owner.userId, key);
    const earlier = await getConsultationRepository().findByIdForTenant(owner.organizationId, id);
    if (earlier?.question !== message) continue; // nunca chegou, ou a pessoa editou o texto
    const answered = await loadRepeated(owner, id, message, p.conversationId ?? null);
    if (answered) return answered;
  }

  // ── Conversa e anexos: tudo é conferido ANTES de criar a conversa (erro não deixa conversa vazia no histórico) ──
  const conversationId = p.conversationId ?? computeConversationId(owner.organizationId, owner.userId, p.clientKey);
  let conversation = p.conversationId ? await repo.findConversation(owner, conversationId) : null;
  if (p.conversationId && !conversation) throw notFound("Conversa");
  if (conversation && conversation.turnCount >= TURNS_PER_CONVERSATION) throw new TRPCError({ code: "BAD_REQUEST", message: "Esta conversa ficou muito longa. Comece uma nova conversa para continuar." });
  const ids = [...new Set(p.attachmentIds ?? [])];
  const incoming = ids.length ? await repo.listAttachments(owner, { ids }) : [];
  if (incoming.length !== ids.length || incoming.some((a) => a.conversationId && a.conversationId !== conversationId)) throw new TRPCError({ code: "NOT_FOUND", message: "Anexo não encontrado." });
  const already = conversation ? (await repo.listAttachments(owner, { conversationId })).filter((a) => a.status !== "removed") : [];
  const attachments: AttachmentRecord[] = [...already, ...incoming.filter((a) => !already.some((b) => b.id === a.id) && a.status !== "removed")];
  if (attachments.length > ATTACHMENTS_PER_CONVERSATION) throw new TRPCError({ code: "BAD_REQUEST", message: `Cada conversa aceita até ${ATTACHMENTS_PER_CONVERSATION} anexos. Remova um para incluir outro.` });
  if (!conversation) {
    if (p.processId && !(await _processReader.getProcess(p.processId, owner.organizationId))) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado neste órgão." });
    const at = new Date(now()).toISOString();
    await repo.ensureConversation({
      id: conversationId, organizationId: owner.organizationId, userId: owner.userId, title: conversationTitle(message), turnCount: 0, processId: p.processId ?? null, createdAt: at, lastMessageAt: at,
    });
    conversation = await repo.findConversation(owner, conversationId);
    if (!conversation) throw notFound("Conversa");
  }

  // ── Reserva do turno ──
  const createdAt = new Date(now()).toISOString();
  const pending: ConsultationRecord = {
    id: turnId, tenantId: owner.organizationId, userId: owner.userId, question: message, normalizedQuestion: normalizeQuestion(message),
    answer: "", status: "pending", limitationReason: "", contextPackageVersion: "", contextReplayHash: "", executionId: turnId, answerId: "",
    replayId: null, replayOfExecutionId: null, correlationId: p.correlationId.slice(0, 64), businessDomain: CONSULTATION_DOMAIN_CODE, taskType: "LEGAL_ANALYSIS",
    documentsCount: 0, passagesCount: 0, retrievalDurationMs: 0, executionDurationMs: 0, totalDurationMs: 0, contextSnapshot: null, errorCode: "", errorMessage: "",
    createdAt, startedAt: null, completedAt: null, failedAt: null, updatedAt: createdAt, conversationId: conversation.id, conversationTurn: null,
  };
  let claim;
  try {
    claim = await repo.claimTurn(owner, conversation.id, pending, new Date(now() - TURN_STALE_MS).toISOString());
  } catch (e) {
    // Dois envios simultâneos com a mesma chave: o segundo perde a chave primária e devolve o turno do primeiro.
    const winner = await loadRepeated(owner, turnId, message, conversation.id);
    if (winner) return winner;
    throw e;
  }
  if (claim.status === "busy") {
    const winner = await loadRepeated(owner, turnId, message, conversation.id);
    if (winner) return winner;
    throw new TRPCError({ code: "CONFLICT", message: "A resposta anterior ainda está sendo preparada. Aguarde ela terminar para enviar outra mensagem." });
  }
  const record: ConsultationRecord = { ...pending, conversationTurn: claim.turn };

  try {
    await repo.bindAttachments(owner, ids, conversation.id);
    // Lido depois da reserva: outra aba pode ter concluído uma resposta entre a abertura da tela e este envio.
    const history = (await repo.listTurns(owner, conversation.id)).filter((t) => t.id !== turnId);
    const local = localReply(message, p.handoffAvailability);
    if (local) await saveLocalReply(record, local, now);
    else await runConsultation(record, conversation, history, attachments, message, now);
  } catch (e) {
    // `answerConsultation` já marcou a falha; aqui cobrimos o que quebrar antes dela. O detalhe técnico fica no log e no registro.
    log.warn("assistant_turn_failed", { turnId, organizationId: owner.organizationId, message: e instanceof Error ? e.message.slice(0, 200) : "erro" });
    const rec = await getConsultationRepository().findByIdForTenant(owner.organizationId, turnId);
    if (rec && rec.status !== "failed") await getConsultationRepository().failConsultation(owner.organizationId, turnId, "EXECUTION_ERROR", "Falha ao preparar a resposta.", new Date(now()).toISOString());
  }
  return { conversation: (await repo.findConversation(owner, conversation.id)) ?? conversation, turn: await loadTurn(owner, turnId) };
}

/** Turno já existente para esta chave. Mesma chave com outra mensagem ou conversa é erro da tela, não um novo gasto. */
async function loadRepeated(owner: ConversationOwner, turnId: string, message: string, conversationId: string | null): Promise<SendMessageResult | null> {
  const rec = await getConsultationRepository().findByIdForTenant(owner.organizationId, turnId);
  if (!rec || rec.userId !== owner.userId || !rec.conversationId) return null;
  if (rec.question !== message || (conversationId && conversationId !== rec.conversationId)) throw new TRPCError({ code: "CONFLICT", message: "Este envio já foi usado para outra mensagem. Envie de novo." });
  const conversation = await getConversationRepository().findConversation(owner, rec.conversationId);
  return conversation ? { conversation, turn: await loadTurn(owner, turnId) } : null;
}

async function loadTurn(owner: ConversationOwner, id: string): Promise<TurnView> {
  const repo = getConsultationRepository();
  const rec = await repo.findByIdForTenant(owner.organizationId, id);
  if (!rec || rec.userId !== owner.userId) throw notFound("Mensagem");
  return toTurnView(rec, await repo.getSourcesForTenant(owner.organizationId, id));
}

interface LocalReply { readonly kind: "handoff" | "courtesy"; readonly text: string; readonly handoff: HandoffDecision | null }
function localReply(message: string, availability?: HandoffAvailability): LocalReply | null {
  const handoff = detectHandoff(message, availability);
  if (handoff) return { kind: "handoff", text: handoff.message, handoff };
  return isCourtesy(message) ? { kind: "courtesy", text: "Fico à disposição. É só mandar a próxima dúvida.", handoff: null } : null;
}

async function saveLocalReply(record: ConsultationRecord, r: LocalReply, now: () => number): Promise<void> {
  const presentation: TurnPresentation = {
    v: 1, kind: r.kind, evidenceSufficiency: null, limitations: [], observations: [], depth: "standard", retrievalQuery: null, priorTurnsUsed: 0,
    handoff: r.handoff, references: [], aiCalled: false,
  };
  const at = new Date(now()).toISOString();
  await getConsultationRepository().completeConsultation({
    ...record, answer: r.text, status: "completed", answerId: computeAnswerId(record.id), contextSnapshot: JSON.stringify({ presentation }), completedAt: at, updatedAt: at,
  }, []);
}

async function runConsultation(record: ConsultationRecord, conversation: ConversationRecord, history: readonly ConsultationRecord[], attachments: readonly AttachmentRecord[], message: string, now: () => number): Promise<void> {
  // Contexto: só turnos respondidos COM conteúdo de dúvida; encaminhamento, cortesia e esclarecimento não viram antecedente de resposta.
  const useful = history.filter((t) => (t.status === "completed" || t.status === "limited") && t.answer && (readPresentation(t.contextSnapshot)?.kind ?? "answer") === "answer");
  const settled = history.filter((t) => t.status === "completed" || t.status === "limited"); // repetir após falha ainda responde ao esclarecimento
  const last = settled[settled.length - 1];
  const clarified = last && readPresentation(last.contextSnapshot)?.kind === "clarification" ? last : null;
  const context = (clarified ? [...useful, clarified] : useful).map((t) => ({ question: forPrompt(t.question), answer: forPrompt(t.answer) }));
  const promptQuestion = forPrompt(message);
  const { query } = buildRetrievalQuery(promptQuestion, context.map((t) => t.question), !!clarified);
  const fromAttachments = buildAttachmentMaterial(attachments, query, conversation.processId && attachments.length ? Math.floor(REFERENCE_TOTAL_CHARS * 0.6) : REFERENCE_TOTAL_CHARS);
  const fromProcess = conversation.processId
    ? await processMaterial(conversation.organizationId, conversation.processId, query, attachments.length ? Math.floor(REFERENCE_TOTAL_CHARS * 0.4) : REFERENCE_TOTAL_CHARS) : null;
  const blocks = [fromAttachments.block, fromProcess?.block].filter((b): b is string => !!b);
  await answerConsultation({
    organizationId: record.tenantId, userId: record.userId, question: message, correlationId: record.correlationId, now,
    turn: {
      record, retrievalQuery: query, priorTurns: renderConversationBlock(context), priorTurnsUsed: Math.min(context.length, 3), promptQuestion, depth: detectAnswerDepth(message),
      referenceMaterial: blocks.length ? blocks.join("\n\n") : null, references: [...fromAttachments.uses, ...(fromProcess?.uses ?? [])],
      limitations: [...fromAttachments.limitations, ...(fromProcess?.limitations ?? [])], materialGrounds: fromAttachments.relevant || !!fromProcess?.relevant, hasAttachment: fromAttachments.relevant,
    },
  });
}

/** Contexto do processo vinculado: identificação, situação dos documentos e trechos das minutas ligados à pergunta. Só leitura. */
async function processMaterial(orgId: number, processId: string, question: string, budget: number): Promise<ReferenceMaterial> {
  const process = await _processReader.getProcess(processId, orgId);
  if (!process) return { block: null, uses: [], limitations: ["O processo vinculado não está mais disponível para consulta e não foi considerado."], relevant: false };
  const docs = await _processReader.listDocuments(processId, orgId);
  const facts = [
    `Número: ${process.processNumber || "não informado"}`, `Objeto: ${process.object || "não informado"}`, `Modalidade registrada: ${process.modality ?? "não definida"}`,
    `Etapa registrada: ${STAGE_LABEL[process.currentStage] ?? process.currentStage}`,
    `Documentos: ${docs.length ? docs.map((d) => `${d.title || d.kind.toUpperCase()} (${DOC_STATUS_LABEL[d.status] ?? d.status})`).join("; ") : "nenhum elaborado"}`,
  ].join("\n");
  const identity = maskBlocks([{ page: null, text: facts }]).blocks.map((b) => ({ locator: "dados do processo", text: b.text }));
  const available = READABLE_KINDS.filter((k) => docs.some((d) => d.kind === k));
  const parts: { locator: string; text: string }[] = [...identity];
  const read: string[] = [];
  for (const kind of available) {
    const doc = await _processReader.getDocument(processId, orgId, kind);
    if (!doc?.content.trim()) continue;
    const masked = maskBlocks(doc.content.split(/\n(?=#{1,4} )/).map((text) => ({ page: null, text }))).blocks;
    const sel = selectExcerpts(masked, question, Math.floor(budget / available.length));
    if (!sel.matched) continue; // minuta sem relação com a pergunta não ocupa o contexto
    read.push(kind.toUpperCase());
    for (const e of sel.excerpts) parts.push({ locator: `${kind.toUpperCase()}, ${DOC_STATUS_LABEL[doc.status] ?? doc.status}, ${e.locator}`, text: e.text });
  }
  const label = `Processo ${process.processNumber || process.id}`;
  const coverage = read.length ? `dados do processo e trechos de ${read.join(", ")}, na versão atual` : "somente dados de identificação e situação do processo";
  return { block: renderMaterial(label, coverage, parts), uses: [{ kind: "process", id: process.id, label, coverage, excerpts: parts }], limitations: [],
    relevant: read.length > 0 || /\b(processo|objeto|modalidade|etapa|andamento|situa[çc][ãa]o|documentos?)\b/i.test(question),
  };
}

// ── Leituras e ajustes da conversa ───────────────────────────────────────────
export interface AttachmentView { readonly id: string; readonly fileName: string; readonly status: AttachmentRecord["status"]; readonly statusDetail: string; readonly pagesTotal: number | null; readonly pagesWithText: number | null }
export const toAttachmentView = (a: AttachmentRecord): AttachmentView => ({
  id: a.id, fileName: a.fileName, status: a.status, statusDetail: a.statusDetail, pagesTotal: a.pagesTotal, pagesWithText: a.pagesWithText,
});

export interface ConversationView {
  readonly conversation: ConversationRecord;
  readonly turns: readonly TurnView[];
  readonly attachments: readonly AttachmentView[];
  readonly process: { readonly id: string; readonly label: string; readonly available: boolean } | null;
}

export async function openConversation(owner: ConversationOwner, id: string): Promise<ConversationView> {
  const repo = getConversationRepository();
  const conversation = await repo.findConversation(owner, id);
  if (!conversation) throw notFound("Conversa");
  const records = await repo.listTurns(owner, id);
  const consultations = getConsultationRepository();
  const turns = await Promise.all(records.map(async (r) => toTurnView(r, r.passagesCount > 0 ? await consultations.getSourcesForTenant(owner.organizationId, r.id) : [])));
  const attachments = (await repo.listAttachments(owner, { conversationId: id })).filter((a) => a.status !== "removed").map(toAttachmentView);
  return { conversation, turns, attachments, process: conversation.processId ? await processLabel(owner, conversation.processId) : null };
}

async function processLabel(owner: ConversationOwner, processId: string): Promise<ConversationView["process"]> {
  const p = await _processReader.getProcess(processId, owner.organizationId);
  return { id: processId, available: !!p, label: p ? [p.processNumber, p.object].filter(Boolean).join(" · ") || p.id : "Processo indisponível" };
}

export const listConversations = (owner: ConversationOwner, page: { limit: number; offset: number }): Promise<ConversationRecord[]> =>
  getConversationRepository().listConversations(owner, page);

export async function listStandaloneConsultations(owner: ConversationOwner, limit: number): Promise<{ id: string; question: string; createdAt: string }[]> {
  return (await getConversationRepository().listStandalone(owner, limit)).map((r) => ({ id: r.id, question: r.question, createdAt: r.createdAt }));
}
/** Consulta avulsa anterior (própria), exibida com a resposta salva. */
export const openStandalone = (owner: ConversationOwner, id: string): Promise<TurnView> => loadTurn(owner, id);

export async function linkProcess(owner: ConversationOwner, conversationId: string, processId: string | null): Promise<void> {
  const repo = getConversationRepository();
  if (!(await repo.findConversation(owner, conversationId))) throw notFound("Conversa");
  if (processId && !(await _processReader.getProcess(processId, owner.organizationId))) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado neste órgão." });
  await repo.setProcess(owner, conversationId, processId);
}

export async function removeAttachment(owner: ConversationOwner, id: string): Promise<void> {
  const [a] = await getConversationRepository().listAttachments(owner, { ids: [id] });
  if (!a) throw new TRPCError({ code: "NOT_FOUND", message: "Anexo não encontrado." });
  await getConversationRepository().removeAttachment(owner, id);
}

export const newAttachmentId = (): string => randomUUID().replace(/-/g, "");
