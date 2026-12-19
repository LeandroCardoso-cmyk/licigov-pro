import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { WORKSPACE_HEADER, isInstitutionalWorkspaceHeader } from '@shared/workspaceContext';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import type { OrgRole } from "../../drizzle/schema";
import { resolveTenantForUser } from "../services/tenantService";
import { requireInstitutionalAuthority } from "../services/institutionalAuthorityService";
import { structuredLog } from "../services/observabilityService";
import * as db from "../db";
import { IS_DEVELOPMENT } from "../config/env";
import { formatClientErrorShape } from "./errorShape";
import { loadPlatformAuthority } from "../db/platformAuthority";
import { hasPlatformCapability, type PlatformAuthority } from "../domain/platformCapabilities";
import { assertPlatformMfaSatisfied } from "./platformMfaGate";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  // Pós-homologação (Frente B) — diagnóstico (stack) só em development, decidido por APP_ENV (o padrão do tRPC usava
  // NODE_ENV e expunha `data.stack` em staging). Erro interno não intencional vira mensagem genérica com correlationId.
  isDev: IS_DEVELOPMENT,
  errorFormatter: ({ shape, error, ctx }) =>
    formatClientErrorShape(shape, error, { correlationId: ctx?.correlationId, exposeDiagnostics: IS_DEVELOPMENT }),
});

export const router = t.router;
export const middleware = t.middleware;
export const publicProcedure = t.procedure;

// ─── requireUser ────────────────────────────────────────────────────────────

const requireUser = t.middleware(async opts => {
  const { ctx, next, path } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  // ADMIN-4 — política PLATFORM_ADMIN_MFA_REQUIRED (desligada por padrão): conta de plataforma com sessão só de senha
  // não opera nada autenticado (protected, tenant via X-Organization-Id, Control Center), salvo cadastrar o próprio MFA.
  assertPlatformMfaSatisfied(ctx, path);

  return next({ ctx: { ...ctx, user: ctx.user } });
});

export const protectedProcedure = t.procedure.use(requireUser);

// ─── adminProcedure ──────────────────────────────────────────────────────────

export const adminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next, path } = opts;

    if (!ctx.user || ctx.user.role !== 'admin') {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }
    assertPlatformMfaSatisfied(ctx, path); // ADMIN-4 — mesma política do requireUser

    return next({ ctx: { ...ctx, user: ctx.user } });
  }),
);

// ─── tenantProcedure ────────────────────────────────────────────────────────
// Resolve o organizationId + papel do usuário na organização.
// Admins de plataforma passam via header X-Organization-Id (qualquer org existente,
// mas SEMPRE explícita e validada — nunca um default silencioso, ver PR 0).
// Usuários normais: resolvido pelo tenantService (único membership ou header).

/**
 * PR 0 (Security Emergency Closure) — parser estrito do X-Organization-Id para o
 * contexto de admin de plataforma. Antes: `orgIdHeader ? parseInt(...) : 1` — sem
 * o header, o admin caía silenciosamente na organização 1; com um header inválido
 * (ex.: "abc"), `parseInt` produzia `NaN` e seguia adiante mesmo assim. Nenhum dos
 * dois casos é aceitável para um acesso cross-tenant institucional: a organização
 * precisa ser SEMPRE informada e válida. Aceita apenas uma sequência de dígitos
 * representando um inteiro positivo — rejeita ausência, "abc", "0", negativo,
 * ponto flutuante e notação científica.
 */
function parsePlatformAdminOrganizationId(headerValue: unknown): number | null {
  if (typeof headerValue !== "string") return null;
  const trimmed = headerValue.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed <= 0) return null;
  return parsed;
}

/**
 * DELTA-02 — mutations que só EXPORTAM conteúdo existente (registram trilha de exportação, sem emissão nem alteração).
 * ATENÇÃO: o critério é o NOME da procedure. Nunca nomeie `export*` uma procedure que emita, versione ou altere conteúdo.
 */
const READ_ONLY_EXPORT_LEAF = /^export[A-Z]/;

/** LR-06 — código estável da recusa de mutação em organização desativada. */
export const ORGANIZATION_INACTIVE = "ORGANIZATION_INACTIVE";

/**
 * LR-06 (LICIGOV-LAUNCH-READY) — organização desativada (`organizations.ativo = false`) é SOMENTE LEITURA para os membros do
 * órgão em TODA mutação resolvida por tenant (`tenantProcedure` e derivados, inclusive atos institucionais), no upload REST
 * (`ingestionUploadRoute`) e nos aceites de convite (DELTA-02). Exportação de conteúdo existente (`export*`) continua permitida.
 * Consultas e históricos
 * continuam acessíveis (nada é apagado nem ocultado). Antes, o estado era ignorado por toda a resolução de tenant. Acesso
 * TÉCNICO do admin de plataforma (tenant explícito + auditoria fail-closed) é preservado — inclusive para reativação/licença.
 * Semântica mínima e reversível; suspensão por inadimplência ou regra contratual NÃO é inferida aqui (decisão do Owner).
 */
function assertOrganizationWritable(
  organization: { ativo?: boolean | null } | null | undefined,
  p: { type: string; path: string; userId: number; organizationId: number; correlationId?: string },
): void {
  if (p.type !== "mutation" || !organization || organization.ativo !== false) return;
  // DELTA-02 — exportação de conteúdo EXISTENTE (procedures `export*`) é leitura: não emite, não altera conteúdo nem pratica ato.
  if (READ_ONLY_EXPORT_LEAF.test(p.path.split(".").pop() ?? "")) return;
  structuredLog({
    level: "warn", service: "rbac", operation: "organization_inactive_mutation_denied",
    procedure: p.path, userId: p.userId, organizationId: p.organizationId, correlationId: p.correlationId,
  });
  throw new TRPCError({
    code: "FORBIDDEN",
    message: `Esta organização está desativada: o acesso é somente leitura (${ORGANIZATION_INACTIVE}).`,
  });
}

const resolveTenant = t.middleware(async opts => {
  const { ctx, next, path, type } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  // ACCESS-UX-01 — conta de plataforma no AMBIENTE INSTITUCIONAL: abre mão do acesso técnico e é resolvida pela
  // membership REAL (mesmo caminho de qualquer servidor do órgão). O cabeçalho só reduz privilégio; nunca o amplia.
  const institutionalWorkspace = ctx.user.role === 'admin' && isInstitutionalWorkspaceHeader(ctx.req.headers[WORKSPACE_HEADER]);

  // Admins de plataforma têm acesso cross-tenant — mas o tenant precisa ser
  // DELIBERADO: informado explicitamente e validado contra organizações reais.
  if (ctx.user.role === 'admin' && !institutionalWorkspace) {
    const organizationId = parsePlatformAdminOrganizationId(ctx.req.headers['x-organization-id']);

    if (organizationId === null) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Cabeçalho X-Organization-Id obrigatório e deve ser um inteiro positivo para acesso de administrador de plataforma.",
      });
    }

    // ADMIN-1 — acesso TÉCNICO a órgão exige a capacidade `tenant.support`. Modo transição (sem Owner): todo admin a
    // possui (acesso atual preservado); modo governado: Owner ou concessão explícita. Relida a cada requisição
    // (revogação vale na seguinte) e verificada ANTES de revelar se a organização existe. Falha ao carregar ⇒ negado.
    let platformAuthority: PlatformAuthority;
    try {
      platformAuthority = await loadPlatformAuthority(ctx.user.id, ctx.user.role);
    } catch (authorityError) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Falha ao verificar a autoridade de plataforma — acesso bloqueado (fail-closed).",
        cause: authorityError instanceof Error ? authorityError : undefined,
      });
    }
    if (!hasPlatformCapability(platformAuthority, "tenant.support")) {
      structuredLog({
        level: "warn", service: "rbac", operation: "platform_admin_tenant_access_denied",
        procedure: path, userId: ctx.user.id, organizationId, mode: platformAuthority.mode, correlationId: ctx.correlationId,
      });
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Sua conta de plataforma não possui a capacidade de acesso técnico a órgãos (tenant.support).",
      });
    }

    const organization = await db.getOrganizationById(organizationId);
    if (!organization) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Organização informada não existe." });
    }

    // Auditoria obrigatória do acesso cross-tenant do admin de plataforma — FAIL-CLOSED:
    // se a auditoria não puder ser persistida, o acesso cross-tenant NÃO prossegue
    // (nunca "loga um aviso e segue"). O erro propaga e `next()` nunca é chamado.
    try {
      await db.createAuditLog({
        adminId: ctx.user.id,
        targetUserId: null,
        action: "other",
        details: JSON.stringify({
          event: "platform_admin_tenant_access",
          organizationId,
          operation: path,
          authorityMode: platformAuthority.mode,
          correlationId: ctx.correlationId,
        }),
        ipAddress: typeof ctx.req.ip === "string" ? ctx.req.ip : undefined,
      });
    } catch (auditError) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Falha ao registrar auditoria de acesso administrativo — acesso bloqueado (fail-closed).",
        cause: auditError instanceof Error ? auditError : undefined,
      });
    }

    // SECURITY-02 — escopo TÉCNICO (suporte/diagnóstico): a membership abaixo é uma PROJEÇÃO sintética, nunca
    // vínculo com o órgão. `platformAdminAccess` marca a origem; atos institucionais não leem este papel —
    // exigem membership real (`institutionalProcedure` / `requireInstitutionalAuthority`).
    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
        organizationId,
        platformAdminAccess: true as boolean,
        institutionalWorkspace: false as boolean,
        orgMembership: {
          id: 0,
          organizationId,
          userId: ctx.user.id,
          role: 'owner' as OrgRole,
          invitedBy: null,
          ativo: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
    });
  }

  // Usuários normais: resolver via tenantService
  const { organizationId, membership, organizationActive } = await resolveTenantForUser(
    ctx.user.id,
    ctx.req,
  );

  if (!membership || !membership.ativo) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Você não tem acesso a esta organização.",
    });
  }

  // LR-06 — estado do órgão já veio na consulta da membership (nenhuma chamada extra ao banco).
  assertOrganizationWritable(organizationActive === false ? { ativo: false } : null, {
    type, path, userId: ctx.user.id, organizationId, correlationId: ctx.correlationId,
  });

  if (institutionalWorkspace) {
    // Trilha do contexto (sem PII): quem, em qual órgão, qual operação, com qual papel REAL e em qual ambiente.
    structuredLog({
      level: "info", service: "rbac", operation: "platform_account_institutional_workspace",
      procedure: path, userId: ctx.user.id, organizationId, userRole: membership.role, correlationId: ctx.correlationId,
    });
  }

  return next({
    ctx: {
      ...ctx,
      // ACCESS-UX-01 — no ambiente institucional a conta de plataforma é SERVIDOR do órgão: o papel global é rebaixado
      // para `user` dentro das procedures de tenant, para que nenhuma checagem `role === 'admin'` dos routers conceda
      // privilégio de plataforma sobre dados do órgão. Identidade (id), sessão e MFA permanecem os mesmos.
      user: institutionalWorkspace ? { ...ctx.user, role: 'user' as const } : ctx.user,
      organizationId,
      platformAdminAccess: false as boolean,
      institutionalWorkspace,
      orgMembership: membership,
    },
  });
});

export const tenantProcedure = t.procedure.use(requireUser).use(resolveTenant);

// ─── orgRoleProcedure ───────────────────────────────────────────────────────
// Exige que o usuário tenha um dos papéis especificados na organização.

const ORG_ROLE_RANK: Record<OrgRole, number> = {
  viewer:   1,
  operator: 2,
  manager:  3,
  admin:    4,
  owner:    5,
};

/** `role` ocupa pelo menos o degrau `minRole` na hierarquia organizacional (viewer < operator < manager < admin < owner). */
export function hasOrgRoleAtLeast(role: OrgRole, minRole: OrgRole): boolean {
  return ORG_ROLE_RANK[role] >= ORG_ROLE_RANK[minRole];
}

type OrgRoleCheckContext = {
  user?: { id: number } | null;
  organizationId?: number | null;
  orgMembership?: { role: OrgRole } | null;
  correlationId?: string;
};

/**
 * NEW-006 — verificação de papel mínimo reutilizável (middleware `orgRoleProcedure` e checagens
 * condicionais dentro de handlers, ex.: mudança de status num endpoint de edição). FAIL-CLOSED: sem
 * membership resolvida ⇒ FORBIDDEN (antes: `orgMembership!` ⇒ TypeError). Toda recusa gera UM log
 * estruturado `rbac/org_role_denied` com operação, papel exigido/atual, usuário, organização e
 * correlationId (rastreabilidade — antes a recusa não era registrada em lugar nenhum).
 */
export function assertOrgRoleAtLeast(ctx: OrgRoleCheckContext, minRole: OrgRole, operation: string): void {
  const userRole = ctx.orgMembership?.role;
  if (userRole && hasOrgRoleAtLeast(userRole, minRole)) return;
  structuredLog({
    level: "warn", service: "rbac", operation: "org_role_denied",
    procedure: operation, requiredRole: minRole, userRole: userRole ?? null,
    userId: ctx.user?.id, organizationId: ctx.organizationId ?? undefined, correlationId: ctx.correlationId,
  });
  throw new TRPCError({
    code: "FORBIDDEN",
    message: `Esta ação requer papel mínimo '${minRole}' na organização.`,
  });
}

/**
 * LR-05 (LICIGOV-LAUNCH-READY) — piso CONDICIONAL de ato institucional, avaliado sobre o papel PERSISTIDO (relido por
 * `institutionalProcedure`), nunca sobre a projeção. Usado quando a mesma rota cobre rascunho (operator) e mudança de estado
 * institucional (manager+), conforme a matriz NEW-006. Recusa logada (mesma trilha `rbac/org_role_denied`).
 */
export function assertInstitutionalRoleAtLeast(
  ctx: OrgRoleCheckContext & { institutionalAuthority?: { role: OrgRole } | null },
  minRole: OrgRole,
  operation: string,
): void {
  assertOrgRoleAtLeast(
    { ...ctx, orgMembership: ctx.institutionalAuthority ? { role: ctx.institutionalAuthority.role } : null },
    minRole, operation,
  );
}

export function orgRoleProcedure(minRole: OrgRole) {
  // NEW-005 + NEW-006 — middleware inline sobre `tenantProcedure` (preserva a tipagem estreitada:
  // `ctx.user` não-nulo nos handlers) com a verificação fail-closed e logada de `assertOrgRoleAtLeast`.
  // `next()` sem sobrescrever ctx: mesmo objeto em runtime, mesmo ranking, mesma mensagem de recusa.
  return tenantProcedure.use(async opts => {
    const { ctx, next, path } = opts;
    assertOrgRoleAtLeast(ctx, minRole, path);
    return next();
  });
}

// ─── institutionalProcedure ─────────────────────────────────────────────────
// SECURITY-02 — ATO INSTITUCIONAL (emitir, aprovar, ratificar, publicar, formalizar, registrar decisão governada,
// conceder privilégio no órgão). Além do piso do `orgRoleProcedure`, exige membership REAL, ativa e persistida do
// ator no órgão, com papel ≥ piso — relida da fonte autoritativa a cada chamada (fail-closed, recusa logada).
// A projeção sintética do admin de plataforma NÃO satisfaz este contrato. `ctx.institutionalAuthority` carrega o
// papel PERSISTIDO: é o único que o ato/ledger pode registrar.
export function institutionalProcedure(minRole: OrgRole) {
  return orgRoleProcedure(minRole).use(async opts => {
    const { ctx, next, path } = opts;
    const institutionalAuthority = await requireInstitutionalAuthority({
      userId: ctx.user.id, organizationId: ctx.organizationId, minRole, operation: path, correlationId: ctx.correlationId,
    });
    return next({ ctx: { ...ctx, institutionalAuthority } });
  });
}
