/** EXP-V21 — 0330 a 0333 em MySQL real: estrutura igual ao schema declarado, reaplicação sem efeito e linhas antigas do medidor preservadas. */
import { readFileSync } from "node:fs";
import { getTableConfig } from "drizzle-orm/mysql-core";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../../../drizzle/schema";

const url = process.env.DATABASE_URL;
const TABLES = [
  schema.mcpOrgAppPoliciesTable, schema.mcpOrgPoliciesTable, schema.mcpConnectionsTable, schema.mcpAuthorizationCodesTable, schema.mcpTokensTable, schema.mcpAccessLogTable,
  schema.platformExpensesTable, schema.platformFxPremisesTable, schema.aiUsageLedgerTable,
  schema.judgmentWorkspaces, schema.judgmentDocuments, schema.judgmentDocumentPages, schema.judgmentRecords,
];

describe.skipIf(!url)("Smoke MySQL real — migrations 0330 a 0333", () => {
  let c: mysql.Connection;
  beforeAll(async () => { c = await mysql.createConnection(url!); });
  afterAll(async () => { await c.query("DELETE FROM ai_usage_ledger WHERE source = 'exp-v21-smoke'"); await c.end(); });
  const shape = async (): Promise<unknown> => (await c.query("SELECT TABLE_NAME t, COLUMN_NAME n, COLUMN_TYPE y, IS_NULLABLE u FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() ORDER BY 1, ORDINAL_POSITION"))[0];

  it("tabelas, colunas, tipos, nulidade, unicidade e composição dos índices batem com o schema declarado", async () => {
    for (const t of TABLES) {
      const cfg = getTableConfig(t);
      const [cols] = await c.query<mysql.RowDataPacket[]>("SELECT COLUMN_NAME n, COLUMN_TYPE y, IS_NULLABLE u FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [cfg.name]);
      expect(Object.fromEntries(cols.map((x) => [x.n, x.u === "YES"])), cfg.name).toEqual(Object.fromEntries(cfg.columns.map((x) => [x.name, !x.notNull && !x.primary])));
      expect(Object.fromEntries(cols.map((x) => [x.n, x.y])), `${cfg.name}: tipos`).toEqual(Object.fromEntries(cfg.columns.map((x) => [x.name, x.getSQLType() === "boolean" ? "tinyint(1)" : x.getSQLType()])));
      const [idx] = await c.query<mysql.RowDataPacket[]>(
        "SELECT INDEX_NAME n, MAX(NON_UNIQUE) nu, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) cs FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? GROUP BY INDEX_NAME", [cfg.name]);
      const names = (list: readonly unknown[]) => list.map((x) => (x as { name: string }).name).join(",");
      const declared = [
        ...cfg.indexes.map((i) => [i.config.name, i.config.unique ? 0 : 1, names(i.config.columns)]),
        ...cfg.uniqueConstraints.map((u) => [u.name, 0, names(u.columns)]),
      ];
      expect(idx.map((x) => [x.n, Number(x.nu), x.cs]), `${cfg.name}: índices`).toEqual(expect.arrayContaining(declared));
    }
  });

  it("reaplicar não muda a estrutura nem as linhas; chave de execução repetida é recusada e NULL não conflita", async () => {
    const add = (key: string | null) => c.query("INSERT INTO ai_usage_ledger (source, execution_key) VALUES ('exp-v21-smoke', ?)", [key]);
    await add(null); await add(null); await add("exp-v21-smoke-1");
    await expect(add("exp-v21-smoke-1")).rejects.toThrow(/Duplicate/);
    const before = await shape();
    for (const tag of ["0330_mcp_gateway", "0331_platform_expenses_ai_attribution", "0332_judgment_central", "0333_mcp_app_policies"]) {
      for (const sql of readFileSync(`drizzle/${tag}.sql`, "utf8").split("--> statement-breakpoint")) await c.query(sql);
    }
    expect(await shape()).toEqual(before);
    const [[row]] = await c.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM ai_usage_ledger WHERE source = 'exp-v21-smoke'");
    expect(row!.n).toBe(3);
  });

  it("0333 sobre dados anteriores: não habilita aplicativo, não altera política nem conexão existente", async () => {
    const name = `licigov_mcp0333_${Date.now().toString(36)}`;
    const apply = async (tag: string) => { for (const sql of readFileSync(`drizzle/${tag}.sql`, "utf8").split("--> statement-breakpoint")) await c.query(sql); };
    const [[{ original }]] = await c.query<mysql.RowDataPacket[]>("SELECT DATABASE() original") as unknown as [[{ original: string }]];
    await c.query(`CREATE DATABASE \`${name}\``);
    try {
      await c.query(`USE \`${name}\``);
      await apply("0330_mcp_gateway");
      await c.query("INSERT INTO mcp_org_policies (organization_id, enabled, write_enabled, row_version, updated_by_user_id) VALUES (998441, 1, 1, 3, 1), (998442, 1, 0, 1, 1)");
      for (const [id, client] of [["legado-claude", "https://claude.ai/oauth/mcp-oauth-client-metadata"], ["legado-chatgpt", "https://chatgpt.com/oauth/client.json"]]) {
        await c.query("INSERT INTO mcp_connections (id, organization_id, user_id, client_id, client_name, scopes, resource, token_version, status, expires_at) VALUES (?, 998441, 1, ?, 'x', '[\"processos:ler\"]', 'r', 0, 'active', '2027-03-01')", [id, client]);
      }
      const read = async () => [(await c.query("SELECT * FROM mcp_org_policies ORDER BY 1"))[0], (await c.query("SELECT id, organization_id, user_id, client_id, scopes, status, expires_at, revoked_at FROM mcp_connections ORDER BY 1"))[0]];
      const before = await read();
      await apply("0333_mcp_app_policies");
      await apply("0333_mcp_app_policies");
      expect(await read()).toEqual(before);
      expect((await c.query("SELECT * FROM mcp_org_app_policies"))[0]).toEqual([]);
      expect((await c.query("SELECT DISTINCT grant_key FROM mcp_connections"))[0]).toEqual([{ grant_key: null }]);
    } finally {
      await c.query(`USE \`${original}\``);
      await c.query(`DROP DATABASE \`${name}\``);
    }
  });
});
