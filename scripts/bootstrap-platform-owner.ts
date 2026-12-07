/**
 * ADMIN-1 — Bootstrap GOVERNADO do primeiro Owner da plataforma (`platform.owner`) do LiciGov Control Center.
 *
 * Comando explícito (`pnpm platform:owner:bootstrap`), nunca executado no boot do servidor. Fail-closed:
 *  - exige `PLATFORM_OWNER_BOOTSTRAP_CONFIRM=yes` e `PLATFORM_OWNER_BOOTSTRAP_EMAIL` (sem default, sem e-mail embutido);
 *  - só designa quando NÃO há Owner ativo — depois disso, novos Owners são concedidos pelo próprio Owner no Control Center;
 *  - o alvo precisa ser conta EXISTENTE e já administradora de plataforma (`users.role = 'admin'`): não cria conta,
 *    não promove, não altera senha, não escolhe por e-mail presumido, id fixo ou heurística;
 *  - idempotente para o mesmo usuário; auditado em `audit_logs` na mesma transação da concessão.
 * A designação do Owner REAL depende de autorização específica do Owner da empresa (governança da plataforma).
 */
import { randomUUID } from "crypto";
import { bootstrapPlatformOwner } from "../server/db/platformAuthority";

export class ConfigError extends Error {}

export async function main(env: NodeJS.ProcessEnv = process.env) {
  if (env.PLATFORM_OWNER_BOOTSTRAP_CONFIRM !== "yes") {
    throw new ConfigError("Defina PLATFORM_OWNER_BOOTSTRAP_CONFIRM=yes para confirmar a designação explícita do Owner da plataforma.");
  }
  const email = (env.PLATFORM_OWNER_BOOTSTRAP_EMAIL ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ConfigError("PLATFORM_OWNER_BOOTSTRAP_EMAIL ausente ou inválido.");
  if (!env.DATABASE_URL) throw new ConfigError("DATABASE_URL não definido.");
  const correlationId = `platform-owner-bootstrap-${randomUUID()}`;
  const outcome = await bootstrapPlatformOwner({ email, correlationId });
  switch (outcome.kind) {
    case "ok":
      console.info(`[platform-owner-bootstrap] Owner designado (usuário id=${outcome.userId}). Auditoria registrada (${correlationId}).`);
      return outcome;
    case "already_owner":
      console.info(`[platform-owner-bootstrap] Nada a fazer: o usuário id=${outcome.userId} já é Owner da plataforma.`);
      return outcome;
    case "user_not_found":
      throw new ConfigError("Nenhuma conta com este e-mail. O bootstrap não cria contas.");
    case "user_not_admin":
      throw new ConfigError("A conta informada não é administradora de plataforma. Use antes o fluxo governado de administrador (pnpm admin:bootstrap).");
    case "owner_already_designated":
      throw new ConfigError("Já existe Owner ativo. Novos Owners são concedidos pelo Owner atual no Control Center.");
  }
}

const isDirectExecution = typeof process.argv[1] === "string" && import.meta.url === `file://${process.argv[1]}`;

if (isDirectExecution) {
  main()
    .then(() => process.exit(0))
    .catch((error) => {
      if (error instanceof ConfigError) {
        console.error(`[platform-owner-bootstrap] ERRO: ${error.message}`);
        process.exit(1);
      }
      console.error("[platform-owner-bootstrap] Falha na execução:", error instanceof Error ? error.message : "erro desconhecido");
      process.exit(2);
    });
}
