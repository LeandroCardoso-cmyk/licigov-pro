/**
 * ADMIN-4 — segurança da equipe da PLATAFORMA: MFA (TOTP + códigos de recuperação) e revogação de sessões no servidor.
 *
 * - Toda mudança de estado do MFA e toda revogação acontecem numa transação, com a linha do MFA travada (FOR UPDATE) e
 *   auditoria na MESMA transação (fail-closed). Habilitar, desabilitar ou resetar o MFA e revogar sessões incrementam
 *   `users.tokenVersion` (mecanismo já existente): todo JWT emitido antes deixa de valer no servidor.
 * - Verificação de código: anti-replay por `last_used_step` (CAS sob trava); código de recuperação é de uso único.
 * - Segredo decifrável só aqui; falha de decifragem ⇒ recusa (nunca aceita sem verificar).
 * - Ninguém é bloqueado por esta camada: sem MFA cadastrado o login continua só com senha. A exigência de MFA para o
 *   Control Center é uma política separada, DESLIGADA por padrão (`PLATFORM_ADMIN_MFA_REQUIRED`).
 */
import { eq } from "drizzle-orm";
import { platformUserMfaTable, users, type PlatformUserMfaRow } from "../../drizzle/schema";
import {
  base32Encode, generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, matchRecoveryCode, normalizeRecoveryCode,
  remainingRecoveryCodes, totpProvisioningUri, verifyTotp, type StoredRecoveryCode,
} from "../domain/platformMfa";
import { decryptMfaSecret, encryptMfaSecret, MFA_KEY_VERSION } from "../services/security/platformMfaCrypto";
import { bumpTokenVersion } from "./users";
import { getDb } from "./connection";
import { insertControlCenterAudit, isDuplicateKeyError, requireControlCenterDb, type ControlCenterActor, type DbExecutor } from "./controlCenterShared";

export class PlatformSecurityError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "INVALID_STATE" | "INVALID_CODE" | "FORBIDDEN_TARGET",
    message: string,
  ) {
    super(message);
    this.name = "PlatformSecurityError";
  }
}

export type MfaStatus = { status: "none" | "pending" | "active"; enabledAt: string | null; recoveryCodesRemaining: number };

function parseCodes(raw: unknown): StoredRecoveryCode[] {
  const value = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
  if (!Array.isArray(value)) return [];
  return value.filter((c): c is StoredRecoveryCode => !!c && typeof (c as StoredRecoveryCode).hash === "string")
    .map((c) => ({ hash: c.hash, usedAt: typeof c.usedAt === "string" ? c.usedAt : null }));
}

async function lockMfa(tx: DbExecutor, userId: number): Promise<PlatformUserMfaRow | null> {
  const [row] = await tx.select().from(platformUserMfaTable).where(eq(platformUserMfaTable.userId, userId)).for("update");
  return row ?? null;
}

async function readTokenVersion(tx: DbExecutor, userId: number): Promise<number> {
  const [u] = await tx.select({ tv: users.tokenVersion }).from(users).where(eq(users.id, userId));
  return u?.tv ?? 0;
}

export async function getMfaStatus(userId: number): Promise<MfaStatus> {
  const db = await requireControlCenterDb();
  const [row] = await db.select().from(platformUserMfaTable).where(eq(platformUserMfaTable.userId, userId));
  if (!row) return { status: "none", enabledAt: null, recoveryCodesRemaining: 0 };
  return {
    status: row.status === "active" ? "active" : "pending",
    enabledAt: row.enabledAt ?? null,
    recoveryCodesRemaining: row.status === "active" ? remainingRecoveryCodes(parseCodes(row.recoveryCodes)) : 0,
  };
}

/**
 * MFA ativo? (consulta leve usada no login). Sem banco configurado (dev/teste sem DATABASE_URL) ⇒ false — o próprio
 * login não funciona sem banco. Erro de consulta com banco configurado PROPAGA (login falha fechado, nunca pula o MFA).
 */
export async function hasActiveMfa(userId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const [row] = await db.select({ status: platformUserMfaTable.status }).from(platformUserMfaTable).where(eq(platformUserMfaTable.userId, userId));
  return row?.status === "active";
}

/**
 * Inicia (ou reinicia) o cadastro: gera um segredo novo, guarda CIFRADO como `pending` e devolve o segredo em Base32 e a
 * URI otpauth para o aplicativo autenticador. Nada muda no login até a confirmação. MFA já ativo ⇒ INVALID_STATE.
 */
export async function startMfaEnrollment(userId: number, accountLabel: string): Promise<{ secret: string; otpauthUri: string }> {
  const db = await requireControlCenterDb();
  const secret = generateTotpSecret();
  const ciphertext = encryptMfaSecret(secret);
  try {
    await startMfaEnrollmentTx(db, userId, ciphertext);
  } catch (error) {
    // Cadastros simultâneos: o UNIQUE por usuário (ou o deadlock do gap lock, que pode envolver contas vizinhas no índice)
    // recusa um deles — erro de estado legível em vez de 500. Nada é gravado pela transação perdedora.
    if (isDuplicateKeyError(error) || isDeadlockError(error)) {
      throw new PlatformSecurityError("INVALID_STATE", "Outro cadastro de MFA foi iniciado ao mesmo tempo. Tente novamente.");
    }
    throw error;
  }
  const b32 = base32Encode(secret);
  return { secret: b32, otpauthUri: totpProvisioningUri(b32, accountLabel) };
}

function isDeadlockError(err: unknown): boolean {
  let e: unknown = err;
  for (let i = 0; i < 4 && e; i++) {
    const x = e as { code?: string; errno?: number; cause?: unknown };
    if (x.code === "ER_LOCK_DEADLOCK" || x.errno === 1213) return true;
    e = x.cause;
  }
  return false;
}

async function startMfaEnrollmentTx(db: Awaited<ReturnType<typeof requireControlCenterDb>>, userId: number, ciphertext: string): Promise<void> {
  await db.transaction(async (tx) => {
    const row = await lockMfa(tx, userId);
    if (row?.status === "active") throw new PlatformSecurityError("INVALID_STATE", "O MFA já está ativo. Desative-o antes de cadastrar outro aplicativo.");
    if (row) {
      await tx.update(platformUserMfaTable).set({
        secretCiphertext: ciphertext, keyVersion: MFA_KEY_VERSION, lastUsedStep: null, recoveryCodes: [],
        rowVersion: row.rowVersion + 1, updatedAt: new Date().toISOString().slice(0, 23).replace("T", " "),
      }).where(eq(platformUserMfaTable.id, row.id));
    } else {
      await tx.insert(platformUserMfaTable).values({
        userId, status: "pending", secretCiphertext: ciphertext, keyVersion: MFA_KEY_VERSION, recoveryCodes: [],
      });
    }
  });
}

/**
 * Confirma o cadastro com um código do aplicativo: ativa o MFA, gera 10 códigos de recuperação (devolvidos UMA vez, em
 * claro; persistidos só como hash), encerra as demais sessões (tokenVersion + 1) e audita.
 */
export async function confirmMfaEnrollment(
  actor: ControlCenterActor, code: string, nowMs: number,
): Promise<{ recoveryCodes: string[]; tokenVersion: number }> {
  const db = await requireControlCenterDb();
  return db.transaction(async (tx) => {
    const row = await lockMfa(tx, actor.actorUserId);
    if (!row || row.status !== "pending") throw new PlatformSecurityError("INVALID_STATE", "Nenhum cadastro de MFA pendente. Inicie o cadastro novamente.");
    const secret = decryptMfaSecret(row.secretCiphertext);
    if (!secret) throw new PlatformSecurityError("INVALID_STATE", "Cadastro de MFA ilegível. Inicie o cadastro novamente.");
    const result = verifyTotp(secret, code, nowMs, null);
    if (!result.ok) throw new PlatformSecurityError("INVALID_CODE", "Código inválido. Confira o horário do celular e tente o código atual.");
    const codes = generateRecoveryCodes();
    const stored: StoredRecoveryCode[] = codes.map((c) => ({ hash: hashRecoveryCode(normalizeRecoveryCode(c)!), usedAt: null }));
    const now = new Date(nowMs).toISOString().slice(0, 23).replace("T", " ");
    await tx.update(platformUserMfaTable).set({
      status: "active", lastUsedStep: result.step, recoveryCodes: stored, enabledAt: now, rowVersion: row.rowVersion + 1, updatedAt: now,
    }).where(eq(platformUserMfaTable.id, row.id));
    await bumpTokenVersion(actor.actorUserId, tx);
    await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_enabled", method: "totp" }, actor.actorUserId);
    return { recoveryCodes: codes, tokenVersion: await readTokenVersion(tx, actor.actorUserId) };
  });
}

/**
 * Verifica o segundo fator (login ou confirmação de ação sensível): TOTP na janela, sem replay; ou código de
 * recuperação ainda não usado (consumido aqui). Sucesso por recuperação é auditado. Falha ⇒ INVALID_CODE (sem detalhar).
 */
export async function verifyMfaCode(
  actor: ControlCenterActor, code: string, nowMs: number,
): Promise<{ method: "totp" | "recovery"; recoveryCodesRemaining: number }> {
  const db = await requireControlCenterDb();
  return db.transaction(async (tx) => {
    const row = await lockMfa(tx, actor.actorUserId);
    if (!row || row.status !== "active") throw new PlatformSecurityError("INVALID_STATE", "MFA não está ativo para esta conta.");
    const codes = parseCodes(row.recoveryCodes);
    const secret = decryptMfaSecret(row.secretCiphertext);
    const now = new Date(nowMs).toISOString().slice(0, 23).replace("T", " ");
    if (secret) {
      const totp = verifyTotp(secret, code, nowMs, row.lastUsedStep ?? null);
      if (totp.ok) {
        await tx.update(platformUserMfaTable).set({ lastUsedStep: totp.step, rowVersion: row.rowVersion + 1, updatedAt: now })
          .where(eq(platformUserMfaTable.id, row.id));
        return { method: "totp" as const, recoveryCodesRemaining: remainingRecoveryCodes(codes) };
      }
    }
    const idx = matchRecoveryCode(codes, code);
    if (idx < 0) throw new PlatformSecurityError("INVALID_CODE", "Código inválido.");
    const updated = codes.map((c, i) => (i === idx ? { ...c, usedAt: new Date(nowMs).toISOString() } : c));
    await tx.update(platformUserMfaTable).set({ recoveryCodes: updated, rowVersion: row.rowVersion + 1, updatedAt: now })
      .where(eq(platformUserMfaTable.id, row.id));
    const remaining = remainingRecoveryCodes(updated);
    await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_recovery_code_used", recoveryCodesRemaining: remaining }, actor.actorUserId);
    return { method: "recovery" as const, recoveryCodesRemaining: remaining };
  });
}

/** Desativa o próprio MFA (exige um código válido — TOTP ou recuperação), encerra as demais sessões e audita. */
export async function disableOwnMfa(actor: ControlCenterActor, code: string, nowMs: number): Promise<{ tokenVersion: number }> {
  const db = await requireControlCenterDb();
  return db.transaction(async (tx) => {
    const row = await lockMfa(tx, actor.actorUserId);
    if (!row) throw new PlatformSecurityError("INVALID_STATE", "Não há MFA cadastrado.");
    if (row.status === "active") {
      const secret = decryptMfaSecret(row.secretCiphertext);
      const totpOk = secret ? verifyTotp(secret, code, nowMs, row.lastUsedStep ?? null).ok : false;
      if (!totpOk && matchRecoveryCode(parseCodes(row.recoveryCodes), code) < 0) {
        throw new PlatformSecurityError("INVALID_CODE", "Código inválido.");
      }
    }
    await tx.delete(platformUserMfaTable).where(eq(platformUserMfaTable.id, row.id));
    if (row.status === "active") {
      await bumpTokenVersion(actor.actorUserId, tx);
      await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_disabled", by: "self" }, actor.actorUserId);
    }
    return { tokenVersion: await readTokenVersion(tx, actor.actorUserId) };
  });
}

async function requirePlatformStaff(tx: DbExecutor, targetUserId: number): Promise<void> {
  const [u] = await tx.select({ id: users.id, role: users.role }).from(users).where(eq(users.id, targetUserId));
  if (!u) throw new PlatformSecurityError("NOT_FOUND", "Usuário não encontrado.");
  if (u.role !== "admin") throw new PlatformSecurityError("FORBIDDEN_TARGET", "Somente contas da equipe da plataforma são geridas aqui.");
}

/**
 * Owner reseta o MFA de OUTRO membro da equipe (perda do celular e dos códigos): remove o cadastro, encerra as sessões
 * do alvo e audita com justificativa. O próprio Owner usa os códigos de recuperação (não reseta a si mesmo aqui).
 */
export async function resetMfaByOwner(actor: ControlCenterActor, targetUserId: number, reason: string): Promise<{ removed: boolean }> {
  if (targetUserId === actor.actorUserId) throw new PlatformSecurityError("FORBIDDEN_TARGET", "Use seus códigos de recuperação para o próprio MFA.");
  const db = await requireControlCenterDb();
  return db.transaction(async (tx) => {
    await requirePlatformStaff(tx, targetUserId);
    const row = await lockMfa(tx, targetUserId);
    if (row) await tx.delete(platformUserMfaTable).where(eq(platformUserMfaTable.id, row.id));
    await bumpTokenVersion(targetUserId, tx);
    await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_reset", hadMfa: row?.status ?? "none", reason }, targetUserId);
    return { removed: !!row };
  });
}

/** Encerra TODAS as sessões do próprio usuário no servidor (tokenVersion + 1). O chamador reemite o cookie atual. */
export async function revokeOwnSessions(actor: ControlCenterActor): Promise<{ tokenVersion: number }> {
  const db = await requireControlCenterDb();
  return db.transaction(async (tx) => {
    await bumpTokenVersion(actor.actorUserId, tx);
    await insertControlCenterAudit(tx, actor, { operation: "platform_sessions_revoked", by: "self" }, actor.actorUserId);
    return { tokenVersion: await readTokenVersion(tx, actor.actorUserId) };
  });
}

/** Owner encerra todas as sessões de OUTRO membro da equipe da plataforma (com justificativa, auditado). */
export async function revokeUserSessionsByOwner(actor: ControlCenterActor, targetUserId: number, reason: string): Promise<void> {
  if (targetUserId === actor.actorUserId) throw new PlatformSecurityError("FORBIDDEN_TARGET", "Para as próprias sessões use 'Encerrar minhas sessões'.");
  const db = await requireControlCenterDb();
  await db.transaction(async (tx) => {
    await requirePlatformStaff(tx, targetUserId);
    await bumpTokenVersion(targetUserId, tx);
    await insertControlCenterAudit(tx, actor, { operation: "platform_sessions_revoked", by: "owner", reason }, targetUserId);
  });
}

/** Visão da equipe: quem tem MFA ativo (para o Owner acompanhar a adesão). */
export async function listStaffMfaStatus(): Promise<Array<{ userId: number; status: "pending" | "active"; enabledAt: string | null }>> {
  const db = await requireControlCenterDb();
  const rows = await db.select({ userId: platformUserMfaTable.userId, status: platformUserMfaTable.status, enabledAt: platformUserMfaTable.enabledAt })
    .from(platformUserMfaTable);
  return rows.map((r) => ({ userId: r.userId, status: r.status === "active" ? "active" as const : "pending" as const, enabledAt: r.enabledAt ?? null }));
}
