/** PB-DOC-JOURNEY-01 — arquivos técnicos que integram versões OFICIAIS do Projeto Básico (relacionados pelo hash no texto emitido). Só leitura. */
import { getLatestEmittedByOrigin, getOfficialDocument, listVersions } from "../db/officialDocuments";
import { citedPieceHashes } from "../domain/technicalPieces";

const DOMAIN = "processo_licitatorio";

/** O arquivo integra alguma versão oficial do Projeto Básico deste processo? */
export async function citedInOfficialProjetoBasico(organizationId: number, processId: string, sha256: string): Promise<boolean> {
  const latest = await getLatestEmittedByOrigin(organizationId, DOMAIN, processId, "projeto_basico");
  if (!latest) return false;
  for (const v of (await listVersions(latest.lineageId, organizationId)).filter((x) => x.status === "emitido")) {
    const doc = await getOfficialDocument(v.id, organizationId);
    if (doc?.origin === processId && citedPieceHashes(doc.content).includes(sha256)) return true;
  }
  return false;
}
