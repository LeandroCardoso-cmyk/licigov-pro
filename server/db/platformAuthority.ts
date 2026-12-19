/**
 * ADMIN-1 — Persistência da autoridade de plataforma (capacidades do Control Center).
 *
 * Toda mutação: transação única, ordem de travas fixa (contas admin → concessões), autoridade do ATOR revalidada
 * DENTRO da transação, `audit_logs` gravado na mesma transação (falha ⇒ rollback, nada muda) e proteção do último
 * Owner. Concessões são linhas próprias (histórico preservado); revogar apenas encerra a linha vigente.
 */

import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { auditLogs, platformCapabilityGrantsTable, users } from "../../drizzle/schema";
import { isDuplicateKeyError, requireControlCenterDb, type DbExecutor as ProcurementExecutor } from "./controlCenterShared";
import {
  capabilityActiveKey,
  isPlatformCapability,
  resolvePlatformAuthority,
  type PlatformAuthority,
  type PlatformCapability,
} from "../domain/platformCapabilities";

const requireDb = requireControlCenterDb;

async function activeGrantsFor(ex: ProcurementExecutor, userId: number, lock: boolean): Promise<string[]> {
  const q = ex.select({ capability: platformCapabilityGrantsTable.capability }).from(platformCapabilityGrantsTable)
    .where(and(eq(platformCapabilityGrantsTable.userId, userId), isNotNull(platformCapabilityGrantsTable.activeKey)));
  const rows = lock ? await q.for("update") : await q;
  return rows.map((r) => r.capability);
}

/** Owners ATIVOS: concessão vigente de `platform.owner` cuja conta continua admin de plataforma. */
async function activeOwnerIds(ex: ProcurementExecutor, lock: boolean): Promise<number[]> {
  const q = ex.select({ userId: platformCapabilityGrantsTable.userId }).from(platformCapabilityGrantsTable)
    .innerJoin(users, eq(users.id, platformCapabilityGrantsTable.userId))
    .where(and(
      eq(platformCapabilityGrantsTable.capability, "platform.owner"),
      isNotNull(platformCapabilityGrantsTable.activeKey),
      eq(users.role, "admin"),
    ));
  const rows = lock ? await q.for("update") : await q;
  return Array.from(new Set(rows.map((r) => r.userId)));
}

/** Autoridade efetiva, relida do banco a cada chamada (revogação vale na requisição seguinte). Fail-closed sem banco. */
export async function loadPlatformAuthority(userId: number, role: string | null | undefined): Promise<PlatformAuthority> {
  if (role !== "admin") return resolvePlatformAuthority({ role, grantedCapabilities: [], activeOwnerCount: 0 });
  const db = await requireDb();
  const [granted, owners] = await Promise.all([activeGrantsFor(db, userId, false), activeOwnerIds(db, false)]);
  return resolvePlatformAuthority({ role, grantedCapabilities: granted, activeOwnerCount: owners.length });
}

async function actorAuthorityInTx(tx: ProcurementExecutor, actorUserId: number, adminIds: readonly number[]): Promise<PlatformAuthority> {
  const role = adminIds.includes(actorUserId) ? "admin" : "user";
  const [granted, owners] = await Promise.all([activeGrantsFor(tx, actorUserId, true), activeOwnerIds(tx, true)]);
  return resolvePlatformAuthority({ role, grantedCapabilities: granted, activeOwnerCount: owners.length });
}

async function lockAdmins(tx: ProcurementExecutor): Promise<number[]> {
  const rows = await tx.select({ id: users.id }).from(users).where(eq(users.role, "admin")).orderBy(asc(users.id)).for("update");
  return rows.map((r) => r.id);
}

export type CapabilityMutationOutcome =
  | { kind: "ok"; changed: boolean }
  | { kind: "actor_not_owner" }
  | { kind: "target_not_admin" }
  | { kind: "self_owner_revoke" }
  | { kind: "last_owner" };

interface CapabilityMutationParams {
  actorUserId: number;
  targetUserId: number;
  capability: PlatformCapability;
  reason?: string | null;
  ipAddress?: string;
  correlationId?: string;
}

/** Concede capacidade (somente Owner ativo; alvo precisa ser admin de plataforma). Idempotente. */
export async function grantPlatformCapabilityAudited(p: CapabilityMutationParams): Promise<CapabilityMutationOutcome> {
  const db = await requireDb();
  try {
    return await db.transaction(async (tx) => {
      const adminIds = await lockAdmins(tx);
      const actor = await actorAuthorityInTx(tx, p.actorUserId, adminIds);
      if (!actor.isOwner) return { kind: "actor_not_owner" } as const;
      if (!adminIds.includes(p.targetUserId)) return { kind: "target_not_admin" } as const;
      const current = await activeGrantsFor(tx, p.targetUserId, true);
      if (current.includes(p.capability)) return { kind: "ok", changed: false } as const;
      await tx.insert(auditLogs).values({
        adminId: p.actorUserId,
        targetUserId: p.targetUserId,
        action: "other",
        ipAddress: p.ipAddress,
        details: JSON.stringify({
          event: "platform_capability_granted",
          capability: p.capability,
          selfChange: p.actorUserId === p.targetUserId,
          reason: p.reason ?? null,
          correlationId: p.correlationId,
        }),
      });
      await tx.insert(platformCapabilityGrantsTable).values({
        userId: p.targetUserId,
        capability: p.capability,
        activeKey: capabilityActiveKey(p.targetUserId, p.capability),
        grantSource: "owner_grant",
        grantedByUserId: p.actorUserId,
        reason: p.reason ?? null,
        correlationId: p.correlationId ?? "",
      });
      return { kind: "ok", changed: true } as const;
    });
  } catch (err) {
    // Concessão concorrente idêntica: a UNIQUE(active_key) garante uma única vigente — resultado idempotente.
    if (isDuplicateKeyError(err)) return { kind: "ok", changed: false };
    throw err;
  }
}

/** Revoga capacidade (somente Owner ativo). Recusa autorrevogação de `platform.owner` e revogação do último Owner. */
export async function revokePlatformCapabilityAudited(p: CapabilityMutationParams): Promise<CapabilityMutationOutcome> {
  const db = await requireDb();
  return db.transaction(async (tx) => {
    const adminIds = await lockAdmins(tx);
    const actor = await actorAuthorityInTx(tx, p.actorUserId, adminIds);
    if (!actor.isOwner) return { kind: "actor_not_owner" } as const;
    if (p.capability === "platform.owner") {
      if (p.actorUserId === p.targetUserId) return { kind: "self_owner_revoke" } as const;
      const owners = await activeOwnerIds(tx, true);
      if (owners.includes(p.targetUserId) && owners.filter((id) => id !== p.targetUserId).length === 0) {
        return { kind: "last_owner" } as const;
      }
    }
    const [row] = await tx.select({ id: platformCapabilityGrantsTable.id }).from(platformCapabilityGrantsTable)
      .where(eq(platformCapabilityGrantsTable.activeKey, capabilityActiveKey(p.targetUserId, p.capability))).for("update");
    if (!row) return { kind: "ok", changed: false } as const;
    await tx.insert(auditLogs).values({
      adminId: p.actorUserId,
      targetUserId: p.targetUserId,
      action: "other",
      ipAddress: p.ipAddress,
      details: JSON.stringify({
        event: "platform_capability_revoked",
        capability: p.capability,
        grantId: row.id,
        selfChange: p.actorUserId === p.targetUserId,
        reason: p.reason ?? null,
        correlationId: p.correlationId,
      }),
    });
    await tx.update(platformCapabilityGrantsTable).set({
      activeKey: null,
      revokedByUserId: p.actorUserId,
      revokedAt: sql`CURRENT_TIMESTAMP(3)`,
    }).where(eq(platformCapabilityGrantsTable.id, row.id));
    return { kind: "ok", changed: true } as const;
  });
}

export type PlatformOwnerBootstrapOutcome =
  | { kind: "ok"; userId: number; grantId: number }
  | { kind: "already_owner"; userId: number }
  | { kind: "user_not_found" }
  | { kind: "user_not_admin" }
  | { kind: "owner_already_designated" }
  /** ADMIN-6 — outros admins perderão as capacidades implícitas do modo de transição; exige confirmação explícita. */
  | { kind: "affected_admins_unacknowledged"; userId: number; affected: AffectedAdmin[] }
  /** ADMIN-6 — simulação: nada foi gravado. */
  | { kind: "dry_run"; userId: number; affected: AffectedAdmin[] };

/** Admin que, ao sair do modo de transição, fica só com as capacidades concedidas explicitamente. */
export interface AffectedAdmin { userId: number; retainedCapabilities: PlatformCapability[] }

/**
 * Bootstrap GOVERNADO do primeiro Owner da plataforma (comando explícito `pnpm platform:owner:bootstrap`).
 * Só designa quando NÃO há Owner ativo; o alvo é identificado por e-mail informado explicitamente pelo operador e
 * precisa ser conta EXISTENTE e já administradora de plataforma (não cria conta, não promove, não escolhe por
 * heurística). Idempotente para o mesmo usuário. Auditado na mesma transação.
 */
export async function bootstrapPlatformOwner(params: {
  email: string;
  correlationId: string;
  /** ADMIN-6 — quantidade de OUTROS admins afetados que o operador declarou ter conferido (deve bater exatamente). */
  acknowledgedAffectedAdmins?: number | null;
  /** ADMIN-6 — só calcula e devolve o efeito; nada é gravado. */
  dryRun?: boolean;
  /** ADMIN-6 — ambiente e operador registrados na auditoria (sem dados pessoais além do rótulo informado). */
  appEnv?: string;
  operatorLabel?: string | null;
}): Promise<PlatformOwnerBootstrapOutcome> {
  const db = await requireDb();
  const email = params.email.trim().toLowerCase();
  return db.transaction(async (tx) => {
    const adminIds = await lockAdmins(tx);
    const [target] = await tx.select({ id: users.id, role: users.role }).from(users)
      .where(sql`LOWER(${users.email}) = ${email}`).for("update");
    if (!target) return { kind: "user_not_found" } as const;
    if (target.role !== "admin" || !adminIds.includes(target.id)) return { kind: "user_not_admin" } as const;
    const owners = await activeOwnerIds(tx, true);
    if (owners.includes(target.id)) return { kind: "already_owner", userId: target.id } as const;
    if (owners.length > 0) return { kind: "owner_already_designated" } as const;
    const others = adminIds.filter((id) => id !== target.id);
    const affected: AffectedAdmin[] = [];
    for (const id of others) {
      affected.push({ userId: id, retainedCapabilities: (await activeGrantsFor(tx, id, true)).filter(isPlatformCapability) });
    }
    if (params.dryRun) return { kind: "dry_run", userId: target.id, affected } as const;
    if (affected.length > 0 && params.acknowledgedAffectedAdmins !== affected.length) {
      return { kind: "affected_admins_unacknowledged", userId: target.id, affected } as const;
    }
    await tx.insert(auditLogs).values({
      adminId: target.id,
      targetUserId: target.id,
      action: "other",
      details: JSON.stringify({
        event: "platform_owner_bootstrap", via: "cli", correlationId: params.correlationId,
        appEnv: params.appEnv ?? null, operator: params.operatorLabel ?? null,
        affectedAdmins: affected.map((a) => ({ userId: a.userId, retainedCapabilities: a.retainedCapabilities })),
      }),
    });
    const [inserted] = await tx.insert(platformCapabilityGrantsTable).values({
      userId: target.id,
      capability: "platform.owner",
      activeKey: capabilityActiveKey(target.id, "platform.owner"),
      grantSource: "cli_bootstrap",
      grantedByUserId: null,
      reason: "Bootstrap governado do Owner da plataforma",
      correlationId: params.correlationId,
    }).$returningId();
    return { kind: "ok", userId: target.id, grantId: inserted.id } as const;
  });
}

export interface PlatformStaffMember {
  id: number;
  name: string | null;
  email: string | null;
  lastSignedIn: Date | null;
  capabilities: PlatformCapability[];
}

/** Equipe da plataforma: contas admin e suas concessões vigentes. */
export async function listPlatformStaff(): Promise<PlatformStaffMember[]> {
  const db = await requireDb();
  const admins = await db.select({ id: users.id, name: users.name, email: users.email, lastSignedIn: users.lastSignedIn })
    .from(users).where(eq(users.role, "admin")).orderBy(asc(users.id));
  if (admins.length === 0) return [];
  const grants = await db.select({ userId: platformCapabilityGrantsTable.userId, capability: platformCapabilityGrantsTable.capability })
    .from(platformCapabilityGrantsTable)
    .where(and(isNotNull(platformCapabilityGrantsTable.activeKey), inArray(platformCapabilityGrantsTable.userId, admins.map((a) => a.id))));
  return admins.map((a) => ({
    ...a,
    capabilities: grants.filter((g) => g.userId === a.id).map((g) => g.capability).filter(isPlatformCapability),
  }));
}

/** Histórico de concessões (inclusive revogadas), mais recentes primeiro. */
export async function listCapabilityGrantHistory(limit: number) {
  const db = await requireDb();
  return db.select().from(platformCapabilityGrantsTable).orderBy(desc(platformCapabilityGrantsTable.id)).limit(Math.min(Math.max(limit, 1), 500));
}

/** Para a proteção do último Owner no rebaixamento de admin (`changePlatformAdminRoleAudited`). */
export async function platformAuthorityForRoleChange(tx: ProcurementExecutor, actorUserId: number, adminIds: readonly number[]) {
  const actor = await actorAuthorityInTx(tx, actorUserId, adminIds);
  const owners = await activeOwnerIds(tx, true);
  return { actor, owners };
}

/**
 * Rebaixamento de admin de plataforma: encerra, na MESMA transação do rebaixamento (chamador já travou as contas),
 * TODAS as concessões vigentes do alvo. Sem isso, uma re-promoção futura reativaria capacidades (inclusive
 * `platform.owner`) sem nenhum ato de concessão. Histórico preservado (linhas encerradas, nada é apagado).
 * Retorna as capacidades encerradas, para a auditoria do rebaixamento.
 */
export async function revokeAllActiveGrantsForDemotionInTx(
  tx: ProcurementExecutor,
  p: { targetUserId: number; actorUserId: number },
): Promise<string[]> {
  const rows = await tx.select({ id: platformCapabilityGrantsTable.id, capability: platformCapabilityGrantsTable.capability })
    .from(platformCapabilityGrantsTable)
    .where(and(eq(platformCapabilityGrantsTable.userId, p.targetUserId), isNotNull(platformCapabilityGrantsTable.activeKey)))
    .orderBy(asc(platformCapabilityGrantsTable.id))
    .for("update");
  if (rows.length === 0) return [];
  await tx.update(platformCapabilityGrantsTable).set({
    activeKey: null,
    revokedByUserId: p.actorUserId,
    revokedAt: sql`CURRENT_TIMESTAMP(3)`,
  }).where(inArray(platformCapabilityGrantsTable.id, rows.map((r) => r.id)));
  return rows.map((r) => r.capability);
}
