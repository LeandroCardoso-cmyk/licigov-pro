/**
 * PROMPT 14.3 — REFERÊNCIA DOCUMENTAL PRELIMINAR (LICIGOV-FAST: elaborar a minuta sem emitir prematuramente outra minuta).
 *
 * Um `docRef` do AST (sempre `EXACT_PINNED`) pode ser satisfeito, NA COMPOSIÇÃO DE MINUTA, por uma de duas autoridades — nunca as duas:
 *  - OFICIAL   (`officialDocuments` / `officialDocRefs`): versão `emitido` do Document Engine — contrato inalterado;
 *  - PRELIMINAR (`preliminaryDocuments` / `preliminaryDocRefs`): o rascunho canônico revisável (`generated_documents`) do MESMO
 *    processo, identificado por id + revisão (ordinal do ledger append-only de alterações materiais) + sha256 do conteúdo.
 *
 * Os dois contratos são DISJUNTOS por tipo: uma referência preliminar nunca entra em `officialPins`/`officialDocRefs`, de modo que
 * nenhum consumidor existente (tabela de referências com FK para `official_documents`, revalidação, explicabilidade) a lê como oficial.
 * O manifest só ganha `preliminaryDocRefs` quando há alguma (ausente ⇒ hashes de M1/M2 anteriores idênticos).
 * Emissão: M1 com referência preliminar NUNCA é emitido (`PRELIMINARY_REFERENCE_NOT_ISSUABLE`) — a pessoa recompõe com a referência
 * oficial exata. Não há promoção automática de preliminar a oficial, nem com texto idêntico.
 * Puro e determinístico (sem I/O, sem relógio).
 */
import type { DocRefKind2 } from "./ast2";
import { isSha256, type OrgId, type Sha256 } from "./types";

export const PRELIMINARY_REFERENCE_NOT_ISSUABLE = "PRELIMINARY_REFERENCE_NOT_ISSUABLE";
export const PRELIMINARY_PIN_REQUIRED_OR_OFFICIAL = "OFFICIAL_OR_PRELIMINARY_PIN_REQUIRED";

/** Estado documental REAL do rascunho referenciado (o servidor lê; o cliente nunca declara). */
export type PreliminaryDraftStatus = "rascunho" | "em_revisao" | "aprovado" | "rejeitado";
export const PRELIMINARY_DRAFT_STATUSES: readonly PreliminaryDraftStatus[] = ["rascunho", "em_revisao", "aprovado", "rejeitado"];

/** Pin preliminar já VALIDADO pelo servidor (o que o composer recebe). */
export interface PreliminaryDocumentPin {
  readonly organizationId: OrgId;
  /** `generated_documents.id` do rascunho canônico. */
  readonly documentId: string;
  /** Ordinal da revisão do rascunho: 1 + alterações materiais registradas no ledger append-only. */
  readonly revision: number;
  readonly contentHash: Sha256;
  readonly title: string;
  readonly draftStatus: PreliminaryDraftStatus;
}

/** Referência preliminar registrada no M1 (trilha técnica; o leitor do documento vê só o texto institucional). */
export interface PreliminaryDocumentReference {
  readonly referenceStatus: "PRELIMINARY";
  readonly kind: DocRefKind2;
  readonly role: string;
  readonly order: number;
  readonly documentId: string;
  readonly revision: number;
  readonly contentHash: Sha256;
  readonly title: string;
  readonly draftStatus: PreliminaryDraftStatus;
}

const PRELIM_REF_KEYS = ["referenceStatus", "kind", "role", "order", "documentId", "revision", "contentHash", "title", "draftStatus"] as const;

/** Rótulo institucional do estado do rascunho (texto do documento; nunca "emitido"). */
export const PRELIMINARY_STATUS_LABEL: Readonly<Record<PreliminaryDraftStatus, string>> = {
  rascunho: "em elaboração", em_revisao: "em revisão", aprovado: "revisada", rejeitado: "devolvida para ajustes",
};

/**
 * Texto institucional da referência a uma minuta (sem id/hash: esses ficam no manifesto). Compõe com o rótulo do documento:
 * "Termo de Referência — minuta preliminar, versão 3, ainda não emitida oficialmente (em revisão). …".
 */
export function preliminaryReferenceText(pin: Pick<PreliminaryDocumentPin, "revision" | "draftStatus">): string {
  return `minuta preliminar, versão ${pin.revision}, ainda não emitida oficialmente (${PRELIMINARY_STATUS_LABEL[pin.draftStatus]}). ` +
    "A versão oficial emitida substituirá esta referência antes da emissão deste documento.";
}

/** Problemas de forma de um pin preliminar (tenant e completude); vazio ⇒ válido. */
export function preliminaryPinIssues(pin: PreliminaryDocumentPin, organizationId: OrgId): string[] {
  const out: string[] = [];
  if (pin.organizationId !== organizationId) out.push("CROSS_TENANT_REFERENCE");
  if (!pin.documentId || !Number.isSafeInteger(pin.revision) || pin.revision < 1 || !isSha256(pin.contentHash) || !pin.title
    || !PRELIMINARY_DRAFT_STATUSES.includes(pin.draftStatus)) out.push("REFERENCE_NOT_PINNED");
  return out;
}

/** Validação da referência preliminar dentro do manifest (forma fechada, sem campos extras). */
export function preliminaryReferenceIssues(ref: PreliminaryDocumentReference): string[] {
  const out: string[] = [];
  const extra = Object.keys(ref).filter((k) => !(PRELIM_REF_KEYS as readonly string[]).includes(k));
  if (extra.length) out.push(`propriedade não permitida: ${extra.join(", ")}`);
  if (ref.referenceStatus !== "PRELIMINARY") out.push("referenceStatus deve ser PRELIMINARY");
  if (!ref.documentId || !ref.role || !Number.isSafeInteger(ref.order) || !Number.isSafeInteger(ref.revision) || ref.revision < 1 || !isSha256(ref.contentHash)) {
    out.push("referência preliminar exige documentId + role + order + revision + contentHash");
  }
  if (!PRELIMINARY_DRAFT_STATUSES.includes(ref.draftStatus)) out.push("estado do rascunho fora do contrato");
  return out;
}

/**
 * Revisão do rascunho a partir do ledger append-only (`generated_document_edits`), na ordem de inserção:
 * 1 (criação) + nº de alterações materiais sobre conteúdo existente. Se o ledger tem alterações, a última precisa terminar no hash
 * atual — senão a revisão não é verificável (`null`) e o pin é recusado (nada é presumido).
 */
export function draftRevisionFromLedger(
  entries: readonly { readonly previousContentHash: string; readonly newContentHash: string }[], currentContentHash: string,
): number | null {
  const mutations = entries.filter((e) => e.previousContentHash !== "");
  if (entries.length > 0 && entries[entries.length - 1].newContentHash !== currentContentHash) return null;
  return 1 + mutations.length;
}
