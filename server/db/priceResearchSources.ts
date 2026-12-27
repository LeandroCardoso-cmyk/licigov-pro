/** Cotações cadastradas do processo e o arquivo importado de onde vieram, para o quadro de fontes da Pesquisa de Preços. Só leitura, por órgão e processo. */
import { and, eq, inArray } from "drizzle-orm";
import { importSessions, priceResearchItemsTable } from "../../drizzle/schema";
import { reaisToCents } from "../domain/money";
import type { SourceQuote, SourceResearch } from "../domain/priceResearchSources";
import { effectiveQuoteProvenance } from "../domain/quoteProvenance";
import { FICTITIOUS_QUOTE_MARKER } from "../domain/priceResearch";
import { getDb } from "./connection";
import { listPriceResearchProvenance } from "./procurementItems";

export async function listPriceSourceQuotes(organizationId: number, processId: string): Promise<SourceQuote[]> {
  const db = await getDb();
  if (!db) return [];
  const t = priceResearchItemsTable;
  const rows = await db.select().from(t).where(and(eq(t.organizationId, organizationId), eq(t.processId, processId)));
  return rows.map((q) => {
    // Proveniência EFETIVA (mesma regra do resto do módulo): nome do fornecedor que declara fictício e legado marcado também contam.
    const observations = q.observations ?? "";
    const legacyMarker = observations.includes(FICTITIOUS_QUOTE_MARKER);
    return {
      id: q.id, researchId: q.researchId, description: q.description ?? "", unit: q.unit, quantity: Number(q.quantity), supplier: q.supplier, source: q.source,
      valueCents: reaisToCents(q.value), observations,
      provenance: effectiveQuoteProvenance({ stored: q.provenanceKind, supplierName: q.supplier, legacyMarker, ...(legacyMarker ? { legacyNotes: observations.split(FICTITIOUS_QUOTE_MARKER).join(" ") } : {}) }),
    };
  });
}

/** Pesquisas com origem comprovada pelo registro de promoção (mesma regra dos itens), com o arquivo importado quando houver. */
export async function listPriceSourceResearches(organizationId: number, processId: string): Promise<SourceResearch[]> {
  const db = await getDb();
  if (!db) return [];
  const { researches } = await listPriceResearchProvenance(organizationId, processId);
  const ids = researches.flatMap((r) => (r.importSessionId === null ? [] : [r.importSessionId]));
  const files = ids.length === 0 ? [] : await db.select({ id: importSessions.id, fileName: importSessions.sourceFileName, checksum: importSessions.checksum })
    .from(importSessions).where(and(eq(importSessions.organizationId, organizationId), eq(importSessions.procurementProcessId, processId), inArray(importSessions.id, ids)));
  return researches.map((r) => {
    const file = files.find((f) => f.id === r.importSessionId);
    return { researchId: r.researchId, document: file?.checksum ? { fileName: file.fileName, checksum: file.checksum } : null };
  });
}
