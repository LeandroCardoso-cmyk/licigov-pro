/**
 * ADMIN-1 — Procedures do LiciGov Control Center (autoridade de PLATAFORMA).
 *
 * Porta de entrada: `users.role = 'admin'` (identidade existente; sem segundo sistema de autenticação). Nenhum papel
 * institucional — inclusive owner do órgão — dá acesso. A autoridade efetiva (modo, Owner, capacidades) é RELIDA do
 * banco a cada requisição (revogação vale na requisição seguinte) e revalidada nas mutações dentro da transação.
 * Estas procedures NÃO dependem do tenant selecionado: operar sobre um órgão exige `organizationId` explícito no
 * input e é auditado pela própria operação.
 */
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "./trpc";
import { loadPlatformAuthority } from "../db/platformAuthority";
import { structuredLog } from "../services/observabilityService";
import { CONTROL_CENTER_MFA_REQUIRED_MESSAGE, isMfaExemptPath } from "./platformMfaGate";
import {
  canManagePlatformStaff,
  hasPlatformCapability,
  type PlatformCapability,
} from "../domain/platformCapabilities";

export const CONTROL_CENTER_DENIED_MESSAGE = "O LiciGov Control Center é restrito à equipe autorizada da plataforma.";
/** ADMIN-4 — o portão da política de MFA vive em `platformMfaGate` (aplicado já no `requireUser`); reexportado aqui. */
export { CONTROL_CENTER_MFA_REQUIRED_MESSAGE, isMfaExemptPath };

export const platformAdminProcedure = protectedProcedure.use(async ({ ctx, next, path }) => {
  if (ctx.user.role !== "admin") {
    structuredLog({ level: "warn", service: "rbac", operation: "control_center_denied", procedure: path, userId: ctx.user.id, correlationId: ctx.correlationId });
    throw new TRPCError({ code: "FORBIDDEN", message: CONTROL_CENTER_DENIED_MESSAGE });
  }
  const platformAuthority = await loadPlatformAuthority(ctx.user.id, ctx.user.role);
  return next({ ctx: { ...ctx, platformAuthority } });
});

export function platformCapabilityProcedure(capability: PlatformCapability) {
  return platformAdminProcedure.use(async ({ ctx, next, path }) => {
    if (!hasPlatformCapability(ctx.platformAuthority, capability)) {
      structuredLog({ level: "warn", service: "rbac", operation: "control_center_capability_denied", procedure: path, capability, userId: ctx.user.id, correlationId: ctx.correlationId });
      throw new TRPCError({ code: "FORBIDDEN", message: `Sua conta não possui a capacidade necessária (${capability}) para esta operação.` });
    }
    return next();
  });
}

/** Atos exclusivos do Owner da plataforma (gestão de capacidades). Indisponíveis até o bootstrap governado. */
export const platformOwnerProcedure = platformAdminProcedure.use(async ({ ctx, next, path }) => {
  if (!ctx.platformAuthority.isOwner) {
    structuredLog({ level: "warn", service: "rbac", operation: "control_center_owner_denied", procedure: path, userId: ctx.user.id, mode: ctx.platformAuthority.mode, correlationId: ctx.correlationId });
    throw new TRPCError({
      code: "FORBIDDEN",
      message: ctx.platformAuthority.mode === "transition"
        ? "O Owner da plataforma ainda não foi designado (bootstrap governado pendente)."
        : "Somente o Owner da plataforma pode realizar esta operação.",
    });
  }
  return next();
});

/** Atos estratégicos (equipe, bloqueio institucional de órgão): qualquer admin no modo de transição; Owner no governado. */
export const platformStrategicProcedure = platformAdminProcedure.use(async ({ ctx, next }) => {
  if (!canManagePlatformStaff(ctx.platformAuthority)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Com o Owner da plataforma designado, só ele pode realizar esta operação." });
  }
  return next();
});

export function clientIp(ctx: { req?: { ip?: unknown } }): string | undefined {
  return typeof ctx.req?.ip === "string" ? ctx.req.ip : undefined;
}
