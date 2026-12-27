/**
 * ADMIN-UX-03 — evidência DIRETA da migration 0327 (`0327_control_center_company_identity_ai_cost`) contra MySQL REAL, em
 * bancos DEDICADOS e descartáveis (herméticos). Só roda com DATABASE_URL. Pré-estado do upgrade = PREFIXO do journal
 * (idx < 327). Dados sintéticos.
 *
 *  E1  FRESH: banco limpo → cadeia completa (runner canônico sob advisory lock); tabela nova `platform_company_profile`
 *      (linha única por PK); colunas novas anuláveis no medidor de IA e na proposta; schema sem problemas; replay no-op.
 *  E2  UPGRADE 0326 → 0327 COM DADOS (proposta enviada e linhas do medidor): nenhuma coluna existente muda; linhas antigas
 *      ficam com as colunas novas NULL (sem backfill; proposta antiga sem identidade do fornecedor); tabela nova VAZIA
 *      (nenhum dado empresarial presumido); o build anterior continua gravando proposta e medidor; replay no-op.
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
import { EXCEPT_LATER_COLUMNS, EXCEPT_LATER_INDEXES, LATER_AI_USAGE_COLUMNS } from "../helpers/laterMigrations";

const DB = process.env.DATABASE_URL;
const DRZ = path.join(process.cwd(), "drizzle");
const IDX = 327;
const JOURNAL: Array<{ idx: number; tag: string }> = JSON.parse(readFileSync(path.join(DRZ, "meta", "_journal.json"), "utf8")).entries;
const NEW_TABLES = ["platform_company_profile"];
const NEW_COLUMNS = new Set([
  "ai_usage_ledger.reasoning_tokens", "ai_usage_ledger.cached_input_tokens",
  "commercial_proposals.conditions_json", "commercial_proposals.issuer_snapshot_json", "commercial_proposals.issuer_snapshot_sha256",
]);
const LATER_COLUMNS = new Set(["institutional_template_bindings.scope_nature", "institutional_template_bindings.active_scope_key"]);
const urlFor = (dbName: string): string => { const u = new URL(DB!); u.pathname = `/${dbName}`; return u.toString(); };
type Row = mysql.RowDataPacket;
const rows = async (c: mysql.Connection, sql: string, a: unknown[] = []) => (await c.query<Row[]>(sql, a))[0];
const columns = async (c: mysql.Connection) => rows(c, `SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_TYPE ty, IS_NULLABLE n, COLUMN_DEFAULT d, EXTRA e
  FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE()${EXCEPT_LATER_COLUMNS} ORDER BY TABLE_NAME, ORDINAL_POSITION`);
const indexes = async (c: mysql.Connection) => rows(c, `SELECT TABLE_NAME t, INDEX_NAME i, NON_UNIQUE u, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) c
  FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE()${EXCEPT_LATER_INDEXES} GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE ORDER BY TABLE_NAME, INDEX_NAME`);
const ledgerCount = async (c: mysql.Connection) => Number((await rows(c, "SELECT COUNT(*) n FROM __drizzle_migrations"))[0].n);
const USER_INSERT = "INSERT INTO users (openId, name, email, role, passwordHash) VALUES (?, 'Sintético', ?, 'admin', '$2b$10$sintetico')";

/** Proposta e uso de IA sintéticos (colunas que o build ANTERIOR conhece). */
async function insertProposal(c: mysql.Connection, clientId: number, userId: number, seq: number, status: string): Promise<number> {
  const [r] = await c.query<mysql.ResultSetHeader>(
    `INSERT INTO commercial_proposals (client_id, sequence_no, title, amount_cents, billing_period, status, created_by_user_id, idempotency_key, request_hash)
     VALUES (?, ?, 'Proposta sintética', 150050, 'monthly', ?, ?, ?, ?)`,
    [clientId, seq, status, userId, `idem-aux03-${clientId}-${seq}`, "c".repeat(64)],
  );
  return r.insertId;
}
async function insertUsage(c: mysql.Connection, corr: string, cost: number | null): Promise<void> {
  await c.query(
    `INSERT INTO ai_usage_ledger (source, provider, model, usage_reported, input_tokens, output_tokens, cost_micro_usd, price_version, correlation_id)
     VALUES ('ai_task', 'gemini', 'gemini-3.8-flash', 1, 1000, 1000, ?, ?, ?)`,
    [cost, cost === null ? null : "2026-12-07.v1", corr],
  );
}

describe.skipIf(!DB)("migration 0327 — identidade do fornecedor e dimensões de custo de IA (MySQL real, bancos dedicados)", () => {
  const stamp = Date.now();
  const dbs = { fresh: `aux03_0327_fresh_${stamp}`, up: `aux03_0327_up_${stamp}` };
  let admin: mysql.Connection;
  let pre = "";

  beforeAll(async () => {
    expect(JOURNAL.find((e) => e.idx === IDX)?.tag).toBe("0327_control_center_company_identity_ai_cost");
    admin = await mysql.createConnection(DB!);
    for (const d of Object.values(dbs)) await admin.query(`CREATE DATABASE \`${d}\``);
    pre = mkdtempSync(path.join(os.tmpdir(), "aux03-pre0327-"));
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

  it("E1 — FRESH: cadeia completa sob lock; tabela de linha única e colunas novas anuláveis; schema válido; ledger estável no replay", async () => {
    const c = await mysql.createConnection(urlFor(dbs.fresh));
    try {
      await migrateWithAdvisoryLock(c);
      const cols = await columns(c);
      const col = (k: string) => cols.find((r) => `${r.t}.${r.c}` === k);
      expect(col("platform_company_profile.id")).toMatchObject({ ty: "int", n: "NO", e: "" }); // sem autoincremento: linha única id = 1
      expect(col("platform_company_profile.legal_name")).toMatchObject({ ty: "varchar(200)", n: "NO" });
      expect(col("platform_company_profile.cnpj")).toMatchObject({ ty: "varchar(14)", n: "NO" });
      expect(col("platform_company_profile.row_version")).toMatchObject({ n: "NO", d: "0" });
      expect(col("platform_company_profile.logo_sha256")).toMatchObject({ ty: "varchar(64)", n: "YES" });
      for (const k of Array.from(NEW_COLUMNS)) expect(col(k), k).toMatchObject({ n: "YES", d: null });
      const idx = await indexes(c);
      expect(idx.find((r) => r.t === "platform_company_profile" && r.i === "PRIMARY")).toMatchObject({ u: 0, c: "id" });
      expect(await collectSchemaProblems(c)).toEqual([]);
      const n = await ledgerCount(c);
      expect(n).toBe(JOURNAL.length);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);

  it("E2 — UPGRADE 0326→0327 com dados: colunas existentes intactas; nada preenchido retroativamente; tabela nova vazia; build anterior segue gravando", async () => {
    const c = await mysql.createConnection(urlFor(dbs.up));
    try {
      await migrate(drizzle(c), { migrationsFolder: pre });
      await c.query(USER_INSERT, [`aux03-0327-u1-${stamp}`, `aux03-0327-u1-${stamp}@teste.local`]);
      const [u1] = await rows(c, "SELECT id FROM users WHERE openId = ?", [`aux03-0327-u1-${stamp}`]);
      const [cl] = await c.query<mysql.ResultSetHeader>(
        "INSERT INTO commercial_clients (legal_name, commercial_status, created_by_user_id) VALUES ('Cliente Sintético ADMIN-UX-03', 'prospect', ?)", [u1.id],
      );
      const sentId = await insertProposal(c, cl.insertId, u1.id, 1, "sent");
      await insertUsage(c, `aux03-0327-${stamp}-priced`, 5300);
      await insertUsage(c, `aux03-0327-${stamp}-unpriced`, null);
      const beforeCols = await columns(c);
      const beforeIdx = await indexes(c);
      const proposalsBefore = await rows(c, "SELECT * FROM commercial_proposals ORDER BY id");
      const usageBefore = await rows(c, "SELECT * FROM ai_usage_ledger ORDER BY id");

      await migrateWithAdvisoryLock(c);

      // Colunas de migrations POSTERIORES (0328 — natureza do objeto no binding: coluna nova + a chave gerada ampliada) ficam fora.
      const later = (r: Row) => LATER_COLUMNS.has(`${r.t}.${r.c}`);
      expect((await columns(c)).filter((r) => !NEW_TABLES.includes(r.t) && !NEW_COLUMNS.has(`${r.t}.${r.c}`) && !later(r))).toEqual(beforeCols.filter((r) => !later(r)));
      expect((await indexes(c)).filter((r) => !NEW_TABLES.includes(r.t))).toEqual(beforeIdx);
      const strip = (r: Row, keys: string[]) => Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k)));
      const proposalsAfter = await rows(c, "SELECT * FROM commercial_proposals ORDER BY id");
      expect(proposalsAfter.map((r) => strip(r, ["conditions_json", "issuer_snapshot_json", "issuer_snapshot_sha256"]))).toEqual(proposalsBefore);
      // Proposta antiga: sem identidade do fornecedor e sem condições (lacuna explícita; nunca preenchida com dados atuais).
      expect(proposalsAfter.find((r) => r.id === sentId)).toMatchObject({ conditions_json: null, issuer_snapshot_json: null, issuer_snapshot_sha256: null });
      const usageAfter = await rows(c, "SELECT * FROM ai_usage_ledger ORDER BY id");
      expect(usageAfter.map((r) => strip(r, ["reasoning_tokens", "cached_input_tokens", ...LATER_AI_USAGE_COLUMNS]))).toEqual(usageBefore);
      for (const r of usageAfter) for (const k of LATER_AI_USAGE_COLUMNS) expect(r[k], k).toBeNull(); // sem preenchimento retroativo
      for (const r of usageAfter) expect([r.reasoning_tokens, r.cached_input_tokens]).toEqual([null, null]);
      expect(Number((await rows(c, "SELECT COUNT(*) n FROM platform_company_profile"))[0].n)).toBe(0);
      expect(await collectSchemaProblems(c)).toEqual([]);

      // Build anterior (rolling deploy): segue gravando proposta e medidor sem conhecer as colunas novas.
      await insertProposal(c, cl.insertId, u1.id, 2, "draft");
      await insertUsage(c, `aux03-0327-${stamp}-old-build`, 10);
      // Linha única: um segundo cadastro com o mesmo id é recusado.
      const profile = "INSERT INTO platform_company_profile (id, legal_name, cnpj) VALUES (1, 'Empresa Sintética', '11222333000181')";
      await c.query(profile);
      await expect(c.query(profile)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });

      const n = await ledgerCount(c);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);
});
