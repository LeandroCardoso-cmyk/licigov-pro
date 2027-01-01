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
  /**
   * PROMPT 14.3.1 — marcador `trparams:` (digest dos Parâmetros estruturados do TR) da MESMA minuta, quando houver. Faz parte da
   * referência exata: uma regeneração com texto idêntico pode trocar a linhagem sem mudar o hash do conteúdo.
   */
  readonly structuredParamsDigest?: string;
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
  /** PROMPT 14.3.1 — linhagem dos Parâmetros estruturados da minuta (ausente ⇒ minuta sem marcador). */
  readonly structuredParamsDigest?: string;
}

const PRELIM_REF_KEYS = ["referenceStatus", "kind", "role", "order", "documentId", "revision", "contentHash", "title", "draftStatus", "structuredParamsDigest"] as const;

/** Tipo do rascunho canônico (`generated_documents.kind`) que satisfaz cada `docRef` preliminar. */
export const PRELIMINARY_DRAFT_KIND: Readonly<Partial<Record<DocRefKind2, string>>> = Object.freeze({ TR: "tr", ETP: "etp", DFD: "dfd", PROJETO_BASICO: "projeto_basico" });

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
  if (ref.structuredParamsDigest !== undefined && !isSha256(ref.structuredParamsDigest)) out.push("structuredParamsDigest deve ser sha256");
  return out;
}

// ─── PROMPT 14.3.1 (Frente B) — continuidade do histórico de revisões ─────────────────────────────────────────────

/**
 * Estado do histórico append-only (`generated_document_edits`) de um rascunho:
 *  - `VERIFIED_FROM_CREATION`: a criação está no ledger (`previous_content_hash` vazio, 1ª linha) e a cadeia é contínua até o conteúdo atual;
 *  - `VERIFIED`: rascunho de origem governada (autor registrado — contrato C.4B.3A, criação sem linha no ledger) com cadeia contínua;
 *  - `LEGACY_PARTIAL`: origem legada (sem autor registrado e sem criação no ledger) — alterações anteriores ao ledger não são demonstráveis;
 *  - `INCONSISTENT`: cadeia descontínua (o anterior de uma alteração ≠ posterior da alteração precedente), criação fora da 1ª posição ou
 *    o último hash não corresponde ao conteúdo atual.
 * Só os dois primeiros produzem revisão; os demais nunca recebem número (nada é presumido nem fabricado).
 */
export type DraftHistoryState = "VERIFIED_FROM_CREATION" | "VERIFIED" | "LEGACY_PARTIAL" | "INCONSISTENT";
export interface DraftHistory { readonly state: DraftHistoryState; readonly revision: number | null }

export interface DraftLedgerEntry { readonly previousContentHash: string; readonly newContentHash: string }

export function assessDraftHistory(
  entries: readonly DraftLedgerEntry[], currentContentHash: string, opts: { readonly governedOrigin: boolean },
): DraftHistory {
  const inconsistent: DraftHistory = { state: "INCONSISTENT", revision: null };
  const fromCreation = entries.length > 0 && entries[0].previousContentHash === "";
  for (let i = 0; i < entries.length; i++) {
    if (i > 0 && entries[i].previousContentHash === "") return inconsistent;             // criação depois de alterações
    if (i > 0 && entries[i].previousContentHash !== entries[i - 1].newContentHash) return inconsistent; // elo perdido
  }
  if (entries.length > 0 && entries[entries.length - 1].newContentHash !== currentContentHash) return inconsistent;
  if (!fromCreation && !opts.governedOrigin) return { state: "LEGACY_PARTIAL", revision: null };
  // Sem nenhuma linha: o conteúdo atual é o da criação governada (toda mutação material grava o ledger na MESMA transação).
  return { state: fromCreation ? "VERIFIED_FROM_CREATION" : "VERIFIED", revision: 1 + entries.filter((e) => e.previousContentHash !== "").length };
}

/**
 * Revisão do rascunho a partir do ledger append-only: 1 (criação) + nº de alterações materiais, SOMENTE com histórico verificável
 * (ver `assessDraftHistory`). `null` ⇒ revisão não verificável e o pin é recusado.
 */
export function draftRevisionFromLedger(
  entries: readonly DraftLedgerEntry[], currentContentHash: string, opts: { readonly governedOrigin: boolean } = { governedOrigin: true },
): number | null {
  return assessDraftHistory(entries, currentContentHash, opts).revision;
}

// ─── PROMPT 14.3.1 (Frente A) — ponto de consistência da referência preliminar ──────────────────────────────────────

/** Estado da minuta OBSERVADO sob lock, na transação que persiste a composição. */
export interface ObservedPreliminaryDraft {
  readonly processId: string;
  readonly kind: string;
  /** Título como o composer o registra (`inlineText(título || TIPO)`): o chamador normaliza. */
  readonly title: string;
  readonly status: string;
  readonly contentHash: string;
  readonly history: DraftHistory;
  readonly structuredParamsDigest: string | null;
}

export const PRELIMINARY_SOURCE_CHANGED = "PRELIMINARY_SOURCE_CHANGED";

/**
 * Divergências entre a referência preliminar registrada no M1 e a minuta observada SOB LOCK (vazio ⇒ consistente). Compara tudo o que
 * participa do conteúdo composto: processo, tipo, versão (histórico verificável), hash, estado, título e linhagem dos parâmetros.
 */
export function preliminaryReferenceDrift(
  ref: Pick<PreliminaryDocumentReference, "kind" | "revision" | "contentHash" | "title" | "draftStatus" | "structuredParamsDigest">,
  expectedProcessId: string, observed: ObservedPreliminaryDraft | null,
): string[] {
  if (!observed) return ["NOT_FOUND"];
  const out: string[] = [];
  if (observed.processId !== expectedProcessId) out.push("PROCESS");
  if (observed.kind !== PRELIMINARY_DRAFT_KIND[ref.kind]) out.push("KIND");
  if (observed.contentHash !== ref.contentHash) out.push("CONTENT_HASH");
  if (observed.history.revision === null) out.push(`HISTORY_${observed.history.state}`);
  else if (observed.history.revision !== ref.revision) out.push("REVISION");
  if (observed.status !== ref.draftStatus) out.push("STATUS");
  if (observed.title !== ref.title) out.push("TITLE");
  if ((observed.structuredParamsDigest ?? undefined) !== ref.structuredParamsDigest) out.push("STRUCTURED_PARAMS_LINEAGE");
  return out;
}
