/**
 * COMMERCIAL-OPS-UI-01 — modelo puro da tela de recuperação excepcional de acesso (D2). Sem rede e sem React: concentra o que a
 * interface decide SOBRE EXIBIÇÃO (disponibilidade, rótulos, ações oferecidas). A autoridade real é do servidor
 * (`controlCenter.accessRecovery.*`, Owner + segundo Owner); esconder uma ação aqui nunca é controle de acesso.
 */

export const ACCESS_RECOVERY_REFERENCE_MIN = 8;
export const ACCESS_RECOVERY_JUSTIFICATION_MIN = 20;

export type RecoveryState = "none" | "requested" | "confirmed" | "executed" | "revoked" | "expired";

export const RECOVERY_STATE_LABELS: Record<RecoveryState, { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger"; hint: string }> = {
  none: { label: "Sem solicitação", tone: "neutral", hint: "Nenhuma recuperação registrada para este órgão e administrador." },
  requested: { label: "Aguardando segundo Owner", tone: "warning", hint: "Um Owner registrou o pedido; outro Owner, pessoa independente, precisa conferir e confirmar." },
  confirmed: { label: "Confirmada", tone: "info", hint: "Autorizada pelos dois Owners. Falta emitir o convite, que só vale uma vez e só pelo e-mail do administrador." },
  executed: { label: "Executada", tone: "success", hint: "O convite foi aceito e a autorização já foi consumida." },
  revoked: { label: "Revogada", tone: "danger", hint: "A autorização foi revogada e não pode mais ser usada." },
  expired: { label: "Confirmação vencida", tone: "danger", hint: "A confirmação passou de 7 dias. Registre uma nova solicitação." },
};

/** Mesmo texto de `ACCESS_RECOVERY_MESSAGES` (servidor); o teste estático garante a paridade. */
export const ELIGIBILITY_MESSAGES: Record<string, string> = {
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

/** Mensagem legível para um código de elegibilidade (ou para um erro do servidor que carrega o código). */
export function eligibilityMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  return ELIGIBILITY_MESSAGES[code] ?? null;
}

/** Quantos Owners ativos a equipe tem (`platform.owner` concedido a admin de plataforma). Contagem de exibição. */
export function countActiveOwners(members: ReadonlyArray<{ capabilities: readonly string[] }> | undefined): number {
  return (members ?? []).filter((m) => m.capabilities.includes("platform.owner")).length;
}

export type RecoveryAvailability =
  | { available: true }
  | { available: false; reason: "not-governed" | "not-owner" | "owners-unknown" | "second-owner-required"; title: string; message: string };

/**
 * A recuperação só existe com a governança ativa, para Owner, e com DOIS ou mais Owners ativos (um pede, outro confirma).
 * `ownerCount` indefinido = ainda não sabemos (carregando/erro): nunca presumir disponível.
 */
export function recoveryAvailability(i: { isOwner: boolean; governed: boolean; ownerCount: number | undefined }): RecoveryAvailability {
  if (!i.governed) {
    return { available: false, reason: "not-governed", title: "Indisponível: governança da plataforma não está ativa", message: "A recuperação excepcional de acesso só existe com a governança de plataforma ativa (modo governado)." };
  }
  if (!i.isOwner) {
    return { available: false, reason: "not-owner", title: "Indisponível para esta conta", message: ELIGIBILITY_MESSAGES.ACCESS_RECOVERY_OWNER_REQUIRED! };
  }
  if (i.ownerCount === undefined) {
    return { available: false, reason: "owners-unknown", title: "Verificando Owners ativos", message: "Ainda não foi possível confirmar quantos Owners ativos existem; por segurança a recuperação fica indisponível até a verificação." };
  }
  if (i.ownerCount < 2) {
    return {
      available: false, reason: "second-owner-required",
      title: "Indisponível: é preciso haver dois Owners ativos",
      message: `Há ${i.ownerCount} Owner ativo. ${ELIGIBILITY_MESSAGES.ACCESS_RECOVERY_SECOND_OWNER_REQUIRED!} Nenhuma pessoa nem conta técnica pode substituir o segundo Owner.`,
    };
  }
  return { available: true };
}

export interface RecoveryStatusLike {
  state: RecoveryState;
  eligibility: string | null;
  activeOwners: number;
  requestedBy: number | null;
  confirmedBy: number | null;
}

/** Ações oferecidas por estado. O servidor revalida cada uma (mesmo Owner, referência, validade, trava do órgão). */
export function offeredActions(status: RecoveryStatusLike | undefined, currentUserId: number | undefined): {
  request: boolean; confirm: boolean; confirmBlockedSameActor: boolean; revoke: boolean; issueInvitation: boolean;
} {
  const none = { request: false, confirm: false, confirmBlockedSameActor: false, revoke: false, issueInvitation: false };
  if (!status || status.activeOwners < 2) return none;
  const s = status.state;
  const sameActor = currentUserId !== undefined && status.requestedBy === currentUserId;
  return {
    request: s === "none" || s === "revoked" || s === "expired" || s === "executed",
    confirm: s === "requested" && !sameActor,
    confirmBlockedSameActor: s === "requested" && sameActor,
    revoke: s === "requested" || s === "confirmed",
    issueInvitation: s === "confirmed",
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateRecoveryForm(f: { organizationId: string; email: string; reference?: string; justification?: string }, needsText: boolean): string | null {
  if (!/^[1-9]\d{0,9}$/.test(f.organizationId.trim())) return "Informe o número (ID) do órgão.";
  if (!EMAIL_RE.test(f.email.trim())) return "Informe um e-mail válido do administrador indicado pelo órgão.";
  if (needsText) {
    if ((f.reference ?? "").trim().length < ACCESS_RECOVERY_REFERENCE_MIN) return `A referência verificável precisa ter ao menos ${ACCESS_RECOVERY_REFERENCE_MIN} caracteres.`;
    if ((f.justification ?? "").trim().length < ACCESS_RECOVERY_JUSTIFICATION_MIN) return `A justificativa precisa ter ao menos ${ACCESS_RECOVERY_JUSTIFICATION_MIN} caracteres.`;
  }
  return null;
}
