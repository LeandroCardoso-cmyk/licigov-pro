import { eq, and, or, gte, lt, asc, desc, sql, type SQL } from "drizzle-orm";
import {
  directContractLegalArticles, directContracts, InsertDirectContract,
  directContractDocuments, InsertDirectContractDocument,
  directContractQuotations, InsertDirectContractQuotation,
  platforms, platformChecklists,
  directContractAuditLogs, InsertDirectContractAuditLog,
  directContractChecklistProgress, InsertDirectContractChecklistProgress,
} from "../../drizzle/schema";
import { getDb } from "./connection";
import { correctLegacyLegalArticle } from "../domain/legalReference/legacyDispensaValue";

type DirectContractStatus = (typeof directContracts.$inferSelect)["status"];
type DirectContractAuditAction = (typeof directContractAuditLogs.$inferSelect)["action"];

export async function getLegalArticles(type?: "dispensa" | "inexigibilidade") {
  const db = await getDb();
  if (!db) return [];
  const conditions: ReturnType<typeof eq>[] = [eq(directContractLegalArticles.isActive, true)];
  if (type) conditions.push(eq(directContractLegalArticles.type, type));
  return (await db.select().from(directContractLegalArticles).where(and(...conditions))).map(correctLegacyLegalArticle);
}

export async function getLegalArticleById(id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db.select().from(directContractLegalArticles).where(eq(directContractLegalArticles.id, id)).limit(1);
  return result[0] ? correctLegacyLegalArticle(result[0]) : null;
}

export async function createDirectContract(data: InsertDirectContract) {
  const db = await getDb();
  if (!db) return null;
  const result = await db.insert(directContracts).values(data);
  return await getDirectContractById(result[0].insertId);
}

/**
 * RC-LEGAL-SEC-001 — INSEGURA (sem filtro de organização). Mantida para os
 * consumidores externos pré-existentes (`directContractsRouter.ts` e todo o
 * domínio de contratação direta — geração de termos, auditoria, documentos —,
 * fora do escopo desta sprint). NÃO usar em código novo fora desse domínio —
 * para leituras institucionais cross-router, usar
 * `getDirectContractByIdForOrganization` abaixo.
 */
export async function getDirectContractById(id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select({ directContract: directContracts, legalArticle: directContractLegalArticles, platform: platforms })
    .from(directContracts)
    .leftJoin(directContractLegalArticles, eq(directContracts.legalArticleId, directContractLegalArticles.id))
    .leftJoin(platforms, eq(directContracts.platformId, platforms.id))
    .where(eq(directContracts.id, id))
    .limit(1);
  if (!result[0]) return null;
  return { ...result[0].directContract, legalArticle: result[0].legalArticle, platform: result[0].platform };
}

/** RC-LEGAL-SEC-001 — organizationId obrigatório; nunca aceitar do cliente sem resolução no servidor. */
export async function getDirectContractByIdForOrganization(id: number, organizationId: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select({ directContract: directContracts, legalArticle: directContractLegalArticles, platform: platforms })
    .from(directContracts)
    .leftJoin(directContractLegalArticles, eq(directContracts.legalArticleId, directContractLegalArticles.id))
    .leftJoin(platforms, eq(directContracts.platformId, platforms.id))
    .where(and(eq(directContracts.id, id), eq(directContracts.organizationId, organizationId)))
    .limit(1);
  if (!result[0]) return null;
  return { ...result[0].directContract, legalArticle: result[0].legalArticle, platform: result[0].platform };
}

export async function listDirectContracts(userId: number, filters?: {
  type?: "dispensa" | "inexigibilidade";
  status?: string;
  year?: number;
}) {
  const db = await getDb();
  if (!db) return [];
  const conditions: SQL[] = [eq(directContracts.createdBy, userId)];
  if (filters?.type) conditions.push(eq(directContracts.type, filters.type));
  if (filters?.status) conditions.push(eq(directContracts.status, filters.status as DirectContractStatus));
  if (filters?.year) conditions.push(eq(directContracts.year, filters.year));
  const results = await db
    .select({ directContract: directContracts, legalArticle: directContractLegalArticles, platform: platforms })
    .from(directContracts)
    .leftJoin(directContractLegalArticles, eq(directContracts.legalArticleId, directContractLegalArticles.id))
    .leftJoin(platforms, eq(directContracts.platformId, platforms.id))
    .where(and(...conditions))
    .orderBy(desc(directContracts.createdAt));
  return results.map((row) => ({ ...row.directContract, legalArticle: row.legalArticle, platform: row.platform }));
}

export async function updateDirectContract(id: number, data: Partial<InsertDirectContract>) {
  const db = await getDb();
  if (!db) return null;
  await db.update(directContracts).set({ ...data, updatedAt: new Date() }).where(eq(directContracts.id, id));
  return await getDirectContractById(id);
}

export async function createDirectContractDocument(data: InsertDirectContractDocument) {
  const db = await getDb();
  if (!db) return null;
  const result = await db.insert(directContractDocuments).values(data);
  const doc = await db.select().from(directContractDocuments).where(eq(directContractDocuments.id, result[0].insertId)).limit(1);
  return doc[0] || null;
}

export async function getDirectContractDocuments(directContractId: number) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select()
    .from(directContractDocuments)
    .where(eq(directContractDocuments.directContractId, directContractId))
    .orderBy(desc(directContractDocuments.createdAt));
}

export async function updateDirectContractDocument(id: number, data: Partial<InsertDirectContractDocument>) {
  const db = await getDb();
  if (!db) return null;
  await db.update(directContractDocuments).set({ ...data, updatedAt: new Date() }).where(eq(directContractDocuments.id, id));
  const doc = await db.select().from(directContractDocuments).where(eq(directContractDocuments.id, id)).limit(1);
  return doc[0] || null;
}

export async function createQuotation(data: InsertDirectContractQuotation) {
  const db = await getDb();
  if (!db) return null;
  const result = await db.insert(directContractQuotations).values(data);
  const quotation = await db.select().from(directContractQuotations).where(eq(directContractQuotations.id, result[0].insertId)).limit(1);
  return quotation[0] || null;
}

export async function listQuotations(directContractId: number) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select()
    .from(directContractQuotations)
    .where(eq(directContractQuotations.directContractId, directContractId))
    .orderBy(asc(directContractQuotations.value));
}

export async function updateQuotation(id: number, data: Partial<InsertDirectContractQuotation>) {
  const db = await getDb();
  if (!db) return null;
  await db.update(directContractQuotations).set({ ...data, updatedAt: new Date() }).where(eq(directContractQuotations.id, id));
  const quotation = await db.select().from(directContractQuotations).where(eq(directContractQuotations.id, id)).limit(1);
  return quotation[0] || null;
}

export async function listPlatforms() {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(platforms).where(eq(platforms.isActive, true)).orderBy(asc(platforms.displayOrder));
}

export async function getPlatformChecklists(platformId: number) {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(platformChecklists).where(eq(platformChecklists.platformId, platformId)).orderBy(asc(platformChecklists.stepNumber));
}

export async function createDirectContractAuditLog(log: InsertDirectContractAuditLog) {
  const db = await getDb();
  if (!db) return null;
  const result = await db.insert(directContractAuditLogs).values(log);
  return (result as unknown as Array<{ insertId?: number }>)[0]?.insertId ?? result;
}

export async function getDirectContractAuditLogs(directContractId: number) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select()
    .from(directContractAuditLogs)
    .where(eq(directContractAuditLogs.directContractId, directContractId))
    .orderBy(desc(directContractAuditLogs.createdAt));
}

export async function getDirectContractAuditLogsByAction(directContractId: number, action: string) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select()
    .from(directContractAuditLogs)
    .where(and(eq(directContractAuditLogs.directContractId, directContractId), eq(directContractAuditLogs.action, action as DirectContractAuditAction)))
    .orderBy(desc(directContractAuditLogs.createdAt));
}

export async function saveChecklistProgress(progress: InsertDirectContractChecklistProgress) {
  const db = await getDb();
  if (!db) return null;
  const existing = await db
    .select()
    .from(directContractChecklistProgress)
    .where(and(
      eq(directContractChecklistProgress.directContractId, progress.directContractId),
      eq(directContractChecklistProgress.stepNumber, progress.stepNumber)
    ))
    .limit(1);
  if (existing.length > 0) {
    await db
      .update(directContractChecklistProgress)
      .set({
        isCompleted: progress.isCompleted,
        completedBy: progress.completedBy,
        completedAt: progress.isCompleted ? new Date() : null,
        notes: progress.notes,
      })
      .where(eq(directContractChecklistProgress.id, existing[0].id));
    return existing[0].id;
  } else {
    const result = await db.insert(directContractChecklistProgress).values({
      ...progress,
      completedAt: progress.isCompleted ? new Date() : undefined,
    });
    return (result as unknown as Array<{ insertId?: number }>)[0]?.insertId ?? result;
  }
}

export async function getChecklistProgress(directContractId: number) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select()
    .from(directContractChecklistProgress)
    .where(eq(directContractChecklistProgress.directContractId, directContractId))
    .orderBy(asc(directContractChecklistProgress.stepNumber));
}

export async function deleteChecklistProgress(directContractId: number, stepNumber: number) {
  const db = await getDb();
  if (!db) return null;
  await db
    .delete(directContractChecklistProgress)
    .where(and(
      eq(directContractChecklistProgress.directContractId, directContractId),
      eq(directContractChecklistProgress.stepNumber, stepNumber)
    ));
  return true;
}

// NEW-034 (2º passe): as variantes SEM filtro de órgão (`getDirectContractsOverview`, `getDirectContractsChartData`,
// `getTopSuppliers`, `getTopLegalArticles`, `getRecentDirectContracts`) foram REMOVIDAS: não tinham nenhum caller e
// agregavam contratos de TODOS os órgãos. Só as variantes `*ForOrganization` (abaixo) existem; o guard
// `rc-sec-pr-a-tenant-freeze.test.ts` impede a reintrodução.

// ─── RC-SEC-PR-A — Variantes tenant-scoped (TENANT-006) ─────────────────────
// `direct_contracts` tem organizationId próprio → filtro direto. As tabelas-
// filhas (documents/quotations/auditLogs/checklist) não têm coluna org: são
// protegidas validando o contrato-pai via getDirectContractByIdForOrganization
// no router (parent-guard), não por variante própria.

export async function listDirectContractsForOrganization(
  organizationId: number,
  filters?: { type?: "dispensa" | "inexigibilidade"; status?: string; year?: number },
) {
  const db = await getDb();
  if (!db) return [];
  const conditions: SQL[] = [eq(directContracts.organizationId, organizationId)];
  if (filters?.type) conditions.push(eq(directContracts.type, filters.type));
  if (filters?.status) conditions.push(eq(directContracts.status, filters.status as DirectContractStatus));
  if (filters?.year) conditions.push(eq(directContracts.year, filters.year));
  const results = await db
    .select({ directContract: directContracts, legalArticle: directContractLegalArticles, platform: platforms })
    .from(directContracts)
    .leftJoin(directContractLegalArticles, eq(directContracts.legalArticleId, directContractLegalArticles.id))
    .leftJoin(platforms, eq(directContracts.platformId, platforms.id))
    .where(and(...conditions))
    .orderBy(desc(directContracts.createdAt));
  return results.map((row) => ({ ...row.directContract, legalArticle: row.legalArticle, platform: row.platform }));
}

export async function updateDirectContractForOrganization(
  id: number,
  organizationId: number,
  data: Partial<InsertDirectContract>,
) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .update(directContracts)
    .set({ ...data, updatedAt: new Date() })
    .where(and(eq(directContracts.id, id), eq(directContracts.organizationId, organizationId)));
  if ((result[0]?.affectedRows ?? 0) === 0) return null;
  return await getDirectContractByIdForOrganization(id, organizationId);
}

export async function getDirectContractsOverviewForOrganization(organizationId: number) {
  const db = await getDb();
  if (!db) return null;
  const orgCond = eq(directContracts.organizationId, organizationId);
  const totalResult = await db.select({ count: sql<number>`COUNT(*)` }).from(directContracts).where(orgCond);
  const total = totalResult[0]?.count || 0;
  const byTypeResult = await db.select({ type: directContracts.type, count: sql<number>`COUNT(*)` }).from(directContracts).where(orgCond).groupBy(directContracts.type);
  const byStatusResult = await db.select({ status: directContracts.status, count: sql<number>`COUNT(*)` }).from(directContracts).where(orgCond).groupBy(directContracts.status);
  const valueResult = await db.select({ total: sql<number>`SUM(${directContracts.value})` }).from(directContracts).where(orgCond);
  const totalValue = valueResult[0]?.total || 0;
  const avgTimeResult = await db.select({ avgDays: sql<number>`AVG(DATEDIFF(updatedAt, createdAt))` }).from(directContracts).where(and(orgCond, eq(directContracts.status, "completed")));
  const avgCompletionTime = avgTimeResult[0]?.avgDays || 0;
  const approvedResult = await db.select({ count: sql<number>`COUNT(*)` }).from(directContracts).where(and(orgCond, eq(directContracts.status, "approved")));
  const approvedCount = approvedResult[0]?.count || 0;
  const approvalRate = total > 0 ? (approvedCount / total) * 100 : 0;
  return { total, byType: byTypeResult, byStatus: byStatusResult, totalValue, avgCompletionTime: Math.round(avgCompletionTime), approvalRate: Math.round(approvalRate * 10) / 10 };
}

export async function getDirectContractsChartDataForOrganization(organizationId: number) {
  const db = await getDb();
  if (!db) return null;
  const orgCond = eq(directContracts.organizationId, organizationId);
  const monthlyResult = await db
    .select({ month: sql<string>`DATE_FORMAT(createdAt, '%Y-%m')`, type: directContracts.type, count: sql<number>`COUNT(*)`, totalValue: sql<number>`SUM(${directContracts.value})` })
    .from(directContracts)
    .where(and(orgCond, sql`createdAt >= DATE_SUB(NOW(), INTERVAL 12 MONTH)`))
    .groupBy(sql`DATE_FORMAT(createdAt, '%Y-%m')`, directContracts.type)
    .orderBy(sql`DATE_FORMAT(createdAt, '%Y-%m')`);
  const byPlatformResult = await db
    .select({ platformId: directContracts.platformId, platformName: platforms.name, count: sql<number>`COUNT(*)`, totalValue: sql<number>`SUM(${directContracts.value})` })
    .from(directContracts)
    .leftJoin(platforms, eq(directContracts.platformId, platforms.id))
    .where(orgCond)
    .groupBy(directContracts.platformId, platforms.name);
  const byStatusResult = await db
    .select({ status: directContracts.status, count: sql<number>`COUNT(*)` })
    .from(directContracts)
    .where(orgCond)
    .groupBy(directContracts.status);
  return { monthly: monthlyResult, byPlatform: byPlatformResult, byStatus: byStatusResult };
}

export async function getTopSuppliersForOrganization(organizationId: number) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select({ supplierName: directContracts.supplierName, supplierCNPJ: directContracts.supplierCNPJ, count: sql<number>`COUNT(*)`, totalValue: sql<number>`SUM(${directContracts.value})` })
    .from(directContracts)
    .where(and(eq(directContracts.organizationId, organizationId), sql`${directContracts.supplierName} IS NOT NULL AND ${directContracts.supplierName} != ''`))
    .groupBy(directContracts.supplierName, directContracts.supplierCNPJ)
    .orderBy(sql`COUNT(*) DESC`)
    .limit(5);
}

export async function getTopLegalArticlesForOrganization(organizationId: number) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select({ articleId: directContracts.legalArticleId, articleNumber: directContractLegalArticles.article, articleDescription: directContractLegalArticles.description, count: sql<number>`COUNT(*)` })
    .from(directContracts)
    .leftJoin(directContractLegalArticles, eq(directContracts.legalArticleId, directContractLegalArticles.id))
    .where(and(eq(directContracts.organizationId, organizationId), sql`${directContracts.legalArticleId} IS NOT NULL`))
    .groupBy(directContracts.legalArticleId, directContractLegalArticles.article, directContractLegalArticles.description)
    .orderBy(sql`COUNT(*) DESC`)
    .limit(5);
}

export async function getRecentDirectContractsForOrganization(organizationId: number, limit: number = 10) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select()
    .from(directContracts)
    .where(eq(directContracts.organizationId, organizationId))
    .orderBy(desc(directContracts.createdAt))
    .limit(limit);
}

/** Atualiza documento-filho apenas se o contrato-pai pertence à organização. */
/** LR-05 — status atual do documento, só se o contrato-pai pertence à organização (null = inexistente/outro órgão). */
export async function getDirectContractDocumentStatusForOrganization(id: number, organizationId: number): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select({ status: directContractDocuments.status })
    .from(directContractDocuments)
    .innerJoin(directContracts, eq(directContractDocuments.directContractId, directContracts.id))
    .where(and(eq(directContractDocuments.id, id), eq(directContracts.organizationId, organizationId)))
    .limit(1);
  return rows[0]?.status ?? null;
}

export async function updateDirectContractDocumentForOrganization(
  id: number,
  organizationId: number,
  data: Partial<InsertDirectContractDocument>,
) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select({ pid: directContractDocuments.directContractId })
    .from(directContractDocuments)
    .innerJoin(directContracts, eq(directContractDocuments.directContractId, directContracts.id))
    .where(and(eq(directContractDocuments.id, id), eq(directContracts.organizationId, organizationId)))
    .limit(1);
  if (!rows.length) return null;
  return updateDirectContractDocument(id, data);
}

/** Atualiza cotação-filha apenas se o contrato-pai pertence à organização. */
export async function updateQuotationForOrganization(
  id: number,
  organizationId: number,
  data: Partial<InsertDirectContractQuotation>,
) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select({ pid: directContractQuotations.directContractId })
    .from(directContractQuotations)
    .innerJoin(directContracts, eq(directContractQuotations.directContractId, directContracts.id))
    .where(and(eq(directContractQuotations.id, id), eq(directContracts.organizationId, organizationId)))
    .limit(1);
  if (!rows.length) return null;
  return updateQuotation(id, data);
}

/**
 * DOC-MODELS (pós-#389) — art. 75, § 1º: dispensas do EXERCÍCIO do órgão (tenant obrigatório), para o somatório por natureza.
 * Só leitura; exclui canceladas e, opcionalmente, o próprio registro. O enquadramento (inciso/natureza) é interpretado no domínio.
 */
export async function listDispensasForExerciseYear(organizationId: number, year: number, excludeId?: number) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select({
      id: directContracts.id, value: directContracts.value, status: directContracts.status, metadata: directContracts.metadata,
      legalReferenceLocator: directContracts.legalReferenceLocator,
      legacyArticle: directContractLegalArticles.article, legacyInciso: directContractLegalArticles.inciso,
    })
    .from(directContracts)
    .leftJoin(directContractLegalArticles, eq(directContracts.legalArticleId, directContractLegalArticles.id))
    .where(and(
      eq(directContracts.organizationId, organizationId),
      eq(directContracts.type, "dispensa"),
      // Exercício financeiro (art. 75, § 1º): a coluna `year` é o ano da NUMERAÇÃO informado pelo usuário e pode divergir do exercício
      // da contratação. União conservadora (só pode somar a mais, nunca a menos): ano da numeração, data da avaliação registrada
      // (`metadata.art75.asOfDate`), criação ou ratificação no exercício (com folga do fuso de Brasília na virada do ano).
      or(
        eq(directContracts.year, year),
        sql`JSON_UNQUOTE(JSON_EXTRACT(${directContracts.metadata}, '$.art75.asOfDate')) LIKE ${`${year}-%`}`,
        and(gte(directContracts.createdAt, new Date(Date.UTC(year, 0, 1, 0))), lt(directContracts.createdAt, new Date(Date.UTC(year + 1, 0, 1, 3)))),
        and(gte(directContracts.ratifiedAt, new Date(Date.UTC(year, 0, 1, 0))), lt(directContracts.ratifiedAt, new Date(Date.UTC(year + 1, 0, 1, 3)))),
      ),
    ));
  return rows.filter((r) => r.status !== "cancelled" && r.id !== excludeId);
}
