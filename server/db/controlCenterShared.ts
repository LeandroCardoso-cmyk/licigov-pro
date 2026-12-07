/** ADMIN-1 — utilitários compartilhados da persistência do Control Center. */
import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull } from "drizzle-orm";
import { getDb } from "./connection";
import { auditLogs, platformCapabilityGrantsTable, users } from "../../drizzle/schema";
import {
  canManagePlatformStaff, hasPlatformCapability, resolvePlatformAuthority, type PlatformCapability,
} from "../domain/platformCapabilities";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
/** Conexão ou transação Drizzle. */
export type DbExecutor = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function requireControlCenterDb(): Promise<Db> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return db;
}

const THROWN_IN_TX_BODY = Symbol.for("licigov.controlCenter.thrownInTxBody");

/**
 * ADMIN-6 / P2-5 — executa o CORPO de uma transação marcando o erro lançado dentro dele. Erro do corpo ⇒ o driver faz
 * ROLLBACK (nada foi efetivado). Erro SEM a marca, vindo da mesma chamada, nasceu fora do corpo (ex.: conexão perdida no
 * COMMIT) e é AMBÍGUO: o registro pode ter sido efetivado. Usado para decidir se um objeto do storage pode ser apagado.
 */
export async function txBody<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err && typeof err === "object") {
      try { Object.defineProperty(err, THROWN_IN_TX_BODY, { value: true, enumerable: false }); } catch { /* objeto congelado: segue ambíguo */ }
    }
    throw err;
  }
}

export function thrownInsideTransactionBody(err: unknown): boolean {
  return !!err && typeof err === "object" && (err as Record<symbol, unknown>)[THROWN_IN_TX_BODY] === true;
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

/**
 * ADMIN-6 — autoridade de PLATAFORMA exigida pela procedure que originou a mutação (preenchida pelos middlewares de
 * `platformProcedures`) e REVALIDADA dentro da transação da mutação: um rebaixamento ou revogação concorrente,
 * confirmado antes, faz a mutação falhar em vez de passar com a autoridade lida no início da requisição.
 */
export type RequiredPlatformAuthority =
  | { readonly kind: "capability"; readonly capability: PlatformCapability }
  | { readonly kind: "strategic" };

export class PlatformAuthorityChangedError extends TRPCError {
  constructor() {
    super({ code: "FORBIDDEN", message: "Sua autoridade na plataforma mudou durante a operação. Nada foi alterado; recarregue a página." });
    this.name = "PlatformAuthorityChangedError";
  }
}

/** Ator de uma mutação do Control Center (auditoria e correlação). */
export interface ControlCenterActor {
  actorUserId: number;
  correlationId: string;
  ipAddress?: string;
  /** ADMIN-6 — revalidada na transação (ver `assertActorAuthorityInTx`); ausente ⇒ chamada interna sem procedure. */
  requiredAuthorities?: readonly RequiredPlatformAuthority[];
}

/**
 * ADMIN-6 — relê, DENTRO da transação e com trava compartilhada (FOR SHARE: não serializa mutações entre si, mas ordena
 * com concessão/revogação/rebaixamento, que travam essas linhas para escrita), o papel do ator, as capacidades
 * vigentes e os Owners ativos; recusa se a autoridade exigida não vale mais.
 */
export async function assertActorAuthorityInTx(
  tx: DbExecutor, actorUserId: number, required: readonly RequiredPlatformAuthority[] | undefined,
): Promise<void> {
  if (!required || required.length === 0) return;
  const [u] = await tx.select({ role: users.role }).from(users).where(eq(users.id, actorUserId)).for("share");
  const granted = await tx.select({ capability: platformCapabilityGrantsTable.capability }).from(platformCapabilityGrantsTable)
    .where(and(eq(platformCapabilityGrantsTable.userId, actorUserId), isNotNull(platformCapabilityGrantsTable.activeKey))).for("share");
  const owners = await tx.select({ userId: platformCapabilityGrantsTable.userId }).from(platformCapabilityGrantsTable)
    .innerJoin(users, eq(users.id, platformCapabilityGrantsTable.userId))
    .where(and(eq(platformCapabilityGrantsTable.capability, "platform.owner"), isNotNull(platformCapabilityGrantsTable.activeKey), eq(users.role, "admin")))
    .for("share");
  const authority = resolvePlatformAuthority({
    role: u?.role ?? null, grantedCapabilities: granted.map((g) => g.capability), activeOwnerCount: new Set(owners.map((o) => o.userId)).size,
  });
  for (const r of required) {
    const ok = r.kind === "strategic" ? canManagePlatformStaff(authority) : hasPlatformCapability(authority, r.capability);
    if (!ok) throw new PlatformAuthorityChangedError();
  }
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
  await assertActorAuthorityInTx(tx, actor.actorUserId, actor.requiredAuthorities);
  await tx.insert(auditLogs).values({
    adminId: actor.actorUserId,
    targetUserId,
    action: "other",
    ipAddress: actor.ipAddress,
    details: JSON.stringify({ ...details, correlationId: actor.correlationId }),
  });
}
