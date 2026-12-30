/** EXP-V21 B1 — implementação em memória do contrato `McpStore`, só para testes. Mesma semântica de uso único da versão MySQL. */
import type { McpAppPolicy, McpAuthorizationCode, McpConnection, McpOrgPolicy, McpStore, McpStoredLogEntry, McpTokenRow } from "../../domain/mcp/store";

export function createMemoryMcpStore() {
  const policies = new Map<number, McpOrgPolicy>();
  const appPolicies = new Map<string, McpAppPolicy>();
  /** Versão da política geral em que cada habilitação foi decidida (coluna `general_row_version`). */
  const decidedUnder = new Map<string, number>();
  const connections = new Map<string, McpConnection>();
  const codes = new Map<string, McpAuthorizationCode>();
  const tokens = new Map<string, McpTokenRow>();
  const logs: McpStoredLogEntry[] = [];
  let failLog = false;
  const appKey = (org: number, clientId: string) => `${org}|${clientId}`;
  const endApp = (org: number, clientId: string, reason: string) => {
    for (const c of connections.values()) if (c.organizationId === org && c.clientId === clientId && c.status !== "revoked") connections.set(c.id, { ...c, status: "revoked", revokedAt: new Date(), revokedReason: reason });
  };

  const store: McpStore = {
    async getPolicy(id) { return policies.get(id) ?? null; },
    async savePolicy(p) {
      if ((policies.get(p.organizationId)?.rowVersion ?? 0) !== p.expectedRowVersion) return false;
      policies.set(p.organizationId, { organizationId: p.organizationId, enabled: p.enabled, writeEnabled: p.writeEnabled, rowVersion: p.expectedRowVersion + 1 });
      if (p.enabled) { for (const [k, v] of decidedUnder) if (Number(k.split("|")[0]) === p.organizationId && v === p.expectedRowVersion) decidedUnder.set(k, v + 1); }
      else for (const [k, v] of appPolicies) {
        const [org, clientId] = k.split("|");
        if (Number(org) !== p.organizationId || !v.enabled) continue;
        appPolicies.set(k, { ...v, enabled: false, rowVersion: v.rowVersion + 1 });
        endApp(p.organizationId, clientId, "aplicativo_desligado");
      }
      return true;
    },
    async getAppPolicy(org, clientId) {
      const v = appPolicies.get(appKey(org, clientId));
      return v ? { ...v, enabled: v.enabled && decidedUnder.get(appKey(org, clientId)) === policies.get(org)?.rowVersion } : null;
    },
    async saveAppPolicy(p) {
      const before = await store.getAppPolicy(p.organizationId, p.clientId);
      if ((before?.rowVersion ?? 0) !== p.expectedRowVersion) return "conflict";
      if (p.enabled && !policies.get(p.organizationId)?.enabled) return "general_off";
      const scopes = p.enabled ? p.scopes : before?.scopes ?? [];
      if ((before?.enabled ?? false) === p.enabled && (!p.enabled || before?.scopes.join() === scopes.join())) return "unchanged";
      if (failLog) throw new Error("log indisponível");
      appPolicies.set(appKey(p.organizationId, p.clientId), { enabled: p.enabled, scopes, rowVersion: p.expectedRowVersion + 1 });
      decidedUnder.set(appKey(p.organizationId, p.clientId), policies.get(p.organizationId)?.rowVersion ?? 0);
      endApp(p.organizationId, p.clientId, p.enabled ? "habilitacao_alterada" : "aplicativo_desligado");
      return "saved";
    },
    async createConnectionWithCode(c, code) {
      const { correlationId: _correlationId, ...connection } = c;
      connections.set(c.id, { ...connection, status: "pending", lastUsedAt: null, revokedAt: null, revokedReason: null });
      codes.set(code.codeHash, { ...code, connectionId: c.id, organizationId: c.organizationId, clientId: c.clientId, consumedAt: null });
    },
    async getCode(h) { return codes.get(h) ?? null; },
    async redeemCode(h, now, rows) {
      const code = codes.get(h);
      const c = code && connections.get(code.connectionId);
      if (!code || !c || c.status !== "pending" || code.consumedAt || code.expiresAt <= now) return false;
      codes.set(h, { ...code, consumedAt: now });
      connections.set(c.id, { ...c, status: "active" });
      for (const t of rows) tokens.set(t.tokenHash, { ...t, consumedAt: null });
      return true;
    },
    async getToken(h) { return tokens.get(h) ?? null; },
    async rotateRefresh(h, now, rows) {
      const t = tokens.get(h);
      const c = t && connections.get(t.connectionId);
      if (!t || !c || t.kind !== "refresh" || c.status !== "active" || t.consumedAt || t.expiresAt <= now) return false;
      tokens.set(h, { ...t, consumedAt: now });
      for (const n of rows) tokens.set(n.tokenHash, { ...n, consumedAt: null });
      return true;
    },
    async getConnection(id) { return connections.get(id) ?? null; },
    async listConnections(org, user) {
      return [...connections.values()].filter((c) => c.organizationId === org && (user === undefined || c.userId === user) && c.status !== "pending");
    },
    async touchConnection(id, now) { const c = connections.get(id); if (c) connections.set(id, { ...c, lastUsedAt: now }); },
    async revokeConnection(p) {
      const c = connections.get(p.id);
      if (!c || c.organizationId !== p.organizationId || (p.userId !== undefined && c.userId !== p.userId)) return false;
      if (c.status !== "revoked") connections.set(c.id, { ...c, status: "revoked", revokedAt: p.now, revokedReason: p.reason });
      return true;
    },
    async appendLog(e) { if (failLog) throw new Error("log indisponível"); logs.push({ ...e, createdAt: new Date() }); },
    async listLog(org, limit, user) { return logs.filter((l) => l.organizationId === org && (user === undefined || l.userId === user)).reverse().slice(0, limit); },
  };
  /** O que a mudança da liberação da plataforma faz (ver `invalidateAppGrants`). */
  const invalidateApp = (org: number, clientId: string) => {
    const v = appPolicies.get(appKey(org, clientId));
    if (v) appPolicies.set(appKey(org, clientId), { ...v, rowVersion: v.rowVersion + 1 });
    endApp(org, clientId, "liberacao_alterada");
  };
  return { store, appPolicies, invalidateApp, policies, connections, codes, tokens, logs, setLogFailure: (v: boolean) => { failLog = v; } };
}
