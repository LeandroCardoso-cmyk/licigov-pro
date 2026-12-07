/**
 * ADMIN-1 — Bootstrap GOVERNADO do primeiro Owner da plataforma (`platform.owner`) do LiciGov Control Center.
 *
 * Comando explícito (`pnpm platform:owner:bootstrap`), nunca executado no boot do servidor. Fail-closed:
 *  - exige `PLATFORM_OWNER_BOOTSTRAP_CONFIRM=yes` e `PLATFORM_OWNER_BOOTSTRAP_EMAIL` (sem default, sem e-mail embutido);
 *  - só designa quando NÃO há Owner ativo — depois disso, novos Owners são concedidos pelo próprio Owner no Control Center;
 *  - o alvo precisa ser conta EXISTENTE e já administradora de plataforma (`users.role = 'admin'`): não cria conta,
 *    não promove, não altera senha, não escolhe por e-mail presumido, id fixo ou heurística;
 *  - idempotente para o mesmo usuário; auditado em `audit_logs` na mesma transação da concessão (com ambiente e operador);
 *  - ADMIN-6: simulação e confirmação explícita da quantidade de OUTROS admins afetados (ver `main`).
 * A designação do Owner REAL depende de autorização específica do Owner da empresa (governança da plataforma).
 */
import { randomUUID } from "crypto";
import { bootstrapPlatformOwner } from "../server/db/platformAuthority";
import { APP_ENV } from "../server/config/env";

export class ConfigError extends Error {}

function describeAffected(affected: ReadonlyArray<{ userId: number; retainedCapabilities: readonly string[] }>): string {
  if (affected.length === 0) return "nenhum outro administrador de plataforma";
  return affected
    .map((a) => `  - usuário id=${a.userId}: mantém ${a.retainedCapabilities.length ? a.retainedCapabilities.join(", ") : "NENHUMA capacidade"}`)
    .join("\n");
}

/**
 * ADMIN-6 — além de CONFIRM e EMAIL:
 *  - `PLATFORM_OWNER_BOOTSTRAP_DRY_RUN=yes` simula (nada é gravado) e lista os OUTROS admins e o que cada um mantém;
 *  - havendo outros admins, a designação só ocorre com `PLATFORM_OWNER_BOOTSTRAP_ACK_AFFECTED_ADMINS=<quantidade>` igual
 *    ao número listado na simulação (eles deixam de ter as capacidades implícitas do modo de transição);
 *  - `PLATFORM_OWNER_BOOTSTRAP_OPERATOR` (opcional): rótulo de quem executa, gravado na auditoria com o ambiente.
 */
export async function main(env: NodeJS.ProcessEnv = process.env) {
  const dryRun = env.PLATFORM_OWNER_BOOTSTRAP_DRY_RUN === "yes";
  if (!dryRun && env.PLATFORM_OWNER_BOOTSTRAP_CONFIRM !== "yes") {
    throw new ConfigError("Defina PLATFORM_OWNER_BOOTSTRAP_CONFIRM=yes para confirmar a designação explícita do Owner da plataforma (ou PLATFORM_OWNER_BOOTSTRAP_DRY_RUN=yes para simular).");
  }
  const email = (env.PLATFORM_OWNER_BOOTSTRAP_EMAIL ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ConfigError("PLATFORM_OWNER_BOOTSTRAP_EMAIL ausente ou inválido.");
  if (!env.DATABASE_URL) throw new ConfigError("DATABASE_URL não definido.");
  const ackRaw = (env.PLATFORM_OWNER_BOOTSTRAP_ACK_AFFECTED_ADMINS ?? "").trim();
  if (ackRaw && !/^\d{1,4}$/.test(ackRaw)) throw new ConfigError("PLATFORM_OWNER_BOOTSTRAP_ACK_AFFECTED_ADMINS deve ser um número inteiro.");
  const operatorLabel = (env.PLATFORM_OWNER_BOOTSTRAP_OPERATOR ?? "").trim().slice(0, 120) || null;
  const correlationId = `platform-owner-bootstrap-${randomUUID()}`;
  console.info(`[platform-owner-bootstrap] Ambiente: ${APP_ENV}.${dryRun ? " SIMULAÇÃO (nada será gravado)." : ""}`);
  const outcome = await bootstrapPlatformOwner({
    email, correlationId, dryRun, appEnv: APP_ENV, operatorLabel,
    acknowledgedAffectedAdmins: ackRaw ? Number(ackRaw) : null,
  });
  switch (outcome.kind) {
    case "ok":
      console.info(`[platform-owner-bootstrap] Owner designado (usuário id=${outcome.userId}). Auditoria registrada (${correlationId}).`);
      return outcome;
    case "dry_run":
      console.info(`[platform-owner-bootstrap] Simulação: o usuário id=${outcome.userId} seria designado Owner. Outros administradores (${outcome.affected.length}) passam a ter apenas as capacidades concedidas:\n${describeAffected(outcome.affected)}`);
      return outcome;
    case "already_owner":
      console.info(`[platform-owner-bootstrap] Nada a fazer: o usuário id=${outcome.userId} já é Owner da plataforma.`);
      return outcome;
    case "affected_admins_unacknowledged":
      throw new ConfigError(`Há ${outcome.affected.length} outro(s) administrador(es) que perderão as capacidades implícitas:\n${describeAffected(outcome.affected)}\nConfira e repita com PLATFORM_OWNER_BOOTSTRAP_ACK_AFFECTED_ADMINS=${outcome.affected.length}.`);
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
