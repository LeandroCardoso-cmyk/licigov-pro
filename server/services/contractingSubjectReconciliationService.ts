/**
 * PROMPT 15 — RECONCILIAÇÃO do legado no registro de identidade `contracting_subjects` (0321).
 *
 * PLANO (somente leitura): lê TODAS as ocorrências de id nas duas tabelas de domínio (`procurement_processes`,
 * `direct_procurement_workspaces`, qualquer órgão e qualquer geração), classifica cada id com
 * `classifySubjectIdentity` (demonstrado com evidência | ambíguo | conflitante — nunca presumido) e compara com o registro
 * atual. Também produz o RELATÓRIO das referências filhas (`process_id` nas tabelas compartilhadas): demonstrada
 * (Licitação/Direta), ambígua, órfã, conflitante ou não verificada — sem alterar nenhuma linha filha.
 *
 * APLICAÇÃO (`--apply`): só INSERE linhas ausentes no registro, em lotes pequenos, cada lote numa transação, com
 * `ON DUPLICATE KEY` no-op ⇒ idempotente, reexecutável e segura após interrupção parcial (o próximo run continua de onde
 * parou). Nunca atualiza nem apaga linha existente; divergência entre registro e plano é REPORTADA (bloqueia o gate), não
 * corrigida. Nenhum registro ambíguo/conflitante é associado a um domínio. Nenhum dado de domínio é tocado.
 */
import { createHash } from "crypto";
import { sql } from "drizzle-orm";
import {
  contractingSubjectsTable, directProcurementWorkspacesTable, procurementProcessesTable,
} from "../../drizzle/schema";
import type { ProcurementExecutor } from "../db/procurement";
import {
  classifyChildReference, classifySubjectIdentity,
  type ChildReferenceClass, type ContractingSubjectKind, type DomainOccurrence, type SubjectClassification, type SubjectRegistration,
} from "../domain/contractingSubject";

/** Tabelas compartilhadas cujas referências `process_id` são relatadas (coluna SQL; nenhuma é alterada). */
export const CHILD_REFERENCE_TABLES: ReadonlyArray<{ table: string; column: string; orgColumn?: string }> = [
  { table: "price_research", column: "process_id" },
  { table: "price_research_items", column: "process_id" },
  { table: "intelligent_items", column: "process_id" },
  { table: "procurement_items", column: "process_id" },
  { table: "procurement_lots", column: "process_id" },
  { table: "procurement_item_source_links", column: "process_id" },
  { table: "procurement_context_facts", column: "process_id" },
  { table: "generated_documents", column: "process_id" },
  { table: "process_timeline", column: "process_id" },
  { table: "official_document_promotions", column: "process_id" },
  { table: "import_sessions", column: "procurementProcessId", orgColumn: "organizationId" },
];

export type PlanAction = "insert" | "already_registered" | "registry_mismatch";

export interface SubjectPlanEntry {
  readonly classification: SubjectClassification;
  readonly action: PlanAction;
  readonly registered: { kind: ContractingSubjectKind | null; organizationId: number | null; registration: SubjectRegistration } | null;
}

export interface ReconciliationPlan {
  readonly subjects: SubjectPlanEntry[];
  readonly summary: {
    readonly ids: number;
    readonly byClass: Record<string, number>;
    readonly byAction: Record<PlanAction, number>;
    readonly registryOnly: number;
  };
  readonly children: Array<{ table: string; byClass: Partial<Record<ChildReferenceClass, number>> }>;
  /** Digest determinístico do plano (o `--apply` exige o mesmo digest revisado no preflight). */
  readonly digest: string;
}

type Row = Record<string, unknown>;
const rowsOf = (res: unknown): Row[] => (Array.isArray(res) ? (Array.isArray(res[0]) ? res[0] as Row[] : res as Row[]) : []);

function sameRegistration(c: SubjectClassification, r: SubjectPlanEntry["registered"]): boolean {
  if (!r) return false;
  if (r.registration === "created") return c.registration === "demonstrated" && r.kind === c.kind && r.organizationId === c.organizationId;
  return r.registration === c.registration && r.kind === c.kind && r.organizationId === c.organizationId;
}

export async function planContractingSubjectReconciliation(db: ProcurementExecutor): Promise<ReconciliationPlan> {
  const pp = await db.select({
    id: procurementProcessesTable.id, organizationId: procurementProcessesTable.organizationId, processNumber: procurementProcessesTable.processNumber,
    lineageId: procurementProcessesTable.lineageId, generationNo: procurementProcessesTable.generationNo,
  }).from(procurementProcessesTable);
  const dpw = await db.select({
    id: directProcurementWorkspacesTable.id, organizationId: directProcurementWorkspacesTable.organizationId, processNumber: directProcurementWorkspacesTable.processNumber,
  }).from(directProcurementWorkspacesTable);
  const reg = await db.select().from(contractingSubjectsTable);

  const occ = new Map<string, DomainOccurrence[]>();
  const push = (id: string, o: DomainOccurrence) => { const a = occ.get(id) ?? []; a.push(o); occ.set(id, a); };
  for (const r of pp) push(r.id, { kind: "licitacao", organizationId: r.organizationId, processNumber: r.processNumber, lineageId: r.lineageId, generationNo: r.generationNo });
  for (const r of dpw) push(r.id, { kind: "direta", organizationId: r.organizationId, processNumber: r.processNumber });
  const regById = new Map(reg.map((r) => [r.subjectId, {
    kind: (r.subjectKind === "licitacao" || r.subjectKind === "direta") ? r.subjectKind as ContractingSubjectKind : null,
    organizationId: r.organizationId ?? null, registration: r.registration as SubjectRegistration,
  }]));

  const subjects: SubjectPlanEntry[] = [];
  for (const id of [...occ.keys()].sort()) {
    const classification = classifySubjectIdentity(id, occ.get(id)!)!;
    const registered = regById.get(id) ?? null;
    const action: PlanAction = !registered ? "insert" : sameRegistration(classification, registered) ? "already_registered" : "registry_mismatch";
    subjects.push({ classification, action, registered });
  }
  const registryOnly = [...regById.keys()].filter((id) => !occ.has(id)).length;

  // Registro EFETIVO depois da aplicação (registrado prevalece; ausentes entram como no plano) — base do relatório filho.
  const effective = new Map<string, { kind: ContractingSubjectKind | null; organizationId: number | null; registration: SubjectRegistration }>();
  for (const s of subjects) {
    effective.set(s.classification.id, s.registered ?? {
      kind: s.classification.kind, organizationId: s.classification.organizationId, registration: s.classification.registration,
    });
  }
  const children: ReconciliationPlan["children"] = [];
  for (const t of CHILD_REFERENCE_TABLES) {
    // Identificadores vêm da lista FIXA acima (nunca de entrada externa).
    const org = t.orgColumn ?? "organization_id";
    const refs = rowsOf(await db.execute(sql.raw(
      `SELECT \`${org}\` AS org, \`${t.column}\` AS pid, COUNT(*) AS n FROM \`${t.table}\` WHERE \`${t.column}\` IS NOT NULL AND \`${t.column}\` <> '' GROUP BY \`${org}\`, \`${t.column}\``,
    )));
    const byClass: Partial<Record<ChildReferenceClass, number>> = {};
    for (const r of refs) {
      const pid = String(r.pid);
      const cls = classifyChildReference({
        childOrganizationId: Number(r.org), registry: effective.get(pid) ?? null, existsInAnyDomain: occ.has(pid),
      });
      byClass[cls] = (byClass[cls] ?? 0) + Number(r.n);
    }
    children.push({ table: t.table, byClass });
  }

  const byClass: Record<string, number> = {};
  const byAction: Record<PlanAction, number> = { insert: 0, already_registered: 0, registry_mismatch: 0 };
  for (const s of subjects) {
    const k = s.classification.registration === "demonstrated" ? `demonstrated_${s.classification.kind}` : s.classification.registration;
    byClass[k] = (byClass[k] ?? 0) + 1;
    byAction[s.action]++;
  }
  const digest = createHash("sha256").update(JSON.stringify(subjects.map((s) => [
    s.classification.id, s.classification.registration, s.classification.kind, s.classification.organizationId, s.classification.evidence, s.action,
  ]))).digest("hex");
  return { subjects, summary: { ids: subjects.length, byClass, byAction, registryOnly }, children, digest };
}

export interface ApplyResult { readonly inserted: number; readonly skippedExisting: number; readonly batches: number }

/**
 * Insere as linhas `insert` do plano em lotes (cada lote = 1 transação; ON DUPLICATE KEY no-op). Gate: o plano não pode ter
 * `registry_mismatch`, e o digest revisado no preflight precisa bater (o plano mudou ⇒ nada é gravado). `onBatch` permite
 * simular interrupção nos testes.
 */
export async function applyContractingSubjectReconciliation(db: ProcurementExecutor & { transaction: (fn: (tx: ProcurementExecutor) => Promise<void>) => Promise<void> }, p: {
  expectedDigest: string; correlationId: string; batchSize?: number; onBatch?: (n: number) => void;
}): Promise<ApplyResult> {
  const plan = await planContractingSubjectReconciliation(db);
  if (plan.digest !== p.expectedDigest) throw new Error("RECONCILIATION_PLAN_CHANGED: o plano mudou desde o preflight; nada foi gravado.");
  if (plan.summary.byAction.registry_mismatch > 0) throw new Error("RECONCILIATION_REGISTRY_MISMATCH: registro diverge do plano; nada foi gravado (reconciliação humana).");
  const todo = plan.subjects.filter((s) => s.action === "insert").map((s) => s.classification);
  const size = Math.max(1, Math.min(p.batchSize ?? 200, 1000));
  let inserted = 0; let batches = 0;
  for (let i = 0; i < todo.length; i += size) {
    const chunk = todo.slice(i, i + size);
    await db.transaction(async (tx) => {
      for (const c of chunk) {
        const res = await tx.insert(contractingSubjectsTable).values({
          subjectId: c.id, organizationId: c.organizationId, subjectKind: c.kind, registration: c.registration,
          evidence: c.evidence, detail: c.detail.slice(0, 255), correlationId: p.correlationId.slice(0, 64),
        }).onDuplicateKeyUpdate({ set: { subjectId: sql`${contractingSubjectsTable.subjectId}` } });
        const header = (Array.isArray(res) ? res[0] : res) as { affectedRows?: number } | undefined;
        if ((header?.affectedRows ?? 0) === 1) inserted++;
      }
    });
    batches++;
    p.onBatch?.(batches);
  }
  return { inserted, skippedExisting: todo.length - inserted, batches };
}
