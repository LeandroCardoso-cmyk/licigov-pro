/**
 * ADMIN-1 — LiciGov Control Center (back-office do fornecedor). Somente procedures de PLATAFORMA: nenhuma depende do
 * tenant selecionado (`X-Organization-Id` é ignorado); operar sobre um órgão exige `organizationId` explícito no input
 * e cada mutação é auditada na própria transação. Dados comerciais nunca são expostos a `tenantProcedure`.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { router } from "../_core/trpc";
import {
  clientIp,
  platformAdminProcedure,
  platformCapabilityProcedure,
  platformOwnerProcedure,
  platformStrategicProcedure,
} from "../_core/platformProcedures";
import {
  DELEGABLE_PLATFORM_CAPABILITIES,
  PLATFORM_CAPABILITIES,
  PLATFORM_CAPABILITY_LABELS,
} from "../domain/platformCapabilities";
import {
  grantPlatformCapabilityAudited,
  listCapabilityGrantHistory,
  listPlatformStaff,
  revokePlatformCapabilityAudited,
  type CapabilityMutationOutcome,
} from "../db/platformAuthority";
import {
  CommercialClientError,
  convertProposalRequestToClient,
  countClientsByStatus,
  countUnconvertedProposalRequests,
  createCommercialClient,
  getCommercialClient,
  linkClientOrganization,
  listCommercialClients,
  listOrganizationsWithoutClient,
  setCommercialClientStatus,
  setOrganizationActiveAudited,
  updateCommercialClient,
} from "../db/commercialClients";
import {
  applyGovernedLicenseMutation,
  getLicenseIntegrityReport,
  getOrganizationLicenseStatuses,
  getPlatformLicenseSummary,
  listLicenseEvents,
} from "../db/licenseGovernance";
import { runGovernedLicensing } from "./moduleLicensingRouter";
import { controlCenterCommercialRouters } from "./controlCenterCommercialRouter";
import { controlCenterFinanceRouter } from "./controlCenterFinanceRouter";
import { controlCenterAccessRecoveryRouter } from "./controlCenterAccessRecoveryRouter";
import { controlCenterInsightsRouters } from "./controlCenterInsightsRouter";
import { COMMERCIAL_CLIENT_STATUSES, COMMERCIAL_CLIENT_STATUS_LABELS } from "../domain/commercialClient";
import { ALL_BUSINESS_DOMAIN_CODES, getBusinessDomainDefinition, type BusinessDomainCode } from "../domain/businessDomain";
import { LICENSE_EXPIRING_SOON_DAYS, LICENSE_STATE_LABELS } from "../domain/licenseResolution";
import { getModuleLicenseEnforcementConfig } from "../config/licensing";
import { getControlCenterPolicyConfig } from "../config/controlCenter";
import { onboardTenant } from "../services/tenantOnboardingService";
import { cnpjLookupVariants } from "./commercialRouter";
import { formatCNPJ } from "../services/cnpjValidator";
import { lookupCnpjForCommercialClient } from "../services/commercialCnpjLookup";
import { structuredLog } from "../services/observabilityService";
import { getDb } from "../db/connection";
import { commercialClientsTable, organizations } from "../../drizzle/schema";

const DOMAIN_CODES = ALL_BUSINESS_DOMAIN_CODES as [BusinessDomainCode, ...BusinessDomainCode[]];
const idempotencyKey = z.string().min(8).max(64).regex(/^[A-Za-z0-9:_-]+$/);
const optionalText = (max: number) => z.string().max(max).nullish();
const ESFERAS = ["federal", "estadual", "municipal", "outro"] as const;

const clientFields = z.object({
  legalName: z.string().min(3).max(255),
  cnpj: optionalText(20),
  esfera: z.enum(ESFERAS).optional(),
  uf: z.string().length(2).nullish().or(z.literal("")),
  municipio: optionalText(100),
  contactName: optionalText(255),
  contactRole: optionalText(150),
  contactEmail: z.string().email().max(320).nullish().or(z.literal("")),
  contactPhone: optionalText(30),
  notes: optionalText(5000),
});

function translateClientError(err: unknown): never {
  if (err instanceof CommercialClientError) {
    const code = err.code === "NOT_FOUND" || err.code === "ORG_NOT_FOUND" || err.code === "REQUEST_NOT_FOUND" ? "NOT_FOUND"
      : err.code === "INVALID" ? "BAD_REQUEST" : "CONFLICT";
    throw new TRPCError({ code, message: err.message, cause: err });
  }
  if (err instanceof TRPCError) throw err;
  throw new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message: "Não foi possível concluir a operação (auditoria ou bloqueio concorrente) — nada foi alterado.",
    cause: err instanceof Error ? err : undefined,
  });
}

async function guardClient<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (err) { translateClientError(err); }
}

function translateCapabilityOutcome(o: CapabilityMutationOutcome) {
  switch (o.kind) {
    case "ok": return { success: true as const, changed: o.changed };
    case "actor_not_owner": throw new TRPCError({ code: "FORBIDDEN", message: "Somente o Owner da plataforma gerencia capacidades." });
    case "target_not_admin": throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Capacidades só podem ser concedidas a administradores da plataforma." });
    case "self_owner_revoke": throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O Owner não pode revogar a própria capacidade de Owner." });
    case "last_owner": throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Não é possível revogar o último Owner da plataforma." });
  }
}

const commercial = platformCapabilityProcedure("commercial.manage");
const licensing = platformCapabilityProcedure("licensing.manage");

export const controlCenterRouter = router({
  // ADMIN-2 — relacionamento (CRM), propostas, contratos comerciais, arquivos governados e documentos da empresa.
  ...controlCenterCommercialRouters,
  // ADMIN-3 — financeiro do fornecedor: empenhos, faturamento por competência e recebimentos (finance.manage).
  finance: controlCenterFinanceRouter,
  // D2 (COMMERCIAL-GOVERNANCE-FAST-01) — recuperação excepcional de acesso de órgão sem administrador (Owner + 2º Owner).
  accessRecovery: controlCenterAccessRecoveryRouter,
  // ADMIN-4 — painel do Owner (financeiro + custo de IA), alertas e segurança da equipe (MFA, sessões).
  ...controlCenterInsightsRouters,
  /** Autoridade efetiva da conta atual (o shell do Control Center usa para navegação; o servidor revalida tudo). */
  me: platformAdminProcedure.query(({ ctx }) => ({
    userId: ctx.user.id,
    name: ctx.user.name ?? null,
    authority: ctx.platformAuthority,
    capabilityLabels: PLATFORM_CAPABILITY_LABELS,
    // ADMIN-4 — o shell leva à página de Segurança quando a política exige MFA e a sessão não o tem.
    security: { mfaRequired: getControlCenterPolicyConfig().mfaRequired, sessionAmr: ctx.sessionAmr ?? "pwd" },
  })),

  overview: platformAdminProcedure.query(async () => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
    const [orgs] = await db.select({
      total: sql<number>`COUNT(*)`,
      active: sql<number>`SUM(CASE WHEN ${organizations.ativo} = 1 THEN 1 ELSE 0 END)`,
    }).from(organizations);
    const enforcement = getModuleLicenseEnforcementConfig();
    return {
      clientsByStatus: await countClientsByStatus(),
      unconvertedRequests: await countUnconvertedProposalRequests(),
      organizations: { total: Number(orgs?.total ?? 0), active: Number(orgs?.active ?? 0) },
      licenses: await getPlatformLicenseSummary(),
      enforcement: { mode: enforcement.mode, scope: enforcement.scope === "all" ? "all" : enforcement.scope.length, invalid: enforcement.invalid },
      expiringSoonDays: LICENSE_EXPIRING_SOON_DAYS,
    };
  }),

  staff: router({
    list: platformAdminProcedure.query(async () => ({
      members: await listPlatformStaff(),
      capabilities: PLATFORM_CAPABILITIES,
      delegable: DELEGABLE_PLATFORM_CAPABILITIES,
      labels: PLATFORM_CAPABILITY_LABELS,
    })),
    history: platformAdminProcedure
      .input(z.object({ limit: z.number().int().min(1).max(500).optional() }).optional())
      .query(async ({ input }) => listCapabilityGrantHistory(input?.limit ?? 100)),
    grant: platformOwnerProcedure
      .input(z.object({ userId: z.number().int().positive(), capability: z.enum(PLATFORM_CAPABILITIES), reason: optionalText(500) }))
      .mutation(async ({ ctx, input }) => translateCapabilityOutcome(await guardClient(() => grantPlatformCapabilityAudited({
        actorUserId: ctx.user.id, targetUserId: input.userId, capability: input.capability, reason: input.reason ?? null,
        ipAddress: clientIp(ctx), correlationId: ctx.correlationId,
      })))),
    revoke: platformOwnerProcedure
      .input(z.object({ userId: z.number().int().positive(), capability: z.enum(PLATFORM_CAPABILITIES), reason: optionalText(500) }))
      .mutation(async ({ ctx, input }) => translateCapabilityOutcome(await guardClient(() => revokePlatformCapabilityAudited({
        actorUserId: ctx.user.id, targetUserId: input.userId, capability: input.capability, reason: input.reason ?? null,
        ipAddress: clientIp(ctx), correlationId: ctx.correlationId,
      })))),
  }),

  clients: router({
    statuses: platformAdminProcedure.query(() => ({ statuses: COMMERCIAL_CLIENT_STATUSES, labels: COMMERCIAL_CLIENT_STATUS_LABELS })),
    list: commercial
      .input(z.object({ search: z.string().max(100).optional(), status: z.enum(COMMERCIAL_CLIENT_STATUSES).optional() }).optional())
      .query(async ({ input }) => listCommercialClients({ search: input?.search, status: input?.status })),
    get: commercial
      .input(z.object({ id: z.number().int().positive() }))
      .query(async ({ input }) => {
        const detail = await getCommercialClient(input.id);
        if (!detail) throw new TRPCError({ code: "NOT_FOUND", message: "Cliente não encontrado." });
        return detail;
      }),
    create: commercial
      .input(clientFields.extend({ organizationId: z.number().int().positive().nullish(), idempotencyKey }))
      .mutation(async ({ ctx, input }) => guardClient(() => createCommercialClient({
        ...input, uf: input.uf || null, contactEmail: input.contactEmail || null,
        actorUserId: ctx.user.id, correlationId: ctx.correlationId, ipAddress: clientIp(ctx), requiredAuthorities: ctx.requiredAuthorities,
      }))),
    update: commercial
      .input(clientFields.partial().extend({ id: z.number().int().positive(), expectedRowVersion: z.number().int().min(0) }))
      .mutation(async ({ ctx, input }) => guardClient(() => updateCommercialClient({
        ...input,
        uf: input.uf === undefined ? undefined : input.uf || null,
        contactEmail: input.contactEmail === undefined ? undefined : input.contactEmail || null,
        actorUserId: ctx.user.id, correlationId: ctx.correlationId, ipAddress: clientIp(ctx), requiredAuthorities: ctx.requiredAuthorities,
      }))),
    setStatus: commercial
      .input(z.object({ id: z.number().int().positive(), status: z.enum(COMMERCIAL_CLIENT_STATUSES), reason: optionalText(500), expectedRowVersion: z.number().int().min(0) }))
      .mutation(async ({ ctx, input }) => guardClient(() => setCommercialClientStatus({
        ...input, actorUserId: ctx.user.id, correlationId: ctx.correlationId, ipAddress: clientIp(ctx), requiredAuthorities: ctx.requiredAuthorities,
      }))),
    linkOrganization: commercial
      .input(z.object({ id: z.number().int().positive(), organizationId: z.number().int().positive(), expectedRowVersion: z.number().int().min(0).optional() }))
      .mutation(async ({ ctx, input }) => guardClient(() => linkClientOrganization({
        ...input, actorUserId: ctx.user.id, correlationId: ctx.correlationId, ipAddress: clientIp(ctx), requiredAuthorities: ctx.requiredAuthorities,
      }))),
    convertFromRequest: commercial
      .input(z.object({ proposalRequestId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => guardClient(() => convertProposalRequestToClient({
        proposalRequestId: input.proposalRequestId, actorUserId: ctx.user.id, correlationId: ctx.correlationId, ipAddress: clientIp(ctx), requiredAuthorities: ctx.requiredAuthorities,
      }))),
    organizationsWithoutClient: commercial.query(async () => listOrganizationsWithoutClient()),
    /**
     * ADMIN-UX-02 (UX-06) — consulta pública do CNPJ para pré-preencher o cadastro. Não grava nada: a tela preenche só
     * campos vazios e o usuário revisa antes de salvar. Mutation (ação explícita do usuário; não é cacheada/refeita).
     */
    lookupCnpj: commercial
      .input(z.object({ cnpj: z.string().min(11).max(20) }))
      .mutation(async ({ ctx, input }) => {
        const result = await lookupCnpjForCommercialClient(input.cnpj, ctx.user.id);
        // Rastreabilidade operacional sem o CNPJ consultado nem os dados retornados (nada é gravado).
        structuredLog({ level: "info", service: "control_center", operation: "commercial_cnpj_lookup", outcome: result.status, userId: ctx.user.id, correlationId: ctx.correlationId });
        return result;
      }),
    /**
     * Implantação a partir do cliente: REUTILIZA `onboardTenant` (organização + evidência + convite do 1º administrador,
     * com recuperação idempotente de onboarding incompleto) pré-preenchido com os dados do cliente e vincula a organização.
     * Repetir com os mesmos dados recupera uma implantação interrompida.
     */
    startOnboarding: commercial
      .input(z.object({
        id: z.number().int().positive(),
        slug: z.string().min(2).max(100).regex(/^[a-z0-9-]+$/),
        firstAdminName: z.string().min(2).max(255),
        firstAdminEmail: z.string().email().max(320),
      }))
      .mutation(async ({ ctx, input }) => guardClient(async () => {
        const detail = await getCommercialClient(input.id);
        if (!detail) throw new CommercialClientError("NOT_FOUND", "Cliente não encontrado.");
        const { client } = detail;
        if (client.organizationId) return { state: "already_linked" as const, organizationId: client.organizationId, detail };
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        if (client.cnpj) {
          const variants = cnpjLookupVariants(client.cnpj);
          const [existingOrg] = await db.select({ id: organizations.id, slug: organizations.slug }).from(organizations)
            .where(inArray(organizations.cnpj, variants)).limit(1);
          if (existingOrg && existingOrg.slug !== input.slug) {
            throw new CommercialClientError("CONFLICT", `Já existe organização com este CNPJ (#${existingOrg.id}). Vincule a organização existente em vez de criar outra.`);
          }
        }
        const result = await onboardTenant({
          nome: client.legalName,
          slug: input.slug,
          cnpj: client.cnpj ? formatCNPJ(client.cnpj) : undefined,
          esfera: (ESFERAS as readonly string[]).includes(client.esfera) ? client.esfera as (typeof ESFERAS)[number] : "municipal",
          uf: client.uf ?? undefined,
          municipio: client.municipio ?? undefined,
          firstAdminName: input.firstAdminName,
          firstAdminEmail: input.firstAdminEmail,
          actorUserId: ctx.user.id,
          correlationId: ctx.correlationId,
        });
        const linked = await linkClientOrganization({
          id: client.id, organizationId: result.organizationId, actorUserId: ctx.user.id, correlationId: ctx.correlationId, ipAddress: clientIp(ctx), requiredAuthorities: ctx.requiredAuthorities,
        });
        return { state: result.state, organizationId: result.organizationId, detail: linked };
      })),
  }),

  licenses: router({
    catalog: platformAdminProcedure.query(() => ({
      modules: ALL_BUSINESS_DOMAIN_CODES.map((code) => {
        const def = getBusinessDomainDefinition(code);
        return { code, name: def.name, description: def.description, dependencies: def.dependencies };
      }),
      stateLabels: LICENSE_STATE_LABELS,
      expiringSoonDays: LICENSE_EXPIRING_SOON_DAYS,
    })),
    organizations: licensing.query(async () => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
      const orgs = await db.select({
        id: organizations.id, nome: organizations.nome, slug: organizations.slug, ativo: organizations.ativo,
        clientId: commercialClientsTable.id, clientStatus: commercialClientsTable.commercialStatus,
      }).from(organizations)
        .leftJoin(commercialClientsTable, eq(commercialClientsTable.organizationId, organizations.id))
        .orderBy(asc(organizations.nome)).limit(500);
      return orgs;
    }),
    byOrganization: licensing
      .input(z.object({ organizationId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
        const [org] = await db.select({ id: organizations.id, nome: organizations.nome, ativo: organizations.ativo })
          .from(organizations).where(eq(organizations.id, input.organizationId)).limit(1);
        if (!org) throw new TRPCError({ code: "NOT_FOUND", message: "Organização não encontrada." });
        return { organization: org, statuses: await getOrganizationLicenseStatuses(input.organizationId) };
      }),
    history: licensing
      .input(z.object({ organizationId: z.number().int().positive(), code: z.enum(DOMAIN_CODES).optional(), limit: z.number().int().min(1).max(500).optional() }))
      .query(async ({ input }) => listLicenseEvents(input.organizationId, input.code, input.limit ?? 100)),
    mutate: licensing
      .input(z.object({
        organizationId: z.number().int().positive(),
        code: z.enum(DOMAIN_CODES),
        action: z.enum(["grant", "renew", "suspend", "reactivate"]),
        plan: z.enum(["trial", "basic", "professional", "enterprise"]).optional(),
        validFrom: z.string().max(10).nullish(),
        validUntil: z.string().max(10).nullish(),
        reason: optionalText(500),
        expectedRowVersion: z.number().int().min(0).optional(),
        idempotencyKey,
      }))
      .mutation(async ({ ctx, input }) => {
        if ((input.action === "suspend" || input.action === "reactivate") && !(input.reason && input.reason.trim().length >= 5)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Informe a justificativa (mínimo 5 caracteres) para suspender ou reativar." });
        }
        return runGovernedLicensing(() => applyGovernedLicenseMutation({
          organizationId: input.organizationId,
          businessDomainCode: input.code,
          action: input.action,
          plan: input.plan,
          validFrom: input.validFrom,
          validUntil: input.validUntil,
          reason: input.reason ?? null,
          expectedRowVersion: input.expectedRowVersion,
          idempotencyKey: input.idempotencyKey,
          actorUserId: ctx.user.id,
          correlationId: ctx.correlationId,
          ipAddress: clientIp(ctx),
          requiredAuthorities: ctx.requiredAuthorities,
        }));
      }),
    integrity: licensing.query(async () => getLicenseIntegrityReport()),
    enforcement: platformAdminProcedure.query(() => {
      const cfg = getModuleLicenseEnforcementConfig();
      return { mode: cfg.mode, scope: cfg.scope === "all" ? "all" : cfg.scope, invalid: cfg.invalid };
    }),
  }),

  organizations: router({
    /** Bloqueio de segurança institucional (somente leitura) — distinto da suspensão comercial. */
    setActive: platformStrategicProcedure
      .input(z.object({ organizationId: z.number().int().positive(), active: z.boolean(), reason: z.string().min(5).max(500) }))
      .mutation(async ({ ctx, input }) => guardClient(() => setOrganizationActiveAudited({
        ...input, actorUserId: ctx.user.id, correlationId: ctx.correlationId, ipAddress: clientIp(ctx), requiredAuthorities: ctx.requiredAuthorities,
      }))),
  }),
});
