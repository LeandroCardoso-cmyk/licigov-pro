/**
 * COMMERCIAL-GOVERNANCE-FAST-01 (D2) — recuperação EXCEPCIONAL de acesso de órgão sem administrador ativo. Exclusivo do Owner da
 * plataforma (governança ativa); nenhum usuário de órgão alcança estas rotas. Sem rota que pule a confirmação do segundo Owner.
 * Ver `services/tenantAccessRecoveryService.ts`.
 */
import { z } from "zod";
import { router } from "../_core/trpc";
import { clientIp, platformOwnerProcedure } from "../_core/platformProcedures";
import {
  confirmAccessRecovery, getAccessRecoveryStatus, issueAccessRecoveryInvitation, requestAccessRecovery, revokeAccessRecovery,
} from "../services/tenantAccessRecoveryService";
import type { ControlCenterActor } from "../db/controlCenterShared";

const target = { organizationId: z.number().int().positive(), email: z.string().min(3).max(254) };
const idem = z.string().min(8).max(128);

function actorOf(ctx: { user: { id: number }; correlationId: string; requiredAuthorities?: ControlCenterActor["requiredAuthorities"] } & { req?: { ip?: unknown } }): ControlCenterActor {
  return { actorUserId: ctx.user.id, correlationId: ctx.correlationId, ipAddress: clientIp(ctx), requiredAuthorities: ctx.requiredAuthorities };
}

export const controlCenterAccessRecoveryRouter = router({
  status: platformOwnerProcedure.input(z.object(target)).query(({ ctx, input }) => getAccessRecoveryStatus(actorOf(ctx), input)),
  /** Owner A: referência verificável do pedido/autoridade do órgão + justificativa. */
  request: platformOwnerProcedure
    .input(z.object({ ...target, name: z.string().max(120).optional(), reference: z.string().min(8).max(400), justification: z.string().min(20).max(1000), idempotencyKey: idem }))
    .mutation(({ ctx, input }) => requestAccessRecovery(actorOf(ctx), input)),
  /** Owner B (≠ A): confere a referência e ATESTA, em nome próprio, ser pessoa independente do solicitante. */
  confirm: platformOwnerProcedure
    .input(z.object({ ...target, reference: z.string().min(8).max(400), justification: z.string().min(20).max(1000), idempotencyKey: idem, attestIndependentPerson: z.literal(true) }))
    .mutation(({ ctx, input }) => {
      const { attestIndependentPerson, ...rest } = input;
      return confirmAccessRecovery(actorOf(ctx), { ...rest, attestedIndependent: attestIndependentPerson });
    }),
  revoke: platformOwnerProcedure
    .input(z.object({ ...target, reference: z.string().min(8).max(400), justification: z.string().min(20).max(1000), idempotencyKey: idem }))
    .mutation(({ ctx, input }) => revokeAccessRecovery(actorOf(ctx), input)),
  issueInvitation: platformOwnerProcedure
    .input(z.object(target))
    .mutation(({ ctx, input }) => issueAccessRecoveryInvitation(actorOf(ctx), input)),
});
