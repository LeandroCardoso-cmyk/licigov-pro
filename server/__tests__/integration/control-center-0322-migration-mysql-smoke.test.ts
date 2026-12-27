/**
 * ADMIN-1 — evidência DIRETA da migration 0322 (`0322_control_center_foundation`) contra MySQL REAL, em bancos DEDICADOS e
 * descartáveis (herméticos). Só roda com DATABASE_URL. Pré-estado do upgrade = PREFIXO do journal (idx < 322). Dados sintéticos.
 *
 *  C1  FRESH: banco limpo → cadeia completa (runner canônico sob advisory lock); 3 tabelas novas; colunas/índices novos; schema
 *      sem problemas; ledger com a 0322 uma única vez; replay no-op.
 *  C2  UPGRADE 0321 → 0322 COM DADOS, inclusive LICENÇAS DUPLICADAS do mesmo par (órgão+módulo): a migration NÃO falha, NÃO escolhe
 *      nem apaga linha; todas as linhas legadas ficam `current_key` NULL e `row_version` 0; dados e estrutura das tabelas existentes
 *      preservados (só colunas/índices NOVOS); o build anterior continua gravando (INSERT sem as colunas novas); replay no-op.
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
import { EXCEPT_LATER_COLUMNS, EXCEPT_LATER_INDEXES } from "../helpers/laterMigrations";

const DB = process.env.DATABASE_URL;
const DRZ = path.join(process.cwd(), "drizzle");
const IDX = 322;
const JOURNAL: Array<{ idx: number; tag: string }> = JSON.parse(readFileSync(path.join(DRZ, "meta", "_journal.json"), "utf8")).entries;
const NEW_TABLES = ["commercial_clients", "licensed_module_events", "platform_capability_grants"];
const NEW_COLUMNS = new Set(["licensed_modules.current_key", "licensed_modules.commercial_status", "licensed_modules.row_version",
  "licensed_modules.reactivated_at", "licensed_modules.updated_at", "licensed_modules.updated_by_user_id", "proposal_requests.commercial_client_id"]);
const NEW_INDEXES = new Set(["licensed_modules.licensed_modules_current_key", "proposal_requests.idx_proposal_requests_commercial_client"]);
/** Artefatos da migration POSTERIOR 0323 (ADMIN-2 — Control Center comercial): 4 tabelas novas + colunas/índices NOVOS anuláveis. */
const LATER_0323_TABLES = ["commercial_client_interactions", "commercial_proposals", "commercial_contracts", "commercial_files",
  "commercial_commitments", "commercial_commitment_movements", "commercial_invoices", "commercial_receipts",
  "platform_user_mfa", "ai_usage_ledger", "platform_security_tickets", "platform_company_profile"]; // + 0324 (ADMIN-3), 0325 (ADMIN-4), 0326 (ADMIN-6) e 0327 (ADMIN-UX-03), só tabelas novas
const LATER_0323_COLUMNS = new Set(["company_documents.file_sha256", "company_documents.valid_until", "company_documents.version_key", "company_documents.upload_idempotency_key", "company_documents.archived_at", "company_documents.archived_by_user_id", "company_documents.archive_reason", "company_documents.correlation_id"]);
const LATER_0323_INDEXES = new Set(["company_documents.company_documents_version_key", "company_documents.company_documents_upload_idempotency_key"]);
const isLater0323Col = (r: Row) => LATER_0323_TABLES.includes(r.t) || LATER_0323_COLUMNS.has(`${r.t}.${r.c}`);
const isLater0323Idx = (r: Row) => LATER_0323_TABLES.includes(r.t) || LATER_0323_INDEXES.has(`${r.t}.${r.i}`);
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
const strip = (r: Row, cols: string[]) => { const o: Record<string, unknown> = { ...r }; for (const k of cols) delete o[k]; return o; };
const LM_NEW = ["current_key", "commercial_status", "row_version", "reactivated_at", "updated_at", "updated_by_user_id"];
const LEGACY_LM_INSERT = `INSERT INTO licensed_modules (id, organization_id, business_domain_code, plan, active, activation_date, expiration_date)
  VALUES (?, ?, ?, 'basic', ?, '2026-01-01', ?)`;

describe.skipIf(!DB)("migration 0322 — Control Center (MySQL real, bancos dedicados)", () => {
  const stamp = Date.now();
  const dbs = { fresh: `a1_0322_fresh_${stamp}`, up: `a1_0322_up_${stamp}` };
  let admin: mysql.Connection;
  let pre = "";

  beforeAll(async () => {
    expect(JOURNAL.find((e) => e.idx === IDX)?.tag).toBe("0322_control_center_foundation");
    admin = await mysql.createConnection(DB!);
    for (const d of Object.values(dbs)) await admin.query(`CREATE DATABASE \`${d}\``);
    pre = mkdtempSync(path.join(os.tmpdir(), "a1-pre0322-"));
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

  it("C1 — FRESH: cadeia completa sob lock; tabelas/colunas/índices novos; schema válido; ledger estável no replay", async () => {
    const c = await mysql.createConnection(urlFor(dbs.fresh));
    try {
      await migrateWithAdvisoryLock(c);
      const cols = await columns(c);
      for (const t of NEW_TABLES) expect(cols.some((r) => r.t === t), t).toBe(true);
      for (const k of NEW_COLUMNS) expect(cols.some((r) => `${r.t}.${r.c}` === k), k).toBe(true);
      const idx = await indexes(c);
      const uq = idx.find((r) => r.t === "licensed_modules" && r.i === "licensed_modules_current_key");
      expect(uq).toMatchObject({ u: 0, c: "current_key" });
      expect(idx.find((r) => r.t === "licensed_module_events" && r.i === "licensed_module_events_idempotency_key")).toMatchObject({ u: 0 });
      expect(idx.find((r) => r.t === "platform_capability_grants" && r.i === "platform_capability_grants_active_key")).toMatchObject({ u: 0 });
      expect(await collectSchemaProblems(c)).toEqual([]);
      const n = await ledgerCount(c);
      expect(n).toBe(JOURNAL.length);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);

  it("C2 — UPGRADE 0321→0322 com licenças DUPLICADAS: não falha, não escolhe, não apaga; existentes preservadas; build anterior segue gravando", async () => {
    const c = await mysql.createConnection(urlFor(dbs.up));
    try {
      await migrate(drizzle(c), { migrationsFolder: pre });
      // Par duplicado (mesmo órgão+módulo, ambos ativos), legado único e linha inativa — todos sintéticos.
      await c.query(LEGACY_LM_INSERT, [`d1${stamp}`.slice(0, 20), 961801, "contratos", 1, null]);
      await c.query(LEGACY_LM_INSERT, [`d2${stamp}`.slice(0, 20), 961801, "contratos", 1, "2027-12-31"]);
      await c.query(LEGACY_LM_INSERT, [`s1${stamp}`.slice(0, 20), 961801, "gestao_departamento", 0, null]);
      await c.query(`INSERT INTO proposal_requests (orgaoNome, orgaoCnpj, orgaoEndereco, orgaoCidade, orgaoEstado, orgaoCep, responsavelNome,
        responsavelEmail, responsavelTelefone, status) VALUES ('Órgão Sintético', '11222333000181', 'Rua 1', 'Cidade', 'PR', '00000000', 'Resp', ?, '0000', 'pending')`,
        [`a1-0322-${stamp}@teste.local`]);
      const beforeCols = await columns(c);
      const beforeIdx = await indexes(c);
      const lmBefore = await rows(c, "SELECT * FROM licensed_modules ORDER BY id");
      const prBefore = await rows(c, "SELECT * FROM proposal_requests ORDER BY id");

      await migrateWithAdvisoryLock(c);

      const afterCols = await columns(c);
      expect(afterCols.filter((r) => !NEW_TABLES.includes(r.t) && !NEW_COLUMNS.has(`${r.t}.${r.c}`) && !isLater0323Col(r))).toEqual(beforeCols);
      for (const r of afterCols.filter((x) => NEW_COLUMNS.has(`${x.t}.${x.c}`))) {
        expect(r.n === "YES" || r.d !== null, `${r.t}.${r.c} obrigatória sem default`).toBe(true);
      }
      expect((await indexes(c)).filter((r) => !NEW_TABLES.includes(r.t) && !NEW_INDEXES.has(`${r.t}.${r.i}`) && !isLater0323Idx(r))).toEqual(beforeIdx);
      const lmAfter = await rows(c, "SELECT * FROM licensed_modules ORDER BY id");
      expect(lmAfter.map((r) => strip(r, LM_NEW))).toEqual(lmBefore.map((r) => strip(r, [])));
      for (const r of lmAfter) expect(r).toMatchObject({ current_key: null, commercial_status: null, row_version: 0, reactivated_at: null });
      expect((await rows(c, "SELECT * FROM proposal_requests ORDER BY id")).map((r) => strip(r, ["commercial_client_id"]))).toEqual(prBefore.map((r) => strip(r, [])));
      for (const t of NEW_TABLES) expect(Number((await rows(c, `SELECT COUNT(*) n FROM \`${t}\``))[0].n), t).toBe(0); // sem backfill
      expect(await collectSchemaProblems(c)).toEqual([]);

      // Compatibilidade com o build anterior (rolling deploy): INSERT sem as colunas novas, inclusive outro duplicado legado.
      await c.query(LEGACY_LM_INSERT, [`d3${stamp}`.slice(0, 20), 961801, "contratos", 1, null]);
      expect(Number((await rows(c, "SELECT COUNT(*) n FROM licensed_modules WHERE organization_id = 961801 AND business_domain_code = 'contratos'"))[0].n)).toBe(3);
      // A UNIQUE só incide sobre a linha VIGENTE governada.
      await c.query("UPDATE licensed_modules SET current_key = '961801:gestao_departamento' WHERE id = ?", [`s1${stamp}`.slice(0, 20)]);
      await expect(c.query("INSERT INTO licensed_modules (id, organization_id, business_domain_code, current_key) VALUES (?, 961801, 'gestao_departamento', '961801:gestao_departamento')",
        [`x1${stamp}`.slice(0, 20)])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });

      const n = await ledgerCount(c);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);
});
