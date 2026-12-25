/**
 * COMMERCIAL-GOVERNANCE-FAST-01 (D2) — recuperação EXCEPCIONAL de acesso de órgão sem administrador institucional ativo.
 *
 * Fluxo (ver `domain/tenantAccessRecovery.ts`): Owner A SOLICITA (referência verificável do pedido/autoridade do órgão + justificativa)
 * → Owner B (≠ A) CONFIRMA → um deles EMITE o convite canônico de `admin` → o ACEITE do convite (sob a trava do órgão, mesma transação
 * que cria o vínculo) revalida tudo e consome a autorização (`executada`). Qualquer Owner pode REVOGAR enquanto não consumida.
 *
 * Reuso, sem migration: ledger append-only `institutional_decisions` (CAS por revisão, idempotência, quem registrou), convite
 * institucional (`createInvitation`), auditoria do Control Center na mesma transação (fail-closed) e autoridade de plataforma relida
 * sob trava. NÃO define senha, não personifica, não abre documentos/dados do órgão, não concede `owner` nem poder entre órgãos.
 * O agente de IA nunca age como Owner: as etapas exigem pessoas autenticadas com `platform.owner`.
 */
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { users } from "../../drizzle/schema";
import { getDb } from "../db/connection";
import { assertActorAuthorityInTx, insertControlCenterAudit, type ControlCenterActor } from "../db/controlCenterShared";
import {
  DecisionWriteRaceError, getDecisionByIdempotencyKey, insertDecision,
} from "../db/institutionalDecisions";
import type { ProcurementExecutor } from "../db/procurement";
import { planDecision, validateDecisionRequest, type DecisionRequest, type InstitutionalDecision } from "../domain/institutionalDecision";
import { calendarDateInSaoPaulo } from "../domain/licenseResolution";
import {
  ACCESS_RECOVERY_CODES, ACCESS_RECOVERY_CONFIRMATION_TTL_MS, ACCESS_RECOVERY_DECISION_TYPE, ACCESS_RECOVERY_MESSAGES,
  ACCESS_RECOVERY_OUTCOME, ACCESS_RECOVERY_ROLE, ACCESS_RECOVERY_SUBJECT_TYPE, EV, ACCESS_RECOVERY_JUSTIFICATION_MIN,
  ACCESS_RECOVERY_REFERENCE_MIN, assessRecoveryFacts, evidenceValue, recoveryStateOf, validateRecoveryInput,
  type AccessRecoveryCode, type RecoveryState,
} from "../domain/tenantAccessRecovery";
import { logActivity } from "./activityLogService";
import { createInvitation } from "./invitationService";
import { serviceLogger } from "./observabilityService";
import {
  AccessRecoveryDeniedError, activePlatformOwnerIds, assertRecoveryGrantUnderLock, readRecoveryContextUnderLock,
} from "./tenantAccessRecoveryGrant";

const log = serviceLogger("tenantAccessRecovery");

const STRATEGIC = [{ kind: "strategic" as const }];

function deny(code: AccessRecoveryCode): never {
  const forbidden: AccessRecoveryCode[] = [ACCESS_RECOVERY_CODES.ownerRequired, ACCESS_RECOVERY_CODES.sameActor];
  const notFound: AccessRecoveryCode[] = [ACCESS_RECOVERY_CODES.orgNotFound];
  const bad: AccessRecoveryCode[] = [ACCESS_RECOVERY_CODES.invalidInput];
  const conflict: AccessRecoveryCode[] = [ACCESS_RECOVERY_CODES.conflict, ACCESS_RECOVERY_CODES.alreadyExecuted];
  throw new TRPCError({
    code: forbidden.includes(code) ? "FORBIDDEN" : notFound.includes(code) ? "NOT_FOUND" : bad.includes(code) ? "BAD_REQUEST" : conflict.includes(code) ? "CONFLICT" : "PRECONDITION_FAILED",
    message: `${ACCESS_RECOVERY_MESSAGES[code]} (${code})`,
  });
}

export interface RecoveryTarget { organizationId: number; email: string }
export interface RecoveryStepResult {
  decisionId: string; revision: number; state: RecoveryState; replayed: boolean;
}

type Tx = ProcurementExecutor;

async function actorName(tx: Tx, userId: number): Promise<string> {
  const [u] = await tx.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
  return (u?.name ?? "").trim() || `Conta ${userId}`;
}

/** Autoridade do ator relida SOB TRAVA: precisa ser Owner ATIVO da plataforma (governança ativa). Devolve os Owners ativos. */
async function requireOwnerInTx(tx: Tx, actor: ControlCenterActor): Promise<number[]> {
  await assertActorAuthorityInTx(tx as never, actor.actorUserId, STRATEGIC);
  const owners = await activePlatformOwnerIds(tx);
  if (!owners.includes(actor.actorUserId)) deny(ACCESS_RECOVERY_CODES.ownerRequired);
  return owners;
}

type StepKind = "request" | "confirm" | "revoke";

interface StepInput extends RecoveryTarget {
  kind: StepKind;
  name?: string;
  /** confirmar: atestação literal do 2º Owner (pessoa distinta do solicitante), persistida na evidência. */
  attestedIndependent?: boolean;
  /** solicitar: referência do pedido/autoridade do órgão; confirmar: a MESMA referência conferida pelo 2º Owner. */
  reference: string;
  /** solicitar: justificativa; confirmar: atestação do 2º Owner (conferência da referência e independência do solicitante); revogar: motivo. */
  justification: string;
  idempotencyKey: string;
  now?: Date;
}

const OUTCOME_OF: Record<StepKind, string> = {
  request: ACCESS_RECOVERY_OUTCOME.requested, confirm: ACCESS_RECOVERY_OUTCOME.confirmed, revoke: ACCESS_RECOVERY_OUTCOME.revoked,
};
const ROLE_LABEL: Record<StepKind, string> = {
  request: "Owner da plataforma (solicitante)", confirm: "Owner da plataforma (confirmador independente)", revoke: "Owner da plataforma (revogação)",
};

async function runStep(actor: ControlCenterActor, input: StepInput): Promise<RecoveryStepResult> {
  const check = validateRecoveryInput({ email: input.email, reference: input.reference, justification: input.justification });
  // O prefixo `access-recovery-exec:` é reservado ao consumo da autorização no aceite (não pode ser ocupado por uma etapa).
  if (!check.ok || input.idempotencyKey.trim().length < 8 || input.idempotencyKey.trim().startsWith("access-recovery-exec:")) deny(ACCESS_RECOVERY_CODES.invalidInput);
  const email = check.emailNormalized;
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível — nada foi registrado (fail-closed)." });
  const now = input.now ?? new Date();

  try {
    const out = await db.transaction(async (raw) => {
      const tx = raw as unknown as Tx;
      const owners = await requireOwnerInTx(tx, actor);
      const ctx = await readRecoveryContextUnderLock(tx, input.organizationId, email, [actor.actorUserId]);
      if (!ctx.facts.org.exists) deny(ACCESS_RECOVERY_CODES.orgNotFound);
      const { current, subjectId } = ctx;
      const key = input.idempotencyKey.trim();

      // Replay idempotente vem ANTES das regras de estado (a própria etapa já gravada muda o estado).
      const byKey = await getDecisionByIdempotencyKey(tx, input.organizationId, key);
      if (byKey) {
        const same = byKey.subjectId === subjectId && byKey.outcome === OUTCOME_OF[input.kind] && byKey.recordedByUserId === actor.actorUserId
          && byKey.reason === input.justification.trim() && byKey.basisReference === input.reference.trim()
          && (input.name === undefined || (evidenceValue(byKey.evidence, EV.targetName) ?? "") === input.name.trim().slice(0, 120));
        if (!same) deny(ACCESS_RECOVERY_CODES.conflict);
        return { decision: byKey, replayed: true as const };
      }

      const state = recoveryStateOf(current, now);
      const requestedBy = current ? Number(evidenceValue(current.evidence, EV.requestedBy)) : NaN;
      let involved: number[] = [actor.actorUserId];
      let evidence: string[];

      if (input.kind === "request") {
        if (state === "requested" || state === "confirmed") deny(ACCESS_RECOVERY_CODES.conflict);
        if (!owners.some((id) => id !== actor.actorUserId)) deny(ACCESS_RECOVERY_CODES.secondOwnerRequired);
        const facts = assessRecoveryFacts({ ...ctx.facts, involvedOwnerIds: involved });
        if (facts) deny(facts);
        evidence = [`${EV.target}${email}`, ...(input.name?.trim() ? [`${EV.targetName}${input.name.trim().slice(0, 120)}`] : []), `${EV.requestedBy}${actor.actorUserId}`];
      } else if (input.kind === "confirm") {
        if (state !== "requested" || !current) deny(state === "expired" ? ACCESS_RECOVERY_CODES.expired : state === "revoked" ? ACCESS_RECOVERY_CODES.revoked : ACCESS_RECOVERY_CODES.notRequested);
        if (!Number.isInteger(requestedBy)) deny(ACCESS_RECOVERY_CODES.notRequested);
        if (requestedBy === actor.actorUserId) deny(ACCESS_RECOVERY_CODES.sameActor);
        if (input.reference.trim() !== current!.basisReference.trim()) deny(ACCESS_RECOVERY_CODES.referenceMismatch);
        if (!owners.includes(requestedBy)) deny(ACCESS_RECOVERY_CODES.ownerRequired);
        involved = [requestedBy, actor.actorUserId];
        const facts = assessRecoveryFacts({ ...ctx.facts, involvedOwnerIds: involved });
        if (facts) deny(facts);
        evidence = [
          ...current!.evidence.filter((e) => e.startsWith(EV.target) || e.startsWith(EV.targetName) || e.startsWith(EV.requestedBy)),
          `${EV.requestDecision}${current!.id}`, `${EV.confirmedBy}${actor.actorUserId}`,
          ...(input.attestedIndependent ? ["attested-independent:true"] : []),
          `${EV.validUntil}${new Date(now.getTime() + ACCESS_RECOVERY_CONFIRMATION_TTL_MS).toISOString()}`,
        ];
      } else {
        if ((state !== "requested" && state !== "confirmed") || !current) deny(state === "executed" ? ACCESS_RECOVERY_CODES.alreadyExecuted : ACCESS_RECOVERY_CODES.notRequested);
        evidence = current!.evidence.filter((e) => e.startsWith(EV.target) || e.startsWith(EV.requestedBy) || e.startsWith(EV.confirmedBy));
        evidence.push(`revoked-by:${actor.actorUserId}`);
      }

      const request: DecisionRequest = {
        organizationId: input.organizationId, subjectType: ACCESS_RECOVERY_SUBJECT_TYPE, subjectId,
        decisionType: ACCESS_RECOVERY_DECISION_TYPE, outcome: OUTCOME_OF[input.kind],
        decidedByName: await actorName(tx, actor.actorUserId), decidedByRole: ROLE_LABEL[input.kind], decidedByUserId: actor.actorUserId,
        decidedAt: calendarDateInSaoPaulo(now), basisReference: input.reference.trim(), reason: input.justification.trim(), evidence,
        recordedByUserId: actor.actorUserId, expectedRevision: current?.revision ?? 0, idempotencyKey: key, correlationId: actor.correlationId,
      };
      if (!validateDecisionRequest(request).ok) deny(ACCESS_RECOVERY_CODES.invalidInput);
      const plan = planDecision(request, { byIdempotencyKey: null, current });
      if (plan.kind !== "insert") deny(ACCESS_RECOVERY_CODES.conflict);
      const d = (plan as { decision: InstitutionalDecision }).decision;
      await insertDecision(tx, d);
      await insertControlCenterAudit(tx as never, actor, {
        operation: `tenant.access_recovery.${input.kind}`, organizationId: input.organizationId, subject: subjectId, decisionId: d.id, revision: d.revision,
        outcome: d.outcome, reference: d.basisReference, justification: d.reason, requestedBy: Number.isInteger(requestedBy) ? requestedBy : actor.actorUserId,
        before: state, after: recoveryStateOf(d, now),
      });
      return { decision: d, replayed: false as const };
    });
    log.info("access_recovery_step", { step: input.kind, organizationId: input.organizationId, actorUserId: actor.actorUserId, replayed: out.replayed, correlationId: actor.correlationId });
    return { decisionId: out.decision.id, revision: out.decision.revision, state: recoveryStateOf(out.decision, now), replayed: out.replayed };
  } catch (err) {
    if (err instanceof DecisionWriteRaceError) deny(ACCESS_RECOVERY_CODES.conflict);
    throw err;
  }
}

export const requestAccessRecovery = (actor: ControlCenterActor, i: Omit<StepInput, "kind">) => runStep(actor, { ...i, kind: "request" });
export const confirmAccessRecovery = (actor: ControlCenterActor, i: Omit<StepInput, "kind" | "name">) => runStep(actor, { ...i, kind: "confirm" });
export const revokeAccessRecovery = (actor: ControlCenterActor, i: Omit<StepInput, "kind" | "name">) => runStep(actor, { ...i, kind: "revoke" });

/** Emite o convite canônico de `admin` (token só por e-mail; nunca devolvido). Revalida a cadeia sob trava ANTES de emitir. */
export async function issueAccessRecoveryInvitation(actor: ControlCenterActor, t: RecoveryTarget) {
  const check = validateRecoveryInput({ email: t.email, reference: "x".repeat(ACCESS_RECOVERY_REFERENCE_MIN), justification: "x".repeat(ACCESS_RECOVERY_JUSTIFICATION_MIN) });
  if (!check.ok) deny(ACCESS_RECOVERY_CODES.invalidInput);
  const email = check.emailNormalized;
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível — nada foi emitido (fail-closed)." });

  const grant = await db.transaction(async (raw) => {
    const tx = raw as unknown as Tx;
    await requireOwnerInTx(tx, actor);
    try {
      const g = await assertRecoveryGrantUnderLock(tx, { organizationId: t.organizationId, emailNormalized: email, role: ACCESS_RECOVERY_ROLE, issuerUserId: actor.actorUserId });
      // Auditoria ANTES de emitir (fail-closed: sem trilha, sem convite).
      await insertControlCenterAudit(tx as never, actor, {
        operation: "tenant.access_recovery.invite", organizationId: t.organizationId, decisionId: g.decision.id, revision: g.decision.revision,
        requestedBy: g.requestedBy, confirmedBy: g.confirmedBy,
      });
      return g;
    } catch (err) {
      if (err instanceof AccessRecoveryDeniedError) deny(err.code);
      throw err;
    }
  });

  const invitation = await createInvitation({
    organizationId: t.organizationId, email, role: ACCESS_RECOVERY_ROLE, invitedName: evidenceValue(grant.decision.evidence, EV.targetName) ?? undefined,
    createdByUserId: actor.actorUserId, correlationId: actor.correlationId, accessRecovery: true,
  });
  await logActivity({
    userId: actor.actorUserId, organizationId: t.organizationId, action: "tenant.access_recovery.invited", entityType: "invitation",
    entityId: invitation.id, correlationId: actor.correlationId, details: { decisionId: grant.decision.id },
  });
  return { invitationId: invitation.id, expiresAt: invitation.expiresAt };
}

/** Situação da cadeia (somente leitura, Owner). Nunca devolve token nem dados do órgão além do necessário. */
export async function getAccessRecoveryStatus(actor: ControlCenterActor, t: RecoveryTarget) {
  const check = validateRecoveryInput({ email: t.email, reference: "x".repeat(ACCESS_RECOVERY_REFERENCE_MIN), justification: "x".repeat(ACCESS_RECOVERY_JUSTIFICATION_MIN) });
  if (!check.ok) deny(ACCESS_RECOVERY_CODES.invalidInput);
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
  const owners = await activePlatformOwnerIds(db as unknown as Tx, false);
  if (!owners.includes(actor.actorUserId)) deny(ACCESS_RECOVERY_CODES.ownerRequired);
  // Transação curta e SEM escrita, só para reaproveitar a mesma consulta de fatos usada pelas etapas.
  const ctx = await db.transaction((raw) => readRecoveryContextUnderLock(raw as unknown as Tx, t.organizationId, check.emailNormalized, [], { lock: false }));
  return {
    state: recoveryStateOf(ctx.current, new Date()),
    revision: ctx.current?.revision ?? 0,
    eligibility: assessRecoveryFacts({ ...ctx.facts, involvedOwnerIds: [actor.actorUserId] }),
    activeOwners: owners.length,
    requestedBy: ctx.current ? Number(evidenceValue(ctx.current.evidence, EV.requestedBy)) || null : null,
    confirmedBy: ctx.current ? Number(evidenceValue(ctx.current.evidence, EV.confirmedBy)) || null : null,
    validUntil: ctx.current ? evidenceValue(ctx.current.evidence, EV.validUntil) : null,
  };
}
