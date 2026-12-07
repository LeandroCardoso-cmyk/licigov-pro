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
import { AI_COST_METHODOLOGY, AI_PRICE_TABLE, AI_PRICE_TABLE_VERSION, priceFor } from "../domain/aiCostMethodology";
import { CONTROL_CENTER_ALERT_LABELS } from "../domain/controlCenterAlerts";
import { hasPlatformCapability } from "../domain/platformCapabilities";
import { getAiUsageSummary, getFinanceDashboard } from "../db/controlCenterInsights";
import {
  confirmMfaEnrollment, disableOwnMfa, getMfaStatus, listStaffMfaStatus, PlatformSecurityError, resetMfaByOwner,
  revokeOwnSessions, revokeUserSessionsByOwner, startMfaEnrollment,
} from "../db/platformSecurity";
import { listPlatformStaff } from "../db/platformAuthority";
import { alertsVisibleTo, ControlCenterAlertsDisabledError, enqueueAlertEmails, listActiveAlerts } from "../services/controlCenterAlertsService";
import { rateLimitMiddleware } from "../services/rateLimiter";
import { actorOf } from "./controlCenterCommercialRouter";

const finance = platformCapabilityProcedure("finance.manage");
const reason = z.string().trim().min(5).max(500);
const code = z.string().trim().min(6).max(20);

function translate(err: unknown): never {
  if (err instanceof PlatformSecurityError) {
    const map = { NOT_FOUND: "NOT_FOUND", INVALID_STATE: "PRECONDITION_FAILED", INVALID_CODE: "BAD_REQUEST", FORBIDDEN_TARGET: "FORBIDDEN" } as const;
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
    aiUsage: finance.query(async () => ({
      ...(await getAiUsageSummary()),
      methodology: AI_COST_METHODOLOGY,
      priceTableVersion: AI_PRICE_TABLE_VERSION,
      pricedModels: Object.keys(AI_PRICE_TABLE),
      configured: { provider: AI_CONFIG.provider, model: AI_CONFIG.model, priced: priceFor(AI_CONFIG.model) !== null },
    })),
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
    /** Própria conta — acessível sem MFA mesmo com a política ligada (para cadastrar). */
    self: router({
      status: platformAdminProcedure.query(async ({ ctx }) => ({
        mfa: await getMfaStatus(ctx.user.id),
        sessionAmr: ctx.sessionAmr ?? "pwd",
        mfaRequired: getControlCenterPolicyConfig().mfaRequired,
      })),
      mfa: router({
        start: platformAdminProcedure.mutation(async ({ ctx }) =>
          guard(() => startMfaEnrollment(ctx.user.id, ctx.user.email ?? `usuario-${ctx.user.id}`))),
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
          .input(z.object({ code }))
          .mutation(async ({ ctx, input }) => {
            const r = await guard(() => disableOwnMfa(actorOf(ctx), input.code, Date.now()));
            await reissueSession(ctx, ctx.user, r.tokenVersion, "pwd");
            return { success: true as const };
          }),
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
        const [staff, mfa] = await Promise.all([listPlatformStaff(), listStaffMfaStatus()]);
        return staff.map((m) => {
          const s = mfa.find((x) => x.userId === m.id);
          return { userId: m.id, name: m.name ?? null, email: m.email ?? null, lastSignedIn: m.lastSignedIn ?? null, mfa: s?.status ?? "none", mfaEnabledAt: s?.enabledAt ?? null };
        });
      }),
      resetMfa: platformStrategicProcedure
        .input(z.object({ userId: z.number().int().positive(), reason }))
        .mutation(async ({ ctx, input }) => guard(() => resetMfaByOwner(actorOf(ctx), input.userId, input.reason))),
      revokeSessions: platformStrategicProcedure
        .input(z.object({ userId: z.number().int().positive(), reason }))
        .mutation(async ({ ctx, input }) => {
          await guard(() => revokeUserSessionsByOwner(actorOf(ctx), input.userId, input.reason));
          return { success: true as const };
        }),
    }),
  }),
};
