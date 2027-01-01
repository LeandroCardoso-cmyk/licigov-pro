/**
 * A3-RD1 — comando de RELEASE para INSTALAÇÃO de reference data governada.
 *
 * Uso:  pnpm db:install:reference   (rodar no RELEASE/PRE-DEPLOY, APÓS `pnpm db:migrate:release`)
 *
 * SCHEMA MIGRATION e REFERENCE DATA INSTALLATION são operações DISTINTAS, mesmo orquestradas pelo
 * mesmo release. Este passo NÃO altera schema e NÃO é um seed manual: instala o reference set V1
 * (Lei 14.133/2021) de forma REPLAY-SAFE (INSERT / no-op por hash / fail-closed em divergência),
 * a partir da FONTE ÚNICA `server/domain/legalReference/manifestV1.ts`.
 *
 * V2 (valores de 2027): SÓ por pedido explícito, `pnpm db:install:reference --version 2`. O predeploy chama `main()` sem argumento e instala
 * apenas o V1: integrar o código do V2 não escreve nada em ambiente nenhum. Instalar o V2 é escrita GLOBAL e exige autorização expressa.
 *
 * Contrato:
 *   - instalar ≠ ativar: o set entra como `draft` (ativação é aprovação humana separada);
 *   - idempotente/replay-safe (mesmo hash → no-op; hash divergente na mesma versão → falha);
 *   - NÃO inicia a aplicação; NÃO roda no boot/request/cron; NÃO expõe endpoint;
 *   - falha (exit != 0) se a instalação falhar — erro nunca engolido;
 *   - NÃO loga DATABASE_URL/segredos.
 */
import { installGovernedLegalReferenceV1, installGovernedLegalReferenceV2 } from "../server/db/legalReference";

function log(msg: string): void {
  console.info(`[RELEASE][reference-data] ${msg}`);
}

/** Versões instaláveis. Sem `--version` ⇒ 1. Argumento desconhecido é erro: nunca instala outra coisa por engano. */
export function parseInstallVersion(argv: readonly string[]): 1 | 2 {
  if (argv.length === 0) return 1;
  const raw = argv.length === 1 && argv[0].startsWith("--version=") ? argv[0].slice("--version=".length)
    : argv.length === 2 && argv[0] === "--version" ? argv[1] : null;
  if (raw === "1") return 1;
  if (raw === "2") return 2;
  throw new Error("Uso: pnpm db:install:reference [--version 1|2]");
}

/** `version` é parâmetro, e não leitura de `process.argv`, para que o predeploy nunca herde argumentos da linha de comando. */
export async function main(version: 1 | 2 = 1): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error("DATABASE_URL não definida — impossível instalar reference data.");

  const startedAt = Date.now();
  log(`Instalando reference set V${version} (Lei 14.133/2021) — replay-safe, draft…`);
  const result = version === 2 ? await installGovernedLegalReferenceV2() : await installGovernedLegalReferenceV1();
  log(`Resultado: ${result.action}${result.setId ? ` (setId=${result.setId})` : ""}; contentHash=${result.referenceSetContentHash}.`);
  log(`Instalação de reference data concluída em ${Date.now() - startedAt}ms.`);
}

const invokedDirectly =
  typeof process.argv[1] === "string" && /install-reference-data(\.ts|\.js|\.mts)?$/.test(process.argv[1]);

if (invokedDirectly) {
  Promise.resolve()
    .then(() => main(parseInstallVersion(process.argv.slice(2).filter((a) => a !== "--"))))
    .then(() => process.exit(0))
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[RELEASE][reference-data] FALHA: ${message}`);
      process.exit(1);
    });
}
