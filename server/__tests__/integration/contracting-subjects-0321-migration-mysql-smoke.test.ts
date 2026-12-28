/**
 * PROMPT 15 — evidência DIRETA da migration 0321 (`contracting_subjects`) e da RECONCILIAÇÃO do legado, contra MySQL REAL em
 * bancos DEDICADOS e descartáveis (herméticos). Só roda com DATABASE_URL. Pré-estado do upgrade = PREFIXO do journal (idx < 321).
 *
 *  M1  FRESH: cadeia completa sob advisory lock; tabela criada; schema sem problemas; replay no-op.
 *  M2  UPGRADE 0320 → 0321 COM DADOS: nenhuma linha/coluna/índice existente muda; somente a tabela nova aparece; replay no-op.
 *  R1  Reconciliação: dry-run não grava; classifica demonstrado (Licitação/Direta), ambíguo (mesmo id nos dois domínios),
 *      conflitante (mesmo id em órgãos distintos); referências filhas órfãs/ambíguas apenas RELATADAS.
 *  R2  Apply exige o digest revisado; interrupção parcial (lote 1 gravado, falha no lote 2) é retomada sem duplicar;
 *      reexecução é idempotente; nenhuma linha de domínio ou filha é alterada.
 *  R3  Divergência registro × plano bloqueia o apply (nada gravado).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { migrateWithAdvisoryLock } from "../../db/releaseMigrate";
import { collectSchemaProblems } from "../../bootstrap";
import * as schema from "../../../drizzle/schema";
import {
  applyContractingSubjectReconciliation, planContractingSubjectReconciliation,
} from "../../services/contractingSubjectReconciliationService";
import { derivedDiretaId, derivedLicitacaoId } from "../../domain/contractingSubject";
import { EXCEPT_LATER_COLUMNS, EXCEPT_LATER_INDEXES } from "../helpers/laterMigrations";

const DB = process.env.DATABASE_URL;
const DRZ = path.join(process.cwd(), "drizzle");
const IDX = 321;
const JOURNAL: Array<{ idx: number; tag: string }> = JSON.parse(readFileSync(path.join(DRZ, "meta", "_journal.json"), "utf8")).entries;
const urlFor = (dbName: string): string => { const u = new URL(DB!); u.pathname = `/${dbName}`; return u.toString(); };
type Row = mysql.RowDataPacket;
const rows = async (c: mysql.Connection, sql: string, a: unknown[] = []) => (await c.query<Row[]>(sql, a))[0];
const columns = async (c: mysql.Connection) => rows(c, `SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_TYPE ty, IS_NULLABLE n, COLUMN_DEFAULT d, EXTRA e
  FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE()${EXCEPT_LATER_COLUMNS}
  -- 0328 (natureza do objeto no binding): coluna nova + chave gerada ampliada — fora do que esta migration promete; provada no smoke da 0328.
  AND NOT (TABLE_NAME = 'institutional_template_bindings' AND COLUMN_NAME IN ('scope_nature', 'active_scope_key')) ORDER BY TABLE_NAME, ORDINAL_POSITION`);
const indexes = async (c: mysql.Connection) => rows(c, `SELECT TABLE_NAME t, INDEX_NAME i, NON_UNIQUE u, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) c
  FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE()${EXCEPT_LATER_INDEXES} GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE ORDER BY TABLE_NAME, INDEX_NAME`);
const ledgerCount = async (c: mysql.Connection) => Number((await rows(c, "SELECT COUNT(*) n FROM __drizzle_migrations"))[0].n);
/** Artefatos das migrations POSTERIORES 0322 (ADMIN-1) e 0323 (ADMIN-2 — Control Center): tabelas novas + colunas/índices NOVOS anuláveis. */
const LATER_0322_TABLES = new Set(["commercial_clients", "licensed_module_events", "platform_capability_grants", "commercial_client_interactions", "commercial_proposals", "commercial_contracts", "commercial_files",
  "commercial_commitments", "commercial_commitment_movements", "commercial_invoices", "commercial_receipts",
  "platform_user_mfa", "ai_usage_ledger", "platform_security_tickets", "platform_company_profile"]);  // + 0324 (ADMIN-3), 0325 (ADMIN-4), 0326 (ADMIN-6) e 0327 (ADMIN-UX-03), só tabelas novas
const LATER_0322_COLUMNS = new Set(["licensed_modules.current_key", "licensed_modules.commercial_status", "licensed_modules.row_version",
  "licensed_modules.reactivated_at", "licensed_modules.updated_at", "licensed_modules.updated_by_user_id", "proposal_requests.commercial_client_id",
  "company_documents.file_sha256", "company_documents.valid_until", "company_documents.version_key", "company_documents.upload_idempotency_key", "company_documents.archived_at", "company_documents.archived_by_user_id", "company_documents.archive_reason", "company_documents.correlation_id"]);
const LATER_0322_INDEXES = new Set(["licensed_modules.licensed_modules_current_key", "proposal_requests.idx_proposal_requests_commercial_client",
  "company_documents.company_documents_version_key", "company_documents.company_documents_upload_idempotency_key"]);
const notLater0322Col = (r: Row) => !LATER_0322_TABLES.has(r.t) && !LATER_0322_COLUMNS.has(`${r.t}.${r.c}`);
const notLater0322Idx = (r: Row) => !LATER_0322_TABLES.has(r.t) && !LATER_0322_INDEXES.has(`${r.t}.${r.i}`);
const snapshot = async (c: mysql.Connection) => JSON.stringify([
  await rows(c, "SELECT * FROM procurement_processes ORDER BY id"), await rows(c, "SELECT * FROM direct_procurement_workspaces ORDER BY id"),
  await rows(c, "SELECT * FROM price_research ORDER BY id"), await rows(c, "SELECT * FROM process_timeline ORDER BY id"),
]);

describe.skipIf(!DB)("migration 0321 — contracting_subjects + reconciliação (MySQL real, bancos dedicados)", () => {
  const stamp = Date.now();
  const dbs = { fresh: `p15_0321_fresh_${stamp}`, up: `p15_0321_up_${stamp}` };
  let admin: mysql.Connection;
  let pre = "";

  beforeAll(async () => {
    expect(JOURNAL.find((e) => e.idx === IDX)?.tag).toBe("0321_contracting_subjects");
    admin = await mysql.createConnection(DB!);
    for (const d of Object.values(dbs)) await admin.query(`CREATE DATABASE \`${d}\``);
    pre = mkdtempSync(path.join(os.tmpdir(), "p15-pre0321-"));
    mkdirSync(path.join(pre, "meta"));
    const prefix = JOURNAL.filter((e) => e.idx < IDX);
    const tags = new Set(prefix.map((e) => e.tag));
    for (const f of readdirSync(DRZ).filter((x) => /^\d{4}_.+\.sql$/.test(x) && tags.has(x.replace(/\.sql$/, "")))) cpSync(path.join(DRZ, f), path.join(pre, f));
    writeFileSync(path.join(pre, "meta", "_journal.json"), JSON.stringify({ ...JSON.parse(readFileSync(path.join(DRZ, "meta", "_journal.json"), "utf8")), entries: prefix }));
  }, 60_000);

  afterAll(async () => {
    if (admin) { for (const d of Object.values(dbs)) await admin.query(`DROP DATABASE IF EXISTS \`${d}\``).catch(() => {}); await admin.end(); }
    if (pre) rmSync(pre, { recursive: true, force: true });
  }, 60_000);

  it("M1 — FRESH: cadeia completa sob lock; tabela criada; schema válido; replay no-op; registro vazio ⇒ plano vazio", async () => {
    const c = await mysql.createConnection(urlFor(dbs.fresh));
    try {
      await migrateWithAdvisoryLock(c);
      const cols = (await columns(c)).filter((r) => r.t === "contracting_subjects").map((r) => r.c);
      expect(cols).toEqual(["subject_id", "organization_id", "subject_kind", "registration", "evidence", "detail", "correlation_id", "created_at"]);
      expect(await collectSchemaProblems(c)).toEqual([]);
      const n = await ledgerCount(c);
      expect(n).toBe(JOURNAL.length);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
      const plan = await planContractingSubjectReconciliation(drizzle(c, { schema, mode: "default" }) as never);
      expect(plan.summary).toMatchObject({ ids: 0, registryOnly: 0 });
    } finally { await c.end(); }
  }, 300_000);

  it("M2/R1–R3 — UPGRADE 0320→0321 com dados; reconciliação classificada, gated por digest, retomável e idempotente", async () => {
    const c = await mysql.createConnection(urlFor(dbs.up));
    try {
      await migrate(drizzle(c), { migrationsFolder: pre });
      // Legado sintético (órgãos 961521/961522): demonstrados, ambíguo (mesmo id nos 2 domínios), conflitante (2 órgãos).
      const L1 = derivedLicitacaoId(961521, "L-001/2026");
      const L2 = derivedLicitacaoId(961521, "L-002/2026");
      const D1 = derivedDiretaId(961521, "D-001/2026");
      const AMB = "p15ambiguo000000001";
      const CONF = "p15conflito00000001";
      for (const [id, org, num] of [[L1, 961521, "L-001/2026"], [L2, 961521, "L-002/2026"], [AMB, 961521, "AMB-L"], [CONF, 961521, "CONF-A"]] as const) {
        await c.query("INSERT INTO procurement_processes (id, organization_id, process_number, object) VALUES (?, ?, ?, 'Sintético')", [id, org, num]);
      }
      for (const [id, org, num] of [[D1, 961521, "D-001/2026"], [AMB, 961521, "AMB-D"], [CONF, 961522, "CONF-B"]] as const) {
        await c.query("INSERT INTO direct_procurement_workspaces (id, organization_id, process_number, object) VALUES (?, ?, ?, 'Sintético')", [id, org, num]);
      }
      // Referências filhas: demonstrada (L1), ambígua (AMB), órfã (id inexistente), outro órgão (D1 referenciado pelo 961522).
      let ev = 0;
      for (const [pid, org] of [[L1, 961521], [AMB, 961521], ["p15orfao00000000001", 961521], [D1, 961522]] as const) {
        await c.query("INSERT INTO process_timeline (id, organization_id, process_id, event_type, actor, summary) VALUES (?, ?, ?, 'change', 'sintetico', 'Evento sintético')", [`p15ev${++ev}`, org, pid]);
      }
      const beforeCols = await columns(c);
      const beforeIdx = await indexes(c);
      const beforeData = await snapshot(c);

      await migrateWithAdvisoryLock(c);

      const afterCols = await columns(c);
      expect(afterCols.filter((r) => r.t !== "contracting_subjects" && notLater0322Col(r))).toEqual(beforeCols);
      expect((await indexes(c)).filter((r) => r.t !== "contracting_subjects" && notLater0322Idx(r))).toEqual(beforeIdx);
      expect(await snapshot(c)).toBe(beforeData);
      expect(await collectSchemaProblems(c)).toEqual([]);
      expect(Number((await rows(c, "SELECT COUNT(*) n FROM contracting_subjects"))[0].n)).toBe(0); // migration sem backfill
      const n = await ledgerCount(c);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);

      const db = drizzle(c, { schema, mode: "default" }) as never;
      // R1 — dry-run: classifica sem gravar.
      const plan = await planContractingSubjectReconciliation(db);
      const by = (id: string) => plan.subjects.find((s) => s.classification.id === id)!;
      expect(by(L1).classification).toMatchObject({ registration: "demonstrated", kind: "licitacao", organizationId: 961521, evidence: "derived_identity" });
      expect(by(D1).classification).toMatchObject({ registration: "demonstrated", kind: "direta", evidence: "derived_identity" });
      expect(by(AMB).classification).toMatchObject({ registration: "ambiguous", kind: null });
      expect(by(CONF).classification).toMatchObject({ registration: "conflicting", kind: null, organizationId: null });
      expect(plan.summary.byAction).toEqual({ insert: 5, already_registered: 0, registry_mismatch: 0 });
      const tl = plan.children.find((x) => x.table === "process_timeline")!.byClass;
      expect(tl).toMatchObject({ demonstrated_licitacao: 1, ambiguous: 1, orphan: 1, conflicting: 1 });
      expect(Number((await rows(c, "SELECT COUNT(*) n FROM contracting_subjects"))[0].n)).toBe(0);

      // R2 — digest errado ⇒ nada gravado.
      await expect(applyContractingSubjectReconciliation(db, { expectedDigest: "0".repeat(64), correlationId: "p15" })).rejects.toThrow(/RECONCILIATION_PLAN_CHANGED/);
      expect(Number((await rows(c, "SELECT COUNT(*) n FROM contracting_subjects"))[0].n)).toBe(0);
      // Interrupção depois do 1º lote (lotes de 2): só o lote 1 fica gravado (transação por lote).
      await expect(applyContractingSubjectReconciliation(db, {
        expectedDigest: plan.digest, correlationId: "p15-int", batchSize: 2, onBatch: (b) => { if (b === 1) throw new Error("INTERRUPCAO_SIMULADA"); },
      })).rejects.toThrow(/INTERRUPCAO_SIMULADA/);
      expect(Number((await rows(c, "SELECT COUNT(*) n FROM contracting_subjects"))[0].n)).toBe(2);
      // Retomada: o plano mudou (2 já registrados) ⇒ novo dry-run, novo digest, aplica o restante.
      const plan2 = await planContractingSubjectReconciliation(db);
      expect(plan2.summary.byAction).toEqual({ insert: 3, already_registered: 2, registry_mismatch: 0 });
      expect(await applyContractingSubjectReconciliation(db, { expectedDigest: plan2.digest, correlationId: "p15-resume", batchSize: 2 })).toMatchObject({ inserted: 3 });
      // Reexecução idempotente.
      const plan3 = await planContractingSubjectReconciliation(db);
      expect(plan3.summary.byAction).toEqual({ insert: 0, already_registered: 5, registry_mismatch: 0 });
      expect(await applyContractingSubjectReconciliation(db, { expectedDigest: plan3.digest, correlationId: "p15-replay" })).toMatchObject({ inserted: 0, batches: 0 });
      const reg = await rows(c, "SELECT subject_id, organization_id, subject_kind, registration, evidence FROM contracting_subjects ORDER BY subject_id");
      expect(reg).toHaveLength(5);
      expect(reg.find((r) => r.subject_id === AMB)).toMatchObject({ registration: "ambiguous", subject_kind: null });
      expect(reg.find((r) => r.subject_id === CONF)).toMatchObject({ registration: "conflicting", subject_kind: null, organization_id: null });
      // Nenhuma linha de domínio/filha alterada pela reconciliação.
      expect(await snapshot(c)).toBe(beforeData);

      // R3 — divergência registro × plano ⇒ apply bloqueado (nada gravado).
      await c.query("UPDATE contracting_subjects SET subject_kind = 'direta' WHERE subject_id = ?", [L2]);
      const plan4 = await planContractingSubjectReconciliation(db);
      expect(plan4.summary.byAction.registry_mismatch).toBe(1);
      await expect(applyContractingSubjectReconciliation(db, { expectedDigest: plan4.digest, correlationId: "p15-mm" })).rejects.toThrow(/RECONCILIATION_REGISTRY_MISMATCH/);
    } finally { await c.end(); }
  }, 300_000);
});
