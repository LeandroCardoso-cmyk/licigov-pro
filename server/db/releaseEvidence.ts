/**
 * CONTRACTUAL-CLOSURE-01 — evidência SOMENTE LEITURA do release de migrations (antes/depois, dentro do advisory lock).
 *
 * Registra no log do Pre-Deploy, sem dado pessoal nem conteúdo institucional:
 *  - ledger do Drizzle: quantidade de linhas e o `created_at` da última migration aplicada;
 *  - `institutional_template_bindings`: total, ativos, presença de `scope_nature`, duplicidades de chave ativa por órgão e o
 *    SHA-256 dos pares (id, active_scope_key) ordenados — fingerprint determinístico que prova "chaves byte a byte iguais".
 *
 * NUNCA bloqueia nem altera o release: qualquer falha vira uma linha "evidência indisponível". Só SELECTs.
 */
import { createHash } from "crypto";
import type mysql from "mysql2/promise";
import type { RowDataPacket } from "mysql2";

type LogFn = (msg: string) => void;

export interface ReleaseEvidence {
  readonly ledgerRows: number;
  readonly lastMigrationCreatedAt: string | null;
  readonly bindings: null | {
    readonly total: number;
    readonly active: number;
    readonly hasScopeNature: boolean;
    readonly duplicateActiveKeys: number;
    readonly keyFingerprint: string;
  };
}

async function q(connection: mysql.Connection, sql: string, params: unknown[] = []): Promise<RowDataPacket[]> {
  const [rows] = await connection.query<RowDataPacket[]>(sql, params);
  return rows;
}

export async function collectReleaseEvidence(connection: mysql.Connection): Promise<ReleaseEvidence> {
  const ledger = (await q(connection, "SELECT COUNT(*) AS n, MAX(created_at) AS last FROM __drizzle_migrations"))[0];
  const tableRows = await q(connection, "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_template_bindings'");
  let bindings: ReleaseEvidence["bindings"] = null;
  if (Number(tableRows[0].n) > 0) {
    const col = await q(connection, "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_template_bindings' AND COLUMN_NAME = 'scope_nature'");
    const keys = await q(connection, "SELECT id, active, active_scope_key AS k FROM institutional_template_bindings ORDER BY id");
    const dup = await q(connection, `SELECT COUNT(*) AS n FROM (SELECT organization_id, active_scope_key FROM institutional_template_bindings
      WHERE active_scope_key IS NOT NULL GROUP BY organization_id, active_scope_key HAVING COUNT(*) > 1) d`);
    const h = createHash("sha256");
    for (const r of keys) h.update(`${String(r.id)}\t${r.k === null ? "∅" : String(r.k)}\n`);
    bindings = {
      total: keys.length,
      active: keys.filter((r) => Number(r.active) === 1).length,
      hasScopeNature: Number(col[0].n) > 0,
      duplicateActiveKeys: Number(dup[0].n),
      keyFingerprint: h.digest("hex"),
    };
  }
  return { ledgerRows: Number(ledger.n), lastMigrationCreatedAt: ledger.last === null || ledger.last === undefined ? null : String(ledger.last), bindings };
}

/** Linha única de log (sem segredo, sem dado pessoal). Best-effort: falha ⇒ "indisponível", nunca exceção. */
export async function logReleaseEvidence(connection: mysql.Connection, phase: "antes" | "depois", log: LogFn): Promise<ReleaseEvidence | null> {
  try {
    const e = await collectReleaseEvidence(connection);
    const b = e.bindings;
    log(`[evidência ${phase}] ledger=${e.ledgerRows} ultima_migration_created_at=${e.lastMigrationCreatedAt ?? "-"} `
      + (b ? `bindings_total=${b.total} bindings_ativos=${b.active} scope_nature=${b.hasScopeNature ? "presente" : "ausente"} `
        + `duplicidades_chave_ativa=${b.duplicateActiveKeys} fingerprint_chaves=sha256:${b.keyFingerprint}` : "bindings=tabela_ausente"));
    return e;
  } catch (err) {
    log(`[evidência ${phase}] indisponível (${err instanceof Error ? err.name : "erro"}) — release segue sem esta evidência`);
    return null;
  }
}
