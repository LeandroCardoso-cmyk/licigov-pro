/**
 * ADMIN-UX-01 (UX-02) — modos de APRESENTAÇÃO da etapa de verificação do login: aplicativo autenticador (principal) ou
 * código de recuperação. O modo só muda rótulo, dica e teclado: o envio continua sendo o MESMO `auth.verifyMfa` com o
 * MESMO desafio, e é o servidor que reconhece o formato do código, aplica o limite de tentativas por conta, o
 * anti-replay do TOTP e o consumo único do código de recuperação. Alternar o modo não reinicia nada disso.
 */

export type MfaLoginMode = "authenticator" | "recovery";

export interface MfaLoginModeCopy {
  label: string;
  placeholder: string;
  help: string;
  inputMode: "numeric" | "text";
  autoComplete: "one-time-code" | "off";
  autoCapitalize: "off" | "characters";
  /** Texto do link que troca para o OUTRO modo. */
  switchLabel: string;
}

export const MFA_LOGIN_MODES: Record<MfaLoginMode, MfaLoginModeCopy> = {
  authenticator: {
    label: "Código do aplicativo autenticador",
    placeholder: "000000",
    help: "Digite o código de 6 dígitos exibido agora no seu aplicativo autenticador.",
    inputMode: "numeric",
    autoComplete: "one-time-code",
    autoCapitalize: "off",
    switchLabel: "Usar código de recuperação",
  },
  recovery: {
    label: "Código de recuperação",
    placeholder: "XXXX-XXXX",
    help: "Digite um dos códigos de recuperação guardados no cadastro do MFA (8 caracteres, com ou sem hífen). Cada código vale uma única vez.",
    inputMode: "text",
    autoComplete: "off",
    autoCapitalize: "characters",
    switchLabel: "Usar aplicativo autenticador",
  },
};

export function otherMfaLoginMode(mode: MfaLoginMode): MfaLoginMode {
  return mode === "authenticator" ? "recovery" : "authenticator";
}
