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
 * ADMIN-6 — fechamento pré-comercial:
 * - Desafio de login de USO ÚNICO persistido (`platform_security_tickets`, só hash), consumido atomicamente; limites por
 *   desafio e por conta contados no banco; falhas e bloqueios auditados (nunca o código).
 * - Reautenticação por senha nas operações sensíveis; com a política obrigatória ligada, (re)cadastro exige autorização
 *   de uso único do Owner (ou do comando de recuperação `pnpm platform:mfa:grant`).
 * - Cifragem v2 com chave dedicada opcional, AAD da conta e recifragem preguiçosa; códigos de recuperação em HMAC.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gte, isNull, lt, ne, sql } from "drizzle-orm";
import {
  platformSecurityTicketsTable, platformUserMfaTable, users, type PlatformSecurityTicketRow, type PlatformUserMfaRow,
} from "../../drizzle/schema";
import {
  base32Encode, generateRecoveryCodes, generateTotpSecret, remainingRecoveryCodes, totpProvisioningUri, verifyTotp,
  type StoredRecoveryCode,
} from "../domain/platformMfa";
import {
  decryptMfaSecret, describeStoredSecret, encryptMfaSecret, matchStoredRecoveryCode, MFA_KEY_VERSION, MfaKeyUnavailableError,
  mfaKeyStatus, protectRecoveryCode, activeMfaKeyring, recoveryCodesOnInactiveKey, type MfaKeyStatus,
} from "../services/security/platformMfaCrypto";
import { verifyPassword } from "../services/passwordSecurity";
import { structuredLog } from "../services/observabilityService";
import { getControlCenterPolicyConfig } from "../config/controlCenter";
import { APP_ENV } from "../config/env";
import { bumpTokenVersion } from "./users";
import { getDb } from "./connection";
import { insertControlCenterAudit, isDuplicateKeyError, requireControlCenterDb, type ControlCenterActor, type DbExecutor } from "./controlCenterShared";

export class PlatformSecurityError extends Error {
  constructor(
    readonly code:
      | "NOT_FOUND" | "INVALID_STATE" | "INVALID_CODE" | "FORBIDDEN_TARGET"
      // ADMIN-6
      | "REAUTH_FAILED" | "GRANT_REQUIRED" | "KEY_UNAVAILABLE",
    message: string,
  ) {
    super(message);
    this.name = "PlatformSecurityError";
  }
}

export type MfaStatus = {
  status: "none" | "pending" | "active"; enabledAt: string | null; recoveryCodesRemaining: number;
  /** ADMIN-6 — códigos de recuperação presos a uma chave anterior: gere novos antes de a chave anterior ser retirada. */
  recoveryCodesNeedRegeneration: boolean;
};

/** ADMIN-6 — limites do segundo fator (contados no BANCO: valem entre instâncias e sobrevivem a deploys). */
export const MFA_LOGIN_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const MFA_LOGIN_MAX_ATTEMPTS_PER_CHALLENGE = 5;
export const MFA_ACCOUNT_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const MFA_ACCOUNT_MAX_FAILURES = 10;
export const MFA_ENROLLMENT_GRANT_TTL_MS = 24 * 60 * 60 * 1000;

const TICKET_LOGIN = "mfa_login";
const TICKET_ENROLLMENT = "mfa_enrollment";

function ts(ms: number): string {
  return new Date(ms).toISOString().slice(0, 23).replace("T", " ");
}
function msOf(dbTime: string): number {
  return Date.parse(`${dbTime.replace(" ", "T")}Z`);
}
/** Hash do identificador de alta entropia de um ticket (o identificador em si nunca é persistido). */
function ticketHash(kind: string, raw: string): string {
  return createHash("sha256").update(`licigov:platform-security-ticket:${kind}:${raw}`).digest("hex");
}

function parseCodes(raw: unknown): StoredRecoveryCode[] {
  const value = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
  if (!Array.isArray(value)) return [];
  return value.filter((c): c is StoredRecoveryCode => !!c && typeof (c as StoredRecoveryCode).hash === "string")
    .map((c) => ({
      hash: c.hash, usedAt: typeof c.usedAt === "string" ? c.usedAt : null,
      ...(c.alg === "hmac-sha256" ? { alg: "hmac-sha256" as const } : {}),
      ...(typeof c.kid === "string" ? { kid: c.kid } : {}),
    }));
}

function protectCodes(codes: readonly string[]): StoredRecoveryCode[] {
  try {
    return codes.map((c) => protectRecoveryCode(c));
  } catch (err) {
    if (err instanceof MfaKeyUnavailableError) throw new PlatformSecurityError("KEY_UNAVAILABLE", err.message);
    throw err;
  }
}

function encryptFor(secret: Uint8Array, userId: number): string {
  try {
    return encryptMfaSecret(secret, userId);
  } catch (err) {
    if (err instanceof MfaKeyUnavailableError) throw new PlatformSecurityError("KEY_UNAVAILABLE", err.message);
    throw err;
  }
}

async function lockMfa(tx: DbExecutor, userId: number): Promise<PlatformUserMfaRow | null> {
  const [row] = await tx.select().from(platformUserMfaTable).where(eq(platformUserMfaTable.userId, userId)).for("update");
  return row ?? null;
}

async function readTokenVersion(tx: DbExecutor, userId: number): Promise<number> {
  const [u] = await tx.select({ tv: users.tokenVersion }).from(users).where(eq(users.id, userId));
  return u?.tv ?? 0;
}

/**
 * Confere o segundo fator contra a linha ATIVA já travada e grava o efeito (anti-replay do passo TOTP, consumo do código
 * de recuperação, recifragem preguiçosa com a chave ativa). Não lança em código errado: devolve null (o chamador decide
 * o que registrar — a falha precisa ser gravada FORA de um rollback).
 */
async function applySecondFactor(
  tx: DbExecutor, row: PlatformUserMfaRow, code: string, nowMs: number,
): Promise<{ method: "totp" | "recovery"; codes: StoredRecoveryCode[] } | null> {
  const codes = parseCodes(row.recoveryCodes);
  const decrypted = decryptMfaSecret(row.secretCiphertext, row.userId);
  const now = ts(nowMs);
  if (decrypted) {
    const totp = verifyTotp(decrypted.secret, code, nowMs, row.lastUsedStep ?? null);
    if (totp.ok) {
      const reencrypt = !decrypted.current && activeMfaKeyring().active
        ? { secretCiphertext: encryptMfaSecret(decrypted.secret, row.userId), keyVersion: MFA_KEY_VERSION } : {};
      await tx.update(platformUserMfaTable).set({ lastUsedStep: totp.step, ...reencrypt, rowVersion: row.rowVersion + 1, updatedAt: now })
        .where(eq(platformUserMfaTable.id, row.id));
      return { method: "totp", codes };
    }
  }
  const idx = matchStoredRecoveryCode(codes, code);
  if (idx < 0) return null;
  const updated = codes.map((c, i) => (i === idx ? { ...c, usedAt: new Date(nowMs).toISOString() } : c));
  await tx.update(platformUserMfaTable).set({ recoveryCodes: updated, rowVersion: row.rowVersion + 1, updatedAt: now })
    .where(eq(platformUserMfaTable.id, row.id));
  return { method: "recovery", codes: updated };
}

/**
 * ADMIN-6 — reautenticação recente: a senha ATUAL da conta é exigida no próprio pedido das operações sensíveis
 * (cadastrar/desativar MFA, gerar novos códigos, atos do Owner sobre o MFA de terceiros). Falha é auditada sem a senha.
 */
export async function assertRecentPassword(actor: ControlCenterActor, password: string): Promise<void> {
  const db = await requireControlCenterDb();
  const [u] = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, actor.actorUserId));
  const ok = !!u?.hash && !!password && (await verifyPassword(password, u.hash));
  if (ok) return;
  await insertControlCenterAudit(db, actor, { operation: "platform_reauth_failed" }, actor.actorUserId);
  structuredLog({ level: "warn", service: "platform-security", operation: "platform_reauth_failed", userId: actor.actorUserId, correlationId: actor.correlationId });
  throw new PlatformSecurityError("REAUTH_FAILED", "Senha atual incorreta.");
}

export async function getMfaStatus(userId: number): Promise<MfaStatus> {
  const db = await requireControlCenterDb();
  const [row] = await db.select().from(platformUserMfaTable).where(eq(platformUserMfaTable.userId, userId));
  if (!row) return { status: "none", enabledAt: null, recoveryCodesRemaining: 0, recoveryCodesNeedRegeneration: false };
  const active = row.status === "active";
  const codes = active ? parseCodes(row.recoveryCodes) : [];
  return {
    status: active ? "active" : "pending",
    enabledAt: row.enabledAt ?? null,
    recoveryCodesRemaining: active ? remainingRecoveryCodes(codes) : 0,
    recoveryCodesNeedRegeneration: active && recoveryCodesOnInactiveKey(codes),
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

/** ADMIN-6 — com a política de MFA obrigatório ligada, (re)cadastrar exige autorização de uso único emitida pelo Owner. */
export function enrollmentGrantRequired(env?: NodeJS.ProcessEnv): boolean {
  return getControlCenterPolicyConfig(env).mfaRequired;
}

function normalizeGrantCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

async function lockTicket(tx: DbExecutor, hash: string): Promise<PlatformSecurityTicketRow | null> {
  const [row] = await tx.select().from(platformSecurityTicketsTable).where(eq(platformSecurityTicketsTable.ticketHash, hash)).for("update");
  return row ?? null;
}

function ticketOpen(t: PlatformSecurityTicketRow, nowMs: number): boolean {
  return !t.consumedAt && !t.revokedAt && msOf(t.expiresAt) > nowMs;
}

/**
 * Inicia (ou reinicia) o cadastro: gera um segredo novo, guarda CIFRADO (v2, AAD da conta) como `pending` e devolve o
 * segredo em Base32 e a URI otpauth. Nada muda no login até a confirmação. MFA já ativo ⇒ INVALID_STATE.
 * ADMIN-6: com a política obrigatória ligada, consome (na MESMA transação) a autorização de cadastro emitida pelo Owner
 * para esta conta — saber só a senha não basta para assumir o segundo fator de uma conta sujeita à política.
 */
export async function startMfaEnrollment(
  userId: number, accountLabel: string, opts: { actor?: ControlCenterActor; grantCode?: string | null; requireGrant?: boolean } = {},
): Promise<{ secret: string; otpauthUri: string }> {
  const db = await requireControlCenterDb();
  const secret = generateTotpSecret();
  const ciphertext = encryptFor(secret, userId);
  const requireGrant = opts.requireGrant ?? false;
  const nowMs = Date.now();
  try {
    await db.transaction(async (tx) => {
      if (requireGrant) {
        const raw = normalizeGrantCode(opts.grantCode ?? "");
        const ticket = raw.length >= 12 ? await lockTicket(tx, ticketHash(TICKET_ENROLLMENT, raw)) : null;
        const tv = await readTokenVersion(tx, userId);
        if (!ticket || ticket.purpose !== TICKET_ENROLLMENT || ticket.userId !== userId || ticket.tokenVersion !== tv || !ticketOpen(ticket, nowMs)) {
          throw new PlatformSecurityError("GRANT_REQUIRED", "Autorização de cadastro do MFA ausente, inválida ou expirada. Peça uma nova ao Owner.");
        }
        await tx.update(platformSecurityTicketsTable).set({ consumedAt: ts(nowMs) }).where(eq(platformSecurityTicketsTable.id, ticket.id));
        if (opts.actor) await insertControlCenterAudit(tx, opts.actor, { operation: "platform_mfa_enrollment_grant_used", grantId: ticket.id }, userId);
      }
      const row = await lockMfa(tx, userId);
      if (row?.status === "active") throw new PlatformSecurityError("INVALID_STATE", "O MFA já está ativo. Desative-o antes de cadastrar outro aplicativo.");
      if (row) {
        await tx.update(platformUserMfaTable).set({
          secretCiphertext: ciphertext, keyVersion: MFA_KEY_VERSION, lastUsedStep: null, recoveryCodes: [],
          rowVersion: row.rowVersion + 1, updatedAt: ts(nowMs),
        }).where(eq(platformUserMfaTable.id, row.id));
      } else {
        await tx.insert(platformUserMfaTable).values({
          userId, status: "pending", secretCiphertext: ciphertext, keyVersion: MFA_KEY_VERSION, recoveryCodes: [],
        });
      }
    });
  } catch (error) {
    if (error instanceof PlatformSecurityError && error.code === "GRANT_REQUIRED" && opts.actor) {
      await insertControlCenterAudit(db, opts.actor, { operation: "platform_mfa_enrollment_grant_refused" }, userId);
      structuredLog({ level: "warn", service: "platform-security", operation: "platform_mfa_enrollment_grant_refused", userId, correlationId: opts.actor.correlationId });
    }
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

/**
 * Confirma o cadastro com um código do aplicativo: ativa o MFA, gera 10 códigos de recuperação (devolvidos UMA vez, em
 * claro; persistidos só como HMAC), encerra as demais sessões (tokenVersion + 1) e audita.
 */
export async function confirmMfaEnrollment(
  actor: ControlCenterActor, code: string, nowMs: number,
): Promise<{ recoveryCodes: string[]; tokenVersion: number }> {
  const db = await requireControlCenterDb();
  const codes = generateRecoveryCodes();
  const stored = protectCodes(codes);
  return db.transaction(async (tx) => {
    const row = await lockMfa(tx, actor.actorUserId);
    if (!row || row.status !== "pending") throw new PlatformSecurityError("INVALID_STATE", "Nenhum cadastro de MFA pendente. Inicie o cadastro novamente.");
    const decrypted = decryptMfaSecret(row.secretCiphertext, actor.actorUserId);
    if (!decrypted) throw new PlatformSecurityError("INVALID_STATE", "Cadastro de MFA ilegível. Inicie o cadastro novamente.");
    const result = verifyTotp(decrypted.secret, code, nowMs, null);
    if (!result.ok) throw new PlatformSecurityError("INVALID_CODE", "Código inválido. Confira o horário do celular e tente o código atual.");
    const now = ts(nowMs);
    await tx.update(platformUserMfaTable).set({
      status: "active", lastUsedStep: result.step, recoveryCodes: stored, enabledAt: now, rowVersion: row.rowVersion + 1, updatedAt: now,
    }).where(eq(platformUserMfaTable.id, row.id));
    await bumpTokenVersion(actor.actorUserId, tx);
    await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_enabled", method: "totp" }, actor.actorUserId);
    return { recoveryCodes: codes, tokenVersion: await readTokenVersion(tx, actor.actorUserId) };
  });
}

/**
 * Verifica o segundo fator de uma conta (uso direto/testes): TOTP na janela, sem replay; ou código de recuperação ainda
 * não usado (consumido aqui). Sucesso por recuperação é auditado. Falha ⇒ INVALID_CODE (sem detalhar).
 * O LOGIN usa `verifyMfaLoginChallenge` (desafio de uso único + limites no banco).
 */
export async function verifyMfaCode(
  actor: ControlCenterActor, code: string, nowMs: number,
): Promise<{ method: "totp" | "recovery"; recoveryCodesRemaining: number }> {
  const db = await requireControlCenterDb();
  return db.transaction(async (tx) => {
    const row = await lockMfa(tx, actor.actorUserId);
    if (!row || row.status !== "active") throw new PlatformSecurityError("INVALID_STATE", "MFA não está ativo para esta conta.");
    const applied = await applySecondFactor(tx, row, code, nowMs);
    if (!applied) throw new PlatformSecurityError("INVALID_CODE", "Código inválido.");
    const remaining = remainingRecoveryCodes(applied.codes);
    if (applied.method === "recovery") {
      await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_recovery_code_used", recoveryCodesRemaining: remaining }, actor.actorUserId);
    }
    return { method: applied.method, recoveryCodesRemaining: remaining };
  });
}

/**
 * ADMIN-6 — primeira etapa do login com MFA: registra um desafio de USO ÚNICO (só o hash do identificador é guardado),
 * vinculado à conta e à tokenVersion, válido por 5 minutos. Devolve o identificador para ir no JWT do desafio.
 * Higiene limitada: remove desafios desta conta vencidos há mais de 1 dia.
 */
export async function issueMfaLoginChallenge(
  userId: number, tokenVersion: number, correlationId: string | undefined, nowMs: number,
): Promise<{ challengeId: string; expiresAtMs: number }> {
  const db = await requireControlCenterDb();
  const challengeId = randomBytes(24).toString("base64url");
  const expiresAtMs = nowMs + MFA_LOGIN_CHALLENGE_TTL_MS;
  await db.delete(platformSecurityTicketsTable).where(and(
    eq(platformSecurityTicketsTable.userId, userId), eq(platformSecurityTicketsTable.purpose, TICKET_LOGIN),
    lt(platformSecurityTicketsTable.expiresAt, ts(nowMs - 24 * 60 * 60 * 1000)),
  ));
  await db.insert(platformSecurityTicketsTable).values({
    ticketHash: ticketHash(TICKET_LOGIN, challengeId), purpose: TICKET_LOGIN, userId, tokenVersion,
    expiresAt: ts(expiresAtMs), correlationId: correlationId?.slice(0, 64) ?? null, createdAt: ts(nowMs),
  });
  return { challengeId, expiresAtMs };
}

export type MfaLoginOutcome =
  | { ok: true; method: "totp" | "recovery"; recoveryCodesRemaining: number }
  | { ok: false; reason: "challenge" | "code" | "locked" };

/**
 * ADMIN-6 — segunda etapa do login: numa ÚNICA transação trava o desafio (FOR UPDATE), confere conta, tokenVersion,
 * validade e uso; aplica o limite por conta (soma das falhas recentes no banco — compartilhado entre instâncias); confere
 * o código (TOTP sem replay ou recuperação de uso único) e CONSOME o desafio no sucesso (os demais desafios abertos da
 * conta são invalidados). Falhas são gravadas e auditadas (sem o código) e a transação é confirmada — por isso o
 * resultado é um valor e não uma exceção. Dois envios simultâneos do mesmo desafio: o segundo encontra-o consumido.
 */
export async function verifyMfaLoginChallenge(
  input: { userId: number; tokenVersion: number; challengeId: string; correlationId?: string; ipAddress?: string | null },
  code: string, nowMs: number,
): Promise<MfaLoginOutcome> {
  const db = await requireControlCenterDb();
  const actor: ControlCenterActor = { actorUserId: input.userId, correlationId: input.correlationId ?? "", ipAddress: input.ipAddress ?? undefined };
  const outcome = await db.transaction(async (tx): Promise<MfaLoginOutcome & { audit?: Record<string, unknown>[] }> => {
    const ticket = await lockTicket(tx, ticketHash(TICKET_LOGIN, input.challengeId));
    if (!ticket || ticket.purpose !== TICKET_LOGIN || ticket.userId !== input.userId || ticket.tokenVersion !== input.tokenVersion
      || !ticketOpen(ticket, nowMs) || ticket.attempts >= MFA_LOGIN_MAX_ATTEMPTS_PER_CHALLENGE) {
      return { ok: false, reason: "challenge" };
    }
    // A trava do registro de MFA da conta SERIALIZA as verificações concorrentes de desafios diferentes da mesma conta.
    // A soma das falhas vem DEPOIS dela: as leituras anteriores são travadoras (FOR UPDATE), então a primeira leitura
    // consistente — que abre o snapshot no REPEATABLE READ — é a soma, e ela enxerga todas as falhas já confirmadas por
    // quem segurou a trava antes (auditoria ADMIN-6: somar antes da trava deixava N desafios simultâneos passarem do limite).
    const row = await lockMfa(tx, input.userId);
    if (!row || row.status !== "active") return { ok: false, reason: "challenge" };
    const [{ failures }] = await tx.select({ failures: sql<number>`COALESCE(SUM(${platformSecurityTicketsTable.attempts}), 0)` })
      .from(platformSecurityTicketsTable)
      .where(and(
        eq(platformSecurityTicketsTable.userId, input.userId), eq(platformSecurityTicketsTable.purpose, TICKET_LOGIN),
        gte(platformSecurityTicketsTable.createdAt, ts(nowMs - MFA_ACCOUNT_FAILURE_WINDOW_MS)),
      ));
    if (Number(failures) >= MFA_ACCOUNT_MAX_FAILURES) return { ok: false, reason: "locked" };
    const applied = await applySecondFactor(tx, row, code, nowMs);
    if (!applied) {
      const attempts = ticket.attempts + 1;
      const challengeRevoked = attempts >= MFA_LOGIN_MAX_ATTEMPTS_PER_CHALLENGE;
      await tx.update(platformSecurityTicketsTable).set({ attempts, ...(challengeRevoked ? { revokedAt: ts(nowMs) } : {}) })
        .where(eq(platformSecurityTicketsTable.id, ticket.id));
      await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_login_failed", challengeAttempts: attempts, challengeRevoked }, input.userId);
      const accountLocked = Number(failures) + 1 >= MFA_ACCOUNT_MAX_FAILURES;
      if (accountLocked) {
        await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_account_locked", windowMinutes: MFA_ACCOUNT_FAILURE_WINDOW_MS / 60000 }, input.userId);
      }
      return { ok: false, reason: accountLocked ? "locked" : "code" };
    }
    const now = ts(nowMs);
    await tx.update(platformSecurityTicketsTable).set({ consumedAt: now }).where(eq(platformSecurityTicketsTable.id, ticket.id));
    await tx.update(platformSecurityTicketsTable).set({ revokedAt: now }).where(and(
      eq(platformSecurityTicketsTable.userId, input.userId), eq(platformSecurityTicketsTable.purpose, TICKET_LOGIN),
      ne(platformSecurityTicketsTable.id, ticket.id), isNull(platformSecurityTicketsTable.consumedAt), isNull(platformSecurityTicketsTable.revokedAt),
    ));
    const remaining = remainingRecoveryCodes(applied.codes);
    if (applied.method === "recovery") {
      await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_recovery_code_used", recoveryCodesRemaining: remaining }, input.userId);
    }
    return { ok: true, method: applied.method, recoveryCodesRemaining: remaining };
  });
  if (!outcome.ok) {
    structuredLog({ level: "warn", service: "platform-security", operation: `platform_mfa_login_refused_${outcome.reason}`, userId: input.userId, correlationId: input.correlationId });
  }
  return outcome;
}

/** Desativa o próprio MFA (exige um código válido — TOTP ou recuperação), encerra as demais sessões e audita. */
export async function disableOwnMfa(actor: ControlCenterActor, code: string, nowMs: number): Promise<{ tokenVersion: number }> {
  const db = await requireControlCenterDb();
  return db.transaction(async (tx) => {
    const row = await lockMfa(tx, actor.actorUserId);
    if (!row) throw new PlatformSecurityError("INVALID_STATE", "Não há MFA cadastrado.");
    if (row.status === "active") {
      const decrypted = decryptMfaSecret(row.secretCiphertext, actor.actorUserId);
      const totpOk = decrypted ? verifyTotp(decrypted.secret, code, nowMs, row.lastUsedStep ?? null).ok : false;
      if (!totpOk && matchStoredRecoveryCode(parseCodes(row.recoveryCodes), code) < 0) {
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

/**
 * ADMIN-6 — gera um NOVO conjunto de 10 códigos de recuperação (os anteriores deixam de valer). Exige um código válido
 * do segundo fator (TOTP sem replay, ou um código de recuperação, consumido). Devolvidos uma vez; persistidos como HMAC.
 */
export async function regenerateRecoveryCodes(actor: ControlCenterActor, code: string, nowMs: number): Promise<{ recoveryCodes: string[] }> {
  const db = await requireControlCenterDb();
  const fresh = generateRecoveryCodes();
  const stored = protectCodes(fresh);
  return db.transaction(async (tx) => {
    const row = await lockMfa(tx, actor.actorUserId);
    if (!row || row.status !== "active") throw new PlatformSecurityError("INVALID_STATE", "MFA não está ativo para esta conta.");
    const applied = await applySecondFactor(tx, row, code, nowMs);
    if (!applied) throw new PlatformSecurityError("INVALID_CODE", "Código inválido.");
    await tx.update(platformUserMfaTable).set({ recoveryCodes: stored, rowVersion: row.rowVersion + 2, updatedAt: ts(nowMs) })
      .where(eq(platformUserMfaTable.id, row.id));
    await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_recovery_codes_regenerated", verifiedWith: applied.method }, actor.actorUserId);
    return { recoveryCodes: fresh };
  });
}

/**
 * Alvo de atos sobre MFA/sessões de terceiros: conta da equipe da plataforma OU conta que ainda guarda um MFA da época
 * em que era da equipe (rebaixada) — sem isso, um ex-admin que perdeu o celular ficaria sem saída.
 */
async function requireStaffOrMfaHolder(tx: DbExecutor, targetUserId: number, hasMfaRow: boolean): Promise<void> {
  const [u] = await tx.select({ id: users.id, role: users.role }).from(users).where(eq(users.id, targetUserId));
  if (!u) throw new PlatformSecurityError("NOT_FOUND", "Usuário não encontrado.");
  if (u.role !== "admin" && !hasMfaRow) throw new PlatformSecurityError("FORBIDDEN_TARGET", "Somente contas da equipe da plataforma são geridas aqui.");
}

async function requirePlatformStaff(tx: DbExecutor, targetUserId: number): Promise<void> {
  await requireStaffOrMfaHolder(tx, targetUserId, false);
}

/**
 * Owner reseta o MFA de OUTRO membro da equipe (perda do celular e dos códigos): remove o cadastro, encerra as sessões
 * do alvo e audita com justificativa. O próprio Owner usa os códigos de recuperação (ou o comando de recuperação).
 */
export async function resetMfaByOwner(actor: ControlCenterActor, targetUserId: number, reason: string): Promise<{ removed: boolean }> {
  if (targetUserId === actor.actorUserId) throw new PlatformSecurityError("FORBIDDEN_TARGET", "Use seus códigos de recuperação para o próprio MFA.");
  const db = await requireControlCenterDb();
  return db.transaction(async (tx) => {
    const row = await lockMfa(tx, targetUserId);
    await requireStaffOrMfaHolder(tx, targetUserId, !!row);
    if (row) await tx.delete(platformUserMfaTable).where(eq(platformUserMfaTable.id, row.id));
    await bumpTokenVersion(targetUserId, tx);
    await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_reset", hadMfa: row?.status ?? "none", reason }, targetUserId);
    return { removed: !!row };
  });
}

/**
 * ADMIN-6 — autorização de (re)cadastro do MFA: temporária (24 h), de uso único, vinculada à conta-alvo e à sua
 * tokenVersion, auditada. O código é devolvido UMA vez (para ser entregue à pessoa por canal próprio) e só o hash fica.
 *  - Via Control Center: emitida pelo Owner (modo de transição: qualquer admin) para OUTRA conta da equipe.
 *  - Via comando (`pnpm platform:mfa:grant`): recuperação com acesso ao banco — pode ser para a própria conta do Owner e,
 *    com `resetExisting`, remove antes o MFA perdido (encerrando as sessões). Sempre auditada com `via: "cli"` e ambiente.
 * Emitir uma nova autorização revoga as anteriores ainda abertas da mesma conta.
 */
export async function issueMfaEnrollmentGrant(
  actor: ControlCenterActor, targetUserId: number, reason: string, nowMs: number,
  opts: { via?: "control_center" | "cli"; resetExisting?: boolean } = {},
): Promise<{ code: string; expiresAt: string; resetPerformed: boolean }> {
  const via = opts.via ?? "control_center";
  if (via !== "cli" && targetUserId === actor.actorUserId) {
    throw new PlatformSecurityError("FORBIDDEN_TARGET", "A autorização de cadastro é emitida para OUTRA pessoa da equipe.");
  }
  const db = await requireControlCenterDb();
  const code = generateRecoveryCodes(2).join("-");
  const expiresAt = ts(nowMs + MFA_ENROLLMENT_GRANT_TTL_MS);
  return db.transaction(async (tx) => {
    // Ordem de travas igual à do cadastro e do login (tickets → MFA), evitando ciclo de espera.
    await tx.update(platformSecurityTicketsTable).set({ revokedAt: ts(nowMs) }).where(and(
      eq(platformSecurityTicketsTable.userId, targetUserId), eq(platformSecurityTicketsTable.purpose, TICKET_ENROLLMENT),
      isNull(platformSecurityTicketsTable.consumedAt), isNull(platformSecurityTicketsTable.revokedAt),
    ));
    const row = await lockMfa(tx, targetUserId);
    await requirePlatformStaff(tx, targetUserId);
    let resetPerformed = false;
    if (row?.status === "active") {
      if (!opts.resetExisting) throw new PlatformSecurityError("INVALID_STATE", "Esta conta já tem MFA ativo. Redefina o MFA antes de autorizar um novo cadastro.");
      await tx.delete(platformUserMfaTable).where(eq(platformUserMfaTable.id, row.id));
      await bumpTokenVersion(targetUserId, tx);
      await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_reset", hadMfa: "active", reason, via, appEnv: APP_ENV }, targetUserId);
      resetPerformed = true;
    }
    await tx.insert(platformSecurityTicketsTable).values({
      ticketHash: ticketHash(TICKET_ENROLLMENT, normalizeGrantCode(code)), purpose: TICKET_ENROLLMENT, userId: targetUserId,
      tokenVersion: await readTokenVersion(tx, targetUserId), issuedByUserId: via === "cli" ? null : actor.actorUserId,
      reason, expiresAt, correlationId: actor.correlationId?.slice(0, 64) || null, createdAt: ts(nowMs),
    });
    await insertControlCenterAudit(tx, actor, { operation: "platform_mfa_enrollment_grant_issued", expiresAt, reason, via, appEnv: APP_ENV }, targetUserId);
    return { code, expiresAt, resetPerformed };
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

/** Visão da equipe: quem tem MFA ativo (para o Owner acompanhar a adesão) e autorização de cadastro aberta. */
export async function listStaffMfaStatus(nowMs: number = Date.now()): Promise<Array<{ userId: number; status: "pending" | "active"; enabledAt: string | null }>> {
  void nowMs;
  const db = await requireControlCenterDb();
  const rows = await db.select({ userId: platformUserMfaTable.userId, status: platformUserMfaTable.status, enabledAt: platformUserMfaTable.enabledAt })
    .from(platformUserMfaTable);
  return rows.map((r) => ({ userId: r.userId, status: r.status === "active" ? "active" as const : "pending" as const, enabledAt: r.enabledAt ?? null }));
}

/** Autorizações de cadastro ainda abertas (sem o código), por conta — para o Owner ver o que está pendente. */
export async function listOpenEnrollmentGrants(nowMs: number = Date.now()): Promise<Array<{ userId: number; expiresAt: string }>> {
  const db = await requireControlCenterDb();
  const rows = await db.select({ userId: platformSecurityTicketsTable.userId, expiresAt: platformSecurityTicketsTable.expiresAt })
    .from(platformSecurityTicketsTable)
    .where(and(
      eq(platformSecurityTicketsTable.purpose, TICKET_ENROLLMENT), isNull(platformSecurityTicketsTable.consumedAt),
      isNull(platformSecurityTicketsTable.revokedAt), gte(platformSecurityTicketsTable.expiresAt, ts(nowMs)),
    ));
  return rows;
}

/**
 * ADMIN-6 — situação da proteção do MFA para o Owner: origem da chave ativa (sem revelá-la) e quantos registros ainda
 * estão em chave/formato antigo (recifrados automaticamente no próximo uso bem-sucedido; nenhuma recifragem em lote).
 */
export async function getMfaProtectionStatus(): Promise<MfaKeyStatus & {
  records: { total: number; onActiveKey: number; pendingReencryption: number; unreadable: number; recoveryCodesOnPreviousKey: number };
}> {
  const db = await requireControlCenterDb();
  const status = mfaKeyStatus();
  const ring = activeMfaKeyring();
  const rows = await db.select({ c: platformUserMfaTable.secretCiphertext, st: platformUserMfaTable.status, rc: platformUserMfaTable.recoveryCodes })
    .from(platformUserMfaTable);
  let onActiveKey = 0;
  let pendingReencryption = 0;
  let unreadable = 0;
  // ADMIN-6 (auditoria) — a recifragem preguiçosa move só o segredo TOTP; os códigos de recuperação presos à chave anterior
  // só se renovam quando a pessoa gera novos. Retirar a chave anterior com este número > 0 invalida esses códigos.
  let recoveryCodesOnPreviousKey = 0;
  for (const r of rows) {
    const d = describeStoredSecret(r.c);
    if (d.format === "v2" && d.kid && d.kid === status.activeKeyId) onActiveKey++;
    else if ((d.format === "v2" && d.kid && ring.readable.has(d.kid)) || (d.format === "v1" && ring.legacyV1)) pendingReencryption++;
    else unreadable++;
    if (r.st === "active" && recoveryCodesOnInactiveKey(parseCodes(r.rc), ring)) recoveryCodesOnPreviousKey++;
  }
  return { ...status, records: { total: rows.length, onActiveKey, pendingReencryption, unreadable, recoveryCodesOnPreviousKey } };
}
