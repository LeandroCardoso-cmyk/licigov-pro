/**
 * COMMERCIAL-GOVERNANCE-FAST-01 (D2) — núcleo transacional da recuperação excepcional de acesso: leitura dos fatos SOB TRAVA, validação
 * da cadeia de autorização no ledger e consumo único no aceite do convite. Não importa `invitationService` (o serviço de convites
 * é quem importa este módulo), para não criar ciclo. Regras puras em `domain/tenantAccessRecovery.ts`.
 */
import { and, eq, isNotNull } from "drizzle-orm";
import { organizationMembers, organizations, platformCapabilityGrantsTable, users } from "../../drizzle/schema";
import { DecisionWriteRaceError, getCurrentDecision, insertDecision, lockDecisionSubject } from "../db/institutionalDecisions";
import type { ProcurementExecutor } from "../db/procurement";
import { planDecision, validateDecisionRequest, type DecisionRequest, type InstitutionalDecision } from "../domain/institutionalDecision";
import {
  ACCESS_RECOVERY_CODES, ACCESS_RECOVERY_DECISION_TYPE, ACCESS_RECOVERY_OUTCOME, ACCESS_RECOVERY_ROLE, ACCESS_RECOVERY_SUBJECT_TYPE,
  EV, accessRecoverySubjectId, assessRecoveryFacts, evidenceValue, recoveryStateOf, type AccessRecoveryCode,
} from "../domain/tenantAccessRecovery";
import { calendarDateInSaoPaulo } from "../domain/licenseResolution";

export class AccessRecoveryDeniedError extends Error {
  constructor(readonly code: AccessRecoveryCode) { super(code); this.name = "AccessRecoveryDeniedError"; }
}

type Tx = ProcurementExecutor;

/** Owners ATIVOS da plataforma (concessão vigente de `platform.owner` E conta ainda admin), lidos sob a trava da transação. */
export async function activePlatformOwnerIds(tx: Tx, lock = true): Promise<number[]> {
  const q = tx.select({ userId: platformCapabilityGrantsTable.userId }).from(platformCapabilityGrantsTable)
    .innerJoin(users, eq(users.id, platformCapabilityGrantsTable.userId))
    .where(and(eq(platformCapabilityGrantsTable.capability, "platform.owner"), isNotNull(platformCapabilityGrantsTable.activeKey), eq(users.role, "admin")));
  const rows = lock ? await q.for("share") : await q;
  return Array.from(new Set(rows.map((r) => r.userId)));
}

export interface LockedRecoveryContext {
  facts: Parameters<typeof assessRecoveryFacts>[0];
  current: InstitutionalDecision | null;
  subjectId: string;
}

/**
 * Trava a linha do ÓRGÃO (mesma trava de toda a cadeia) e lê, sob ela, os fatos que decidem a elegibilidade: órgão ativo, vínculos,
 * administradores institucionais ativos (`admin`/`owner`), situação do e-mail indicado e a decisão corrente do assunto.
 */
export async function readRecoveryContextUnderLock(
  tx: Tx, organizationId: number, emailNormalized: string, involvedOwnerIds: readonly number[], opts: { lock?: boolean } = {},
): Promise<LockedRecoveryContext> {
  const lock = opts.lock !== false;
  const subjectId = accessRecoverySubjectId(emailNormalized);
  // `lock: false` (consulta de status) NÃO trava o órgão nem os membros: leitura pura, sem bloquear operações do órgão.
  const exists = lock
    ? await lockDecisionSubject(tx, organizationId, ACCESS_RECOVERY_SUBJECT_TYPE, subjectId)
    : (await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, organizationId)).limit(1)).length === 1;
  const [org] = exists
    ? await tx.select({ ativo: organizations.ativo }).from(organizations).where(eq(organizations.id, organizationId)).limit(1)
    : [];
  const members = exists
    ? await (async () => {
        const q = tx.select({ userId: organizationMembers.userId, role: organizationMembers.role, ativo: organizationMembers.ativo })
          .from(organizationMembers).where(eq(organizationMembers.organizationId, organizationId));
        return lock ? q.for("update") : q;
      })()
    : [];
  const [target] = exists ? await tx.select({ id: users.id, role: users.role }).from(users).where(eq(users.email, emailNormalized)).limit(1) : [];
  const facts = {
    org: { exists, ativo: org?.ativo !== false && exists },
    memberCount: members.length,
    activeAdminCount: members.filter((m) => m.ativo && (m.role === "admin" || m.role === "owner")).length,
    targetIsActiveMember: !!target && members.some((m) => m.userId === target.id && m.ativo),
    targetIsPlatformStaff: target?.role === "admin",
    targetUserId: target?.id ?? null,
    involvedOwnerIds,
  };
  const current = exists ? await getCurrentDecision(tx, organizationId, ACCESS_RECOVERY_SUBJECT_TYPE, subjectId, { locking: lock }) : null;
  return { facts, current, subjectId };
}

export interface RecoveryGrant { decision: InstitutionalDecision; requestedBy: number; confirmedBy: number }

/**
 * Valida, SOB A TRAVA DO ÓRGÃO e na MESMA transação que concede o vínculo (aceite) ou emite o convite: órgão ativo, nenhum administrador
 * institucional ativo, e-mail elegível, cadeia no estado `confirmada` e dentro da validade, os DOIS Owners ainda Owners ativos e distintos,
 * e o emissor sendo um deles. Qualquer falha ⇒ `AccessRecoveryDeniedError` (nada é concedido).
 */
export async function assertRecoveryGrantUnderLock(
  tx: Tx, p: { organizationId: number; emailNormalized: string; role: string; issuerUserId: number | null; now?: Date },
): Promise<RecoveryGrant> {
  if (p.role !== ACCESS_RECOVERY_ROLE || p.issuerUserId == null) throw new AccessRecoveryDeniedError(ACCESS_RECOVERY_CODES.targetIneligible);
  const ctx = await readRecoveryContextUnderLock(tx, p.organizationId, p.emailNormalized, []);
  const denied = assessRecoveryFacts(ctx.facts);
  if (denied) throw new AccessRecoveryDeniedError(denied);
  const state = recoveryStateOf(ctx.current, p.now ?? new Date());
  if (state !== "confirmed" || !ctx.current) {
    throw new AccessRecoveryDeniedError(
      state === "executed" ? ACCESS_RECOVERY_CODES.alreadyExecuted : state === "revoked" ? ACCESS_RECOVERY_CODES.revoked
        : state === "expired" ? ACCESS_RECOVERY_CODES.expired : state === "requested" ? ACCESS_RECOVERY_CODES.notConfirmed : ACCESS_RECOVERY_CODES.notRequested);
  }
  const requestedBy = Number(evidenceValue(ctx.current.evidence, EV.requestedBy));
  const confirmedBy = Number(evidenceValue(ctx.current.evidence, EV.confirmedBy));
  if (!Number.isInteger(requestedBy) || !Number.isInteger(confirmedBy) || requestedBy === confirmedBy) {
    throw new AccessRecoveryDeniedError(ACCESS_RECOVERY_CODES.sameActor);
  }
  if (evidenceValue(ctx.current.evidence, EV.target) !== p.emailNormalized) throw new AccessRecoveryDeniedError(ACCESS_RECOVERY_CODES.targetIneligible);
  const owners = await activePlatformOwnerIds(tx);
  if (!owners.includes(requestedBy) || !owners.includes(confirmedBy)) throw new AccessRecoveryDeniedError(ACCESS_RECOVERY_CODES.ownerRequired);
  if (p.issuerUserId !== requestedBy && p.issuerUserId !== confirmedBy) throw new AccessRecoveryDeniedError(ACCESS_RECOVERY_CODES.ownerRequired);
  if (ctx.facts.targetUserId !== null && (ctx.facts.targetUserId === requestedBy || ctx.facts.targetUserId === confirmedBy)) {
    throw new AccessRecoveryDeniedError(ACCESS_RECOVERY_CODES.targetIneligible);
  }
  return { decision: ctx.current, requestedBy, confirmedBy };
}

/**
 * Consome a autorização (revisão `executada`) NA MESMA transação do aceite: a UNIQUE (órgão, assunto, revisão) impede dois consumos
 * concorrentes (o segundo já vê `executada` sob a trava e é recusado antes de chegar aqui).
 */
export async function consumeRecoveryGrant(
  tx: Tx, grant: RecoveryGrant, p: { acceptingUserId: number; acceptingName: string; invitationId: number; correlationId: string },
): Promise<InstitutionalDecision> {
  const d = grant.decision;
  const request: DecisionRequest = {
    organizationId: d.organizationId, subjectType: ACCESS_RECOVERY_SUBJECT_TYPE, subjectId: d.subjectId,
    decisionType: ACCESS_RECOVERY_DECISION_TYPE, outcome: ACCESS_RECOVERY_OUTCOME.executed,
    decidedByName: p.acceptingName.trim() || `Conta ${p.acceptingUserId}`, decidedByRole: "Administrador restabelecido (aceite do convite de recuperação)",
    decidedByUserId: p.acceptingUserId, decidedAt: calendarDateInSaoPaulo(new Date()),
    basisReference: d.basisReference, reason: `Aceite do convite de recuperação ${p.invitationId}: vínculo de administrador restabelecido conforme a autorização ${d.id}.`,
    evidence: [...d.evidence.filter((e) => e.startsWith(EV.target) || e.startsWith(EV.requestedBy) || e.startsWith(EV.confirmedBy)), `${EV.confirmDecision}${d.id}`, `${EV.invitation}${p.invitationId}`],
    recordedByUserId: p.acceptingUserId, expectedRevision: d.revision,
    idempotencyKey: `access-recovery-exec:${p.invitationId}`, correlationId: p.correlationId,
  };
  if (!validateDecisionRequest(request).ok) throw new AccessRecoveryDeniedError(ACCESS_RECOVERY_CODES.conflict);
  const plan = planDecision(request, { byIdempotencyKey: null, current: d });
  if (plan.kind !== "insert") throw new AccessRecoveryDeniedError(ACCESS_RECOVERY_CODES.conflict);
  try { await insertDecision(tx, plan.decision); } catch (err) {
    if (err instanceof DecisionWriteRaceError) throw new AccessRecoveryDeniedError(ACCESS_RECOVERY_CODES.conflict);
    throw err;
  }
  return plan.decision;
}

