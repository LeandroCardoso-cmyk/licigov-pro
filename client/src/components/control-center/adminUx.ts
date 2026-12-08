/**
 * ADMIN-UX-01 — regras PURAS de apresentação das melhorias de experiência do Control Center (sem DOM, testáveis em
 * node). Nenhuma delas decide segurança: o servidor continua sendo a única autoridade (autorização, política de MFA,
 * verificação de códigos). Aqui só se escolhe o texto e o estado visual a partir do que o servidor já devolveu.
 */
import type { ResolvedTheme } from "@/contexts/themeLogic";

// ─── UX-01 — alternância visível de tema ─────────────────────────────────────

export const THEME_SHORTCUT_HINT = "Ctrl + Shift + D";

/** Texto do botão de tema: descreve a AÇÃO (o tema de destino), como o atalho já existente faz. */
export function themeToggleCopy(resolved: ResolvedTheme): { label: string; ariaLabel: string; tooltip: string } {
  const target = resolved === "dark" ? "claro" : "escuro";
  return {
    label: `Tema ${target}`,
    ariaLabel: `Alternar para o tema ${target}`,
    tooltip: `Alternar para o tema ${target} (atalho: ${THEME_SHORTCUT_HINT})`,
  };
}

// ─── UX-03 — QR Code local do cadastro do MFA ────────────────────────────────

/**
 * O QR só é desenhado para uma URI `otpauth://totp/` com `secret`: qualquer outra coisa (resposta inesperada) cai no
 * cadastro manual, que continua disponível. A URI é a MESMA devolvida pelo servidor — nunca montada no navegador.
 */
export function isRenderableOtpauthUri(uri: string | null | undefined): uri is string {
  if (typeof uri !== "string" || !uri.startsWith("otpauth://totp/")) return false;
  try {
    return !!new URL(uri).searchParams.get("secret");
  } catch {
    return false;
  }
}

// ─── UX-04 — indicador da política de MFA da equipe da plataforma ────────────

export type MfaPolicyState = "required" | "optional" | "unknown";

/**
 * Política vigente a partir da resposta autorizada de `controlCenter.security.self.status` (`mfaRequired`, lido pelo
 * servidor da mesma configuração usada pelo portão de MFA). Sem resposta (erro, carregamento, campo ausente) o estado é
 * NÃO CONFIRMADO — nunca "opcional" por presunção.
 */
export function mfaPolicyState(status: { mfaRequired?: unknown } | null | undefined): MfaPolicyState {
  if (!status || typeof status.mfaRequired !== "boolean") return "unknown";
  return status.mfaRequired ? "required" : "optional";
}

export const MFA_POLICY_COPY: Record<MfaPolicyState, { title: string; description: string; tone: "success" | "neutral" | "warning" }> = {
  required: {
    title: "MFA obrigatório para a equipe da plataforma.",
    description: "Contas de administração da plataforma só operam o Control Center com sessão aberta com o segundo fator.",
    tone: "success",
  },
  optional: {
    title: "MFA opcional para a equipe da plataforma.",
    description: "Quem cadastrou o MFA sempre o usa no login; quem não cadastrou ainda entra só com senha.",
    tone: "neutral",
  },
  unknown: {
    title: "Política de MFA não confirmada.",
    description: "Não foi possível confirmar a política vigente agora. Não presuma que ela está desligada; recarregue a página.",
    tone: "warning",
  },
};

/** A política é da equipe da plataforma: não muda o login das contas dos órgãos. */
export const MFA_POLICY_SCOPE_NOTE =
  "A política vale só para a equipe da plataforma (Control Center). Ela não passa a exigir MFA das contas institucionais dos órgãos.";
