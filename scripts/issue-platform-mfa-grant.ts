/**
 * ADMIN-6 — Recuperação governada do MFA da equipe da plataforma (`pnpm platform:mfa:grant`).
 *
 * Para quando NÃO há quem emita a autorização pelo Control Center — tipicamente o próprio Owner, com a política de MFA
 * obrigatório ligada, sem MFA cadastrado ou após perder o aplicativo E os códigos de recuperação. Comando explícito,
 * executado por quem tem acesso ao banco do ambiente (nunca no boot do servidor). Fail-closed:
 *  - exige `PLATFORM_MFA_GRANT_CONFIRM=yes`, `PLATFORM_MFA_GRANT_EMAIL` (conta EXISTENTE e administradora de plataforma)
 *    e `PLATFORM_MFA_GRANT_REASON` (5 a 500 caracteres; vai para a auditoria);
 *  - MFA já ativo na conta ⇒ recusa, salvo `PLATFORM_MFA_GRANT_RESET_EXISTING=yes` (remove o MFA perdido e encerra as
 *    sessões da conta, na mesma transação, auditado);
 *  - emite uma autorização de cadastro de USO ÚNICO, válida por 24 h, vinculada à conta; o código aparece UMA vez aqui
 *    e só o hash fica no banco. Auditoria com `via: "cli"` e o ambiente (`APP_ENV`).
 * Não cria conta, não promove, não altera senha, não liga política nenhuma.
 */
import { randomUUID } from "crypto";
import { sql } from "drizzle-orm";
import { users } from "../drizzle/schema";
import { requireControlCenterDb } from "../server/db/controlCenterShared";
import { issueMfaEnrollmentGrant, PlatformSecurityError } from "../server/db/platformSecurity";
import { APP_ENV } from "../server/config/env";

export class ConfigError extends Error {}

export async function main(env: NodeJS.ProcessEnv = process.env) {
  if (env.PLATFORM_MFA_GRANT_CONFIRM !== "yes") {
    throw new ConfigError("Defina PLATFORM_MFA_GRANT_CONFIRM=yes para confirmar a emissão explícita da autorização de cadastro do MFA.");
  }
  const email = (env.PLATFORM_MFA_GRANT_EMAIL ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ConfigError("PLATFORM_MFA_GRANT_EMAIL ausente ou inválido.");
  const reason = (env.PLATFORM_MFA_GRANT_REASON ?? "").trim();
  if (reason.length < 5 || reason.length > 500) throw new ConfigError("PLATFORM_MFA_GRANT_REASON deve ter de 5 a 500 caracteres.");
  if (!env.DATABASE_URL) throw new ConfigError("DATABASE_URL não definido.");
  const resetExisting = env.PLATFORM_MFA_GRANT_RESET_EXISTING === "yes";

  const db = await requireControlCenterDb();
  const [target] = await db.select({ id: users.id, role: users.role }).from(users).where(sql`LOWER(${users.email}) = ${email}`);
  if (!target) throw new ConfigError("Nenhuma conta com este e-mail.");
  if (target.role !== "admin") throw new ConfigError("A conta informada não é administradora de plataforma.");
  const correlationId = `platform-mfa-grant-${randomUUID()}`;
  try {
    const r = await issueMfaEnrollmentGrant(
      { actorUserId: target.id, correlationId }, target.id, reason, Date.now(), { via: "cli", resetExisting },
    );
    console.info(`[platform-mfa-grant] Ambiente: ${APP_ENV}. Conta id=${target.id}.${r.resetPerformed ? " MFA anterior removido e sessões encerradas." : ""}`);
    console.info(`[platform-mfa-grant] Código de autorização (uso único, válido até ${r.expiresAt} UTC; não será exibido de novo): ${r.code}`);
    console.info(`[platform-mfa-grant] Auditoria registrada (${correlationId}). Use o código em Control Center → Segurança → Cadastrar MFA.`);
    return { userId: target.id, ...r };
  } catch (err) {
    if (err instanceof PlatformSecurityError) throw new ConfigError(err.message);
    throw err;
  }
}

const isDirectExecution = typeof process.argv[1] === "string" && import.meta.url === `file://${process.argv[1]}`;

if (isDirectExecution) {
  main()
    .then(() => process.exit(0))
    .catch((error) => {
      if (error instanceof ConfigError) {
        console.error(`[platform-mfa-grant] ERRO: ${error.message}`);
        process.exit(1);
      }
      console.error("[platform-mfa-grant] Falha na execução:", error instanceof Error ? error.message : "erro desconhecido");
      process.exit(2);
    });
}
