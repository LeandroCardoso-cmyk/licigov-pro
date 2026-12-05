/**
 * PROMPT 14.3 — leitura (somente) do rascunho canônico revisável (`generated_documents`) POR ID e do seu ledger append-only de alterações
 * materiais (`generated_document_edits`), base da REFERÊNCIA PRELIMINAR exata (id + revisão + hash). Tenant-scoped por construção:
 * rascunho de outra organização é indistinguível de inexistente. Sem escrita.
 */
import { and, asc, eq } from "drizzle-orm";
import { generatedDocumentEditsTable, generatedDocumentsTable } from "../../drizzle/schema";
import { getDb } from "./connection";

export interface DraftSnapshotRow {
  readonly id: string;
  readonly organizationId: number;
  readonly processId: string;
  readonly kind: string;
  readonly title: string;
  readonly content: string;
  readonly status: string;
  readonly sources: string[];
}

function parseArr(raw: string | null): string[] {
  if (!raw) return [];
  try { const p = JSON.parse(raw); return Array.isArray(p) ? p.filter((x): x is string => typeof x === "string") : []; } catch { return []; }
}

export async function getDraftById(organizationId: number, draftId: string): Promise<DraftSnapshotRow | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(generatedDocumentsTable)
    .where(and(eq(generatedDocumentsTable.id, draftId), eq(generatedDocumentsTable.organizationId, organizationId))).limit(1);
  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    id: r.id, organizationId: r.organizationId, processId: r.processId, kind: r.kind, title: r.title, content: r.content ?? "",
    status: r.status, sources: parseArr(r.sources),
  };
}

/** Rascunho canônico (único por processo + tipo) — o candidato preliminar que a tela oferece. */
export async function getDraftByProcessKind(organizationId: number, processId: string, kind: string): Promise<DraftSnapshotRow | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select({ id: generatedDocumentsTable.id }).from(generatedDocumentsTable)
    .where(and(eq(generatedDocumentsTable.organizationId, organizationId), eq(generatedDocumentsTable.processId, processId), eq(generatedDocumentsTable.kind, kind)))
    .limit(1);
  return rows.length ? getDraftById(organizationId, rows[0].id) : null;
}

/** Hashes do ledger append-only do rascunho, na ordem de inserção (para a revisão ordinal). */
export async function listDraftEditHashes(organizationId: number, draftId: string): Promise<Array<{ previousContentHash: string; newContentHash: string }>> {
  const db = await getDb();
  if (!db) return [];
  return db.select({ previousContentHash: generatedDocumentEditsTable.previousContentHash, newContentHash: generatedDocumentEditsTable.newContentHash })
    .from(generatedDocumentEditsTable)
    .where(and(eq(generatedDocumentEditsTable.organizationId, organizationId), eq(generatedDocumentEditsTable.generatedDocumentId, draftId)))
    .orderBy(asc(generatedDocumentEditsTable.id));
}
