/**
 * DOC-MODELS §5 — sinais de USO do próprio órgão para a configuração assistida (somente leitura, tenant-scoped): quantos processos o órgão
 * já tem por modalidade e plataforma. Nenhum dado de outro órgão; nenhuma escrita.
 */
import { and, eq, sql } from "drizzle-orm";
import { platforms, processes } from "../../drizzle/schema";
import { getDb } from "./connection";

export interface ProcessUsageSignal {
  readonly modality: string | null;
  readonly platformSlug: string | null;
  readonly platformName: string | null;
  readonly count: number;
}

export async function listProcessUsageSignals(organizationId: number): Promise<readonly ProcessUsageSignal[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select({ modality: processes.modality, platformSlug: platforms.slug, platformName: platforms.name, count: sql<number>`COUNT(*)` })
    .from(processes)
    .leftJoin(platforms, eq(platforms.id, processes.platformId))
    .where(and(eq(processes.organizationId, organizationId)))
    .groupBy(processes.modality, platforms.slug, platforms.name);
  return rows.map((r) => ({ modality: r.modality, platformSlug: r.platformSlug, platformName: r.platformName, count: Number(r.count) }));
}
