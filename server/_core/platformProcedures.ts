/**
 * ADMIN-1 — Procedures do LiciGov Control Center (autoridade de PLATAFORMA).
 *
 * Porta de entrada: `users.role = 'admin'` (identidade existente; sem segundo sistema de autenticação). Nenhum papel
 * institucional — inclusive owner do órgão — dá acesso. A autoridade efetiva (modo, Owner, capacidades) é RELIDA do
 * banco a cada requisição (revogação vale na requisição seguinte). ADMIN-6: a capacidade exigida segue no contexto
 * (`requiredAuthorities`) até o ator da mutação e é REVALIDADA dentro da transação, junto da auditoria
 * (`assertActorAuthorityInTx`) — vale para todas as mutações governadas que auditam pelo Control Center.
 * Estas procedures NÃO dependem do tenant selecionado: operar sobre um órgão exige `organizationId` explícito no
 * input e é auditado pela própria operação.
 */
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "./trpc";
import { loadPlatformAuthority } from "../db/platformAuthority";
import type { RequiredPlatformAuthority } from "../db/controlCenterShared";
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
  return next({ ctx: { ...ctx, platformAuthority, requiredAuthorities: [] as readonly RequiredPlatformAuthority[] } });
});

export function platformCapabilityProcedure(capability: PlatformCapability) {
  return platformAdminProcedure.use(async ({ ctx, next, path }) => {
    if (!hasPlatformCapability(ctx.platformAuthority, capability)) {
      structuredLog({ level: "warn", service: "rbac", operation: "control_center_capability_denied", procedure: path, capability, userId: ctx.user.id, correlationId: ctx.correlationId });
      throw new TRPCError({ code: "FORBIDDEN", message: `Sua conta não possui a capacidade necessária (${capability}) para esta operação.` });
    }
    return next({ ctx: { requiredAuthorities: [...(ctx.requiredAuthorities ?? []), { kind: "capability" as const, capability }] } });
  });
}

/**
 * ADMIN-6 — leitura que serve a mais de uma capacidade (ex.: lista de órgãos usada pelo comercial e pelo suporte):
 * basta UMA das capacidades. Não é usada para mutações (essas exigem a capacidade específica).
 */
export function platformAnyCapabilityProcedure(capabilities: readonly PlatformCapability[]) {
  return platformAdminProcedure.use(async ({ ctx, next, path }) => {
    if (!capabilities.some((c) => hasPlatformCapability(ctx.platformAuthority, c))) {
      structuredLog({ level: "warn", service: "rbac", operation: "control_center_capability_denied", procedure: path, capability: capabilities.join("|"), userId: ctx.user.id, correlationId: ctx.correlationId });
      throw new TRPCError({ code: "FORBIDDEN", message: `Sua conta não possui nenhuma das capacidades necessárias (${capabilities.join(" ou ")}) para esta consulta.` });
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
  return next({ ctx: { requiredAuthorities: [...(ctx.requiredAuthorities ?? []), { kind: "strategic" as const }] } });
});

export function clientIp(ctx: { req?: { ip?: unknown } }): string | undefined {
  return typeof ctx.req?.ip === "string" ? ctx.req.ip : undefined;
}
