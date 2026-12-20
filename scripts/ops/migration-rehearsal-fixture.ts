/**
 * PROD-DATA-GATE-01 — prova do ENSAIO de migrations em FIXTURE SINTÉTICA (MySQL efêmero, loopback, TLS VERIFY_CA).
 *
 * Simula o banco restaurado da produção atual (`main`): aplica o journal ATÉ antes da primeira migration ainda não
 * promovida (padrão: 0320), semeia vínculos sintéticos (orgs 998871/998872) e então executa o script real
 * `scripts/ops/migration-rehearsal.ts` como processo filho — primeiro os casos que DEVEM ser recusados (sem nenhuma
 * migration aplicada), depois o ensaio válido e uma reexecução (no-op). Nada aqui conecta fora do loopback.
 *
 * Uso: FIXTURE_ADMIN_URL=mysql://root:<senha>@127.0.0.1:3306/ FIXTURE_CA_FILE=<ca.pem do servidor de teste> \
 *      pnpm exec tsx scripts/ops/migration-rehearsal-fixture.ts
 * Saída: migration-rehearsal-fixture-summary.md (+ a evidência do ensaio válido). Exit ≠ 0 se algo divergir.
 */
import { spawnSync } from "child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "fs";
import os from "os";
import path from "path";
import mysql from "mysql2/promise";
import { MIGRATIONS_FOLDER, migrateWithAdvisoryLock } from "../../server/db/releaseMigrate";
import { parseMysqlUrl, prefixFolder, readJournal } from "./migration-rehearsal";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);
const SCRIPT = path.join(process.cwd(), "scripts/ops/migration-rehearsal.ts");
const TSX = path.join(process.cwd(), "node_modules/.bin/tsx");

function fail(msg: string): never {
  console.error(`❌ ${msg}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const admin = parseMysqlUrl(process.env.FIXTURE_ADMIN_URL ?? "");
  if (!admin || !LOOPBACK.has(admin.host)) fail("FIXTURE_ADMIN_URL ausente ou fora do loopback — a fixture só roda no banco efêmero local/CI.");
  const caFile = process.env.FIXTURE_CA_FILE ?? "";
  if (!caFile || !existsSync(caFile)) fail("FIXTURE_CA_FILE ausente (CA do servidor de teste).");
  const ca = readFileSync(caFile, "utf8").replace(/\0/g, "");
  const baselineBefore = process.env.FIXTURE_BASELINE_BEFORE_TAG ?? "0320_proposal_requests_plan_optional";
  const journal = readJournal(MIGRATIONS_FOLDER);
  if (!journal.some((e) => e.tag === baselineBefore)) fail("FIXTURE_BASELINE_BEFORE_TAG não existe no journal.");

  const stamp = Date.now();
  const db = `licigov_restore_drill_fixture_${stamp}`;
  const emptyDb = `licigov_restore_drill_fixture_empty_${stamp}`;
  const work = mkdtempSync(path.join(os.tmpdir(), "rehearsal-fixture-"));
  const conn = await mysql.createConnection({ host: admin.host, port: admin.port, user: admin.user, password: admin.password, ssl: { ca, rejectUnauthorized: true, verifyIdentity: false } });
  const results: Array<[string, string, string]> = [];
  let ok = true;
  try {
    for (const d of [db, emptyDb]) await conn.query(`CREATE DATABASE \`${d}\` CHARACTER SET utf8mb4`);
    const uuid = String(((await conn.query<mysql.RowDataPacket[]>("SELECT @@server_uuid AS u"))[0])[0].u);

    // Baseline = produção atual (main): journal até antes de `baselineBefore`.
    const base = await mysql.createConnection({ host: admin.host, port: admin.port, user: admin.user, password: admin.password, database: db, ssl: { ca, rejectUnauthorized: true, verifyIdentity: false } });
    const pre = prefixFolder(MIGRATIONS_FOLDER, journal, baselineBefore);
    try {
      await migrateWithAdvisoryLock(base, () => {}, { migrationsFolder: pre });
      // Vínculos sintéticos gravados pelo build anterior (sem scope_nature): 2 órgãos, ativos e inativo.
      const H = "h".repeat(64);
      for (const [org, tag] of [[998871, "a"], [998872, "b"]] as const) {
        await base.query(`INSERT INTO institutional_template_identities (id, organization_id, document_kind, slug, created_by_user_id, created_at_iso) VALUES (?, ?, 'contrato', ?, 1, '2026-10-01T00:00:00Z')`, [`ti-fx-${tag}`, org, `fx-${tag}`]);
        await base.query(`INSERT INTO institutional_template_revisions (id, organization_id, identity_id, revision, status, ast_json, variable_catalog_version, semantic_hash, hash_version, source_format)
          VALUES (?, ?, ?, 1, 'DRAFT', '{}', 'cat/1', ?, 'tpl-hash/1', 'NATIVE')`, [`tr-fx-${tag}`, org, `ti-fx-${tag}`, H]);
        for (const [i, m, active] of [[1, "pregao", 1], [2, "concorrencia", 1], [3, "pregao", 0]] as const) {
          await base.query(`INSERT INTO institutional_template_bindings (id, organization_id, document_kind, scope_modality, identity_id, pinned_revision_id, active, effective_from_iso)
            VALUES (?, ?, 'contrato', ?, ?, ?, ?, '2026-10-01T00:00:00Z')`, [`tb-fx-${tag}${i}`, org, m, `ti-fx-${tag}`, `tr-fx-${tag}`, active]);
        }
      }
    } finally {
      await base.end();
      rmSync(pre, { recursive: true, force: true });
    }
    const ledgerBase = Number(((await conn.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`${db}\`.__drizzle_migrations`))[0])[0].n);

    const url = (d: string, host = admin.host) => `mysql://${admin.user}:${admin.password}@${host}:${admin.port}/${d}`;
    const otherUuid = "00000000-0000-4000-8000-000000000000";
    const otherUuid2 = "00000000-0000-4000-8000-000000000001"; // SEG-02: exatamente 2 servidores proibidos (produção e staging)
    const wrongCa = path.join(work, "wrong-ca.pem");
    const gen = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=fixture-wrong-ca", "-days", "1", "-keyout", path.join(work, "k.pem"), "-out", wrongCa], { encoding: "utf8" });
    if (gen.status !== 0) fail("openssl não gerou a CA errada da fixture.");
    const good = { REHEARSAL_MODE: "fixture", RESTORE_TARGET_URL: url(db), RESTORE_DB_SSL_CA: ca, REHEARSAL_FORBIDDEN_SERVER_UUIDS: `${otherUuid},${otherUuid2}` };

    const run = (name: string, env: Record<string, string>, expectCode: 0 | 1, expectText?: string) => {
      const evidence = path.join(work, `${name.replace(/\W+/g, "_")}.md`);
      const r = spawnSync(TSX, [SCRIPT], { env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? work, REHEARSAL_EVIDENCE_PATH: evidence, ...env }, encoding: "utf8" });
      const out = `${r.stdout}\n${r.stderr}`;
      const ev = existsSync(evidence) ? readFileSync(evidence, "utf8") : "";
      const leaked = (admin.password.length > 3 && (out.includes(admin.password) || ev.includes(admin.password)))
        || out.toLowerCase().includes(uuid.toLowerCase()) || ev.toLowerCase().includes(uuid.toLowerCase()); // SEG-02: UUID real nunca registrado
      const textOk = !expectText || out.includes(expectText) || ev.includes(expectText);
      const pass = r.status === expectCode && textOk && !leaked;
      if (!pass) { ok = false; console.error(`--- ${name}: exit ${r.status} (esperado ${expectCode})${leaked ? " SENHA VAZOU" : ""}\n${out}\n${ev}`); }
      results.push([name, `exit ${r.status} (esperado ${expectCode})`, pass ? "OK" : "DIVERGIU"]);
      return ev;
    };
    const ledgerNow = async () => Number(((await conn.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`${db}\`.__drizzle_migrations`))[0])[0].n);

    // Negativos: todos recusados ANTES de qualquer DDL (o ledger da fixture não pode mudar).
    run("N1 CA de outro servidor", { ...good, RESTORE_DB_SSL_CA: readFileSync(wrongCa, "utf8") }, 1, "conexão TLS ao destino");
    run("N2 destino com @@server_uuid proibido (origem)", { ...good, REHEARSAL_FORBIDDEN_SERVER_UUIDS: `${otherUuid},${uuid}` }, 1, "PROIBIDOS");
    run("N3 lista de UUIDs proibidos vazia", { ...good, REHEARSAL_FORBIDDEN_SERVER_UUIDS: "" }, 1, "REHEARSAL_FORBIDDEN_SERVER_UUIDS");
    run("N4 banco sem identificação de descartável", { ...good, RESTORE_TARGET_URL: url("railway") }, 1, "licigov_restore_drill");
    run("N5 destino vazio (não restaurado)", { ...good, RESTORE_TARGET_URL: url(emptyDb) }, 1, "Destino vazio");
    run("N6 modo remote apontando para loopback", { ...good, REHEARSAL_MODE: "remote", DB_TARGET: "production" }, 1, "loopback");
    run("N7 sem RESTORE_TARGET_URL", { ...good, RESTORE_TARGET_URL: "" }, 1, "RESTORE_TARGET_URL ausente");
    run("N8 CA com chave privada", { ...good, RESTORE_DB_SSL_CA: `${ca}\n-----BEGIN PRIVATE KEY-----\nX\n-----END PRIVATE KEY-----` }, 1, "chave privada");
    run("N9 modo remote sem ambiente selecionado", { ...good, REHEARSAL_MODE: "remote", RESTORE_TARGET_URL: url(db, "drill.proxy.invalid") }, 1, "DB_TARGET");
    run("N10 modo ausente", { ...good, REHEARSAL_MODE: "" }, 1, "REHEARSAL_MODE");
    run("N11 só 1 UUID proibido", { ...good, REHEARSAL_FORBIDDEN_SERVER_UUIDS: otherUuid }, 1, "exatamente 2");
    run("N12 UUID proibido repetido", { ...good, REHEARSAL_FORBIDDEN_SERVER_UUIDS: `${otherUuid},${otherUuid.toUpperCase()}` }, 1, "repetido");
    run("N13 destino com @@server_uuid proibido (staging, caixa alta)", { ...good, REHEARSAL_FORBIDDEN_SERVER_UUIDS: `${uuid.toUpperCase()},${otherUuid}` }, 1, "PROIBIDOS");
    const untouched = (await ledgerNow()) === ledgerBase;
    results.push(["Ledger da fixture intacto após os negativos", `${ledgerBase} → ${await ledgerNow()}`, untouched ? "OK" : "DIVERGIU"]);
    if (!untouched) ok = false;

    // Positivo e reexecução (idempotente).
    const evidence = run("P1 ensaio válido", good, 0, "PASS");
    const ledgerAfter = await ledgerNow();
    const fullOk = ledgerAfter === journal.length;
    results.push(["Ledger após o ensaio = journal do código", `${ledgerBase} → ${ledgerAfter} (journal ${journal.length})`, fullOk ? "OK" : "DIVERGIU"]);
    if (!fullOk) ok = false;
    run("P2 reexecução (no-op)", good, 0, "PASS");

    writeFileSync("migration-rehearsal-fixture-evidence.md", evidence);
    const summary = [
      "# Ensaio de migrations — prova em FIXTURE sintética", "",
      `Baseline: journal até antes de \`${baselineBefore}\` (simula a produção atual = main), vínculos sintéticos em 2 órgãos (998871/998872).`,
      "Destino loopback efêmero, TLS VERIFY_CA com a CA do servidor de teste. Nenhum dado real.", "",
      "| Caso | Observado | Resultado |", "|---|---|---|",
      ...results.map(([a, b, c]) => `| ${a} | ${b} | ${c} |`), "",
      `Resultado geral: **${ok ? "PASS" : "FAIL"}**`, "",
      "## Evidência do ensaio válido (P1)", "", evidence,
    ].join("\n");
    writeFileSync("migration-rehearsal-fixture-summary.md", `${summary}\n`);
    console.info(summary);
  } finally {
    for (const d of [db, emptyDb]) await conn.query(`DROP DATABASE IF EXISTS \`${d}\``).catch(() => {});
    await conn.end();
    rmSync(work, { recursive: true, force: true });
  }
  process.exit(ok ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(`❌ Fixture interrompida (${err instanceof Error ? err.name : "erro"}${(err as { code?: string }).code ? ` ${(err as { code?: string }).code}` : ""}).`);
  process.exit(1);
});
