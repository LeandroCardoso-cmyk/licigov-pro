/**
 * FASE 5 — Legal Opinion Workspace Service (Parecer Jurídico)
 *
 * Orquestra o trabalho do Procurador sobre uma solicitação institucional:
 * receber → analisar → elaborar → assinar → devolver. NÃO cria processos e
 * NUNCA acessa outro Business Domain diretamente — consome e responde SEMPRE
 * pelo Institutional Request Engine. Documentos por REFERÊNCIA (nunca copiados).
 *
 * Todo acesso ao Kernel (RAG, copilotos, explainability) ocorre exclusivamente
 * via kernelAccessService. Degrada graciosamente sem DB. Determinístico.
 */

import { createHash } from "crypto";
import { TRPCError } from "@trpc/server";
import { assertKernelAccess } from "./kernelAccessService";
import { generateOfficialDocument } from "./documentEngineService";
import { runWithIdempotency } from "./idempotencyService";
import { computeLineageId } from "../domain/officialDocument";
import { opinionSupportReference } from "../domain/opinionSupportText";
import { buildOpinionReportStarter, type OpinionReportStarter } from "../domain/opinionReportStarter";
import { contractTermSnapshotSource, officialContentHash } from "../domain/contractLifecycle";
import { EVIDENCE_SNAPSHOT_PREFIX, MATERIAL_FP_DOCUMENT_ID } from "../domain/directLegalOpinionTracking";
import { documentReferenceSnapshot } from "../domain/documentReference";
import { PROCESS_OPINION_DOCUMENT_KINDS, processDocumentSnapshotSource } from "../domain/processLegalOpinion";
import { OFFICIAL_REFERENCE_SNAPSHOT_PREFIX } from "./institutionalRequestDocuments";
import { listRequiredDocuments } from "../db/directProcurement";
import { listVersions, getLatestByLineage, getOfficialDocument } from "../db/officialDocuments";
import { orchestrateMultiCopilot } from "./workspaceOrchestratorService";
import type { CopilotAnalysisSummary } from "@shared/copilotAnalysis";
import { resumeReceiveRequest, respondRequest, archiveRequest } from "./institutionalRequestService";
import { getMembership } from "./tenantService";
import { getUserById } from "../db/users";
import { resolveOpinionReference, type OpinionReference } from "./legalOpinionReference";
import {
  getRequest, listRequestTimeline, listDocumentReferences, getResponseForRequest,
} from "../db/institutionalRequests";
import {
  createLegalOpinionWorkspace, transitionLegalStage, assignLawyer, canLegalTransition,
  type LegalOpinionWorkspace, type LegalOpinionPriority,
} from "../domain/legalOpinionWorkspace";
import {
  createLegalOpinionDraft, updateLegalOpinionDraft, signLegalOpinionDraft, draftContentHash, draftVersionSnapshot,
  decideLegalOpinionDraftCreate, legalOpinionStageInvalidMessage,
  LEGAL_OPINION_ALREADY_EXISTS, LEGAL_OPINION_ALREADY_EXISTS_MESSAGE, LEGAL_OPINION_ALREADY_SIGNED_MESSAGE,
  LEGAL_OPINION_STAGE_INVALID,
  type LegalOpinionDraft, type LegalOpinionType, type LegalOpinionConclusion, type SignatureMethod,
  effectiveOpinionPatch, LEGAL_OPINION_STALE_VERSION,
} from "../domain/legalOpinionDraft";
import { createLawyerAssignment } from "../domain/lawyerAssignment";
import {
  getLegalOpinionWorkspace, getLegalOpinionWorkspaceByRequest,
  updateLegalOpinionWorkspaceStage, getLegalOpinionDraftByWorkspace,
  insertLegalOpinionVersion, countLegalOpinionHistory, insertLegalOpinionHistory,
  listLegalOpinionHistory, listLegalOpinionVersions,
  claimNewLegalOpinionDraft, updateUnsignedLegalOpinionDraft, listLegalOpinionDraftsByWorkspace,
} from "../db/legalOpinionWorkspace";
import { canTransition as canRequestTransition } from "../domain/institutionalRequest";
import { claimLegalOpinionWorkspaceForLawyer } from "../db/legalOpinionAssignment";
import {
  LEGAL_OPINION_ALREADY_ASSIGNED_MESSAGE, LEGAL_OPINION_RECEIVE_RESUME_UNSAFE_MESSAGE,
  legalOpinionRequestNotReceivableMessage, logLegalOpinionAssignment,
} from "./legalOpinionAuthorityService";
import { serviceLogger } from "./observabilityService";

const DOMAIN = "parecer_juridico" as const;
const log = serviceLogger("legalOpinionWorkspaceService");

/** CONFLICT governado do padrão R3 (mensagem pt-BR estável com token) — registrado sem PII/conteúdo do parecer. */
function opinionConflict(message: string, reason: string, ws: LegalOpinionWorkspace, actor: number, correlationId: string): TRPCError {
  log.warn("create_opinion_draft_conflict", { organizationId: ws.organizationId, workspaceId: ws.id, actorUserId: actor, correlationId, reason });
  return new TRPCError({ code: "CONFLICT", message });
}

/** Registra um evento na história do parecer, calculando a ordem. */
async function recordHistory(ws: LegalOpinionWorkspace, eventType: string, actor: string, summary: string, refId?: string): Promise<void> {
  const order = await countLegalOpinionHistory(ws.id, ws.organizationId);
  await insertLegalOpinionHistory({
    organizationId: ws.organizationId, workspaceId: ws.id, order, eventType, actor, summary,
    refId, correlationId: ws.correlationId,
  });
}

/**
 * Abre (ou recupera) o Workspace do Procurador a partir de uma solicitação
 * institucional pendente. Reutiliza o Institutional Request Engine para marcar a
 * solicitação como recebida/em andamento e espelha o estado no workspace.
 *
 * NEW-007 — receber = ser DESIGNADO procurador do workspace (atribuição exclusiva, auditável):
 *  - solicitação de outro tenant/inexistente ⇒ NOT_FOUND (mesma resposta; sem enumeração);
 *  - workspace já atribuído a ESTE ator ⇒ retry CONVERGENTE (F1): se o recebimento já está completo
 *    (UNDER_ANALYSIS em diante) devolve o existente SEM escrita; se parou no meio (INBOX/RECEIVED) INSPECIONA a
 *    solicitação e o workspace e executa SOMENTE as etapas que faltam (sem repetir transição, sem duplicar
 *    histórico, sem tocar a atribuição); estado/ator incompatível ⇒ CONFLICT `LEGAL_OPINION_RECEIVE_RESUME_UNSAFE`;
 *  - workspace já atribuído a OUTRO ator ⇒ CONFLICT `LEGAL_OPINION_ALREADY_ASSIGNED`, SEM escrita (nunca
 *    sobrescreve — antes, o upsert trocava o procurador silenciosamente); o modelo não tem reatribuição;
 *  - solicitação fora de estado recebível ⇒ CONFLICT `LEGAL_OPINION_REQUEST_NOT_RECEIVABLE` ANTES de escrever;
 *  - a atribuição é um CLAIM atômico (`claimLegalOpinionWorkspaceForLawyer`: INSERT-only + FOR UPDATE +
 *    UPDATE condicional) — em corrida, só o vencedor recebe a solicitação no Engine e grava histórico.
 * A autorização de QUEM pode receber (membership real operator+) é aplicada no router antes desta chamada.
 */
export async function openWorkspaceFromRequest(params: {
  requestId: string;
  organizationId: number;
  lawyerId: number;
  sector?: string;
  correlationId: string;
}): Promise<LegalOpinionWorkspace> {
  const request = await getRequest(params.requestId, params.organizationId);
  if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "Solicitação não encontrada." });
  if (request.destinationDomain !== DOMAIN) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Esta solicitação não pertence ao domínio Parecer Jurídico." });
  }
  const trail = { organizationId: params.organizationId, requestId: params.requestId, actorUserId: params.lawyerId, correlationId: params.correlationId };
  const conflict = (workspaceId: string): TRPCError => {
    logLegalOpinionAssignment("legal_opinion_receive_conflict", { ...trail, workspaceId });
    return new TRPCError({ code: "CONFLICT", message: LEGAL_OPINION_ALREADY_ASSIGNED_MESSAGE });
  };

  // Autorrevisão proibida: quem PEDIU o parecer não pode ser o procurador que o recebe, redige e assina.
  if (request.requestedBy === params.lawyerId) {
    logLegalOpinionAssignment("legal_opinion_receive_conflict", { ...trail, workspaceId: "n/a" });
    throw new TRPCError({ code: "FORBIDDEN", message: `Quem solicitou o parecer não pode recebê-lo nem assiná-lo; outro responsável deve atuar (${LEGAL_OPINION_SELF_REQUEST}).` });
  }

  // 1) Leitura prévia (sem escrita): outro ator ⇒ CONFLICT; mesmo ator ⇒ replay (completo) ou RETOMADA (parcial).
  const existing = await getLegalOpinionWorkspaceByRequest(params.requestId, params.organizationId);
  if (existing && existing.assignedLawyer !== null) {
    if (existing.assignedLawyer !== params.lawyerId) throw conflict(existing.id);
    if (isReceivePending(existing.currentStage)) {
      return convergeReceive({ ...params, ws: existing, mode: "resume", created: false, trail });
    }
    logLegalOpinionAssignment("legal_opinion_receive_replayed", { ...trail, workspaceId: existing.id });
    return existing;
  }

  // 2) Nova atribuição: a solicitação precisa admitir o recebimento ANTES de qualquer escrita.
  if (!canRequestTransition(request.status, "RECEIVED")) {
    throw new TRPCError({ code: "CONFLICT", message: legalOpinionRequestNotReceivableMessage(request.status) });
  }

  // 3) CLAIM atômico do workspace (+ registro auditável em lawyer_assignments).
  const candidate = createLegalOpinionWorkspace({
    organizationId: params.organizationId, requestId: params.requestId, sourceDomain: request.sourceDomain,
    referenceProcessId: request.referenceProcessId, requestType: request.requestType,
    assignedLawyer: params.lawyerId, responsibleSector: params.sector, priority: request.priority as LegalOpinionPriority,
    correlationId: params.correlationId,
  });
  const assignment = createLawyerAssignment({
    organizationId: params.organizationId, workspaceId: candidate.id, requestId: params.requestId,
    lawyerId: params.lawyerId, sector: params.sector, priority: candidate.priority, correlationId: params.correlationId,
  });
  const claim = await claimLegalOpinionWorkspaceForLawyer(candidate, params.lawyerId, assignment);
  if (!claim) throw new Error("Persistência indisponível para receber a solicitação.");
  if (claim.status === "assigned_to_other") throw conflict(candidate.id);
  const claimed = await getLegalOpinionWorkspace(candidate.id, params.organizationId);
  if (!claimed) throw new TRPCError({ code: "NOT_FOUND", message: "Solicitação não encontrada." });
  if (claim.status === "already_assigned_to_actor") {
    // MESMO ator já tem o claim (corrida ou execução anterior interrompida): se o recebimento já completou, replay sem
    // escrita; se está parcial, RETOMA (nunca devolve um workspace preso em INBOX/RECEIVED).
    if (isReceivePending(claimed.currentStage)) {
      return convergeReceive({ ...params, ws: claimed, mode: "resume", created: false, trail });
    }
    logLegalOpinionAssignment("legal_opinion_receive_replayed", { ...trail, workspaceId: claimed.id });
    return claimed;
  }

  // 4) Só o vencedor do claim: reutiliza o Engine (RECEIVED → IN_PROGRESS) e espelha o estado no workspace.
  return convergeReceive({ ...params, ws: claimed, mode: "fresh", created: claim.created, trail });
}

/** Etapas em que o recebimento ainda não terminou (o workspace nunca deve ficar aí depois de uma chamada bem-sucedida). */
function isReceivePending(stage: string): boolean {
  return stage === "INBOX" || stage === "RECEIVED";
}

/**
 * Registra um evento de CICLO DE VIDA do recebimento no histórico do parecer de forma IDEMPOTENTE: não grava se o
 * mesmo tipo já existe (retomada nunca duplica) e usa chave determinística (PK) contra retomadas concorrentes.
 * `onlyIfEmpty` ⇒ grava somente quando o histórico está vazio (workspace criado pelo claim sem nenhum registro).
 */
async function ensureLifecycleHistory(
  ws: LegalOpinionWorkspace, eventType: string, actor: string, summary: string,
  opts: { refId?: string; onlyIfEmpty?: boolean } = {},
): Promise<void> {
  const existing = await listLegalOpinionHistory(ws.id, ws.organizationId);
  if (existing.some((h) => h.eventType === eventType)) return;
  if (opts.onlyIfEmpty && existing.length > 0) return;
  await insertLegalOpinionHistory({
    organizationId: ws.organizationId, workspaceId: ws.id, order: existing.length, eventType, actor, summary,
    refId: opts.refId, correlationId: ws.correlationId, uniqueKey: `lifecycle:${eventType}`,
  });
}

/**
 * Conclui (ou RETOMA) o recebimento depois do claim: Engine → histórico → INBOX → RECEIVED → UNDER_ANALYSIS.
 * É CONVERGENTE: cada etapa só roda se ainda não foi concluída (inspeciona o Engine e o workspace), as transições do
 * workspace são CAS (uma retomada concorrente nunca regride nem repete), o histórico é idempotente e a atribuição
 * nunca é tocada. Se não for possível retomar com segurança ⇒ falha fechada com erro estável e log observável.
 */
async function convergeReceive(p: {
  requestId: string; organizationId: number; lawyerId: number; correlationId: string;
  ws: LegalOpinionWorkspace; mode: "fresh" | "resume"; created: boolean;
  trail: { organizationId: number; requestId: string; actorUserId: number; correlationId: string };
}): Promise<LegalOpinionWorkspace> {
  const actor = String(p.lawyerId);
  let ws = p.ws;

  // (a) Engine: SEMPRE pelo recebimento convergente (executa só o que falta; em CAS; eventos idempotentes).
  const resumed = await resumeReceiveRequest(p.requestId, p.organizationId, p.lawyerId);
  if (resumed.outcome === "not_resumable") {
    logLegalOpinionAssignment("legal_opinion_receive_resume_blocked", { ...p.trail, workspaceId: ws.id });
    throw new TRPCError({ code: "CONFLICT", message: LEGAL_OPINION_RECEIVE_RESUME_UNSAFE_MESSAGE });
  }

  // (b) Histórico de abertura: no primeiro caminho quando o claim criou o workspace; na retomada, só se vazio.
  if (p.mode === "fresh" ? p.created : true) {
    await ensureLifecycleHistory(ws, "workspace_created", actor, `Trabalho aberto a partir da solicitação ${p.requestId}.`,
      { refId: p.requestId, onlyIfEmpty: p.mode === "resume" });
  }

  // (c) Workspace: INBOX → RECEIVED → UNDER_ANALYSIS, cada passo em CAS e só se ainda pendente.
  const advance = async (from: "INBOX" | "RECEIVED", to: "RECEIVED" | "UNDER_ANALYSIS"): Promise<void> => {
    if (ws.currentStage !== from) return;
    const next = to === "RECEIVED" ? assignLawyer(transitionLegalStage(ws, to), p.lawyerId) : transitionLegalStage(ws, to);
    const won = await updateLegalOpinionWorkspaceStage(next.id, next.organizationId, next.currentStage, next.status, next.assignedLawyer, next.updatedAt, from);
    ws = won ? next : ((await getLegalOpinionWorkspace(ws.id, ws.organizationId)) ?? ws);
  };
  if (p.mode === "fresh" && !isReceivePending(ws.currentStage)) {
    // Workspace pré-existente fora do INBOX: só espelha o recebimento (comportamento original).
    await ensureLifecycleHistory(ws, "received", actor, "Solicitação recebida pelo Procurador.");
  } else {
    await advance("INBOX", "RECEIVED");
    if (ws.currentStage === "RECEIVED" || ws.currentStage === "UNDER_ANALYSIS") {
      await ensureLifecycleHistory(ws, "received", actor, "Solicitação recebida pelo Procurador.");
    }
    await advance("RECEIVED", "UNDER_ANALYSIS");
    if (ws.currentStage === "UNDER_ANALYSIS") {
      await ensureLifecycleHistory(ws, "under_analysis", actor, "Análise do processo iniciada.");
    }
  }
  logLegalOpinionAssignment(p.mode === "fresh" ? "legal_opinion_workspace_assigned" : "legal_opinion_receive_resumed",
    { ...p.trail, workspaceId: ws.id, created: p.created });
  return ws;
}

export interface LegalOpinionContextBundle {
  readonly workspace: LegalOpinionWorkspace | null;
  readonly draft: LegalOpinionDraft | null;
  readonly documents: Awaited<ReturnType<typeof listDocumentReferences>>;
  readonly timeline: Awaited<ReturnType<typeof listRequestTimeline>>;
  readonly history: Awaited<ReturnType<typeof listLegalOpinionHistory>>;
  readonly versions: Awaited<ReturnType<typeof listLegalOpinionVersions>>;
  readonly snapshots: readonly string[];
  /** M8 — origem legível (ex.: "Contrato nº X — Processo nº AAAA/NNNN"); label null = origem não identificada (declarado). */
  readonly reference: OpinionReference;
  /** Início do relatório com os fatos da solicitação + pontos a conferir. Texto oferecido à pessoa; nunca gravado aqui. */
  readonly reportStarter: OpinionReportStarter | null;
}

/**
 * Reasoning & Explainability do Parecer — produto do Copiloto Jurídico (Cognitive
 * Kernel → RAG/Retrieval → LLM). É APOIO à decisão humana, NÃO pré-condição para
 * abrir o workspace: carregado separadamente do conteúdo operacional (documentos,
 * rascunho, timeline) para não bloquear o trabalho do Procurador. Sempre revisável,
 * nunca automático; toda saída passa pela porta do Kernel (kernelAccessService).
 */
export interface LegalOpinionReasoningBundle {
  readonly reasoning: { summary: string; inferences: readonly string[] };
  readonly explainability: string;
  readonly risks: readonly string[];
  readonly recommendations: readonly string[];
  /** GOV-018/019 — estado veraz da análise do Copiloto Jurídico + cobertura de evidências (sem percentual). */
  readonly analysis: CopilotAnalysisSummary;
}

/**
 * Carrega o CONTEÚDO OPERACIONAL da solicitação: documentos referenciados,
 * timeline, histórico, rascunho e versões — tudo derivado do banco (LEITURA, sem
 * LLM/Kernel cognitivo). É o que o Procurador precisa para começar a trabalhar;
 * abre rápido e nunca depende de round-trip de IA. Nunca exige upload nem busca
 * manual. O Reasoning & Explainability (apoio) vem de `loadWorkspaceReasoning`,
 * carregado em paralelo/progressivamente sem bloquear a abertura do workspace.
 */
export async function loadWorkspaceContext(params: {
  workspaceId: string;
  organizationId: number;
  correlationId: string;
}): Promise<LegalOpinionContextBundle> {
  const ws = await getLegalOpinionWorkspace(params.workspaceId, params.organizationId);

  const requestId = ws?.requestId ?? "";
  const [documents, timeline, history, draft, versions, reference] = await Promise.all([
    requestId ? listDocumentReferences(requestId, params.organizationId) : Promise.resolve([]),
    requestId ? listRequestTimeline(requestId, params.organizationId) : Promise.resolve([]),
    listLegalOpinionHistory(params.workspaceId, params.organizationId),
    getLegalOpinionDraftByWorkspace(params.workspaceId, params.organizationId),
    Promise.resolve([] as Awaited<ReturnType<typeof listLegalOpinionVersions>>),
    resolveOpinionReference(params.organizationId, requestId, ws?.referenceProcessId),
  ]);
  const draftVersions = draft ? await listLegalOpinionVersions(draft.id, params.organizationId) : versions;

  const snapshots = documents.map(d => d.snapshot).filter((s): s is string => Boolean(s));
  const reportStarter = requestId && !draft?.signed ? await loadReportStarter(params.organizationId, requestId, reference, documents, ws?.referenceProcessId ?? "") : null;

  return {
    workspace: ws,
    draft,
    documents,
    timeline,
    history,
    versions: draftVersions,
    snapshots,
    reference,
    reportStarter,
  };
}

/** Fatos da solicitação para iniciar o relatório: tudo lido no próprio tenant; documento de outro órgão nunca é encontrado. Sem IA. */
async function loadReportStarter(
  organizationId: number, requestId: string, reference: OpinionReference, documents: Awaited<ReturnType<typeof listDocumentReferences>>, originId: string,
): Promise<OpinionReportStarter | null> {
  const request = await getRequest(requestId, organizationId);
  if (!request) return null;
  // O vínculo técnico da instrução da Direta não é documento a relatar.
  const refs = documents.filter((d) => d.documentId !== MATERIAL_FP_DOCUMENT_ID);
  // Evidência do checklist da Direta não é documento oficial: é conferida no próprio checklist da contratação de origem, pelo hash do arquivo.
  const evidence = new Map((refs.some((d) => d.originDomain === "contratacao_direta") && originId ? await listRequiredDocuments(originId, organizationId) : []).map((e) => [e.id, e]));
  const starterDocuments = await Promise.all(refs.map(async (d) => {
    const attached = evidence.get(d.documentId);
    if (attached) {
      const same = !!attached.contentHash && documentReferenceSnapshot(d.originDomain, d.documentId, d.version, `${EVIDENCE_SNAPSHOT_PREFIX}${attached.contentHash}`) === d.snapshot;
      return { title: d.title, version: d.version, available: true, bindingVerified: same, newerVersion: null };
    }
    const found = await getOfficialDocument(d.documentId, organizationId).catch(() => null);
    const doc = found && found.version === d.version ? found : null;
    const latest = doc ? await getLatestByLineage(doc.lineageId, organizationId).catch(() => null) : null;
    return {
      title: d.title || doc?.title || "", version: d.version, available: doc !== null, bindingVerified: doc !== null && referenceBindingMatches(d, doc.content),
      newerVersion: latest && latest.version > d.version ? latest.version : null,
    };
  }));
  return buildOpinionReportStarter({ title: request.title, description: request.description, referenceLabel: reference.label, documents: starterDocuments });
}

/** O snapshot gravado no pedido corresponde ao conteúdo atual da versão? Recomputa com as fórmulas de vínculo existentes (nenhuma nova). */
function referenceBindingMatches(ref: { originDomain: string; documentId: string; version: number; snapshot: string }, content: string): boolean {
  const hash = officialContentHash(content);
  const sources = [`${OFFICIAL_REFERENCE_SNAPSHOT_PREFIX}${hash}`, contractTermSnapshotSource(hash), ...PROCESS_OPINION_DOCUMENT_KINDS.map((kind) => processDocumentSnapshotSource(kind, hash))];
  return sources.some((source) => documentReferenceSnapshot(ref.originDomain, ref.documentId, ref.version, source) === ref.snapshot);
}

/**
 * Pedido ao Copiloto Jurídico. Partes ausentes são OMITIDAS (nunca "referente ao processo " sem número): parecer sem origem
 * identificada é pedido sem essa cláusula, sem nada presumido. M8: a origem entra pelo RÓTULO humano resolvido no tenant
 * ("Contrato nº X — Processo nº AAAA/NNNN") — nunca o id técnico do workspace de origem apresentado como número de processo.
 */
export function opinionReasoningRequest(p: { requestId?: string | null; requestType?: string | null; referenceLabel?: string | null }): string {
  const id = p.requestId?.trim();
  const type = p.requestType?.trim() || "parecer";
  const ref = p.referenceLabel?.trim();
  return `Analisar juridicamente a solicitação${id ? ` ${id}` : ""} (${type})${ref ? ` — origem: ${ref}` : ""}, com base na Lei 14.133/2021.`;
}

/**
 * INTEGRATION-FINAL-02 — ÂNCORA do apoio de IA: o objeto analisado é a versão EXATA referenciada pela solicitação (id + versão + hash
 * do snapshot; conteúdo da versão quando disponível no tenant, truncado). Sem referência, declara-se a lacuna — a IA não presume
 * objeto nem conclui: o parecer é da autoridade (procurador designado). Puro/determinístico.
 */
export function opinionReasoningAnchor(refs: ReadonlyArray<{ documentId: string; version: number; snapshot: string; title?: string; excerpt?: string | null }>): string {
  if (refs.length === 0) {
    return "Objeto da análise: NÃO há documento referenciado na solicitação (pedido sem versão exata). Declare essa lacuna; não presuma o documento nem emita conclusão — apresente apenas questões jurídicas a verificar, como minuta de apoio.";
  }
  const lines = refs.map((r, i) => [
    `Documento ${i + 1}: ${r.title?.trim() || r.documentId} — id ${r.documentId}, versão ${r.version}, snapshot ${r.snapshot}.`,
    r.excerpt ? `Conteúdo da versão (trecho): ${r.excerpt}` : "Conteúdo desta versão não disponível ao apoio: declare a limitação.",
  ].join("\n"));
  return [
    "Analise EXCLUSIVAMENTE a(s) versão(ões) exata(s) abaixo; se o documento tiver sido emitido de novo, esta análise não se aplica à versão nova.",
    ...lines,
    "\"[contato]\" e \"[cpf]\" são dados pessoais omitidos do apoio: não tente reconstituí-los nem trate a omissão como falha do documento.",
    "O apoio é minuta para o procurador: não conclua, não decida e não afirme revisão ou assinatura humana.",
  ].join("\n");
}

/**
 * Carrega o Reasoning & Explainability (apoio à decisão) via Copiloto Jurídico —
 * Cognitive Kernel (RAG/Retrieval → LLM), SEMPRE pela porta (kernelAccessService).
 * Separado de `loadWorkspaceContext` porque é APOIO, não pré-condição para o
 * trabalho humano: assim o round-trip de IA não bloqueia a abertura do workspace.
 * Preserva fronteira do Kernel, correlationId, tenant e proveniência da execução.
 */
export async function loadWorkspaceReasoning(params: {
  workspaceId: string;
  organizationId: number;
  correlationId: string;
  /** Ator humano que acionou o apoio (proveniência da execução cognitiva). */
  actorUserId?: number;
  invoke?: (prompt: string) => Promise<string>;
}): Promise<LegalOpinionReasoningBundle> {
  const ws = await getLegalOpinionWorkspace(params.workspaceId, params.organizationId);
  const requestId = ws?.requestId ?? "";

  // Reasoning/explainability via Copiloto Jurídico (Kernel, sempre via porta).
  assertKernelAccess(DOMAIN, "institutional_rag");
  assertKernelAccess(DOMAIN, "copilot_infrastructure");
  assertKernelAccess(DOMAIN, "explainability");
  const reference = await resolveOpinionReference(params.organizationId, requestId, ws?.referenceProcessId);
  // Âncora: a versão EXATA referenciada pela solicitação (tenant-scoped); conteúdo só se o documento oficial for do próprio órgão.
  // SEC-PARECER-AI-PII-01 — título e trecho seguem com CPF, e-mail e telefone omitidos; o texto bruto não sai daqui para a IA.
  const refs = requestId ? await listDocumentReferences(requestId, params.organizationId) : [];
  const anchored = await Promise.all(refs.slice(0, 5).map(async (r) => {
    const doc = await getOfficialDocument(r.documentId, params.organizationId).catch(() => null);
    return opinionSupportReference(r, doc);
  }));
  const orchestration = await orchestrateMultiCopilot({
    organizationId: params.organizationId,
    request: opinionReasoningRequest({ requestId, requestType: ws?.requestType, referenceLabel: reference.label }),
    copilotTypes: ["juridico"],
    correlationId: params.correlationId,
    instructions: opinionReasoningAnchor(anchored),
    actorUserId: params.actorUserId,
    invoke: params.invoke,
  });

  return {
    reasoning: {
      summary: orchestration.consolidated.summary,
      inferences: orchestration.consolidated.legalBasis,
    },
    explainability: orchestration.consolidated.suggestions.join(" · "),
    risks: orchestration.consolidated.legalBasis.slice(0, 3),
    recommendations: orchestration.consolidated.suggestions,
    analysis: orchestration.consolidated.analysis,
  };
}

/**
 * Cria o rascunho do parecer e move o workspace para DRAFT.
 *
 * R3 / PR-06 (SEM-006) — CREATE ≠ RESET. Antes, o rascunho era gravado por upsert (id = hash(org, workspace, tipo))
 * ANTES de validar a etapa: uma nova "criação" sobre parecer ASSINADO o regravava como rascunho v1 não assinado, com
 * texto novo, e só depois `transitionLegalStage` lançava SIGNED→DRAFT. Agora:
 *  1. workspace com parecer assinado ⇒ CONFLICT `LEGAL_OPINION_ALREADY_SIGNED`; com parecer não assinado ⇒ CONFLICT
 *     `LEGAL_OPINION_ALREADY_EXISTS`, salvo retry idempotente da MESMA criação (mesmo ator + mesmo tipo + mesmo
 *     payload normalizado, parecer ainda rascunho v1), que CONVERGE devolvendo o existente SEM escrita alguma;
 *  2. a etapa é validada ANTES de qualquer escrita (`LEGAL_OPINION_STAGE_INVALID`);
 *  3. a criação é INSERT-only sob lock do workspace (`claimNewLegalOpinionDraft`) — nunca upsert;
 *  4. só o vencedor do INSERT gera documento oficial, move a etapa e registra histórico.
 */
export async function createOpinionDraft(params: {
  workspaceId: string;
  organizationId: number;
  author: number;
  opinionType: LegalOpinionType;
  report?: string;
  foundation?: string;
  conclusion?: string;
  conclusionType?: LegalOpinionConclusion | null;
  recommendations?: string[];
  reservations?: string[];
  attachments?: string[];
  correlationId: string;
}): Promise<{ workspace: LegalOpinionWorkspace; draft: LegalOpinionDraft }> {
  const ws = await getLegalOpinionWorkspace(params.workspaceId, params.organizationId);
  if (!ws) throw new Error("Workspace de parecer não encontrado.");

  const candidate = createLegalOpinionDraft({
    organizationId: params.organizationId, workspaceId: ws.id, requestId: ws.requestId,
    opinionType: params.opinionType, author: params.author, report: params.report, foundation: params.foundation,
    conclusion: params.conclusion, conclusionType: params.conclusionType, recommendations: params.recommendations,
    reservations: params.reservations, attachments: params.attachments, correlationId: params.correlationId,
  });

  /** Converge (retry exato) ou recusa — NUNCA escreve. */
  const resolveExisting = (existing: LegalOpinionDraft[]): { workspace: LegalOpinionWorkspace; draft: LegalOpinionDraft } => {
    const decision = decideLegalOpinionDraftCreate(existing, candidate);
    if (decision.kind === "converge") {
      log.info("create_opinion_draft_replayed", { organizationId: ws.organizationId, workspaceId: ws.id, draftId: decision.draft.id, actorUserId: params.author, correlationId: params.correlationId });
      return { workspace: ws, draft: decision.draft };
    }
    if (decision.kind === "conflict") {
      const message = decision.reason === LEGAL_OPINION_ALREADY_EXISTS ? LEGAL_OPINION_ALREADY_EXISTS_MESSAGE : LEGAL_OPINION_ALREADY_SIGNED_MESSAGE;
      throw opinionConflict(message, decision.reason, ws, params.author, params.correlationId);
    }
    throw new Error("Estado inesperado na criação do parecer."); // "create" nunca chega aqui (há existentes)
  };

  // 1) Parecer já existente (leitura) — converge/recusa sem tocar em nada.
  const existingBefore = await listLegalOpinionDraftsByWorkspace(ws.id, params.organizationId);
  if (existingBefore.length > 0) return resolveExisting(existingBefore);

  // 2) Etapa validada ANTES de qualquer escrita.
  if (ws.currentStage !== "DRAFT" && !canLegalTransition(ws.currentStage, "DRAFT")) {
    throw opinionConflict(legalOpinionStageInvalidMessage(ws.currentStage), LEGAL_OPINION_STAGE_INVALID, ws, params.author, params.correlationId);
  }
  const moved = ws.currentStage === "DRAFT" ? ws : transitionLegalStage(ws, "DRAFT");

  // 3) Criação INSERT-only sob lock do workspace (rascunho + versão v1 na mesma transação).
  const claim = await claimNewLegalOpinionDraft(candidate, {
    contentHash: draftContentHash(candidate),
    snapshot: draftVersionSnapshot(candidate),
    author: params.author, correlationId: params.correlationId,
  });
  if (claim?.status === "workspace_missing") throw new Error("Workspace de parecer não encontrado.");
  if (claim?.status === "exists") return resolveExisting(claim.drafts); // perdeu a corrida: converge ou CONFLICT
  const draft = candidate;

  // RC-3 — parecer oficial pelo pipeline ÚNICO (Document Engine). Só o vencedor da criação chega aqui.
  await generateOfficialDocument({
    organizationId: params.organizationId, businessDomain: "parecer_juridico",
    documentType: params.opinionType === "LEGAL_OPINION_FINAL" ? "parecer_final" : "parecer_inicial",
    origin: ws.id, title: await opinionDocumentTitle(ws),
    content: `# Parecer Jurídico\n\n## Relatório\n${draft.report}\n\n## Fundamentação\n${draft.foundation}\n\n## Conclusão\n${draft.conclusion}`,
    author: String(params.author), correlationId: params.correlationId,
    metadata: { opinionType: params.opinionType, conclusionType: draft.conclusionType },
  });

  await updateLegalOpinionWorkspaceStage(moved.id, moved.organizationId, moved.currentStage, moved.status, moved.assignedLawyer, moved.updatedAt);
  await recordHistory(moved, "draft_created", String(params.author), `Parecer (${params.opinionType}) em elaboração.`, draft.id);
  return { workspace: moved, draft };
}

/** Atualiza o conteúdo do parecer (editável), gerando nova versão. */
export async function updateOpinionDraft(params: {
  workspaceId: string;
  organizationId: number;
  author: number;
  patch: Partial<Pick<LegalOpinionDraft, "report" | "foundation" | "conclusion" | "conclusionType" | "recommendations" | "reservations" | "attachments">>;
  correlationId: string;
  /** R5 / PR-10 — versão vista pelo editor; diferente da atual ⇒ CONFLICT (nada gravado). */
  expectedVersion?: number;
}): Promise<{ draft: LegalOpinionDraft; changed: boolean }> {
  const ws = await getLegalOpinionWorkspace(params.workspaceId, params.organizationId);
  if (!ws) throw new Error("Workspace de parecer não encontrado.");
  const current = await getLegalOpinionDraftByWorkspace(params.workspaceId, params.organizationId);
  if (!current) throw new Error("Parecer ainda não iniciado.");

  if (current.signed) {
    throw new TRPCError({ code: "CONFLICT", message: LEGAL_OPINION_ALREADY_SIGNED_MESSAGE });
  }
  if (ws.currentStage === "ARCHIVED" || ws.currentStage === "RETURNED" || ws.currentStage === "SIGNED") {
    throw new TRPCError({ code: "CONFLICT", message: `O trabalho de parecer não está em elaboração (etapa ${ws.currentStage}); edição recusada (${LEGAL_OPINION_WORKSPACE_CLOSED}).` });
  }
  if (params.expectedVersion !== undefined && params.expectedVersion !== current.version) {
    throw new TRPCError({ code: "CONFLICT", message: `O parecer foi alterado por outra pessoa (versão atual ${current.version}); recarregue antes de salvar. Nada foi gravado (${LEGAL_OPINION_STALE_VERSION}).` });
  }
  // R5 / PR-10 (SEM-019): salvar vazio não apaga — campos em branco e sem mudança são descartados; patch vazio ⇒ no-op.
  const effective = effectiveOpinionPatch(current, params.patch);
  if (Object.keys(effective).length === 0) return { draft: current, changed: false };
  const updated = updateLegalOpinionDraft(current, effective);
  // Persistência: UPDATE só de parecer NÃO assinado, com CAS na versão lida (nunca upsert).
  const saved = await updateUnsignedLegalOpinionDraft(updated, current.version);
  if (saved === false) {
    throw new TRPCError({ code: "CONFLICT", message: "O parecer foi alterado ou assinado por outra operação; recarregue antes de salvar." });
  }
  await insertLegalOpinionVersion({
    organizationId: params.organizationId, draftId: updated.id, workspaceId: ws.id, version: updated.version,
    contentHash: draftContentHash(updated), snapshot: draftVersionSnapshot(updated),
    author: params.author, correlationId: params.correlationId,
  });
  await recordHistory(ws, "draft_updated", String(params.author), `Parecer atualizado (v${updated.version}).`, updated.id);
  return { draft: updated, changed: true };
}

/**
 * Assina o parecer (apenas MANUAL nesta fase) e move o workspace para SIGNED.
 * Assinatura ICP-Brasil/GOV.BR/A1 têm arquitetura preparada mas não implementada.
 */
/** Tipo documental oficial derivado do tipo do parecer. */
function parecerDocumentType(opinionType: LegalOpinionType): "parecer_final" | "parecer_inicial" {
  return opinionType === "LEGAL_OPINION_FINAL" ? "parecer_final" : "parecer_inicial";
}

/** Conteúdo OFICIAL do parecer (representação canônica única — usada na materialização e na convergência). */
function buildSignedParecerContent(draft: LegalOpinionDraft): string {
  return `# Parecer Jurídico\n\n## Relatório\n${draft.report}\n\n## Fundamentação\n${draft.foundation}\n\n## Conclusão\n${draft.conclusion}`;
}

/** Caminha o workspace até SIGNED por transições válidas (idempotente se já em SIGNED). */
async function moveWorkspaceToSigned(ws: LegalOpinionWorkspace): Promise<LegalOpinionWorkspace> {
  let moved = ws;
  if (moved.currentStage === "DRAFT") {
    moved = transitionLegalStage(moved, "REVIEW");
    await updateLegalOpinionWorkspaceStage(moved.id, moved.organizationId, moved.currentStage, moved.status, moved.assignedLawyer, moved.updatedAt);
  }
  if (moved.currentStage === "REVIEW") {
    moved = transitionLegalStage(moved, "SIGNED");
    await updateLegalOpinionWorkspaceStage(moved.id, moved.organizationId, moved.currentStage, moved.status, moved.assignedLawyer, moved.updatedAt);
  }
  return moved;
}

/** Procura a versão OFICIAL `emitido` correspondente ao conteúdo EXATO assinado (convergência). */
async function findEmitidoForContent(
  organizationId: number, workspaceId: string, documentType: "parecer_final" | "parecer_inicial", expectedContent: string,
): Promise<boolean> {
  const lineageId = computeLineageId({ tenantId: organizationId, businessDomain: "parecer_juridico", documentType, origin: workspaceId });
  const versions = await listVersions(lineageId, organizationId);
  for (const v of versions.filter(x => x.status === "emitido")) {
    const doc = await getOfficialDocument(v.id, organizationId);
    if (doc && doc.content === expectedContent) return true;
  }
  return false;
}

/** Título do documento do parecer: origem legível quando resolvida; senão "origem não identificada" (nunca o id técnico). */
async function opinionDocumentTitle(ws: LegalOpinionWorkspace): Promise<string> {
  const ref = await resolveOpinionReference(ws.organizationId, ws.requestId, ws.referenceProcessId);
  return `Parecer — ${ref.label ?? "origem não identificada"}`;
}

/** Materializa a versão OFICIAL `emitido` do parecer assinado no Document Engine (pipeline ÚNICO). */
async function materializeSignedParecer(ws: LegalOpinionWorkspace, signed: LegalOpinionDraft, signedBy: number, correlationId: string): Promise<void> {
  // SNAPSHOT humano da assinatura no MOMENTO da emissão (identidade histórica imutável):
  // captura nome institucional e papel/função do signatário agora, para não depender de
  // lookup mutável posterior ao reconstruir quem assinou. Vira metadado da versão emitida.
  const signatureSnapshot = await buildSignatureSnapshot(ws.organizationId, signedBy, signed);
  await generateOfficialDocument({
    organizationId: ws.organizationId, businessDomain: "parecer_juridico",
    documentType: parecerDocumentType(signed.opinionType),
    origin: ws.id, title: await opinionDocumentTitle(ws),
    content: buildSignedParecerContent(signed),
    author: String(signedBy), status: "emitido", correlationId,
    metadata: {
      draftId: signed.id, draftVersion: signed.version, contentHash: draftContentHash(signed),
      signed: true, signedBy, signatureMethod: signed.signatureMethod, signedAt: signed.signedAt,
      signatureSnapshot,
      requestId: ws.requestId, referenceProcessId: ws.referenceProcessId,
      opinionType: signed.opinionType, conclusionType: signed.conclusionType,
    },
  });
}

/**
 * Snapshot institucional imutável da assinatura (congelado na emissão): identidade do
 * signatário (id + nome), papel/função disponível, método e instante. Preserva a
 * identidade histórica mesmo que nome/papel do usuário mudem depois. Degrada com campos
 * vazios sem DB — nunca falha a emissão por ausência de lookup.
 */
async function buildSignatureSnapshot(organizationId: number, signedBy: number, signed: LegalOpinionDraft): Promise<{
  signed: true; signerUserId: number; signerName: string; signerRole: string;
  signatureMethod: SignatureMethod | null; signedAt: string | null;
}> {
  const [user, membership] = await Promise.all([
    getUserById(signedBy).catch(() => undefined),
    getMembership(signedBy, organizationId).catch(() => null),
  ]);
  return {
    signed: true,
    signerUserId: signedBy,
    signerName: user?.name ?? `Usuário ${signedBy}`,
    signerRole: membership?.role ?? "",
    signatureMethod: signed.signatureMethod,
    signedAt: signed.signedAt,
  };
}

/** Tokens estáveis (C3 DOMAIN-OPERATIONAL-CLOSURE-01): o parecer só é assinado completo e com o trabalho em curso. */
export const LEGAL_OPINION_INCOMPLETE = "LEGAL_OPINION_INCOMPLETE";
export const LEGAL_OPINION_WORKSPACE_CLOSED = "LEGAL_OPINION_WORKSPACE_CLOSED";
export const LEGAL_OPINION_SELF_REQUEST = "LEGAL_OPINION_SELF_REQUEST";

/**
 * Pré-condições da PRIMEIRA assinatura: relatório, fundamentação e conclusão preenchidos e `conclusionType` definido
 * (a devolução à origem depende dele) e workspace em DRAFT/REVIEW (nunca arquivado/devolvido). Fail-closed; nada é gravado.
 */
export function assertOpinionSignable(ws: LegalOpinionWorkspace, draft: LegalOpinionDraft): void {
  if (ws.currentStage !== "DRAFT" && ws.currentStage !== "REVIEW") {
    throw new TRPCError({ code: "CONFLICT", message: `O trabalho de parecer não está em elaboração (etapa ${ws.currentStage}); assinatura recusada (${LEGAL_OPINION_WORKSPACE_CLOSED}).` });
  }
  const missing: string[] = [];
  if (!draft.report?.trim()) missing.push("relatório");
  if (!draft.foundation?.trim()) missing.push("fundamentação");
  if (!draft.conclusion?.trim()) missing.push("conclusão");
  if (!draft.conclusionType) missing.push("tipo de conclusão (favorável, desfavorável ou com ressalvas)");
  if (missing.length > 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Parecer incompleto: preencha ${missing.join(", ")} antes de assinar (${LEGAL_OPINION_INCOMPLETE}).` });
  }
}

/** Executa a lógica CONVERGENTE de assinatura (recovery por estado) — usada DENTRO da idempotência canônica. */
async function signOpinionConverge(
  ws: LegalOpinionWorkspace, draft: LegalOpinionDraft, signedBy: number, method: SignatureMethod, correlationId: string,
): Promise<{ workspace: LegalOpinionWorkspace; draft: LegalOpinionDraft }> {
  // Caminho CONVERGENTE: o draft já está assinado (retry com chave nova, ou reparo de falha parcial).
  if (draft.signed) {
    if ((draft.signedBy != null && draft.signedBy !== signedBy) || (draft.signatureMethod && draft.signatureMethod !== method)) {
      throw new TRPCError({ code: "CONFLICT", message: "Parecer já assinado com responsável/método distintos; nova assinatura recusada." });
    }
    const documentType = parecerDocumentType(draft.opinionType);
    const expectedContent = buildSignedParecerContent(draft);
    const hasEmitido = await findEmitidoForContent(ws.organizationId, ws.id, documentType, expectedContent);
    if (!hasEmitido) await materializeSignedParecer(ws, draft, signedBy, correlationId); // reparo único
    const moved = await moveWorkspaceToSigned(ws);
    return { workspace: moved, draft };
  }
  // Caminho NORMAL: primeira assinatura — só de parecer COMPLETO e de trabalho ainda em curso (P0 integridade).
  assertOpinionSignable(ws, draft);
  const origin = await getRequest(ws.requestId, ws.organizationId);
  if (origin && origin.requestedBy === signedBy) {
    throw new TRPCError({ code: "FORBIDDEN", message: `Quem solicitou o parecer não pode assiná-lo; outro responsável deve atuar (${LEGAL_OPINION_SELF_REQUEST}).` });
  }
  const signed = signLegalOpinionDraft(draft, method, signedBy);
  // Persistência: só assina o que ainda não está assinado, na versão lida (CAS) — nunca regrava um assinado.
  const saved = await updateUnsignedLegalOpinionDraft(signed, draft.version);
  if (saved === false) {
    throw new TRPCError({ code: "CONFLICT", message: "O parecer foi alterado ou assinado por outra operação; recarregue antes de assinar." });
  }
  await materializeSignedParecer(ws, signed, signedBy, correlationId); // única materialização emitido
  const moved = await moveWorkspaceToSigned(ws);
  await recordHistory(moved, "signed", String(signedBy), `Parecer assinado (${signed.signatureMethod}).`, signed.id);
  return { workspace: moved, draft: signed };
}

/**
 * Assina o parecer (boundary institucional) de forma REENTRANTE / REPLAY-SAFE.
 *
 * Idempotência CANÔNICA (`runWithIdempotency`, operation `legal_opinion.sign`): mesma key + mesmo
 * payload → replay do resultado em cache (replayed=true); mesma key + payload diferente → CONFLICT;
 * mesma key em processamento → CONFLICT; falha → key liberada para retry. O payloadHash vincula
 * workspace, org, signer, método, tipo, draftId e a versão/hash do draft alvo.
 *
 * CONVERGÊNCIA por estado (dentro da operação canônica) é o mecanismo de RECOVERY: draft já assinado
 * compatível é reusado; a versão `emitido` correspondente é reparada uma única vez se ausente; o
 * workspace converge para SIGNED; signer/método incompatível → CONFLICT. As duas camadas trabalham
 * juntas. A IA nunca assina.
 */
export async function signOpinion(params: {
  workspaceId: string;
  organizationId: number;
  signedBy: number;
  method?: SignatureMethod;
  /** Versão conferida por quem assina; diferente da atual ⇒ CONFLICT (nada assinado). */
  expectedVersion?: number;
  idempotencyKey: string;
  correlationId: string;
}): Promise<{ workspace: LegalOpinionWorkspace; draft: LegalOpinionDraft; replayed: boolean }> {
  const ws = await getLegalOpinionWorkspace(params.workspaceId, params.organizationId);
  if (!ws) throw new Error("Workspace de parecer não encontrado.");
  const draft = await getLegalOpinionDraftByWorkspace(params.workspaceId, params.organizationId);
  if (!draft) throw new Error("Não há parecer para assinar.");
  const method = params.method ?? "manual";
  // A assinatura recai sobre a versão que a pessoa leu: outra aba ou outra edição pode ter gravado uma versão diferente. A assinatura não muda a
  // versão, então o retry da mesma assinatura continua convergindo.
  if (params.expectedVersion !== undefined && params.expectedVersion !== draft.version) {
    throw new TRPCError({ code: "CONFLICT", message: `O parecer está na versão ${draft.version}, diferente da que você conferiu (${params.expectedVersion}); recarregue e confira antes de assinar. Nada foi assinado (${LEGAL_OPINION_STALE_VERSION}).` });
  }

  const payloadHash = createHash("sha256").update(JSON.stringify({
    workspaceId: ws.id, organizationId: params.organizationId, signedBy: params.signedBy,
    signatureMethod: method, opinionType: draft.opinionType,
    draftId: draft.id, draftVersion: draft.version, contentHash: draftContentHash(draft),
  })).digest("hex");

  const { result, replayed } = await runWithIdempotency(
    { key: params.idempotencyKey, userId: params.signedBy, organizationId: params.organizationId, operation: "legal_opinion.sign", payloadHash },
    () => signOpinionConverge(ws, draft, params.signedBy, method, params.correlationId),
  );
  // O responsePayload cacheado volta como string em MariaDB e como objeto em MySQL 8 — revive para
  // devolver a MESMA resposta institucional (workspace + draft) em ambos no replay.
  const revived = (typeof result === "string" ? JSON.parse(result) : result) as { workspace: LegalOpinionWorkspace; draft: LegalOpinionDraft };
  return { workspace: revived.workspace, draft: revived.draft, replayed };
}

const CONCLUSION_TO_RESPONSE: Record<LegalOpinionConclusion, "favoravel" | "desfavoravel" | "com_ressalvas"> = {
  favoravel: "favoravel",
  desfavoravel: "desfavoravel",
  com_ressalvas: "com_ressalvas",
  parcialmente_favoravel: "com_ressalvas",
};

/**
 * Devolve o parecer ao domínio de origem. Reutiliza respondRequest do Engine:
 * cria a resposta institucional, conclui e RETORNA automaticamente à origem,
 * notificando. Move o workspace para RETURNED. Exige parecer assinado.
 */
export async function returnOpinion(params: {
  workspaceId: string;
  organizationId: number;
  responder: number;
  correlationId: string;
}): Promise<{ workspace: LegalOpinionWorkspace; responseId: string }> {
  const ws = await getLegalOpinionWorkspace(params.workspaceId, params.organizationId);
  if (!ws) throw new Error("Workspace de parecer não encontrado.");
  const draft = await getLegalOpinionDraftByWorkspace(params.workspaceId, params.organizationId);
  if (!draft) throw new Error("Não há parecer para devolver.");
  if (!draft.signed) throw new Error("O parecer precisa estar assinado antes da devolução.");

  const responseStatus = draft.conclusionType ? CONCLUSION_TO_RESPONSE[draft.conclusionType] : "concluido";
  const returned = transitionLegalStage(ws, "RETURNED"); // valida a etapa ANTES de qualquer escrita
  // Convergência (NEW-007): falha entre a devolução no Engine e o espelho no workspace deixava a solicitação RETURNED e o
  // workspace SIGNED; o retry quebrava no Engine e o parecer ficava NOT_GOVERNED para sempre. Se o Engine já devolveu a
  // resposta "parecer" DESTE procurador, só falta espelhar o workspace — sem regravar a resposta.
  const [request, existing] = await Promise.all([
    getRequest(ws.requestId, params.organizationId), getResponseForRequest(ws.requestId, params.organizationId),
  ]);
  const alreadyReturned = request?.status === "RETURNED" && existing?.responseType === "parecer" && existing.responder === params.responder;
  const responseId = alreadyReturned ? existing.id : (await respondRequest({
    id: ws.requestId, organizationId: params.organizationId, responder: params.responder,
    responseType: "parecer", responseStatus,
    comments: draft.conclusion || draft.report, attachedDocuments: [...draft.attachments],
    correlationId: params.correlationId, authority: "legal_opinion_workspace",
  })).responseId;

  await updateLegalOpinionWorkspaceStage(returned.id, returned.organizationId, returned.currentStage, returned.status, returned.assignedLawyer, returned.updatedAt);
  await recordHistory(returned, "returned", String(params.responder), `Parecer devolvido automaticamente ao domínio ${ws.sourceDomain}.`, responseId);
  return { workspace: returned, responseId };
}

export async function archiveWorkspace(params: {
  workspaceId: string;
  organizationId: number;
  userId: number;
}): Promise<LegalOpinionWorkspace> {
  const ws = await getLegalOpinionWorkspace(params.workspaceId, params.organizationId);
  if (!ws) throw new Error("Workspace de parecer não encontrado.");
  // Parecer ASSINADO e ainda não devolvido não é arquivável: arquivar deixaria o parecer oficial sem retorno à origem.
  const draftNow = await getLegalOpinionDraftByWorkspace(params.workspaceId, params.organizationId);
  if (ws.currentStage === "SIGNED" || (draftNow?.signed && ws.currentStage !== "RETURNED")) {
    throw new TRPCError({ code: "CONFLICT", message: `Parecer assinado precisa ser devolvido à origem antes de arquivar (${LEGAL_OPINION_WORKSPACE_CLOSED}).` });
  }
  const archived = transitionLegalStage(ws, "ARCHIVED");
  // Fecha também a solicitação institucional (não devolvida): sai da Caixa do procurador e a origem passa a ver "arquivada".
  const request = await getRequest(ws.requestId, params.organizationId);
  if (request && request.status !== "RETURNED" && request.status !== "ARCHIVED" && canRequestTransition(request.status, "ARCHIVED")) {
    await archiveRequest(ws.requestId, params.organizationId, params.userId, "legal_opinion_workspace");
  }
  await updateLegalOpinionWorkspaceStage(archived.id, archived.organizationId, archived.currentStage, archived.status, archived.assignedLawyer, archived.updatedAt);
  await recordHistory(archived, "archived", String(params.userId), "Parecer arquivado.");
  return archived;
}
