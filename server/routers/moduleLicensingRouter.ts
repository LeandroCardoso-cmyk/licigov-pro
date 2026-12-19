/**
 * Sprint 5.0.1 — Module Licensing Router (operational).
 *
 * Ativação, bloqueio, validação e consulta de módulos licenciados por organização.
 * tenantProcedure, multi-tenant, determinístico.
 *
 * SEC-04 (LICIGOV-LAUNCH-READY) — licenciamento é ato COMERCIAL da plataforma, não decisão do órgão: as mutações
 * (`activateModule`/`deactivateModule`) exigem administrador de plataforma com tenant EXPLÍCITO (X-Organization-Id,
 * acesso auditado fail-closed pelo `resolveTenant`). Antes, qualquer membro (inclusive viewer) autolicenciava o próprio
 * órgão — plano, validade e features — contornando o gate `isModuleLicensed`. Consultas seguem no escopo do tenant.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { router, tenantProcedure } from "../_core/trpc";
import { structuredLog } from "../services/observabilityService";
import { ALL_BUSINESS_DOMAIN_CODES, type BusinessDomainCode } from "../domain/businessDomain";
import {
  activateModule,
  deactivateModule,
  listOrganizationModules,
  validateLicense,
} from "../services/moduleLicensingService";
import { listFlags } from "../services/moduleFeatureFlagService";
import * as db from "../db";
import { LicenseGovernanceError } from "../db/licenseGovernance";
import { loadPlatformAuthority } from "../db/platformAuthority";
import { hasPlatformCapability } from "../domain/platformCapabilities";

const DOMAIN_CODES = ALL_BUSINESS_DOMAIN_CODES as [BusinessDomainCode, ...BusinessDomainCode[]];
const PLANS = ["trial", "basic", "professional", "enterprise"] as const;

/** Mutação de licença: só administrador de plataforma (tenant explícito e auditado). Recusa logada; sem bypass por papel no órgão. */
const platformLicensingProcedure = tenantProcedure.use(async opts => {
  const { ctx, next, path } = opts;
  if (ctx.user.role === "admin" && ctx.platformAdminAccess === true) {
    // ADMIN-1 — além do acesso técnico auditado ao tenant, exige a capacidade `licensing.manage` (relida do banco).
    const authority = await loadPlatformAuthority(ctx.user.id, ctx.user.role);
    if (hasPlatformCapability(authority, "licensing.manage")) return next();
  }
  structuredLog({
    level: "warn", service: "rbac", operation: "module_licensing_denied",
    procedure: path, userRole: ctx.orgMembership?.role ?? null,
    userId: ctx.user.id, organizationId: ctx.organizationId ?? undefined, correlationId: ctx.correlationId,
  });
  throw new TRPCError({ code: "FORBIDDEN", message: "O licenciamento de módulos é gerido pela administração da plataforma." });
});

/** LR-04 — data de calendário REAL (rejeita 2027-02-30, que o Date.parse aceitaria) e futura. */
export function isFutureCalendarDate(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return false;
  const ts = Date.parse(v);
  return !Number.isNaN(ts) && ts > Date.now();
}

/** LR-04 — registro persistido de cada mutação de licença (quem, órgão, o quê), ANTES de mutar. Falha ⇒ a mutação não ocorre. */
async function auditLicensingMutation(
  ctx: { user: { id: number }; correlationId?: string; req: { ip?: unknown } },
  details: Record<string, unknown>,
): Promise<void> {
  try {
    await db.createAuditLog({
      adminId: ctx.user.id,
      targetUserId: null,
      action: "other",
      // Registro do PEDIDO pela fachada legada (fail-closed); a mutação efetiva é auditada pelo motor governado na
      // mesma transação da escrita (`module_license_<ação>`), com o mesmo correlationId.
      details: JSON.stringify({ ...details, phase: "requested", correlationId: ctx.correlationId }),
      ipAddress: typeof ctx.req.ip === "string" ? ctx.req.ip : undefined,
    });
  } catch (err) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Falha ao registrar a auditoria do licenciamento — operação não realizada (fail-closed).",
      cause: err instanceof Error ? err : undefined,
    });
  }
}

/** ADMIN-1 — erros do motor governado traduzidos para o cliente (sem detalhe interno). */
export async function runGovernedLicensing<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LicenseGovernanceError) {
      const code = err.code === "ORG_NOT_FOUND" ? "NOT_FOUND"
        : err.code === "VERSION_CONFLICT" || err.code === "IDEMPOTENCY_KEY_REUSED" ? "CONFLICT"
        : err.code === "INVALID_TERM" ? "BAD_REQUEST"
        : "PRECONDITION_FAILED";
      throw new TRPCError({ code, message: err.message, cause: err });
    }
    if (err instanceof TRPCError) throw err; // ADMIN-6 — ex.: autoridade revogada durante a transação (FORBIDDEN)
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Não foi possível concluir a operação de licença (auditoria ou bloqueio concorrente) — nada foi alterado.",
      cause: err instanceof Error ? err : undefined,
    });
  }
}

export const moduleLicensingRouter = router({
  listModules: tenantProcedure
    .query(async ({ ctx }) => {
      const orgId = ctx.organizationId!;
      const modules = await listOrganizationModules(orgId);
      return { modules, total: modules.length };
    }),

  activateModule: platformLicensingProcedure
    .input(z.object({
      code: z.enum(DOMAIN_CODES),
      plan: z.enum(PLANS).optional(),
      // LR-04 — validade explícita e coerente: data ISO (AAAA-MM-DD ou data-hora) futura; ausente = sem termo.
      expirationDate: z.string().max(30).refine(isFutureCalendarDate, "Validade deve ser uma data futura válida (AAAA-MM-DD).").optional(),
      licensedFeatures: z.array(z.string()).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      // LR-04 — auditoria DA MUTAÇÃO (além da auditoria de acesso do resolveTenant), fail-closed: sem registro, nada muda.
      await auditLicensingMutation(ctx, { event: "module_license_activate", organizationId: orgId, code: input.code, plan: input.plan ?? "trial", expirationDate: input.expirationDate ?? null, licensedFeatures: input.licensedFeatures ?? [] });
      const { result, missingDependencies } = await runGovernedLicensing(() => activateModule({
        organizationId: orgId,
        businessDomainCode: input.code,
        plan: input.plan,
        expirationDate: input.expirationDate ?? null,
        actorUserId: ctx.user.id,
        correlationId: ctx.correlationId,
        ipAddress: typeof ctx.req.ip === "string" ? ctx.req.ip : undefined,
      }));
      const module = {
        id: result.status.licenseId, organizationId: orgId, businessDomainCode: input.code, plan: result.status.plan,
        state: result.status.state, expirationDate: result.status.validUntil,
      };
      return { module, missingDependencies, warning: missingDependencies.length > 0 ? `Dependências não licenciadas: ${missingDependencies.join(", ")}` : null };
    }),

  deactivateModule: platformLicensingProcedure
    .input(z.object({ code: z.enum(DOMAIN_CODES) }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await auditLicensingMutation(ctx, { event: "module_license_deactivate", organizationId: orgId, code: input.code });
      await runGovernedLicensing(() => deactivateModule({
        organizationId: orgId,
        businessDomainCode: input.code,
        actorUserId: ctx.user.id,
        correlationId: ctx.correlationId,
        ipAddress: typeof ctx.req.ip === "string" ? ctx.req.ip : undefined,
      }));
      return { success: true, code: input.code, active: false };
    }),

  listFeatures: tenantProcedure
    .query(async ({ ctx }) => {
      const orgId = ctx.organizationId!;
      const features = await listFlags(orgId);
      return { features, total: features.length };
    }),

  validateLicense: tenantProcedure
    .input(z.object({ code: z.enum(DOMAIN_CODES) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const validation = await validateLicense(orgId, input.code, new Date());
      return validation;
    }),

  getOrganizationModules: tenantProcedure
    .query(async ({ ctx }) => {
      const orgId = ctx.organizationId!;
      const modules = await listOrganizationModules(orgId);
      return { organizationId: orgId, modules };
    }),
});
