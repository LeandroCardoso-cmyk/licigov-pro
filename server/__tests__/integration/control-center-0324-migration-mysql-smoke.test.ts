/**
 * ADMIN-3 — evidência DIRETA da migration 0324 (`0324_control_center_finance`) contra MySQL REAL, em bancos DEDICADOS e
 * descartáveis (herméticos). Só roda com DATABASE_URL. Pré-estado do upgrade = PREFIXO do journal (idx < 324). Dados sintéticos.
 *
 *  E1  FRESH: banco limpo → cadeia completa (runner canônico sob advisory lock); 4 tabelas novas com dinheiro em BIGINT e as
 *      UNIQUE de integridade (nota ativa por competência, número da nota, número do empenho por contrato, idempotência);
 *      schema sem problemas; ledger completo; replay no-op.
 *  E2  UPGRADE 0323 → 0324 COM DADOS (contrato comercial e empenho LEGADO em `proposal_requests`): a migration não toca
 *      nenhuma tabela existente (estrutura e dados idênticos — inclusive `valorEmpenho` legado, sem presunção de escala);
 *      tabelas novas vazias (sem backfill); o build anterior continua gravando; replay no-op.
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
const IDX = 324;
const JOURNAL: Array<{ idx: number; tag: string }> = JSON.parse(readFileSync(path.join(DRZ, "meta", "_journal.json"), "utf8")).entries;
const NEW_TABLES = ["commercial_commitments", "commercial_commitment_movements", "commercial_invoices", "commercial_receipts"];
/** Tabelas da migration POSTERIOR 0325 (ADMIN-4 — MFA da equipe e medidor de IA): só tabelas novas, nenhuma coluna existente muda. */
const LATER_0325_TABLES = ["platform_user_mfa", "ai_usage_ledger", "platform_security_tickets", "platform_company_profile"]; // + 0326 (ADMIN-6) e 0327 (ADMIN-UX-03): tabelas novas
/** 0326 (ADMIN-6) acrescenta UMA coluna anulável em tabela existente (data do encerramento do contrato comercial). */
/** + 0327 (ADMIN-UX-03): colunas anuláveis novas em `commercial_proposals` (condições e snapshot do emitente). */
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
const CONTRACT_INSERT = `INSERT INTO commercial_contracts (client_id, contract_number, object, total_cents, status, created_by_user_id, idempotency_key, request_hash)
  VALUES (?, ?, 'Contrato sintético', 1200000, 'active', 961803, ?, 'h')`;

describe.skipIf(!DB)("migration 0324 — Control Center financeiro (MySQL real, bancos dedicados)", () => {
  const stamp = Date.now();
  const dbs = { fresh: `a3_0324_fresh_${stamp}`, up: `a3_0324_up_${stamp}` };
  let admin: mysql.Connection;
  let pre = "";

  beforeAll(async () => {
    expect(JOURNAL.find((e) => e.idx === IDX)?.tag).toBe("0324_control_center_finance");
    admin = await mysql.createConnection(DB!);
    for (const d of Object.values(dbs)) await admin.query(`CREATE DATABASE \`${d}\``);
    pre = mkdtempSync(path.join(os.tmpdir(), "a3-pre0324-"));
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

  it("E1 — FRESH: cadeia completa sob lock; tabelas, BIGINT e UNIQUE de integridade; schema válido; ledger estável no replay", async () => {
    const c = await mysql.createConnection(urlFor(dbs.fresh));
    try {
      await migrateWithAdvisoryLock(c);
      const cols = await columns(c);
      for (const t of NEW_TABLES) expect(cols.some((r) => r.t === t), t).toBe(true);
      for (const k of ["commercial_commitments.original_cents", "commercial_commitment_movements.amount_cents", "commercial_invoices.gross_cents",
        "commercial_invoices.net_cents", "commercial_invoices.iss_cents", "commercial_receipts.amount_cents"]) {
        expect(cols.find((r) => `${r.t}.${r.c}` === k)?.ty, k).toBe("bigint");
      }
      const idx = await indexes(c);
      const one = (t: string, i: string) => idx.find((r) => r.t === t && r.i === i);
      expect(one("commercial_invoices", "commercial_invoices_active_competence_key")).toMatchObject({ u: 0, c: "active_competence_key" });
      // Número da NF único só entre notas ATIVAS (chave anulável); o número em si é só indexado.
      expect(one("commercial_invoices", "commercial_invoices_active_number")).toMatchObject({ u: 0, c: "active_invoice_number_key" });
      expect(one("commercial_invoices", "idx_cinv_number")).toMatchObject({ u: 1, c: "invoice_number" });
      expect(one("commercial_invoices", "commercial_invoices_invoice_number")).toBeUndefined();
      expect(one("commercial_commitments", "commercial_commitments_contract_number")).toMatchObject({ u: 0, c: "contract_id,commitment_number" });
      for (const t of NEW_TABLES) expect(one(t, `${t}_idempotency_key`), t).toMatchObject({ u: 0 });
      expect(await collectSchemaProblems(c)).toEqual([]);
      const n = await ledgerCount(c);
      expect(n).toBe(JOURNAL.length);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);

  it("E2 — UPGRADE 0323→0324 com dados: nenhuma tabela existente muda (inclusive empenho legado); novas vazias; build anterior segue gravando", async () => {
    const c = await mysql.createConnection(urlFor(dbs.up));
    try {
      await migrate(drizzle(c), { migrationsFolder: pre });
      await c.query(CONTRACT_INSERT, [961803, `L-${stamp}`, `a3-0324-c1-${stamp}`]);
      // Empenho LEGADO (ADMIN-0.1) em proposal_requests: a 0324 não lê, não migra e não reinterpreta a escala.
      await c.query(`INSERT INTO proposal_requests (orgaoNome, orgaoCnpj, orgaoEndereco, orgaoCidade, orgaoEstado, orgaoCep, responsavelNome,
        responsavelEmail, responsavelTelefone, status, numeroEmpenho, valorEmpenho) VALUES ('Órgão Sintético', '11222333000181', 'Rua 1', 'Cidade', 'PR',
        '00000000', 'Resp', ?, '0000', 'empenho_received', '2025NE0001', 1500)`, [`a3-0324-${stamp}@teste.local`]);
      const beforeCols = await columns(c);
      const beforeIdx = await indexes(c);
      const prBefore = await rows(c, "SELECT * FROM proposal_requests ORDER BY id");
      const ctBefore = await rows(c, "SELECT * FROM commercial_contracts ORDER BY id");

      await migrateWithAdvisoryLock(c);

      expect((await columns(c)).filter((r) => !NEW_TABLES.includes(r.t) && !LATER_0325_TABLES.includes(r.t) && !LATER_0326_COLUMNS.has(`${r.t}.${r.c}`))).toEqual(beforeCols);
      expect((await indexes(c)).filter((r) => !NEW_TABLES.includes(r.t) && !LATER_0325_TABLES.includes(r.t))).toEqual(beforeIdx);
      expect(await rows(c, "SELECT * FROM proposal_requests ORDER BY id")).toEqual(prBefore);
      // 0326 acrescenta `terminated_on` (NULL nas linhas existentes, sem data presumida); o restante da linha não muda.
      const ctAfter = await rows(c, "SELECT * FROM commercial_contracts ORDER BY id");
      expect(ctAfter.every((r) => r.terminated_on === null)).toBe(true);
      expect(ctAfter.map(({ terminated_on: _t, ...rest }) => rest)).toEqual(ctBefore);
      for (const t of NEW_TABLES) expect(Number((await rows(c, `SELECT COUNT(*) n FROM \`${t}\``))[0].n), t).toBe(0);
      expect(await collectSchemaProblems(c)).toEqual([]);

      // Build anterior (rolling deploy): segue gravando nas tabelas que conhece.
      await c.query(CONTRACT_INSERT, [961803, `L2-${stamp}`, `a3-0324-c2-${stamp}`]);
      expect(Number((await rows(c, "SELECT COUNT(*) n FROM commercial_contracts"))[0].n)).toBe(2);
      // A UNIQUE da nota ativa só incide sobre a competência ATIVA (NULL quando cancelada ⇒ refaturamento possível).
      const inv = `INSERT INTO commercial_invoices (client_id, contract_id, commitment_id, competence, invoice_number, issued_on, gross_cents, net_cents,
        status, active_competence_key, active_invoice_number_key, created_by_user_id, idempotency_key, request_hash)
        VALUES (961803, 1, 1, '2026-01', ?, '2026-02-01', 100, 100, ?, ?, ?, 961803, ?, 'h')`;
      await c.query(inv, [`N1-${stamp}`, "cancelled", null, null, `k1-${stamp}`]);
      await c.query(inv, [`N2-${stamp}`, "issued", "1:2026-01", `N2-${stamp}`, `k2-${stamp}`]);
      await expect(c.query(inv, [`N3-${stamp}`, "issued", "1:2026-01", `N3-${stamp}`, `k3-${stamp}`])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
      // Mesmo número de uma nota CANCELADA pode voltar como ativa (correção); dois ativos com o mesmo número, não.
      await c.query(inv, [`N1-${stamp}`, "issued", "1:2026-02", `N1-${stamp}`, `k4-${stamp}`]);
      await expect(c.query(inv, [`N1-${stamp}`, "issued", "1:2026-03", `N1-${stamp}`, `k5-${stamp}`])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });

      const n = await ledgerCount(c);
      await migrateWithAdvisoryLock(c);
      expect(await ledgerCount(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);
});
