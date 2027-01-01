/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — leitura, com proveniência, das quantidades do documento da demanda importado. Só leitura, por órgão e processo.
 * A importação desligada no órgão vale também aqui: nenhum documento importado antes é usado.
 */
import { contentTables, demandDocumentRows, demandRowsText, type DemandDocumentRow } from "../domain/demandDocumentQuantities";
import { getDocumentIntake, suggestItemsFromBlocks } from "./documentIntakeService";
import { isFeatureEnabled } from "./featureFlagService";
import { CANONICAL_INGESTION_FLAG } from "./ingestionUploadService";

export interface DemandDocumentReading {
  readonly fileName: string; readonly stagingId: number; readonly revision: number; readonly contentHash: string;
  readonly rows: readonly DemandDocumentRow[]; readonly text: string;
}

/** A única tabela de itens com quantidade do texto vigente. Nenhuma, mais de uma ou incompleta ⇒ `null`. `excerpt` é o trecho literal. */
export function demandTableOf(content: string): { readonly rows: readonly DemandDocumentRow[]; readonly text: string; readonly excerpt: string } | null {
  const found = contentTables(content).map((t) => ({ t, items: suggestItemsFromBlocks([{ type: "table", rows: t.rows }]) })).filter((x) => x.items.some((i) => i.quantity !== null));
  if (found.length !== 1) return null;
  const rows = demandDocumentRows(found[0].items, found[0].t.rows.length - 1);
  const text = rows ? demandRowsText(rows) : null;
  return rows && text ? { rows, text, excerpt: found[0].t.text } : null;
}

export async function readDemandDocument(p: { readonly organizationId: number; readonly processId: string }): Promise<DemandDocumentReading | null> {
  if (!(await isFeatureEnabled(CANONICAL_INGESTION_FLAG, p.organizationId))) return null;
  const { staging } = await getDocumentIntake({ ...p, kind: "dfd" });
  if (!staging) return null;
  const table = demandTableOf(staging.content);
  return table ? { fileName: staging.originalFileName, stagingId: staging.id, revision: staging.revision, contentHash: staging.contentHash, rows: table.rows, text: table.text } : null;
}
