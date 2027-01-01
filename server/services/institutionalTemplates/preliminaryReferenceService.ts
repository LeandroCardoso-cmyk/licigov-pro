/**
 * PROMPT 14.3 — resolução SERVIDOR da referência PRELIMINAR (rascunho canônico exato de outro documento do MESMO processo).
 *
 * O cliente só informa a escolha (id + revisão + hash) que a tela mostrou; o servidor relê o rascunho e confere TUDO: tenant (consulta
 * tenant-scoped), processo de origem, tipo documental, estado documental real, conteúdo não vazio, hash exato e revisão ordinal exata
 * (ledger append-only). Qualquer divergência ⇒ `TemplateSourceUnavailableError` (falha fechada, zero escrita). Nunca "o último" implícito,
 * nunca snapshot fabricado pelo cliente, nunca promoção a oficial.
 */
import { draftContentHash } from "../../domain/generatedDocument";
import type { DocRefKind2 } from "../../domain/institutionalTemplates/ast2";
import {
  PRELIMINARY_DRAFT_KIND, PRELIMINARY_DRAFT_STATUSES, PRELIMINARY_SOURCE_CHANGED, assessDraftHistory, preliminaryReferenceDrift,
  type DraftHistoryState, type PreliminaryDocumentPin, type PreliminaryDocumentReference, type PreliminaryDraftStatus,
} from "../../domain/institutionalTemplates/preliminaryReference";
import {
  getDraftById, getDraftByProcessKind, listDraftEditHashes, observeDraftForReferenceTx, structuredParamsMarker, type DraftSnapshotRow,
} from "../../db/draftRevisions";
import { TemplateSourceUnavailableError, type RequestedPreliminaryPin } from "./ports";

/** Tipos de `docRef` que podem ser satisfeitos por rascunho canônico (os mesmos que têm rascunho revisável no processo). */
export const PRELIMINARY_DRAFT_TYPE: Partial<Record<DocRefKind2, string>> = PRELIMINARY_DRAFT_KIND;

export const PRELIMINARY_PIN_REQUIRED = "PRELIMINARY_PIN_REQUIRED";
export const PRELIMINARY_PIN_NOT_FOUND = "PRELIMINARY_PIN_NOT_FOUND";
export const PRELIMINARY_PIN_MISMATCH = "PRELIMINARY_PIN_MISMATCH";
export const PRELIMINARY_REVISION_UNVERIFIABLE = "PRELIMINARY_REVISION_UNVERIFIABLE";
export const OFFICIAL_AND_PRELIMINARY_PIN = "OFFICIAL_AND_PRELIMINARY_PIN";
/** PROMPT 14.3.1 (Frente C) — minuta devolvida para ajustes só é fonte preliminar com ciência explícita. */
export const PRELIMINARY_SOURCE_RETURNED_ACK_REQUIRED = "PRELIMINARY_SOURCE_RETURNED_ACK_REQUIRED";
export { PRELIMINARY_SOURCE_CHANGED };

export interface DraftReferenceView {
  readonly documentId: string;
  /** `null` ⇒ revisão não verificável pelo ledger (o pin é recusado; a tela explica). */
  readonly revision: number | null;
  readonly contentHash: string;
  readonly title: string;
  readonly draftStatus: PreliminaryDraftStatus;
  /** PROMPT 14.3.1 (Frente B) — estado do histórico: só `VERIFIED*` tem versão; os demais explicam por que não há referência exata. */
  readonly historyState: DraftHistoryState;
  /** Marcador do digest dos Parâmetros estruturados do TR que participaram desta minuta (`trparams:` da geração). */
  readonly structuredParamsDigest: string | null;
}

const asStatus = (s: string): PreliminaryDraftStatus | null => ((PRELIMINARY_DRAFT_STATUSES as readonly string[]).includes(s) ? s as PreliminaryDraftStatus : null);

export { structuredParamsMarker };

async function viewOf(organizationId: number, d: DraftSnapshotRow): Promise<DraftReferenceView | null> {
  const status = asStatus(d.status);
  if (!status || !d.content.trim()) return null;
  const contentHash = draftContentHash(d.content);
  const history = assessDraftHistory(await listDraftEditHashes(organizationId, d.id), contentHash, { governedOrigin: d.authorUserId !== null });
  return {
    documentId: d.id, revision: history.revision, contentHash, title: d.title, draftStatus: status, historyState: history.state,
    structuredParamsDigest: structuredParamsMarker(d.sources),
  };
}

/** Candidato preliminar do processo (o rascunho canônico vigente do tipo), para a tela oferecer — nada é escolhido pelo servidor. */
export async function describeDraftReference(organizationId: number, processId: string, kind: DocRefKind2): Promise<DraftReferenceView | null> {
  const type = PRELIMINARY_DRAFT_TYPE[kind];
  if (!type) return null;
  const d = await getDraftByProcessKind(organizationId, processId, type);
  return d ? viewOf(organizationId, d) : null;
}

/** Valida os pins preliminares PEDIDOS para os tipos informados (todos precisam de pedido). */
export async function pinPreliminaryDocuments(
  organizationId: number, subjectId: string, kinds: readonly DocRefKind2[], requested: Partial<Record<DocRefKind2, RequestedPreliminaryPin>>,
): Promise<Partial<Record<DocRefKind2, PreliminaryDocumentPin>>> {
  const out: Partial<Record<DocRefKind2, PreliminaryDocumentPin>> = {};
  for (const kind of kinds) {
    const type = PRELIMINARY_DRAFT_TYPE[kind];
    const src = `preliminary:${kind}`;
    if (!type) throw new TemplateSourceUnavailableError(src, "UNSUPPORTED_KIND", "tipo documental sem rascunho revisável");
    const req = requested[kind];
    if (!req) throw new TemplateSourceUnavailableError(src, PRELIMINARY_PIN_REQUIRED, "informe a minuta EXATA (id + versão + hash); o servidor não escolhe \"a última\"");
    const d = await getDraftById(organizationId, req.documentId);
    if (!d || d.processId !== subjectId || d.kind !== type) {
      throw new TemplateSourceUnavailableError(src, PRELIMINARY_PIN_NOT_FOUND, "minuta não encontrada para este processo e tipo");
    }
    const view = await viewOf(organizationId, d);
    if (!view) throw new TemplateSourceUnavailableError(src, PRELIMINARY_PIN_NOT_FOUND, "minuta vazia ou em estado fora do contrato");
    if (view.contentHash !== req.contentHash) {
      throw new TemplateSourceUnavailableError(src, PRELIMINARY_PIN_MISMATCH, "a minuta mudou desde que foi exibida (hash divergente); recarregue e confirme a versão atual");
    }
    if (view.revision === null) {
      throw new TemplateSourceUnavailableError(src, PRELIMINARY_REVISION_UNVERIFIABLE, view.historyState === "LEGACY_PARTIAL"
        ? "a minuta tem origem anterior ao histórico de alterações e a versão não pode ser demonstrada; salvar novas versões não torna demonstrável o histórico anterior; para compor, use o documento oficial emitido"
        : "o histórico de alterações da minuta está inconsistente e a versão não pode ser confirmada; use o documento oficial emitido ou peça a verificação do histórico");
    }
    if (view.revision !== req.revision) {
      throw new TemplateSourceUnavailableError(src, PRELIMINARY_PIN_MISMATCH, "a versão informada não corresponde à minuta persistida");
    }
    if (req.expected && (req.expected.draftStatus !== view.draftStatus || req.expected.structuredParamsDigest !== view.structuredParamsDigest)) {
      throw new TemplateSourceUnavailableError(src, PRELIMINARY_PIN_MISMATCH, "o estado ou a linhagem dos parâmetros da minuta mudou desde a composição");
    }
    if (view.draftStatus === "rejeitado" && req.acknowledgeReturnedForAdjustments !== true) {
      throw new TemplateSourceUnavailableError(src, PRELIMINARY_SOURCE_RETURNED_ACK_REQUIRED,
        "a minuta foi devolvida para ajustes; para usá-la como fonte preliminar, selecione-a novamente indicando ciência dessa condição (não é aprovação do conteúdo)");
    }
    out[kind] = {
      organizationId, documentId: d.id, revision: view.revision, contentHash: view.contentHash, title: d.title || type.toUpperCase(), draftStatus: view.draftStatus,
      ...(view.structuredParamsDigest ? { structuredParamsDigest: view.structuredParamsDigest } : {}),
    };
  }
  return out;
}

/** Marcador `trparams:` da minuta EXATA (relida; o pin já foi validado). */
export async function preliminaryStructuredParamsDigest(organizationId: number, pin: PreliminaryDocumentPin): Promise<string | null> {
  const d = await getDraftById(organizationId, pin.documentId);
  if (!d || draftContentHash(d.content) !== pin.contentHash) {
    throw new TemplateSourceUnavailableError(`preliminary:${Object.keys(PRELIMINARY_DRAFT_KIND).find((k) => PRELIMINARY_DRAFT_KIND[k as DocRefKind2] === d?.kind) ?? "TR"}`, PRELIMINARY_PIN_MISMATCH, "a minuta referenciada mudou durante a composição");
  }
  return structuredParamsMarker(d.sources);
}

/**
 * PROMPT 14.3.1 (Frente A) — PONTO DE CONSISTÊNCIA: na transação que persiste a composição, trava cada minuta referenciada e reconfirma
 * a referência EXATA registrada no M1. Qualquer divergência (a minuta mudou depois de validada) ⇒ `TemplateSourceUnavailableError`
 * `PRELIMINARY_SOURCE_CHANGED`: a transação é desfeita inteira (nenhum M1, rascunho ou versão técnica), sem substituir a versão escolhida
 * nem promover outra referência. Uma alteração legítima APÓS o commit continua sendo desatualização posterior (revalidação/`stale`).
 */
export async function confirmPreliminaryReferencesTx(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any, organizationId: number, subjectId: string, refs: readonly PreliminaryDocumentReference[],
): Promise<void> {
  // Ordem determinística de locks = ordem do tipo no índice (org, processo, tipo) que os escritores percorrem.
  const kindOf = (r: PreliminaryDocumentReference) => PRELIMINARY_DRAFT_KIND[r.kind] ?? "";
  for (const ref of [...refs].sort((a, b) => kindOf(a).localeCompare(kindOf(b)) || a.documentId.localeCompare(b.documentId))) {
    const observed = await observeDraftForReferenceTx(tx, organizationId, subjectId, ref);
    const drift = preliminaryReferenceDrift(ref, subjectId, observed);
    if (drift.length) {
      throw new TemplateSourceUnavailableError(`preliminary:${ref.kind}`, PRELIMINARY_SOURCE_CHANGED,
        `a minuta referenciada (${ref.kind}) mudou antes de a composição ser registrada (${drift.join(", ")}); nada foi gravado — recarregue e selecione novamente a versão atual`);
    }
  }
}
