/**
 * PB-DOC-JOURNEY-01 — pacote do Edital emitido: o documento oficial EXATO do Anexo I (fixado no registro da emissão) e, no Projeto Básico, as peças
 * técnicas que o próprio texto oficial relaciona pelo hash. As peças são ARQUIVOS AO LADO: não integram o corpo do DOCX/PDF, e a tela diz isso.
 * Só leitura; a fonte é sempre a versão fixada na emissão, nunca "a mais recente".
 */
import { TRPCError } from "@trpc/server";
import { getLatestOfficialPromotion } from "../db/officialDocumentPromotions";
import { getLatestEmittedByOrigin, getOfficialDocument } from "../db/officialDocuments";
import { citedPieceHashes, pieceAsCited, readTechnicalPiecePins, type TechnicalPieceVersion } from "../domain/technicalPieces";
import { resolveConsolidatedEdital } from "./editalConsolidatedExportService";
import { listTechnicalPieces } from "./technicalPieceService";

const DOMAIN = "processo_licitatorio";

export interface PackagePiece {
  readonly sha256: string;
  /** `null` ⇒ o documento oficial cita um arquivo que não está registrado neste processo. */
  readonly piece: TechnicalPieceVersion | null;
  /** Situação atual da peça, sem mudar o que foi emitido. */
  readonly laterChange: "NENHUMA" | "SUBSTITUIDA" | "RETIRADA" | null;
}
export interface EditalAnnexPackage {
  readonly edital: { readonly documentId: string; readonly version: number; readonly title: string };
  readonly annex: { readonly documentId: string; readonly version: number; readonly emissionNumber: number; readonly contentHash: string; readonly label: "Termo de Referência" | "Projeto Básico" };
  readonly pieces: readonly PackagePiece[];
  /** Existe versão oficial mais nova do documento do Anexo I: o Edital emitido continua com a dele. */
  readonly newerAnnexVersion: number | null;
}

/** `null` ⇒ ainda não há Edital emitido. */
export async function getEditalAnnexPackage(p: { readonly organizationId: number; readonly processId: string; readonly documentId?: string }): Promise<EditalAnnexPackage | null> {
  const id = p.documentId ?? (await getLatestOfficialPromotion(p.organizationId, p.processId, "edital"))?.officialDocumentId;
  if (!id) return null;
  const edital = await getOfficialDocument(id, p.organizationId);
  if (!edital || edital.origin !== p.processId || edital.documentType !== "edital" || edital.businessDomain !== DOMAIN) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Versão do Edital não encontrada neste processo." });
  }
  const { tr } = await resolveConsolidatedEdital(edital, p.organizationId);
  const annex = (await getOfficialDocument(tr.documentId, p.organizationId))!;
  const latest = await getLatestEmittedByOrigin(p.organizationId, DOMAIN, p.processId, annex.documentType as "tr" | "projeto_basico");
  const pieces = annex.documentType === "projeto_basico" ? await listTechnicalPieces(p.organizationId, p.processId) : [];
  const pins = readTechnicalPiecePins(annex.metadata);
  return {
    edital: { documentId: edital.id, version: edital.version, title: edital.title },
    annex: { documentId: tr.documentId, version: tr.version, emissionNumber: tr.emissionNumber, contentHash: tr.contentHash, label: tr.documentLabel },
    pieces: annex.documentType === "projeto_basico" ? citedPieceHashes(annex.content).map((sha256) => { const c = pieceAsCited(annex.content, pieces, sha256, pins); return { sha256, piece: c?.version ?? null, laterChange: c?.changed ?? null }; }) : [],
    newerAnnexVersion: latest && latest.version > tr.version ? latest.version : null,
  };
}
