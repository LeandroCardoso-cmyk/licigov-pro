/** ADMIN-1 — utilitários compartilhados da persistência do Control Center (sem dependências de domínio). */
import { getDb } from "./connection";
import { auditLogs } from "../../drizzle/schema";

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

/** Ator de uma mutação do Control Center (auditoria e correlação). */
export interface ControlCenterActor {
  actorUserId: number;
  correlationId: string;
  ipAddress?: string;
}

/**
 * Auditoria do Control Center NA MESMA TRANSAÇÃO da mutação (fail-closed: falha da auditoria desfaz a operação).
 * `details` leva metadados e, quando a decisão exige, a JUSTIFICATIVA operacional digitada pelo operador (motivo de recusa,
 * encerramento, arquivamento) e identificadores comerciais (título/número) — nunca conteúdo de documento, anotação de CRM,
 * escopo, dados de contato ou nome de arquivo.
 */
export async function insertControlCenterAudit(
  tx: DbExecutor,
  actor: ControlCenterActor,
  details: Record<string, unknown>,
  /** ADMIN-4 — usuário afetado (MFA/sessões); demais operações seguem sem alvo. */
  targetUserId: number | null = null,
): Promise<void> {
  await tx.insert(auditLogs).values({
    adminId: actor.actorUserId,
    targetUserId,
    action: "other",
    ipAddress: actor.ipAddress,
    details: JSON.stringify({ ...details, correlationId: actor.correlationId }),
  });
}
