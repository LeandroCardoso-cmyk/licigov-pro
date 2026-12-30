/**
 * EXP-V21 B1 — persistência MySQL do MCP Gateway (tabelas da migration 0330, escrita pela C1).
 *
 * SQL sempre parametrizado. As datas entram e saem como texto UTC com milissegundos, sem depender do fuso do driver. Uso único por
 * UPDATE condicional dentro de transação; a linha da conexão é travada antes, para que revogar e renovar não se cruzem.
 */
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "./connection";
import { isDuplicateKeyError } from "./controlCenterShared";
import { activityLogs } from "../../drizzle/schema";
import { runTransactionWithDeadlockRetry } from "../services/transactionDeadlockRetry";
import { isMcpScope, type McpScope } from "../domain/mcp/scopes";
import type {
  McpAppPolicy, McpAuthorizationCode, McpConnection, McpConnectionStatus, McpOrgPolicy, McpAccessLogEntry, McpOutcome, McpStore, McpStoredLogEntry, McpTokenRow,
} from "../domain/mcp/store";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Executor = Pick<Db, "execute">;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Row = Record<string, unknown>;

const toDb = (d: Date): string => d.toISOString().slice(0, 23).replace("T", " ");
const fromDb = (v: unknown): Date => new Date(`${String(v).replace(" ", "T")}Z`);
const fromDbOrNull = (v: unknown): Date | null => (v == null ? null : fromDb(v));
const utc = (column: string): SQL => sql.raw(`DATE_FORMAT(\`${column}\`, '%Y-%m-%d %H:%i:%s.%f') AS \`${column}\``);

async function db(): Promise<Db> {
  const d = await getDb();
  if (!d) throw new Error("Database not available");
  return d;
}

async function rows(ex: Executor, query: SQL): Promise<Row[]> {
  const [r] = await ex.execute(query);
  return r as unknown as Row[];
}

async function affected(ex: Executor, query: SQL): Promise<number> {
  const [r] = await ex.execute(query);
  return Number((r as unknown as { affectedRows?: number }).affectedRows ?? 0);
}

function parseJsonArray(v: unknown): string[] {
  const parsed: unknown = typeof v === "string" ? JSON.parse(v) : v;
  return Array.isArray(parsed) ? parsed.map(String) : [];
}

const CONNECTION_COLUMNS = sql.join([
  sql.raw("`id`, `organization_id`, `user_id`, `client_id`, `client_name`, `scopes`, `resource`, `session_amr`, `token_version`, `status`, `revoked_reason`, `grant_key`"),
  utc("created_at"), utc("expires_at"), utc("last_used_at"), utc("revoked_at"),
], sql.raw(", "));

function toConnection(r: Row): McpConnection {
  const amr = parseJsonArray(r.session_amr)[0];
  return {
    id: String(r.id), organizationId: Number(r.organization_id), userId: Number(r.user_id), clientId: String(r.client_id),
    clientName: String(r.client_name), scopes: parseJsonArray(r.scopes).filter(isMcpScope), resource: String(r.resource),
    sessionAmr: amr === "mfa" || amr === "pwd" ? amr : null, tokenVersion: Number(r.token_version),
    grantKey: r.grant_key == null ? null : String(r.grant_key),
    status: String(r.status) as McpConnectionStatus, createdAt: fromDb(r.created_at), expiresAt: fromDb(r.expires_at),
    lastUsedAt: fromDbOrNull(r.last_used_at), revokedAt: fromDbOrNull(r.revoked_at),
    revokedReason: r.revoked_reason == null ? null : String(r.revoked_reason),
  };
}

async function insertTokens(ex: Executor, tokens: readonly Omit<McpTokenRow, "consumedAt">[], now: Date): Promise<void> {
  for (const t of tokens) {
    await ex.execute(sql`INSERT INTO mcp_tokens (token_hash, connection_id, organization_id, kind, expires_at, created_at)
      VALUES (${t.tokenHash}, ${t.connectionId}, ${t.organizationId}, ${t.kind}, ${toDb(t.expiresAt)}, ${toDb(now)})`);
  }
}

/** Trava a conexão e confirma que ela aceita novos tokens. */
async function lockUsableConnection(tx: Executor, connectionId: string, allowed: readonly McpConnectionStatus[], now: Date): Promise<boolean> {
  const [c] = await rows(tx, sql`SELECT status, ${utc("expires_at")} FROM mcp_connections WHERE id = ${connectionId} FOR UPDATE`);
  return !!c && allowed.includes(String(c.status) as McpConnectionStatus) && fromDb(c.expires_at) > now;
}

/** Transação inteira, repetida se o banco a desfizer por deadlock. */
async function transaction<T>(label: string, organizationId: number | undefined, run: (tx: Tx) => Promise<T>): Promise<T> {
  const d = await db();
  return runTransactionWithDeadlockRetry({ label, organizationId }, () => d.transaction(run));
}

/**
 * A habilitação só vale sob a MESMA versão da política geral em que foi decidida. Quem muda a política por aqui atualiza as duas juntas;
 * um build anterior, que não conhece esta tabela, muda só a geral, e o aplicativo amanhece desligado em vez de voltar com o que era antigo.
 */
const APP_POLICY = sql.raw(`SELECT a.client_id, a.scopes, a.row_version, (a.enabled = 1 AND g.row_version <=> a.general_row_version) AS enabled
  FROM mcp_org_app_policies a LEFT JOIN mcp_org_policies g ON g.organization_id = a.organization_id`);
const toAppPolicy = (r: Row): McpAppPolicy => ({ enabled: Number(r.enabled) === 1, scopes: parseJsonArray(r.scopes).filter(isMcpScope), rowVersion: Number(r.row_version) });

async function endAppConnections(tx: Executor, p: { organizationId: number; clientId: string; userId: number; reason: string; now: Date }): Promise<number> {
  // Uma a uma, pela chave primária: não trava conexão de outro aplicativo. A que nascer no meio-tempo não vale, porque a versão já subiu.
  const ids = await rows(tx, sql`SELECT id FROM mcp_connections WHERE organization_id = ${p.organizationId} AND client_id = ${p.clientId} AND status <> 'revoked' ORDER BY id`);
  let ended = 0;
  for (const { id } of ids) {
    ended += await affected(tx, sql`UPDATE mcp_connections SET status = 'revoked', revoked_at = ${toDb(p.now)}, revoked_by_user_id = ${p.userId}, revoked_reason = ${p.reason}
      WHERE id = ${String(id)} AND status <> 'revoked'`);
  }
  return ended;
}

export interface McpInvalidatedApp { readonly clientId: string; readonly rowVersion: number | null; readonly endedConnections: number }

/**
 * Invalida o que já foi consentido para os aplicativos, sem mexer na decisão do órgão: a versão sobe e as conexões terminam. Roda na
 * transação de quem mudou a liberação da plataforma, para que religar nunca reative conexão antiga. Devolve o que mudou, para a trilha.
 */
export async function invalidateAppGrants(tx: Executor, p: { organizationId: number; clientIds: readonly string[]; userId: number; correlationId: string; now: Date }): Promise<McpInvalidatedApp[]> {
  await rows(tx, sql`SELECT row_version FROM mcp_org_policies WHERE organization_id = ${p.organizationId} FOR UPDATE`); // mesma trava de `saveAppPolicy`
  const out: McpInvalidatedApp[] = [];
  for (const clientId of p.clientIds) {
    await tx.execute(sql`UPDATE mcp_org_app_policies SET row_version = row_version + 1, updated_by_user_id = ${p.userId}, correlation_id = ${p.correlationId}, updated_at = ${toDb(p.now)}
      WHERE organization_id = ${p.organizationId} AND client_id = ${clientId}`);
    const [r] = await rows(tx, sql`SELECT row_version FROM mcp_org_app_policies WHERE organization_id = ${p.organizationId} AND client_id = ${clientId}`);
    out.push({ clientId, rowVersion: r ? Number(r.row_version) : null, endedConnections: await endAppConnections(tx, { ...p, clientId, reason: "liberacao_alterada" }) });
  }
  return out;
}

interface AppChange {
  readonly organizationId: number; readonly clientId: string; readonly before: McpAppPolicy | null; readonly after: McpAppPolicy;
  readonly actor: { readonly userId: number; readonly name: string | null; readonly email: string | null; readonly role: string | null };
  readonly correlationId: string; readonly now: Date;
}

/** Encerra as conexões anteriores e grava as duas trilhas: a do órgão (antes e depois) e a de assistentes. */
async function recordAppChange(tx: Tx, c: AppChange): Promise<void> {
  const ended = await endAppConnections(tx, { organizationId: c.organizationId, clientId: c.clientId, userId: c.actor.userId, reason: c.after.enabled ? "habilitacao_alterada" : "aplicativo_desligado", now: c.now });
  await tx.insert(activityLogs).values({
    organizationId: c.organizationId, processId: null, userId: c.actor.userId, actorName: c.actor.name, actorEmail: c.actor.email, actorRole: c.actor.role,
    sourceContext: "api", action: c.after.enabled ? "mcp_app_enabled" : "mcp_app_disabled", entityType: "mcp_app_policy", entityId: null, correlationId: c.correlationId,
    details: JSON.stringify({ clientId: c.clientId, before: c.before, after: c.after, endedConnections: ended }),
  });
  await insertLog(tx, {
    organizationId: c.organizationId, userId: c.actor.userId, connectionId: "", clientId: c.clientId, tool: c.after.enabled ? "aplicativo.ligado" : "aplicativo.desligado",
    outcome: "ok", errorCode: null, objectRef: c.after.scopes.join(" ").slice(0, 128) || null, correlationId: c.correlationId, durationMs: 0,
  }, c.now);
}

async function insertLog(ex: Executor, e: McpAccessLogEntry, now: Date): Promise<void> {
  await ex.execute(sql`INSERT INTO mcp_access_log
    (organization_id, user_id, connection_id, client_id, tool, outcome, error_code, object_ref, correlation_id, duration_ms, created_at)
    VALUES (${e.organizationId}, ${e.userId}, ${e.connectionId}, ${e.clientId}, ${e.tool}, ${e.outcome}, ${e.errorCode}, ${e.objectRef}, ${e.correlationId}, ${e.durationMs}, ${toDb(now)})`);
}

const sameScopes = (a: readonly McpScope[], b: readonly McpScope[]): boolean => a.length === b.length && a.every((s) => b.includes(s));

export const mysqlMcpStore: McpStore = {
  async getPolicy(organizationId): Promise<McpOrgPolicy | null> {
    const [r] = await rows(await db(), sql`SELECT organization_id, enabled, write_enabled, row_version FROM mcp_org_policies WHERE organization_id = ${organizationId}`);
    return r ? { organizationId: Number(r.organization_id), enabled: Number(r.enabled) === 1, writeEnabled: Number(r.write_enabled) === 1, rowVersion: Number(r.row_version) } : null;
  },

  async savePolicy(p) {
    const d = await db();
    if (p.expectedRowVersion === 0) {
      try {
        await d.execute(sql`INSERT INTO mcp_org_policies (organization_id, enabled, write_enabled, row_version, updated_by_user_id, correlation_id)
          VALUES (${p.organizationId}, ${p.enabled}, ${p.writeEnabled}, 1, ${p.userId}, ${p.correlationId})`);
        return true;
      } catch (err) {
        if (isDuplicateKeyError(err)) return false;
        throw err;
      }
    }
    return transaction("mcp.savePolicy", p.organizationId, async (tx) => {
      const saved = await affected(tx, sql`UPDATE mcp_org_policies SET enabled = ${p.enabled}, write_enabled = ${p.writeEnabled}, row_version = row_version + 1,
        updated_by_user_id = ${p.userId}, correlation_id = ${p.correlationId}, updated_at = UTC_TIMESTAMP(3)
        WHERE organization_id = ${p.organizationId} AND row_version = ${p.expectedRowVersion}`) === 1;
      if (!saved) return false;
      if (p.enabled) { // só mudou a escrita: a habilitação que valia continua valendo
        await tx.execute(sql`UPDATE mcp_org_app_policies SET general_row_version = ${p.expectedRowVersion + 1} WHERE organization_id = ${p.organizationId} AND general_row_version = ${p.expectedRowVersion}`);
        return true;
      }
      const now = new Date();
      for (const r of await rows(tx, sql`SELECT client_id, enabled, scopes, row_version FROM mcp_org_app_policies WHERE organization_id = ${p.organizationId} AND enabled = 1 FOR UPDATE`)) {
        const clientId = String(r.client_id);
        const before = toAppPolicy(r);
        await tx.execute(sql`UPDATE mcp_org_app_policies SET enabled = 0, row_version = row_version + 1, updated_by_user_id = ${p.userId}, correlation_id = ${p.correlationId}, updated_at = ${toDb(now)}
          WHERE organization_id = ${p.organizationId} AND client_id = ${clientId}`);
        await recordAppChange(tx, {
          organizationId: p.organizationId, clientId, before, after: { ...before, enabled: false, rowVersion: before.rowVersion + 1 },
          actor: { userId: p.userId, name: p.actor?.name ?? null, email: p.actor?.email ?? null, role: p.actor?.role ?? null }, correlationId: p.correlationId, now,
        });
      }
      return true;
    });
  },

  async getAppPolicy(organizationId, clientId) {
    const [r] = await rows(await db(), sql`${APP_POLICY} WHERE a.organization_id = ${organizationId} AND a.client_id = ${clientId}`);
    return r ? toAppPolicy(r) : null;
  },

  async saveAppPolicy(p) {
    return transaction("mcp.saveAppPolicy", p.organizationId, async (tx) => {
      // A linha da política geral é a trava do órgão: serializa com outra mudança de aplicativo e com o desligamento geral.
      const [general] = await rows(tx, sql`SELECT enabled, row_version FROM mcp_org_policies WHERE organization_id = ${p.organizationId} FOR UPDATE`);
      const [r] = general ? await rows(tx, sql`${APP_POLICY} WHERE a.organization_id = ${p.organizationId} AND a.client_id = ${p.clientId}`) : [];
      const before = r ? toAppPolicy(r) : null;
      if ((before?.rowVersion ?? 0) !== p.expectedRowVersion) return "conflict";
      if (p.enabled && Number(general?.enabled ?? 0) !== 1) return "general_off";
      const scopes = p.enabled ? p.scopes : before?.scopes ?? [];
      if ((before?.enabled ?? false) === p.enabled && (!p.enabled || sameScopes(before?.scopes ?? [], scopes))) return "unchanged";
      await tx.execute(sql`INSERT INTO mcp_org_app_policies (organization_id, client_id, enabled, scopes, row_version, general_row_version, updated_by_user_id, correlation_id, created_at, updated_at)
        VALUES (${p.organizationId}, ${p.clientId}, ${p.enabled}, ${JSON.stringify(scopes)}, 1, ${Number(general?.row_version ?? 0)}, ${p.actor.userId}, ${p.correlationId}, ${toDb(p.now)}, ${toDb(p.now)})
        ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), scopes = VALUES(scopes), row_version = row_version + 1, general_row_version = VALUES(general_row_version), updated_by_user_id = VALUES(updated_by_user_id),
          correlation_id = VALUES(correlation_id), updated_at = VALUES(updated_at)`);
      await recordAppChange(tx, { ...p, before, after: { enabled: p.enabled, scopes, rowVersion: p.expectedRowVersion + 1 } });
      return "saved";
    });
  },

  async createConnectionWithCode(c, code) {
    await (await db()).transaction(async (tx) => {
      await tx.execute(sql`INSERT INTO mcp_connections
        (id, organization_id, user_id, client_id, client_name, scopes, resource, session_amr, token_version, status, created_at, expires_at, correlation_id, grant_key)
        VALUES (${c.id}, ${c.organizationId}, ${c.userId}, ${c.clientId}, ${c.clientName}, ${JSON.stringify(c.scopes)}, ${c.resource},
          ${c.sessionAmr ? JSON.stringify([c.sessionAmr]) : null}, ${c.tokenVersion}, 'pending', ${toDb(c.createdAt)}, ${toDb(c.expiresAt)}, ${c.correlationId}, ${c.grantKey})`);
      await tx.execute(sql`INSERT INTO mcp_authorization_codes
        (code_hash, connection_id, organization_id, client_id, redirect_uri, code_challenge, expires_at, created_at)
        VALUES (${code.codeHash}, ${c.id}, ${c.organizationId}, ${c.clientId}, ${code.redirectUri}, ${code.codeChallenge}, ${toDb(code.expiresAt)}, ${toDb(c.createdAt)})`);
    });
  },

  async getCode(codeHash): Promise<McpAuthorizationCode | null> {
    const [r] = await rows(await db(), sql`SELECT code_hash, connection_id, organization_id, client_id, redirect_uri, code_challenge,
      ${utc("expires_at")}, ${utc("consumed_at")} FROM mcp_authorization_codes WHERE code_hash = ${codeHash}`);
    return r ? {
      codeHash: String(r.code_hash), connectionId: String(r.connection_id), organizationId: Number(r.organization_id), clientId: String(r.client_id),
      redirectUri: String(r.redirect_uri), codeChallenge: String(r.code_challenge), expiresAt: fromDb(r.expires_at), consumedAt: fromDbOrNull(r.consumed_at),
    } : null;
  },

  async redeemCode(codeHash, now, tokens) {
    const connectionId = tokens[0]?.connectionId;
    if (!connectionId) return false;
    return transaction("mcp.redeemCode", tokens[0]?.organizationId, async (tx) => {
      if (!(await lockUsableConnection(tx, connectionId, ["pending"], now))) return false;
      const consumed = await affected(tx, sql`UPDATE mcp_authorization_codes SET consumed_at = ${toDb(now)}
        WHERE code_hash = ${codeHash} AND connection_id = ${connectionId} AND consumed_at IS NULL AND expires_at > ${toDb(now)}`);
      if (consumed !== 1) return false;
      await tx.execute(sql`UPDATE mcp_connections SET status = 'active' WHERE id = ${connectionId}`);
      await insertTokens(tx, tokens, now);
      return true;
    });
  },

  async getToken(tokenHash): Promise<McpTokenRow | null> {
    const [r] = await rows(await db(), sql`SELECT token_hash, connection_id, organization_id, kind, ${utc("expires_at")}, ${utc("consumed_at")}
      FROM mcp_tokens WHERE token_hash = ${tokenHash}`);
    return r ? {
      tokenHash: String(r.token_hash), connectionId: String(r.connection_id), organizationId: Number(r.organization_id),
      kind: String(r.kind) === "refresh" ? "refresh" : "access", expiresAt: fromDb(r.expires_at), consumedAt: fromDbOrNull(r.consumed_at),
    } : null;
  },

  async rotateRefresh(tokenHash, now, tokens) {
    const connectionId = tokens[0]?.connectionId;
    if (!connectionId) return false;
    return transaction("mcp.rotateRefresh", tokens[0]?.organizationId, async (tx) => {
      if (!(await lockUsableConnection(tx, connectionId, ["active"], now))) return false;
      const consumed = await affected(tx, sql`UPDATE mcp_tokens SET consumed_at = ${toDb(now)}
        WHERE token_hash = ${tokenHash} AND connection_id = ${connectionId} AND kind = 'refresh' AND consumed_at IS NULL AND expires_at > ${toDb(now)}`);
      if (consumed !== 1) return false;
      await insertTokens(tx, tokens, now);
      return true;
    });
  },

  async getConnection(id) {
    const [r] = await rows(await db(), sql`SELECT ${CONNECTION_COLUMNS} FROM mcp_connections WHERE id = ${id}`);
    return r ? toConnection(r) : null;
  },

  async listConnections(organizationId, userId) {
    const own = userId === undefined ? sql`` : sql` AND user_id = ${userId}`;
    return (await rows(await db(), sql`SELECT ${CONNECTION_COLUMNS} FROM mcp_connections
      WHERE organization_id = ${organizationId}${own} AND status <> 'pending' ORDER BY mcp_connections.created_at DESC, id LIMIT 200`)).map(toConnection);
  },

  async touchConnection(id, now) {
    await (await db()).execute(sql`UPDATE mcp_connections SET last_used_at = ${toDb(now)} WHERE id = ${id}`);
  },

  async revokeConnection(p) {
    const own = p.userId === undefined ? sql`` : sql` AND user_id = ${p.userId}`;
    const d = await db();
    await d.execute(sql`UPDATE mcp_connections SET status = 'revoked', revoked_at = ${toDb(p.now)}, revoked_by_user_id = ${p.revokedByUserId}, revoked_reason = ${p.reason}
      WHERE id = ${p.id} AND organization_id = ${p.organizationId}${own} AND status <> 'revoked'`);
    const found = await rows(d, sql`SELECT id FROM mcp_connections WHERE id = ${p.id} AND organization_id = ${p.organizationId}${own}`);
    return found.length === 1;
  },

  async appendLog(e) {
    await insertLog(await db(), e, new Date());
  },

  async listLog(organizationId, limit, userId): Promise<McpStoredLogEntry[]> {
    const own = userId === undefined ? sql`` : sql` AND user_id = ${userId}`;
    return (await rows(await db(), sql`SELECT organization_id, user_id, connection_id, client_id, tool, outcome, error_code, object_ref, correlation_id, duration_ms, ${utc("created_at")}
      FROM mcp_access_log WHERE organization_id = ${organizationId}${own} ORDER BY id DESC LIMIT ${sql.raw(String(Math.min(Math.max(Math.trunc(limit) || 1, 1), 200)))}`)).map((r) => ({
      organizationId: Number(r.organization_id), userId: Number(r.user_id), connectionId: String(r.connection_id), clientId: String(r.client_id),
      tool: String(r.tool), outcome: String(r.outcome) as McpOutcome, errorCode: r.error_code == null ? null : String(r.error_code),
      objectRef: r.object_ref == null ? null : String(r.object_ref), correlationId: String(r.correlation_id), durationMs: Number(r.duration_ms), createdAt: fromDb(r.created_at),
    }));
  },
};

