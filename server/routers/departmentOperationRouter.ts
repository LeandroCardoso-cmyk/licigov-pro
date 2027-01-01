/**
 * FASE 5 — Department Operation Router (Centro de Operações, operacional).
 *
 * Expõe as 5 áreas: Centro de Operações (dashboard), Painel de Acompanhamento,
 * Calendário, Timeline e Caixa de Entrada — além de indicadores, recomendações e
 * relatórios. Apenas consolida/acompanha/recomenda — nunca cria licitações/contratos/
 * pareceres. tenantProcedure, multi-tenant.
 */
import { createHmac } from "crypto";
import { z } from "zod";
import { institutionalProcedure, router, tenantProcedure } from "../_core/trpc";
import { AUTH_CONFIG } from "../config/auth";
import { getOrganizationById } from "../db";
import { AGENDA_CATEGORIES, AGENDA_PERIODS, AGENDA_URGENCIES } from "../../shared/operationalAgenda";
import { validLocalDate } from "../domain/operationRecordSchedule";
import {
  getAgenda, getDashboard, getMonitoringPage, getMonitoringPanel, getTvPanel, getCalendar, getTimeline, getInbox,
  getRecommendations, generateOperationalReport,
} from "../services/departmentOperationService";

/** Data de referência (hoje) para filtros de calendário/indicadores. */
function todayIso(): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

const REPORT_KINDS = ["operacional", "pendencias", "produtividade"] as const;

export const departmentOperationRouter = router({
  /** ÁREA 1 — Centro de Operações: indicadores + eventos de hoje e futuros. */
  dashboard: tenantProcedure
    .input(z.object({ today: z.string().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      return getDashboard({ organizationId: orgId, today: input?.today ?? todayIso() });
    }),

  /** Indicadores isolados (para o painel de indicadores). */
  indicators: tenantProcedure
    .input(z.object({ today: z.string().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const snapshot = await getDashboard({ organizationId: orgId, today: input?.today ?? todayIso() });
      return { indicators: snapshot.indicators };
    }),

  /** ÁREA 2 — Painel de Acompanhamento (substitui a planilha). */
  monitoringPanel: tenantProcedure
    .input(z.object({ today: z.string().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const rows = await getMonitoringPanel({ organizationId: orgId, today: input?.today ?? todayIso() });
      return { rows, total: rows.length };
    }),

  /** Painel de Acompanhamento paginado, com busca e filtros no servidor. */
  monitoringPage: tenantProcedure
    .input(z.object({
      search: z.string().max(120).optional(), origin: z.enum(["processo_licitatorio", "contratacao_direta", "registro"]).nullish(),
      situation: z.enum(["verde", "amarelo", "azul", "vermelho", "cinza"]).nullish(),
      page: z.number().int().min(1).max(100_000).default(1), pageSize: z.number().int().min(5).max(100).default(10),
    }).strict())
    .query(({ input, ctx }) => getMonitoringPage({ organizationId: ctx.organizationId!, today: todayIso(), filter: input })),

  /** Agenda acionável: compromissos por urgência, com os prazos do mesmo contrato reunidos. */
  agenda: tenantProcedure
    .input(z.object({
      period: z.enum(AGENDA_PERIODS).default("todos"), category: z.enum(AGENDA_CATEGORIES).nullish(), urgency: z.enum(AGENDA_URGENCIES).nullish(),
      limit: z.number().int().min(1).max(500).default(8),
    }).strict())
    .query(({ input, ctx }) => getAgenda({ organizationId: ctx.organizationId!, today: todayIso(), filter: input, limit: input.limit })),

  /**
   * Modo TV — somente leitura. Exige vínculo REAL e ativo com o órgão, relido do banco a cada atualização (`institutionalProcedure`,
   * piso `viewer`, sem permissão nova): revogação vale na chamada seguinte e o acesso técnico de administrador da plataforma é recusado.
   * O payload é a lista fechada de `shared/tvPanel.ts`.
   */
  tvPanel: institutionalProcedure("viewer")
    .query(async ({ ctx }) => {
      const organizationId = ctx.organizationId!;
      const organization = await getOrganizationById(organizationId);
      return getTvPanel({
        organizationId, organizationName: organization?.nome ?? "", elevatedSession: ctx.institutionalAuthority.role !== "viewer",
        scope: createHmac("sha256", AUTH_CONFIG.jwtSecret).update(`tv:${organizationId}:${ctx.user.id}`).digest("hex").slice(0, 16),
        today: todayIso(), now: new Date().toISOString(),
      });
    }),

  /** ÁREA 3 — Calendário Operacional (janela de datas). */
  calendar: tenantProcedure
    .input(z.object({ from: z.string().refine(validLocalDate), to: z.string().refine(validLocalDate) }).refine(v => v.to >= v.from, { message: "Período do calendário inválido." }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const events = await getCalendar({ organizationId: orgId, from: input.from, to: input.to });
      return { events, total: events.length };
    }),

  /** ÁREA 4 — Timeline Operacional (append-only). */
  timeline: tenantProcedure
    .input(z.object({ limit: z.number().min(1).max(500).optional() }).optional())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const timeline = await getTimeline({ organizationId: orgId, limit: input?.limit ?? 100 });
      return { timeline, total: timeline.length };
    }),

  /** ÁREA 5 — Minha Caixa de Entrada. */
  inbox: tenantProcedure
    .query(async ({ ctx }) => {
      const orgId = ctx.organizationId!;
      return getInbox({ organizationId: orgId, userId: ctx.user.id });
    }),

  /** Recomendações operacionais (Adaptive Recommendation Engine). */
  recommendations: tenantProcedure
    .input(z.object({ today: z.string().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const recommendations = await getRecommendations({ organizationId: orgId, today: input?.today ?? todayIso() });
      return { recommendations, total: recommendations.length };
    }),

  /** Relatórios operacionais (DOCX/PDF). */
  generateReport: tenantProcedure
    .input(z.object({ kind: z.enum(REPORT_KINDS), today: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      return generateOperationalReport({ organizationId: orgId, kind: input.kind, today: input.today ?? todayIso() });
    }),
});
