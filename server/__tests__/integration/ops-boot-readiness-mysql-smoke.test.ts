/**
 * OPS-RELIABILITY-RELEASE-01 — partida do servidor REAL (processo à parte, modo staging) contra MySQL real, em bancos DEDICADOS e descartáveis:
 *  - só responde 200 em `/readyz` depois de validar o schema; perde a prontidão se o banco cair e o processo segue vivo;
 *  - banco lento atrasa a partida sem antecipar 200: a janela curta reprovaria um build saudável e a maior o aceita;
 *  - sem schema, com a migration mais recente ausente ou sem banco, encerra com erro, nunca fica pronto e não cria nada;
 *  - a migration mais recente reaplica sem mudar estrutura, sob o lock e com dois releases ao mesmo tempo.
 * Não reproduz a Railway: prova o contrato do servidor, não a causa da lentidão observada lá.
 */
import mysql, { type RowDataPacket } from "mysql2/promise";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { assertLocalDatabase, bootUntilReady, startSlowProxy, type BootHandle, type SlowProxy } from "../../../scripts/ops/boot-benchmark";
import { expectedLatestMigration } from "../../bootstrap";
import { migrateWithAdvisoryLock } from "../../db/releaseMigrate";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const READY = `licigov_boot_${RUN}`;
const EMPTY = `licigov_boot_vazio_${RUN}`;
const ENTRY = ["--import", "tsx", "server/_core/index.ts"]; // o mesmo código do build, sem exigir `pnpm build` neste gate
const WINDOW = 60_000;

describe("medição de partida — só banco local", () => {
  it.each([undefined, "", "não é url", "mysql://u:segredo@banco.exemplo.gov.br:3306/licigov", "postgres://127.0.0.1/x"])("recusa %s sem revelar a URL", (url) => {
    expect(() => assertLocalDatabase(url)).toThrow(/só aceita MySQL local/);
    try { assertLocalDatabase(url); } catch (e) { expect(String(e)).not.toContain("segredo"); }
  });
});

describe.skipIf(!DB)("partida do servidor e readiness (MySQL real, bancos descartáveis)", () => {
  let c: mysql.Connection;
  let boot: BootHandle | null = null;
  let proxy: SlowProxy | null = null;
  const urlOf = (name: string): string => { const u = new URL(DB!); u.pathname = `/${name}`; return u.toString(); };
  const shape = async (name: string) => (await c.query<RowDataPacket[]>("SELECT TABLE_NAME t, COLUMN_NAME n, COLUMN_TYPE y, IS_NULLABLE u, COLUMN_KEY k FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY 1, ORDINAL_POSITION", [name]))[0];
  const ledger = async () => (await c.query<RowDataPacket[]>(`SELECT hash, created_at FROM \`${READY}\`.__drizzle_migrations ORDER BY created_at, hash`))[0];
  const forgetLatest = () => c.query(`DELETE FROM \`${READY}\`.__drizzle_migrations WHERE hash = ?`, [expectedLatestMigration()!.hash]);
  const release = async () => { const own = await mysql.createConnection(urlOf(READY)); try { await migrateWithAdvisoryLock(own); } finally { await own.end(); } };
  const start = async (databaseUrl: string, windowMs = WINDOW) => { boot = await bootUntilReady({ databaseUrl, windowMs, entry: ENTRY }); return boot; };

  beforeAll(async () => {
    assertLocalDatabase(DB); // antes de criar qualquer banco
    c = await mysql.createConnection(DB!);
    for (const name of [READY, EMPTY]) await c.query(`CREATE DATABASE \`${name}\``);
    await release();
  }, 180_000);
  afterEach(async () => { await boot?.stop(); boot = null; await proxy?.close(); proxy = null; });
  afterAll(async () => { for (const name of [READY, EMPTY]) await c?.query(`DROP DATABASE IF EXISTS \`${name}\``); await c?.end(); }, 60_000);

  it("schema em dia: fica pronto só depois de validar; banco perdido derruba a prontidão, não o processo", async () => {
    proxy = await startSlowProxy(urlOf(READY), 0);
    const { result, get } = await start(proxy.url);
    expect(result, result.output).toMatchObject({ outcome: "ready", earlyStatuses: [] });
    expect(result.output.indexOf("Schema validado")).toBeGreaterThan(-1);
    expect(await get("/livez")).toBe(200);
    await proxy.close(); proxy = null;
    expect(await get("/readyz")).toBe(503);
    expect(await get("/livez")).toBe(200);
  }, 90_000);

  it("banco lento: nenhum 200 antecipado; a janela menor que a partida reprova o mesmo build que a maior aceita", async () => {
    proxy = await startSlowProxy(urlOf(READY), 200);
    const slow = (await start(proxy.url)).result;
    expect(slow, slow.output).toMatchObject({ outcome: "ready" });
    expect(slow.earlyStatuses.every((s) => s === 503)).toBe(true); // 503 por ping lento é legítimo; 200 antes da hora encerraria a medição
    expect(slow.elapsedMs).toBeGreaterThan(200 * 30); // a validação do schema faz dezenas de idas ao banco, em série
    await boot!.stop();
    const short = (await start(proxy.url, 5_000)).result;
    expect(short).toMatchObject({ outcome: "timeout", earlyStatuses: [], exitCode: null }); // vivo, saudável e reprovado só pela janela
  }, 120_000);

  it("sem schema: encerra com erro, nunca responde e não cria tabela", async () => {
    const { result } = await start(urlOf(EMPTY));
    expect(result).toMatchObject({ outcome: "exited", exitCode: 1, earlyStatuses: [] });
    expect(result.output).toContain("Schema incompatível");
    expect(await shape(EMPTY)).toEqual([]);
  }, 90_000);

  it("sem banco: encerra com erro e nunca responde", async () => {
    const closed = await startSlowProxy(urlOf(READY), 0);
    await closed.close(); // porta local sem ninguém escutando
    const { result } = await start(closed.url);
    expect(result).toMatchObject({ outcome: "exited", exitCode: 1, earlyStatuses: [] });
    expect(result.output).toContain("ECONNREFUSED");
  }, 90_000);

  it("migration mais recente fora do ledger: não parte; dois releases simultâneos a reaplicam uma vez, sem mudar a estrutura", async () => {
    const [structure, applied] = [await shape(READY), await ledger()];
    await forgetLatest();
    const { result } = await start(urlOf(READY));
    expect(result).toMatchObject({ outcome: "exited", exitCode: 1, earlyStatuses: [] });
    expect(result.output).toContain(expectedLatestMigration()!.tag);
    expect(await ledger()).toHaveLength(applied.length - 1); // a partida não conserta o banco
    await Promise.all([release(), release()]);
    expect(await ledger()).toEqual(applied);
    expect(await shape(READY)).toEqual(structure);
    await boot!.stop();
    expect((await start(urlOf(READY))).result.outcome).toBe("ready");
  }, 180_000);
});
