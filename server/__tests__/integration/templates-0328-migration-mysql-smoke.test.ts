/**
 * OPERATIONAL-CLOSURE-01 (Frente A) — migration 0328 (dimensão NATUREZA DO OBJETO no escopo do binding) contra MySQL REAL, em bancos
 * DEDICADOS (herméticos). Só roda com DATABASE_URL. Pré-estado do upgrade = PREFIXO do journal (idx < 328).
 *
 *  N0  a 0328 está no journal (idx 328, depois da 0327); SQL aditivo, só na tabela de bindings, guardado por INFORMATION_SCHEMA, sem FK
 *  N1  FRESH: cadeia completa; coluna `scope_nature`, chave gerada ampliada (420, binária), UNIQUE de mesmo nome; schema válido; rerun no-op
 *  N2  UPGRADE 0327→0328 com dados: chaves de TODOS os bindings existentes BYTE A BYTE iguais; demais tabelas idênticas; o build anterior
 *      (que não conhece a coluna) segue gravando e respeitando a unicidade; reaplicação manual = no-op
 *  N3  ESTADO PARCIAL: só a coluna / sem o UNIQUE ⇒ a reaplicação converge
 *  N4  COEXISTÊNCIA: os 3 modelos de contrato (bens/serviços/obras) no MESMO escopo coexistem; mesma natureza ⇒ conflito; injetividade
 *  N5  UNICIDADE CONTÍNUA (CONTRACTUAL-CLOSURE-01): o upgrade é UM ALTER atômico (ALGORITHM=COPY, LOCK=SHARED); escritas concorrentes
 *      da aplicação durante a migration nunca produzem chave ativa duplicada (esperam o ALTER e esbarram no UNIQUE)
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
import { checkForeignKeyContract } from "../../db/schemaForeignKeyGuard";
import { EXCEPT_LATER_COLUMNS, EXCEPT_LATER_INDEXES } from "../helpers/laterMigrations";

const DB = process.env.DATABASE_URL;
const DRZ = path.join(process.cwd(), "drizzle");
const TAG = "0328_institutional_template_scope_nature";
const IDX = 328;
const T = "institutional_template_bindings";
const JOURNAL: Array<{ idx: number; tag: string; when: number }> = JSON.parse(readFileSync(path.join(DRZ, "meta", "_journal.json"), "utf8")).entries;
const FROM_COUNT = JOURNAL.filter((e) => e.idx >= IDX).length;
const STATEMENTS = readFileSync(path.join(DRZ, `${TAG}.sql`), "utf8").split("--> statement-breakpoint")
  .map((x) => x.replace(/^\s*--.*$/gm, "").trim()).filter(Boolean);

const urlFor = (dbName: string): string => { const u = new URL(DB!); u.pathname = `/${dbName}`; return u.toString(); };
type Row = mysql.RowDataPacket;
const rows = async (c: mysql.Connection, sql: string, a: unknown[] = []) => (await c.query<Row[]>(sql, a))[0];
const ledger = async (c: mysql.Connection) => Number((await rows(c, "SELECT COUNT(*) n FROM __drizzle_migrations"))[0].n);
const sqlCode = async (p: Promise<unknown>) => { try { await p; return "NO_ERROR"; } catch (e) { return (e as { code?: string }).code ?? "UNKNOWN"; } };
/** Estrutura (colunas + índices + FKs) de TODAS as tabelas, exceto a de bindings (a única que a 0328 toca). */
async function othersSignature(c: mysql.Connection): Promise<string> {
  const cols = await rows(c, `SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_TYPE ty, IS_NULLABLE n, COLUMN_DEFAULT d, COLLATION_NAME k, EXTRA e, GENERATION_EXPRESSION g
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME <> ?${EXCEPT_LATER_COLUMNS} ORDER BY TABLE_NAME, ORDINAL_POSITION`, [T]);
  const idx = await rows(c, `SELECT TABLE_NAME t, INDEX_NAME i, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) c, MIN(NON_UNIQUE) nu FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME <> ?${EXCEPT_LATER_INDEXES} GROUP BY TABLE_NAME, INDEX_NAME ORDER BY TABLE_NAME, INDEX_NAME`, [T]);
  const fks = await rows(c, `SELECT TABLE_NAME t, CONSTRAINT_NAME n, REFERENCED_TABLE_NAME r, DELETE_RULE d, UPDATE_RULE u FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() ORDER BY TABLE_NAME, CONSTRAINT_NAME`);
  return JSON.stringify([cols, idx, fks]);
}
const keys = async (c: mysql.Connection) => JSON.stringify(await rows(c, `SELECT id, active, active_scope_key k FROM ${T} ORDER BY id`));

const H = "h".repeat(64);
async function seedParents(c: mysql.Connection, org: number, tag: string) {
  await c.query(`INSERT INTO institutional_template_identities (id, organization_id, document_kind, slug, created_by_user_id, created_at_iso) VALUES (?, ?, 'contrato', ?, 1, '2026-10-01T00:00:00Z')`, [`ti-${tag}`, org, `s-${tag}`]);
  await c.query(`INSERT INTO institutional_template_revisions (id, organization_id, identity_id, revision, status, ast_json, variable_catalog_version, semantic_hash, hash_version, source_format)
    VALUES (?, ?, ?, 1, 'DRAFT', '{}', 'cat/1', ?, 'tpl-hash/1', 'NATIVE')`, [`tr-${tag}`, org, `ti-${tag}`, H]);
}
/** Binding gravado pelo build ANTERIOR (não conhece `scope_nature`). */
const bindOld = (c: mysql.Connection, id: string, org: number, tag: string, s: { m?: string; f?: string; p?: string; r?: string; k?: string; active?: number }) => c.query(
  `INSERT INTO ${T} (id, organization_id, document_kind, scope_modality, scope_form, scope_platform, scope_regime, scope_criterion, identity_id, pinned_revision_id, active, effective_from_iso)
   VALUES (?, ?, 'contrato', ?, ?, ?, ?, ?, ?, ?, ?, '2026-10-01T00:00:00Z')`, [id, org, s.m ?? "", s.f ?? "", s.p ?? "", s.r ?? "", s.k ?? "", `ti-${tag}`, `tr-${tag}`, s.active ?? 1]);
const bindNature = (c: mysql.Connection, id: string, org: number, tag: string, nature: string, s: { m?: string; k?: string; active?: number } = {}) => c.query(
  `INSERT INTO ${T} (id, organization_id, document_kind, scope_modality, scope_criterion, scope_nature, identity_id, pinned_revision_id, active, effective_from_iso)
   VALUES (?, ?, 'contrato', ?, ?, ?, ?, ?, ?, '2026-10-01T00:00:00Z')`, [id, org, s.m ?? "", s.k ?? "", nature, `ti-${tag}`, `tr-${tag}`, s.active ?? 1]);

describe.skipIf(!DB)("Frente A — migration 0328 natureza do objeto (MySQL real, bancos dedicados)", () => {
  const stamp = Date.now();
  const dbs = { fresh: `t2_0328_fresh_${stamp}`, up: `t2_0328_up_${stamp}`, partial: `t2_0328_part_${stamp}`, partial2: `t2_0328_part2_${stamp}`, conc: `t2_0328_conc_${stamp}` };
  let admin: mysql.Connection;
  let pre = "";
  const prefixMigrate = async (c: mysql.Connection) => migrate(drizzle(c), { migrationsFolder: pre });

  beforeAll(async () => {
    admin = await mysql.createConnection(DB!);
    for (const d of Object.values(dbs)) await admin.query(`CREATE DATABASE \`${d}\``);
    pre = mkdtempSync(path.join(os.tmpdir(), "t2-pre0328-"));
    mkdirSync(path.join(pre, "meta"));
    const prefix = JOURNAL.filter((e) => e.idx < IDX);
    const tags = new Set(prefix.map((e) => e.tag));
    for (const f of readdirSync(DRZ).filter((x) => /^\d{4}_.+\.sql$/.test(x) && tags.has(x.replace(/\.sql$/, "")))) cpSync(path.join(DRZ, f), path.join(pre, f));
    writeFileSync(path.join(pre, "meta", "_journal.json"), JSON.stringify({ ...JSON.parse(readFileSync(path.join(DRZ, "meta", "_journal.json"), "utf8")), entries: prefix }));
  }, 60_000);

  afterAll(async () => {
    if (admin) {
      for (const d of Object.values(dbs)) await admin.query(`DROP DATABASE IF EXISTS \`${d}\``).catch(() => {});
      await admin.end();
    }
    if (pre) rmSync(pre, { recursive: true, force: true });
  }, 60_000);

  it("N0 — a 0328 está no journal (idx 328, depois da 0327); SQL aditivo só na tabela de bindings, guardado e sem FK", () => {
    const e = JOURNAL.find((x) => x.idx === IDX)!;
    expect(e.tag).toBe(TAG);
    expect(e.when).toBeGreaterThan(JOURNAL.find((x) => x.idx === IDX - 1)!.when);
    const sql = STATEMENTS.join("\n");
    for (const m of sql.matchAll(/ALTER\s+TABLE\s+`([a-z_]+)`/gi)) expect(m[1]).toBe(T);
    expect(sql).not.toMatch(/\b(DROP\s+(TABLE|COLUMN|FOREIGN)|DELETE\s+FROM|TRUNCATE|INSERT\s+INTO|UPDATE\s+`)\b/i);
    expect(sql).not.toMatch(/FOREIGN\s+KEY|ON\s+(DELETE|UPDATE)\s+CASCADE|SET\s+NULL/i);
    expect(sql).toMatch(/information_schema/i);
    // caminho normal = UM ALTER com coluna + troca do UNIQUE + chave gerada; cópia com bloqueio de escrita explícito
    const normal = sql.slice(sql.indexOf("IF has_col = 0 AND has_uq > 0"), sql.indexOf("ELSEIF"));
    expect(normal.match(/ALTER TABLE/g)).toHaveLength(1);
    expect(normal).toMatch(/ADD COLUMN[\s\S]*DROP INDEX[\s\S]*MODIFY COLUMN[\s\S]*ADD CONSTRAINT `uq_itb_active_scope` UNIQUE[\s\S]*ALGORITHM=COPY, LOCK=SHARED/);
  });

  it("N1 — FRESH: coluna, chave gerada ampliada e UNIQUE de mesmo nome; FKs HD-26 intactas; schema válido; rerun no-op", async () => {
    const c = await mysql.createConnection(urlFor(dbs.fresh));
    try {
      await migrateWithAdvisoryLock(c);
      expect(await checkForeignKeyContract(c)).toEqual([]);
      expect(await collectSchemaProblems(c)).toEqual([]);
      const col = async (n: string) => (await rows(c, `SELECT COLUMN_TYPE ty, IS_NULLABLE nul, COLUMN_DEFAULT d, COLLATION_NAME k, EXTRA e, GENERATION_EXPRESSION g
        FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`, [T, n]))[0];
      expect(await col("scope_nature")).toMatchObject({ ty: "varchar(64)", nul: "NO", d: "" });
      const key = await col("active_scope_key");
      expect(key).toMatchObject({ ty: "varchar(420)", k: "utf8mb4_bin" });
      expect(String(key.e)).toMatch(/STORED GENERATED/i);
      expect(String(key.g)).toContain("scope_nature");
      const uq = await rows(c, `SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) c FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = 'uq_itb_active_scope' AND NON_UNIQUE = 0 GROUP BY INDEX_NAME`, [T]);
      expect(uq.map((r) => r.c)).toEqual(["organization_id,active_scope_key"]);
      const n = await ledger(c);
      await migrateWithAdvisoryLock(c);
      expect(await ledger(c)).toBe(n);
    } finally { await c.end(); }
  }, 300_000);

  it("N2 — UPGRADE 0327→0328 com dados: chaves existentes byte a byte iguais; demais tabelas idênticas; build anterior segue gravando; replay = no-op", async () => {
    const c = await mysql.createConnection(urlFor(dbs.up));
    try {
      await prefixMigrate(c);
      expect(await rows(c, `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'scope_nature'`, [T])).toHaveLength(0);
      await seedParents(c, 1, "A");
      await bindOld(c, "tb-1", 1, "A", { m: "pregao", f: "eletronico", p: "bll" });
      await bindOld(c, "tb-2", 1, "A", { m: "concorrencia", r: "empreitada", k: "menor-preco" });
      await bindOld(c, "tb-3", 1, "A", {});
      await bindOld(c, "tb-4", 1, "A", { m: "pregao", active: 0 });
      const before = await keys(c);
      const othersBefore = await othersSignature(c);
      const l0 = await ledger(c);

      const lines: string[] = [];
      await migrateWithAdvisoryLock(c, (m) => lines.push(m));
      expect(await ledger(c)).toBe(l0 + FROM_COUNT);
      expect(await keys(c)).toBe(before);
      // Evidência SOMENTE LEITURA do release (a mesma que o Pre-Deploy do Railway registra): fingerprint idêntico antes/depois,
      // `scope_nature` ausente → presente, zero duplicidades.
      const ev = (phase: string) => lines.find((l) => l.startsWith(`[evidência ${phase}]`))!;
      const fp = (l: string) => /fingerprint_chaves=sha256:([0-9a-f]{64})/.exec(l)![1];
      expect(fp(ev("antes"))).toBe(fp(ev("depois")));
      expect(ev("antes")).toMatch(/bindings_total=4 bindings_ativos=3 scope_nature=ausente duplicidades_chave_ativa=0/);
      expect(ev("depois")).toMatch(/bindings_total=4 bindings_ativos=3 scope_nature=presente duplicidades_chave_ativa=0/);
      expect(lines.join("\n")).not.toMatch(/mysql:\/\/|password/i);   // nenhuma credencial no log do release
      expect(await othersSignature(c)).toBe(othersBefore);                  // nenhuma outra tabela mudou
      expect((await rows(c, `SELECT DISTINCT scope_nature n FROM ${T}`)).map((r) => r.n)).toEqual([""]);   // nada inferido
      expect(await collectSchemaProblems(c)).toEqual([]);
      // build ANTERIOR (rolling deploy) segue gravando e respeitando a unicidade
      expect(await sqlCode(bindOld(c, "tb-1b", 1, "A", { m: "pregao", f: "eletronico", p: "bll" }))).toBe("ER_DUP_ENTRY");
      expect(await sqlCode(bindOld(c, "tb-5", 1, "A", { m: "dispensa" }))).toBe("NO_ERROR");

      const sig = await rows(c, `SELECT COLUMN_NAME c, COLUMN_TYPE ty, GENERATION_EXPRESSION g FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`, [T]);
      const data = await keys(c);
      for (const s of STATEMENTS) await c.query(s);                         // replay manual: no-op
      expect(await rows(c, `SELECT COLUMN_NAME c, COLUMN_TYPE ty, GENERATION_EXPRESSION g FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`, [T])).toEqual(sig);
      expect(await keys(c)).toBe(data);
      expect(await checkForeignKeyContract(c)).toEqual([]);
    } finally { await c.end(); }
  }, 300_000);

  it("N3 — ESTADO PARCIAL: só a coluna / sem o UNIQUE ⇒ a reaplicação converge", async () => {
    const c = await mysql.createConnection(urlFor(dbs.partial));
    try {
      await prefixMigrate(c);
      await seedParents(c, 1, "P");
      await bindOld(c, "tb-p", 1, "P", { m: "pregao" });
      await c.query(`ALTER TABLE ${T} ADD COLUMN scope_nature varchar(64) NOT NULL DEFAULT '' AFTER scope_criterion`);   // processo morto após a coluna
      await migrateWithAdvisoryLock(c);
      expect(await collectSchemaProblems(c)).toEqual([]);
      expect((await rows(c, `SELECT active_scope_key k FROM ${T} WHERE id = 'tb-p'`))[0].k).toBe("contrato|pregao||||");
      await c.query(`ALTER TABLE ${T} DROP INDEX uq_itb_active_scope`);   // processo morto antes do UNIQUE
      for (const s of STATEMENTS) await c.query(s);
      expect(await collectSchemaProblems(c)).toEqual([]);
      expect(await sqlCode(bindOld(c, "tb-p2", 1, "P", { m: "pregao" }))).toBe("ER_DUP_ENTRY");
      expect(await sqlCode(bindNature(c, "tb-p3", 1, "P", "bens", { m: "pregao" }))).toBe("NO_ERROR");
    } finally { await c.end(); }
  }, 300_000);

  it("N3b — ESTADO PARCIAL: chave nova sem UNIQUE / coluna sem chave nova e sem UNIQUE ⇒ convergem", async () => {
    const c = await mysql.createConnection(urlFor(dbs.partial2));
    try {
      await migrateWithAdvisoryLock(c);
      await seedParents(c, 1, "Q");
      await bindNature(c, "q1", 1, "Q", "bens");
      await c.query(`ALTER TABLE ${T} DROP INDEX uq_itb_active_scope`);
      for (const s of STATEMENTS) await c.query(s);
      expect(await collectSchemaProblems(c)).toEqual([]);
      expect(await sqlCode(bindNature(c, "q2", 1, "Q", "bens"))).toBe("ER_DUP_ENTRY");
      // volta a expressão antiga sem UNIQUE (coluna mantida) ⇒ ramo MODIFY + UNIQUE
      await c.query(`ALTER TABLE ${T} DROP INDEX uq_itb_active_scope`);
      await c.query(`ALTER TABLE ${T} MODIFY COLUMN active_scope_key varchar(352) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin GENERATED ALWAYS AS (if((active = 1),concat_ws('|',document_kind,scope_modality,scope_form,scope_platform,scope_regime,scope_criterion),NULL)) STORED`);
      await c.query(`DELETE FROM ${T} WHERE id = 'q1'`);
      for (const s of STATEMENTS) await c.query(s);
      expect(await collectSchemaProblems(c)).toEqual([]);
      expect(String((await rows(c, `SELECT GENERATION_EXPRESSION g FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'active_scope_key'`, [T]))[0].g)).toContain("scope_nature");
    } finally { await c.end(); }
  }, 300_000);

  it("N5 — UNICIDADE CONTÍNUA: escritas concorrentes durante o upgrade nunca geram chave ativa duplicada", async () => {
    const c = await mysql.createConnection(urlFor(dbs.conc));
    const w = await mysql.createConnection(urlFor(dbs.conc));
    try {
      await prefixMigrate(c);
      await seedParents(c, 1, "C");
      // volume para alongar a cópia da tabela e abrir espaço para a concorrência
      const vals = Array.from({ length: 3000 }, (_, i) => `('c-${i}', 1, 'contrato', 'mod-${i}', '', '', '', '', 'ti-C', 'tr-C', 1, '2026-10-01T00:00:00Z')`).join(",");
      await c.query(`INSERT INTO ${T} (id, organization_id, document_kind, scope_modality, scope_form, scope_platform, scope_regime, scope_criterion, identity_id, pinned_revision_id, active, effective_from_iso) VALUES ${vals}`);
      const before = await keys(c);
      let stop = false;
      const outcomes: string[] = [];
      // O writer roda SEM PARAR desde antes do início até depois do fim da migration: a janela do ALTER fica
      // necessariamente coberta. Conta-se quantas escritas foram emitidas com a migration em andamento.
      let migrating = false;
      let duringMigration = 0;
      let started!: () => void;
      const firstWrite = new Promise<void>((r) => { started = r; });
      const writer = (async () => {
        for (let i = 0; !stop && i < 100_000; i++) {
          if (migrating) duringMigration++;
          // duplicata EXATA de uma chave ativa existente (o build anterior escrevendo durante o deploy)
          outcomes.push(await sqlCode(bindOld(w, `dup-${i}`, 1, "C", { m: `mod-${i % 3000}` })));
          if (i === 0) started();
        }
      })();
      await firstWrite;
      migrating = true;
      await migrateWithAdvisoryLock(c);
      migrating = false;
      stop = true;
      await writer;
      expect(duringMigration).toBeGreaterThan(0);                                  // houve escrita concorrente de fato
      expect(outcomes.every((o) => o === "ER_DUP_ENTRY")).toBe(true);           // nenhuma duplicata entrou, antes, durante ou depois
      const dups = await rows(c, `SELECT organization_id, active_scope_key, COUNT(*) n FROM ${T} WHERE active_scope_key IS NOT NULL GROUP BY organization_id, active_scope_key HAVING n > 1`);
      expect(dups).toEqual([]);
      expect(await keys(c)).toBe(before);                                          // chaves antigas byte a byte iguais
      expect(await collectSchemaProblems(c)).toEqual([]);
    } finally { await w.end(); await c.end(); }
  }, 300_000);

  it("N4 — COEXISTÊNCIA: bens/serviços/obras no mesmo escopo coexistem; mesma natureza ⇒ conflito; sem natureza ≠ com natureza; injetividade", async () => {
    const c = await mysql.createConnection(urlFor(dbs.fresh));
    try {
      await migrateWithAdvisoryLock(c);
      await seedParents(c, 41, "N"); await seedParents(c, 42, "M");
      for (const n of ["bens", "servicos", "obras-engenharia"]) expect(await sqlCode(bindNature(c, `n-${n}`, 41, "N", n)), n).toBe("NO_ERROR");
      expect(await sqlCode(bindNature(c, "n-bens2", 41, "N", "bens"))).toBe("ER_DUP_ENTRY");                    // mesmo escopo exato
      expect(await sqlCode(bindNature(c, "n-none", 41, "N", ""))).toBe("NO_ERROR");                             // sem natureza ≠ com natureza
      expect(await sqlCode(bindNature(c, "n-old", 41, "N", "bens", { active: 0 }))).toBe("NO_ERROR");           // inativo não ocupa a chave
      expect(await sqlCode(bindNature(c, "n-x", 42, "M", "bens"))).toBe("NO_ERROR");                            // outro tenant
      // injetividade: critério "n:bens" sem natureza ≠ natureza "bens" sem critério
      expect(await sqlCode(bindNature(c, "n-k", 41, "N", "", { k: "n:bens" }))).toBe("NO_ERROR");
      const k = await rows(c, `SELECT id, active_scope_key k FROM ${T} WHERE id IN ('n-bens', 'n-none', 'n-k') ORDER BY id`);
      expect(Object.fromEntries(k.map((r) => [r.id, r.k]))).toEqual({ "n-bens": "contrato||||||n:bens", "n-none": "contrato|||||", "n-k": "contrato|||||n:bens" });
    } finally { await c.end(); }
  }, 120_000);
});
