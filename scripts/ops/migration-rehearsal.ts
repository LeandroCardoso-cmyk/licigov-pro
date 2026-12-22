/**
 * PROD-DATA-GATE-01 — ENSAIO das migrations pendentes num banco RESTAURADO e DESCARTÁVEL (nunca produção/staging).
 *
 * Reusa o mecanismo canônico de release (`migrateWithAdvisoryLock`: advisory lock + migrator do Drizzle + evidência
 * somente leitura) e o validador de schema do boot (`collectSchemaProblems`). Não há SQL manual, `db:push`, reset ou
 * rollback: as migrations aplicadas são os arquivos versionados de `drizzle/`, idênticos aos do release.
 *
 * Duas fases, para medir isoladamente a migration mais pesada (por padrão a ÚLTIMA do journal, hoje a 0328 —
 * ALGORITHM=COPY, LOCK=SHARED): fase 1 aplica o prefixo do journal até a anterior; fase 2 aplica o restante.
 *
 * Modos (REHEARSAL_MODE):
 *  - `remote`  (workflow db-backup.yml, depois do drill PASS no MESMO run, via select-db-target.sh rehearsal): destino
 *               = RESTORE_TARGET_URL com host público; TLS VERIFY_CA com RESTORE_DB_SSL_CA (CA do DESTINO).
 *  - `fixture` (CI, fixture sintética): o destino precisa ser loopback (nunca um banco remoto), com o mesmo TLS.
 *
 * Fail-closed ANTES de qualquer DDL: modo/ambiente; URL bem formada; banco `licigov_restore_drill[_sufixo]`; CA de
 * certificado (sem chave privada); lista de @@server_uuid PROIBIDOS (secret, exatamente 2: produção e staging) e
 * válida; sessão com TLS; @@server_uuid do destino fora da lista; destino RESTAURADO (tabelas > 0 e ledger do Drizzle
 * presente e não vazio); ledger do destino não mais novo que o journal do código; lock de release livre.
 *
 * Nada de host/URL/senha/registro no log nem na evidência: só contagens, hashes, durações e o resultado.
 */
import { createHash, X509Certificate } from "crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import mysql, { type RowDataPacket } from "mysql2/promise";
import { MIGRATION_LOCK_NAME, MIGRATIONS_FOLDER, migrateWithAdvisoryLock } from "../../server/db/releaseMigrate";
import { collectReleaseEvidence, type ReleaseEvidence } from "../../server/db/releaseEvidence";
import { collectSchemaProblems } from "../../server/bootstrap";

export type JournalEntry = { readonly idx: number; readonly tag: string; readonly when: number };
export type ParsedTarget = { user: string; password: string; host: string; port: number; database: string };
export type RehearsalConfig = {
  mode: "remote" | "fixture";
  target: ParsedTarget;
  ca: string;
  forbiddenUuids: string[];
  timedTag: string;
  evidencePath: string;
  environment: string;
};

const DRILL_DB = /^licigov_restore_drill(_[A-Za-z0-9_]+)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Fingerprint SHA-256 da CA do destino (certificado público), no formato do `openssl x509 -fingerprint -sha256`. */
export function caFingerprint(pem: string): string {
  try {
    return new X509Certificate(pem).fingerprint256;
  } catch {
    return "ilegível";
  }
}
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "::", "0.0.0.0"]);
const isLoopback = (h: string) => LOOPBACK.has(h) || /^127\./.test(h);

/**
 * Mesmo parser tolerante do drill (db-restore-drill.sh): NÃO usa `new URL()` (trunca a autoridade no primeiro "/" da
 * senha). A senha é gulosa até o ÚLTIMO "@" e usada literal, como no backup que conecta com sucesso na mesma URL.
 */
export function parseMysqlUrl(raw: string): ParsedTarget | null {
  const m = raw.trim().match(/^mysql:\/\/(?:([^:@/]+)(?::([\s\S]*))?@)?([^:/?#@]+)(?::(\d+))?(?:\/([^?#]*))?/);
  if (!m) return null;
  return { user: m[1] ?? "", password: m[2] ?? "", host: (m[3] ?? "").toLowerCase(), port: Number(m[4] ?? "3306"), database: (m[5] ?? "").split("?")[0] };
}

/** Valida o ambiente sem conectar. Devolve a configuração ou a lista de recusas (mensagens sem valores). */
export function resolveRehearsalConfig(env: Record<string, string | undefined>, journal: readonly JournalEntry[]): RehearsalConfig | { errors: string[] } {
  const errors: string[] = [];
  const mode = env.REHEARSAL_MODE;
  if (mode !== "remote" && mode !== "fixture") errors.push("REHEARSAL_MODE precisa ser 'remote' ou 'fixture'.");
  const environment = env.DB_TARGET ?? "";
  if (mode === "remote" && environment !== "production" && environment !== "staging") {
    errors.push("DB_TARGET ausente ou inválido — execute o modo remote via scripts/ops/select-db-target.sh rehearsal.");
  }
  const rawUrl = env.RESTORE_TARGET_URL ?? "";
  const target = rawUrl ? parseMysqlUrl(rawUrl) : null;
  if (!rawUrl) errors.push("RESTORE_TARGET_URL ausente (destino obrigatório).");
  else if (!target || !target.host || !target.user || (target.user && target.host === target.user.toLowerCase())) {
    errors.push("RESTORE_TARGET_URL malformada (formato esperado mysql://usuario:senha@HOST:PORTA/banco).");
  } else {
    if (!DRILL_DB.test(target.database)) errors.push("Banco de destino não identificado como descartável: precisa se chamar licigov_restore_drill[_sufixo].");
    if (mode === "remote" && isLoopback(target.host)) errors.push("Modo remote exige o endpoint público do banco descartável (nunca loopback).");
    if (mode === "fixture" && !isLoopback(target.host)) errors.push("Modo fixture só aceita destino loopback (banco efêmero do CI).");
  }
  const ca = env.RESTORE_DB_SSL_CA ?? "";
  if (!ca) errors.push("RESTORE_DB_SSL_CA ausente — o destino só é acessado com TLS VERIFY_CA.");
  else if (/PRIVATE KEY/.test(ca)) errors.push("RESTORE_DB_SSL_CA contém chave privada — informe só o certificado da CA.");
  else if (!ca.includes("-----BEGIN CERTIFICATE-----")) errors.push("RESTORE_DB_SSL_CA não é um certificado PEM.");
  const forbiddenUuids = (env.REHEARSAL_FORBIDDEN_SERVER_UUIDS ?? "").split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  // PROD-DATA-GATE-02 (SEG-02): exatamente 2 UUIDs válidos e distintos (produção e staging), vindos de secret.
  if (forbiddenUuids.length === 0) errors.push("REHEARSAL_FORBIDDEN_SERVER_UUIDS vazio — informe por secret o @@server_uuid de produção e de staging para recusar o banco errado.");
  else if (forbiddenUuids.some((u) => !UUID.test(u))) errors.push("REHEARSAL_FORBIDDEN_SERVER_UUIDS com valor que não é UUID.");
  else if (new Set(forbiddenUuids).size !== forbiddenUuids.length) errors.push("REHEARSAL_FORBIDDEN_SERVER_UUIDS com UUID repetido — informe os 2 servidores distintos (produção e staging).");
  else if (forbiddenUuids.length !== 2) errors.push(`REHEARSAL_FORBIDDEN_SERVER_UUIDS precisa de exatamente 2 UUIDs (produção e staging); recebidos ${forbiddenUuids.length}.`);
  const timedTag = env.REHEARSAL_TIMED_TAG?.trim() || journal[journal.length - 1]?.tag || "";
  if (!journal.some((e) => e.tag === timedTag)) errors.push("REHEARSAL_TIMED_TAG não existe no journal.");
  if (errors.length > 0) return { errors };
  return { mode: mode as "remote" | "fixture", target: target!, ca, forbiddenUuids, timedTag, evidencePath: env.REHEARSAL_EVIDENCE_PATH || "migration-rehearsal-evidence.md", environment: mode === "fixture" ? "fixture" : environment };
}

export type PreflightFacts = {
  tlsVersion: string;
  serverUuid: string;
  currentDatabase: string;
  tables: number;
  ledgerPresent: boolean;
  ledgerRows: number;
  ledgerLastCreatedAt: number | null;
  lockFree: boolean;
};

/** Decisão pura do pré-flight (testada sem banco). Lista vazia ⇒ pode aplicar. */
export function preflightRefusals(f: PreflightFacts, cfg: Pick<RehearsalConfig, "forbiddenUuids" | "target">, journal: readonly JournalEntry[]): string[] {
  const out: string[] = [];
  if (!f.tlsVersion) out.push("Sessão com o destino sem TLS.");
  if (!UUID.test(f.serverUuid.toLowerCase())) out.push("@@server_uuid do destino ilegível.");
  else if (cfg.forbiddenUuids.includes(f.serverUuid.toLowerCase())) out.push("@@server_uuid do destino está na lista de PROIBIDOS (origem/staging) — recusado.");
  if (f.currentDatabase !== cfg.target.database) out.push("Banco da sessão diferente do banco descartável informado.");
  if (f.tables === 0) out.push("Destino vazio — o ensaio exige o banco RESTAURADO pelo drill.");
  if (!f.ledgerPresent || f.ledgerRows === 0) out.push("Ledger do Drizzle ausente ou vazio no destino — não é um banco restaurado da aplicação.");
  const last = journal[journal.length - 1];
  if (f.ledgerLastCreatedAt !== null && last && f.ledgerLastCreatedAt > last.when) out.push("Ledger do destino é mais novo que o journal do código — recusado.");
  if (!f.lockFree) out.push("Lock de release em uso no destino — outra aplicação de migrations em andamento.");
  return out;
}

/** Hash agregado do ledger: SHA-256 dos hashes em ordem de created_at (e id), separados por LF. */
export function aggregateHash(hashes: readonly string[]): string {
  return createHash("sha256").update(hashes.join("\n")).digest("hex");
}

/** Hashes esperados do journal do código (mesma regra do migrator do Drizzle: SHA-256 do arquivo .sql inteiro). */
export function expectedLedger(folder: string, journal: readonly JournalEntry[]): { hashes: string[]; aggregate: string } {
  const sorted = [...journal].sort((a, b) => a.when - b.when || a.idx - b.idx);
  const hashes = sorted.map((e) => createHash("sha256").update(readFileSync(path.join(folder, `${e.tag}.sql`)).toString()).digest("hex"));
  return { hashes, aggregate: aggregateHash(hashes) };
}

export function readJournal(folder: string): JournalEntry[] {
  return (JSON.parse(readFileSync(path.join(folder, "meta", "_journal.json"), "utf8")) as { entries: JournalEntry[] }).entries;
}

/** Pasta temporária com o journal truncado ANTES da migration medida (mesmo padrão dos smokes de migration). */
export function prefixFolder(folder: string, journal: readonly JournalEntry[], timedTag: string): string {
  const cut = journal.findIndex((e) => e.tag === timedTag);
  const prefix = journal.slice(0, cut);
  const dir = mkdtempSync(path.join(os.tmpdir(), "migration-rehearsal-"));
  mkdirSync(path.join(dir, "meta"));
  for (const e of prefix) cpSync(path.join(folder, `${e.tag}.sql`), path.join(dir, `${e.tag}.sql`));
  const raw = JSON.parse(readFileSync(path.join(folder, "meta", "_journal.json"), "utf8")) as Record<string, unknown>;
  writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify({ ...raw, entries: prefix }));
  return dir;
}

export type Verdict = { pass: boolean; failures: string[] };

/** Critérios de PASS após as duas fases (pura). */
export function verdict(input: {
  before: ReleaseEvidence;
  after: ReleaseEvidence;
  ledgerLastAfter: number | null;
  journalLast: number;
  schemaProblems: number;
  scopeNaturePresent: boolean;
  uniqueKeyPresent: boolean;
}): Verdict {
  const f: string[] = [];
  if (input.ledgerLastAfter !== input.journalLast) f.push("Ledger após o ensaio não termina na última migration do código.");
  if (input.schemaProblems > 0) f.push(`Validador de schema do boot encontrou ${input.schemaProblems} problema(s).`);
  if (!input.scopeNaturePresent) f.push("institutional_template_bindings.scope_nature ausente após a 0328.");
  if (!input.uniqueKeyPresent) f.push("Índice único uq_itb_active_scope ausente após a 0328.");
  const b = input.after.bindings;
  if (b && b.duplicateActiveKeys > 0) f.push("Duplicidades de chave ativa por órgão após o ensaio.");
  if (input.before.bindings && b && input.before.bindings.keyFingerprint !== b.keyFingerprint) {
    f.push("Fingerprint das chaves ativas mudou (as chaves existentes deveriam ficar byte a byte iguais).");
  }
  if (input.before.bindings && b && input.before.bindings.total !== b.total) f.push("Quantidade de vínculos mudou durante o ensaio.");
  return { pass: f.length === 0, failures: f };
}

const log = (m: string) => console.info(`[ensaio] ${m}`);

async function one<T extends RowDataPacket>(c: mysql.Connection, sql: string, params: unknown[] = []): Promise<T> {
  return ((await c.query<T[]>(sql, params))[0])[0];
}

async function ledgerFacts(c: mysql.Connection): Promise<{ present: boolean; rows: number; last: number | null }> {
  const t = await one(c, "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '__drizzle_migrations'");
  if (Number(t.n) === 0) return { present: false, rows: 0, last: null };
  const r = await one(c, "SELECT COUNT(*) AS n, MAX(created_at) AS last FROM __drizzle_migrations");
  return { present: true, rows: Number(r.n), last: r.last === null ? null : Number(r.last) };
}

async function ledgerHashes(c: mysql.Connection): Promise<string[]> {
  return ((await c.query<RowDataPacket[]>("SELECT hash FROM __drizzle_migrations ORDER BY created_at, id"))[0]).map((r) => String(r.hash));
}

export async function main(): Promise<number> {
  // A origem só serviu para o seletor comparar endpoints; o ensaio nunca a usa.
  delete process.env.BACKUP_DATABASE_URL;
  delete process.env.BACKUP_ENCRYPTION_KEY;
  const journal = readJournal(MIGRATIONS_FOLDER);
  const cfg = resolveRehearsalConfig(process.env, journal);
  const started = Date.now();
  let step = "configuração";
  const rows: Array<[string, string]> = [];
  const write = (result: string, extra: string[] = []) => {
    const env = "environment" in cfg ? cfg.environment : "?";
    const lines = [
      `# Evidência — Ensaio de migrations (${result})`, "",
      "| Campo | Valor |", "|---|---|",
      `| Workflow / run | ${process.env.GITHUB_WORKFLOW ?? "local"} #${process.env.GITHUB_RUN_NUMBER ?? "0"} (id ${process.env.GITHUB_RUN_ID ?? "0"}) |`,
      `| Commit | ${process.env.GITHUB_SHA ?? "local"} |`,
      `| Data (UTC) | ${new Date().toISOString()} |`,
      `| Ambiente | ${env} |`,
      ...rows.map(([k, v]) => `| ${k} | ${v} |`),
      `| Resultado | ${result} |`, "",
      ...extra,
      "> Só agregados: nenhum registro, host, URL ou secret. Banco descartável; nada é aplicado em produção ou staging.",
    ];
    writeFileSync(process.env.REHEARSAL_EVIDENCE_PATH || "migration-rehearsal-evidence.md", `${lines.join("\n")}\n`);
  };
  if ("errors" in cfg) {
    for (const e of cfg.errors) console.error(`❌ ${e}`);
    rows.push(["Etapa que falhou", step]);
    write("FAIL", cfg.errors.map((e) => `- ${e}`));
    return 1;
  }
  let connection: mysql.Connection | null = null;
  let prefixDir = "";
  try {
    step = "conexão TLS ao destino";
    connection = await mysql.createConnection({
      host: cfg.target.host, port: cfg.target.port, user: cfg.target.user, password: cfg.target.password, database: cfg.target.database,
      ssl: { ca: cfg.ca, rejectUnauthorized: true, verifyIdentity: false }, multipleStatements: false,
    });
    step = "pré-flight do destino";
    const tls = await one(connection, "SHOW SESSION STATUS LIKE 'Ssl_version'");
    const id = await one(connection, "SELECT @@server_uuid AS u, DATABASE() AS d, VERSION() AS v");
    // O UUID do destino nunca é registrado; no Actions ele é mascarado antes de qualquer outra saída.
    if (process.env.GITHUB_ACTIONS === "true" && id.u) process.stdout.write(`::add-mask::${String(id.u)}\n`);
    const tables = await one(connection, "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()");
    const lock = await one(connection, "SELECT IS_USED_LOCK(?) AS l", [MIGRATION_LOCK_NAME]);
    const ledger = await ledgerFacts(connection);
    const facts: PreflightFacts = {
      tlsVersion: String(tls?.Value ?? ""), serverUuid: String(id.u ?? ""), currentDatabase: String(id.d ?? ""), tables: Number(tables.n),
      ledgerPresent: ledger.present, ledgerRows: ledger.rows, ledgerLastCreatedAt: ledger.last, lockFree: lock.l === null,
    };
    rows.push(["MySQL do destino", String(id.v)], ["CA do destino (SHA-256)", caFingerprint(cfg.ca)], ["TLS no destino", `VERIFY_CA com a CA do destino; ${facts.tlsVersion || "sem TLS"}; hostname não conferido`]);
    const refusals = preflightRefusals(facts, cfg, journal);
    if (refusals.length > 0) {
      for (const r of refusals) console.error(`❌ ${r}`);
      rows.push(["Etapa que falhou", step]);
      write("FAIL", refusals.map((r) => `- ${r}`));
      return 1;
    }
    log(`Pré-flight OK: ${facts.tables} tabelas, ledger ${facts.ledgerRows} linhas, TLS ${facts.tlsVersion}.`);
    const expected = expectedLedger(MIGRATIONS_FOLDER, journal);
    const hashesBefore = await ledgerHashes(connection);
    rows.push(
      ["Tabelas antes", String(facts.tables)],
      ["Ledger antes (linhas / último created_at)", `${facts.ledgerRows} / ${facts.ledgerLastCreatedAt ?? "-"}`],
      ["Hash agregado do ledger antes", aggregateHash(hashesBefore)],
      ["Hashes do ledger antes que não estão no journal do código", String(hashesBefore.filter((h) => !expected.hashes.includes(h)).length)],
    );
    const before = await collectReleaseEvidence(connection);

    step = `fase 1 (até a anterior a ${cfg.timedTag})`;
    prefixDir = prefixFolder(MIGRATIONS_FOLDER, journal, cfg.timedTag);
    let t0 = Date.now();
    await migrateWithAdvisoryLock(connection, log, { migrationsFolder: prefixDir });
    const phase1 = Date.now() - t0;
    const mid = await ledgerFacts(connection);

    step = `fase 2 (${cfg.timedTag} em diante)`;
    t0 = Date.now();
    await migrateWithAdvisoryLock(connection, log);
    const phase2 = Date.now() - t0;

    step = "validações pós-ensaio";
    const after = await collectReleaseEvidence(connection);
    const ledgerAfter = await ledgerFacts(connection);
    const hashesAfter = await ledgerHashes(connection);
    const problems = await collectSchemaProblems(connection);
    const nature = await one(connection, "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_template_bindings' AND COLUMN_NAME = 'scope_nature'");
    const uq = await one(connection, "SELECT COUNT(*) AS n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_template_bindings' AND INDEX_NAME = 'uq_itb_active_scope' AND NON_UNIQUE = 0");
    const v = verdict({
      before, after, ledgerLastAfter: ledgerAfter.last, journalLast: journal[journal.length - 1].when,
      schemaProblems: problems.length, scopeNaturePresent: Number(nature.n) > 0, uniqueKeyPresent: Number(uq.n) > 0,
    });
    rows.push(
      [`Fase 1 — até a anterior a ${cfg.timedTag} (ms)`, `${phase1} (ledger ${facts.ledgerRows} → ${mid.rows})`],
      [`Fase 2 — ${cfg.timedTag} em diante (ms)`, `${phase2} (ledger ${mid.rows} → ${ledgerAfter.rows})`],
      ["Migrations aplicadas neste ensaio", ledgerAfter.rows === facts.ledgerRows ? "0 — nada pendente (nada foi medido)" : String(ledgerAfter.rows - facts.ledgerRows)],
      ["Ledger depois (linhas / último created_at)", `${ledgerAfter.rows} / ${ledgerAfter.last ?? "-"}`],
      ["Hash agregado do ledger depois", aggregateHash(hashesAfter)],
      ["Hash agregado esperado (journal do código)", `${expected.aggregate} (${aggregateHash(hashesAfter) === expected.aggregate ? "igual" : "DIFERENTE — comparar linha a linha"})`],
      ["Problemas do validador de schema do boot", String(problems.length)],
      ["Vínculos antes → depois", before.bindings && after.bindings ? `${before.bindings.total} → ${after.bindings.total}` : "tabela ausente"],
      ["Duplicidades de chave ativa depois", after.bindings ? String(after.bindings.duplicateActiveKeys) : "-"],
      ["Fingerprint das chaves antes = depois", before.bindings && after.bindings ? String(before.bindings.keyFingerprint === after.bindings.keyFingerprint) : "-"],
      ["Duração total (ms)", String(Date.now() - started)],
    );
    write(v.pass ? "PASS" : "FAIL", v.failures.map((x) => `- ${x}`));
    for (const x of v.failures) console.error(`❌ ${x}`);
    log(v.pass ? "✅ Ensaio PASS." : "Ensaio FAIL.");
    return v.pass ? 0 : 1;
  } catch (err) {
    const name = err instanceof Error ? err.name : "erro";
    const code = (err as { code?: string }).code ?? "";
    console.error(`❌ Falha na etapa '${step}' (${name}${code ? ` ${code}` : ""}).`);
    rows.push(["Etapa que falhou", step], ["Erro", `${name}${code ? ` ${code}` : ""}`]);
    write("FAIL");
    return 1;
  } finally {
    if (connection) await connection.end().catch(() => {});
    if (prefixDir) rmSync(prefixDir, { recursive: true, force: true });
  }
}

const invokedDirectly = typeof process.argv[1] === "string" && /migration-rehearsal(\.ts|\.js|\.mts)?$/.test(process.argv[1]);
if (invokedDirectly) {
  main().then((code) => process.exit(code)).catch(() => { console.error("❌ Ensaio interrompido."); process.exit(1); });
}
