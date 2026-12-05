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
  PRELIMINARY_DRAFT_STATUSES, draftRevisionFromLedger, type PreliminaryDocumentPin, type PreliminaryDraftStatus,
} from "../../domain/institutionalTemplates/preliminaryReference";
import { TR_PARAMS_DIGEST_RE } from "../../domain/trStructuredParams";
import { getDraftById, getDraftByProcessKind, listDraftEditHashes, type DraftSnapshotRow } from "../../db/draftRevisions";
import { TemplateSourceUnavailableError, type RequestedPreliminaryPin } from "./ports";

/** Tipos de `docRef` que podem ser satisfeitos por rascunho canônico (os mesmos que têm rascunho revisável no processo). */
export const PRELIMINARY_DRAFT_TYPE: Partial<Record<DocRefKind2, string>> = { TR: "tr", ETP: "etp", DFD: "dfd" };

export const PRELIMINARY_PIN_REQUIRED = "PRELIMINARY_PIN_REQUIRED";
export const PRELIMINARY_PIN_NOT_FOUND = "PRELIMINARY_PIN_NOT_FOUND";
export const PRELIMINARY_PIN_MISMATCH = "PRELIMINARY_PIN_MISMATCH";
export const PRELIMINARY_REVISION_UNVERIFIABLE = "PRELIMINARY_REVISION_UNVERIFIABLE";
export const OFFICIAL_AND_PRELIMINARY_PIN = "OFFICIAL_AND_PRELIMINARY_PIN";

export interface DraftReferenceView {
  readonly documentId: string;
  /** `null` ⇒ revisão não verificável pelo ledger (o pin é recusado; a tela explica). */
  readonly revision: number | null;
  readonly contentHash: string;
  readonly title: string;
  readonly draftStatus: PreliminaryDraftStatus;
  /** Marcador do digest dos Parâmetros estruturados do TR que participaram desta minuta (`trparams:` da geração). */
  readonly structuredParamsDigest: string | null;
}

const asStatus = (s: string): PreliminaryDraftStatus | null => ((PRELIMINARY_DRAFT_STATUSES as readonly string[]).includes(s) ? s as PreliminaryDraftStatus : null);

export function structuredParamsMarker(sources: readonly string[]): string | null {
  const m = sources.filter((x) => x.startsWith("trparams:")).pop();
  const d = m ? m.slice("trparams:".length) : null;
  return d && TR_PARAMS_DIGEST_RE.test(d) ? d : null;
}

async function viewOf(organizationId: number, d: DraftSnapshotRow): Promise<DraftReferenceView | null> {
  const status = asStatus(d.status);
  if (!status || !d.content.trim()) return null;
  const contentHash = draftContentHash(d.content);
  const revision = draftRevisionFromLedger(await listDraftEditHashes(organizationId, d.id), contentHash);
  return { documentId: d.id, revision, contentHash, title: d.title, draftStatus: status, structuredParamsDigest: structuredParamsMarker(d.sources) };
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
      throw new TemplateSourceUnavailableError(src, PRELIMINARY_REVISION_UNVERIFIABLE, "a versão da minuta não pôde ser confirmada pelo histórico de alterações");
    }
    if (view.revision !== req.revision) {
      throw new TemplateSourceUnavailableError(src, PRELIMINARY_PIN_MISMATCH, "a versão informada não corresponde à minuta persistida");
    }
    out[kind] = { organizationId, documentId: d.id, revision: view.revision, contentHash: view.contentHash, title: d.title || type.toUpperCase(), draftStatus: view.draftStatus };
  }
  return out;
}

/** Marcador `trparams:` da minuta EXATA (relida; o pin já foi validado). */
export async function preliminaryStructuredParamsDigest(organizationId: number, pin: PreliminaryDocumentPin): Promise<string | null> {
  const d = await getDraftById(organizationId, pin.documentId);
  if (!d || draftContentHash(d.content) !== pin.contentHash) {
    throw new TemplateSourceUnavailableError("preliminary:TR", PRELIMINARY_PIN_MISMATCH, "a minuta do TR mudou durante a composição");
  }
  return structuredParamsMarker(d.sources);
}
