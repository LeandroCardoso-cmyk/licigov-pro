import { protectedProcedure, router } from "../_core/trpc";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import * as db from "../db";
import { sanitizeUsers } from "../services/userProjection";

async function applyPlatformAdminRoleChange(
  ctx: { user: { id: number }; req?: { ip?: unknown }; correlationId?: string },
  targetUserId: number,
  newRole: "user" | "admin",
): Promise<{ success: true; changed: boolean }> {
  let outcome: db.PlatformAdminRoleChangeOutcome;
  try {
    outcome = await db.changePlatformAdminRoleAudited({
      actorUserId: ctx.user.id,
      targetUserId,
      newRole,
      ipAddress: typeof ctx.req?.ip === "string" ? ctx.req.ip : undefined,
      correlationId: ctx.correlationId,
    });
  } catch (err) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Não foi possível concluir a alteração de administrador (auditoria ou bloqueio concorrente) — nada foi alterado. Tente novamente.",
      cause: err instanceof Error ? err : undefined,
    });
  }
  if (outcome.kind === "actor_not_admin") throw new TRPCError({ code: "FORBIDDEN", message: "Apenas administradores" });
  if (outcome.kind === "not_found") throw new TRPCError({ code: "NOT_FOUND", message: "Usuário não encontrado" });
  if (outcome.kind === "last_admin") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Não é possível rebaixar o último administrador da plataforma. Promova outro administrador antes.",
    });
  }
  if (outcome.kind === "actor_not_owner") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Com o Owner da plataforma designado, só ele gerencia a equipe da plataforma." });
  }
  if (outcome.kind === "last_owner") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Não é possível rebaixar o último Owner da plataforma. Designe outro Owner antes.",
    });
  }
  return { success: true, changed: outcome.changed };
}

export const adminRouter = router({
  listUsers: protectedProcedure
    .query(async ({ ctx }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Apenas administradores" });
      // PR A.1 — nunca mais passwordHash/signaturePassword de TODOS os usuários ao cliente.
      return sanitizeUsers(await db.getAllUsers());
    }),

  // ADMIN-0.1 — promoção/rebaixamento atômicos, serializados e auditados (falha fechada): ver
  // `db.changePlatformAdminRoleAudited`. Recusa rebaixar o último administrador de plataforma.
  promoteToAdmin: protectedProcedure
    .input(z.object({ userId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Apenas administradores" });
      return applyPlatformAdminRoleChange(ctx, input.userId, "admin");
    }),

  demoteFromAdmin: protectedProcedure
    .input(z.object({ userId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Apenas administradores" });
      return applyPlatformAdminRoleChange(ctx, input.userId, "user");
    }),

  getUserStats: protectedProcedure
    .input(z.object({ userId: z.number() }))
    .query(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Apenas administradores" });
      return await db.getUserStats(input.userId);
    }),

  getAuditLogs: protectedProcedure
    .input(z.object({ limit: z.number().optional() }))
    .query(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Apenas administradores" });
      return await db.getAuditLogs(input.limit);
    }),
});
