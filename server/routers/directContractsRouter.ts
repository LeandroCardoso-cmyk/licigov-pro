import { z } from "zod";
import { requireModuleLicense } from "../services/moduleLicenseEnforcement";
import { TRPCError } from "@trpc/server";
import { suggestLegalArticle, generateJustification, validateValue, validateGovernedValue, checkLegacyDispensaValue, assessArt75, governedArt75Inciso } from "../services/legalFrameworkAssistant";
import { ART75_OBJECT_NATURES, ART75_QUALIFIED_ENTITIES, art75AssessmentMessage, recordedNature, type Art75Assessment } from "../domain/legalReference/art75ValueAssessment";
import { legacyCheckBlocks, legacyDispensaValueMessage, type LegacyDispensaValueCheck } from "../domain/legalReference/legacyDispensaValue";
import { brasiliaDateIso } from "../domain/brazilianDateTime";
import {
  generateTermoDispensa,
  generateTermoInexigibilidade,
  generateMinutaContrato,
  generatePlanilhaCotacao,
  generateMapaComparativo,
} from "../services/directContractDocuments";
import {
  generatePresentialPackage,
  generateEmailTemplate,
} from "../services/directContractPackage";
import { validateCNPJ, consultCNPJ } from "../services/cnpjValidator";
import { generateAuditReport } from "../services/directContractAuditReport";
import { getEstimatedActiveValueCents } from "../db/directContractsValueKpi";
import { legalPolicyMarker } from "../domain/legalReviewPolicy";
import { runDirectContractShadow } from "../services/directContractShadowService";
import type { DirectContractDocType } from "../domain/directContractShadow";
import { tenantProcedure, router, institutionalProcedure, assertInstitutionalRoleAtLeast, orgRoleProcedure } from "../_core/trpc";
import {
  getLegalArticles,
  getLegalArticleById,
  createDirectContract,
  getDirectContractByIdForOrganization,
  listDirectContractsForOrganization,
  updateDirectContractForOrganization,
  createDirectContractDocument,
  getDirectContractDocuments,
  updateDirectContractDocumentForOrganization,
  getDirectContractDocumentStatusForOrganization,
  createQuotation,
  listQuotations,
  updateQuotationForOrganization,
  listPlatforms,
  getPlatformById,
  getPlatformChecklists,
  createDirectContractAuditLog,
  getDirectContractAuditLogs,
  getDirectContractAuditLogsByAction,
  saveChecklistProgress,
  getChecklistProgress,
  getDirectContractsOverviewForOrganization,
  getDirectContractsChartDataForOrganization,
  getTopSuppliersForOrganization,
  getTopLegalArticlesForOrganization,
  getRecentDirectContractsForOrganization,
  resolveGovernedReference,
} from "../db";

/**
 * PR C.3A — dispara a execução SHADOW (canônica) em paralelo à geração LEGADA (efetiva).
 * Fire-and-forget: NUNCA altera/atrasa a resposta ao usuário; a flag DB tenant-aware controla se roda
 * (default OFF/fail-closed). Falha do shadow é observável e não derruba o legado.
 */
function fireDirectContractShadow(
  ctx: { organizationId: number; user: { id: number }; correlationId: string },
  directContract: { id: number; processId: number | null; object: string; justification: string; type: "dispensa" | "inexigibilidade"; legalArticleId: number | null; value: number },
  docType: DirectContractDocType,
  legacyContent: string | null,
): void {
  // A3-RD1: o shadow canônico é do fluxo LEGADO (compara canônico × legado). Registro GOVERNADO
  // (legalArticleId null) não tem contraparte legada — pula o shadow (nunca fabrica ID legado).
  if (directContract.legalArticleId == null) return;
  void runDirectContractShadow({
    organizationId: ctx.organizationId,
    actorUserId: ctx.user.id,
    correlationId: ctx.correlationId,
    docType,
    directContract: {
      id: directContract.id,
      processId: directContract.processId,
      object: directContract.object,
      value: directContract.value,
      justification: directContract.justification,
      type: directContract.type,
      legalArticleId: directContract.legalArticleId,
    },
    legacyContent,
  }).catch(() => { /* shadow nunca derruba o legado */ });
}

/**
 * Router para gerenciar contratações diretas (dispensas e inexigibilidades)
 */
type DirectContractUpdateData = { readonly value?: number; readonly metadata?: unknown; readonly managingUnit?: string } & Record<string, unknown>;
const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});

async function reassessArt75OnUpdate<T extends DirectContractUpdateData>(
  existing: { readonly id: number; readonly type: string; readonly value: number; readonly metadata: unknown; readonly legalArticleId: number | null; readonly legalReferenceLocator: string | null; readonly createdAt?: Date | null },
  input: T,
  organizationId: number,
): Promise<Omit<T, "managingUnit">> {
  const { managingUnit: declaredUnit, ...data } = input;
  let prevArt75 = asRecord(existing.metadata).art75;
  const unitChanged = declaredUnit !== undefined && (declaredUnit.trim() || null) !== (asRecord(prevArt75).managingUnit ?? null);
  if (unitChanged) prevArt75 = { ...asRecord(prevArt75), managingUnit: declaredUnit!.trim() || null };
  let out = data as Omit<T, "managingUnit">;
  if (unitChanged && data.metadata === undefined) out = { ...out, metadata: { ...asRecord(existing.metadata), art75: prevArt75 } };
  if (data.metadata !== undefined) {
    const { art75: _ignored, ...rest } = asRecord(data.metadata); void _ignored;
    out = { ...out, metadata: prevArt75 !== undefined ? { ...rest, art75: prevArt75 } : rest };
  }
  const value: number = typeof input.value === "number" ? input.value : existing.value;
  const valueChanged = input.value !== undefined && input.value !== existing.value;
  if (existing.type !== "dispensa" || (!unitChanged && !valueChanged)) return out;
  const prev = asRecord(prevArt75);
  const evaluatedAt = brasiliaDateIso();
  // Data JURIDICAMENTE RELEVANTE: mudar o valor é nova avaliação na data corrente (contratação ainda editável); mudar SÓ a unidade
  // gestora não muda o exercício do registro — reavalia na data já registrada (ou na de criação), nunca com parâmetros de outro
  // exercício. A data de execução da reavaliação fica em `evaluatedAt`; a avaliação anterior é preservada em `previous`.
  const registeredAsOf = typeof prev.asOfDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(prev.asOfDate) ? prev.asOfDate : null;
  const asOfDate = valueChanged ? evaluatedAt : registeredAsOf ?? (existing.createdAt ? brasiliaDateIso(existing.createdAt) : evaluatedAt);
  const previous = prevArt75 === undefined ? null : (({ previous: _p, reassessment: _r, ...rest }) => { void _p; void _r; return rest; })(asRecord(asRecord(existing.metadata).art75));
  const qualified = typeof prev.qualifiedEntity === "string" && (ART75_QUALIFIED_ENTITIES as readonly string[]).includes(prev.qualifiedEntity) ? prev.qualifiedEntity as (typeof ART75_QUALIFIED_ENTITIES)[number] : null;
  const managingUnit = typeof prev.managingUnit === "string" && prev.managingUnit.trim() ? prev.managingUnit.trim() : null;
  const art75Ctx = { nature: recordedNature(existing.metadata), qualifiedEntity: qualified, organizationId, excludeDirectContractId: existing.id, managingUnit };
  let assessment: Art75Assessment | null = null;
  const governedInciso = existing.legalReferenceLocator ? governedArt75Inciso(existing.legalReferenceLocator) : null;
  if (governedInciso) {
    assessment = await assessArt75(governedInciso, value, asOfDate, art75Ctx);
    if (assessment.blocking) throw new TRPCError({ code: "BAD_REQUEST", message: art75AssessmentMessage(assessment, value) });
  } else if (!existing.legalReferenceLocator && existing.legalArticleId != null) {
    const article = await getLegalArticleById(existing.legalArticleId);
    if (!article) throw new TRPCError({ code: "NOT_FOUND", message: "Artigo legal não encontrado" });
    const check = await checkLegacyDispensaValue(article, value, asOfDate, art75Ctx);
    if (legacyCheckBlocks(check)) throw new TRPCError({ code: "BAD_REQUEST", message: legacyDispensaValueMessage(check, value) });
    assessment = check.status === "ART75_VALOR" ? check.assessment : null;
  }
  if (!assessment) return out;
  const baseMeta = out.metadata !== undefined ? asRecord(out.metadata) : asRecord(existing.metadata);
  return {
    ...out,
    metadata: {
      ...baseMeta,
      art75: {
        ...prev, objectNature: art75Ctx.nature, qualifiedEntity: qualified, managingUnit, status: assessment.status, applicableInciso: assessment.applicableInciso,
        asOfDate: assessment.asOfDate, evaluatedAt,
        reassessment: { reason: valueChanged ? (unitChanged ? "VALUE_AND_MANAGING_UNIT_CHANGED" : "VALUE_CHANGED") : "MANAGING_UNIT_CHANGED" },
        previous,
      },
    },
  };
}

export const directContractsRouter = router({
  // ========================================
  // ASSISTENTE DE ENQUADRAMENTO LEGAL (IA)
  // ========================================
  
  assistant: router({
    // Sugerir artigo legal baseado na situação
    // LAUNCH-READY DELTA-01 — matriz NEW-006: operator.
    suggestArticle: orgRoleProcedure("operator")
      .input(
        z.object({
          situation: z.string().min(20),
          object: z.string().min(10),
          estimatedValue: z.number().positive(),
          urgency: z.string().optional(),
          hasExclusiveSupplier: z.boolean().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        return await suggestLegalArticle(input, {
          organizationId: ctx.organizationId, correlationId: ctx.correlationId, userId: ctx.user.id,
        });
      }),

    // Gerar justificativa inicial — A3-RD1: dual-input GOVERNADO (canonicalLocator) OU LEGADO (articleId),
    // mutuamente exclusivos (IDs nunca misturados). Governado tem precedência.
    // LAUNCH-READY DELTA-01 — matriz NEW-006: operator.
    generateJustification: orgRoleProcedure("operator")
      .input(
        z
          .object({
            object: z.string(),
            situation: z.string(),
            estimatedValue: z.number(),
            canonicalLocator: z.string().optional(),
            asOfDate: z.string().optional(),
            articleId: z.number().optional(),
          })
          .refine((d) => (d.canonicalLocator != null) !== (d.articleId != null), {
            message: "Informe canonicalLocator (governado) OU articleId (legado), nunca ambos.",
          })
      )
      .mutation(async ({ ctx, input }) => {
        const base = { object: input.object, situation: input.situation, estimatedValue: input.estimatedValue };
        const params = input.canonicalLocator
          ? { ...base, canonicalLocator: input.canonicalLocator, asOfDate: input.asOfDate }
          : { ...base, articleId: input.articleId! };
        return await generateJustification(params, {
          organizationId: ctx.organizationId, correlationId: ctx.correlationId, userId: ctx.user.id,
        });
      }),

    // Validar valor
    validateValue: tenantProcedure
      .input(
        z.object({
          articleId: z.number(),
          articleType: z.enum(["dispensa", "inexigibilidade"]),
          estimatedValue: z.number(),
          category: z.enum(["obras", "servicos", "compras"]),
          objectNature: z.enum(ART75_OBJECT_NATURES).optional(),
          qualifiedEntity: z.enum(ART75_QUALIFIED_ENTITIES).optional(),
        })
      )
      .query(async ({ ctx, input }) => {
        return await validateValue({ ...input, organizationId: ctx.organizationId });
      }),
  }),

  // ========================================
  // ARTIGOS LEGAIS
  // ========================================
  
  legalArticles: router({
    list: tenantProcedure
      .input(z.object({
        type: z.enum(["dispensa", "inexigibilidade"]).optional(),
      }).optional())
      .query(async ({ input }) => {
        return await getLegalArticles(input?.type);
      }),
    
    getById: tenantProcedure
      .input(z.object({
        id: z.number(),
      }))
      .query(async ({ input }) => {
        const article = await getLegalArticleById(input.id);
        
        if (!article) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Artigo legal não encontrado",
          });
        }
        
        return article;
      }),
  }),

  // ========================================
  // CONTRATAÇÕES DIRETAS
  // ========================================
  
  // A3-RD1: enquadramento em DOIS DOMÍNIOS DISJUNTOS (exatamente-um; IDs nunca misturados):
  //   GOVERNED -> canonicalLocator (+ asOfDate/referenceSetVersion) resolvido no reference set ativo;
  //   LEGACY   -> legalArticleId (catálogo legado). Refine estrito: ambos/nenhum → FAIL-CLOSED.
  // LAUNCH-READY DELTA-01 — matriz NEW-006: operator.
  create: orgRoleProcedure("operator").use(requireModuleLicense("contratacao_direta"))
    .input(z.object({
      number: z.string(),
      year: z.number(),
      type: z.enum(["dispensa", "inexigibilidade"]),
      object: z.string().min(10, "Objeto deve ter no mínimo 10 caracteres"),
      justification: z.string().min(20, "Justificativa deve ter no mínimo 20 caracteres"),
      value: z.number().positive("Valor deve ser positivo").transform((v) => Math.round(v)), // centavos inteiros
      executionDeadline: z.number().optional(),
      supplierName: z.string().optional(),
      supplierCNPJ: z.string().optional(),
      supplierAddress: z.string().optional(),
      supplierContact: z.string().optional(),
      mode: z.enum(["presencial", "eletronico"]).default("presencial"),
      platformId: z.number().optional(),
      metadata: z.any().optional(),
      // Enquadramento — EXATAMENTE UM domínio (nunca comparar IDs de tabelas distintas):
      legalArticleId: z.number().optional(),        // LEGADO
      canonicalLocator: z.string().optional(),      // GOVERNADO
      referenceSetVersion: z.number().optional(),   // GOVERNADO — asserção da versão esperada (opcional)
      asOfDate: z.string().optional(),              // GOVERNADO — resolução temporal explícita (opcional)
      // Art. 75, I/II — natureza do objeto (define o inciso) e condição do § 2º (declarada). Opcionais: sem natureza ⇒ pendência.
      objectNature: z.enum(ART75_OBJECT_NATURES).optional(),
      qualifiedEntity: z.enum(ART75_QUALIFIED_ENTITIES).optional(),
      // Art. 75, § 1º — unidade gestora DECLARADA (tenant ≠ unidade gestora). Opcional: sem ela o somatório fica pendente.
      managingUnit: z.string().trim().max(160).optional(),
    }).refine(
      (d) => (d.legalArticleId != null) !== (d.canonicalLocator != null),
      { message: "Enquadramento inválido: informe legalArticleId (legado) OU canonicalLocator (governado) — nunca ambos, nunca nenhum." },
    ))
    .mutation(async ({ input, ctx }) => {
      const referenceMode: "governed" | "legacy" = input.canonicalLocator ? "governed" : "legacy";

      const commonInsert = {
        number: input.number, year: input.year, type: input.type,
        object: input.object, justification: input.justification, value: input.value,
        executionDeadline: input.executionDeadline,
        supplierName: input.supplierName, supplierCNPJ: input.supplierCNPJ,
        supplierAddress: input.supplierAddress, supplierContact: input.supplierContact,
        mode: input.mode, platformId: input.platformId, metadata: input.metadata as unknown,
        createdBy: ctx.user.id, organizationId: ctx.organizationId, status: "draft" as const,
      };

      let insertData: Parameters<typeof createDirectContract>[0];
      let auditDetails: Record<string, unknown>;
      // Art. 75 (I/II): natureza registrada no próprio registro (base do somatório do § 1º nos exercícios seguintes).
      const managingUnit = input.managingUnit?.trim() || null;
      const art75Ctx = { nature: input.objectNature ?? null, qualifiedEntity: input.qualifiedEntity ?? null, organizationId: ctx.organizationId, managingUnit };
      const withArt75 = (a: Art75Assessment | null) => {
        if (!a) return commonInsert.metadata;
        const base = commonInsert.metadata && typeof commonInsert.metadata === "object" && !Array.isArray(commonInsert.metadata) ? commonInsert.metadata as Record<string, unknown> : {};
        return { ...base, art75: { objectNature: input.objectNature ?? null, qualifiedEntity: input.qualifiedEntity ?? null, managingUnit, status: a.status, applicableInciso: a.applicableInciso, asOfDate: a.asOfDate } };
      };

      if (referenceMode === "governed") {
        const asOfDate = input.asOfDate ?? brasiliaDateIso();
        // Resolução GOVERNADA fail-closed: set ACTIVE aprovado + cobertura + temporal + value override.
        // Enquanto o set estiver DRAFT (fase atual), isto fail-closes corretamente (nenhum set ativo).
        let resolved: Awaited<ReturnType<typeof resolveGovernedReference>>;
        try {
          resolved = await resolveGovernedReference(input.canonicalLocator!, asOfDate);
        } catch (err) {
          throw new TRPCError({ code: "BAD_REQUEST", message: err instanceof Error ? err.message : "Referência governada indisponível", cause: err });
        }
        // Versão esperada do cliente é ASSERÇÃO, nunca autoridade (a autoridade é o set ativo).
        if (input.referenceSetVersion != null && input.referenceSetVersion !== resolved.referenceSetVersion) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `Versão do reference set divergente: esperada ${input.referenceSetVersion}, ativa ${resolved.referenceSetVersion}.` });
        }
        // Tipo é autoridade do registro governado (nunca do cliente).
        if (resolved.entry.procurementType !== input.type) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `Tipo divergente do reference set para ${resolved.entry.canonicalDisplay}: informado="${input.type}" vs governado="${resolved.entry.procurementType}".` });
        }
        // Valor: SOMENTE via value override governado (PROIBIDO validateDispensaValue/DISPENSA_LIMITS aqui).
        // Art. 75, I/II: inciso pela natureza do objeto, exercício corrente, comparação estrita e somatório (§ 1º); demais: override governado.
        const valueInciso = input.type === "dispensa" ? governedArt75Inciso(resolved.entry.canonicalLocator) : null;
        let art75: Art75Assessment | null = null;
        let resolvedValueOverrideCents: number | null;
        if (valueInciso) {
          art75 = await assessArt75(valueInciso, input.value, asOfDate, art75Ctx);
          if (art75.blocking) throw new TRPCError({ code: "BAD_REQUEST", message: art75AssessmentMessage(art75, input.value) });
          resolvedValueOverrideCents = art75.limitCents;
        } else {
          const valueCheck = await validateGovernedValue({ canonicalLocator: input.canonicalLocator!, estimatedValue: input.value, asOfDate });
          if (!valueCheck.isValid) {
            throw new TRPCError({ code: "BAD_REQUEST", message: valueCheck.message });
          }
          resolvedValueOverrideCents = valueCheck.limitCents;
        }
        insertData = {
          ...commonInsert,
          metadata: withArt75(art75),
          legalArticleId: null,
          legalReferenceEntryId: resolved.entry.id,
          legalReferenceSetVersion: resolved.referenceSetVersion,
          legalReferenceLocator: resolved.entry.canonicalLocator,
        };
        auditDetails = {
          referenceMode: "governed",
          legalReferenceEntryId: resolved.entry.id,
          canonicalLocator: resolved.entry.canonicalLocator,
          referenceSetVersion: resolved.referenceSetVersion,
          asOfDate,
          resolvedValueOverrideCents,
          art75,
          type: input.type, number: input.number, year: input.year,
        };
      } else {
        // LEGADO — preserva a validação de dispensa hardcoded existente (contractValidation).
        const article = await getLegalArticleById(input.legalArticleId!);
        if (!article) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Artigo legal não encontrado" });
        }
        // DOC-MODELS §4: inciso EXATO + limite VIGENTE governado (data de Brasília); sem limites de 2021 e sem mapeamento por substring.
        let legacyValueCheck: LegacyDispensaValueCheck | null = null;
        if (input.type === "dispensa") {
          legacyValueCheck = await checkLegacyDispensaValue(article, input.value, brasiliaDateIso(), art75Ctx);
          if (legacyCheckBlocks(legacyValueCheck)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: legacyDispensaValueMessage(legacyValueCheck, input.value) });
          }
        }
        insertData = {
          ...commonInsert,
          legalArticleId: input.legalArticleId!,
          metadata: withArt75(legacyValueCheck?.status === "ART75_VALOR" ? legacyValueCheck.assessment : null),
          legalReferenceEntryId: null,
          legalReferenceSetVersion: null,
          legalReferenceLocator: null,
        };
        auditDetails = {
          referenceMode: "legacy",
          // R8 / PR-19 scaffolding (SEM-010): o catálogo legado e o mapeamento por substring seguem SOB REVISÃO
          // JURÍDICA — registrado na auditoria; nenhuma regra é corrigida por inferência.
          legalCatalogPolicy: legalPolicyMarker("SEM-010_DIRECT_CONTRACT_LEGAL_CATALOG"),
          legalArticleId: input.legalArticleId,
          // resultado da verificação de valor (LIMITE_NAO_VERIFICADO fica registrado como pendência, nunca como limite presumido)
          legacyValueCheck,
          type: input.type, number: input.number, year: input.year,
        };
      }

      const directContract = await createDirectContract(insertData);
      if (!directContract) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Erro ao criar contratação direta" });
      }

      await createDirectContractAuditLog({
        directContractId: directContract.id,
        action: "created",
        userId: ctx.user.id,
        userName: ctx.user.name || undefined,
        details: auditDetails,
      });

      return directContract;
    }),
  
  list: tenantProcedure
    .input(z.object({
      type: z.enum(["dispensa", "inexigibilidade"]).optional(),
      status: z.string().optional(),
      year: z.number().optional(),
    }).optional())
    .query(async ({ input, ctx }) => {
      return await listDirectContractsForOrganization(ctx.organizationId, input);
    }),
  
  getById: tenantProcedure
    .input(z.object({
      id: z.number(),
    }))
    .query(async ({ input, ctx }) => {
      const directContract = await getDirectContractByIdForOrganization(input.id, ctx.organizationId);
      
      if (!directContract) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Contratação direta não encontrada",
        });
      }
      
      // Verificar permissão
      if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Você não tem permissão para acessar esta contratação",
        });
      }
      
      return directContract;
    }),
  
  // LR-05 — NEW-006: edição = operator; status além de rascunho/envio para aprovação = manager.
  update: institutionalProcedure("operator") // SECURITY-02 — muda status (aprovado/publicado/final): membership REAL
    .input(z.object({
      id: z.number(),
      data: z.object({
        number: z.string().optional(),
        object: z.string().optional(),
        justification: z.string().optional(),
        value: z.number().optional(),
        executionDeadline: z.number().optional(),
        supplierName: z.string().optional(),
        supplierCNPJ: z.string().optional(),
        supplierAddress: z.string().optional(),
        supplierContact: z.string().optional(),
        mode: z.enum(["presencial", "eletronico"]).optional(),
        platformId: z.number().optional(),
        status: z.enum(["draft", "pending_approval", "approved", "published", "in_execution", "completed", "cancelled"]).optional(),
        metadata: z.any().optional(),
        // Art. 75, § 1º — unidade gestora declarada (gravada em metadata.art75 pelo servidor; reavalia a dispensa por valor).
        managingUnit: z.string().trim().max(160).optional(),
      }),
    }))
    .mutation(async ({ input, ctx }) => {
      // Verificar permissão
      const directContract = await getDirectContractByIdForOrganization(input.id, ctx.organizationId);
      
      if (!directContract) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Contratação direta não encontrada",
        });
      }
      
      // LR-05 — além de rascunho/envio para aprovação (estado ATUAL ou pedido), alterar a contratação é ato de manager+.
      const EDITABLE = ["draft", "pending_approval"];
      if (!EDITABLE.includes(directContract.status) || (input.data.status !== undefined && !EDITABLE.includes(input.data.status))) {
        assertInstitutionalRoleAtLeast(ctx, "manager", "directContracts.update");
      }

      if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Você não tem permissão para editar esta contratação",
        });
      }
      
      // DOC-MODELS (P1-6): `metadata.art75` é apurado pelo servidor — o cliente nunca o sobrescreve; mudar o VALOR de uma dispensa
      // reavalia o art. 75 (inciso pela natureza registrada, limite vigente governado, somatório do § 1º sem contar o próprio registro).
      const data = await reassessArt75OnUpdate(directContract, input.data, ctx.organizationId);
      const result = await updateDirectContractForOrganization(input.id, ctx.organizationId, data);

      // Registrar auditoria
      if (result) {
        await createDirectContractAuditLog({
          directContractId: input.id,
          action: "updated",
          userId: ctx.user.id,
          userName: ctx.user.name || undefined,
          details: {
            updatedFields: Object.keys(input.data),
            // DOC-MODELS — reavaliação do art. 75 (natureza, data relevante e avaliação anterior) também no histórico de auditoria
            ...(asRecord(asRecord(data.metadata).art75).reassessment
              ? { art75Reassessment: { ...asRecord(asRecord(asRecord(data.metadata).art75).reassessment), status: asRecord(asRecord(data.metadata).art75).status, asOfDate: asRecord(asRecord(data.metadata).art75).asOfDate, previous: asRecord(asRecord(data.metadata).art75).previous ?? null } }
              : {}),
          },
        });
      }
      
      return result;
    }),

  // ========================================
  // DOCUMENTOS
  // ========================================
  
  documents: router({
    // LR-05 — NEW-006: rascunho = operator; nascer `final` = manager.
    create: institutionalProcedure("operator") // SECURITY-02 — pode nascer `final`: membership REAL
      .input(z.object({
        directContractId: z.number(),
        type: z.enum([
          "termo_dispensa",
          "termo_inexigibilidade",
          "dfd",
          "tr",
          "minuta_contrato",
          "planilha_cotacao",
          "mapa_comparativo",
          "ata_ratificacao",
          "outro"
        ]),
        title: z.string(),
        content: z.string(),
        version: z.number().default(1),
        status: z.enum(["draft", "final", "archived"]).default("draft"),
      }))
      .mutation(async ({ input, ctx }) => {
      if (input.status === "final") assertInstitutionalRoleAtLeast(ctx, "manager", "directContracts.documents.create");
        // Verificar permissão
        const directContract = await getDirectContractByIdForOrganization(input.directContractId, ctx.organizationId);
        
        if (!directContract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para criar documentos nesta contratação",
          });
        }
        
        const document = await createDirectContractDocument(input);
        
        // Registrar auditoria
        if (document) {
          await createDirectContractAuditLog({
            directContractId: input.directContractId,
            action: "document_generated",
            userId: ctx.user.id,
            userName: ctx.user.name || undefined,
            details: {
              documentType: input.type,
              documentTitle: input.title,
            },
          });
        }
        
        return document;
      }),
    
    list: tenantProcedure
      .input(z.object({
        directContractId: z.number(),
      }))
      .query(async ({ input, ctx }) => {
        // Verificar permissão
        const directContract = await getDirectContractByIdForOrganization(input.directContractId, ctx.organizationId);
        
        if (!directContract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para acessar documentos desta contratação",
          });
        }
        
        return await getDirectContractDocuments(input.directContractId);
      }),
    
    // LR-05 — NEW-006: edição = operator; tornar `final` = manager.
    update: institutionalProcedure("operator") // SECURITY-02 — muda status (aprovado/publicado/final): membership REAL
      .input(z.object({
        id: z.number(),
        data: z.object({
          content: z.string().optional(),
          status: z.enum(["draft", "final", "archived"]).optional(),
        }),
      }))
      .mutation(async ({ input, ctx }) => {
      // LR-05 — documento fora de rascunho (atual ou pedido) só muda com manager+.
      const currentDocStatus = await getDirectContractDocumentStatusForOrganization(input.id, ctx.organizationId);
      if ((currentDocStatus !== null && currentDocStatus !== "draft") || (input.data.status !== undefined && input.data.status !== "draft")) {
        assertInstitutionalRoleAtLeast(ctx, "manager", "directContracts.documents.update");
      }
        return await updateDirectContractDocumentForOrganization(input.id, ctx.organizationId, input.data);
      }),
  }),

  // ========================================
  // COTAÇÕES
  // ========================================
  
  quotations: router({
    // LAUNCH-READY DELTA-01 — matriz NEW-006: operator.
    create: orgRoleProcedure("operator")
      .input(z.object({
        directContractId: z.number(),
        supplierName: z.string(),
        supplierCNPJ: z.string().optional(),
        supplierContact: z.string().optional(),
        value: z.number().positive(),
        deliveryDeadline: z.number().optional(),
        paymentTerms: z.string().optional(),
        attachmentUrl: z.string().optional(),
        notes: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        // Verificar permissão
        const directContract = await getDirectContractByIdForOrganization(input.directContractId, ctx.organizationId);
        
        if (!directContract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para adicionar cotações nesta contratação",
          });
        }
        
        // AUDITORIA TÉCNICA - Item 2.1: Validar CNPJ duplicado
        const existingQuotations = await listQuotations(input.directContractId);
        const duplicateCNPJ = existingQuotations.find(
          q => q.supplierCNPJ === input.supplierCNPJ
        );
        
        if (duplicateCNPJ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Já existe uma cotação do fornecedor ${duplicateCNPJ.supplierName} (CNPJ: ${input.supplierCNPJ}) nesta contratação.`,
          });
        }
        
        const quotation = await createQuotation(input);
        
        // Registrar auditoria
        if (quotation) {
          await createDirectContractAuditLog({
            directContractId: input.directContractId,
            action: "quotation_added",
            userId: ctx.user.id,
            userName: ctx.user.name || undefined,
            details: {
              supplierName: input.supplierName,
              value: input.value,
            },
          });
        }
        
        return quotation;
      }),
    
    list: tenantProcedure
      .input(z.object({
        directContractId: z.number(),
      }))
      .query(async ({ input, ctx }) => {
        // Verificar permissão
        const directContract = await getDirectContractByIdForOrganization(input.directContractId, ctx.organizationId);
        
        if (!directContract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para acessar cotações desta contratação",
          });
        }
        
        return await listQuotations(input.directContractId);
      }),
    
    // LAUNCH-READY DELTA-01 — matriz NEW-006: operator.
    
    update: orgRoleProcedure("operator")
      .input(z.object({
        id: z.number(),
        data: z.object({
          value: z.number().optional(),
          deliveryDeadline: z.number().optional(),
          paymentTerms: z.string().optional(),
          attachmentUrl: z.string().optional(),
          notes: z.string().optional(),
          isSelected: z.boolean().optional(),
        }),
      }))
      .mutation(async ({ input, ctx }) => {
        return await updateQuotationForOrganization(input.id, ctx.organizationId, input.data);
      }),
  }),

  // ========================================
  // GERAÇÃO DE DOCUMENTOS
  // ========================================
  
  generate: router({
    // Gerar Termo de Dispensa
    // LAUNCH-READY DELTA-01 — matriz NEW-006: operator.
    termoDispensa: orgRoleProcedure("operator")
      .input(z.object({
        directContractId: z.number(),
      }))
      .mutation(async ({ input, ctx }) => {
        // Verificar permissão
        const directContract = await getDirectContractByIdForOrganization(input.directContractId, ctx.organizationId);
        
        if (!directContract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para gerar documentos desta contratação",
          });
        }
        
        const content = await generateTermoDispensa({
          directContractId: input.directContractId,
          userId: ctx.user.id,
          organizationId: ctx.organizationId,
          correlationId: ctx.correlationId,
        });
        
        // Salvar documento no banco
        const document = await createDirectContractDocument({
          directContractId: input.directContractId,
          type: "termo_dispensa",
          title: `Termo de Dispensa nº ${directContract.number}/${directContract.year}`,
          content,
          version: 1,
          status: "draft",
        });

        fireDirectContractShadow(ctx, directContract, "termo_dispensa", content);
        return { documentId: document?.id, content };
      }),
    
    // Gerar Termo de Inexigibilidade
    // LAUNCH-READY DELTA-01 — matriz NEW-006: operator.
    termoInexigibilidade: orgRoleProcedure("operator")
      .input(z.object({
        directContractId: z.number(),
      }))
      .mutation(async ({ input, ctx }) => {
        // Verificar permissão
        const directContract = await getDirectContractByIdForOrganization(input.directContractId, ctx.organizationId);
        
        if (!directContract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para gerar documentos desta contratação",
          });
        }
        
        const content = await generateTermoInexigibilidade({
          directContractId: input.directContractId,
          userId: ctx.user.id,
          organizationId: ctx.organizationId,
          correlationId: ctx.correlationId,
        });
        
        // Salvar documento no banco
        const document = await createDirectContractDocument({
          directContractId: input.directContractId,
          type: "termo_inexigibilidade",
          title: `Termo de Inexigibilidade nº ${directContract.number}/${directContract.year}`,
          content,
          version: 1,
          status: "draft",
        });

        fireDirectContractShadow(ctx, directContract, "termo_inexigibilidade", content);
        return { documentId: document?.id, content };
      }),
    
    // Gerar Minuta de Contrato
    // LAUNCH-READY DELTA-01 — matriz NEW-006: operator.
    minutaContrato: orgRoleProcedure("operator")
      .input(z.object({
        directContractId: z.number(),
      }))
      .mutation(async ({ input, ctx }) => {
        // Verificar permissão
        const directContract = await getDirectContractByIdForOrganization(input.directContractId, ctx.organizationId);
        
        if (!directContract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para gerar documentos desta contratação",
          });
        }
        
        const content = await generateMinutaContrato({
          directContractId: input.directContractId,
          userId: ctx.user.id,
          organizationId: ctx.organizationId,
          correlationId: ctx.correlationId,
        });
        
        // Salvar documento no banco
        const document = await createDirectContractDocument({
          directContractId: input.directContractId,
          type: "minuta_contrato",
          title: `Minuta de Contrato nº ${directContract.number}/${directContract.year}`,
          content,
          version: 1,
          status: "draft",
        });

        fireDirectContractShadow(ctx, directContract, "minuta_contrato", content);
        return { documentId: document?.id, content };
      }),
    
    // Gerar Planilha de Cotação
    // LAUNCH-READY DELTA-01 — matriz NEW-006: operator.
    planilhaCotacao: orgRoleProcedure("operator")
      .input(z.object({
        directContractId: z.number(),
      }))
      .mutation(async ({ input, ctx }) => {
        // Verificar permissão
        const directContract = await getDirectContractByIdForOrganization(input.directContractId, ctx.organizationId);
        
        if (!directContract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para gerar documentos desta contratação",
          });
        }
        
        // Buscar cotações
        const quotations = await listQuotations(input.directContractId);
        
        if (quotations.length === 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "É necessário cadastrar pelo menos uma cotação antes de gerar a planilha",
          });
        }
        
        const content = await generatePlanilhaCotacao({
          directContractId: input.directContractId,
          quotations: quotations.map((q) => ({
            supplierName: q.supplierName,
            supplierCNPJ: q.supplierCNPJ || undefined,
            value: q.value,
            deliveryDeadline: q.deliveryDeadline || undefined,
            paymentTerms: q.paymentTerms || undefined,
          })),
        });
        
        // Salvar documento no banco
        const document = await createDirectContractDocument({
          directContractId: input.directContractId,
          type: "planilha_cotacao",
          title: `Planilha de Cotação nº ${directContract.number}/${directContract.year}`,
          content,
          version: 1,
          status: "draft",
        });

        fireDirectContractShadow(ctx, directContract, "planilha_cotacao", content);
        return { documentId: document?.id, content };
      }),
    
    // Gerar Mapa Comparativo
    // LAUNCH-READY DELTA-01 — matriz NEW-006: operator.
    mapaComparativo: orgRoleProcedure("operator")
      .input(z.object({
        directContractId: z.number(),
      }))
      .mutation(async ({ input, ctx }) => {
        // Verificar permissão
        const directContract = await getDirectContractByIdForOrganization(input.directContractId, ctx.organizationId);
        
        if (!directContract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para gerar documentos desta contratação",
          });
        }
        
        // Buscar cotações
        const quotations = await listQuotations(input.directContractId);
        
        if (quotations.length < 2) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "É necessário cadastrar pelo menos 2 cotações para gerar o mapa comparativo",
          });
        }
        
        const content = await generateMapaComparativo({
          directContractId: input.directContractId,
          quotations: quotations.map((q) => ({
            supplierName: q.supplierName,
            supplierCNPJ: q.supplierCNPJ || undefined,
            value: q.value,
            deliveryDeadline: q.deliveryDeadline || undefined,
            paymentTerms: q.paymentTerms || undefined,
            notes: q.notes || undefined,
          })),
        });
        
        // Salvar documento no banco
        const document = await createDirectContractDocument({
          directContractId: input.directContractId,
          type: "mapa_comparativo",
          title: `Mapa Comparativo nº ${directContract.number}/${directContract.year}`,
          content,
          version: 1,
          status: "draft",
        });

        fireDirectContractShadow(ctx, directContract, "mapa_comparativo", content);
        return { documentId: document?.id, content };
      }),
  }),

  // ========================================
  // PACOTE PRESENCIAL
  // ========================================
  
  presential: router({
    // Gerar pacote completo (ZIP)
    // LAUNCH-READY DELTA-01 — matriz NEW-006: operator.
    generatePackage: orgRoleProcedure("operator")
      .input(z.object({
        contractId: z.number(),
        includeDocuments: z.boolean().optional(),
        includeQuotations: z.boolean().optional(),
        includeReadme: z.boolean().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        // Verificar permissão
        const directContract = await getDirectContractByIdForOrganization(input.contractId, ctx.organizationId);
        
        if (!directContract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para gerar pacote desta contratação",
          });
        }
        
        const zipBuffer = await generatePresentialPackage(input);
        
        // Registrar auditoria
        await createDirectContractAuditLog({
          directContractId: input.contractId,
          action: "package_generated",
          userId: ctx.user.id,
          userName: ctx.user.name || undefined,
          details: {
            includeDocuments: input.includeDocuments,
            includeQuotations: input.includeQuotations,
            includeReadme: input.includeReadme,
          },
        });
        
        // Converter buffer para base64 para enviar via tRPC
        return {
          filename: `Contratacao_Direta_${directContract.number}_${directContract.year}.zip`,
          data: zipBuffer.toString("base64"),
        };
      }),
    
    // Gerar template de email
    getEmailTemplate: tenantProcedure
      .input(z.object({
        contractId: z.number(),
      }))
      .query(async ({ input, ctx }) => {
        // Verificar permissão
        const directContract = await getDirectContractByIdForOrganization(input.contractId, ctx.organizationId);
        
        if (!directContract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (directContract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para acessar esta contratação",
          });
        }
        
        return generateEmailTemplate(directContract);
      }),
  }),

  // ========================================
  // PLATAFORMAS E CHECKLISTS
  // ========================================
  
  platforms: router({
    // Listar todas as plataformas ativas
    list: tenantProcedure
      .query(async () => {
        return await listPlatforms();
      }),
    
    // Buscar plataforma por ID
    getById: tenantProcedure
      .input(z.object({
        id: z.number(),
      }))
      .query(async ({ input }) => {
        const platform = await getPlatformById(input.id);
        
        if (!platform) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Plataforma não encontrada",
          });
        }
        
        return platform;
      }),
    
    // Buscar checklists de uma plataforma
    getChecklists: tenantProcedure
      .input(z.object({
        platformId: z.number(),
      }))
      .query(async ({ input }) => {
        return await getPlatformChecklists(input.platformId);
      }),
  }),

  // ========================================
  // VALIDAÇÃO DE DOCUMENTOS
  // ========================================
  
  validation: router({
    // Validar CNPJ (formato e dígitos verificadores)
    validateCNPJ: tenantProcedure
      .input(z.object({
        cnpj: z.string(),
      }))
      .query(async ({ input }) => {
        return validateCNPJ(input.cnpj);
      }),
    
    // Consultar CNPJ na Receita Federal
    consultCNPJ: tenantProcedure
      .input(z.object({
        cnpj: z.string(),
      }))
      .mutation(async ({ input }) => {
        return await consultCNPJ(input.cnpj);
      }),
  }),

  // ========================================
  // AUDITORIA E HISTÓRICO
  // ========================================
  
  audit: router({
    // Buscar logs de auditoria de uma contratação
    getLogs: tenantProcedure
      .input(z.object({
        contractId: z.number(),
      }))
      .query(async ({ input, ctx }) => {
        // Verificar permissão
        const contract = await getDirectContractByIdForOrganization(input.contractId, ctx.organizationId);
        
        if (!contract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (contract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para acessar esta contratação",
          });
        }
        
        return await getDirectContractAuditLogs(input.contractId);
      }),
    
    // Buscar logs por tipo de ação
    getLogsByAction: tenantProcedure
      .input(z.object({
        contractId: z.number(),
        action: z.string(),
      }))
      .query(async ({ input, ctx }) => {
        // Verificar permissão
        const contract = await getDirectContractByIdForOrganization(input.contractId, ctx.organizationId);
        
        if (!contract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (contract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para acessar esta contratação",
          });
        }
        
        return await getDirectContractAuditLogsByAction(input.contractId, input.action);
      }),
    
    // Exportar relatório de auditoria em PDF
    exportReport: tenantProcedure
      .input(z.object({
        contractId: z.number(),
        filterAction: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        // Verificar permissão
        const contract = await getDirectContractByIdForOrganization(input.contractId, ctx.organizationId);
        
        if (!contract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (contract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para acessar esta contratação",
          });
        }
        
        const pdfBuffer = await generateAuditReport({
          contractId: input.contractId,
          filterAction: input.filterAction,
        });
        
        // Registrar auditoria
        await createDirectContractAuditLog({
          directContractId: input.contractId,
          action: "document_downloaded",
          userId: ctx.user.id,
          userName: ctx.user.name || undefined,
          details: {
            documentType: "audit_report",
            filterAction: input.filterAction,
          },
        });
        
        return {
          filename: `Auditoria_Contratacao_${contract.number}_${contract.year}.pdf`,
          data: pdfBuffer.toString("base64"),
        };
      }),
  }),

  // ========================================
  // PROGRESSO DO CHECKLIST
  // ========================================
  
  checklist: router({
    // Salvar progresso de um passo
    // LAUNCH-READY DELTA-01 — matriz NEW-006: operator.
    saveProgress: orgRoleProcedure("operator")
      .input(z.object({
        contractId: z.number(),
        stepNumber: z.number(),
        isCompleted: z.boolean(),
        notes: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        // Verificar permissão
        const contract = await getDirectContractByIdForOrganization(input.contractId, ctx.organizationId);
        
        if (!contract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (contract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para atualizar esta contratação",
          });
        }
        
        const result = await saveChecklistProgress({
          directContractId: input.contractId,
          stepNumber: input.stepNumber,
          isCompleted: input.isCompleted,
          completedBy: ctx.user.id,
          notes: input.notes,
        });
        
        // Registrar auditoria
        if (result) {
          await createDirectContractAuditLog({
            directContractId: input.contractId,
            action: "checklist_updated",
            userId: ctx.user.id,
            userName: ctx.user.name || undefined,
            details: {
              stepNumber: input.stepNumber,
              isCompleted: input.isCompleted,
            },
          });
        }
        
        return { success: true, id: result };
      }),
    
    // Buscar progresso de uma contratação
    getProgress: tenantProcedure
      .input(z.object({
        contractId: z.number(),
      }))
      .query(async ({ input, ctx }) => {
        // Verificar permissão
        const contract = await getDirectContractByIdForOrganization(input.contractId, ctx.organizationId);
        
        if (!contract) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contratação direta não encontrada",
          });
        }
        
        if (contract.createdBy !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Você não tem permissão para acessar esta contratação",
          });
        }
        
        return await getChecklistProgress(input.contractId);
      }),
  }),

  // ========================================
  // ESTATÍSTICAS E ANALYTICS
  // ========================================
  
  analytics: router({
    // Buscar estatísticas gerais (RC-SEC-PR-A: agregação isolada por organização)
    getOverview: tenantProcedure.query(async ({ ctx }) => {
      // R6 / PR-14 (SEM-012): KPI rotulado como valor ESTIMADO, sem rascunho/cancelada (centavos).
      const [overview, estimatedValueActiveCents] = await Promise.all([
        getDirectContractsOverviewForOrganization(ctx.organizationId),
        getEstimatedActiveValueCents(ctx.organizationId),
      ]);
      return overview ? { ...overview, estimatedValueActiveCents } : null;
    }),

    // Buscar dados para gráficos
    getCharts: tenantProcedure.query(async ({ ctx }) => {
      return await getDirectContractsChartDataForOrganization(ctx.organizationId);
    }),

    // Buscar top fornecedores
    getTopSuppliers: tenantProcedure.query(async ({ ctx }) => {
      return await getTopSuppliersForOrganization(ctx.organizationId);
    }),

    // Buscar top artigos legais
    getTopArticles: tenantProcedure.query(async ({ ctx }) => {
      return await getTopLegalArticlesForOrganization(ctx.organizationId);
    }),

    // Buscar contratações recentes
    getRecent: tenantProcedure
      .input(z.object({
        limit: z.number().optional().default(10),
      }))
      .query(async ({ ctx, input }) => {
        return await getRecentDirectContractsForOrganization(ctx.organizationId, input.limit);
      }),
  }),
});
