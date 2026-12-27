/**
 * ADMIN-2 — evidência DIRETA da migration 0323 (`0323_control_center_commercial`) contra MySQL REAL, em bancos DEDICADOS e
 * descartáveis (herméticos). Só roda com DATABASE_URL. Pré-estado do upgrade = PREFIXO do journal (idx < 323). Dados sintéticos.
 *
 *  D1  FRESH: banco limpo → cadeia completa (runner canônico sob advisory lock); 4 tabelas novas; colunas/índices novos em
 *      `company_documents`; schema sem problemas; ledger com todas as migrations uma única vez; replay no-op.
 *  D2  UPGRADE 0322 → 0323 COM DOCUMENTOS LEGADOS (inclusive duas linhas do mesmo tipo e mesma versão, cenário possível no fluxo
 *      antigo): a migration NÃO falha, NÃO reescreve, NÃO reinterpreta nem apaga; colunas novas NULL nas legadas (sem backfill);
 *      estrutura das tabelas existentes preservada (só colunas/índices NOVOS); tabelas novas vazias; o build anterior continua
 *      gravando (INSERT sem as colunas novas); a UNIQUE de versão só incide sobre linhas governadas; replay no-op.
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
const IDX = 323;
const JOURNAL: Array<{ idx: number; tag: string }> = JSON.parse(readFileSync(path.join(DRZ, "meta", "_journal.json"), "utf8")).entries;
const NEW_TABLES = ["commercial_client_interactions", "commercial_proposals", "commercial_contracts", "commercial_files"];
const CD_NEW = ["file_sha256", "valid_until", "version_key", "upload_idempotency_key", "archived_at", "archived_by_user_id", "archive_reason", "correlation_id"];
const NEW_COLUMNS = new Set(CD_NEW.map((c) => `company_documents.${c}`));
const NEW_INDEXES = new Set(["company_documents.company_documents_version_key", "company_documents.company_documents_upload_idempotency_key"]);
/** Tabelas da migration POSTERIOR 0324 (ADMIN-3 — financeiro): só tabelas novas, nenhuma coluna existente muda. */
const LATER_0324_TABLES = ["commercial_commitments", "commercial_commitment_movements", "commercial_invoices", "commercial_receipts",
  "platform_user_mfa", "ai_usage_ledger", "platform_security_tickets", "platform_company_profile"]; // + 0325 (ADMIN-4), 0326 (ADMIN-6) e 0327 (ADMIN-UX-03): tabelas novas (as colunas posteriores caem em `commercial_contracts`/`commercial_proposals`, tabelas NOVAS aqui)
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
/** INSERT exatamente como o build ANTERIOR grava (sem nenhuma coluna da 0323). */
const LEGACY_CD_INSERT = `INSERT INTO company_documents (type, name, fileUrl, fileKey, fileName, fileSize, mimeType, expiresAt, status, version, uploadedBy)
  VALUES (?, ?, ?, ?, 'doc.pdf', 1234, 'application/pdf', ?, 'valid', ?, 961802)`;

describe.skipIf(!DB)("migration 0323 — Control Center comercial (MySQL real, bancos dedicados)", () => {
  const stamp = Date.now();
  const dbs = { fresh: `a2_0323_fresh_${stamp}`, up: `a2_0323_up_${stamp}` };
  let admin: mysql.Connection;
  let pre = "";

  beforeAll(async () => {
    expect(JOURNAL.find((e) => e.idx === IDX)?.tag).toBe("0323_control_center_commercial");
    admin = await mysql.createConnection(DB!);
    for (const d of Object.values(dbs)) await admin.query(`CREATE DATABASE \`${d}\``);
    pre = mkdtempSync(path.join(os.tmpdir(), "a2-pre0323-"));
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

  it("D1 — FRESH: cadeia completa sob lock; tabelas/colunas/índices novos; schema válido; ledger estável no replay", async () => {
    const c = await mysql.createConnection(urlFor(dbs.fresh));
    try {
      await migrateWithAdvisoryLock(c);
      const cols = await columns(c);
      for (const t of NEW_TABLES) expect(cols.some((r) => r.t === t), t).toBe(true);
      for (const k of NEW_COLUMNS) expect(cols.some((r) => `${r.t}.${r.c}` === k), k).toBe(true);
      // Dinheiro em centavos inteiros (BIGINT) — nunca DECIMAL/float.
      for (const k of ["commercial_proposals.amount_cents", "commercial_contracts.total_cents", "commercial_contracts.monthly_cents"]) {
        expect(cols.find((r) => `${r.t}.${r.c}` === k)?.ty, k).toBe("bigint");
      }
      const idx = await indexes(c);
      const one = (t: string, i: string) => idx.find((r) => r.t === t && r.i === i);
      expect(one("company_documents", "company_documents_version_key")).toMatchObject({ u: 0, c: "version_key" });
      expect(one("company_documents", "company_documents_upload_idempotency_key")).toMatchObject({ u: 0, c: "upload_idempotency_key" });
      expect(one("commercial_proposals", "commercial_proposals_client_sequence")).toMatchObject({ u: 0, c: "client_id,sequence_no" });
      expect(one("commercial_contracts", "commercial_contracts_client_number")).toMatchObject({ u: 0, c: "client_id,contract_number" });
      expect(one("commercial_contracts", "commercial_contracts_proposal_id")).toMatchObject({ u: 0, c: "proposal_id" });
      expect(one("commercial_files", "commercial_files_file_key")).toMatchObject({ u: 0, c: "file_key" });
      for (const t of NEW_TABLES) expect(one(t, `${t}_idempotency_key`), t).toMatchObject({ u: 0 });
      expect(await collectSchemaProblems(c)).toEqual([]);
      const n = await ledgerCount(c);
      expect(n).toBe(JOURNAL.length);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);

  it("D2 — UPGRADE 0322→0323 com documentos LEGADOS: não falha, não reescreve, não apaga; colunas novas NULL; build anterior segue gravando", async () => {
    const c = await mysql.createConnection(urlFor(dbs.up));
    try {
      await migrate(drizzle(c), { migrationsFolder: pre });
      // Legados sintéticos: duas linhas do MESMO tipo e MESMA versão (o fluxo antigo não impedia), uma com validade e chave livre.
      await c.query(LEGACY_CD_INSERT, ["certidao_federal", "CND federal (legado A)", "https://legado.invalid/a.pdf", "livre/a.pdf", "2026-03-31 03:00:00", 1]);
      await c.query(LEGACY_CD_INSERT, ["certidao_federal", "CND federal (legado B)", "https://legado.invalid/b.pdf", "livre/b.pdf", null, 1]);
      await c.query(LEGACY_CD_INSERT, ["cartao_cnpj", "Cartão CNPJ (legado)", "https://legado.invalid/c.pdf", "livre/c.pdf", null, 1]);
      const beforeCols = await columns(c);
      const beforeIdx = await indexes(c);
      const cdBefore = await rows(c, "SELECT * FROM company_documents ORDER BY id");

      await migrateWithAdvisoryLock(c);

      const afterCols = await columns(c);
      expect(afterCols.filter((r) => !NEW_TABLES.includes(r.t) && !LATER_0324_TABLES.includes(r.t) && !NEW_COLUMNS.has(`${r.t}.${r.c}`))).toEqual(beforeCols);
      for (const r of afterCols.filter((x) => NEW_COLUMNS.has(`${x.t}.${x.c}`))) {
        expect(r.n === "YES" || r.d !== null, `${r.t}.${r.c} obrigatória sem default`).toBe(true);
      }
      expect((await indexes(c)).filter((r) => !NEW_TABLES.includes(r.t) && !LATER_0324_TABLES.includes(r.t) && !NEW_INDEXES.has(`${r.t}.${r.i}`))).toEqual(beforeIdx);
      const cdAfter = await rows(c, "SELECT * FROM company_documents ORDER BY id");
      expect(cdAfter.map((r) => strip(r, CD_NEW))).toEqual(cdBefore.map((r) => strip(r, [])));
      for (const r of cdAfter) for (const k of CD_NEW) expect(r[k] ?? null, `${r.id}.${k}`).toBeNull(); // sem backfill/reinterpretação
      for (const t of NEW_TABLES) expect(Number((await rows(c, `SELECT COUNT(*) n FROM \`${t}\``))[0].n), t).toBe(0);
      expect(await collectSchemaProblems(c)).toEqual([]);

      // Compatibilidade com o build anterior (rolling deploy): INSERT sem as colunas novas, inclusive outra versão 1 repetida.
      await c.query(LEGACY_CD_INSERT, ["certidao_federal", "CND federal (build anterior)", "https://legado.invalid/d.pdf", "livre/d.pdf", null, 1]);
      expect(Number((await rows(c, "SELECT COUNT(*) n FROM company_documents WHERE type = 'certidao_federal'"))[0].n)).toBe(3);
      // A UNIQUE de versão só incide sobre linhas GOVERNADAS (version_key preenchida pelo upload novo).
      await c.query("UPDATE company_documents SET version_key = 'certidao_federal:2' WHERE id = ?", [cdAfter[0].id]);
      await expect(c.query(`INSERT INTO company_documents (type, name, fileUrl, fileKey, fileName, fileSize, mimeType, version, uploadedBy, version_key)
        VALUES ('certidao_federal', 'x', 'k', 'k2', 'x.pdf', 1, 'application/pdf', 2, 961802, 'certidao_federal:2')`)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });

      const n = await ledgerCount(c);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);
});
