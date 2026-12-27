/**
 * Central de Julgamento Inteligente — tabelas próprias do módulo.
 *
 * Arquivo separado de `drizzle/schema.ts`: o registro no schema raiz e a migration numerada são feitos na integração. O DDL
 * proposto está em `server/db/bidJudgment.proposed.sql` (só tabelas novas; nada existente é alterado).
 *
 * Quatro tabelas: a central de um processo, os documentos recebidos, o texto lido página a página (ponto de retomada) e os
 * registros versionados, que nunca são alterados: cada mudança é uma revisão nova.
 */
import { bigint, datetime, index, int, json, mediumtext, mysqlTable, smallint, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

export const judgmentWorkspaces = mysqlTable("judgment_workspaces", {
  id: varchar("id", { length: 20 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  processId: varchar("process_id", { length: 20 }).notNull(),
  /** `nativo` (edital elaborado aqui) ou `legado` (instrumento vigente importado). */
  origin: varchar("origin", { length: 10 }).notNull(),
  createdBy: int("created_by").notNull(),
  correlationId: varchar("correlation_id", { length: 64 }).notNull(),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
}, (t) => [uniqueIndex("uq_jw_org_process").on(t.organizationId, t.processId)]);

export const judgmentDocuments = mysqlTable("judgment_documents", {
  id: varchar("id", { length: 20 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  workspaceId: varchar("workspace_id", { length: 20 }).notNull(),
  /** Vazio ⇒ documento do certame (edital, TR, retificação, orçamento); senão, o licitante. */
  bidderKey: varchar("bidder_key", { length: 20 }).notNull().default(""),
  role: varchar("role", { length: 24 }).notNull(),
  /** Lote/item a que o documento se refere; vazio ⇒ todos. */
  lot: varchar("lot", { length: 40 }).notNull().default(""),
  fileName: varchar("file_name", { length: 255 }).notNull(),
  mimeType: varchar("mime_type", { length: 160 }).notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  storageKey: varchar("storage_key", { length: 512 }).notNull(),
  /** pendente | lendo | lido | cancelado | falhou */
  status: varchar("status", { length: 12 }).notNull(),
  pagesTotal: smallint("pages_total", { unsigned: true }),
  readerVersion: varchar("reader_version", { length: 40 }).notNull().default(""),
  failureCode: varchar("failure_code", { length: 40 }),
  leaseToken: varchar("lease_token", { length: 36 }),
  leaseUntil: datetime("lease_until", { mode: "date", fsp: 3 }),
  supersedesId: varchar("supersedes_id", { length: 20 }),
  supersededById: varchar("superseded_by_id", { length: 20 }),
  createdBy: int("created_by").notNull(),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
}, (t) => [
  index("ix_jd_org_ws").on(t.organizationId, t.workspaceId, t.bidderKey),
  uniqueIndex("uq_jd_ws_scope_hash").on(t.organizationId, t.workspaceId, t.bidderKey, t.role, t.lot, t.sha256),
]);

export const judgmentDocumentPages = mysqlTable("judgment_document_pages", {
  organizationId: int("organization_id").notNull(),
  documentId: varchar("document_id", { length: 20 }).notNull(),
  page: smallint("page", { unsigned: true }).notNull(),
  /** texto_nativo | ocr | ilegivel | ocr_indisponivel | falha */
  state: varchar("state", { length: 20 }).notNull(),
  confidence: smallint("confidence", { unsigned: true }),
  text: mediumtext("text").notNull(),
  readAt: datetime("read_at", { mode: "date", fsp: 3 }).notNull(),
}, (t) => [uniqueIndex("uq_jp_doc_page").on(t.organizationId, t.documentId, t.page)]);

export const judgmentRecords = mysqlTable("judgment_records", {
  id: varchar("id", { length: 20 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  workspaceId: varchar("workspace_id", { length: 20 }).notNull(),
  kind: varchar("kind", { length: 32 }).notNull(),
  entityKey: varchar("entity_key", { length: 80 }).notNull(),
  revision: int("revision").notNull(),
  payload: json("payload").notNull(),
  payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
  /** regra | ia | pessoa */
  origin: varchar("origin", { length: 8 }).notNull(),
  actorUserId: int("actor_user_id").notNull(),
  correlationId: varchar("correlation_id", { length: 64 }).notNull(),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
}, (t) => [uniqueIndex("uq_jr_entity_revision").on(t.organizationId, t.workspaceId, t.kind, t.entityKey, t.revision)]);
