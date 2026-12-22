/**
 * C.3A-OPS — Router institucional de controle de feature flags tenant-aware.
 *
 * Superfície MÍNIMA (apenas consulta + alteração), restrita a `adminProcedure` (admin de PLATAFORMA) —
 * não a operator/manager/owner de organização. NÃO contém regra de negócio: delega tudo ao
 * `featureFlagAdminService` (guarda de ambiente, allowlist, idempotência, transação atômica flag+auditoria,
 * invalidação de cache). Sem rollout %, sem ativar nenhuma flag por default.
 */

import { z } from "zod";
import { router } from "../_core/trpc";
import { platformCapabilityProcedure } from "../_core/platformProcedures";
import { resolveTenantFlag, setTenantFlag } from "../services/featureFlagAdminService";

/**
 * ADMIN-6 — alterar/consultar a flag de QUALQUER órgão é suporte técnico a tenant: exige `tenant.support` (no modo
 * governado, só quem recebeu a capacidade; no de transição, todo admin, como antes). Revalidada a cada requisição.
 */
const tenantSupportProcedure = platformCapabilityProcedure("tenant.support");

export const featureFlagAdminRouter = router({
  /** CONSULTA: estado tenant-aware de uma flag (override/enabled/percentage/expiresAt/effectiveValue/origin). */
  getTenantFlag: tenantSupportProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        flagName: z.string().min(1).max(100),
      }),
    )
    .query(async ({ input }) => {
      return resolveTenantFlag(input.flagName, input.organizationId);
    }),

  /**
   * ALTERA: UPSERT auditável e idempotente do override do tenant. Em produção, só as flags de
   * `PRODUCTION_GOVERNABLE_TENANT_FLAGS` (demais → FORBIDDEN); organizationId sempre obrigatório.
   */
  setTenantFlag: tenantSupportProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        flagName: z.string().min(1).max(100),
        enabled: z.boolean(),
        expiresAt: z.coerce.date().nullish(),
        reason: z.string().trim().min(1, "Justificativa obrigatória."),
        idempotencyKey: z.string().trim().min(1, "idempotencyKey obrigatória."),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return setTenantFlag({
        organizationId: input.organizationId,
        flagName: input.flagName,
        enabled: input.enabled,
        expiresAt: input.expiresAt ?? null,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
        actorUserId: ctx.user.id,
        actorName: ctx.user.name ?? null,
        actorEmail: ctx.user.email ?? null,
        actorRole: ctx.user.role ?? null,
        correlationId: ctx.correlationId,
        requestId: ctx.requestId,
      });
    }),
});
