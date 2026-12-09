/**
 * ADMIN-2 — gestão comercial do LiciGov Control Center: relacionamento (CRM), propostas com valor explícito, contratos
 * comerciais do fornecedor, arquivos governados e documentos da empresa. Somente procedures de PLATAFORMA (nunca
 * dependem do tenant selecionado); cada mutação é auditada na própria transação.
 *
 * Valores chegam como TEXTO em reais e são convertidos pelo servidor em centavos inteiros (mesmo parser do empenho,
 * com teto próprio). Arquivos chegam em base64 e são validados por assinatura de bytes; a chave do storage é sempre
 * emitida pelo servidor.
 */
import type { RequiredPlatformAuthority } from "../db/controlCenterShared";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { router } from "../_core/trpc";
import { clientIp, platformAdminProcedure, platformCapabilityProcedure } from "../_core/platformProcedures";
import { hasPlatformCapability } from "../domain/platformCapabilities";
import {
  commercialAmountMessage,
  COMMERCIAL_AMOUNT_MAX_CENTS,
  parseCommitmentAmountToCents,
} from "../domain/commercialCommitmentAmount";
import {
  BILLING_PERIODS,
  BILLING_PERIOD_LABELS,
  commercialFileCapability,
  COMMERCIAL_CONTRACT_STATE_LABELS,
  COMMERCIAL_FILE_ENTITY_TYPE_CODES,
  COMPANY_DOCUMENT_TYPES,
  COMPANY_DOCUMENT_TYPE_LABELS,
  DOCUMENT_VALIDITY_LABELS,
  GOVERNED_DOCUMENT_MAX_BASE64_CHARS,
  GOVERNED_DOCUMENT_MAX_BYTES,
  GOVERNED_DOCUMENT_MIME_TYPES,
  INTERACTION_KINDS,
  INTERACTION_KIND_LABELS,
  PROPOSAL_STATUSES,
  PROPOSAL_STATUS_LABELS,
  type CommercialFileEntityType,
} from "../domain/commercialRecords";
import {
  archiveCommercialFile,
  CommercialRecordError,
  createClientInteraction,
  createContract,
  createProposal,
  getCommercialFile,
  getProposalIssuerSnapshot,
  getProposalView,
  listClientContracts,
  listClientInteractions,
  listClientProposals,
  listEntityFiles,
  transitionContract,
  transitionProposal,
  updateContract,
  updateProposal,
} from "../db/commercialRecords";
import {
  archiveCompanyDocument,
  getCompanyDocument,
  listCompanyDocumentsGoverned,
} from "../db/companyDocumentsGoverned";
import { getCommercialClient } from "../db/commercialClients";
import { renderProposalPdf, type ProposalIssuer } from "../services/commercialProposalPdf";
import { getSupplierProfileRow, saveSupplierProfile, setSupplierLogoRecord, supplierLogoRef, supplierProfileValues, supplierProfileView } from "../db/supplierCompanyProfile";
import { SUPPLIER_CONDITION_KEYS, SUPPLIER_CONDITION_MAX, SUPPLIER_PROFILE_FIELD_KEYS, SUPPLIER_PROFILE_FIELDS } from "@shared/supplierCompanyProfile";
import { IS_PRODUCTION } from "../config/env";
import {
  commercialFileDownloadUrl,
  companyDocumentDownloadUrl,
  loadSupplierLogo,
  SUPPLIER_LOGO_MAX_BYTES,
  SUPPLIER_LOGO_MIME_TYPES,
  uploadCommercialFile,
  uploadCompanyDocument,
  uploadSupplierLogo,
} from "../services/governedUploadService";
import { structuredLog } from "../services/observabilityService";

const commercial = platformCapabilityProcedure("commercial.manage");
export const id = z.number().int().positive();
export const idempotencyKey = z.string().min(8).max(64).regex(/^[A-Za-z0-9:_-]+$/);
export const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD");
const optionalDate = calendarDate.nullish().or(z.literal(""));
export const reaisText = z.string().max(40);
const filePayload = {
  fileName: z.string().min(1).max(255).regex(/^[^\\/]+$/, "Nome de arquivo inválido"),
  mimeType: z.enum(GOVERNED_DOCUMENT_MIME_TYPES),
  fileBase64: z.string().min(1).max(GOVERNED_DOCUMENT_MAX_BASE64_CHARS),
  idempotencyKey,
};

function translate(err: unknown): never {
  if (err instanceof CommercialRecordError) {
    const code = err.code === "NOT_FOUND" || err.code === "CLIENT_NOT_FOUND" ? "NOT_FOUND"
      : err.code === "INVALID" ? "BAD_REQUEST"
        : err.code === "INVALID_TRANSITION" ? "PRECONDITION_FAILED" : "CONFLICT";
    throw new TRPCError({ code, message: err.message, cause: err });
  }
  if (err instanceof TRPCError) throw err;
  throw new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message: "Não foi possível concluir a operação (auditoria, armazenamento ou bloqueio concorrente) — nada foi alterado.",
    cause: err instanceof Error ? err : undefined,
  });
}

export async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (err) { translate(err); }
}

export function cents(text: string, label: string, opts: { allowZero?: boolean } = {}): number {
  const r = parseCommitmentAmountToCents(text, { maxCents: COMMERCIAL_AMOUNT_MAX_CENTS, allowZero: opts.allowZero });
  if (!r.ok) throw new TRPCError({ code: "BAD_REQUEST", message: commercialAmountMessage(r.reason, label) });
  return r.cents;
}

function optionalCents(text: string | null | undefined, label: string): number | null | undefined {
  if (text === undefined) return undefined;
  if (text === null || text.trim() === "") return null;
  return cents(text, label, { allowZero: true });
}

export const actorOf = (ctx: {
  user: { id: number }; correlationId: string; req?: { ip?: unknown }; requiredAuthorities?: readonly RequiredPlatformAuthority[];
}) => ({
  actorUserId: ctx.user.id, correlationId: ctx.correlationId, ipAddress: clientIp(ctx),
  // ADMIN-6 — a autoridade exigida pela procedure é revalidada dentro da transação da mutação.
  requiredAuthorities: ctx.requiredAuthorities,
});

/** Arquivos: a capacidade exigida depende do tipo de entidade (contrato ⇒ commercial.manage; ADMIN-3 ⇒ finance.manage). */
function assertFileCapability(ctx: { platformAuthority: Parameters<typeof hasPlatformCapability>[0]; user: { id: number }; correlationId: string }, entityType: string, path: string) {
  const capability = commercialFileCapability(entityType);
  if (!capability || !hasPlatformCapability(ctx.platformAuthority, capability)) {
    structuredLog({ level: "warn", service: "rbac", operation: "control_center_capability_denied", procedure: path, capability: capability ?? "unknown", userId: ctx.user.id, correlationId: ctx.correlationId });
    throw new TRPCError({ code: "FORBIDDEN", message: `Sua conta não possui a capacidade necessária (${capability ?? "desconhecida"}) para este arquivo.` });
  }
}

/** ADMIN-UX-03 — condições comerciais (padrões do fornecedor ou de uma proposta): texto livre limitado, chaves fixas. */
const conditionsInput = z.object(
  Object.fromEntries(SUPPLIER_CONDITION_KEYS.map((k) => [k, z.string().max(SUPPLIER_CONDITION_MAX).nullish()])) as Record<
    (typeof SUPPLIER_CONDITION_KEYS)[number], z.ZodOptional<z.ZodNullable<z.ZodString>>
  >,
).strict();

const supplierProfileInput = z.object({
  ...(Object.fromEntries(SUPPLIER_PROFILE_FIELD_KEYS.map((k) => [k, z.string().max(SUPPLIER_PROFILE_FIELDS[k].max + 20).nullish()])) as Record<
    (typeof SUPPLIER_PROFILE_FIELD_KEYS)[number], z.ZodOptional<z.ZodNullable<z.ZodString>>
  >),
  defaultConditions: conditionsInput.nullish(),
  expectedRowVersion: z.number().int().min(0).nullable(),
}).strict();

const proposalFields = z.object({
  title: z.string().min(3).max(255),
  scope: z.string().max(20_000).nullish(),
  modules: z.array(z.string().max(50)).max(30).nullish(),
  amountReais: reaisText,
  billingPeriod: z.enum(BILLING_PERIODS),
  termMonths: z.number().int().min(1).max(120).nullish(),
  validUntil: optionalDate,
  conditions: conditionsInput.nullish(),
});

const contractFields = z.object({
  contractNumber: z.string().min(1).max(64),
  object: z.string().min(5).max(20_000),
  signedOn: optionalDate,
  startsOn: optionalDate,
  endsOn: optionalDate,
  totalReais: reaisText,
  monthlyReais: reaisText.nullish(),
});

export const controlCenterCommercialRouters = {
  /** Catálogos (rótulos) usados pelas telas — sem dado de negócio. */
  commercialCatalog: platformAdminProcedure.query(() => ({
    interactionKinds: INTERACTION_KINDS.map((k) => ({ code: k, label: INTERACTION_KIND_LABELS[k] })),
    proposalStatuses: PROPOSAL_STATUSES.map((s) => ({ code: s, label: PROPOSAL_STATUS_LABELS[s] })),
    proposalStateLabels: PROPOSAL_STATUS_LABELS,
    billingPeriods: BILLING_PERIODS.map((b) => ({ code: b, label: BILLING_PERIOD_LABELS[b] })),
    contractStateLabels: COMMERCIAL_CONTRACT_STATE_LABELS,
    companyDocumentTypes: COMPANY_DOCUMENT_TYPES.map((t) => ({ code: t, label: COMPANY_DOCUMENT_TYPE_LABELS[t] })),
    validityLabels: DOCUMENT_VALIDITY_LABELS,
    upload: { mimeTypes: GOVERNED_DOCUMENT_MIME_TYPES, maxBytes: GOVERNED_DOCUMENT_MAX_BYTES },
  })),

  interactions: router({
    list: commercial.input(z.object({ clientId: id })).query(async ({ input }) => guard(() => listClientInteractions(input.clientId))),
    create: commercial
      .input(z.object({
        clientId: id,
        kind: z.enum(INTERACTION_KINDS),
        occurredOn: calendarDate,
        summary: z.string().min(3).max(5000),
        nextStep: z.string().max(500).nullish(),
        nextStepOn: optionalDate,
        idempotencyKey,
      }))
      .mutation(async ({ ctx, input }) => guard(() => createClientInteraction({ ...input, nextStepOn: input.nextStepOn || null, ...actorOf(ctx) }))),
  }),

  proposals: router({
    list: commercial.input(z.object({ clientId: id })).query(async ({ input }) => guard(() => listClientProposals(input.clientId))),
    create: commercial
      .input(proposalFields.extend({ clientId: id, idempotencyKey }))
      .mutation(async ({ ctx, input }) => {
        const amountCents = cents(input.amountReais, "o valor da proposta");
        return guard(() => createProposal({
          clientId: input.clientId, title: input.title, scope: input.scope ?? null, modules: input.modules ?? [],
          amountCents, billingPeriod: input.billingPeriod, termMonths: input.termMonths ?? null, validUntil: input.validUntil || null,
          conditions: input.conditions ?? undefined,
          idempotencyKey: input.idempotencyKey, ...actorOf(ctx),
        }));
      }),
    update: commercial
      .input(proposalFields.partial().extend({ id, expectedRowVersion: z.number().int().min(0) }))
      .mutation(async ({ ctx, input }) => {
        const amountCents = input.amountReais === undefined ? undefined : cents(input.amountReais, "o valor da proposta");
        return guard(() => updateProposal({
          id: input.id, expectedRowVersion: input.expectedRowVersion,
          title: input.title, scope: input.scope, modules: input.modules, amountCents, billingPeriod: input.billingPeriod,
          termMonths: input.termMonths, validUntil: input.validUntil === undefined ? undefined : input.validUntil || null,
          conditions: input.conditions === null ? {} : input.conditions,
          ...actorOf(ctx),
        }));
      }),
    transition: commercial
      .input(z.object({ id, to: z.enum(PROPOSAL_STATUSES), reason: z.string().max(500).nullish(), expectedRowVersion: z.number().int().min(0) }))
      .mutation(async ({ ctx, input }) => guard(() => transitionProposal({ ...input, ...actorOf(ctx) }))),
    /**
     * ADMIN-UX-02 (UX-11) — PDF da proposta pelo motor documental existente. SOMENTE LEITURA: não muda situação, não
     * registra envio/aceite, não envia e-mail, não grava arquivo, não concede licença. Sempre marcado como rascunho.
     */
    pdf: commercial
      .input(z.object({ id }))
      .mutation(async ({ ctx, input }) => guard(async () => {
        const proposal = await getProposalView(input.id);
        if (!proposal) throw new CommercialRecordError("NOT_FOUND", "Proposta não encontrada.");
        const detail = await getCommercialClient(proposal.clientId);
        if (!detail) throw new CommercialRecordError("NOT_FOUND", "Cliente não encontrado.");
        // ADMIN-UX-03 — rascunho usa o cadastro VIGENTE; fora do rascunho, só o snapshot do envio (sem ele, lacuna explícita).
        let issuer: ProposalIssuer;
        let logoRef: ReturnType<typeof supplierLogoRef> = null;
        if (proposal.status === "draft") {
          const row = await getSupplierProfileRow();
          if (row) {
            const { defaultConditions: _c, ...profile } = supplierProfileValues(row);
            issuer = { mode: "live", profile };
            logoRef = supplierLogoRef(row);
          } else {
            issuer = { mode: "live", profile: null };
          }
        } else {
          const frozen = await getProposalIssuerSnapshot(proposal.id);
          if (!frozen) issuer = { mode: "not_recorded" };
          else if (!frozen.integrity) issuer = { mode: "integrity_failed" };
          else {
            issuer = { mode: "snapshot", snapshot: frozen.snapshot, sha256: frozen.sha256 };
            logoRef = frozen.snapshot.logo ?? null;
          }
        }
        const logo = await loadSupplierLogo(logoRef);
        const pdf = await renderProposalPdf({
          proposal,
          issuer,
          conditions: proposal.conditions,
          logo,
          client: { legalName: detail.client.legalName, cnpj: detail.client.cnpj, uf: detail.client.uf, municipio: detail.client.municipio },
          syntheticEnvironment: !IS_PRODUCTION,
        });
        // Rastreabilidade operacional (não é ledger: gerar o PDF não muda estado). Sem conteúdo da proposta.
        structuredLog({ level: "info", service: "control_center", operation: "proposal_pdf_generated", proposalId: proposal.id, userId: ctx.user.id, correlationId: ctx.correlationId });
        return pdf;
      })),
  }),

  contracts: router({
    list: commercial.input(z.object({ clientId: id })).query(async ({ input }) => guard(() => listClientContracts(input.clientId))),
    create: commercial
      .input(contractFields.extend({ clientId: id, proposalId: id.nullish(), idempotencyKey }))
      .mutation(async ({ ctx, input }) => {
        const totalCents = cents(input.totalReais, "o valor total do contrato");
        const monthlyCents = optionalCents(input.monthlyReais, "o valor mensal") ?? null;
        return guard(() => createContract({
          clientId: input.clientId, proposalId: input.proposalId ?? null, contractNumber: input.contractNumber, object: input.object,
          signedOn: input.signedOn || null, startsOn: input.startsOn || null, endsOn: input.endsOn || null, totalCents, monthlyCents,
          idempotencyKey: input.idempotencyKey, ...actorOf(ctx),
        }));
      }),
    update: commercial
      .input(contractFields.partial().extend({ id, expectedRowVersion: z.number().int().min(0) }))
      .mutation(async ({ ctx, input }) => {
        const totalCents = input.totalReais === undefined ? undefined : cents(input.totalReais, "o valor total do contrato");
        const monthlyCents = optionalCents(input.monthlyReais, "o valor mensal");
        const date = (v: string | null | undefined) => (v === undefined ? undefined : v || null);
        return guard(() => updateContract({
          id: input.id, expectedRowVersion: input.expectedRowVersion, contractNumber: input.contractNumber, object: input.object,
          signedOn: date(input.signedOn), startsOn: date(input.startsOn), endsOn: date(input.endsOn), totalCents, monthlyCents,
          ...actorOf(ctx),
        }));
      }),
    activate: commercial
      .input(z.object({ id, expectedRowVersion: z.number().int().min(0) }))
      .mutation(async ({ ctx, input }) => guard(() => transitionContract({ ...input, to: "active", ...actorOf(ctx) }))),
    terminate: commercial
      .input(z.object({ id, reason: z.string().min(5).max(500), expectedRowVersion: z.number().int().min(0) }))
      .mutation(async ({ ctx, input }) => guard(() => transitionContract({ ...input, to: "terminated", ...actorOf(ctx) }))),
  }),

  files: router({
    list: platformAdminProcedure
      .input(z.object({ entityType: z.enum(COMMERCIAL_FILE_ENTITY_TYPE_CODES), entityId: id, includeArchived: z.boolean().optional() }))
      .query(async ({ ctx, input, path }) => {
        assertFileCapability(ctx, input.entityType, path);
        return guard(() => listEntityFiles(input.entityType as CommercialFileEntityType, input.entityId, input.includeArchived ?? false));
      }),
    upload: platformAdminProcedure
      .input(z.object({ entityType: z.enum(COMMERCIAL_FILE_ENTITY_TYPE_CODES), entityId: id, ...filePayload }))
      .mutation(async ({ ctx, input, path }) => {
        assertFileCapability(ctx, input.entityType, path);
        return guard(() => uploadCommercialFile({ ...input, entityType: input.entityType as CommercialFileEntityType, ...actorOf(ctx) }));
      }),
    archive: platformAdminProcedure
      .input(z.object({ id, reason: z.string().min(5).max(500) }))
      .mutation(async ({ ctx, input, path }) => {
        const f = await guard(() => getCommercialFile(input.id));
        if (!f) throw new TRPCError({ code: "NOT_FOUND", message: "Arquivo não encontrado." });
        assertFileCapability(ctx, f.entityType, path);
        return guard(async () => {
          const r = await archiveCommercialFile({ id: input.id, reason: input.reason, ...actorOf(ctx) });
          return { changed: r.changed };
        });
      }),
    downloadUrl: platformAdminProcedure
      .input(z.object({ id }))
      .mutation(async ({ ctx, input, path }) => {
        const f = await guard(() => getCommercialFile(input.id));
        if (!f) throw new TRPCError({ code: "NOT_FOUND", message: "Arquivo não encontrado." });
        assertFileCapability(ctx, f.entityType, path);
        return guard(() => commercialFileDownloadUrl(actorOf(ctx), f));
      }),
  }),

  /**
   * ADMIN-UX-03 — identidade empresarial do FORNECEDOR (cadastro único). Leitura e edição exigem `commercial.manage`
   * (mesma capacidade dos documentos da empresa e das propostas); a autoridade é revalidada na transação.
   */
  companyProfile: router({
    get: commercial.query(async () => guard(async () => ({
      profile: supplierProfileView(await getSupplierProfileRow()),
      logoRules: { mimeTypes: SUPPLIER_LOGO_MIME_TYPES, maxBytes: SUPPLIER_LOGO_MAX_BYTES },
    }))),
    save: commercial
      .input(supplierProfileInput)
      .mutation(async ({ ctx, input }) => guard(() => saveSupplierProfile({ ...input, ...actorOf(ctx) }))),
    uploadLogo: commercial
      .input(z.object({
        mimeType: z.enum(SUPPLIER_LOGO_MIME_TYPES),
        fileBase64: z.string().min(1).max(Math.ceil((SUPPLIER_LOGO_MAX_BYTES * 4) / 3) + 8),
        expectedRowVersion: z.number().int().min(0),
      }))
      .mutation(async ({ ctx, input }) => guard(() => uploadSupplierLogo({ ...input, ...actorOf(ctx) }))),
    removeLogo: commercial
      .input(z.object({ expectedRowVersion: z.number().int().min(0) }))
      .mutation(async ({ ctx, input }) => guard(() => setSupplierLogoRecord({ expectedRowVersion: input.expectedRowVersion, logo: null, ...actorOf(ctx) }))),
    /** Prévia do logotipo vigente (bytes conferidos pelo SHA-256), como data URL — sem expor a chave do storage. */
    logoPreview: commercial.query(async () => guard(async () => {
      const row = await getSupplierProfileRow();
      const loaded = await loadSupplierLogo(supplierLogoRef(row));
      if (!loaded) return { status: "none" as const };
      if (!loaded.ok) return { status: loaded.reason };
      return { status: "ok" as const, dataUrl: `data:${loaded.mimeType};base64,${loaded.bytes.toString("base64")}` };
    })),
  }),

  companyDocuments: router({
    list: commercial
      .input(z.object({ includeArchived: z.boolean().optional() }).optional())
      .query(async ({ input }) => guard(() => listCompanyDocumentsGoverned(input?.includeArchived ?? false))),
    upload: commercial
      .input(z.object({
        type: z.enum(COMPANY_DOCUMENT_TYPES),
        name: z.string().min(3).max(255),
        description: z.string().max(2000).nullish(),
        validUntil: optionalDate,
        ...filePayload,
      }))
      .mutation(async ({ ctx, input }) => guard(() => uploadCompanyDocument({ ...input, validUntil: input.validUntil || null, ...actorOf(ctx) }))),
    archive: commercial
      .input(z.object({ id, reason: z.string().min(5).max(500) }))
      .mutation(async ({ ctx, input }) => guard(() => archiveCompanyDocument({ ...input, ...actorOf(ctx) }))),
    downloadUrl: commercial
      .input(z.object({ id }))
      .mutation(async ({ ctx, input }) => guard(async () => {
        const d = await getCompanyDocument(input.id);
        if (!d) throw new CommercialRecordError("NOT_FOUND", "Documento não encontrado.");
        return companyDocumentDownloadUrl(actorOf(ctx), d);
      })),
  }),
};
