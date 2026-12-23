/**
 * Kernel — Institutional Request Service
 *
 * Orquestra o ciclo de vida das solicitações institucionais e expõe a API ÚNICA
 * `requestInstitutionalReview()` que TODOS os Business Domains usam para solicitar
 * serviços uns aos outros — sem acoplamento direto. Documentos por referência
 * (nunca copiados). Contexto entregue automaticamente. Degrada graciosamente sem DB.
 */

import {
  createInstitutionalRequest,
  transition,
  assignTo,
  requestRoutingViolation,
  requiresGovernedLegalOpinionFlow,
  LEGAL_OPINION_GOVERNED_FLOW,
  type InstitutionalRequest,
  type BusinessDomainCode,
  type RequestType,
  type RequestPriority,
} from "../domain/institutionalRequest";
import {
  createInstitutionalResponse,
  signResponse,
  classifyLegalOpinionProvenance,
  type LegalOpinionProvenance,
  type ResponseType,
  type ResponseStatus,
  type SignatureMethod,
} from "../domain/institutionalResponse";
import { TRPCError } from "@trpc/server";
import { draftContentHash } from "../domain/legalOpinionDraft";
import { createRequestAssignment } from "../domain/requestAssignment";

/** PROMPT 09 — solicitação vinculada a documento já registrada com a mesma identidade (nunca reaberta/estendida). */
export const REQUEST_ALREADY_REGISTERED = "REQUEST_ALREADY_REGISTERED";
import { createRequestNotification } from "../domain/requestNotification";
import { createDocumentReference } from "../domain/documentReference";
import { createRequestTimelineEntry, type RequestEventType } from "../domain/requestTimeline";
import {
  insertRequest, getRequest, updateRequestStatus,
  insertResponse, insertAssignment, insertRequestTimelineEntry, countTimeline,
  insertNotification, insertDocumentReference, listDocumentReferences, listRequestTimeline, getResponseForRequest,
} from "../db/institutionalRequests";
import { getLegalOpinionWorkspaceByRequest, getLegalOpinionDraftByWorkspace } from "../db/legalOpinionWorkspace";

/** NEW-007 — o caminho genérico nunca trata solicitação jurídica (defesa em profundidade; o router recusa antes). */
function assertGenericPathAllowed(req: InstitutionalRequest): void {
  if (requiresGovernedLegalOpinionFlow(req)) {
    throw new Error(`${LEGAL_OPINION_GOVERNED_FLOW}: solicitação de parecer jurídico é tratada no módulo Parecer Jurídico (procurador designado).`);
  }
}

/** Registra um evento na timeline da solicitação, calculando a ordem. */
async function recordEvent(params: {
  request: InstitutionalRequest;
  eventType: RequestEventType;
  actor: string;
  summary: string;
  refId?: string;
  /** F1 — id determinístico (eventos de ciclo de vida do recebimento): reinserção/concorrência não duplica. */
  idKey?: string;
}): Promise<void> {
  const order = await countTimeline(params.request.id, params.request.organizationId);
  const entry = createRequestTimelineEntry({
    requestId: params.request.id, organizationId: params.request.organizationId, order,
    eventType: params.eventType, actor: params.actor, summary: params.summary, refId: params.refId,
    correlationId: params.request.correlationId, idKey: params.idKey,
  });
  await insertRequestTimelineEntry(entry);
}

export interface ReviewContextBundle {
  readonly referenceProcessId: string;
  readonly documentReferenceIds: readonly string[];
  readonly timelineOrigin: string;
}

export interface ReviewResult {
  readonly request: InstitutionalRequest;
  readonly context: ReviewContextBundle;
}

/**
 * API ÚNICA de integração entre domínios. Cria a solicitação, encaminha ao domínio
 * de destino (PENDING), monta o contexto automático (referências documentais, sem
 * cópia), registra a timeline e notifica. Multi-tenant: jamais cruza organizações.
 */
export async function requestInstitutionalReview(params: {
  organizationId: number;
  sourceDomain: BusinessDomainCode;
  destinationDomain: BusinessDomainCode;
  requestType: RequestType;
  referenceProcessId: string;
  /** PROMPT 09 — documento/instrumento específico examinado (ex.: id do aditivo). Opcional; vazio ⇒ processo inteiro. */
  referenceDocumentId?: string;
  title: string;
  description?: string;
  priority?: RequestPriority;
  requestedBy: number;
  documents?: Array<{ documentId: string; title?: string; version?: number; snapshotSource?: string }>;
  correlationId: string;
}): Promise<ReviewResult> {
  // NEW-007 — roteamento coerente ANTES de gravar (tipo jurídico só com destino Parecer Jurídico).
  const violation = requestRoutingViolation(params);
  if (violation) throw new Error(violation);

  // 1) Cria e encaminha (NEW → PENDING)
  const created = createInstitutionalRequest({
    organizationId: params.organizationId, sourceDomain: params.sourceDomain, destinationDomain: params.destinationDomain,
    requestType: params.requestType, referenceProcessId: params.referenceProcessId, referenceDocumentId: params.referenceDocumentId, title: params.title,
    description: params.description, priority: params.priority, requestedBy: params.requestedBy, correlationId: params.correlationId,
  });
  // PROMPT 09 (auditoria P1) — solicitação vinculada a um documento/instrumento é IMUTÁVEL quanto ao vínculo: a mesma identidade
  // (mesmo correlationId reaproveitado) nunca reabre nem acrescenta referências a uma solicitação já registrada — o upsert
  // faria voltar a PENDING uma solicitação respondida e anexaria outra versão do documento a um parecer que não a examinou.
  if (params.referenceDocumentId && await getRequest(created.id, params.organizationId)) {
    throw new TRPCError({ code: "CONFLICT", message: `${REQUEST_ALREADY_REGISTERED}: esta solicitação já foi registrada (identificador de correlação reaproveitado). Nada foi alterado; envie uma nova solicitação.` });
  }
  await insertRequest(created);
  await recordEvent({ request: created, eventType: "created", actor: String(params.requestedBy), summary: `Solicitação "${created.title}" criada (${created.requestType}).`, refId: created.id });

  const forwarded = transition(created, "PENDING");
  await updateRequestStatus(forwarded.id, forwarded.organizationId, "PENDING", forwarded.assignedTo, forwarded.updatedAt);
  await recordEvent({ request: forwarded, eventType: "forwarded", actor: "kernel", summary: `Encaminhada para o domínio ${params.destinationDomain}.`, refId: params.destinationDomain });

  // 2) Distribuição na fila do domínio de destino
  const assignment = createRequestAssignment({
    requestId: forwarded.id, organizationId: params.organizationId, queue: params.destinationDomain,
    priority: params.priority, correlationId: params.correlationId,
  });
  await insertAssignment(assignment);

  // 3) Contexto automático: documentos por REFERÊNCIA (nunca copiados)
  const refIds: string[] = [];
  for (const d of params.documents ?? []) {
    const ref = createDocumentReference({
      organizationId: params.organizationId, requestId: forwarded.id, originDomain: params.sourceDomain,
      documentId: d.documentId, version: d.version, title: d.title, snapshotSource: d.snapshotSource, correlationId: params.correlationId,
    });
    await insertDocumentReference(ref);
    refIds.push(ref.id);
  }

  // 4) Notificação interna (canal sistema)
  const notification = createRequestNotification({
    requestId: forwarded.id, organizationId: params.organizationId, recipientUser: 0,
    channel: "sistema", title: `Nova solicitação: ${forwarded.title}`,
    message: `De ${params.sourceDomain} para ${params.destinationDomain}.`, correlationId: params.correlationId,
  });
  await insertNotification(notification);

  return {
    request: forwarded,
    context: { referenceProcessId: forwarded.referenceProcessId, documentReferenceIds: refIds, timelineOrigin: forwarded.correlationId },
  };
}

/** Domínio de destino recebe e passa a trabalhar a solicitação. */
export async function receiveRequest(id: string, orgId: number, userId: number): Promise<InstitutionalRequest> {
  const req = await getRequest(id, orgId);
  if (!req) throw new Error("Solicitação não encontrada.");
  assertGenericPathAllowed(req);
  const received = assignTo(transition(req, "RECEIVED"), userId);
  await updateRequestStatus(received.id, orgId, "RECEIVED", userId, received.updatedAt);
  await recordEvent({ request: received, eventType: "received", actor: String(userId), summary: "Solicitação recebida pelo domínio de destino.", idKey: "lifecycle" });
  const inProgress = transition(received, "IN_PROGRESS");
  await updateRequestStatus(inProgress.id, orgId, "IN_PROGRESS", userId, inProgress.updatedAt);
  await recordEvent({ request: inProgress, eventType: "in_progress", actor: String(userId), summary: "Em andamento.", idKey: "lifecycle" });
  return inProgress;
}

/** Resultado do recebimento convergente: `received` (a chamada concluiu o recebimento), `resumed` (completou só o que
 *  faltava), `already_received` (nada a fazer) ou `not_resumable` (estado/ator incompatível — falhar fechado). */
export type ResumeReceiveOutcome = "received" | "resumed" | "already_received" | "not_resumable";

/**
 * F1 — recebimento CONVERGENTE e replay-safe no Engine (usado por TODOS os caminhos do recebimento do parecer).
 * `receiveRequest` faz PENDING → RECEIVED → IN_PROGRESS em dois updates + dois eventos; uma falha no meio (ou uma
 * execução concorrente do mesmo ator) deixa estado parcial. Esta função INSPECIONA a solicitação e a timeline e executa
 * SOMENTE o que falta — transições em CAS (nunca regride nem repete), eventos com id determinístico (nunca duplica):
 *   - PENDING ⇒ PENDING → RECEIVED (+ evento `received`);
 *   - RECEIVED ⇒ evento `received` (se ausente) + RECEIVED → IN_PROGRESS (+ evento `in_progress`);
 *   - IN_PROGRESS ⇒ completa apenas eventos ausentes;
 *   - qualquer outro estado, ou solicitação atribuída a OUTRO usuário ⇒ `not_resumable` (sem escrita).
 */
export async function resumeReceiveRequest(
  id: string, orgId: number, userId: number,
): Promise<{ outcome: ResumeReceiveOutcome; request: InstitutionalRequest }> {
  let req = await getRequest(id, orgId);
  if (!req) throw new Error("Solicitação não encontrada.");
  const originallyPending = req.status === "PENDING";
  let touched = false;

  if (req.status === "PENDING") {
    const next = transition(assignTo(req, userId), "RECEIVED");
    const won = await updateRequestStatus(id, orgId, "RECEIVED", userId, next.updatedAt, "PENDING");
    if (won) { req = next; touched = true; } else req = (await getRequest(id, orgId)) ?? req; // outro executor avançou
  }
  if (req.status !== "RECEIVED" && req.status !== "IN_PROGRESS") return { outcome: "not_resumable", request: req };
  if (req.assignedTo != null && req.assignedTo !== userId) return { outcome: "not_resumable", request: req };

  const events = new Set((await listRequestTimeline(id, orgId)).map((e) => e.eventType));
  if (!events.has("received")) {
    await recordEvent({ request: assignTo(req, userId), eventType: "received", actor: String(userId), summary: "Solicitação recebida pelo domínio de destino.", idKey: "lifecycle" });
    touched = true;
  }
  if (req.status === "RECEIVED") {
    const next = transition(assignTo(req, userId), "IN_PROGRESS");
    const won = await updateRequestStatus(id, orgId, "IN_PROGRESS", userId, next.updatedAt, "RECEIVED");
    if (won) { req = next; touched = true; } else req = (await getRequest(id, orgId)) ?? req;
  }
  if (req.status === "IN_PROGRESS" && !events.has("in_progress")) {
    await recordEvent({ request: req, eventType: "in_progress", actor: String(userId), summary: "Em andamento.", idKey: "lifecycle" });
    touched = true;
  }
  return { outcome: touched ? (originallyPending ? "received" : "resumed") : "already_received", request: req };
}

/**
 * Emite a resposta, conclui a solicitação e a devolve automaticamente ao domínio
 * de origem. Suporta placeholder de assinatura (não implementa assinatura real).
 */
export async function respondRequest(params: {
  id: string;
  organizationId: number;
  responder: number;
  responseType: ResponseType;
  responseStatus: ResponseStatus;
  comments?: string;
  attachedDocuments?: string[];
  sign?: SignatureMethod;
  signedAt?: string;
  correlationId: string;
  /** NEW-007 — só `returnOpinion` (fluxo governado do procurador designado) responde solicitação jurídica. */
  authority?: "legal_opinion_workspace";
}): Promise<{ request: InstitutionalRequest; responseId: string }> {
  const req = await getRequest(params.id, params.organizationId);
  if (!req) throw new Error("Solicitação não encontrada.");
  if (params.authority !== "legal_opinion_workspace") assertGenericPathAllowed(req);
  // Transições validadas ANTES de gravar a resposta (estado incompatível ⇒ nenhuma escrita).
  const completed = transition(req.status === "IN_PROGRESS" ? req : transition(req, "IN_PROGRESS"), "COMPLETED");
  const returned = transition(completed, "RETURNED");

  let response = createInstitutionalResponse({
    requestId: req.id, organizationId: params.organizationId, responder: params.responder,
    responseType: params.responseType, responseStatus: params.responseStatus, comments: params.comments,
    attachedDocuments: params.attachedDocuments, correlationId: params.correlationId,
  });
  if (params.sign) {
    response = signResponse(response, params.sign, params.signedAt ?? req.updatedAt);
  }
  await insertResponse(response);
  await recordEvent({ request: req, eventType: "responded", actor: String(params.responder), summary: `Resposta emitida (${params.responseStatus}).`, refId: response.id });
  if (response.signed) {
    await recordEvent({ request: req, eventType: "signed", actor: String(params.responder), summary: `Resposta assinada (${response.signatureMethod}).`, refId: response.id });
  }

  await updateRequestStatus(completed.id, params.organizationId, "COMPLETED", completed.assignedTo, completed.updatedAt);

  // Devolve automaticamente ao domínio de origem
  await updateRequestStatus(returned.id, params.organizationId, "RETURNED", returned.assignedTo, returned.updatedAt);
  await recordEvent({ request: returned, eventType: "returned", actor: "kernel", summary: `Devolvida automaticamente ao domínio ${req.sourceDomain}.`, refId: req.sourceDomain });

  // Notifica a origem
  await insertNotification(createRequestNotification({
    requestId: req.id, organizationId: params.organizationId, recipientUser: req.requestedBy,
    channel: "sistema", title: `Resposta disponível: ${req.title}`, message: `O domínio ${req.destinationDomain} respondeu.`, correlationId: params.correlationId,
  }));

  return { request: returned, responseId: response.id };
}

export async function archiveRequest(
  id: string, orgId: number, userId: number, authority?: "legal_opinion_workspace",
): Promise<InstitutionalRequest> {
  const req = await getRequest(id, orgId);
  if (!req) throw new Error("Solicitação não encontrada.");
  if (authority !== "legal_opinion_workspace") assertGenericPathAllowed(req);
  const archived = transition(req, "ARCHIVED");
  await updateRequestStatus(archived.id, orgId, "ARCHIVED", archived.assignedTo, archived.updatedAt);
  await recordEvent({ request: archived, eventType: "archived", actor: String(userId), summary: "Solicitação arquivada." });
  return archived;
}

type StoredResponse = NonNullable<Awaited<ReturnType<typeof getResponseForRequest>>>;

export interface LegalOpinionReadResult {
  /** Parecer jurídico governado (só com origem comprovada); null caso contrário. */
  readonly response: (StoredResponse & { readonly governedLegalOpinion: true }) | null;
  /** Resposta institucional SEM origem governada (histórico preservado, nunca promovido a parecer). */
  readonly institutionalResponse: (StoredResponse & { readonly governedLegalOpinion: false }) | null;
  readonly legalOpinion: LegalOpinionProvenance;
  readonly documents: Awaited<ReturnType<typeof listDocumentReferences>>;
  /** Identidade exata do parecer governado devolvido (versão + hash do conteúdo assinado) — para o consumidor comprovar o vínculo. */
  readonly opinion: LegalOpinionIdentity | null;
}

export interface LegalOpinionIdentity {
  readonly draftId: string;
  readonly version: number;
  readonly contentHash: string;
  readonly conclusionType: string | null;
  readonly signedBy: number | null;
  readonly signedAt: string | null;
  readonly reservations: readonly string[];
  readonly recommendations: readonly string[];
}

/**
 * NEW-007 — ponto ÚNICO de leitura do parecer pelos consumidores (Contratos, Contratação Direta). A resposta só é entregue como
 * parecer quando a origem governada é comprovada (`classifyLegalOpinionProvenance`); o resto vem como resposta institucional.
 * Somente leitura, escopo do tenant.
 */
export async function readLegalOpinionForConsumer(requestId: string, orgId: number, expectedSourceDomain?: BusinessDomainCode): Promise<LegalOpinionReadResult> {
  const [request, stored, documents, workspace] = await Promise.all([
    getRequest(requestId, orgId), getResponseForRequest(requestId, orgId), listDocumentReferences(requestId, orgId),
    getLegalOpinionWorkspaceByRequest(requestId, orgId),
  ]);
  const draft = workspace ? await getLegalOpinionDraftByWorkspace(workspace.id, orgId) : null;
  const response = request ? stored : null;
  const legalOpinion = classifyLegalOpinionProvenance({ request, expectedSourceDomain, response, workspace, draft });
  const governed = legalOpinion.status === "GOVERNED_LEGAL_OPINION";
  return {
    response: response && governed ? { ...response, governedLegalOpinion: true } : null,
    institutionalResponse: response && !governed ? { ...response, governedLegalOpinion: false } : null,
    legalOpinion,
    documents: request ? documents : [],
    opinion: governed && draft && draft.signed ? {
      draftId: draft.id, version: draft.version, contentHash: draftContentHash(draft), conclusionType: draft.conclusionType ?? null,
      signedBy: draft.signedBy ?? null, signedAt: draft.signedAt ?? null,
      reservations: draft.reservations ?? [], recommendations: draft.recommendations ?? [],
    } : null,
  };
}

export { listDocumentReferences };
