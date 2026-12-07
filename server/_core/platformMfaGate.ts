/**
 * ADMIN-4 — portão ÚNICO da política `PLATFORM_ADMIN_MFA_REQUIRED` (desligada por padrão; ligar é decisão do Owner).
 *
 * Com a política ligada, uma conta de PLATAFORMA (`users.role = 'admin'`) cuja sessão foi aberta só com senha
 * (`amr = pwd`) não opera NADA autenticado — Control Center, `adminProcedure`, acesso técnico a órgãos via
 * `X-Organization-Id` (`tenantProcedure`), checagens de papel admin espalhadas nos routers e a rota REST de upload —,
 * exceto o mínimo para cadastrar o próprio MFA. Por isso o portão fica no `requireUser` (base de protected/tenant/
 * plataforma) e no `adminProcedure`, não só nas procedures do Control Center. Contas de órgão não são afetadas.
 * Procedures públicas (login, verificação do segundo fator, logout, `auth.me`) não passam por aqui.
 */
import { TRPCError } from "@trpc/server";
import { getControlCenterPolicyConfig } from "../config/controlCenter";
import { structuredLog } from "../services/observabilityService";

export const CONTROL_CENTER_MFA_REQUIRED_MESSAGE =
  "MFA_REQUIRED: o LiciGov Control Center exige verificação em duas etapas. Cadastre o MFA em Segurança e entre novamente.";

/** Isenções EXPLÍCITAS (lista fechada): identidade/segurança da própria conta e preferência visual. */
const MFA_EXEMPT_PATHS: ReadonlySet<string> = new Set(["controlCenter.me", "auth.updateTheme"]);
const MFA_EXEMPT_PREFIX = "controlCenter.security.self.";

/**
 * Procedures que continuam acessíveis SEM MFA quando a política está ligada: só o necessário para a pessoa cadastrar o
 * próprio MFA (sem isso, ligar a política trancaria a equipe para fora).
 */
export function isMfaExemptPath(path: string): boolean {
  return MFA_EXEMPT_PATHS.has(path) || path.startsWith(MFA_EXEMPT_PREFIX);
}

/** A sessão desta conta está barrada pela política? (puro; `path` nulo = rota fora do tRPC, sem isenção). */
export function platformMfaBlocks(
  user: { role?: string | null } | null | undefined,
  sessionAmr: string | null | undefined,
  path: string | null,
  env?: NodeJS.ProcessEnv, // testes; em produção a leitura do ambiente fica em `server/config/controlCenter.ts`
): boolean {
  if (!user || user.role !== "admin" || sessionAmr === "mfa") return false;
  if (path !== null && isMfaExemptPath(path)) return false;
  return getControlCenterPolicyConfig(env).mfaRequired;
}

/** Registra a recusa (sem dado pessoal: só ids e a operação). Usado pelo tRPC e pela rota REST de upload. */
export function logPlatformMfaRefusal(p: { procedure: string; userId?: number; correlationId?: string }): void {
  structuredLog({ level: "warn", service: "rbac", operation: "platform_admin_mfa_required", ...p });
}

/** Lança FORBIDDEN (`MFA_REQUIRED:`) quando a política barra a sessão; recusa logada sem dado pessoal. */
export function assertPlatformMfaSatisfied(
  ctx: { user?: { id: number; role?: string | null } | null; sessionAmr?: string | null; correlationId?: string },
  path: string,
): void {
  if (!platformMfaBlocks(ctx.user, ctx.sessionAmr, path)) return;
  logPlatformMfaRefusal({ procedure: path, userId: ctx.user?.id, correlationId: ctx.correlationId });
  throw new TRPCError({ code: "FORBIDDEN", message: CONTROL_CENTER_MFA_REQUIRED_MESSAGE });
}
