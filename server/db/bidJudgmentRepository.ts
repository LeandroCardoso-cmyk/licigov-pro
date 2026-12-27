/**
 * Central de Julgamento Inteligente — acesso a dados. Toda consulta filtra por organização E central; registro nunca é
 * alterado nem apagado: `appendRecord` grava a revisão seguinte e a chave única recusa quem partiu de uma revisão antiga.
 */
import { randomUUID } from "crypto";
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { getDb } from "./connection";
import { isDuplicateKeyError } from "./procurement";
import { canonicalDigest, type CanonicalValue } from "../domain/canonicalJson";
import { judgmentDocumentPages, judgmentDocuments, judgmentRecords, judgmentWorkspaces } from "./bidJudgmentSchema";
import type { DocumentRole, PageState, PageText } from "../domain/bidJudgment/types";

export type WorkspaceRow = typeof judgmentWorkspaces.$inferSelect;
export type DocumentRow = typeof judgmentDocuments.$inferSelect;
export type RecordRow = typeof judgmentRecords.$inferSelect;
export type RecordOrigin = "regra" | "ia" | "pessoa";
export interface Scope { readonly organizationId: number; readonly workspaceId: string }
export interface Actor { readonly userId: number; readonly correlationId: string }

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type JudgmentExecutor = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
export const newId = (): string => randomUUID().replace(/-/g, "").slice(0, 20);
export async function database(): Promise<Db> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível." });
  return db;
}
export const conflict = (message = "Outra pessoa alterou este registro. Atualize a tela e tente de novo."): TRPCError => new TRPCError({ code: "CONFLICT", message });
const affected = (r: unknown): number => ((Array.isArray(r) ? r[0] : r) as { affectedRows?: number } | undefined)?.affectedRows ?? 0;

// ─── Central ─────────────────────────────────────────────────────────────────

export async function findWorkspaceByProcess(organizationId: number, processId: string): Promise<WorkspaceRow | null> {
  const db = await database();
  return (await db.select().from(judgmentWorkspaces).where(and(eq(judgmentWorkspaces.organizationId, organizationId), eq(judgmentWorkspaces.processId, processId))).limit(1))[0] ?? null;
}
export async function findWorkspace(s: Scope): Promise<WorkspaceRow | null> {
  const db = await database();
  return (await db.select().from(judgmentWorkspaces).where(and(eq(judgmentWorkspaces.organizationId, s.organizationId), eq(judgmentWorkspaces.id, s.workspaceId))).limit(1))[0] ?? null;
}
/** Uma central por processo: abrir de novo devolve a mesma. */
export async function openWorkspaceRow(p: { organizationId: number; processId: string; origin: "nativo" | "legado" } & Actor): Promise<{ row: WorkspaceRow; created: boolean }> {
  const existing = await findWorkspaceByProcess(p.organizationId, p.processId); if (existing) return { row: existing, created: false };
  const db = await database();
  try {
    await db.insert(judgmentWorkspaces).values({ id: newId(), organizationId: p.organizationId, processId: p.processId, origin: p.origin, createdBy: p.userId, correlationId: p.correlationId.slice(0, 64), createdAt: new Date() });
  } catch (err) { if (!isDuplicateKeyError(err)) throw err; return { row: (await findWorkspaceByProcess(p.organizationId, p.processId))!, created: false }; }
  return { row: (await findWorkspaceByProcess(p.organizationId, p.processId))!, created: true };
}

// ─── Documentos ──────────────────────────────────────────────────────────────

export async function listWorkspaces(organizationId: number): Promise<WorkspaceRow[]> {
  return (await database()).select().from(judgmentWorkspaces).where(eq(judgmentWorkspaces.organizationId, organizationId)).orderBy(asc(judgmentWorkspaces.createdAt)).limit(300);
}
export async function listDocuments(s: Scope, executor?: JudgmentExecutor): Promise<DocumentRow[]> {
  const db = executor ?? await database();
  return db.select().from(judgmentDocuments).where(and(eq(judgmentDocuments.organizationId, s.organizationId), eq(judgmentDocuments.workspaceId, s.workspaceId))).orderBy(asc(judgmentDocuments.createdAt), asc(judgmentDocuments.id));
}
export async function getDocument(s: Scope, id: string): Promise<DocumentRow | null> {
  const db = await database();
  return (await db.select().from(judgmentDocuments).where(and(eq(judgmentDocuments.organizationId, s.organizationId), eq(judgmentDocuments.workspaceId, s.workspaceId), eq(judgmentDocuments.id, id))).limit(1))[0] ?? null;
}

export interface NewDocument {
  readonly bidderKey: string; readonly role: DocumentRole; readonly lot: string; readonly fileName: string; readonly mimeType: string; readonly sizeBytes: number; readonly sha256: string; readonly storageKey: string; readonly supersedesId: string | null;
}
/** O mesmo arquivo no mesmo lugar não entra duas vezes; substituir encadeia os dois documentos e o anterior fica no histórico. */
export async function insertDocument(s: Scope, d: NewDocument, actor: Actor): Promise<{ row: DocumentRow; created: boolean }> {
  const db = await database(); const id = newId();
  try {
    await db.transaction(async (tx) => {
      await tx.insert(judgmentDocuments).values({ ...d, id, organizationId: s.organizationId, workspaceId: s.workspaceId, status: "pendente", createdBy: actor.userId, createdAt: new Date() });
      if (!d.supersedesId) return;
      const r = await tx.update(judgmentDocuments).set({ supersededById: id }).where(and(
        eq(judgmentDocuments.organizationId, s.organizationId), eq(judgmentDocuments.workspaceId, s.workspaceId), eq(judgmentDocuments.id, d.supersedesId),
        eq(judgmentDocuments.bidderKey, d.bidderKey), isNull(judgmentDocuments.supersededById)));
      if (affected(r) !== 1) throw conflict("O documento a substituir não está vigente neste pacote.");
    });
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
    const same = (await listDocuments(s)).find((x) => x.bidderKey === d.bidderKey && x.role === d.role && x.lot === d.lot && x.sha256 === d.sha256);
    if (!same) throw err;
    if (same.supersededById || d.supersedesId) throw conflict("Este mesmo arquivo já foi recebido neste pacote.");
    return { row: same, created: false };
  }
  return { row: (await getDocument(s, id))!, created: true };
}

/** Uma leitura por vez: ganha quem consegue a posse; posse vencida (processo caído) pode ser retomada. */
export async function acquireLease(s: Scope, id: string, token: string, ms: number): Promise<boolean> {
  const db = await database(), now = new Date();
  return affected(await db.update(judgmentDocuments).set({ leaseToken: token, leaseUntil: new Date(now.getTime() + ms), status: "lendo", failureCode: null }).where(and(
    eq(judgmentDocuments.organizationId, s.organizationId), eq(judgmentDocuments.workspaceId, s.workspaceId), eq(judgmentDocuments.id, id),
    inArray(judgmentDocuments.status, ["pendente", "lendo", "falhou"]), or(isNull(judgmentDocuments.leaseUntil), lt(judgmentDocuments.leaseUntil, now))))) === 1;
}
/** Só quem tem a posse e só enquanto a leitura não foi cancelada. */
export async function renewLease(s: Scope, id: string, token: string, ms: number, set: { pagesTotal?: number; readerVersion?: string } = {}): Promise<boolean> {
  const db = await database();
  return affected(await db.update(judgmentDocuments).set({ ...set, leaseUntil: new Date(Date.now() + ms) }).where(and(
    eq(judgmentDocuments.organizationId, s.organizationId), eq(judgmentDocuments.id, id), eq(judgmentDocuments.leaseToken, token), eq(judgmentDocuments.status, "lendo")))) === 1;
}
export async function releaseLease(s: Scope, id: string, token: string, set: { status: "pendente" | "lido" | "falhou"; failureCode?: string | null }): Promise<boolean> {
  const db = await database();
  return affected(await db.update(judgmentDocuments).set({ ...set, leaseToken: null, leaseUntil: null }).where(and(
    eq(judgmentDocuments.organizationId, s.organizationId), eq(judgmentDocuments.id, id), eq(judgmentDocuments.leaseToken, token), eq(judgmentDocuments.status, "lendo")))) === 1;
}
export async function setCancelled(s: Scope, id: string, cancel: boolean): Promise<boolean> {
  const db = await database();
  return affected(await db.update(judgmentDocuments).set(cancel ? { status: "cancelado", leaseToken: null, leaseUntil: null } : { status: "pendente" }).where(and(
    eq(judgmentDocuments.organizationId, s.organizationId), eq(judgmentDocuments.workspaceId, s.workspaceId), eq(judgmentDocuments.id, id),
    inArray(judgmentDocuments.status, cancel ? ["pendente", "lendo", "falhou"] : ["cancelado", "falhou"])))) === 1;
}

/** Página lida é ponto de retomada: grava só se a posse continua valendo, na mesma transação. */
export async function savePages(s: Scope, id: string, token: string, pages: readonly { page: number; state: PageState; confidence: number | null; text: string }[]): Promise<boolean> {
  const db = await database();
  return db.transaction(async (tx) => {
    const held = await tx.select({ id: judgmentDocuments.id }).from(judgmentDocuments).where(and(
      eq(judgmentDocuments.organizationId, s.organizationId), eq(judgmentDocuments.workspaceId, s.workspaceId), eq(judgmentDocuments.id, id), eq(judgmentDocuments.leaseToken, token), eq(judgmentDocuments.status, "lendo"))).for("update");
    if (!held.length) return false;
    if (pages.length) await tx.insert(judgmentDocumentPages).values(pages.map((p) => ({ ...p, organizationId: s.organizationId, documentId: id, readAt: new Date() }))).onDuplicateKeyUpdate({ set: { page: sql`page` } });
    return true;
  });
}
/** Descarta só as páginas sem leitura (OCR indisponível ou falha), para uma nova tentativa. Texto lido nunca é apagado. */
export async function clearRetryablePages(s: Scope, id: string): Promise<number> {
  const db = await database();
  return db.transaction(async (tx) => {
    const r = await tx.update(judgmentDocuments).set({ status: "pendente", failureCode: null }).where(and(eq(judgmentDocuments.organizationId, s.organizationId), eq(judgmentDocuments.workspaceId, s.workspaceId),
      eq(judgmentDocuments.id, id), inArray(judgmentDocuments.status, ["lido", "falhou"])));
    if (affected(r) !== 1) return 0;
    return affected(await tx.delete(judgmentDocumentPages).where(and(eq(judgmentDocumentPages.organizationId, s.organizationId), eq(judgmentDocumentPages.documentId, id), inArray(judgmentDocumentPages.state, ["ocr_indisponivel", "falha"]))));
  });
}
export async function pageStates(s: Scope, ids: readonly string[]): Promise<{ documentId: string; page: number; state: PageState; confidence: number | null }[]> {
  if (!ids.length) return []; const db = await database();
  const rows = await db.select({ documentId: judgmentDocumentPages.documentId, page: judgmentDocumentPages.page, state: judgmentDocumentPages.state, confidence: judgmentDocumentPages.confidence }).from(judgmentDocumentPages)
    .innerJoin(judgmentDocuments, and(eq(judgmentDocuments.id, judgmentDocumentPages.documentId), eq(judgmentDocuments.organizationId, judgmentDocumentPages.organizationId)))
    .where(and(eq(judgmentDocumentPages.organizationId, s.organizationId), eq(judgmentDocuments.workspaceId, s.workspaceId), inArray(judgmentDocumentPages.documentId, [...ids])));
  return rows as { documentId: string; page: number; state: PageState; confidence: number | null }[];
}
/** Texto das páginas, na ordem dos documentos pedidos. O vínculo com a central é conferido no banco. */
export async function loadPages(s: Scope, docs: readonly Pick<DocumentRow, "id" | "fileName">[], only?: { page: number }): Promise<PageText[]> {
  if (!docs.length) return []; const db = await database();
  const rows = await db.select({ documentId: judgmentDocumentPages.documentId, page: judgmentDocumentPages.page, state: judgmentDocumentPages.state, confidence: judgmentDocumentPages.confidence, text: judgmentDocumentPages.text }).from(judgmentDocumentPages)
    .innerJoin(judgmentDocuments, and(eq(judgmentDocuments.id, judgmentDocumentPages.documentId), eq(judgmentDocuments.organizationId, judgmentDocumentPages.organizationId)))
    .where(and(eq(judgmentDocumentPages.organizationId, s.organizationId), eq(judgmentDocuments.workspaceId, s.workspaceId), inArray(judgmentDocumentPages.documentId, docs.map((d) => d.id)), ...(only ? [eq(judgmentDocumentPages.page, only.page)] : [])));
  const order = new Map(docs.map((d, i) => [d.id, { i, name: d.fileName }]));
  return rows.map((r) => ({ ...r, state: r.state as PageState, fileName: order.get(r.documentId)!.name })).sort((a, b) => order.get(a.documentId)!.i - order.get(b.documentId)!.i || a.page - b.page);
}

// ─── Registros versionados ───────────────────────────────────────────────────

export interface NewRecord { readonly kind: string; readonly entityKey: string; readonly expectedRevision: number; readonly payload: unknown; readonly origin: RecordOrigin }
/** `expectedRevision` é a revisão que o autor viu (0 ⇒ nenhuma). Divergiu ⇒ CONFLICT e nada é gravado. */
export async function appendRecords(s: Scope, records: readonly NewRecord[], actor: Actor, executor?: JudgmentExecutor): Promise<void> {
  if (!records.length) return;
  const run = async (tx: JudgmentExecutor) => {
    // Ordem fixa das chaves: duas gravações simultâneas não se travam em cruz.
    for (const r of [...records].sort((a, b) => (`${a.kind}|${a.entityKey}` < `${b.kind}|${b.entityKey}` ? -1 : 1))) {
      const top = (await tx.select({ v: sql<number | string | null>`max(${judgmentRecords.revision})` }).from(judgmentRecords).where(and(
        eq(judgmentRecords.organizationId, s.organizationId), eq(judgmentRecords.workspaceId, s.workspaceId), eq(judgmentRecords.kind, r.kind), eq(judgmentRecords.entityKey, r.entityKey))))[0]?.v;
      if (Number(top ?? 0) !== r.expectedRevision) throw conflict();
      await tx.insert(judgmentRecords).values({
        id: newId(), organizationId: s.organizationId, workspaceId: s.workspaceId, kind: r.kind, entityKey: r.entityKey, revision: r.expectedRevision + 1, payload: r.payload,
        payloadHash: canonicalDigest(r.payload as CanonicalValue), origin: r.origin, actorUserId: actor.userId, correlationId: actor.correlationId.slice(0, 64), createdAt: new Date(),
      });
    }
  };
  try { if (executor) await run(executor); else await (await database()).transaction(run); } catch (err) { if (isDuplicateKeyError(err)) throw conflict(); throw err; }
}

/** Revisão vigente de cada entidade dos tipos pedidos. */
export async function currentRecords(s: Scope, kinds: readonly string[]): Promise<RecordRow[]> {
  const db = await database();
  const top = db.select({ kind: judgmentRecords.kind, entityKey: judgmentRecords.entityKey, revision: sql<number>`max(${judgmentRecords.revision})`.as("top_revision") }).from(judgmentRecords)
    .where(and(eq(judgmentRecords.organizationId, s.organizationId), eq(judgmentRecords.workspaceId, s.workspaceId), inArray(judgmentRecords.kind, [...kinds]))).groupBy(judgmentRecords.kind, judgmentRecords.entityKey).as("top");
  const rows = await db.select({ r: judgmentRecords }).from(judgmentRecords).innerJoin(top, and(eq(judgmentRecords.kind, top.kind), eq(judgmentRecords.entityKey, top.entityKey), eq(judgmentRecords.revision, top.revision)))
    .where(and(eq(judgmentRecords.organizationId, s.organizationId), eq(judgmentRecords.workspaceId, s.workspaceId))).orderBy(asc(judgmentRecords.kind), asc(judgmentRecords.entityKey));
  return rows.map((x) => x.r);
}
/** As 200 revisões mais recentes, da mais antiga para a mais nova. */
export async function recordHistory(s: Scope, kind: string, entityKey: string): Promise<RecordRow[]> {
  const db = await database();
  return (await db.select().from(judgmentRecords).where(and(eq(judgmentRecords.organizationId, s.organizationId), eq(judgmentRecords.workspaceId, s.workspaceId), eq(judgmentRecords.kind, kind), eq(judgmentRecords.entityKey, entityKey)))
    .orderBy(desc(judgmentRecords.revision)).limit(200)).reverse();
}
