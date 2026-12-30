/**
 * RC-5.1 (correção) — "Tirar Dúvidas" · Repository MySQL (fonte de verdade).
 *
 * Persistência real (Drizzle/MySQL) das consultas institucionais e das fontes utilizadas. Padrão
 * getDb(): degrada graciosamente sem DB (retorna null/[]/no-op). Multi-tenant por organization_id —
 * TODA query exige tenantId como boundary; nenhum método busca por id sem validar o tenant.
 */

import { and, desc, eq, gte, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { getDb } from "./connection";
import { institutionalConsultationsTable, institutionalConsultationSourcesTable, organizations, tenantFeatureFlags } from "../../drizzle/schema";
import {
  CONSULTATION_COST_WINDOW_MS, CONSULTATION_TEMPORARY_LIMIT_FLAG, CONSULTATION_TEMPORARY_WINDOW_MS, ConsultationAlreadyExecutedError, decideCostReservation, parseCostGuard, readCostGuard,
} from "../domain/consultationCostGuard";
import type { ConsultationRecord, ConsultationSource, ConsultationRepository, ConsultationStatus, ListOpts } from "../domain/institutionalConsultation";

type Row = typeof institutionalConsultationsTable.$inferSelect;
type SrcRow = typeof institutionalConsultationSourcesTable.$inferSelect;

/**
 * Conversão de data na FRONTEIRA DO BANCO: as colunas são `DATETIME(3)` (sem timezone) e o MySQL
 * NÃO aceita o separador "T" nem o sufixo "Z" do ISO 8601. O domínio/frontend usam ISO (UTC); aqui
 * convertemos para o formato aceito pelo MySQL na escrita e de volta para ISO na leitura.
 *   ISO  "2026-07-18T01:50:16.293Z"  ⇄  DB  "2026-07-18 01:50:16.293"
 */
export function toDbDatetime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}.${p(d.getUTCMilliseconds(), 3)}`;
}
export function fromDbDatetime(v: string | null | undefined): string | null {
  if (!v) return null;
  if (v.includes("T")) return v.endsWith("Z") ? v : `${v}Z`;
  return `${v.replace(" ", "T")}Z`;
}

export function rowToRecord(r: Row): ConsultationRecord {
  return {
    id: r.id, tenantId: r.organizationId, userId: r.userId, question: r.question ?? "", normalizedQuestion: r.normalizedQuestion ?? "",
    answer: r.answer ?? "", status: r.status as ConsultationStatus, limitationReason: r.limitationReason,
    contextPackageVersion: r.contextPackageVersion, contextReplayHash: r.contextReplayHash, executionId: r.executionId,
    answerId: r.answerId, replayId: r.replayId ?? null, replayOfExecutionId: r.replayOfExecutionId ?? null,
    correlationId: r.correlationId, businessDomain: r.businessDomain, taskType: r.taskType,
    documentsCount: r.documentsCount, passagesCount: r.passagesCount, retrievalDurationMs: r.retrievalDurationMs,
    executionDurationMs: r.executionDurationMs, totalDurationMs: r.totalDurationMs, contextSnapshot: r.contextSnapshot ?? null,
    errorCode: r.errorCode, errorMessage: r.errorMessage, createdAt: fromDbDatetime(r.createdAt) ?? "", startedAt: fromDbDatetime(r.startedAt),
    completedAt: fromDbDatetime(r.completedAt), failedAt: fromDbDatetime(r.failedAt), updatedAt: fromDbDatetime(r.updatedAt) ?? "",
    conversationId: r.conversationId ?? null, conversationTurn: r.conversationTurn ?? null,
  };
}
function rowToSource(r: SrcRow): ConsultationSource {
  return {
    id: r.id, tenantId: r.organizationId, consultationId: r.consultationId, documentId: r.documentId,
    documentVersion: r.documentVersion, documentTitle: r.documentTitle, documentType: r.documentType, authority: r.authority,
    jurisdiction: r.jurisdiction, bindingLevel: r.bindingLevel, citation: r.citation, passage: r.passage ?? "",
    lineage: r.lineage, sourceOrder: r.sourceOrder, createdAt: fromDbDatetime(r.createdAt) ?? "",
  };
}
export function recordValues(rec: ConsultationRecord) {
  return {
    id: rec.id, organizationId: rec.tenantId, userId: rec.userId, question: rec.question, normalizedQuestion: rec.normalizedQuestion,
    answer: rec.answer, status: rec.status, limitationReason: rec.limitationReason, contextPackageVersion: rec.contextPackageVersion,
    contextReplayHash: rec.contextReplayHash, executionId: rec.executionId, answerId: rec.answerId, replayId: rec.replayId,
    replayOfExecutionId: rec.replayOfExecutionId, correlationId: rec.correlationId, businessDomain: rec.businessDomain, taskType: rec.taskType,
    documentsCount: rec.documentsCount, passagesCount: rec.passagesCount, retrievalDurationMs: rec.retrievalDurationMs,
    executionDurationMs: rec.executionDurationMs, totalDurationMs: rec.totalDurationMs, contextSnapshot: rec.contextSnapshot,
    errorCode: rec.errorCode, errorMessage: rec.errorMessage, createdAt: toDbDatetime(rec.createdAt) ?? undefined, startedAt: toDbDatetime(rec.startedAt),
    completedAt: toDbDatetime(rec.completedAt), failedAt: toDbDatetime(rec.failedAt), updatedAt: toDbDatetime(rec.updatedAt) ?? undefined,
    conversationId: rec.conversationId ?? null, conversationTurn: rec.conversationTurn ?? null,
  };
}

export const mysqlConsultationRepository: ConsultationRepository = {
  async createConsultation(rec) {
    const db = await getDb();
    if (!db) return rec;
    // EXCLUSIVA: uma consulta por id. Reaproveitar o registro deixaria uma 2ª execução apagar a resposta e o débito da 1ª.
    try {
      await db.insert(institutionalConsultationsTable).values(recordValues(rec));
    } catch (e) {
      const code = (x: unknown): unknown => (x as { code?: unknown } | null | undefined)?.code;
      if (code(e) === "ER_DUP_ENTRY" || code((e as { cause?: unknown }).cause) === "ER_DUP_ENTRY") throw new ConsultationAlreadyExecutedError();
      throw e;
    }
    return rec;
  },

  async markProcessing(tenantId, id, startedAt) {
    const db = await getDb();
    if (!db) return;
    const started = toDbDatetime(startedAt) ?? undefined;
    await db.update(institutionalConsultationsTable).set({ status: "processing", startedAt: started, updatedAt: started })
      .where(and(eq(institutionalConsultationsTable.id, id), eq(institutionalConsultationsTable.organizationId, tenantId)));
  },

  async saveSources(sources) {
    const db = await getDb();
    if (!db || sources.length === 0) return;
    for (const s of sources) {
      await db.insert(institutionalConsultationSourcesTable).values({
        id: s.id, organizationId: s.tenantId, consultationId: s.consultationId, documentId: s.documentId,
        documentVersion: s.documentVersion, documentTitle: s.documentTitle, documentType: s.documentType, authority: s.authority,
        jurisdiction: s.jurisdiction, bindingLevel: s.bindingLevel, citation: s.citation, passage: s.passage,
        lineage: s.lineage, sourceOrder: s.sourceOrder, createdAt: toDbDatetime(s.createdAt) ?? undefined,
      }).onDuplicateKeyUpdate({ set: { citation: s.citation, sourceOrder: s.sourceOrder } });
    }
  },

  async completeConsultation(rec, sources) {
    const db = await getDb();
    if (!db) return rec;
    // Ordem transacional: persiste fontes ANTES de marcar concluída (sem estado falsamente completo).
    await this.saveSources(sources);
    await db.update(institutionalConsultationsTable).set({
      answer: rec.answer, status: rec.status, limitationReason: rec.limitationReason, contextPackageVersion: rec.contextPackageVersion,
      contextReplayHash: rec.contextReplayHash, answerId: rec.answerId, replayId: rec.replayId, replayOfExecutionId: rec.replayOfExecutionId,
      documentsCount: rec.documentsCount, passagesCount: rec.passagesCount, retrievalDurationMs: rec.retrievalDurationMs,
      executionDurationMs: rec.executionDurationMs, totalDurationMs: rec.totalDurationMs, contextSnapshot: rec.contextSnapshot,
      completedAt: toDbDatetime(rec.completedAt), updatedAt: toDbDatetime(rec.updatedAt) ?? undefined,
    }).where(and(eq(institutionalConsultationsTable.id, rec.id), eq(institutionalConsultationsTable.organizationId, rec.tenantId)));
    return rec;
  },

  async failConsultation(tenantId, id, errorCode, errorMessage, failedAt) {
    const db = await getDb();
    if (!db) return;
    const failed = toDbDatetime(failedAt) ?? undefined;
    await db.update(institutionalConsultationsTable).set({ status: "failed", errorCode, errorMessage, failedAt: failed, updatedAt: failed })
      .where(and(eq(institutionalConsultationsTable.id, id), eq(institutionalConsultationsTable.organizationId, tenantId)));
  },

  async findByIdForTenant(tenantId, id) {
    const db = await getDb();
    if (!db) return null;
    const rows = await db.select().from(institutionalConsultationsTable)
      .where(and(eq(institutionalConsultationsTable.id, id), eq(institutionalConsultationsTable.organizationId, tenantId))).limit(1);
    return rows.length ? rowToRecord(rows[0]) : null;
  },

  async getSourcesForTenant(tenantId, consultationId) {
    const db = await getDb();
    if (!db) return [];
    const rows = await db.select().from(institutionalConsultationSourcesTable)
      .where(and(eq(institutionalConsultationSourcesTable.consultationId, consultationId), eq(institutionalConsultationSourcesTable.organizationId, tenantId)));
    return rows.map(rowToSource).sort((a, b) => a.sourceOrder - b.sourceOrder);
  },

  async listByTenant(tenantId, opts: ListOpts = {}) {
    const db = await getDb();
    if (!db) return [];
    const rows = await db.select().from(institutionalConsultationsTable)
      .where(and(
        eq(institutionalConsultationsTable.organizationId, tenantId),
        opts.viewerUserId === undefined ? undefined
          : or(isNull(institutionalConsultationsTable.conversationId), eq(institutionalConsultationsTable.userId, opts.viewerUserId)),
      ))
      .orderBy(desc(institutionalConsultationsTable.createdAt)).limit(opts.limit ?? 50).offset(opts.offset ?? 0);
    return rows.map(rowToRecord);
  },

  async listByUserForTenant(tenantId, userId, opts: ListOpts = {}) {
    const db = await getDb();
    if (!db) return [];
    const rows = await db.select().from(institutionalConsultationsTable)
      .where(and(eq(institutionalConsultationsTable.organizationId, tenantId), eq(institutionalConsultationsTable.userId, userId)))
      .orderBy(desc(institutionalConsultationsTable.createdAt)).limit(opts.limit ?? 50).offset(opts.offset ?? 0);
    return rows.map(rowToRecord);
  },

  async findReplayCandidate(tenantId, contextReplayHash) {
    const db = await getDb();
    if (!db) return null;
    const rows = await db.select().from(institutionalConsultationsTable)
      .where(and(eq(institutionalConsultationsTable.organizationId, tenantId), eq(institutionalConsultationsTable.contextReplayHash, contextReplayHash), eq(institutionalConsultationsTable.status, "completed")))
      .orderBy(desc(institutionalConsultationsTable.createdAt)).limit(1);
    return rows.length ? rowToRecord(rows[0]) : null;
  },

  async verifyTenantOwnership(tenantId, id) {
    const db = await getDb();
    if (!db) return false;
    const rows = await db.select({ id: institutionalConsultationsTable.id }).from(institutionalConsultationsTable)
      .where(and(eq(institutionalConsultationsTable.id, id), eq(institutionalConsultationsTable.organizationId, tenantId))).limit(1);
    return rows.length > 0;
  },

  /** Trava a linha do ÓRGÃO: reservas simultâneas (outra conversa, outra rota, outro processo) entram em fila e nenhuma lê saldo velho. */
  async reserveCost(tenantId, id, limits, at) {
    const db = await getDb();
    if (!db) throw new Error("Banco de dados indisponível para reservar o custo da consulta.");
    const t = institutionalConsultationsTable;
    return db.transaction(async (tx) => {
      const [org] = await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, tenantId)).for("update");
      if (!org) throw new Error("Órgão não encontrado para reservar o custo da consulta.");
      const [own] = await tx.select({ snapshot: t.contextSnapshot }).from(t).where(and(eq(t.id, id), eq(t.organizationId, tenantId))).for("update");
      if (!own) throw new Error("Consulta não encontrada para reservar o custo.");
      // Limite temporário: lido AQUI, sem o cache de flags e na mesma transação. Vale só a linha do próprio órgão (a flag global não liga
      // nada) e só o desligamento explícito o encerra: expiração ou percentual não devolvem saldo. Falha de leitura recusa a reserva.
      const [flag] = await tx.select({ enabled: tenantFeatureFlags.enabled }).from(tenantFeatureFlags)
        .where(and(eq(tenantFeatureFlags.organizationId, tenantId), eq(tenantFeatureFlags.flagName, CONSULTATION_TEMPORARY_LIMIT_FLAG)));
      const temporaryLimit = flag !== undefined && flag.enabled !== false;
      // Só o trecho do débito sai do banco. Margem na data: a reserva é posterior à criação do registro; a janela exata é decidida no domínio.
      const since = toDbDatetime(new Date(at.getTime() - (temporaryLimit ? CONSULTATION_TEMPORARY_WINDOW_MS : CONSULTATION_COST_WINDOW_MS) - 60 * 60_000).toISOString())!;
      const rows = await tx.select({
        guard: sql<unknown>`CASE WHEN JSON_VALID(${t.contextSnapshot}) THEN JSON_EXTRACT(${t.contextSnapshot}, '$.costGuard') ELSE CAST('"invalid"' AS JSON) END`,
      }).from(t).where(and(eq(t.organizationId, tenantId), gte(t.createdAt, since), ne(t.id, id), isNotNull(t.contextSnapshot)));
      const outcome = decideCostReservation(
        readCostGuard(own.snapshot),
        rows.map((r) => parseCostGuard(typeof r.guard === "string" && r.guard.startsWith("{") ? JSON.parse(r.guard) : r.guard)),
        limits, at, temporaryLimit,
      );
      if (outcome.status === "granted") {
        await tx.update(t).set({ contextSnapshot: JSON.stringify({ costGuard: outcome.guard }) }).where(and(eq(t.id, id), eq(t.organizationId, tenantId)));
      }
      return outcome;
    });
  },

  async settleCost(tenantId, id, guard) {
    const db = await getDb();
    if (!db) throw new Error("Banco de dados indisponível para liquidar o custo da consulta.");
    await db.update(institutionalConsultationsTable).set({ contextSnapshot: JSON.stringify({ costGuard: guard }) })
      .where(and(eq(institutionalConsultationsTable.id, id), eq(institutionalConsultationsTable.organizationId, tenantId)));
  },
};
