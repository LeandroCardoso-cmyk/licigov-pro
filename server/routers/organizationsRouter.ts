import { checkIdentityChange, CNPJ_GUIDANCE, isValidCnpj } from "@shared/institutionalIdentityRules";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure, tenantProcedure, orgRoleProcedure, institutionalProcedure } from "../_core/trpc";
import {
  getOrganizationById,
  getMembersOfOrg,
  getAllMembersOfOrg,
  getMembersWithUserInfo,
  getAllOrganizations,
  addMemberToOrg,
  updateMemberRole,
  removeMemberFromOrg,
  getUserOrganizations,
  getUserWorkspaceMemberships,
  updateOrganization,
  createOrganization,
  LastActiveAdminError,
  mutateMemberGuardingLastAdmin,
  type OrgWriteExecutor,
  setMemberAtivo,
} from "../db/organizations";
import { createAuditLog, getUserByEmail } from "../db";
import { getMembership } from "../services/tenantService";
import { structuredLog } from "../services/observabilityService";
import { platformAnyCapabilityProcedure, platformCapabilityProcedure } from "../_core/platformProcedures";
import { logFromCtx, type TrpcAuditCtx } from "../services/activityLogService";
import { LAST_TENANT_ADMIN, MEMBER_NOT_FOUND } from "../domain/authErrors";
import { sanitizeUser } from "../services/userProjection";
import { priceGovernancePreflight } from "../services/priceGovernanceService";
// SECURITY-02 — ninguém concede vínculo/papel a si mesmo (mesmo código estável do serviço de convites).
import { SELF_GRANT_MESSAGE, roleRankAtLeast } from "../domain/institutionalAuthority";

/**
 * PR A.1 — Proteção "último admin": rebaixar/desativar/remover um membro com papel admin NÃO
 * pode deixar a organização sem nenhum admin/owner ATIVO. `owner` já é protegido separadamente
 * (nunca pode ser alterado/removido por esta API) — este guard cobre o caso de `admin`.
 */
/**
 * COMMERCIAL-GOVERNANCE-FAST-01 — a verificação e a mutação agora acontecem na MESMA transação, sob a trava do órgão
 * (`mutateMemberGuardingLastAdmin`): duas desativações/rebaixamentos cruzados simultâneos não deixam mais o órgão sem admin.
 */
async function mutateGuardingLastAdmin(organizationId: number, targetUserId: number, mutate: (tx: OrgWriteExecutor) => Promise<void>, resultingRole?: string): Promise<void> {
  try {
    await mutateMemberGuardingLastAdmin(organizationId, targetUserId, mutate, resultingRole);
  } catch (err) {
    if (err instanceof LastActiveAdminError) throw new TRPCError({ code: "CONFLICT", message: LAST_TENANT_ADMIN });
    throw err;
  }
}

export const organizationsRouter = router({
  // ─── ACCESS-UX-01 — ambientes que a PRÓPRIA conta pode abrir ─────────────
  // `protectedProcedure` (não depende de tenant resolvido): lista só as memberships ATIVAS do usuário em órgãos ativos,
  // lidas do banco. Uma conta de plataforma NÃO ganha órgãos aqui por ser admin — só os que tem vínculo real.
  myWorkspaces: protectedProcedure.query(async ({ ctx }) => {
    const rows = await getUserWorkspaceMemberships(ctx.user.id);
    return {
      controlCenter: ctx.user.role === "admin",
      organizations: rows
        // Órgão desativado continua listado (somente leitura, LR-06) — o servidor recusa as mutações.
        .map((r) => ({ id: r.id, nome: r.nome, role: r.role, readOnly: r.ativo === false }))
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    };
  }),

  // ─── ACCESS-UX-01 — registrar a alternância de ambiente (trilha) ─────────
  // Não concede nada: a autorização de cada requisição continua no servidor (membership real por request). Valida o
  // destino com a fonte autoritativa e registra QUEM alternou, PARA ONDE, com qual papel e correlationId. Para contas
  // de plataforma, a trilha vai para o audit_logs e é FAIL-CLOSED (sem trilha ⇒ sem alternância).
  recordWorkspaceSwitch: protectedProcedure
    .input(z.discriminatedUnion("target", [
      z.object({ target: z.literal("institutional"), organizationId: z.number().int().positive() }),
      z.object({ target: z.literal("control_center") }),
    ]))
    .mutation(async ({ ctx, input }) => {
      let role: string | null = null;
      if (input.target === "institutional") {
        const membership = await getMembership(ctx.user.id, input.organizationId);
        const org = membership ? await getOrganizationById(input.organizationId) : null;
        // Órgão desativado: entrada permitida (somente leitura, LR-06 — o resolveTenant recusa mutações).
        if (!membership || !org) {
          structuredLog({
            level: "warn", service: "rbac", operation: "workspace_switch_denied",
            userId: ctx.user.id, organizationId: input.organizationId, correlationId: ctx.correlationId,
          });
          throw new TRPCError({ code: "FORBIDDEN", message: "Sem acesso à organização solicitada." });
        }
        role = membership.role;
      } else if (ctx.user.role !== "admin") {
        structuredLog({
          level: "warn", service: "rbac", operation: "workspace_switch_denied",
          userId: ctx.user.id, target: "control_center", correlationId: ctx.correlationId,
        });
        throw new TRPCError({ code: "FORBIDDEN", message: "O Control Center é exclusivo da equipe da plataforma." });
      }
      const organizationId = input.target === "institutional" ? input.organizationId : null;
      if (ctx.user.role === "admin") {
        try {
          await createAuditLog({
            adminId: ctx.user.id,
            targetUserId: null,
            action: "other",
            details: JSON.stringify({
              event: "platform_account_workspace_switch",
              target: input.target,
              organizationId,
              orgRole: role,
              sessionAmr: ctx.sessionAmr ?? null,
              correlationId: ctx.correlationId,
            }),
            ipAddress: typeof ctx.req.ip === "string" ? ctx.req.ip : undefined,
          });
        } catch {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Falha ao registrar a alternância de ambiente — operação bloqueada (fail-closed).",
          });
        }
      }
      structuredLog({
        level: "info", service: "rbac", operation: "workspace_switch",
        userId: ctx.user.id, target: input.target, organizationId: organizationId ?? undefined, userRole: role,
        correlationId: ctx.correlationId,
      });
      return { target: input.target, organizationId, role };
    }),

  // ─── Listar organizações do usuário autenticado ──────────────────────────

  listMine: tenantProcedure.query(async ({ ctx }) => {
    const orgs = await getUserOrganizations(ctx.user.id);
    return orgs;
  }),

  // ─── Obter organização atual (do contexto tenant) ────────────────────────

  getCurrent: tenantProcedure.query(async ({ ctx }) => {
    const org = await getOrganizationById(ctx.organizationId);
    if (!org) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Organização não encontrada." });
    }
    const role = ctx.orgMembership!.role;
    // Pré-flight da homologação M8: projeção somente leitura do PRÓPRIO tenant, decidida no serviço de governança de preços
    // (sem consulta extra; nunca a lista configurada; null abaixo de manager). O router só repassa.
    const priceGovernance = priceGovernancePreflight({ id: org.id, slug: org.slug ?? null }, role);
    // CONTRACTUAL-READINESS-RELEASE-01 — o papel é vínculo REAL com o órgão? (falso na projeção técnica do administrador da plataforma,
    // que nunca pratica ato institucional — `requireInstitutionalAuthority` recusa). Só orienta a TELA; o backend segue a autoridade.
    const institutionalAuthority = ctx.platformAdminAccess === false;   // fechado por padrão: sem a marca explícita ⇒ false
    return { org, role, priceGovernance, institutionalAuthority };
  }),

  // ─── Atualizar dados da organização (admin/owner) ────────────────────────

  update: orgRoleProcedure("admin").input(
    z.object({
      nome: z.string().min(3).max(255).optional(),
      cnpj: z.string().trim().min(1, CNPJ_GUIDANCE).max(20).optional(),
      esfera: z.enum(["federal", "estadual", "municipal", "outro"]).optional(),
      uf: z.string().length(2).optional(),
      municipio: z.string().max(100).optional(),
    }),
  ).mutation(async ({ ctx, input }) => {
    // Só o CNPJ que MUDOU é conferido: um cadastro antigo inválido não impede corrigir os demais dados.
    if (input.cnpj) {
      const current = await getOrganizationById(ctx.organizationId!);
      if (checkIdentityChange({ cnpj: input.cnpj }, { cnpj: current?.cnpj }).refused.length > 0) throw new TRPCError({ code: "BAD_REQUEST", message: CNPJ_GUIDANCE });
    }
    await updateOrganization(ctx.organizationId!, input);

    await logFromCtx(ctx as TrpcAuditCtx, null, "org.updated", {
      entityType: "Organization",
      entityId: ctx.organizationId!,
      details: input,
    });

    return { success: true };
  }),

  // ─── Listar membros da organização ───────────────────────────────────────

  listMembers: orgRoleProcedure("operator").query(async ({ ctx }) => {
    const members = await getMembersOfOrg(ctx.organizationId!);
    return members;
  }),

  // ─── Convidar membro (por email) ─────────────────────────────────────────

  // SECURITY-02 — conceder vínculo/papel é ato institucional: membership REAL admin+ (a projeção do admin de plataforma não concede
  // autoridade municipal) e nunca a si mesmo.
  inviteMember: institutionalProcedure("admin").input(
    z.object({
      email: z.string().email(),
      role: z.enum(["admin", "manager", "operator", "viewer"]),
    }),
  ).mutation(async ({ ctx, input }) => {
    const targetUser = await getUserByEmail(input.email);
    if (!targetUser) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Usuário não encontrado. O usuário precisa ter uma conta no LiciGov Pro.",
      });
    }
    if (targetUser.id === ctx.user.id) {
      throw new TRPCError({ code: "FORBIDDEN", message: SELF_GRANT_MESSAGE });
    }

    // Verificar se já é membro
    const existingMembers = await getMembersOfOrg(ctx.organizationId!);
    const alreadyMember = existingMembers.some(m => m.userId === targetUser.id);
    if (alreadyMember) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "Este usuário já é membro desta organização.",
      });
    }

    await addMemberToOrg({
      organizationId: ctx.organizationId!,
      userId: targetUser.id,
      role: input.role,
      invitedBy: ctx.user!.id,
      ativo: true,
    });

    await logFromCtx(ctx as TrpcAuditCtx, null, "org.member_invited", {
      entityType: "OrganizationMember",
      entityId: targetUser.id,
      details: { email: input.email, role: input.role },
    });

    return { success: true, userId: targetUser.id };
  }),

  // ─── Alterar papel de membro ─────────────────────────────────────────────

  updateMemberRole: institutionalProcedure("admin").input(
    z.object({
      userId: z.number().int().positive(),
      role: z.enum(["admin", "manager", "operator", "viewer"]),
    }),
  ).mutation(async ({ ctx, input }) => {
    // Owners não podem ser rebaixados via API (apenas via DB/admin plataforma)
    const members = await getMembersOfOrg(ctx.organizationId!);
    const target = members.find(m => m.userId === input.userId);

    if (!target) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Membro não encontrado." });
    }

    if (target.role === "owner") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "O papel de owner não pode ser alterado por esta API.",
      });
    }
    // SECURITY-02 — autopromoção nunca; rebaixar o próprio papel continua possível (sujeito à proteção de último admin).
    if (input.userId === ctx.user.id && roleRankAtLeast(input.role, target.role) && input.role !== target.role) {
      throw new TRPCError({ code: "FORBIDDEN", message: SELF_GRANT_MESSAGE });
    }

    // PR A.1 — rebaixar o último admin ativo deixaria a organização sem ninguém que possa
    // gerenciar membros/convites. Só se aplica quando o alvo É admin hoje (owner já é bloqueado
    // acima; rebaixar operator/manager/viewer nunca reduz a contagem de admins).
    // Sempre pelo guard: ele relê o papel do alvo SOB a trava do órgão (o `target.role` lido acima pode estar defasado).
    await mutateGuardingLastAdmin(ctx.organizationId!, input.userId, (tx) => updateMemberRole(ctx.organizationId!, input.userId, input.role, tx), input.role);

    await logFromCtx(ctx as TrpcAuditCtx, null, "org.member_role_updated", {
      entityType: "OrganizationMember",
      entityId: input.userId,
      details: { newRole: input.role, previousRole: target.role },
    });

    return { success: true };
  }),

  // ─── Remover membro ───────────────────────────────────────────────────────

  removeMember: orgRoleProcedure("admin").input(
    z.object({
      userId: z.number().int().positive(),
    }),
  ).mutation(async ({ ctx, input }) => {
    if (input.userId === ctx.user!.id) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Você não pode remover a si mesmo da organização.",
      });
    }

    const members = await getMembersOfOrg(ctx.organizationId!);
    const target = members.find(m => m.userId === input.userId);

    if (!target) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Membro não encontrado." });
    }

    if (target.role === "owner") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "O owner não pode ser removido.",
      });
    }

    await mutateGuardingLastAdmin(ctx.organizationId!, input.userId, (tx) => removeMemberFromOrg(ctx.organizationId!, input.userId, tx));

    await logFromCtx(ctx as TrpcAuditCtx, null, "org.member_removed", {
      entityType: "OrganizationMember",
      entityId: input.userId,
    });

    return { success: true };
  }),

  // ─── PR A.1 — Listar TODOS os membros (ativos e inativos), para a tela de gestão ─────────

  listAllMembers: orgRoleProcedure("admin").query(async ({ ctx }) => {
    return await getAllMembersOfOrg(ctx.organizationId!);
  }),

  /** PR A.1 — mesma lista, mas com nome/e-mail/último acesso do usuário (tela de gestão). */
  listAllMembersWithUsers: orgRoleProcedure("admin").query(async ({ ctx }) => {
    const rows = await getMembersWithUserInfo(ctx.organizationId!);
    return rows.map(r => ({
      userId: r.member.userId,
      role: r.member.role,
      ativo: r.member.ativo,
      invitedBy: r.member.invitedBy,
      createdAt: r.member.createdAt,
      user: sanitizeUser(r.user),
    }));
  }),

  // ─── PR A.1 — Desativar membro (mesmo efeito de removeMember, nome mais claro p/ a UI) ─────

  deactivateMember: orgRoleProcedure("admin").input(
    z.object({ userId: z.number().int().positive() }),
  ).mutation(async ({ ctx, input }) => {
    if (input.userId === ctx.user!.id) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Você não pode desativar a si mesmo." });
    }

    const members = await getAllMembersOfOrg(ctx.organizationId!);
    const target = members.find(m => m.userId === input.userId);
    if (!target) {
      throw new TRPCError({ code: "NOT_FOUND", message: MEMBER_NOT_FOUND });
    }
    if (target.role === "owner") {
      throw new TRPCError({ code: "FORBIDDEN", message: "O owner não pode ser desativado." });
    }
    if (!target.ativo) {
      return { success: true }; // idempotente — já estava desativado
    }

    await mutateGuardingLastAdmin(ctx.organizationId!, input.userId, (tx) => setMemberAtivo(ctx.organizationId!, input.userId, false, undefined, tx));

    await logFromCtx(ctx as TrpcAuditCtx, null, "member.deactivated", {
      entityType: "OrganizationMember",
      entityId: input.userId,
    });

    return { success: true };
  }),

  // ─── PR A.1 — Reativar membro previamente desativado ────────────────────────

  activateMember: institutionalProcedure("admin").input(
    z.object({ userId: z.number().int().positive() }),
  ).mutation(async ({ ctx, input }) => {
    if (input.userId === ctx.user.id) {
      throw new TRPCError({ code: "FORBIDDEN", message: SELF_GRANT_MESSAGE });
    }
    const members = await getAllMembersOfOrg(ctx.organizationId!);
    const target = members.find(m => m.userId === input.userId);
    if (!target) {
      throw new TRPCError({ code: "NOT_FOUND", message: MEMBER_NOT_FOUND });
    }
    if (target.ativo) {
      return { success: true }; // idempotente — já estava ativo
    }

    await setMemberAtivo(ctx.organizationId!, input.userId, true);

    await logFromCtx(ctx as TrpcAuditCtx, null, "member.activated", {
      entityType: "OrganizationMember",
      entityId: input.userId,
    });

    return { success: true };
  }),

  // ─── Admin de plataforma: listar TODAS as organizações ───────────────────

  // ADMIN-6 — no modo governado, só quem atende órgãos (comercial ou suporte técnico) lista todos os órgãos.
  adminList: platformAnyCapabilityProcedure(["commercial.manage", "tenant.support"]).query(async () => {
    return await getAllOrganizations();
  }),

  // ─── Admin: criar organização ─────────────────────────────────────────────
  // ADMIN-1 — criar órgão é implantação comercial: mesma capacidade de `tenantOnboarding.create` (modo governado
  // respeitado; no modo transição todo admin a possui).

  adminCreate: platformCapabilityProcedure("commercial.manage").input(
    z.object({
      nome: z.string().min(3).max(255),
      slug: z.string().min(2).max(100).regex(/^[a-z0-9-]+$/),
      cnpj: z.string().refine((v) => !v.trim() || isValidCnpj(v), CNPJ_GUIDANCE).optional(),
      esfera: z.enum(["federal", "estadual", "municipal", "outro"]).default("municipal"),
      uf: z.string().length(2).optional(),
      municipio: z.string().max(100).optional(),
    }),
  ).mutation(async ({ ctx, input }) => {
    await createOrganization({
      ...input,
      ativo: true,
    });

    console.info(`[Organizations] Admin ${ctx.user.id} criou organização: ${input.nome}`);
    return { success: true };
  }),
});
