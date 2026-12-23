/**
 * INTEGRATION-FINAL-02 — Parecer jurídico do PROCESSO LICITATÓRIO vinculado à versão EXATA do documento determinante
 * (ETP/TR/Edital… já EMITIDO pelo ledger `official_document_promotions`). Mesmo mecanismo do contrato/aditivo: a referência documental
 * da solicitação (id + versão + snapshot recomputável do hash do conteúdo), fixada pelo SERVIDOR; nunca informada pelo cliente.
 * Puro (sem banco): o servidor recomputa o vínculo contra a emissão vigente ⇒ `corresponde` / `outra_versao` (referência obsoleta) / `sem_vinculo`.
 */
import { documentReferenceSnapshot } from "./documentReference";

/** Domínio de origem gravado nas referências do parecer pedido pelo processo licitatório (entra no snapshot). */
export const PROCESS_OPINION_ORIGIN_DOMAIN = "processo_licitatorio" as const;
export const PROCESS_OPINION_SNAPSHOT_PREFIX = "process-doc-content:v1:";
/** Documentos do processo que podem ser o objeto do parecer (os mesmos que têm emissão oficial governada). */
export const PROCESS_OPINION_DOCUMENT_KINDS = ["dfd", "etp", "tr", "edital", "pesquisa_precos", "projeto_basico"] as const;
export type ProcessOpinionDocumentKind = (typeof PROCESS_OPINION_DOCUMENT_KINDS)[number];

export const PROCESS_OPINION_DOCUMENT_LABELS: Readonly<Record<ProcessOpinionDocumentKind, string>> = {
  dfd: "DFD", etp: "ETP", tr: "Termo de Referência", edital: "Edital", pesquisa_precos: "Pesquisa de preços", projeto_basico: "Projeto básico",
};

/** Tokens estáveis (recusa fail-closed, sem escrita). */
export const PROCESS_OPINION_DOCUMENT_NOT_EMITTED = "PROCESS_OPINION_DOCUMENT_NOT_EMITTED";

/** Fonte do snapshot: tipo do documento + hash SHA-256 do conteúdo da versão emitida. */
export const processDocumentSnapshotSource = (kind: string, contentHash: string): string =>
  `${PROCESS_OPINION_SNAPSHOT_PREFIX}${kind}:${contentHash.toLowerCase()}`;

export type ProcessOpinionBinding = "corresponde" | "outra_versao" | "sem_vinculo";
export interface ProcessOpinionRef { readonly documentId: string; readonly version: number; readonly snapshot: string }
export interface ProcessEmission { readonly officialDocumentId: string; readonly version: number; readonly contentHash: string }

/**
 * Puro: o parecer examinou EXATAMENTE a emissão oficial vigente deste documento? Exige UMA referência (id + versão + snapshot com o hash).
 * Outro id/versão ⇒ `outra_versao` (parecer sobre emissão anterior: referência obsoleta, preservado no histórico); referência sem o hash
 * (pedido genérico/legado, documentos informados pelo cliente) ⇒ `sem_vinculo`.
 */
export function assessProcessOpinionBinding(refs: readonly ProcessOpinionRef[], kind: string, current: ProcessEmission): ProcessOpinionBinding {
  if (refs.length !== 1) return "sem_vinculo";
  const r = refs[0];
  if (r.documentId !== current.officialDocumentId || r.version !== current.version) return "outra_versao";
  return r.snapshot === documentReferenceSnapshot(PROCESS_OPINION_ORIGIN_DOMAIN, current.officialDocumentId, current.version, processDocumentSnapshotSource(kind, current.contentHash))
    ? "corresponde" : "sem_vinculo";
}

export const PROCESS_OPINION_BINDING_LABELS: Readonly<Record<ProcessOpinionBinding, string>> = {
  corresponde: "Examinou a versão vigente do documento",
  outra_versao: "Referência obsoleta: o documento foi emitido de novo depois do pedido",
  sem_vinculo: "Sem vínculo com uma versão exata do documento",
};

/** Prefixo de referência de pedido AVULSO: nunca é id de processo/contrato (sem vínculo inventado). */
export const STANDALONE_OPINION_REFERENCE_PREFIX = "standalone:";
