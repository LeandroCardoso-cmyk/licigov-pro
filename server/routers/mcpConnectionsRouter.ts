/**
 * EXP-V21 B1 — conexões de assistentes (MCP): consentimento, gestão das próprias conexões e política do órgão.
 *
 * Consentir e definir política exigem vínculo REAL com o órgão (`institutionalProcedure`): o acesso técnico da plataforma não autoriza
 * em nome de ninguém. Nenhuma resposta traz token, código ou hash.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { institutionalProcedure, orgRoleProcedure, protectedProcedure, router, tenantProcedure } from "../_core/trpc";
import { MCP_CLIENTS } from "../domain/mcp/clients";
import { MCP_SCOPE_INFO, MCP_SCOPES, roleAllowsScope } from "../domain/mcp/scopes";
import type { McpConnection } from "../domain/mcp/store";
import { getOrganizationById, getOrganizationMemberNames } from "../db";
import { getAllMembersOfOrg } from "../db/organizations";
import { describeApps, setAppPolicy, staleConnectionIds } from "../services/mcp/appPolicyService";
import {
  approveAuthorization, defaultMcpAuthDeps as deps, denyAuthorization, describeAuthorization, organizationAvailability, resourceUrl,
} from "../services/mcp/authorizationService";

const param = (max: number) => z.string().max(max);
const AUTHORIZATION = z.object({
  responseType: param(20), clientId: param(255), redirectUri: param(512), codeChallenge: param(128), codeChallengeMethod: param(10),
  state: param(1024).optional(), scope: param(1000).optional(), resource: param(255).optional(),
});

async function connectionViews(rows: readonly McpConnection[], organizationId: number, now: Date) {
  const names = await getOrganizationMemberNames(organizationId, [...new Set(rows.map((r) => r.userId))]).catch(() => new Map<number, string>());
  const stale = await staleConnectionIds(deps, organizationId, rows, () => getAllMembersOfOrg(organizationId));
  return rows.map((c) => ({
    id: c.id, clientName: c.clientName, userId: c.userId, userName: names.get(c.userId) ?? null,
    status: c.status === "active" && c.expiresAt <= now ? "expired" as const : stale.has(c.id) ? "reauthorize" as const : c.status,
    scopes: c.scopes.map((s) => ({ scope: s, label: MCP_SCOPE_INFO[s].label, write: MCP_SCOPE_INFO[s].write })),
    createdAt: c.createdAt, lastUsedAt: c.lastUsedAt, expiresAt: c.expiresAt, revokedAt: c.revokedAt,
  }));
}

export const mcpConnectionsRouter = router({
  describeAuthorization: institutionalProcedure("viewer").input(AUTHORIZATION).query(async ({ ctx, input }) => {
    const organization = await getOrganizationById(ctx.organizationId);
    return { ...(await describeAuthorization(deps, { organizationId: ctx.organizationId, role: ctx.institutionalAuthority.role }, input)), organizationId: ctx.organizationId, organizationName: organization?.nome ?? "" };
  }),

  approveAuthorization: institutionalProcedure("viewer")
    .input(AUTHORIZATION.extend({ selectedScopes: z.array(z.enum(MCP_SCOPES)).min(1).max(MCP_SCOPES.length), organizationId: z.number().int().positive() }))
    .mutation(({ ctx, input: { selectedScopes, organizationId, ...request } }) => {
      // O órgão vem do ambiente ativo do navegador, que outra aba pode ter trocado: só vale o que a pessoa leu na tela.
      if (organizationId !== ctx.organizationId) throw new TRPCError({ code: "CONFLICT", message: "O órgão ativo mudou em outra aba. Recarregue esta página e confira o órgão antes de autorizar." });
      return approveAuthorization(deps, {
        userId: ctx.user.id, organizationId, role: ctx.institutionalAuthority.role, tokenVersion: ctx.user.tokenVersion ?? 0,
        sessionAmr: ctx.sessionAmr ?? null, correlationId: ctx.correlationId,
      }, request, selectedScopes);
    }),

  denyAuthorization: tenantProcedure.input(AUTHORIZATION).mutation(({ input }) => denyAuthorization(deps, input)),

  /** Estado da integração no órgão e as conexões da própria pessoa. */
  overview: tenantProcedure.query(async ({ ctx }) => {
    const now = new Date();
    const [availability, policy, own, apps, organization] = await Promise.all([
      organizationAvailability(deps, ctx.organizationId), deps.store.getPolicy(ctx.organizationId), deps.store.listConnections(ctx.organizationId, ctx.user.id),
      describeApps(deps, ctx.organizationId), getOrganizationById(ctx.organizationId),
    ]);
    return {
      availability: availability.state, serverUrl: resourceUrl(deps),
      policy: { enabled: policy?.enabled ?? false, writeEnabled: policy?.writeEnabled ?? false, rowVersion: policy?.rowVersion ?? 0 },
      canManage: ctx.orgMembership.role === "admin" || ctx.orgMembership.role === "owner",
      organizationId: ctx.organizationId, organizationName: organization?.nome ?? "",
      // `available`: utilizável NESTE órgão agora, e não só reconhecido no catálogo.
      clients: MCP_CLIENTS.map((c) => ({
        clientId: c.clientId, name: c.name, note: c.note,
        available: c.available && availability.state === "available" && (!c.control || apps.find((a) => a.clientId === c.clientId)?.state === "available"),
      })),
      apps,
      scopes: MCP_SCOPES.map((s) => ({ scope: s, ...MCP_SCOPE_INFO[s], allowedForRole: roleAllowsScope(ctx.orgMembership.role, s) })),
      connections: await connectionViews(own, ctx.organizationId, now),
    };
  }),

  /** Encerrar a própria conexão não depende de vínculo nem de órgão ativo: quem saiu do órgão também consegue. */
  revokeOwn: protectedProcedure.input(z.object({ id: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    const connection = await deps.store.getConnection(input.id);
    if (!connection || connection.userId !== ctx.user.id) throw new TRPCError({ code: "NOT_FOUND", message: "Conexão não encontrada." });
    await revoke({ id: connection.id, organizationId: connection.organizationId, userId: ctx.user.id, actor: ctx.user.id, reason: "titular", correlationId: ctx.correlationId });
    return { success: true };
  }),

  organizationConnections: orgRoleProcedure("admin").query(async ({ ctx }) => ({
    connections: await connectionViews(await deps.store.listConnections(ctx.organizationId), ctx.organizationId, new Date()),
  })),

  revokeAny: institutionalProcedure("admin").input(z.object({ id: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    await revoke({ id: input.id, organizationId: ctx.organizationId, actor: ctx.user.id, reason: "administrador", correlationId: ctx.correlationId });
    return { success: true };
  }),

  setPolicy: institutionalProcedure("admin")
    .input(z.object({ enabled: z.boolean(), writeEnabled: z.boolean(), expectedRowVersion: z.number().int().nonnegative() }))
    .mutation(async ({ ctx, input }) => {
      const action = `politica.${input.enabled ? "ligada" : "desligada"}`;
      const mode = input.enabled && input.writeEnabled ? "escrita" : "consulta";
      await audit(ctx.organizationId, ctx.user.id, action, mode, ctx.correlationId, "started"); // sem trilha, a política não muda
      const finish = (outcome: "ok" | "denied") => audit(ctx.organizationId, ctx.user.id, action, mode, ctx.correlationId, outcome).catch(() => undefined);
      const saved = await deps.store.savePolicy({
        organizationId: ctx.organizationId, enabled: input.enabled, writeEnabled: input.enabled && input.writeEnabled,
        expectedRowVersion: input.expectedRowVersion, userId: ctx.user.id, correlationId: ctx.correlationId,
        actor: { name: ctx.user.name ?? null, email: ctx.user.email ?? null, role: ctx.institutionalAuthority.role },
      });
      await finish(saved ? "ok" : "denied");
      if (!saved) throw new TRPCError({ code: "CONFLICT", message: "A política foi alterada por outra pessoa. Recarregue a página." });
      return { success: true };
    }),

  /** Habilita ou desliga UM aplicativo controlado no órgão. Desligar vale na hora e encerra as conexões dele neste órgão. */
  setAppPolicy: institutionalProcedure("admin")
    // `screenOrganizationId` só confirma o que a pessoa viu; o órgão da operação é sempre o da sessão.
    .input(z.object({ screenOrganizationId: z.number().int().positive(), clientId: param(255), enabled: z.boolean(), scopes: z.array(z.enum(MCP_SCOPES)).max(MCP_SCOPES.length), expectedRowVersion: z.number().int().nonnegative() }))
    .mutation(({ ctx, input: { screenOrganizationId, ...change } }) => {
      if (screenOrganizationId !== ctx.organizationId) throw new TRPCError({ code: "CONFLICT", message: "O órgão ativo mudou em outra aba. Recarregue esta página e confira o órgão." });
      return setAppPolicy(deps, {
        ...change, organizationId: ctx.organizationId, correlationId: ctx.correlationId,
        actor: { userId: ctx.user.id, name: ctx.user.name ?? null, email: ctx.user.email ?? null, role: ctx.institutionalAuthority.role },
      });
    }),

  /** Registro de uso: a pessoa vê o próprio; quem administra o órgão vê o do órgão. */
  activity: tenantProcedure.input(z.object({ limit: z.number().int().min(1).max(200).default(50), scope: z.enum(["own", "organization"]).default("own") })).query(async ({ ctx, input }) => {
    const manages = ctx.orgMembership.role === "admin" || ctx.orgMembership.role === "owner";
    if (input.scope === "organization" && !manages) throw new TRPCError({ code: "FORBIDDEN", message: "Somente a administração do órgão vê o uso de todas as pessoas." });
    const rows = await deps.store.listLog(ctx.organizationId, input.limit, input.scope === "own" ? ctx.user.id : undefined);
    const names = await getOrganizationMemberNames(ctx.organizationId, [...new Set(rows.map((r) => r.userId))]).catch(() => new Map<number, string>());
    return { entries: rows.map(({ organizationId: _organizationId, ...r }) => ({ ...r, userName: names.get(r.userId) ?? null })) };
  }),
});

async function audit(organizationId: number, userId: number, tool: string, objectRef: string, correlationId: string, outcome: "started" | "ok" | "denied" = "ok"): Promise<void> {
  await deps.store.appendLog({ organizationId, userId, connectionId: "", clientId: "licigov", tool, outcome, errorCode: outcome === "denied" ? "CONFLICT" : null, objectRef, correlationId, durationMs: 0 });
}

async function revoke(p: { id: string; organizationId: number; userId?: number; actor: number; reason: string; correlationId: string }): Promise<void> {
  const found = await deps.store.revokeConnection({ id: p.id, organizationId: p.organizationId, userId: p.userId, revokedByUserId: p.actor, reason: p.reason, now: new Date() });
  if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "Conexão não encontrada." });
  // Desconectar vale mais que registrar: a conexão já guarda quem encerrou, quando e por quê.
  await audit(p.organizationId, p.actor, "conexao.revogar", p.id, p.correlationId).catch(() => undefined);
}
