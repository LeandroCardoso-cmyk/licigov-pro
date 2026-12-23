/**
 * COMMERCIAL-GOVERNANCE-FAST-01 (D2) — recuperação EXCEPCIONAL de acesso de um órgão SEM administrador institucional ativo.
 *
 * Regras puras (sem banco). A cadeia de autorização vive no ledger APPEND-ONLY `institutional_decisions` (sem migration):
 *   solicitada (Owner A) → confirmada (Owner B ≠ A) → [convite `admin` emitido] → executada (no ACEITE do convite) | revogada.
 * Quem DECIDE a restauração é a plataforma com dupla confirmação; o sistema NÃO prova que A e B são pessoas distintas (duas
 * contas técnicas não provam duas pessoas): a independência é uma atestação organizacional do Owner, registrada, nunca inferida.
 *
 * Só restabelece o administrador institucional indicado (papel `admin`, nunca `owner`) pelo convite canônico: não define senha,
 * não personifica, não dá acesso a documentos/dados do órgão e não transfere poder entre órgãos. Fail-closed em tudo.
 */
import { createHash } from "node:crypto";
import { normalizeInvitationEmail } from "./invitations";

export const ACCESS_RECOVERY_SUBJECT_TYPE = "platform.access_recovery" as const;
export const ACCESS_RECOVERY_DECISION_TYPE = "platform_access_recovery" as const;
export const ACCESS_RECOVERY_ROLE = "admin" as const;
export const ACCESS_RECOVERY_OUTCOME = {
  requested: "solicitada", confirmed: "confirmada", executed: "executada", revoked: "revogada",
} as const;
export type AccessRecoveryOutcome = (typeof ACCESS_RECOVERY_OUTCOME)[keyof typeof ACCESS_RECOVERY_OUTCOME];

/** Validade da confirmação (mesma ordem do convite): vencida ⇒ nova solicitação. */
export const ACCESS_RECOVERY_CONFIRMATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const ACCESS_RECOVERY_REFERENCE_MIN = 8;
export const ACCESS_RECOVERY_JUSTIFICATION_MIN = 20;

/** Códigos estáveis (não traduzir) das recusas. */
export const ACCESS_RECOVERY_CODES = {
  ownerRequired: "ACCESS_RECOVERY_OWNER_REQUIRED",
  secondOwnerRequired: "ACCESS_RECOVERY_SECOND_OWNER_REQUIRED",
  sameActor: "ACCESS_RECOVERY_SAME_ACTOR",
  orgNotFound: "ACCESS_RECOVERY_ORG_NOT_FOUND",
  orgInactive: "ACCESS_RECOVERY_ORG_INACTIVE",
  orgWithoutMembers: "ACCESS_RECOVERY_ORG_WITHOUT_MEMBERS",
  activeAdminExists: "ACCESS_RECOVERY_ACTIVE_ADMIN_EXISTS",
  targetIneligible: "ACCESS_RECOVERY_TARGET_INELIGIBLE",
  invalidInput: "ACCESS_RECOVERY_INVALID_INPUT",
  notRequested: "ACCESS_RECOVERY_NOT_REQUESTED",
  notConfirmed: "ACCESS_RECOVERY_NOT_CONFIRMED",
  expired: "ACCESS_RECOVERY_CONFIRMATION_EXPIRED",
  revoked: "ACCESS_RECOVERY_REVOKED",
  alreadyExecuted: "ACCESS_RECOVERY_ALREADY_EXECUTED",
  conflict: "ACCESS_RECOVERY_CONFLICT",
  referenceMismatch: "ACCESS_RECOVERY_REFERENCE_MISMATCH",
} as const;
export type AccessRecoveryCode = (typeof ACCESS_RECOVERY_CODES)[keyof typeof ACCESS_RECOVERY_CODES];

export const ACCESS_RECOVERY_MESSAGES: Record<AccessRecoveryCode, string> = {
  ACCESS_RECOVERY_OWNER_REQUIRED: "Somente um Owner da plataforma, com a governança ativa, pode conduzir a recuperação excepcional de acesso.",
  ACCESS_RECOVERY_SECOND_OWNER_REQUIRED: "A recuperação exige um SEGUNDO Owner da plataforma, independente do solicitante, para confirmar. Não há segundo Owner ativo: nada foi registrado.",
  ACCESS_RECOVERY_SAME_ACTOR: "A confirmação precisa ser feita por um Owner diferente do solicitante.",
  ACCESS_RECOVERY_ORG_NOT_FOUND: "Órgão não encontrado.",
  ACCESS_RECOVERY_ORG_INACTIVE: "O órgão está desativado: não recebe novos vínculos.",
  ACCESS_RECOVERY_ORG_WITHOUT_MEMBERS: "O órgão não tem nenhum vínculo: use a implantação (onboarding) em vez da recuperação.",
  ACCESS_RECOVERY_ACTIVE_ADMIN_EXISTS: "O órgão ainda tem administrador institucional ativo: a recuperação excepcional não se aplica.",
  ACCESS_RECOVERY_TARGET_INELIGIBLE: "O administrador indicado não é elegível (já é membro ativo do órgão, é conta da equipe da plataforma ou é um dos Owners envolvidos).",
  ACCESS_RECOVERY_INVALID_INPUT: "Informe o e-mail do administrador, a referência verificável do pedido/autoridade do órgão (mín. 8 caracteres) e a justificativa (mín. 20 caracteres).",
  ACCESS_RECOVERY_NOT_REQUESTED: "Não há solicitação de recuperação pendente para este órgão e administrador.",
  ACCESS_RECOVERY_NOT_CONFIRMED: "A recuperação ainda não foi confirmada por um segundo Owner.",
  ACCESS_RECOVERY_CONFIRMATION_EXPIRED: "A confirmação venceu: registre uma nova solicitação.",
  ACCESS_RECOVERY_REVOKED: "A autorização de recuperação foi revogada.",
  ACCESS_RECOVERY_ALREADY_EXECUTED: "Esta autorização de recuperação já foi usada.",
  ACCESS_RECOVERY_REFERENCE_MISMATCH: "A referência informada na confirmação não é a mesma da solicitação: confira o pedido/autoridade do órgão.",
  ACCESS_RECOVERY_CONFLICT: "A recuperação foi alterada por outra pessoa ou a chave de idempotência já foi usada com conteúdo diferente. Nada foi gravado.",
};

/** Assunto do ledger: hash do e-mail normalizado (≤ 64; o e-mail em claro só viaja na evidência do ato). */
export function accessRecoverySubjectId(emailNormalized: string): string {
  return createHash("sha256").update(`access-recovery:${emailNormalized}`).digest("hex").slice(0, 40);
}

export const EV = {
  target: "target:", targetName: "target-name:", requestedBy: "requested-by:", confirmedBy: "confirmed-by:",
  validUntil: "valid-until:", requestDecision: "request-decision:", confirmDecision: "confirm-decision:", invitation: "invitation:",
} as const;

export function evidenceValue(evidence: readonly string[], prefix: string): string | null {
  const hit = evidence.find((e) => e.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

export interface RecoveryInputCheck { ok: boolean; emailNormalized: string }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Validação pura dos campos informados pelo solicitante. */
export function validateRecoveryInput(i: { email: string; reference: string; justification: string }): RecoveryInputCheck {
  const emailNormalized = normalizeInvitationEmail(i.email ?? "");
  const ok = EMAIL_RE.test(emailNormalized) && emailNormalized.length <= 254
    && (i.reference ?? "").trim().length >= ACCESS_RECOVERY_REFERENCE_MIN && (i.reference ?? "").trim().length <= 400
    && (i.justification ?? "").trim().length >= ACCESS_RECOVERY_JUSTIFICATION_MIN;
  return { ok, emailNormalized };
}

export type RecoveryState = "none" | "requested" | "confirmed" | "executed" | "revoked" | "expired";

/** Estado da cadeia = decisão CORRENTE (maior revisão) do assunto. `expired` só existe para `confirmed` com validade vencida. */
export function recoveryStateOf(
  current: { outcome: string; evidence: readonly string[] } | null, now: Date,
): RecoveryState {
  if (!current) return "none";
  if (current.outcome === ACCESS_RECOVERY_OUTCOME.requested) return "requested";
  if (current.outcome === ACCESS_RECOVERY_OUTCOME.executed) return "executed";
  if (current.outcome === ACCESS_RECOVERY_OUTCOME.revoked) return "revoked";
  if (current.outcome === ACCESS_RECOVERY_OUTCOME.confirmed) {
    const until = Date.parse(evidenceValue(current.evidence, EV.validUntil) ?? "");
    return Number.isFinite(until) && now.getTime() < until ? "confirmed" : "expired";
  }
  return "none";
}

export interface RecoveryFacts {
  org: { exists: boolean; ativo: boolean };
  memberCount: number;
  activeAdminCount: number;
  targetIsActiveMember: boolean;
  /** Conta do e-mail indicado (se existir) é da equipe da plataforma (`users.role = admin`). */
  targetIsPlatformStaff: boolean;
  targetUserId: number | null;
  involvedOwnerIds: readonly number[];
}

/** Pré-condições que precisam valer SOB A TRAVA em cada etapa. Devolve o código da recusa ou null. Pura. */
export function assessRecoveryFacts(f: RecoveryFacts): AccessRecoveryCode | null {
  if (!f.org.exists) return ACCESS_RECOVERY_CODES.orgNotFound;
  if (!f.org.ativo) return ACCESS_RECOVERY_CODES.orgInactive;
  if (f.memberCount === 0) return ACCESS_RECOVERY_CODES.orgWithoutMembers;
  if (f.activeAdminCount > 0) return ACCESS_RECOVERY_CODES.activeAdminExists;
  if (f.targetIsActiveMember || f.targetIsPlatformStaff || (f.targetUserId !== null && f.involvedOwnerIds.includes(f.targetUserId))) {
    return ACCESS_RECOVERY_CODES.targetIneligible;
  }
  return null;
}
