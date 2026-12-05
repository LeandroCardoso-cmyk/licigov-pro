/**
 * PROMPT 15 — Reconciliação do registro de identidade `contracting_subjects` (migration 0321).
 *
 * Por padrão roda em DRY-RUN (somente leitura): imprime o resumo da classificação de cada id de processo
 * (demonstrado Licitação/Direta com evidência, ambíguo, conflitante), o relatório das referências filhas e o DIGEST do plano.
 *
 * `--apply --expect-digest <digest>` só grava se o plano atual tiver exatamente o digest revisado no dry-run e não houver
 * divergência entre registro e plano. Grava apenas INSERTs no registro (lotes transacionais, ON DUPLICATE KEY no-op) —
 * idempotente e reexecutável após interrupção. Nunca altera dados de domínio nem linhas filhas.
 *
 * Uso:  DATABASE_URL=... tsx scripts/ops/contracting-subject-reconcile.ts [--verbose] [--apply --expect-digest <d>] [--batch <n>]
 * Exit codes: 0 = ok; 1 = configuração inválida; 2 = erro de execução; 3 = gate bloqueado (nada gravado).
 */
import { randomUUID } from "crypto";
import { getDb } from "../../server/db/connection";
import {
  applyContractingSubjectReconciliation, planContractingSubjectReconciliation, type ReconciliationPlan,
} from "../../server/services/contractingSubjectReconciliationService";

export class ConfigError extends Error {}

export interface CliArgs { apply: boolean; expectDigest: string | null; verbose: boolean; batch: number }

export function parseArgs(argv: string[]): CliArgs {
  const get = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const apply = argv.includes("--apply");
  const expectDigest = get("--expect-digest") ?? null;
  if (apply && !(expectDigest && /^[0-9a-f]{64}$/.test(expectDigest))) {
    throw new ConfigError("--apply exige --expect-digest <digest de 64 hex> do dry-run revisado.");
  }
  const batch = Number(get("--batch") ?? 200);
  if (!Number.isInteger(batch) || batch < 1 || batch > 1000) throw new ConfigError("--batch deve estar entre 1 e 1000.");
  return { apply, expectDigest, verbose: argv.includes("--verbose"), batch };
}

export function formatPlan(plan: ReconciliationPlan, verbose: boolean): string {
  const lines: string[] = [];
  lines.push(`ids: ${plan.summary.ids} · registro sem domínio: ${plan.summary.registryOnly}`);
  lines.push(`classificação: ${JSON.stringify(plan.summary.byClass)}`);
  lines.push(`ação: ${JSON.stringify(plan.summary.byAction)}`);
  lines.push("referências filhas (process_id):");
  for (const c of plan.children) lines.push(`  ${c.table}: ${JSON.stringify(c.byClass)}`);
  if (verbose) {
    lines.push("ID | REGISTRO | DOMÍNIO | ORG | EVIDÊNCIA | AÇÃO");
    for (const s of plan.subjects) {
      const c = s.classification;
      lines.push([c.id, c.registration, c.kind ?? "—", c.organizationId ?? "—", c.evidence ?? "—", s.action].join(" | "));
    }
  }
  lines.push(`digest: ${plan.digest}`);
  return lines.join("\n");
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const args = parseArgs(argv);
  const db = await getDb();
  if (!db) throw new ConfigError("DATABASE_URL ausente ou inválido.");
  const correlationId = `csr-${randomUUID()}`;
  console.info(`correlationId: ${correlationId} · modo: ${args.apply ? "APPLY" : "DRY-RUN"}`);
  const plan = await planContractingSubjectReconciliation(db);
  console.info(formatPlan(plan, args.verbose));
  if (!args.apply) return plan.summary.byAction.registry_mismatch > 0 ? 3 : 0;
  try {
    const r = await applyContractingSubjectReconciliation(db as never, { expectedDigest: args.expectDigest!, correlationId, batchSize: args.batch });
    console.info(`Gravado: ${r.inserted} inserido(s); ${r.skippedExisting} já existente(s); ${r.batches} lote(s).`);
    return 0;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.startsWith("RECONCILIATION_")) { console.info(msg); return 3; }
    throw e;
  }
}

const isDirectExecution = typeof process.argv[1] === "string" && import.meta.url === `file://${process.argv[1]}`;
if (isDirectExecution) {
  main().then((code) => process.exit(code)).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(err instanceof ConfigError ? 1 : 2);
  });
}
