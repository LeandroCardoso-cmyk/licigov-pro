/**
 * ADMIN-4 — políticas operacionais do LiciGov Control Center. AMBAS DESLIGADAS POR PADRÃO em qualquer ambiente; ligar é
 * deliberação do Owner (variável de ambiente), nunca efeito colateral de deploy.
 *
 *  - `PLATFORM_ADMIN_MFA_REQUIRED=true`: conta de plataforma só opera com sessão aberta com o segundo fator (claim
 *    `amr = mfa`) — portão único em `server/_core/platformMfaGate.ts` —, exceto a segurança da própria conta. Desligada ⇒ quem não cadastrou
 *    MFA continua entrando só com senha (nenhum admin atual é bloqueado). Quem cadastrou MFA sempre o usa no login.
 *  - `CONTROL_CENTER_ALERT_EMAILS_ENABLED=true`: permite ao Owner enfileirar os alertas do back-office no `email_outbox`
 *    (envio real depende ainda do provider de e-mail do ambiente). Desligada ⇒ alertas só na tela.
 * Somente o valor `true` liga, sem diferenciar maiúsculas e ignorando espaços (fail-safe: qualquer outro valor — "1",
 * "yes", "on" — mantém desligado).
 */
export interface ControlCenterPolicyConfig {
  readonly mfaRequired: boolean;
  readonly alertEmailsEnabled: boolean;
}

export function getControlCenterPolicyConfig(env: NodeJS.ProcessEnv = process.env): ControlCenterPolicyConfig {
  return {
    mfaRequired: (env.PLATFORM_ADMIN_MFA_REQUIRED ?? "").trim().toLowerCase() === "true",
    alertEmailsEnabled: (env.CONTROL_CENTER_ALERT_EMAILS_ENABLED ?? "").trim().toLowerCase() === "true",
  };
}
