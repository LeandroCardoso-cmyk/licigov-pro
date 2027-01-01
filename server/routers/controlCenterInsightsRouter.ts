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
import {
  cancelExpense, createExpense, type ExpenseFields, getAiBreakdown, getClientProfile, getClientsEconomics, getConsolidated, getOrganizationAiUsage, getReconciliation, getScenarioDefaults,
  listExpenses, setFxPremise, updateExpense,
} from "../db/controlCenterEconomics";
import {
  AI_COST_GAP_LABELS, AI_METERING_GAPS, COMPETENCE, DEFAULT_SCENARIO_CLIENTS, EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, parseFxRate, simulate,
} from "../domain/controlCenterEconomics";
import { alertsVisibleTo, ControlCenterAlertsDisabledError, enqueueAlertEmails, listActiveAlerts } from "../services/controlCenterAlertsService";
import { rateLimitMiddleware } from "../services/rateLimiter";
import { parseCalendarDate } from "../domain/licenseResolution";
import { actorOf, calendarDate, cents, guard as commercialGuard, id, idempotencyKey, reaisText } from "./controlCenterCommercialRouter";

const finance = platformCapabilityProcedure("finance.manage");
const reason = z.string().trim().min(5).max(500);
const code = z.string().trim().min(6).max(20);
const competence = z.string().regex(COMPETENCE, "Mês no formato AAAA-MM").refine((v) => v >= "2020-01" && v <= "2100-12", "Mês fora do período aceito.");
/** Data que existe no calendário (31/02 é recusado). */
const realDate = calendarDate.refine((v) => parseCalendarDate(v) === v, "Data inexistente no calendário.");
const rowVersion = z.number().int().min(0);
/** Valores e câmbio chegam como texto e são convertidos aqui: nada de ponto flutuante vindo do navegador. */
const expenseInput = z.object({
  vendor: z.string().trim().min(2).max(160), description: z.string().trim().min(2).max(255), category: z.enum(EXPENSE_CATEGORIES),
  behavior: z.enum(["fixed", "variable"]), recurrence: z.enum(["recurring", "one_off"]), clientId: id.nullable(),
  /** Preenchido só quando o lançamento é a fatura mensal do provedor de IA (conciliação). */
  aiProvider: z.enum(["gemini", "claude", "openai"]).nullable(),
  currency: z.enum(["BRL", "USD"]), amount: reaisText, fxRate: z.string().max(12).nullable(), fxSource: z.string().trim().max(120).nullable(), fxReferenceOn: realDate.nullable(),
  competence, competenceEnd: competence.nullable(), documentRef: z.string().trim().max(100).nullable(),
});

function fxRate(text: string): number {
  const micro = parseFxRate(text);
  if (micro === null) throw new TRPCError({ code: "BAD_REQUEST", message: "Câmbio inválido. Informe reais por dólar, por exemplo 5,4321." });
  return micro;
}

function expenseFields(i: z.infer<typeof expenseInput>): ExpenseFields {
  const usesFx = i.currency === "USD" || i.aiProvider !== null;
  const own = usesFx ? i.fxRate?.trim() || null : null;
  if (usesFx && !own && (i.fxSource || i.fxReferenceOn)) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o câmbio junto com a fonte e a data, ou deixe os três em branco." });
  return {
    vendor: i.vendor, description: i.description, category: i.category, behavior: i.behavior, recurrence: i.recurrence, allocation: i.clientId === null ? "shared" : "direct",
    clientId: i.clientId, aiProvider: i.aiProvider, currency: i.currency, amountCents: cents(i.amount, "Valor"),
    fxBrlPerUsdMicro: own ? fxRate(own) : null, fxSource: own ? i.fxSource || null : null, fxReferenceOn: own ? i.fxReferenceOn : null,
    competence: i.competence, competenceEnd: i.competenceEnd, documentRef: i.documentRef || null,
  };
}

const percent = z.number().int().min(-90).max(500);
const optionalMoney = (text: string | null, label: string): number | null => (text === null || text.trim() === "" ? null : cents(text, label, { allowZero: true }));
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

  /** EXP-V21 D — economia gerencial: consumo de IA, situação por cliente, despesas, consolidado, simulação e conciliação. */
  economics: router({
    consolidated: finance.query(async () => ({ ...(await getConsolidated()), gapLabels: AI_COST_GAP_LABELS })),
    aiBreakdown: finance.input(z.object({ month: competence, organizationId: id.optional() }))
      .query(async ({ input }) => ({ ...(await getAiBreakdown(input.month, input.organizationId)), meteringGaps: AI_METERING_GAPS })),
    /** Entrada direta de um órgão: sem identificador válido a chamada é recusada, nunca respondida com a visão global. */
    organizationAiUsage: finance.input(z.object({ month: competence, organizationId: id })).query(async ({ input }) => {
      const usage = await getOrganizationAiUsage(input.month, input.organizationId);
      if (!usage) throw new TRPCError({ code: "NOT_FOUND", message: "Órgão não encontrado." });
      return { ...usage, meteringGaps: AI_METERING_GAPS };
    }),
    clients: finance.input(z.object({ month: competence })).query(async ({ input }) => ({ ...(await getClientsEconomics(input.month)), gapLabels: AI_COST_GAP_LABELS })),
    client: finance.input(z.object({ clientId: id })).query(async ({ input }) => {
      const profile = await getClientProfile(input.clientId);
      if (!profile) throw new TRPCError({ code: "NOT_FOUND", message: "Cliente não encontrado." });
      return { ...profile, gapLabels: AI_COST_GAP_LABELS };
    }),
    expenses: router({
      list: finance.query(async () => ({ ...(await listExpenses()), categoryLabels: EXPENSE_CATEGORY_LABELS })),
      create: finance.input(z.object({ expense: expenseInput, idempotencyKey }))
        .mutation(async ({ ctx, input }) => commercialGuard(async () => createExpense(actorOf(ctx), expenseFields(input.expense), input.idempotencyKey))),
      update: finance.input(z.object({ id, expense: expenseInput, expectedRowVersion: rowVersion })).mutation(async ({ ctx, input }) => {
        await commercialGuard(async () => updateExpense(actorOf(ctx), input.id, expenseFields(input.expense), input.expectedRowVersion));
        return { success: true as const };
      }),
      cancel: finance.input(z.object({ id, reason, expectedRowVersion: rowVersion })).mutation(async ({ ctx, input }) => {
        await commercialGuard(async () => cancelExpense(actorOf(ctx), input.id, input.reason, input.expectedRowVersion));
        return { success: true as const };
      }),
    }),
    setFx: finance.input(z.object({ competence, rate: z.string().max(12), source: z.string().trim().min(3).max(120), referenceOn: realDate, expectedRowVersion: rowVersion }))
      .mutation(async ({ ctx, input }) => {
        const { rate, expectedRowVersion, ...rest } = input;
        await commercialGuard(async () => setFxPremise(actorOf(ctx), { ...rest, brlPerUsdMicro: fxRate(rate) }, expectedRowVersion));
        return { success: true as const };
      }),
    scenarioDefaults: finance.query(async () => ({ ...(await getScenarioDefaults(new Date(), { provider: AI_CONFIG.provider, model: AI_CONFIG.model })), clients: [...DEFAULT_SCENARIO_CLIENTS] })),
    /** Simulação pura: nada é gravado e nenhuma premissa ausente é preenchida pelo servidor. */
    simulate: finance.input(z.object({
      clients: z.array(z.number().int().min(1).max(10_000)).min(1).max(10), ticket: reaisText, aiMicroUsdPerClient: z.number().int().min(0).max(100_000_000_000).nullable(),
      fxRate: z.string().max(12).nullable(), usageChangePercent: percent, tariffChangePercent: percent,
      supportPerClient: reaisText.nullable(), otherVariablePerClient: reaisText.nullable(), fixed: reaisText.nullable(),
    })).query(({ input }) => simulate({
      clients: input.clients, ticketCents: cents(input.ticket, "Valor mensal por cliente"), aiMicroUsdPerClient: input.aiMicroUsdPerClient,
      brlPerUsdMicro: input.fxRate?.trim() ? fxRate(input.fxRate) : null, usageChangePercent: input.usageChangePercent, tariffChangePercent: input.tariffChangePercent,
      supportCentsPerClient: optionalMoney(input.supportPerClient, "Suporte por cliente"), otherVariableCentsPerClient: optionalMoney(input.otherVariablePerClient, "Outros custos por cliente"),
      fixedCents: optionalMoney(input.fixed, "Custos fixos"),
    })),
    reconciliation: finance.input(z.object({ month: competence })).query(async ({ input }) => getReconciliation(input.month)),
  }),

  alerts: router({
    list: platformAdminProcedure.query(async ({ ctx }) => ({
      alerts: alertsVisibleTo(await listActiveAlerts(new Date(), hasPlatformCapability(ctx.platformAuthority, "finance.manage")), (c) => hasPlatformCapability(ctx.platformAuthority, c)),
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
