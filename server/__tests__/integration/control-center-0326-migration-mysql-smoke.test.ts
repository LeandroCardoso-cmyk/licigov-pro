/**
 * ADMIN-6 — evidência DIRETA da migration 0326 (`0326_control_center_security_tickets`) contra MySQL REAL, em bancos
 * DEDICADOS e descartáveis (herméticos). Só roda com DATABASE_URL. Pré-estado do upgrade = PREFIXO do journal (idx < 326).
 * Dados sintéticos.
 *
 *  E1  FRESH: banco limpo → cadeia completa (runner canônico sob advisory lock); tabela nova de tíquetes com hash UNIQUE e
 *      índice por conta/finalidade; coluna nova anulável `commercial_contracts.terminated_on`; schema sem problemas;
 *      ledger completo; replay no-op.
 *  E2  UPGRADE 0325 → 0326 COM DADOS (cliente e contrato comercial encerrado, usuário admin): nenhuma coluna existente muda;
 *      contratos existentes ficam com `terminated_on` NULL (sem reconciliação automática); tabela nova VAZIA (nenhum desafio
 *      ou autorização nasce pronto); o build anterior continua gravando contratos; tíquete duplicado é recusado; replay no-op.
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
const IDX = 326;
const JOURNAL: Array<{ idx: number; tag: string }> = JSON.parse(readFileSync(path.join(DRZ, "meta", "_journal.json"), "utf8")).entries;
const NEW_TABLES = ["platform_security_tickets"];
const NEW_COLUMNS = new Set(["commercial_contracts.terminated_on"]);
/** Posterior 0327 (ADMIN-UX-03): tabela nova + colunas anuláveis em `commercial_proposals` e `ai_usage_ledger`. */
const LATER_0327_TABLES = ["platform_company_profile"];
const LATER_0327_COLUMNS = new Set(["commercial_proposals.conditions_json", "commercial_proposals.issuer_snapshot_json", "commercial_proposals.issuer_snapshot_sha256", "ai_usage_ledger.reasoning_tokens", "ai_usage_ledger.cached_input_tokens"]);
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
const USER_INSERT = "INSERT INTO users (openId, name, email, role, passwordHash) VALUES (?, 'Sintético', ?, 'admin', '$2b$10$sintetico')";

/** Contrato comercial sintético (colunas que o build ANTERIOR conhece). */
async function insertContract(c: mysql.Connection, clientId: number, userId: number, n: string, status: string): Promise<number> {
  const [r] = await c.query<mysql.ResultSetHeader>(
    `INSERT INTO commercial_contracts (client_id, contract_number, object, starts_on, ends_on, total_cents, status, created_by_user_id, idempotency_key, request_hash)
     VALUES (?, ?, 'Licenciamento sintético', '2026-01-01', '2026-12-31', 100000, ?, ?, ?, ?)`,
    [clientId, n, status, userId, `idem-${n}`, "b".repeat(64)],
  );
  return r.insertId;
}

describe.skipIf(!DB)("migration 0326 — Control Center tíquetes de segurança e encerramento do contrato (MySQL real, bancos dedicados)", () => {
  const stamp = Date.now();
  const dbs = { fresh: `a6_0326_fresh_${stamp}`, up: `a6_0326_up_${stamp}` };
  let admin: mysql.Connection;
  let pre = "";

  beforeAll(async () => {
    expect(JOURNAL.find((e) => e.idx === IDX)?.tag).toBe("0326_control_center_security_tickets");
    admin = await mysql.createConnection(DB!);
    for (const d of Object.values(dbs)) await admin.query(`CREATE DATABASE \`${d}\``);
    pre = mkdtempSync(path.join(os.tmpdir(), "a6-pre0326-"));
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

  it("E1 — FRESH: cadeia completa sob lock; tabela, UNIQUE, índice e coluna nova; schema válido; ledger estável no replay", async () => {
    const c = await mysql.createConnection(urlFor(dbs.fresh));
    try {
      await migrateWithAdvisoryLock(c);
      const cols = await columns(c);
      const col = (k: string) => cols.find((r) => `${r.t}.${r.c}` === k);
      expect(col("platform_security_tickets.ticket_hash")).toMatchObject({ ty: "varchar(64)", n: "NO" });
      expect(col("platform_security_tickets.token_version")).toMatchObject({ n: "NO" });
      expect(col("platform_security_tickets.attempts")).toMatchObject({ n: "NO", d: "0" });
      expect(col("platform_security_tickets.expires_at")).toMatchObject({ ty: "datetime(3)", n: "NO" });
      expect(col("commercial_contracts.terminated_on")).toMatchObject({ ty: "varchar(10)", n: "YES", d: null });
      const idx = await indexes(c);
      const one = (t: string, i: string) => idx.find((r) => r.t === t && r.i === i);
      expect(one("platform_security_tickets", "platform_security_tickets_hash")).toMatchObject({ u: 0, c: "ticket_hash" });
      expect(one("platform_security_tickets", "idx_pst_user_purpose_created")).toMatchObject({ u: 1, c: "user_id,purpose,created_at" });
      expect(await collectSchemaProblems(c)).toEqual([]);
      const n = await ledgerCount(c);
      expect(n).toBe(JOURNAL.length);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);

  it("E2 — UPGRADE 0325→0326 com dados: colunas existentes intactas; contratos antigos sem data inventada; tabela nova vazia; build anterior segue gravando", async () => {
    const c = await mysql.createConnection(urlFor(dbs.up));
    try {
      await migrate(drizzle(c), { migrationsFolder: pre });
      await c.query(USER_INSERT, [`a6-0326-u1-${stamp}`, `a6-0326-u1-${stamp}@teste.local`]);
      const [u1] = await rows(c, "SELECT id FROM users WHERE openId = ?", [`a6-0326-u1-${stamp}`]);
      const [cl] = await c.query<mysql.ResultSetHeader>(
        "INSERT INTO commercial_clients (legal_name, commercial_status, created_by_user_id) VALUES ('Cliente Sintético ADMIN-6', 'active', ?)", [u1.id],
      );
      const terminatedId = await insertContract(c, cl.insertId, u1.id, `A6-0326-${stamp}-1`, "terminated");
      const beforeCols = await columns(c);
      const beforeIdx = await indexes(c);
      const contractsBefore = await rows(c, "SELECT * FROM commercial_contracts ORDER BY id");

      await migrateWithAdvisoryLock(c);

      expect((await columns(c)).filter((r) => !NEW_TABLES.includes(r.t) && !LATER_0327_TABLES.includes(r.t) && !NEW_COLUMNS.has(`${r.t}.${r.c}`) && !LATER_0327_COLUMNS.has(`${r.t}.${r.c}`))).toEqual(beforeCols);
      expect((await indexes(c)).filter((r) => !NEW_TABLES.includes(r.t) && !LATER_0327_TABLES.includes(r.t))).toEqual(beforeIdx);
      // Linhas existentes preservadas; a data de encerramento NÃO é presumida para contratos antigos.
      const after = await rows(c, "SELECT * FROM commercial_contracts ORDER BY id");
      expect(after.map(({ terminated_on: _t, ...rest }) => rest)).toEqual(contractsBefore);
      expect(after.find((r) => r.id === terminatedId)?.terminated_on).toBeNull();
      for (const t of NEW_TABLES) expect(Number((await rows(c, `SELECT COUNT(*) n FROM \`${t}\``))[0].n), t).toBe(0);
      expect(await collectSchemaProblems(c)).toEqual([]);

      // Build anterior (rolling deploy): segue gravando contratos sem conhecer a coluna nova.
      await insertContract(c, cl.insertId, u1.id, `A6-0326-${stamp}-2`, "active");
      // Tíquete: hash único (o mesmo desafio não pode existir duas vezes).
      const ticket = "INSERT INTO platform_security_tickets (ticket_hash, purpose, user_id, token_version, expires_at) VALUES (?, 'mfa_login', ?, 0, NOW(3) + INTERVAL 5 MINUTE)";
      await c.query(ticket, ["a".repeat(64), u1.id]);
      await expect(c.query(ticket, ["a".repeat(64), u1.id])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });

      const n = await ledgerCount(c);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);
});
