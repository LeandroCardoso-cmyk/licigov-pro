/**
 * MCP-REAL-READINESS-02 — habilitação de aplicativo controlado (hoje, o ChatGPT) pela administração do próprio órgão.
 *
 * São duas decisões, de duas autoridades: a plataforma LIBERA o aplicativo para um órgão (flag do órgão, `featureFlagAdminService`) e a
 * administração do órgão HABILITA, escolhendo as consultas permitidas. Nenhuma substitui a outra nem o consentimento de cada pessoa.
 */
import { TRPCError } from "@trpc/server";
import { CONTROLLED_MCP_CLIENTS } from "../../domain/mcp/clients";
import { MCP_SCOPE_INFO, type McpScope } from "../../domain/mcp/scopes";
import type { McpAppPolicyChange, McpConnection } from "../../domain/mcp/store";
import { clientAccess, grantKeyOf, type McpAppState, type McpAuthDeps, type McpMembership } from "./authorizationService";

export interface McpAppView {
  readonly clientId: string;
  readonly name: string;
  readonly redirectHosts: readonly string[];
  /** O que vale agora, somando flag geral, política do órgão, liberação e habilitação. */
  readonly state: McpAppState;
  readonly released: boolean;
  /** Decisão registrada pelo órgão, mesmo quando ainda não vale. */
  readonly policy: { readonly enabled: boolean; readonly scopes: readonly McpScope[]; readonly rowVersion: number };
  readonly availableScopes: ReadonlyArray<{ readonly scope: McpScope; readonly label: string; readonly description: string }>;
}

export async function describeApps(deps: McpAuthDeps, organizationId: number): Promise<McpAppView[]> {
  return Promise.all(CONTROLLED_MCP_CLIENTS.filter((c) => c.available).map(async (c) => {
    const [access, released, policy] = await Promise.all([
      clientAccess(deps, organizationId, c), deps.appReleased(organizationId, c.control.tenantFlag), deps.store.getAppPolicy(organizationId, c.clientId),
    ]);
    return {
      clientId: c.clientId, name: c.name, redirectHosts: c.redirectUris.map((u) => new URL(u).host), state: access.state, released,
      policy: { enabled: policy?.enabled ?? false, scopes: policy?.scopes ?? [], rowVersion: policy?.rowVersion ?? 0 },
      availableScopes: c.control.maxScopes.map((scope) => ({ scope, label: MCP_SCOPE_INFO[scope].label, description: MCP_SCOPE_INFO[scope].description })),
    };
  }));
}

export async function setAppPolicy(deps: McpAuthDeps, p: Omit<McpAppPolicyChange, "now">): Promise<{ success: true; changed: boolean }> {
  const client = CONTROLLED_MCP_CLIENTS.find((c) => c.clientId === p.clientId && c.available);
  if (!client) throw new TRPCError({ code: "BAD_REQUEST", message: "Este aplicativo não tem habilitação por órgão." });
  const scopes = client.control.maxScopes.filter((s) => p.scopes.includes(s));
  if (p.enabled) {
    if (p.scopes.some((s) => !client.control.maxScopes.includes(s))) throw new TRPCError({ code: "BAD_REQUEST", message: `O ${client.name} só pode receber permissões de consulta.` });
    if (scopes.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Escolha ao menos uma consulta." });
    if (!(await deps.appReleased(p.organizationId, client.control.tenantFlag))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `O ${client.name} ainda não foi liberado para este órgão.` });
  }
  const outcome = await deps.store.saveAppPolicy({ ...p, scopes, now: deps.now() });
  if (outcome === "conflict") throw new TRPCError({ code: "CONFLICT", message: "A habilitação foi alterada por outra pessoa. Recarregue a página." });
  if (outcome === "general_off") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Libere antes a conexão de assistentes na política do órgão." });
  return { success: true, changed: outcome === "saved" };
}

/**
 * Conexões ativas de aplicativo controlado que a próxima chamada recusaria, por mudança de habilitação ou de vínculo. A lista mostra o
 * que vale, sem esperar o uso.
 */
export async function staleConnectionIds(deps: McpAuthDeps, organizationId: number, connections: readonly McpConnection[], memberships: () => Promise<ReadonlyArray<McpMembership & { userId: number }>>): Promise<ReadonlySet<string>> {
  const stale = new Set<string>();
  const controlled = CONTROLLED_MCP_CLIENTS.filter((c) => connections.some((x) => x.clientId === c.clientId && x.status === "active"));
  if (controlled.length === 0) return stale;
  const members = await memberships();
  for (const client of controlled) {
    const { state, policyVersion } = await clientAccess(deps, organizationId, client);
    for (const c of connections.filter((x) => x.clientId === client.clientId && x.status === "active")) {
      const key = state === "available" ? grantKeyOf(policyVersion, members.find((m) => m.userId === c.userId) ?? null) : null;
      if (key === null || key !== c.grantKey) stale.add(c.id);
    }
  }
  return stale;
}
