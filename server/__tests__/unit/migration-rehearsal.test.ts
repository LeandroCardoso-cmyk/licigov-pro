/**
 * PROD-DATA-GATE-01 — regras puras do ensaio de migrations (scripts/ops/migration-rehearsal.ts) e a ligação com o
 * workflow. Só valores sintéticos; a prova com banco real (fixture TLS) está em scripts/ops/migration-rehearsal-fixture.ts.
 */
import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  aggregateHash, caFingerprint, expectedLedger, parseMysqlUrl, preflightRefusals, prefixFolder, readJournal, resolveRehearsalConfig, verdict,
  type PreflightFacts,
} from "../../../scripts/ops/migration-rehearsal";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const DRZ = path.join(ROOT, "drizzle");
const JOURNAL = readJournal(DRZ);
const CA = "-----BEGIN CERTIFICATE-----\nSINTETICA\n-----END CERTIFICATE-----";
const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";
const REMOTE = {
  REHEARSAL_MODE: "remote", DB_TARGET: "production", RESTORE_TARGET_URL: "mysql://u:p/a@ss@drill.proxy.invalid:43003/licigov_restore_drill",
  RESTORE_DB_SSL_CA: CA, REHEARSAL_FORBIDDEN_SERVER_UUIDS: `${UUID_A}, ${UUID_B}`,
};
const errs = (env: Record<string, string>) => {
  const r = resolveRehearsalConfig(env, JOURNAL);
  return "errors" in r ? r.errors.join(" | ") : "";
};

describe("parseMysqlUrl", () => {
  it("senha com '/' e '@' (último @) e porta padrão", () => {
    expect(parseMysqlUrl("mysql://u:p/a@ss@Host.Example:5/licigov_restore_drill?ssl=1")).toEqual({ user: "u", password: "p/a@ss", host: "host.example", port: 5, database: "licigov_restore_drill" });
    expect(parseMysqlUrl("mysql://u:p@h/db")?.port).toBe(3306);
    expect(parseMysqlUrl("postgres://u:p@h/db")).toBeNull();
  });
});

describe("resolveRehearsalConfig — recusas antes de conectar", () => {
  it("configuração remota completa ⇒ aceita, alvo = última migration do journal", () => {
    const r = resolveRehearsalConfig(REMOTE, JOURNAL);
    expect("errors" in r).toBe(false);
    if (!("errors" in r)) {
      expect(r.timedTag).toBe(JOURNAL[JOURNAL.length - 1].tag);
      expect(r.forbiddenUuids).toEqual([UUID_A, UUID_B]);
      expect(r.environment).toBe("production");
    }
  });
  it.each([
    ["modo inválido", { REHEARSAL_MODE: "prod" }, "REHEARSAL_MODE"],
    ["remote sem ambiente do seletor", { DB_TARGET: "" }, "DB_TARGET"],
    ["destino ausente", { RESTORE_TARGET_URL: "" }, "RESTORE_TARGET_URL ausente"],
    ["destino malformado (host = usuário)", { RESTORE_TARGET_URL: "mysql://root@root/licigov_restore_drill" }, "malformada"],
    ["banco não descartável", { RESTORE_TARGET_URL: "mysql://u:p@drill.proxy.invalid:1/railway" }, "licigov_restore_drill"],
    ["sufixo inválido", { RESTORE_TARGET_URL: "mysql://u:p@drill.proxy.invalid:1/licigov_restore_drillx" }, "licigov_restore_drill"],
    ["remote em loopback", { RESTORE_TARGET_URL: "mysql://u:p@127.0.0.1:3306/licigov_restore_drill" }, "loopback"],
    ["remote em 127.x", { RESTORE_TARGET_URL: "mysql://u:p@127.0.1.1:3306/licigov_restore_drill" }, "loopback"],
    ["remote em 0.0.0.0", { RESTORE_TARGET_URL: "mysql://u:p@0.0.0.0:3306/licigov_restore_drill" }, "loopback"],
    ["CA ausente", { RESTORE_DB_SSL_CA: "" }, "RESTORE_DB_SSL_CA ausente"],
    ["CA com chave privada", { RESTORE_DB_SSL_CA: `${CA}\n-----BEGIN PRIVATE KEY-----` }, "chave privada"],
    ["CA não PEM", { RESTORE_DB_SSL_CA: "abc" }, "não é um certificado PEM"],
    ["UUIDs proibidos ausentes", { REHEARSAL_FORBIDDEN_SERVER_UUIDS: "" }, "REHEARSAL_FORBIDDEN_SERVER_UUIDS vazio"],
    ["UUID proibido inválido", { REHEARSAL_FORBIDDEN_SERVER_UUIDS: "prod" }, "não é UUID"],
    ["só 1 UUID proibido (SEG-02 exige produção e staging)", { REHEARSAL_FORBIDDEN_SERVER_UUIDS: UUID_A }, "exatamente 2"],
    ["3 UUIDs proibidos", { REHEARSAL_FORBIDDEN_SERVER_UUIDS: `${UUID_A},${UUID_B},33333333-3333-4333-8333-333333333333` }, "exatamente 2"],
    ["UUID proibido repetido (inclusive caixa diferente)", { REHEARSAL_FORBIDDEN_SERVER_UUIDS: `${UUID_A},${UUID_A.toUpperCase()}` }, "repetido"],
    ["migration medida inexistente", { REHEARSAL_TIMED_TAG: "9999_x" }, "REHEARSAL_TIMED_TAG"],
  ])("%s", (_n, patch, msg) => {
    expect(errs({ ...REMOTE, ...patch })).toContain(msg);
  });
  it("fixture só aceita loopback e não exige DB_TARGET", () => {
    const fx = { ...REMOTE, REHEARSAL_MODE: "fixture", DB_TARGET: "" };
    expect(errs(fx)).toContain("loopback");
    expect(errs({ ...fx, RESTORE_TARGET_URL: "mysql://u:p@127.0.0.1:3306/licigov_restore_drill_fx" })).toBe("");
  });
  it("mensagens de recusa nunca contêm a senha nem o host", () => {
    const all = errs({ ...REMOTE, RESTORE_TARGET_URL: "mysql://u:SENHA-SINT@drill.proxy.invalid:1/railway", REHEARSAL_FORBIDDEN_SERVER_UUIDS: "" });
    expect(all).not.toContain("SENHA-SINT");
    expect(all).not.toContain("drill.proxy.invalid");
  });
});

describe("preflightRefusals — destino conectado", () => {
  const cfg = { forbiddenUuids: [UUID_A], target: { user: "u", password: "p", host: "h", port: 1, database: "licigov_restore_drill" } };
  const ok: PreflightFacts = { tlsVersion: "TLSv1.3", serverUuid: UUID_B, currentDatabase: "licigov_restore_drill", tables: 312, ledgerPresent: true, ledgerRows: 320, ledgerLastCreatedAt: 1792505053795, lockFree: true };
  it("destino restaurado, isolado e com TLS ⇒ sem recusas", () => expect(preflightRefusals(ok, cfg, JOURNAL)).toEqual([]));
  it.each([
    ["sem TLS", { tlsVersion: "" }, "sem TLS"],
    ["UUID da origem/staging", { serverUuid: UUID_A.toUpperCase() }, "PROIBIDOS"],
    ["UUID ilegível", { serverUuid: "x" }, "ilegível"],
    ["banco da sessão diferente", { currentDatabase: "railway" }, "Banco da sessão"],
    ["destino vazio", { tables: 0 }, "Destino vazio"],
    ["sem ledger", { ledgerPresent: false, ledgerRows: 0 }, "Ledger do Drizzle ausente"],
    ["ledger mais novo que o código", { ledgerLastCreatedAt: JOURNAL[JOURNAL.length - 1].when + 1 }, "mais novo"],
    ["lock em uso", { lockFree: false }, "Lock de release"],
  ])("%s ⇒ recusa", (_n, patch, msg) => {
    expect(preflightRefusals({ ...ok, ...patch }, cfg, JOURNAL).join(" | ")).toContain(msg);
  });
});

describe("verdict — critérios de PASS", () => {
  const ev = (b: { total: number; dup: number; fp: string } | null) => ({ ledgerRows: 0, lastMigrationCreatedAt: null,
    bindings: b ? { total: b.total, active: b.total, hasScopeNature: true, duplicateActiveKeys: b.dup, keyFingerprint: b.fp } : null });
  const base = { before: ev({ total: 6, dup: 0, fp: "a" }), after: ev({ total: 6, dup: 0, fp: "a" }), ledgerLastAfter: 5, journalLast: 5, schemaProblems: 0, scopeNaturePresent: true, uniqueKeyPresent: true };
  it("tudo igual ⇒ PASS", () => expect(verdict(base)).toEqual({ pass: true, failures: [] }));
  it.each([
    ["ledger não chega ao fim", { ledgerLastAfter: 4 }],
    ["schema com problema", { schemaProblems: 1 }],
    ["sem scope_nature", { scopeNaturePresent: false }],
    ["sem índice único", { uniqueKeyPresent: false }],
    ["duplicidade", { after: ev({ total: 6, dup: 1, fp: "a" }) }],
    ["fingerprint mudou", { after: ev({ total: 6, dup: 0, fp: "b" }) }],
    ["quantidade mudou", { after: ev({ total: 5, dup: 0, fp: "a" }) }],
  ])("%s ⇒ FAIL", (_n, patch) => expect(verdict({ ...base, ...patch }).pass).toBe(false));
});

describe("ledger esperado e prefixo do journal", () => {
  it("agregado da cadeia já publicada bate com o valor do roteiro (329 migrations, até a 0328)", () => {
    // Migration nova entra DEPOIS deste prefixo e não altera o valor publicado; mexer em qualquer uma das 329 altera.
    const published = JOURNAL.slice(0, 329);
    expect(published[328]!.tag).toBe("0328_institutional_template_scope_nature");
    expect(expectedLedger(DRZ, published).aggregate).toBe("8dc8a81f1fd0fcdffc88ad4853e42c535b115661494a0a6453951820dde87c98");
    expect(aggregateHash([])).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
  it("prefixo para a migration medida contém exatamente as anteriores", () => {
    const tag = JOURNAL[JOURNAL.length - 1].tag;
    const dir = prefixFolder(DRZ, JOURNAL, tag);
    try {
      const j = readJournal(dir);
      expect(j.length).toBe(JOURNAL.length - 1);
      expect(j.some((e) => e.tag === tag)).toBe(false);
      expect(readdirSync(dir).filter((f) => f.endsWith(".sql")).length).toBe(JOURNAL.length - 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("workflow — ensaio só por dispatch, depois do drill, pelo seletor", () => {
  const yml = readFileSync(path.join(ROOT, ".github/workflows/db-backup.yml"), "utf8");
  const job = yml.slice(yml.indexOf("  migration-rehearsal:"));
  it("dispatch-only, opt-in, depende do backup e do drill PASS do mesmo run", () => {
    expect(job).toContain("needs: [backup, restore-drill]");
    expect(job).toContain("if: ${{ github.event_name == 'workflow_dispatch' && inputs.run_restore_drill && inputs.run_migration_rehearsal }}");
    expect(yml).toMatch(/run_migration_rehearsal:\n\s+description:[^\n]*\n\s+type: boolean\n\s+default: false/);
  });
  it("SEG-02: UUIDs proibidos só por secret (drill e ensaio), nunca por input público", () => {
    expect(yml).not.toMatch(/forbidden_server_uuids|inputs\.forbidden/);
    expect(job).toContain("REHEARSAL_FORBIDDEN_SERVER_UUIDS: ${{ secrets.REHEARSAL_FORBIDDEN_SERVER_UUIDS }}");
    const drill = yml.slice(yml.indexOf("  restore-drill:"), yml.indexOf("  migration-rehearsal:"));
    expect(drill).toContain("REHEARSAL_FORBIDDEN_SERVER_UUIDS: ${{ secrets.REHEARSAL_FORBIDDEN_SERVER_UUIDS }}");
    const backup = yml.slice(yml.indexOf("  backup:"), yml.indexOf("  restore-drill:"));
    expect(backup).not.toContain("REHEARSAL_FORBIDDEN_SERVER_UUIDS"); // backup agendado sem requisito novo
  });
  it("passa pelo seletor (rehearsal) e em modo remote; sem chave de cifra nem DATABASE_URL", () => {
    expect(job).toContain("select-db-target.sh rehearsal --");
    expect(job).toContain('REHEARSAL_MODE: "remote"');
    expect(job).not.toMatch(/BACKUP_ENCRYPTION_KEY|[^_]DATABASE_URL: \$\{\{/);
  });
});

describe("caFingerprint — identidade pública da CA do destino na evidência", () => {
  it("certificado ilegível ⇒ 'ilegível' (nunca lança nem ecoa o conteúdo)", () => {
    expect(caFingerprint(CA)).toBe("ilegível");
  });
  it("certificado real ⇒ mesmo SHA-256 do openssl (o operador confere com o fingerprint anotado)", () => {
    const d = mkdtempSync(path.join(tmpdir(), "reh-ca-"));
    try {
      const crt = path.join(d, "ca.pem");
      const g = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(d, "k.pem"), "-out", crt, "-days", "1", "-subj", "/CN=reh"], { encoding: "utf8" });
      expect(g.status).toBe(0);
      const o = spawnSync("openssl", ["x509", "-noout", "-fingerprint", "-sha256", "-in", crt], { encoding: "utf8" });
      expect(caFingerprint(readFileSync(crt, "utf8"))).toBe(o.stdout.trim().split("=")[1]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
