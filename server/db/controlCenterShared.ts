/** ADMIN-1 — utilitários compartilhados da persistência do Control Center (sem dependências de domínio). */
import { getDb } from "./connection";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
/** Conexão ou transação Drizzle. */
export type DbExecutor = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function requireControlCenterDb(): Promise<Db> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return db;
}

/** ER_DUP_ENTRY (1062), inclusive encapsulado pelo driver/drizzle. */
export function isDuplicateKeyError(err: unknown): boolean {
  let e: unknown = err;
  for (let i = 0; i < 4 && e; i++) {
    const x = e as { code?: string; errno?: number; cause?: unknown };
    if (x.code === "ER_DUP_ENTRY" || x.errno === 1062) return true;
    e = x.cause;
  }
  return false;
}
