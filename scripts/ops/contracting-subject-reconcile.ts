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
 * PROMPT 15.1 — `--organization-id <n>` limita a ESCRITA (e o digest) a um órgão — homologação em tenant SINTÉTICO confirmado;
 * a detecção de colisão continua global. A organização 1 (referências reais) é recusada (exit 1), e o modo global também recusa
 * gravar nela. Cada lote revalida a identidade sob lock e só aceita registro concorrente EQUIVALENTE. A saída padrão é
 * AGREGADA (sem ids); `--verbose` lista ids — não usar em ambiente com dados institucionais reais.
 *
 * Uso:  DATABASE_URL=... tsx scripts/ops/contracting-subject-reconcile.ts [--verbose] [--organization-id <n>] [--apply --expect-digest <d>] [--batch <n>]
 * Exit codes: 0 = ok; 1 = configuração inválida; 2 = erro de execução; 3 = gate bloqueado (nada gravado).
 */
import { randomUUID } from "crypto";
import { getDb } from "../../server/db/connection";
import {
  applyContractingSubjectReconciliation, entryTouchesOrganization, planContractingSubjectReconciliation, RECONCILIATION_PROTECTED_ORGANIZATIONS,
  scopedPlanDigest, type ReconciliationPlan,
} from "../../server/services/contractingSubjectReconciliationService";

export class ConfigError extends Error {}

export interface CliArgs { apply: boolean; expectDigest: string | null; verbose: boolean; batch: number; organizationId: number | null }

export function parseArgs(argv: string[]): CliArgs {
  const get = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const apply = argv.includes("--apply");
  const expectDigest = get("--expect-digest") ?? null;
  if (apply && !(expectDigest && /^[0-9a-f]{64}$/.test(expectDigest))) {
    throw new ConfigError("--apply exige --expect-digest <digest de 64 hex> do dry-run revisado.");
  }
  const batch = Number(get("--batch") ?? 200);
  if (!Number.isInteger(batch) || batch < 1 || batch > 1000) throw new ConfigError("--batch deve estar entre 1 e 1000.");
  const rawOrg = get("--organization-id");
  let organizationId: number | null = null;
  if (rawOrg !== undefined) {
    organizationId = Number(rawOrg);
    if (!Number.isInteger(organizationId) || organizationId <= 0) throw new ConfigError("--organization-id deve ser um inteiro positivo.");
    if (RECONCILIATION_PROTECTED_ORGANIZATIONS.has(organizationId)) {
      throw new ConfigError(`A organização ${organizationId} contém referências reais: a reconciliação não é executada com escopo nela.`);
    }
  }
  return { apply, expectDigest, verbose: argv.includes("--verbose"), batch, organizationId };
}

export function formatPlan(plan: ReconciliationPlan, verbose: boolean, organizationId: number | null = null): string {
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
  if (organizationId !== null) {
    const touching = plan.subjects.filter((e) => entryTouchesOrganization(e, organizationId));
    lines.push(`escopo de escrita: organização ${organizationId} · ids que tocam o órgão: ${touching.length} · inserções: ${touching.filter((e) => e.action === "insert" && e.classification.organizationId === organizationId).length} · divergências: ${touching.filter((e) => e.action === "registry_mismatch").length}`);
    lines.push(`digest do escopo: ${scopedPlanDigest(plan, organizationId)}`);
  }
  return lines.join("\n");
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const args = parseArgs(argv);
  const db = await getDb();
  if (!db) throw new ConfigError("DATABASE_URL ausente ou inválido.");
  const correlationId = `csr-${randomUUID()}`;
  console.info(`correlationId: ${correlationId} · modo: ${args.apply ? "APPLY" : "DRY-RUN"}`);
  const plan = await planContractingSubjectReconciliation(db);
  console.info(formatPlan(plan, args.verbose, args.organizationId));
  if (!args.apply) {
    const mismatches = args.organizationId === null ? plan.summary.byAction.registry_mismatch
      : plan.subjects.filter((e) => e.action === "registry_mismatch" && entryTouchesOrganization(e, args.organizationId!)).length;
    return mismatches > 0 ? 3 : 0;
  }
  try {
    const r = await applyContractingSubjectReconciliation(db as never, { expectedDigest: args.expectDigest!, correlationId, batchSize: args.batch, organizationId: args.organizationId });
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
