/**
 * INTEGRATION-FINAL-02 — Parecer jurídico do PROCESSO LICITATÓRIO (e, sem origem, AVULSO) pelo Institutional Request Engine.
 *
 * Reutiliza integralmente o fluxo governado (solicitação → caixa do procurador designado → recepção/assinatura/devolução) e o mesmo
 * padrão de vínculo do contrato/aditivo: o SERVIDOR resolve o documento determinante (emissão oficial vigente no ledger
 * `official_document_promotions`: id + versão + hash do conteúdo) e grava a referência documental; o cliente nunca informa documento,
 * versão nem hash. Nada é decidido aqui: o parecer é elaborado e assinado pelo procurador designado (NEW-007); esta camada só PEDE e LÊ.
 * Não há parecer automático, aprovação nem licença exigida de parecer externo já registrado (rota separada, não gated).
 */
import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { requestInstitutionalReview, readLegalOpinionForConsumer, type LegalOpinionIdentity } from "./institutionalRequestService";
import { getProcess, recordProcessEvent } from "../db/procurement";
import { getLatestOfficialPromotion } from "../db/officialDocumentPromotions";
import { getOfficialDocument } from "../db/officialDocuments";
import { getRequest, listLegalOpinionRequestsForOrigin, listRequestsByReferenceDocument } from "../db/institutionalRequests";
import { createInstitutionalRequest } from "../domain/institutionalRequest";
import { ACTIVE_REQUEST_STATUSES } from "../domain/directLegalOpinionTracking";
import {
  PROCESS_OPINION_DOCUMENT_KINDS, PROCESS_OPINION_DOCUMENT_LABELS, PROCESS_OPINION_BINDING_LABELS, STANDALONE_OPINION_REFERENCE_PREFIX, PROCESS_OPINION_DOCUMENT_NOT_EMITTED, PROCESS_OPINION_ORIGIN_DOMAIN,
  assessProcessOpinionBinding, processDocumentSnapshotSource, type ProcessOpinionBinding, type ProcessOpinionDocumentKind,
} from "../domain/processLegalOpinion";

type OpinionType = "LEGAL_OPINION_INITIAL" | "LEGAL_OPINION_FINAL";

/** Solicita o parecer sobre a emissão oficial VIGENTE do documento determinante (idempotente por documento: pedido ativo ⇒ o mesmo). */
export async function requestProcessLegalOpinion(params: {
  organizationId: number; processId: string; determinantKind: ProcessOpinionDocumentKind; requestType: OpinionType;
  requestedBy: number; purpose?: string; correlationId: string;
}): Promise<{ requestId: string; replayed: boolean; document: { kind: ProcessOpinionDocumentKind; officialDocumentId: string; version: number } }> {
  const process = await getProcess(params.processId, params.organizationId);
  if (!process) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado neste órgão." });
  const emission = await getLatestOfficialPromotion(params.organizationId, params.processId, params.determinantKind);
  if (!emission) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${PROCESS_OPINION_DOCUMENT_NOT_EMITTED}: emita a versão oficial do documento (${PROCESS_OPINION_DOCUMENT_LABELS[params.determinantKind]}) antes de pedir o parecer — o parecer examina uma versão exata.` });
  }
  const doc = { kind: params.determinantKind, officialDocumentId: emission.officialDocumentId, version: emission.version };
  // Idempotência POR DOCUMENTO EMITIDO: cliques repetidos/respostas perdidas convergem para o pedido ativo; a emissão nova abre ciclo novo.
  const existing = await listRequestsByReferenceDocument(params.organizationId, PROCESS_OPINION_ORIGIN_DOMAIN, params.processId, emission.officialDocumentId);
  const active = existing.find((r) => r.destinationDomain === "parecer_juridico" && ACTIVE_REQUEST_STATUSES.has(r.status));
  if (active) return { requestId: active.id, replayed: true, document: doc };

  const label = PROCESS_OPINION_DOCUMENT_LABELS[params.determinantKind];
  const description = [
    `Análise jurídica do ${label} do processo nº ${process.processNumber} — versão emitida ${emission.version}.`,
    `Objeto: ${process.object}.`,
    params.purpose?.trim() ? `Finalidade/observações do solicitante: ${params.purpose.trim().slice(0, 2000)}` : "",
  ].filter(Boolean).join("\n");
  const result = await requestInstitutionalReview({
    organizationId: params.organizationId, sourceDomain: "processo_licitatorio", destinationDomain: "parecer_juridico",
    requestType: params.requestType, referenceProcessId: params.processId, referenceDocumentId: emission.officialDocumentId,
    title: `Parecer — ${label} do processo ${process.processNumber} (v${emission.version})`, description, priority: "alta", requestedBy: params.requestedBy,
    documents: [{
      documentId: emission.officialDocumentId, version: emission.version, title: `${label} — versão emitida ${emission.version}`,
      snapshotSource: processDocumentSnapshotSource(params.determinantKind, emission.contentHash),
    }],
    correlationId: `proc-legal:${emission.officialDocumentId}:${existing.length + 1}`.slice(0, 64),
  });
  await recordProcessEvent({
    organizationId: params.organizationId, processId: params.processId, eventType: "change", actor: String(params.requestedBy),
    summary: `Parecer jurídico solicitado (${params.requestType}) sobre o ${label} — versão emitida ${emission.version}.`, refId: result.request.id,
    correlationId: params.correlationId,
  });
  return { requestId: result.request.id, replayed: false, document: doc };
}

export interface ProcessOpinionRow {
  requestId: string; status: string; requestType: string; requestedAt: string;
  kind: ProcessOpinionDocumentKind | null; documentVersion: number | null;
  binding: ProcessOpinionBinding; bindingLabel: string;
  /** Parecer governado (assinado pelo procurador designado) disponível? */
  governed: boolean; conclusion: string | null; opinion: LegalOpinionIdentity | null;
  /** Satisfaz o requisito: parecer governado sobre a versão VIGENTE do documento. */
  current: boolean;
}

/**
 * Acompanhamento dos pareceres do processo: cada pedido com o documento/versão examinados e a correspondência com a emissão VIGENTE
 * (referência obsoleta é preservada e sinalizada, nunca apagada). Somente leitura, escopo do tenant.
 */
export async function getProcessLegalOpinionTracking(params: { organizationId: number; processId: string }): Promise<{
  determinants: Array<{ kind: ProcessOpinionDocumentKind; label: string; officialDocumentId: string; version: number; emittedAt: string }>;
  requests: ProcessOpinionRow[];
}> {
  const process = await getProcess(params.processId, params.organizationId);
  if (!process) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado neste órgão." });
  const latest = new Map<ProcessOpinionDocumentKind, NonNullable<Awaited<ReturnType<typeof getLatestOfficialPromotion>>>>();
  for (const kind of PROCESS_OPINION_DOCUMENT_KINDS) {
    const p = await getLatestOfficialPromotion(params.organizationId, params.processId, kind);
    if (p) latest.set(kind, p);
  }
  const determinants = [...latest.entries()].map(([kind, p]) => ({ kind, label: PROCESS_OPINION_DOCUMENT_LABELS[kind], officialDocumentId: p.officialDocumentId, version: p.version, emittedAt: p.createdAt }));
  const requests = await listLegalOpinionRequestsForOrigin(params.organizationId, PROCESS_OPINION_ORIGIN_DOMAIN, params.processId);
  const rows: ProcessOpinionRow[] = [];
  for (const r of requests) {
    const read = await readLegalOpinionForConsumer(r.id, params.organizationId, PROCESS_OPINION_ORIGIN_DOMAIN);
    const governed = read.legalOpinion.status === "GOVERNED_LEGAL_OPINION" && !!read.response;
    const refs = read.documents.map((d) => ({ documentId: d.documentId, version: d.version, snapshot: d.snapshot }));
    let kind: ProcessOpinionDocumentKind | null = null;
    let binding: ProcessOpinionBinding = "sem_vinculo";
    if (refs.length === 1) {
      // O tipo do documento examinado vem do próprio registro oficial referenciado (id do servidor, escopo do tenant).
      const doc = await getOfficialDocument(refs[0].documentId, params.organizationId);
      const k = doc?.documentType as ProcessOpinionDocumentKind | undefined;
      if (k && (PROCESS_OPINION_DOCUMENT_KINDS as readonly string[]).includes(k) && doc?.origin === params.processId) {
        kind = k;
        const cur = latest.get(k);
        if (cur) binding = assessProcessOpinionBinding(refs, k, { officialDocumentId: cur.officialDocumentId, version: cur.version, contentHash: cur.contentHash });
      }
    }
    const conclusion = governed ? (read.response?.responseStatus ?? null) : null;
    rows.push({
      requestId: r.id, status: r.status, requestType: r.requestType, requestedAt: r.createdAt, kind, documentVersion: refs.length === 1 ? refs[0].version : null,
      binding, bindingLabel: PROCESS_OPINION_BINDING_LABELS[binding],
      governed, conclusion, opinion: governed ? read.opinion : null, current: governed && binding === "corresponde",
    });
  }
  return { determinants, requests: rows };
}

/**
 * Pedido de parecer AVULSO: sem processo/contrato de origem. A origem é apenas DECLARADA (texto livre do solicitante, "não verificada") e
 * vai na descrição; nada é referenciado, nenhum documento é anexado e nenhum vínculo é presumido. A resposta segue o fluxo governado.
 */
export async function requestStandaloneLegalOpinion(params: {
  organizationId: number; title: string; question: string; declaredOrigin?: string; requestType: OpinionType; requestedBy: number; correlationId: string;
}): Promise<{ requestId: string }> {
  const title = params.title.trim(); const question = params.question.trim(); const origin = params.declaredOrigin?.trim() ?? "";
  if (title.length < 3 || question.length < 10) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o título e a questão jurídica a analisar." });
  // Identidade determinística por (órgão, solicitante, título, questão): reenvio da mesma pergunta converge para o mesmo pedido.
  const key = createHash("sha256").update(`standalone-opinion:${params.organizationId}:${params.requestedBy}:${title}:${question}:${origin}`).digest("hex").slice(0, 24);
  const description = [
    `Questão a analisar: ${question.slice(0, 4000)}`,
    origin ? `Origem declarada pelo solicitante (não verificada pelo sistema): ${origin.slice(0, 500)}` : "Origem: não informada — pedido avulso, sem processo ou contrato vinculado.",
  ].join("\n");
  const correlationId = `standalone-legal:${key}`.slice(0, 64);
  const referenceProcessId = `${STANDALONE_OPINION_REFERENCE_PREFIX}${key.slice(0, 8)}`;
  // Reenvio da MESMA pergunta converge para o pedido já registrado — inclusive depois de recebido/respondido/assinado: o upsert da solicitação
  // (mesma identidade) o faria voltar a PENDING e zeraria o procurador designado. Nunca reabre, nunca reatribui.
  const preview = createInstitutionalRequest({
    organizationId: params.organizationId, sourceDomain: "gestao_departamento", destinationDomain: "parecer_juridico", requestType: params.requestType,
    referenceProcessId, title: "x", requestedBy: params.requestedBy, correlationId,
  });
  if (await getRequest(preview.id, params.organizationId)) return { requestId: preview.id };
  const result = await requestInstitutionalReview({
    organizationId: params.organizationId, sourceDomain: "gestao_departamento", destinationDomain: "parecer_juridico", requestType: params.requestType,
    referenceProcessId, title: `Parecer avulso — ${title.slice(0, 200)}`, description, priority: "media",
    requestedBy: params.requestedBy, correlationId,
  });
  return { requestId: result.request.id };
}
