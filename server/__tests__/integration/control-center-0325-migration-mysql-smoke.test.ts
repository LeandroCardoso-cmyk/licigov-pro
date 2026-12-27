/**
 * ADMIN-4 — evidência DIRETA da migration 0325 (`0325_control_center_security_insights`) contra MySQL REAL, em bancos
 * DEDICADOS e descartáveis (herméticos). Só roda com DATABASE_URL. Pré-estado do upgrade = PREFIXO do journal (idx < 325).
 * Dados sintéticos.
 *
 *  E1  FRESH: banco limpo → cadeia completa (runner canônico sob advisory lock); 2 tabelas novas (MFA da equipe com UNIQUE
 *      por usuário; medidor de IA com custo em BIGINT de micro-dólares e índices por data/organização); schema sem
 *      problemas; ledger completo; replay no-op.
 *  E2  UPGRADE 0324 → 0325 COM DADOS (usuário admin com senha, uso de IA no legado `ai_usage_tracking`): nenhuma tabela
 *      existente muda (estrutura e dados idênticos — o legado não é migrado nem reinterpretado); tabelas novas VAZIAS
 *      (ninguém nasce com MFA ⇒ login inalterado); o build anterior continua gravando; replay no-op.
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
const IDX = 325;
const JOURNAL: Array<{ idx: number; tag: string }> = JSON.parse(readFileSync(path.join(DRZ, "meta", "_journal.json"), "utf8")).entries;
const NEW_TABLES = ["platform_user_mfa", "ai_usage_ledger"];
/** Posterior 0326 (ADMIN-6): tabela nova de tíquetes + 1 coluna anulável em `commercial_contracts`. */
/** + 0327 (ADMIN-UX-03): tabela nova do cadastro da empresa e colunas anuláveis em `commercial_proposals` (a do ledger é tabela NOVA aqui). */
const LATER_0326_TABLES = ["platform_security_tickets", "platform_company_profile"];
const LATER_0326_COLUMNS = new Set(["commercial_contracts.terminated_on", "commercial_proposals.conditions_json", "commercial_proposals.issuer_snapshot_json", "commercial_proposals.issuer_snapshot_sha256"]);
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

describe.skipIf(!DB)("migration 0325 — Control Center segurança e medidor de IA (MySQL real, bancos dedicados)", () => {
  const stamp = Date.now();
  const dbs = { fresh: `a4_0325_fresh_${stamp}`, up: `a4_0325_up_${stamp}` };
  let admin: mysql.Connection;
  let pre = "";

  beforeAll(async () => {
    expect(JOURNAL.find((e) => e.idx === IDX)?.tag).toBe("0325_control_center_security_insights");
    admin = await mysql.createConnection(DB!);
    for (const d of Object.values(dbs)) await admin.query(`CREATE DATABASE \`${d}\``);
    pre = mkdtempSync(path.join(os.tmpdir(), "a4-pre0325-"));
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

  it("E1 — FRESH: cadeia completa sob lock; tabelas, tipos e UNIQUE; schema válido; ledger estável no replay", async () => {
    const c = await mysql.createConnection(urlFor(dbs.fresh));
    try {
      await migrateWithAdvisoryLock(c);
      const cols = await columns(c);
      for (const t of NEW_TABLES) expect(cols.some((r) => r.t === t), t).toBe(true);
      const col = (k: string) => cols.find((r) => `${r.t}.${r.c}` === k);
      expect(col("ai_usage_ledger.cost_micro_usd")).toMatchObject({ ty: "bigint", n: "YES" });
      expect(col("ai_usage_ledger.organization_id")).toMatchObject({ n: "YES" }); // chamada de sistema sem tenant
      expect(col("platform_user_mfa.secret_ciphertext")).toMatchObject({ n: "NO" });
      expect(col("platform_user_mfa.recovery_codes")).toMatchObject({ ty: "json", n: "NO" });
      const idx = await indexes(c);
      const one = (t: string, i: string) => idx.find((r) => r.t === t && r.i === i);
      expect(one("platform_user_mfa", "platform_user_mfa_user")).toMatchObject({ u: 0, c: "user_id" });
      expect(one("ai_usage_ledger", "idx_aul_created")).toMatchObject({ u: 1, c: "created_at" });
      expect(one("ai_usage_ledger", "idx_aul_org_created")).toMatchObject({ u: 1, c: "organization_id,created_at" });
      expect(await collectSchemaProblems(c)).toEqual([]);
      const n = await ledgerCount(c);
      expect(n).toBe(JOURNAL.length);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);

  it("E2 — UPGRADE 0324→0325 com dados: nenhuma tabela existente muda (inclusive o legado de IA); novas vazias; build anterior segue gravando", async () => {
    const c = await mysql.createConnection(urlFor(dbs.up));
    try {
      await migrate(drizzle(c), { migrationsFolder: pre });
      await c.query(USER_INSERT, [`a4-0325-u1-${stamp}`, `a4-0325-u1-${stamp}@teste.local`]);
      const legacyAi = (await rows(c, "SELECT COUNT(*) n FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_usage_tracking'"))[0].n;
      const beforeCols = await columns(c);
      const beforeIdx = await indexes(c);
      const usersBefore = await rows(c, "SELECT * FROM users ORDER BY id");

      await migrateWithAdvisoryLock(c);

      expect((await columns(c)).filter((r) => !NEW_TABLES.includes(r.t) && !LATER_0326_TABLES.includes(r.t) && !LATER_0326_COLUMNS.has(`${r.t}.${r.c}`))).toEqual(beforeCols);
      expect((await indexes(c)).filter((r) => !NEW_TABLES.includes(r.t) && !LATER_0326_TABLES.includes(r.t))).toEqual(beforeIdx);
      expect(await rows(c, "SELECT * FROM users ORDER BY id")).toEqual(usersBefore);
      expect((await rows(c, "SELECT COUNT(*) n FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_usage_tracking'"))[0].n).toBe(legacyAi);
      for (const t of NEW_TABLES) expect(Number((await rows(c, `SELECT COUNT(*) n FROM \`${t}\``))[0].n), t).toBe(0); // ninguém nasce com MFA
      expect(await collectSchemaProblems(c)).toEqual([]);

      // Build anterior (rolling deploy): segue gravando nas tabelas que conhece.
      await c.query(USER_INSERT, [`a4-0325-u2-${stamp}`, `a4-0325-u2-${stamp}@teste.local`]);
      const [u1] = await rows(c, "SELECT id FROM users WHERE openId = ?", [`a4-0325-u1-${stamp}`]);
      // Um cadastro de MFA por usuário (UNIQUE): o segundo é recusado.
      const mfa = "INSERT INTO platform_user_mfa (user_id, status, secret_ciphertext, recovery_codes) VALUES (?, 'pending', 'v1.a.b.c', JSON_ARRAY())";
      await c.query(mfa, [u1.id]);
      await expect(c.query(mfa, [u1.id])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
      await c.query("INSERT INTO ai_usage_ledger (source, provider, model, usage_reported, input_tokens, output_tokens, cost_micro_usd) VALUES ('ai_task', 'gemini', 'gemini-2.5-flash', 1, 1000, 2000, 5300)");
      expect(Number((await rows(c, "SELECT cost_micro_usd v FROM ai_usage_ledger"))[0].v)).toBe(5300);

      const n = await ledgerCount(c);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);
});
