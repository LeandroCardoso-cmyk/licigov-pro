/**
 * FASE 5 — Contratos: Instrumentos (Aditivos, Apostilamentos, Ocorrências, Minutas)
 *
 * Agregados que representam os instrumentos contratuais e os documentos gerados.
 * Documentos por REFERÊNCIA (nunca duplicados). Determinísticos, multi-tenant.
 */

import { createHash } from "crypto";

// ─── Aditivo (Addendum) ───────────────────────────────────────────────────────

export type AddendumType = "prazo" | "valor" | "quantitativo" | "qualitativo";
export type AddendumStatus = "solicitado" | "justificado" | "minuta" | "aguardando_parecer" | "finalizado";

/** SPRINT 5.3.1 — Origem da Solicitação do aditivo (registro obrigatório). */
export type AddendumRequestOrigin =
  | "contract_workspace"
  | "institutional_request"
  | "documento_externo"
  | "solicitacao_manual";

export const ADDENDUM_REQUEST_ORIGINS: readonly AddendumRequestOrigin[] = [
  "contract_workspace", "institutional_request", "documento_externo", "solicitacao_manual",
];

export interface ContractAddendum {
  readonly id: string;
  readonly organizationId: number;
  readonly contractId: string;
  readonly addendumType: AddendumType;
  readonly sequence: number;
  readonly justification: string;
  readonly newValue: number;
  readonly newTerm: string;
  readonly status: AddendumStatus;
  /** Origem da solicitação do aditivo — sempre registrada. */
  readonly requestOrigin: AddendumRequestOrigin;
  readonly documentReference: string;
  readonly legalOpinionRequestId: string;
  readonly correlationId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export function createContractAddendum(params: {
  organizationId: number;
  contractId: string;
  addendumType: AddendumType;
  sequence: number;
  justification?: string;
  newValue?: number;
  newTerm?: string;
  requestOrigin?: AddendumRequestOrigin;
  correlationId: string;
  createdAt?: string;
  /** SEM084-B — id derivado da chave de idempotência do comando (ver `instrumentIdForCommand`); ausente ⇒ id por sequência. */
  id?: string;
}): ContractAddendum {
  const id = params.id ?? createHash("sha256")
    .update(`add:${params.organizationId}:${params.contractId}:${params.sequence}`)
    .digest("hex").slice(0, 20);
  const ts = params.createdAt ?? new Date().toISOString();
  return {
    id, organizationId: params.organizationId, contractId: params.contractId, addendumType: params.addendumType,
    sequence: params.sequence, justification: params.justification ?? "", newValue: params.newValue ?? 0,
    newTerm: params.newTerm ?? "", status: params.justification ? "justificado" : "solicitado",
    requestOrigin: params.requestOrigin ?? "contract_workspace",
    documentReference: "", legalOpinionRequestId: "", correlationId: params.correlationId, createdAt: ts, updatedAt: ts,
  };
}

const ADDENDUM_TRANSITIONS: Record<AddendumStatus, AddendumStatus[]> = {
  solicitado: ["justificado"],
  justificado: ["minuta"],
  minuta: ["aguardando_parecer", "finalizado"],
  aguardando_parecer: ["finalizado"],
  finalizado: [],
};

export function advanceAddendum(a: ContractAddendum, to: AddendumStatus, at?: string): ContractAddendum {
  if (!ADDENDUM_TRANSITIONS[a.status].includes(to)) {
    throw new Error(`Transição de aditivo inválida: ${a.status} → ${to}`);
  }
  return { ...a, status: to, updatedAt: at ?? new Date().toISOString() };
}

// ─── Apostilamento (Apostille) ────────────────────────────────────────────────

export type ApostilleKind = "reajuste" | "gestor" | "fiscal" | "legal";

export interface ContractApostille {
  readonly id: string;
  readonly organizationId: number;
  readonly contractId: string;
  readonly kind: ApostilleKind;
  readonly sequence: number;
  readonly description: string;
  readonly newValue: number;
  readonly newManager: string;
  readonly newInspector: string;
  readonly documentReference: string;
  readonly correlationId: string;
  readonly createdAt: string;
}

export function createContractApostille(params: {
  organizationId: number;
  contractId: string;
  kind: ApostilleKind;
  sequence: number;
  description?: string;
  newValue?: number;
  newManager?: string;
  newInspector?: string;
  correlationId: string;
  createdAt?: string;
  /** SEM084-B — id derivado da chave de idempotência do comando (ver `instrumentIdForCommand`); ausente ⇒ id por sequência. */
  id?: string;
}): ContractApostille {
  const id = params.id ?? createHash("sha256")
    .update(`apo:${params.organizationId}:${params.contractId}:${params.sequence}`)
    .digest("hex").slice(0, 20);
  return {
    id, organizationId: params.organizationId, contractId: params.contractId, kind: params.kind, sequence: params.sequence,
    description: params.description ?? "", newValue: params.newValue ?? 0, newManager: params.newManager ?? "",
    newInspector: params.newInspector ?? "", documentReference: "", correlationId: params.correlationId,
    createdAt: params.createdAt ?? new Date().toISOString(),
  };
}

/**
 * SEM084-B — IDENTIDADE do instrumento criado por um comando com chave de idempotência: derivada de (órgão, contrato,
 * ator, chave), nunca do texto/número do instrumento. A mesma tentativa lógica (mesma chave) converge para o MESMO
 * instrumento — a PRIMARY KEY impede um segundo, inclusive depois de esgotados os retries do documento. Prefixos
 * disjuntos dos ids por sequência ("add:"/"apo:"), então os dois espaços nunca colidem. Outro órgão ⇒ outro id.
 */
export function instrumentIdForCommand(kind: "aditivo" | "apostilamento", p: { organizationId: number; contractId: string; actorUserId: number; idempotencyKey: string }): string {
  const prefix = kind === "aditivo" ? "add-cmd" : "apo-cmd";
  return createHash("sha256")
    .update(`${prefix}:${p.organizationId}:${p.contractId}:${p.actorUserId}:${p.idempotencyKey}`)
    .digest("hex").slice(0, 20);
}

// ─── Ocorrência (registro simples — sem workflow complexo) ────────────────────

export interface ContractOccurrence {
  readonly id: string;
  readonly organizationId: number;
  readonly contractId: string;
  readonly description: string;
  readonly occurredOn: string;
  readonly attachments: readonly string[];
  readonly notes: string;
  readonly correlationId: string;
  readonly createdAt: string;
}

export function createContractOccurrence(params: {
  organizationId: number;
  contractId: string;
  description: string;
  occurredOn?: string;
  attachments?: string[];
  notes?: string;
  index?: number;
  correlationId: string;
  createdAt?: string;
}): ContractOccurrence {
  const id = createHash("sha256")
    .update(`occ:${params.organizationId}:${params.contractId}:${params.index ?? 0}:${params.description}`)
    .digest("hex").slice(0, 20);
  const ts = params.createdAt ?? new Date().toISOString();
  return {
    id, organizationId: params.organizationId, contractId: params.contractId, description: params.description,
    occurredOn: params.occurredOn ?? ts, attachments: params.attachments ?? [], notes: params.notes ?? "",
    correlationId: params.correlationId, createdAt: ts,
  };
}

// ─── Documento gerado (minuta) — por referência, nunca duplicado ──────────────

export type ContractDocumentKind = "contrato" | "aditivo" | "apostilamento" | "rescisao" | "anexo";

/**
 * SPRINT 5.3.1 — Metadados institucionais de uma minuta (auditáveis). Registram
 * a proveniência completa da geração: origem da cláusula, template, base legal,
 * copilotos, recomendações, confiança e explicabilidade.
 */
export interface MinutaMetadata {
  readonly clauseOrigin: string;
  readonly template: string;
  readonly templateVersion: string;
  readonly legalBasis: readonly string[];
  readonly copilots: readonly string[];
  readonly appliedRecommendations: readonly string[];
  /**
   * Prompt 12 (GOV-018) — estado da análise dos copilotos na geração (`@shared/copilotAnalysis`). `null` em minutas
   * antigas, que traziam um percentual de "confiança" sintético (campo legado `confidence`, mantido só para leitura do
   * histórico — não é exibido nem gravado em novas minutas).
   */
  readonly analysisState: string | null;
  readonly evidenceCoverage?: { readonly normative: number; readonly institutional: number };
  /** @deprecated legado (pré-Prompt 12): média de relevâncias sobre evidências fixas — não é confiança. */
  readonly confidence?: number;
  readonly reasoning: string;
  readonly explainability: string;
  readonly provenance: string;
  /**
   * COGNITIVE-DOCUMENT-FIDELITY-01 — minuta de contrato redigida pelo copiloto redator: nº de cláusulas, pendências
   * declaradas, marcações de saneamento ([REVISAR]/referência removida) e divergências entre copilotos. Ausente nas
   * demais minutas e nas anteriores.
   */
  readonly draft?: {
    readonly clauseCount: number;
    readonly pendingFacts: readonly string[];
    readonly sanitizedMarks: number;
    readonly copilotConflicts: readonly string[];
  };
}

export function createMinutaMetadata(params: Partial<MinutaMetadata>): MinutaMetadata {
  return {
    clauseOrigin: params.clauseOrigin ?? "template_institucional",
    template: params.template ?? "padrao",
    templateVersion: params.templateVersion ?? "1.0",
    legalBasis: params.legalBasis ?? [],
    copilots: params.copilots ?? [],
    appliedRecommendations: params.appliedRecommendations ?? [],
    analysisState: params.analysisState ?? null,
    ...(params.evidenceCoverage ? { evidenceCoverage: params.evidenceCoverage } : {}),
    reasoning: params.reasoning ?? "",
    explainability: params.explainability ?? "",
    provenance: params.provenance ?? "",
    ...(params.draft ? { draft: params.draft } : {}),
  };
}

export interface ContractGeneratedDocument {
  readonly id: string;
  readonly organizationId: number;
  readonly contractId: string;
  readonly kind: ContractDocumentKind;
  readonly title: string;
  readonly content: string;
  readonly refId: string;
  /** Metadados institucionais para auditoria (SPRINT 5.3.1). */
  readonly metadata: MinutaMetadata;
  readonly correlationId: string;
  readonly createdAt: string;
}

export function createContractGeneratedDocument(params: {
  organizationId: number;
  contractId: string;
  kind: ContractDocumentKind;
  title: string;
  content: string;
  refId?: string;
  metadata?: Partial<MinutaMetadata>;
  correlationId: string;
  createdAt?: string;
}): ContractGeneratedDocument {
  const id = createHash("sha256")
    .update(`cdoc:${params.organizationId}:${params.contractId}:${params.kind}:${params.refId ?? ""}`)
    .digest("hex").slice(0, 20);
  return {
    id, organizationId: params.organizationId, contractId: params.contractId, kind: params.kind, title: params.title,
    content: params.content, refId: params.refId ?? "", metadata: createMinutaMetadata(params.metadata ?? {}),
    correlationId: params.correlationId, createdAt: params.createdAt ?? new Date().toISOString(),
  };
}
