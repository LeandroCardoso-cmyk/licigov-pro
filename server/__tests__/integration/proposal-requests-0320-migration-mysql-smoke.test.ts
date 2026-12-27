/**
 * LICIGOV-LAUNCH-READY DELTA-03 — evidência DIRETA da migration 0320 (`proposal_requests` plano opcional) contra MySQL REAL, em
 * bancos DEDICADOS e descartáveis (herméticos). Só roda com DATABASE_URL. Pré-estado do upgrade = PREFIXO do journal (idx < 320).
 *
 *  P1  FRESH: banco limpo → cadeia completa (runner canônico sob advisory lock); as 3 colunas anuláveis; schema sem problemas;
 *      ledger com a 0320 uma única vez; replay no-op; solicitação SEM plano persiste.
 *  P2  UPGRADE 0319 → 0320 COM DADOS: linha pré-existente (com plano/preço) preservada byte a byte; SOMENTE as 3 colunas mudam e
 *      SOMENTE na nulabilidade (tipo/default/extra/índices/todas as demais tabelas idênticos); replay no-op.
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
const IDX = 320;
const JOURNAL: Array<{ idx: number; tag: string }> = JSON.parse(readFileSync(path.join(DRZ, "meta", "_journal.json"), "utf8")).entries;
const PLAN_COLUMNS = ["planName", "planPrice", "planSlug"];
const urlFor = (dbName: string): string => { const u = new URL(DB!); u.pathname = `/${dbName}`; return u.toString(); };
type Row = mysql.RowDataPacket;
const rows = async (c: mysql.Connection, sql: string, a: unknown[] = []) => (await c.query<Row[]>(sql, a))[0];
// Migrations POSTERIORES aditivas: 0321 (PROMPT 15) — `contracting_subjects` (tabela nova); 0322 (ADMIN-1 — Control Center) —
// 3 tabelas novas de plataforma + colunas/índices NOVOS anuláveis em `licensed_modules` e `proposal_requests` (nenhuma coluna existente muda).
// 0323 (ADMIN-2 — Control Center comercial): 4 tabelas novas + colunas/índices NOVOS anuláveis em `company_documents`.
const LATER_TABLES = "'contracting_subjects', 'commercial_clients', 'licensed_module_events', 'platform_capability_grants', "
  + "'commercial_client_interactions', 'commercial_proposals', 'commercial_contracts', 'commercial_files', "
  // 0324 (ADMIN-3): 4 tabelas NOVAS do financeiro do fornecedor.
  + "'commercial_commitments', 'commercial_commitment_movements', 'commercial_invoices', 'commercial_receipts', "
  // 0325 (ADMIN-4): 2 tabelas NOVAS (MFA da equipe e medidor de IA); 0326 (ADMIN-6): tabela NOVA de tíquetes de segurança.
  + "'platform_user_mfa', 'ai_usage_ledger', 'platform_security_tickets', 'platform_company_profile'";
// 0328 (OPERATIONAL-CLOSURE-01 — natureza do objeto): coluna nova + chave gerada ampliada em `institutional_template_bindings`.
const LATER_COLUMN_FILTER = " AND NOT (TABLE_NAME = 'institutional_template_bindings' AND COLUMN_NAME IN ('scope_nature', 'active_scope_key'))"
  + " AND NOT (TABLE_NAME = 'licensed_modules' AND COLUMN_NAME IN ('current_key', 'commercial_status', 'row_version', 'reactivated_at', 'updated_at', 'updated_by_user_id'))"
  + " AND NOT (TABLE_NAME = 'proposal_requests' AND COLUMN_NAME = 'commercial_client_id')"
  // 0323 (ADMIN-2 — Control Center comercial): só colunas NOVAS anuláveis em `company_documents`.
  + " AND NOT (TABLE_NAME = 'company_documents' AND COLUMN_NAME IN ('file_sha256', 'valid_until', 'version_key', 'upload_idempotency_key', 'archived_at', 'archived_by_user_id', 'archive_reason', 'correlation_id'))";
const LATER_INDEX_FILTER = " AND NOT (TABLE_NAME = 'licensed_modules' AND INDEX_NAME = 'licensed_modules_current_key')"
  + " AND NOT (TABLE_NAME = 'proposal_requests' AND INDEX_NAME = 'idx_proposal_requests_commercial_client')"
  + " AND NOT (TABLE_NAME = 'company_documents' AND INDEX_NAME IN ('company_documents_version_key', 'company_documents_upload_idempotency_key'))";
/** Linhas de `proposal_requests` sem a coluna NOVA da 0322 (que precisa estar NULL nas linhas legadas — sem backfill). */
const legacyProposalRows = async (c: mysql.Connection) => (await rows(c, "SELECT * FROM proposal_requests ORDER BY id")).map((r) => {
  const { commercial_client_id: link, ...rest } = r as Record<string, unknown>;
  expect(link ?? null).toBeNull();
  return rest;
});
const columns = async (c: mysql.Connection) => rows(c, `SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_TYPE ty, IS_NULLABLE n, COLUMN_DEFAULT d, EXTRA e
  FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE()${EXCEPT_LATER_COLUMNS} AND TABLE_NAME NOT IN (${LATER_TABLES})${LATER_COLUMN_FILTER} ORDER BY TABLE_NAME, ORDINAL_POSITION`);
const indexes = async (c: mysql.Connection) => JSON.stringify(await rows(c, `SELECT TABLE_NAME t, INDEX_NAME i, NON_UNIQUE u, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) c
  FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE()${EXCEPT_LATER_INDEXES} AND TABLE_NAME NOT IN (${LATER_TABLES})${LATER_INDEX_FILTER} GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE ORDER BY TABLE_NAME, INDEX_NAME`));
const ledgerCount = async (c: mysql.Connection) => Number((await rows(c, "SELECT COUNT(*) n FROM __drizzle_migrations"))[0].n);
const INSERT_SQL = `INSERT INTO proposal_requests (orgaoNome, orgaoCnpj, orgaoEndereco, orgaoCidade, orgaoEstado, orgaoCep, responsavelNome,
  responsavelEmail, responsavelTelefone, planSlug, planName, planPrice, status) VALUES (?, ?, 'Rua 1', 'Cidade', 'SP', '01310100', 'Resp', ?, '11999998888', ?, ?, ?, 'pending')`;

describe.skipIf(!DB)("migration 0320 — proposal_requests plano opcional (MySQL real, bancos dedicados)", () => {
  const stamp = Date.now();
  const dbs = { fresh: `lr_0320_fresh_${stamp}`, up: `lr_0320_up_${stamp}` };
  let admin: mysql.Connection;
  let pre = "";

  beforeAll(async () => {
    expect(JOURNAL.find((e) => e.idx === IDX)?.tag).toBe("0320_proposal_requests_plan_optional");
    admin = await mysql.createConnection(DB!);
    for (const d of Object.values(dbs)) await admin.query(`CREATE DATABASE \`${d}\``);
    pre = mkdtempSync(path.join(os.tmpdir(), "lr-pre0320-"));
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

  it("P1 — FRESH: cadeia completa sob lock; 3 colunas anuláveis; schema válido; ledger estável no replay; proposta sem plano persiste", async () => {
    const c = await mysql.createConnection(urlFor(dbs.fresh));
    try {
      await migrateWithAdvisoryLock(c);
      const cols = (await columns(c)).filter((r) => r.t === "proposal_requests" && PLAN_COLUMNS.includes(r.c));
      expect(cols.map((r) => [r.c, r.n]).sort()).toEqual([["planName", "YES"], ["planPrice", "YES"], ["planSlug", "YES"]]);
      expect(await collectSchemaProblems(c)).toEqual([]);
      const n = await ledgerCount(c);
      expect(n).toBe(JOURNAL.length);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
      await c.query(INSERT_SQL, ["Órgão Sintético", "11222333000181", `p1-${stamp}@teste.local`, null, null, null]);
      expect((await rows(c, "SELECT planSlug, planName, planPrice FROM proposal_requests"))[0]).toMatchObject({ planSlug: null, planName: null, planPrice: null });
    } finally { await c.end(); }
  }, 300_000);

  it("P2 — UPGRADE 0319→0320 com dados: linha preservada; só nulabilidade das 3 colunas muda; replay no-op", async () => {
    const c = await mysql.createConnection(urlFor(dbs.up));
    try {
      await migrate(drizzle(c), { migrationsFolder: pre });
      const beforeCols = await columns(c);
      const beforeIdx = await indexes(c);
      expect(beforeCols.filter((r) => r.t === "proposal_requests" && PLAN_COLUMNS.includes(r.c)).every((r) => r.n === "NO")).toBe(true);
      // Sem plano o build anterior não grava (NOT NULL) — o pré-estado exige os 3 valores.
      await expect(c.query(INSERT_SQL, ["Órgão A", "11222333000181", `p2a-${stamp}@teste.local`, null, null, null])).rejects.toBeTruthy();
      await c.query(INSERT_SQL, ["Órgão Legado", "11222333000181", `p2-${stamp}@teste.local`, "municipal-basico", "Municipal Básico", 39900]);
      const legacyBefore = await legacyProposalRows(c);

      await migrateWithAdvisoryLock(c);

      expect(await legacyProposalRows(c)).toEqual(legacyBefore);
      const afterCols = await columns(c);
      expect(afterCols.length).toBe(beforeCols.length);
      const changed = afterCols.filter((a, i) => JSON.stringify(a) !== JSON.stringify(beforeCols[i]));
      expect(changed.map((r) => `${r.t}.${r.c}`).sort()).toEqual(PLAN_COLUMNS.map((c2) => `proposal_requests.${c2}`).sort());
      for (const r of changed) {
        const b = beforeCols.find((x) => x.t === r.t && x.c === r.c)!;
        expect({ ...r, n: b.n }).toEqual(b);
        expect([b.n, r.n]).toEqual(["NO", "YES"]);
      }
      expect(await indexes(c)).toBe(beforeIdx);
      expect(await collectSchemaProblems(c)).toEqual([]);
      const n = await ledgerCount(c);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
      expect(await legacyProposalRows(c)).toEqual(legacyBefore);
    } finally { await c.end(); }
  }, 300_000);
});
