/**
 * PROMPT 14.3 — leitura (somente) do rascunho canônico revisável (`generated_documents`) POR ID e do seu ledger append-only de alterações
 * materiais (`generated_document_edits`), base da REFERÊNCIA PRELIMINAR exata (id + revisão + hash). Tenant-scoped por construção:
 * rascunho de outra organização é indistinguível de inexistente. Sem escrita (as leituras travantes servem ao ponto de consistência).
 */
import { and, asc, eq } from "drizzle-orm";
import { generatedDocumentEditsTable, generatedDocumentsTable } from "../../drizzle/schema";
import { getDb } from "./connection";
import { draftContentHash } from "../domain/generatedDocument";
import { inlineText } from "../domain/institutionalTemplates/composerShared";
import {
  PRELIMINARY_DRAFT_KIND, assessDraftHistory, type ObservedPreliminaryDraft, type PreliminaryDocumentReference,
} from "../domain/institutionalTemplates/preliminaryReference";
import { TR_PARAMS_DIGEST_RE } from "../domain/trStructuredParams";

/** Executor transacional mínimo (Drizzle MySQL) — o mesmo `tx` da escrita da composição. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LockingExecutor = any;

export interface DraftSnapshotRow {
  readonly id: string;
  readonly organizationId: number;
  readonly processId: string;
  readonly kind: string;
  readonly title: string;
  readonly content: string;
  readonly status: string;
  readonly sources: string[];
  /** Originador registrado (C.4B.3A). `null` ⇒ rascunho de origem legada (anterior ao contrato de proveniência). */
  readonly authorUserId: number | null;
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
    status: r.status, sources: parseArr(r.sources), authorUserId: r.authorUserId ?? null,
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

/**
 * OPERATIONAL-CLOSURE-01 (Frente B) — TODOS os rascunhos do processo + tipo (um por sujeito documental quando o tipo tem sujeito, ex.: um
 * por contrato), em ordem determinística. Para os tipos sem sujeito há no máximo um (o canônico).
 */
export async function listDraftsByProcessKind(organizationId: number, processId: string, kind: string): Promise<DraftSnapshotRow[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select({ id: generatedDocumentsTable.id }).from(generatedDocumentsTable)
    .where(and(eq(generatedDocumentsTable.organizationId, organizationId), eq(generatedDocumentsTable.processId, processId), eq(generatedDocumentsTable.kind, kind)))
    .orderBy(generatedDocumentsTable.id);
  const out: DraftSnapshotRow[] = [];
  for (const r of rows) { const d = await getDraftById(organizationId, r.id); if (d) out.push(d); }
  return out;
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

/**
 * DOC-EXPORT-01 — ledger COMPLETO (com o conteúdo anterior de cada alteração) para recuperar o snapshot exato de uma revisão.
 * Somente leitura; tenant-scoped (outro órgão ≡ inexistente); ordem de inserção.
 */
export async function listDraftEditsWithContent(
  organizationId: number, draftId: string,
): Promise<Array<{ previousContentHash: string; newContentHash: string; previousContent: string | null }>> {
  const db = await getDb();
  if (!db) return [];
  return db.select({
    previousContentHash: generatedDocumentEditsTable.previousContentHash,
    newContentHash: generatedDocumentEditsTable.newContentHash,
    previousContent: generatedDocumentEditsTable.previousContent,
  })
    .from(generatedDocumentEditsTable)
    .where(and(eq(generatedDocumentEditsTable.organizationId, organizationId), eq(generatedDocumentEditsTable.generatedDocumentId, draftId)))
    .orderBy(asc(generatedDocumentEditsTable.id));
}

/**
 * PROMPT 14.3.1 (Frente A) — PONTO DE CONSISTÊNCIA: trava a minuta e lê o seu ledger DENTRO da transação que persiste a composição.
 *
 * O lock usa EXATAMENTE o caminho de acesso dos escritores da minuta (`applyDraftContentMutationTx`, recomposição/revinculação governadas):
 * `WHERE organização + processo + tipo … FOR UPDATE`, pelo mesmo índice e na mesma ordem. Assim, (1) até o commit desta transação nenhuma
 * alteração da minuta é possível — o escritor espera — e a leitura travante enxerga o último estado COMMITADO; (2) não há ciclo de locks:
 * um lock direto pela PK (S) seguido da varredura do índice da organização para o rascunho composto formava DEADLOCK com a edição humana
 * do TR (reproduzido no smoke P3; a vítima era a edição). O lock é exclusivo e curto: só a etapa de persistência, sem IA/composição/exportação.
 * `null` ⇒ a minuta não existe NESTE tenant/processo/tipo com o id informado.
 */
export async function lockDraftForReference(
  tx: LockingExecutor, organizationId: number, processId: string, kind: string, draftId: string,
): Promise<{ draft: DraftSnapshotRow; ledger: Array<{ previousContentHash: string; newContentHash: string }> } | null> {
  const rows = await tx.select().from(generatedDocumentsTable)
    .where(and(eq(generatedDocumentsTable.processId, processId), eq(generatedDocumentsTable.organizationId, organizationId), eq(generatedDocumentsTable.kind, kind)))
    .for("update").limit(1);
  if (rows.length !== 1 || rows[0].id !== draftId) return null;
  const r = rows[0];
  const ledger = await tx.select({ previousContentHash: generatedDocumentEditsTable.previousContentHash, newContentHash: generatedDocumentEditsTable.newContentHash })
    .from(generatedDocumentEditsTable)
    // Leitura SEM lock (auditoria 14.3.1): todo escritor do ledger desta minuta trava ANTES a linha da minuta (já em X aqui), então o
    // snapshot criado após o lock enxerga o histórico final; um FOR SHARE travaria gaps do índice de escopo (org, processo, tipo,
    // criado_em) e poderia formar ciclo com a edição de OUTRA minuta do processo (p.ex. o Edital).
    .where(and(eq(generatedDocumentEditsTable.organizationId, organizationId), eq(generatedDocumentEditsTable.processId, r.processId),
      eq(generatedDocumentEditsTable.kind, r.kind), eq(generatedDocumentEditsTable.generatedDocumentId, draftId)))
    .orderBy(asc(generatedDocumentEditsTable.id));
  return {
    draft: {
      id: r.id, organizationId: r.organizationId, processId: r.processId, kind: r.kind, title: r.title, content: r.content ?? "",
      status: r.status, sources: parseArr(r.sources), authorUserId: r.authorUserId ?? null,
    },
    ledger,
  };
}

/** Marcador `trparams:` (digest dos Parâmetros estruturados do TR) gravado nas fontes da minuta; o último válido vale. */
export function structuredParamsMarker(sources: readonly string[]): string | null {
  const m = sources.filter((x) => x.startsWith("trparams:")).pop();
  const d = m ? m.slice("trparams:".length) : null;
  return d && TR_PARAMS_DIGEST_RE.test(d) ? d : null;
}

/**
 * PROMPT 14.3.1 — estado da minuta referenciada OBSERVADO sob lock, normalizado como o composer o registra no M1. `null` ⇒ a minuta não
 * existe neste tenant, neste processo e neste tipo (outro processo/tipo/tenant é indistinguível de inexistente).
 */
export async function observeDraftForReferenceTx(
  tx: LockingExecutor, organizationId: number, processId: string, ref: Pick<PreliminaryDocumentReference, "documentId" | "kind">,
): Promise<ObservedPreliminaryDraft | null> {
  const kind = PRELIMINARY_DRAFT_KIND[ref.kind];
  if (!kind) return null;
  const locked = await lockDraftForReference(tx, organizationId, processId, kind, ref.documentId);
  if (!locked) return null;
  const contentHash = draftContentHash(locked.draft.content);
  return {
    processId: locked.draft.processId, kind: locked.draft.kind, status: locked.draft.status, contentHash,
    title: inlineText(locked.draft.title || (PRELIMINARY_DRAFT_KIND[ref.kind] ?? "").toUpperCase()),
    history: assessDraftHistory(locked.ledger, contentHash, { governedOrigin: locked.draft.authorUserId !== null }),
    structuredParamsDigest: structuredParamsMarker(locked.draft.sources),
  };
}
