/**
 * ADMIN-4 — LiciGov Control Center: painel do Owner (indicadores financeiros reais e custo de IA com metodologia
 * explícita), alertas do back-office (tela + enfileiramento idempotente opcional) e segurança da equipe da plataforma
 * (MFA TOTP e revogação de sessões no servidor). Somente procedures de PLATAFORMA; nada depende do tenant selecionado.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { COOKIE_NAME } from "@shared/const";
import { router } from "../_core/trpc";
import {
  platformAdminProcedure, platformCapabilityProcedure, platformStrategicProcedure,
} from "../_core/platformProcedures";
import { sdk, type SessionAmr } from "../_core/sdk";
import { getSessionCookieOptions } from "../_core/cookies";
import { SESSION_TTL_MS } from "../config/auth";
import { AI_CONFIG } from "../config/ai";
import { getControlCenterPolicyConfig } from "../config/controlCenter";
import {
  AI_COST_METHODOLOGY, AI_PRICE_TABLE_HISTORY, AI_PRICE_TABLE_VERSION, nextPriceAfter, priceAt, priceEntryView, priceScheduleView, pricedModels,
} from "../domain/aiCostMethodology";
import { CONTROL_CENTER_ALERT_LABELS } from "../domain/controlCenterAlerts";
import { hasPlatformCapability } from "../domain/platformCapabilities";
import { getAiUsageSummary, getFinanceDashboard } from "../db/controlCenterInsights";
import {
  assertRecentPassword, confirmMfaEnrollment, disableOwnMfa, enrollmentGrantRequired, getMfaProtectionStatus, getMfaStatus,
  issueMfaEnrollmentGrant, listOpenEnrollmentGrants, listStaffMfaStatus, PlatformSecurityError, regenerateRecoveryCodes,
  resetMfaByOwner, revokeOwnSessions, revokeUserSessionsByOwner, startMfaEnrollment,
} from "../db/platformSecurity";
import { listPlatformStaff } from "../db/platformAuthority";
import { alertsVisibleTo, ControlCenterAlertsDisabledError, enqueueAlertEmails, listActiveAlerts } from "../services/controlCenterAlertsService";
import { rateLimitMiddleware } from "../services/rateLimiter";
import { actorOf } from "./controlCenterCommercialRouter";

const finance = platformCapabilityProcedure("finance.manage");
const reason = z.string().trim().min(5).max(500);
const code = z.string().trim().min(6).max(20);
/** ADMIN-6 — reautenticação recente: a senha atual vai no próprio pedido da operação sensível (nunca é registrada). */
const currentPassword = z.string().min(1).max(128);

function translate(err: unknown): never {
  if (err instanceof PlatformSecurityError) {
    const map = {
      NOT_FOUND: "NOT_FOUND", INVALID_STATE: "PRECONDITION_FAILED", INVALID_CODE: "BAD_REQUEST", FORBIDDEN_TARGET: "FORBIDDEN",
      REAUTH_FAILED: "FORBIDDEN", GRANT_REQUIRED: "PRECONDITION_FAILED", KEY_UNAVAILABLE: "PRECONDITION_FAILED",
    } as const;
    throw new TRPCError({ code: map[err.code], message: err.message });
  }
  if (err instanceof ControlCenterAlertsDisabledError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: err.message });
  throw err;
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    translate(err);
  }
}

/** Reemite o cookie da sessão ATUAL com a nova tokenVersion (as demais sessões já foram invalidadas no servidor). */
function reissueSession(
  ctx: { req: Parameters<typeof getSessionCookieOptions>[0]; res: { cookie: (name: string, value: string, opts: object) => unknown } },
  user: { openId: string; name: string | null },
  tv: number,
  amr: SessionAmr,
) {
  return sdk.signSession({ openId: user.openId, appId: "licigov-pro", name: user.name ?? "", tv, amr }).then((token) => {
    ctx.res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(ctx.req), maxAge: SESSION_TTL_MS });
  });
}

/** Montado por espalhamento em `controlCenter` ⇒ caminhos `controlCenter.dashboard.*`, `.alerts.*`, `.security.*`. */
export const controlCenterInsightsRouters = {
  dashboard: router({
    finance: finance.query(async () => getFinanceDashboard()),
    aiUsage: finance.query(async () => {
      // ADMIN-UX-03 — tarifa vigente/próxima pelo relógio do SERVIDOR (nunca do navegador); só leitura do cronograma.
      const now = new Date();
      const current = priceAt(AI_CONFIG.model, now, { provider: AI_CONFIG.provider });
      return {
        ...(await getAiUsageSummary(now)),
        methodology: AI_COST_METHODOLOGY,
        priceTableVersion: AI_PRICE_TABLE_VERSION,
        priceTableHistory: AI_PRICE_TABLE_HISTORY,
        pricedModels: pricedModels(),
        priceSchedule: priceScheduleView(),
        serverNow: now.toISOString(),
        configured: {
          provider: AI_CONFIG.provider, model: AI_CONFIG.model, priced: current !== null,
          currentPrice: priceEntryView(current),
          nextPrice: priceEntryView(nextPriceAfter(AI_CONFIG.model, now, { provider: AI_CONFIG.provider })),
        },
      };
    }),
  }),

  alerts: router({
    list: platformAdminProcedure.query(async ({ ctx }) => ({
      alerts: alertsVisibleTo(await listActiveAlerts(), (c) => hasPlatformCapability(ctx.platformAuthority, c)),
      labels: CONTROL_CENTER_ALERT_LABELS,
      emailsEnabled: getControlCenterPolicyConfig().alertEmailsEnabled,
    })),
    enqueue: platformStrategicProcedure.mutation(async ({ ctx }) => guard(() => enqueueAlertEmails(actorOf(ctx)))),
  }),

  security: router({
    /** Própria conta — status, cadastro/confirmação e "encerrar outras sessões" acessíveis sem MFA (lista fechada). */
    self: router({
      status: platformAdminProcedure.query(async ({ ctx }) => ({
        mfa: await getMfaStatus(ctx.user.id),
        sessionAmr: ctx.sessionAmr ?? "pwd",
        mfaRequired: getControlCenterPolicyConfig().mfaRequired,
        enrollmentGrantRequired: enrollmentGrantRequired(),
      })),
      mfa: router({
        start: platformAdminProcedure
          .use(rateLimitMiddleware("mfaVerify"))
          .input(z.object({ currentPassword, grantCode: z.string().trim().max(40).optional() }))
          .mutation(async ({ ctx, input }) => guard(async () => {
            const actor = actorOf(ctx);
            await assertRecentPassword(actor, input.currentPassword);
            return startMfaEnrollment(ctx.user.id, ctx.user.email ?? `usuario-${ctx.user.id}`, {
              actor, grantCode: input.grantCode ?? null, requireGrant: enrollmentGrantRequired(),
            });
          })),
        confirm: platformAdminProcedure
          .use(rateLimitMiddleware("mfaVerify"))
          .input(z.object({ code }))
          .mutation(async ({ ctx, input }) => {
            const r = await guard(() => confirmMfaEnrollment(actorOf(ctx), input.code, Date.now()));
            await reissueSession(ctx, ctx.user, r.tokenVersion, "mfa");
            return { recoveryCodes: r.recoveryCodes };
          }),
        disable: platformAdminProcedure
          .use(rateLimitMiddleware("mfaVerify"))
          .input(z.object({ code, currentPassword }))
          .mutation(async ({ ctx, input }) => {
            const r = await guard(async () => {
              await assertRecentPassword(actorOf(ctx), input.currentPassword);
              return disableOwnMfa(actorOf(ctx), input.code, Date.now());
            });
            await reissueSession(ctx, ctx.user, r.tokenVersion, "pwd");
            return { success: true as const };
          }),
        /** ADMIN-6 — novo conjunto de códigos de recuperação (os anteriores deixam de valer). */
        regenerateRecoveryCodes: platformAdminProcedure
          .use(rateLimitMiddleware("mfaVerify"))
          .input(z.object({ code, currentPassword }))
          .mutation(async ({ ctx, input }) => guard(async () => {
            await assertRecentPassword(actorOf(ctx), input.currentPassword);
            return regenerateRecoveryCodes(actorOf(ctx), input.code, Date.now());
          })),
      }),
      sessions: router({
        revokeOthers: platformAdminProcedure.mutation(async ({ ctx }) => {
          const r = await guard(() => revokeOwnSessions(actorOf(ctx)));
          await reissueSession(ctx, ctx.user, r.tokenVersion, ctx.sessionAmr ?? "pwd");
          return { success: true as const };
        }),
      }),
    }),
    /** Equipe — adesão ao MFA (leitura) e atos do Owner (no modo de transição, qualquer admin, como a gestão de equipe). */
    staff: router({
      list: platformAdminProcedure.query(async () => {
        const [staff, mfa, grants] = await Promise.all([listPlatformStaff(), listStaffMfaStatus(), listOpenEnrollmentGrants()]);
        return staff.map((m) => {
          const s = mfa.find((x) => x.userId === m.id);
          const g = grants.find((x) => x.userId === m.id);
          return {
            userId: m.id, name: m.name ?? null, email: m.email ?? null, lastSignedIn: m.lastSignedIn ?? null,
            mfa: s?.status ?? "none", mfaEnabledAt: s?.enabledAt ?? null, enrollmentGrantOpenUntil: g?.expiresAt ?? null,
          };
        });
      }),
      resetMfa: platformStrategicProcedure
        .use(rateLimitMiddleware("mfaVerify"))
        .input(z.object({ userId: z.number().int().positive(), reason, currentPassword }))
        .mutation(async ({ ctx, input }) => guard(async () => {
          await assertRecentPassword(actorOf(ctx), input.currentPassword);
          return resetMfaByOwner(actorOf(ctx), input.userId, input.reason);
        })),
      /**
       * ADMIN-6 — autorização de (re)cadastro do MFA para OUTRA pessoa da equipe: uso único, 24 h, vinculada à conta.
       * O código aparece uma única vez; entregue-o à pessoa por um canal próprio (nunca por e-mail automático).
       */
      issueEnrollmentGrant: platformStrategicProcedure
        .use(rateLimitMiddleware("mfaVerify"))
        .input(z.object({ userId: z.number().int().positive(), reason, currentPassword }))
        .mutation(async ({ ctx, input }) => guard(async () => {
          await assertRecentPassword(actorOf(ctx), input.currentPassword);
          return issueMfaEnrollmentGrant(actorOf(ctx), input.userId, input.reason, Date.now());
        })),
      revokeSessions: platformStrategicProcedure
        .input(z.object({ userId: z.number().int().positive(), reason }))
        .mutation(async ({ ctx, input }) => {
          await guard(() => revokeUserSessionsByOwner(actorOf(ctx), input.userId, input.reason));
          return { success: true as const };
        }),
    }),
    /** ADMIN-6 — situação da proteção do MFA (origem da chave, registros pendentes de recifragem) — sem revelar chaves. */
    protection: platformStrategicProcedure.query(async () => getMfaProtectionStatus()),
  }),
};
