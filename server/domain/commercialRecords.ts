/**
 * ADMIN-2 — regras PURAS (sem I/O) da gestão comercial do Control Center: relacionamento (CRM), propostas com valor
 * explícito, contratos comerciais do fornecedor, arquivos governados e documentos da empresa.
 *
 * Datas são de CALENDÁRIO (AAAA-MM-DD, término inclusivo, "hoje" no fuso de São Paulo — mesmo contrato das licenças).
 * Valores são CENTAVOS inteiros. Estados derivados ("expirada", "vencido", "a vencer") são calculados, nunca gravados.
 */
import { createHash } from "node:crypto";
import type { PlatformCapability } from "./platformCapabilities";
import { daysBetweenCalendarDates, parseCalendarDate, calendarDateInSaoPaulo } from "./licenseResolution";

// ─── Relacionamento (CRM) ──────────────────────────────────────────────────────

export const INTERACTION_KINDS = ["call", "meeting", "visit", "email", "message", "note"] as const;
export type InteractionKind = (typeof INTERACTION_KINDS)[number];
export const INTERACTION_KIND_LABELS: Record<InteractionKind, string> = {
  call: "Ligação",
  meeting: "Reunião",
  visit: "Visita",
  email: "E-mail",
  message: "Mensagem",
  note: "Anotação interna",
};

// ─── Propostas ─────────────────────────────────────────────────────────────────

export const PROPOSAL_STATUSES = ["draft", "sent", "accepted", "rejected", "withdrawn"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus | "expired", string> = {
  draft: "Rascunho",
  sent: "Enviada",
  accepted: "Aceita",
  rejected: "Recusada",
  withdrawn: "Retirada",
  expired: "Enviada — validade vencida",
};

const PROPOSAL_TRANSITIONS: Record<ProposalStatus, readonly ProposalStatus[]> = {
  draft: ["sent", "withdrawn"],
  sent: ["accepted", "rejected", "withdrawn"],
  accepted: [],
  rejected: [],
  withdrawn: [],
};
/** Recusa e retirada encerram a proposta: exigem justificativa (rastreabilidade da decisão). */
export const PROPOSAL_STATUSES_REQUIRING_REASON: readonly ProposalStatus[] = ["rejected", "withdrawn"];

export function canTransitionProposal(from: ProposalStatus, to: ProposalStatus): boolean {
  return PROPOSAL_TRANSITIONS[from]?.includes(to) ?? false;
}

export const BILLING_PERIODS = ["monthly", "annual", "one_time"] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];
export const BILLING_PERIOD_LABELS: Record<BillingPeriod, string> = {
  monthly: "Mensal",
  annual: "Anual",
  one_time: "Pagamento único",
};

export function proposalDisplayState(p: { status: string; validUntil: string | null }, today: string): ProposalStatus | "expired" {
  const status = (PROPOSAL_STATUSES as readonly string[]).includes(p.status) ? (p.status as ProposalStatus) : "draft";
  const validUntil = parseCalendarDate(p.validUntil);
  if (status === "sent" && validUntil && validUntil < today) return "expired";
  return status;
}

// ─── Contratos comerciais ──────────────────────────────────────────────────────

export const COMMERCIAL_CONTRACT_STATUSES = ["draft", "active", "terminated"] as const;
export type CommercialContractStatus = (typeof COMMERCIAL_CONTRACT_STATUSES)[number];
export type CommercialContractDisplayState = CommercialContractStatus | "scheduled" | "expiring_soon" | "expired";
export const COMMERCIAL_CONTRACT_STATE_LABELS: Record<CommercialContractDisplayState, string> = {
  draft: "Rascunho",
  active: "Vigente",
  scheduled: "Assinado — início futuro",
  expiring_soon: "Vigente — a vencer",
  expired: "Vigência encerrada",
  terminated: "Encerrado",
};
export const COMMERCIAL_CONTRACT_EXPIRING_DAYS = 60;

const CONTRACT_TRANSITIONS: Record<CommercialContractStatus, readonly CommercialContractStatus[]> = {
  draft: ["active", "terminated"],
  active: ["terminated"],
  terminated: [],
};

export function canTransitionContract(from: CommercialContractStatus, to: CommercialContractStatus): boolean {
  return CONTRACT_TRANSITIONS[from]?.includes(to) ?? false;
}

export function contractDisplayState(
  c: { status: string; startsOn: string | null; endsOn: string | null },
  today: string,
): CommercialContractDisplayState {
  if (c.status !== "active") return (COMMERCIAL_CONTRACT_STATUSES as readonly string[]).includes(c.status) ? (c.status as CommercialContractStatus) : "draft";
  const startsOn = parseCalendarDate(c.startsOn);
  const endsOn = parseCalendarDate(c.endsOn);
  if (startsOn && startsOn > today) return "scheduled";
  if (endsOn && endsOn < today) return "expired";
  if (endsOn && daysBetweenCalendarDates(today, endsOn) <= COMMERCIAL_CONTRACT_EXPIRING_DAYS) return "expiring_soon";
  return "active";
}

export type ContractTermIssue = "signed_on_missing" | "starts_on_missing" | "invalid_date" | "ends_before_start" | "signed_file_missing";
export const CONTRACT_TERM_ISSUE_MESSAGES: Record<ContractTermIssue, string> = {
  signed_on_missing: "Informe a data de assinatura do contrato.",
  starts_on_missing: "Informe o início da vigência.",
  invalid_date: "Data inválida (use AAAA-MM-DD).",
  ends_before_start: "O término da vigência não pode ser anterior ao início.",
  signed_file_missing: "Anexe o contrato assinado antes de ativá-lo.",
};

/** Datas opcionais coerentes (em rascunho podem faltar; se informadas, precisam ser válidas e ordenadas). */
export function validateContractDates(c: { signedOn?: string | null; startsOn?: string | null; endsOn?: string | null }): ContractTermIssue | null {
  for (const v of [c.signedOn, c.startsOn, c.endsOn]) {
    if (v !== null && v !== undefined && v !== "" && !parseCalendarDate(v)) return "invalid_date";
  }
  const startsOn = parseCalendarDate(c.startsOn);
  const endsOn = parseCalendarDate(c.endsOn);
  if (startsOn && endsOn && endsOn < startsOn) return "ends_before_start";
  return null;
}

/** Condições para ATIVAR (vigência comercial): assinatura, início, datas coerentes e o contrato assinado anexado. */
export function contractActivationIssue(c: { signedOn: string | null; startsOn: string | null; endsOn: string | null }, activeSignedFiles: number): ContractTermIssue | null {
  const dates = validateContractDates(c);
  if (dates) return dates;
  if (!parseCalendarDate(c.signedOn)) return "signed_on_missing";
  if (!parseCalendarDate(c.startsOn)) return "starts_on_missing";
  if (activeSignedFiles < 1) return "signed_file_missing";
  return null;
}

// ─── Arquivos governados ───────────────────────────────────────────────────────

/** Tipos de entidade que aceitam arquivo comercial e a capacidade exigida para anexar/baixar/arquivar. */
export const COMMERCIAL_FILE_ENTITY_TYPES = {
  commercial_contract: { capability: "commercial.manage", label: "Contrato comercial assinado" },
  // ADMIN-3 — financeiro do fornecedor (finance.manage).
  commercial_commitment: { capability: "finance.manage", label: "Nota de empenho" },
  commercial_invoice: { capability: "finance.manage", label: "Nota fiscal (emitida fora do sistema)" },
  commercial_receipt: { capability: "finance.manage", label: "Comprovante de recebimento" },
} as const satisfies Record<string, { capability: PlatformCapability; label: string }>;
export type CommercialFileEntityType = keyof typeof COMMERCIAL_FILE_ENTITY_TYPES;
export const COMMERCIAL_FILE_ENTITY_TYPE_CODES = Object.keys(COMMERCIAL_FILE_ENTITY_TYPES) as [CommercialFileEntityType, ...CommercialFileEntityType[]];

export function commercialFileCapability(entityType: string): PlatformCapability | null {
  return (COMMERCIAL_FILE_ENTITY_TYPES as Record<string, { capability: PlatformCapability }>)[entityType]?.capability ?? null;
}

/** Documentos comerciais e certidões: PDF ou imagem digitalizada (assinatura de bytes confirmada no servidor). */
export const GOVERNED_DOCUMENT_MIME_TYPES = ["application/pdf", "image/png", "image/jpeg"] as const;
export const GOVERNED_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
/** 10 MB ≈ 13,4 M caracteres em base64 (mesmo teto de entrada do anexo de tarefa). */
export const GOVERNED_DOCUMENT_MAX_BASE64_CHARS = 14_000_000;
/** URL assinada de download: curta duração (o link não deve circular como acesso permanente). */
export const GOVERNED_DOWNLOAD_URL_TTL_SECONDS = 300;

export const COMMERCIAL_FILE_KEY_PREFIX = "commercial";
export const COMPANY_DOCUMENT_KEY_PREFIX = "company-documents";

export function commercialFileKeyPrefix(clientId: number, entityType: string, entityId: number): string {
  return `${COMMERCIAL_FILE_KEY_PREFIX}/${clientId}/${entityType}/${entityId}/`;
}

/** A chave pertence ao espaço emitido pelo servidor para ESTA entidade (nunca uma chave livre ou de outro domínio). */
export function isGovernedCommercialFileKey(key: string, clientId: number, entityType: string, entityId: number): boolean {
  return key.startsWith(commercialFileKeyPrefix(clientId, entityType, entityId)) && !key.includes("..");
}

export function companyDocumentKeyPrefix(type: string): string {
  return `${COMPANY_DOCUMENT_KEY_PREFIX}/${type}/`;
}

/**
 * Documento da empresa com download liberado: só uploads GOVERNADOS (SHA-256 gravado pelo servidor e chave no espaço do
 * tipo). Linhas legadas (chave livre informada pelo cliente) nunca geram URL assinada — poderiam apontar para objeto alheio.
 */
export function isGovernedCompanyDocument(doc: { type: string; fileKey: string; fileSha256: string | null }): boolean {
  return Boolean(doc.fileSha256) && doc.fileKey.startsWith(companyDocumentKeyPrefix(doc.type)) && !doc.fileKey.includes("..");
}

// ─── Documentos da empresa ─────────────────────────────────────────────────────

export const COMPANY_DOCUMENT_TYPES = [
  "contrato_social",
  "cartao_cnpj",
  "certidao_federal",
  "certidao_estadual",
  "certidao_municipal",
  "certidao_fgts",
  "certidao_trabalhista",
  "alvara_funcionamento",
  "outros",
] as const;
export type CompanyDocumentType = (typeof COMPANY_DOCUMENT_TYPES)[number];
export const COMPANY_DOCUMENT_TYPE_LABELS: Record<CompanyDocumentType, string> = {
  contrato_social: "Contrato social",
  cartao_cnpj: "Cartão CNPJ",
  certidao_federal: "Certidão federal (Receita/PGFN)",
  certidao_estadual: "Certidão estadual",
  certidao_municipal: "Certidão municipal",
  certidao_fgts: "Certificado de regularidade do FGTS",
  certidao_trabalhista: "Certidão negativa de débitos trabalhistas",
  alvara_funcionamento: "Alvará de funcionamento",
  outros: "Outros",
};

export type DocumentValidityState = "no_expiry" | "valid" | "expiring_soon" | "expired";
export const DOCUMENT_VALIDITY_LABELS: Record<DocumentValidityState, string> = {
  no_expiry: "Sem validade",
  valid: "Válido",
  expiring_soon: "A vencer",
  expired: "Vencido",
};
export const COMPANY_DOCUMENT_EXPIRING_DAYS = 30;

/** Validade de calendário com término INCLUSIVO: vence no dia seguinte ao `validUntil`. */
export function documentValidityState(validUntil: string | null, today: string): DocumentValidityState {
  const until = parseCalendarDate(validUntil);
  if (!until) return "no_expiry";
  if (until < today) return "expired";
  if (daysBetweenCalendarDates(today, until) <= COMPANY_DOCUMENT_EXPIRING_DAYS) return "expiring_soon";
  return "valid";
}

/** Validade efetiva de uma linha: a de calendário (governada) ou, nas legadas, a data de São Paulo do timestamp antigo. */
export function companyDocumentValidUntil(doc: { validUntil: string | null; expiresAt: Date | string | null }): string | null {
  const governed = parseCalendarDate(doc.validUntil);
  if (governed) return governed;
  if (!doc.expiresAt) return null;
  const d = doc.expiresAt instanceof Date ? doc.expiresAt : new Date(String(doc.expiresAt));
  return Number.isNaN(d.getTime()) ? null : calendarDateInSaoPaulo(d);
}

// ─── Idempotência ──────────────────────────────────────────────────────────────

/** Hash estável do PEDIDO (mesma chave com pedido diferente ⇒ recusa, nunca reaplicação silenciosa). */
export function commercialRequestHash(parts: readonly unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts.map((p) => (p === undefined ? { unset: true } : p)))).digest("hex");
}

export function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}
