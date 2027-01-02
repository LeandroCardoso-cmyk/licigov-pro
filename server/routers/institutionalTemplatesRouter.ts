/**
 * Modelos Institucionais — API tRPC (Lane C). Tenant-scoped: o tenant vem SEMPRE do contexto autenticado (nunca do
 * cliente; schemas `.strict()` recusam `organizationId` no input). Piso de papel por ação (`TEMPLATE_ACTION_MIN_ROLE`);
 * ações institucionais exigem ator humano + confirmação explícita; módulo atrás da flag tenant-scoped (default OFF).
 * Persistência e composição entram por ports (`getTemplateWorkflowPorts`): sem integração ⇒ falha fechada.
 */
import { loadAssistedNarratives } from "../services/authoring/assistedDraftService";
import { TemplateAdoptionCoordinator } from "../services/institutionalTemplates/adoptionCoordinatorService";
import { z } from "zod";
import { getProcess } from "../db/procurement";
import { getContractingSubjectView } from "../db/contractingSubject";
import { getContractWorkspace } from "../db/contractWorkspace";
import type { ContractingSubjectKind, ContractingSubjectView } from "../domain/contractingSubject";
import { TemplatePersistenceError } from "../db/institutionalTemplates";
import { translatePersistenceError } from "../services/institutionalTemplates/adapters/errors";
import { TemplateReviewService } from "../services/institutionalTemplates/reviewService";
import { TemplateSlotResolutionService } from "../services/institutionalTemplates/slotResolutionService";
import { GovernedSourceService, assertCanonicalDirectForm, assertCanonicalOrigin } from "../services/institutionalTemplates/governedSourceService";
import { assertNoVerifiedProposalClaim, resolveDfdProposalAcceptance } from "../services/authoring/dfdProposalAcceptance";
import { DIRECT_PREPARATORY_KINDS, generateTemplatedDocument } from "../services/institutionalTemplates/templateCompositionService";
import { supersededConferences } from "../services/authoring/proposalConferenceService";
import { keepContextFactsAfterSourceChange } from "../services/processReviewService";
import { EDITAL_OFFICIAL_PINS, PRELIMINARY_PINS, projetoBasicoPins } from "./editalPinsInput";
import { editalBoundaryParams } from "../services/editalScopeService";
import { getEditalPreparationState } from "../services/institutionalTemplates/editalPreparationService";
import { isCatalogV2 } from "../domain/institutionalTemplates/astVersions";
import { TRPCError } from "@trpc/server";
import { orgRoleProcedure, router, tenantProcedure } from "../_core/trpc";
import { TEMPLATE_DOCUMENT_KINDS, type TemplateDocumentKind } from "../domain/institutionalTemplates";
import { TEMPLATE_ACTION_MIN_ROLE, type TemplateAction } from "../services/institutionalTemplates/authority";
import { TemplateWorkflowError, type TemplateWorkflowErrorCode } from "../services/institutionalTemplates/errors";
import { IMPORT_LIMITS, runImportPipeline } from "../services/institutionalTemplates/importPipeline";
import {
  FF_INSTITUTIONAL_TEMPLATES_V1, getTemplateCompositionPorts, templateCompositionPortsConfigured, getTemplateWorkflowPorts, templateWorkflowPortsConfigured,
} from "../services/institutionalTemplates/portsRegistry";
import { describeResolution, InstitutionalTemplatesWorkflow } from "../services/institutionalTemplates/workflowService";
import type { WorkflowContext } from "../services/institutionalTemplates/ports";
import { TemplateCatalogService } from "../services/institutionalTemplates/catalogService";
import { TemplateGovernanceService } from "../services/institutionalTemplates/governanceService";
import { MODEL_REGISTRATION_PRESETS, ModelRegistrationService } from "../services/institutionalTemplates/modelRegistrationService";
import { TemplatePreviewDossierService } from "../services/institutionalTemplates/previewDossierService";
import { TemplateRevisionReadingService } from "../services/institutionalTemplates/revisionReadingService";
import { resolveAuthority } from "../services/institutionalTemplates/electronicAuthority";
import { requireInstitutionalAuthority } from "../services/institutionalAuthorityService";
import { assertBoundEditalCatalog } from "../services/institutionalTemplates/editalCatalogLoader";
import { MAX_BATCH_ITEMS, TemplateAdoptionService } from "../services/institutionalTemplates/adoptionService";
import { TemplateUpdateService } from "../services/institutionalTemplates/templateUpdateService";
import { listProcessUsageSignals } from "../db/adoptionSignals";

/** §5 — sinais de uso do PRÓPRIO órgão (tenant do contexto autenticado; nunca do input). */
const usageSignalsOf = (wctx: { readonly organizationId: number }) => listProcessUsageSignals(wctx.organizationId);
import { TemplateDerivationService } from "../services/institutionalTemplates/templateDerivationService";
import { TemplateReadinessService } from "../services/institutionalTemplates/readinessService";
import { INTEGRATED_CAPABILITIES } from "../domain/institutionalTemplates/governance/capabilities";
import { READINESS_CHECK_IDS } from "../domain/institutionalTemplates/governance/readinessMatrix";
import { SCOPE_DIMENSIONS, SCOPE_DIMENSION_LABEL, SCOPE_VOCABULARY } from "../domain/institutionalTemplates/governance/scopeDimensions";
import { roleMeetsFloor } from "../domain/institutionalTemplates/governance/templateGovernanceV2";


const KINDS = TEMPLATE_DOCUMENT_KINDS as readonly [TemplateDocumentKind, ...TemplateDocumentKind[]];
const STATUSES = ["DRAFT", "APPROVED", "PUBLISHED", "DEPRECATED"] as const;

const id = z.string().min(1).max(24).regex(/^[A-Za-z0-9_-]+$/);
const iso = z.string().min(20).max(30);
const scopeSlug = z.string().min(1).max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug normalizado (a-z, 0-9 e hífens)");
const scope = z.object({
  modality: z.string().min(1).max(100).optional(),
  /** Escopo multi-modelo: forma e plataforma como SLUG normalizado extensível (nunca enum fechado). */
  form: scopeSlug.optional(),
  platform: scopeSlug.optional(),
  regime: z.string().min(1).max(100).optional(),
  criterion: z.string().min(1).max(100).optional(),
  /** OPERATIONAL-CLOSURE-01 (0328) — natureza do objeto; na geração o servidor a deriva do campo governado (nunca prevalece a informada). */
  nature: scopeSlug.optional(),
}).strict();

const MAX_AST_JSON_CHARS = 2 * 1024 * 1024;
const astInput = z.unknown().refine((v) => { try { return JSON.stringify(v).length <= MAX_AST_JSON_CHARS; } catch { return false; } }, "AST acima do limite");

const scalar = z.union([z.string().max(10_000), z.number(), z.boolean(), z.null()]);
const sampleValues = z.record(z.string().min(1).max(80), z.union([scalar, z.array(scalar).max(500)])).refine((r) => Object.keys(r).length <= 500, "valores demais");

const decisionSchema = z.object({
  decidedByName: z.string().min(1).max(255),
  decidedByRole: z.string().min(1).max(255),
  decidedByUserId: z.number().int().positive().nullable().optional(),
  decidedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  basisReference: z.string().min(1).max(500),
  reason: z.string().min(1).max(5000),
  evidence: z.array(z.string().min(1).max(500)).max(20).optional(),
}).strict();

const lifecycleInput = z.object({
  revisionId: id,
  expectedStatus: z.enum(STATUSES),
  /** Literal `true`: a confirmação humana é um ato explícito (um booleano ausente/false é recusado). */
  confirm: z.boolean(),
  idempotencyKey: z.string().min(8).max(128),
  /** LICIGOV-FAST: fundamento institucional OPCIONAL. Ausente ⇒ o servidor registra a decisão eletronicamente com o usuário autenticado (sem inventar ato). */
  decision: decisionSchema.optional(),
  /** Observação livre opcional (vira a justificativa quando não há `decision`). */
  note: z.string().max(2000).optional(),
}).strict();

/**
 * Publicar: NÃO existe campo para o cliente informar/aceitar matriz de prontidão — o servidor a recalcula com o estado autoritativo
 * (`.strict()` recusa qualquer `readiness`/`acceptedBlockedChecks`). `inventory` é só DADO da fonte: autenticado pelo SHA-256 da procedência.
 */
const publishInput = lifecycleInput.extend({ inventory: z.unknown().refine((v) => { try { return JSON.stringify(v).length <= 1024 * 1024; } catch { return false; } }, "inventário acima do limite").optional() }).strict();

/** Disponibilizar = aprovar (se ainda DRAFT) + publicar no catálogo interno. `expectedStatus` é o estado que a pessoa viu (DRAFT ou APPROVED). */
const makeAvailableInput = publishInput.extend({ expectedStatus: z.enum(["DRAFT", "APPROVED"]), idempotencyKey: z.string().min(8).max(110) }).strict();

const sha64 = z.string().regex(/^[0-9a-f]{64}$/);
const declaredAuthority = z.object({
  decidedByName: z.string().min(1).max(255), decidedByRole: z.string().min(1).max(255), decidedByUserId: z.number().int().positive().nullable().optional(),
  decidedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), basisReference: z.string().min(1).max(500), reason: z.string().min(1).max(5000),
}).strict();
const legalEvidenceInput = z.object({
  revisionId: id, expectedVersion: z.number().int().min(0).max(100000), confirm: z.boolean(), idempotencyKey: z.string().min(8).max(128), decision: declaredAuthority,
  evidence: z.object({
    sourceLogicalVersion: z.string().min(1).max(64), sourceSha256: sha64,
    // metadados OPCIONAIS: ausentes ⇒ não gravados (nada é inventado)
    parecerNumber: z.string().min(1).max(480).optional(), parecerDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    protocol: z.string().min(1).max(480).optional(), procurador: z.string().min(1).max(480).optional(),
    evidenceRefs: z.array(z.string().min(1).max(480)).max(20).optional(),
  }).strict(),
}).strict();
const templatePolicyInput = z.object({
  expectedVersion: z.number().int().min(0).max(100000), confirm: z.boolean(), idempotencyKey: z.string().min(8).max(128), decision: declaredAuthority.optional(), note: z.string().max(2000).optional(),
  policy: z.object({ legalEvidence: z.enum(["REQUIRED", "OPTIONAL"]), approveMinRole: z.enum(["manager", "owner"]), publishMinRole: z.enum(["manager", "owner"]) }).strict(),
}).strict();
const inventoryInput = z.unknown().refine((v) => { try { return JSON.stringify(v).length <= 1024 * 1024; } catch { return false; } }, "inventário acima do limite");
const registerInput = z.object({
  target: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("NEW_IDENTITY"), documentKind: z.enum(KINDS), slug: z.string().min(1).max(120) }).strict(),
    z.object({ kind: z.literal("EXISTING_IDENTITY"), identityId: id }).strict(),
  ]),
  templateKey: z.string().min(3).max(64), displayName: z.string().min(1).max(200), declaredScope: scope,
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("AST"), ast: astInput }).strict(),
    z.object({ kind: z.literal("MODEL_PACKAGE"), modelKey: z.string().min(3).max(64) }).strict(),
    z.object({ kind: z.literal("MARKDOWN"), markdown: z.string().max(IMPORT_LIMITS.maxMarkdownChars), filename: z.string().max(255).optional() }).strict(),
    z.object({ kind: z.literal("DOCX"), docxBase64: z.string().max(Math.ceil((IMPORT_LIMITS.maxDocxBytes * 4) / 3) + 8), filename: z.string().max(255).optional() }).strict(),
  ]),
  sourceLogicalVersion: z.string().min(1).max(64), sourceSha256: sha64, inventory: inventoryInput.optional(), declaredAuthor: z.string().min(1).max(160).regex(/^[^\r\n]+$/).optional(),
  confirm: z.boolean(), idempotencyKey: z.string().min(8).max(128), decision: declaredAuthority.optional(), note: z.string().max(2000).optional(),
}).strict();
const deriveInput = z.object({
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("TENANT_REVISION"), revisionId: id }).strict(),
    z.object({ kind: z.literal("PLATFORM_PACKAGE"), modelKey: z.string().min(3).max(64) }).strict(),
  ]),
  slug: z.string().min(1).max(120), displayName: z.string().min(1).max(200), declaredScope: scope.optional(),
  declaredAuthor: z.string().min(1).max(160).regex(/^[^\r\n]+$/).optional(),
  confirm: z.boolean(), idempotencyKey: z.string().min(8).max(128), decision: declaredAuthority.optional(), note: z.string().max(2000).optional(),
}).strict();
const previewContext = z.object({ scope, sampleValues }).strict();

/** MODEL-ONBOARDING-FAST-01 — seleção EXATA da adoção coordenada (tenant vem do contexto; papel, estado e revisão nunca vêm do cliente). */
const adoptionSelectionInput = z.object({
  modelKeys: z.array(z.string().min(3).max(64)).min(1).max(MAX_BATCH_ITEMS),
  effects: z.object({ makeAvailable: z.boolean(), bind: z.boolean() }).strict(),
}).strict();

/** LICIGOV-FAST: autoridade da decisão = a informada (fundamento institucional explícito) OU o registro eletrônico do usuário autenticado. */
const electronicOrDeclared = (
  ctx: {
    user: { id: number; name?: string | null; email?: string | null }; orgMembership?: { role?: string | null } | null; ports: { clock: { now(): string } };
    institutionalAuthority?: { role: string } | null; platformAdminAccess?: boolean;
  },
  action: string, decision: z.infer<typeof declaredAuthority> | undefined, note?: string,
) => resolveAuthority(decision, {
  userId: ctx.user.id, userName: ctx.user.name, userEmail: ctx.user.email,
  // SECURITY-02 — papel registrado = o PERSISTIDO (autoridade comprovada); a projeção do admin de plataforma nunca vira "Titular do órgão".
  orgRole: ctx.institutionalAuthority?.role ?? (ctx.platformAdminAccess ? null : ctx.orgMembership?.role ?? null),
  platformTechnicalAccess: !ctx.institutionalAuthority && ctx.platformAdminAccess === true,
  today: ctx.ports.clock.now().slice(0, 10), action, note,
});
/** Autoridade do ato com texto da PESSOA: a origem conferida de uma proposta de IA só é escrita pelo servidor (ver `recordProcessFields`). */
const authorityOf: typeof electronicOrDeclared = (ctx, action, decision, note) => {
  assertNoVerifiedProposalClaim(note, decision?.reason, decision?.basisReference, decision?.decidedByName, decision?.decidedByRole);
  return electronicOrDeclared(ctx, action, decision, note);
};

const importInput = z.object({
  format: z.enum(["markdown", "docx"]),
  markdown: z.string().max(IMPORT_LIMITS.maxMarkdownChars).optional(),
  docxBase64: z.string().max(Math.ceil((IMPORT_LIMITS.maxDocxBytes * 4) / 3) + 8).optional(),
  filename: z.string().max(255).optional(),
}).strict();

const acceptAiNarrativeInput = z.object({
  manifestId: id, slotKey: z.string().min(1).max(80), executionId: z.string().min(1).max(64), outputHash: z.string().length(64),
  confirm: z.boolean(), idempotencyKey: z.string().min(8).max(128), decision: decisionSchema.optional(), note: z.string().max(2000).optional(),
}).strict();

const acknowledgeDeviationInput = z.object({
  manifestId: id, blockId: z.string().min(1).max(80), kind: z.enum(["INCLUDED_BLOCK_REMOVED", "EXCLUDED_BLOCK_INSERTED"]),
  confirm: z.boolean(), idempotencyKey: z.string().min(8).max(128), decision: decisionSchema.optional(), note: z.string().max(2000).optional(),
}).strict();

/**
 * E2 — resolução humana de trecho pendente do Edital: o texto/tipo vêm da pessoa; o PONTO do trecho, o M1, o ator e o órgão são resolvidos
 * pelo servidor (nada de posição/conteúdo completo enviados pelo cliente). CAS duplo: hash do rascunho visto + revisão da resolução.
 */
/**
 * ADOPTION-FAST-01 — minuta composta de um TERMO do contrato: só ids exatos (contrato e, nos termos próprios, aditivo/apostilamento). O rascunho,
 * o processo, o M1 e o estado de congelamento são resolvidos pelo servidor; contrato/instrumento de outro órgão é indistinguível de inexistente.
 */
const termTargetInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["contrato", "rescisao"]), contractId: z.string().min(1).max(20) }).strict(),
  z.object({ kind: z.enum(["aditivo", "apostilamento"]), contractId: z.string().min(1).max(20), instrumentId: z.string().min(1).max(20) }).strict(),
]);
const resolveSlotInput = z.object({
  /** Edital: o processo. Termo do contrato: ausente (use `target`). Exatamente um dos dois. */
  processId: z.string().min(1).max(64).optional(), target: termTargetInput.optional(),
  manifestId: id, slotKey: z.string().min(1).max(80),
  resolution: z.enum(["HUMAN_TEXT", "DECLARED_NONE"]), text: z.string().max(8000).optional(),
  expectedContentHash: z.string().length(64), expectedRevision: z.number().int().min(0).max(1_000_000),
  // 64 = `generated_document_edits.idempotency_key` (a mesma chave identifica a edição e a decisão do mesmo ato)
  confirm: z.boolean(), idempotencyKey: z.string().min(8).max(64), decision: decisionSchema.optional(), note: z.string().max(2000).optional(),
}).strict().refine((v) => !v.processId !== !v.target, { message: "informe o processo do Edital OU o termo do contrato (exatamente um)" });

const officialPin = z.object({ documentId: id, version: z.number().int().min(1), contentHash: z.string().length(64) }).strict();
const expectedRevision = z.number().int().min(0).max(1_000_000);
/**
 * Ato sobre fonte governada (TR/certame/Perfil/orçamento/itens/"usar como padrão"). LICIGOV-FAST: `decision` OPCIONAL — ausente ⇒ registro ELETRÔNICO com o
 * usuário autenticado (nome, papel, data do servidor; nenhum ato inventado). Informada, precisa estar COMPLETA (parcial é recusada pelo schema estrito).
 */
const actBase = { confirm: z.boolean(), idempotencyKey: z.string().min(8).max(128), decision: decisionSchema.optional(), note: z.string().max(2000).optional(), expectedRevision };
const governedFieldsBase = { catalogVersion: z.string().min(3).max(120), fields: z.record(z.string().min(1).max(200), z.unknown()), participation: z.unknown().optional(), ...actBase };
const processFieldsInput = z.object({ processId: z.string().min(1).max(20), source: z.enum(["PROCESS", "TR", "ITEMS", "CERTAME_CONFIG", "NORMATIVE", "BUDGET", "LIFECYCLE"]), ...governedFieldsBase }).strict();
/** Aceite de propostas da IA no DFD: só a chave da proposta e os nomes aceitos; a origem é resolvida e conferida pelo servidor. */
const recordProcessFieldsInput = processFieldsInput.extend({
  aiProposal: z.object({ proposalKey: z.string().min(8).max(128), accepted: z.array(z.string().min(1).max(120)).min(1).max(40) }).strict().optional(),
}).strict().refine((v) => !v.aiProposal || (v.note === undefined && v.decision === undefined && v.participation === undefined), { message: "o aceite de proposta não admite observação, ato ou participação próprios" });
/** DOC-MODELS (Frente C) — campos governados do SUJEITO documental (contrato / parecer), sempre o id exato do sujeito do órgão. */
const contractFieldsInput = z.object({ contractId: z.string().min(1).max(20), source: z.literal("CONTRACT"), ...governedFieldsBase }).strict();
/** CONTRACTUAL-READINESS-01 (Frente A) — fatos do termo aditivo OU apostilamento EXATO (seção PROCESS do catálogo do termo). */
const instrumentFieldsInput = z.object({ contractId: z.string().min(1).max(20), addendumId: z.string().min(1).max(20).optional(), apostilleId: z.string().min(1).max(20).optional(), source: z.literal("PROCESS"), ...governedFieldsBase }).strict()
  .refine((v) => !v.addendumId !== !v.apostilleId, { message: "informe o termo aditivo OU o apostilamento exato (exatamente um)" });
/** DIRECT-CONTRACT-EXTINCTION-DELTA-01 — fatos da extinção do contrato de origem Direta (seção PROCESS do catálogo do termo de extinção). */
const extinctionFieldsInput = z.object({ contractId: z.string().min(1).max(20), source: z.literal("PROCESS"), ...governedFieldsBase }).strict();
/** DIRECT-CONTRACT-MODEL-ADOPTION-01 — fatos da minuta contratual do contrato de origem Direta (seção PROCESS do catálogo do modelo de contrato). */
const contractMinuteFieldsInput = z.object({ contractId: z.string().min(1).max(20), source: z.literal("PROCESS"), ...governedFieldsBase }).strict();
const legalOpinionFieldsInput = z.object({ legalOpinionId: z.string().min(1).max(20), source: z.literal("LEGAL_OPINION"), ...governedFieldsBase }).strict();
const orgFieldsInput = z.object({ source: z.enum(["POLICY", "IDENTITY"]), ...governedFieldsBase }).strict();
const profileInput = z.object({ catalogVersion: z.string().min(3).max(120), roles: z.unknown().optional(), defaults: z.unknown().optional(), platforms: z.unknown().optional(), ...actBase }).strict();
const baseDateInput = z.object({ processId: z.string().min(1).max(20), catalogVersion: z.string().min(3).max(120), baseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), ...actBase }).strict();
const keepAfterSourceChangeInput = z.object({ processId: z.string().min(1).max(20), catalogVersion: z.string().min(3).max(120), names: z.array(z.string().min(1).max(120)).min(1).max(40), ...actBase }).strict();
/** MINUTA-REUSE-01 (D) — o que a pessoa viu e deixou: valores confirmados ou ajustados, recusas e a revisão do Perfil exibida. Os pins são os da própria preparação. */
const profileDefaultsInput = z.object({
  processId: z.string().min(1).max(20), catalogVersion: z.string().min(3).max(120), profileRevision: expectedRevision,
  values: z.record(z.string().min(1).max(120), z.unknown()), rejected: z.array(z.string().min(1).max(120)).max(20).default([]),
  modality: z.string().max(40).optional(), form: z.string().max(40).optional(), platform: z.string().max(40).optional(),
  officialPins: EDITAL_OFFICIAL_PINS, preliminaryPins: PRELIMINARY_PINS,
  ...actBase,
}).strict();
const participationInput = z.object({ processId: z.string().min(1).max(20), catalogVersion: z.string().min(3).max(120), participation: z.unknown(),
  /** Fundamento ESCRITO pela pessoa para a opção por MEI ou a exceção do art. 49. Campo próprio: observação e justificativa do ato não valem como ele. */
  rationale: z.string().trim().max(1500).optional(), ...actBase }).strict();
const budgetInput = z.object({ processId: z.string().min(1).max(20), disclosure: z.enum(["publico", "sigiloso"]), ...actBase }).strict();
/** LICIGOV-FAST PR-2 — dados orçamentários do processo (texto livre declarado; `null` remove; ausente = não altera). */
const budgetAllocationText = z.string().trim().min(1).max(500).nullable().optional();
const budgetAllocationInput = z.object({
  processId: z.string().min(1).max(20), catalogVersion: z.string().min(3).max(120),
  dotacaoOrcamentaria: budgetAllocationText, fonteRecursos: budgetAllocationText, confirmReplace: z.boolean().optional(), ...actBase,
}).strict();

const generateInput = z.object({
  processId: z.string().min(1).max(20), documentKind: z.enum(KINDS), documentType: z.enum(["dfd", "etp", "tr", "edital", "pesquisa_precos", "projeto_basico", "contrato", "aditivo", "apostilamento", "rescisao", "parecer_inicial", "instrucao_direta"]),
  scope, asOf: iso.optional(), title: z.string().min(1).max(500),
  /** Narrativas de IA entram SÓ por id de execução auditável (o texto nunca vem do cliente). */
  aiExecutionIds: z.array(z.string().min(1).max(20)).max(20).optional(),
  /** Documento(s) oficial(is) EXATO(S) (id + versão + hash) escolhido(s) por pessoa para cada docRef — nunca "o último". */
  officialPins: z.object({ TR: officialPin.optional(), ETP: officialPin.optional(), DFD: officialPin.optional(), PESQUISA: officialPin.optional(), PROJETO_BASICO: officialPin.optional() }).strict().optional(),
  /** DOC-MODELS (Frente C) — sujeito documental EXATO (contrato / parecer do órgão, vinculado ao processo) escolhido por pessoa. */
  subjects: z.object({ contractId: id.optional(), legalOpinionId: id.optional(), addendumId: id.optional(), apostilleId: id.optional() }).strict().optional(),
  /**
   * CONTRACTUAL-READINESS-01 — RECOMPOSIÇÃO governada da minuta existente do MESMO sujeito (ex.: fatos do termo alterados): só com o hash da
   * minuta que a pessoa viu (CAS) e confirmação se houver edição humana. O gate de capability/atualização de fontes do motor decide (inalterado).
   */
  recompose: z.object({ expectedContentHash: z.string().regex(/^[0-9a-f]{64}$/), confirmReplace: z.boolean().optional() }).strict().optional(),
}).strict();

/**
 * Sujeito de contratação (Processo Licitatório OU workspace da Contratação Direta — identidade tipada única em
 * `contracting_subjects`) inexistente OU de outra organização ⇒ NOT_FOUND indistinguível (a decisão governada nunca é gravada
 * para um assunto alheio).
 */
async function assertProcessInTenant(processId: string, organizationId: number, opts: { readonly licitacaoOnly?: boolean } = {}): Promise<ContractingSubjectView> {
  const subject = await getContractingSubjectView(organizationId, processId);
  if (!subject || (opts.licitacaoOnly && subject.kind !== "licitacao")) throw new TemplateWorkflowError("NOT_FOUND", "processo não encontrado nesta organização");
  return subject;
}
/** Auditoria P1-2 — decisões do CERTAME não existem na Contratação Direta (sem certame): recusa indistinguível de inexistente. */
const CERTAME_ONLY_SOURCES: ReadonlySet<string> = new Set(["CERTAME_CONFIG"]);

/**
 * Frente C — âncora da COMPOSIÇÃO: a instrução da Contratação Direta (`contr_direta`) só se compõe sobre um workspace da Direta;
 * os preparatórios (DFD, ETP, TR, Pesquisa, Projeto Básico) sobre Licitação OU Direta;
 * os demais (Edital, contrato, termos, parecer), só sobre um Processo Licitatório (comportamento anterior). Tipo incoerente é
 * indistinguível de inexistente (fail-closed, sem enumeração).
 */
async function assertCompositionAnchor(processId: string, organizationId: number, documentKind: TemplateDocumentKind): Promise<ContractingSubjectKind> {
  const subject = await getContractingSubjectView(organizationId, processId);
  // DIRECT-CONTRACT-EXTINCTION-DELTA-01 — o termo de extinção (`extincao`) também se compõe sobre o workspace da Direta quando o CONTRATO pinado
  // dele se originou (vínculo contrato↔processo validado pela fonte: SUBJECT_NOT_LINKED); DIRECT-CONTRACT-MODEL-ADOPTION-01 — idem a minuta do
  // `contrato` (verificada em `assertDirectContractMinute`); os demais termos seguem só no Processo Licitatório.
  const admits = (k: ContractingSubjectKind) => documentKind === "contr_direta" ? k === "direta" : k === "licitacao" || DIRECT_PREPARATORY_KINDS.has(documentKind) || ((documentKind === "extincao" || documentKind === "contrato") && k === "direta");
  if (!subject || !admits(subject.kind)) throw new TemplateWorkflowError("NOT_FOUND", "processo não encontrado nesta organização");
  return subject.kind;
}

/**
 * DIRECT-CONTRACT-MODEL-ADOPTION-01 — a minuta do `contrato` composta sobre o workspace da Direta exige o CONTRATO exato pinado: do órgão, originado
 * desta Direta e ainda em minuta (a elaboração termina com a minuta; os instrumentos posteriores seguem pelos termos próprios). Fail-closed.
 */
async function assertDirectContractMinute(processId: string, organizationId: number, contractId: string | undefined): Promise<void> {
  const ws = contractId ? await getContractWorkspace(contractId, organizationId) : null;
  if (!ws || ws.originType !== "contratacao_direta" || ws.originProcess !== processId) throw new TemplateWorkflowError("NOT_FOUND", "contrato não encontrado nesta organização");
  if (ws.status !== "minuta") throw new TemplateWorkflowError("VALIDATION_FAILED", "o contrato já não está em minuta: a minuta pelo modelo só é composta enquanto o contrato é minuta");
}

function trpcCode(code: TemplateWorkflowErrorCode): TRPCError["code"] {
  switch (code) {
    case "HUMAN_ACTION_REQUIRED": return "FORBIDDEN";
    case "NOT_FOUND": return "NOT_FOUND";
    case "VALIDATION_FAILED": case "IMPORT_REJECTED": case "DECISION_REJECTED": case "BINDING_NOT_PINNED": case "SCOPE_INVALID": case "SCOPE_DIMENSION_UNSUPPORTED": return "BAD_REQUEST";
    case "CONFLICT": case "REVISION_IMMUTABLE": case "TRANSITION_INVALID": case "STALE_STATE": case "BINDING_AMBIGUOUS":
    case "BINDING_NOT_PUBLISHED": case "REVISION_PINNED_BY_BINDING": case "READINESS_STALE": return "CONFLICT";
    case "ORIGINAL_STORAGE_FAILED": case "ORIGINAL_STORAGE_UNAVAILABLE": case "MODULE_DISABLED": case "PORTS_NOT_CONFIGURED": case "CONFIRMATION_REQUIRED": case "PUBLICATION_BLOCKED": case "READINESS_UNAVAILABLE": return "PRECONDITION_FAILED";
    default: return "INTERNAL_SERVER_ERROR";
  }
}

function mapError(err: unknown): never {
  if (err instanceof TemplatePersistenceError) {
    try { translatePersistenceError(err); } catch (translated) { if (!(translated instanceof TemplatePersistenceError)) return mapError(translated); }
  }
  if (err instanceof TemplateWorkflowError) {
    const detail = err.issues.slice(0, 15).map((i) => `${i.code} ${i.path || "/"}: ${i.message}`).join("; ");
    throw new TRPCError({ code: trpcCode(err.code), message: detail ? `${err.message} [${detail}]` : err.message, cause: err });
  }
  throw err;
}

async function guarded<T>(fn: () => Promise<T> | T): Promise<T> {
  try { return await fn(); } catch (err) { return mapError(err); }
}

/** SECURITY-02 — ações que registram ato/decisão institucional do órgão (exigem membership real). Curadoria técnica
 *  (ler, pré-visualizar, rascunho, importar, registrar/derivar modelo em DRAFT, compor minuta) continua no piso de papel. */
const INSTITUTIONAL_TEMPLATE_ACTIONS: ReadonlySet<TemplateAction> = new Set<TemplateAction>([
  "approve", "publish", "available", "deprecate", "bind", "policy", "evidence", "govern", "review",
]);

/**
 * Guardas de AUTORIDADE de uma ação de modelos (fonte única, usada pelo `templatesProcedure` e pelo comando de adoção coordenada para CADA efeito):
 *  - SECURITY-02 — atos institucionais do órgão sobre seus modelos e fontes governadas (aprovar, publicar, disponibilizar, depreciar, vincular,
 *    política, evidência, decisões governadas, revisão do documento composto) exigem membership REAL: o papel do contexto (ex.: projeção sintética
 *    `owner` do admin de plataforma) não é autoridade do órgão;
 *  - Template Governance V2 — a política do órgão pode ELEVAR (nunca reduzir) o piso de papel para aprovar/publicar modelos próprios.
 * Devolve a autoridade institucional comprovada (ou `null` para ações de curadoria técnica, que ficam no piso de papel do contexto).
 */
async function assertTemplateActionAuthority(
  ctx: { user: { id: number }; organizationId?: number | null; correlationId?: string },
  action: TemplateAction, wctx: WorkflowContext,
): Promise<Awaited<ReturnType<typeof requireInstitutionalAuthority>> | null> {
  const institutionalAuthority = INSTITUTIONAL_TEMPLATE_ACTIONS.has(action)
    ? await requireInstitutionalAuthority({
      userId: ctx.user.id, organizationId: ctx.organizationId!, minRole: TEMPLATE_ACTION_MIN_ROLE[action],
      operation: `institutionalTemplates.${action}`, correlationId: ctx.correlationId,
    })
    : null;
  if (action === "approve" || action === "publish" || action === "available") {
    const effective = await guarded(() => new TemplateGovernanceService(getTemplateWorkflowPorts()).getTemplatePolicy(wctx));
    // "available" = aprovar + publicar: exige os DOIS pisos da política do órgão
    const needs: Array<["aprovar" | "publicar", "manager" | "owner"]> = [];
    if (action !== "publish") needs.push(["aprovar", effective.policy.approveMinRole]);
    if (action !== "approve") needs.push(["publicar", effective.policy.publishMinRole]);
    for (const [verb, floor] of needs) {
      if (!roleMeetsFloor(institutionalAuthority?.role, floor)) {
        throw new TRPCError({ code: "FORBIDDEN", message: `A política de governança de modelos deste órgão exige papel ${floor} (ou superior) para ${verb} modelos.` });
      }
    }
  }
  return institutionalAuthority;
}

/** Procedure com piso de papel + módulo habilitado (flag) + ports configurados + ator humano do contexto autenticado. */
function templatesProcedure(action: TemplateAction) {
  return orgRoleProcedure(TEMPLATE_ACTION_MIN_ROLE[action]).use(async ({ ctx, next }) => {
    const wf = await guarded(async () => {
      const ports = getTemplateWorkflowPorts();
      if (!(await ports.flag.isEnabled(ctx.organizationId!))) {
        throw new TemplateWorkflowError("MODULE_DISABLED", `Modelos Institucionais não estão habilitados para esta organização (${FF_INSTITUTIONAL_TEMPLATES_V1} desligada)`);
      }
      return new InstitutionalTemplatesWorkflow(ports);
    });
    const wctx: WorkflowContext = {
      organizationId: ctx.organizationId!, actor: { kind: "human", userId: ctx.user.id }, correlationId: ctx.correlationId ?? "",
    };
    const institutionalAuthority = await assertTemplateActionAuthority(ctx, action, wctx);
    return next({ ctx: { ...ctx, wf, wctx, ports: getTemplateWorkflowPorts(), institutionalAuthority } });
  });
}

export const institutionalTemplatesRouter = router({
  /** Não lança quando desabilitado: a UI usa `enabled` para esconder a superfície (o backend autoriza cada operação). */
  getCapabilities: tenantProcedure.query(async ({ ctx }) => {
    const configured = templateWorkflowPortsConfigured();
    let enabled = false;
    if (configured) enabled = await getTemplateWorkflowPorts().flag.isEnabled(ctx.organizationId!);
    return {
      /** Contexto do tenant autenticado (metadata somente leitura; derivado de ctx, nunca do cliente). */
      organizationId: ctx.organizationId!,
      enabled, portsConfigured: configured, flag: FF_INSTITUTIONAL_TEMPLATES_V1,
      lifecycle: STATUSES, documentKinds: TEMPLATE_DOCUMENT_KINDS, roleFloors: TEMPLATE_ACTION_MIN_ROLE,
      importLimits: IMPORT_LIMITS, role: ctx.orgMembership?.role ?? null,
      scopeDimensions: SCOPE_DIMENSIONS.map((d) => ({ dimension: d, label: SCOPE_DIMENSION_LABEL[d], suggestions: SCOPE_VOCABULARY[d] })),
      persistedScopeDimensions: configured ? (getTemplateWorkflowPorts().capabilities ?? INTEGRATED_CAPABILITIES).scopeDimensions : [],
      // preservação do original é requisito de qualquer envio de arquivo: sem armazenamento, a UI explica e o servidor recusa
      originalPreservation: configured && getTemplateWorkflowPorts().originals !== undefined
        ? { available: true as const, reason: null }
        : { available: false as const, reason: "O armazenamento de arquivos não está disponível neste ambiente; o envio de arquivos (DOCX/Markdown) exige a preservação verificada do original e está indisponível." },
      registrationPresets: MODEL_REGISTRATION_PRESETS, readinessChecks: READINESS_CHECK_IDS,
    };
  }),

  identities: router({
    list: templatesProcedure("read").input(z.object({ documentKind: z.enum(KINDS).optional() }).strict())
      .query(({ ctx, input }) => guarded(() => ctx.wf.listIdentities(ctx.wctx, input))),
    get: templatesProcedure("read").input(z.object({ identityId: id }).strict())
      .query(({ ctx, input }) => guarded(() => ctx.wf.getIdentity(ctx.wctx, input.identityId))),
    create: templatesProcedure("draft").input(z.object({ documentKind: z.enum(KINDS), slug: z.string().min(1).max(120), displayName: z.string().min(1).max(160).optional() }).strict())
      .mutation(({ ctx, input }) => guarded(() => ctx.wf.createIdentity(ctx.wctx, input))),
  }),

  revisions: router({
    list: templatesProcedure("read").input(z.object({ identityId: id }).strict())
      .query(({ ctx, input }) => guarded(() => ctx.wf.listRevisions(ctx.wctx, input.identityId))),
    get: templatesProcedure("read").input(z.object({ revisionId: id }).strict())
      .query(({ ctx, input }) => guarded(() => ctx.wf.getRevision(ctx.wctx, input.revisionId))),
    /** DOC-UX-01 — leitura documental da revisão EXATA (somente leitura; sem composição, valores, IA ou escolha de alternativas). */
    reading: templatesProcedure("read").input(z.object({ revisionId: id }).strict())
      .query(({ ctx, input }) => guarded(() => new TemplateRevisionReadingService(ctx.ports).read(ctx.wctx, input.revisionId))),
    createDraft: templatesProcedure("draft")
      .input(z.object({ identityId: id, ast: astInput.optional(), fromRevisionId: id.optional() }).strict())
      .mutation(({ ctx, input }) => guarded(() => ctx.wf.createDraft(ctx.wctx, input))),
    updateDraft: templatesProcedure("draft")
      .input(z.object({ revisionId: id, ast: astInput, expectedSemanticHash: z.string().length(64) }).strict())
      .mutation(({ ctx, input }) => guarded(() => ctx.wf.updateDraft(ctx.wctx, input))),
    validateAst: templatesProcedure("read").input(z.object({ ast: astInput }).strict())
      .query(({ ctx, input }) => guarded(() => ctx.wf.validateAst(ctx.wctx, input.ast))),
    approve: templatesProcedure("approve").input(lifecycleInput).mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() => ctx.wf.approve(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Aprovação do modelo", decision, note) }))),
    publish: templatesProcedure("publish").input(publishInput).mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() => ctx.wf.publish(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Disponibilização do modelo no catálogo interno", decision, note) }))),
    /** LICIGOV-FAST — um clique: aprova e disponibiliza no catálogo INTERNO de elaboração (duas decisões no ledger, readiness recalculada no servidor). Não publica documento oficial nem vincula. */
    makeAvailable: templatesProcedure("available").input(makeAvailableInput).mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() => ctx.wf.makeAvailable(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Disponibilização do modelo para elaboração", decision, note) }))),
    deprecate: templatesProcedure("deprecate").input(lifecycleInput).mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() => ctx.wf.deprecate(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Depreciação do modelo", decision, note) }))),
  }),

  bindings: router({
    list: templatesProcedure("read")
      .input(z.object({ documentKind: z.enum(KINDS).optional(), activeOnly: z.boolean().optional() }).strict())
      .query(({ ctx, input }) => guarded(() => ctx.wf.listBindings(ctx.wctx, input))),
    set: templatesProcedure("bind")
      .input(z.object({
        // SEM `effectiveFrom`: a vigência é do SERVIDOR (relógio do navegador nunca define o instante da troca; a rota estrita recusa o campo)
        documentKind: z.enum(KINDS), scope, identityId: id, pinnedRevisionId: id,
        confirm: z.boolean(), replacesBindingId: id.optional(),
      }).strict())
      .mutation(({ ctx, input }) => guarded(() => ctx.wf.setBinding(ctx.wctx, input))),
    deactivate: templatesProcedure("bind").input(z.object({ bindingId: id, confirm: z.boolean() }).strict())
      .mutation(({ ctx, input }) => guarded(() => ctx.wf.deactivateBinding(ctx.wctx, input))),
    resolve: templatesProcedure("read")
      .input(z.object({ documentKind: z.enum(KINDS), scope, asOf: iso.optional() }).strict())
      .query(({ ctx, input }) => guarded(async () => describeResolution(await ctx.wf.resolveBinding(ctx.wctx, input)))),
  }),

  /** Catálogo multi-modelo: várias identidades do mesmo tipo, com aplicabilidade explícita e revisão exata (só leitura). */
  catalog: router({
    list: templatesProcedure("read")
      .input(z.object({ documentKind: z.enum(KINDS).optional(), modality: z.string().min(1).max(100).optional(), form: z.string().min(1).max(100).optional(), platform: z.string().min(1).max(100).optional(), status: z.enum(STATUSES).optional() }).strict())
      .query(({ ctx, input }) => guarded(() => new TemplateCatalogService(ctx.ports).list(ctx.wctx, input))),
  }),

  /** Governança da revisão: procedência da importação e evidência de aprovação jurídica externa (não são status do ciclo de vida). */
  governance: router({
    get: templatesProcedure("read").input(z.object({ revisionId: id }).strict())
      .query(({ ctx, input }) => guarded(() => new TemplateGovernanceService(ctx.ports).get(ctx.wctx, input.revisionId))),
    /** Reverificação sob demanda do original preservado (SHA-256 por leitura de volta). Só leitura; só do próprio órgão. */
    verifyOriginal: templatesProcedure("read").input(z.object({ revisionId: id }).strict())
      .query(({ ctx, input }) => guarded(() => new TemplateGovernanceService(ctx.ports).verifyOriginal(ctx.wctx, input.revisionId))),
    recordLegalEvidence: templatesProcedure("evidence").input(legalEvidenceInput)
      .mutation(({ ctx, input }) => guarded(() => new TemplateGovernanceService(ctx.ports).recordLegalEvidence(ctx.wctx, input))),
    /** Template Governance V2 — política do órgão sobre seus modelos (tenant-scoped; o órgão vem do contexto autenticado, nunca do cliente). */
    policy: router({
      get: templatesProcedure("read").query(({ ctx }) => guarded(() => new TemplateGovernanceService(ctx.ports).getTemplatePolicy(ctx.wctx))),
      record: templatesProcedure("policy").input(templatePolicyInput)
        .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() => new TemplateGovernanceService(ctx.ports).recordTemplatePolicy(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Política de governança dos modelos do órgão", decision, note) }))),
    }),
  }),

  /** Registro/importação do modelo: cria (ou reutiliza) a identidade, uma revisão DRAFT e a procedência. Nunca aprova nem publica. */
  registration: router({
    register: templatesProcedure("register").input(registerInput)
      .mutation(({ ctx, input: { note, decision, ...input } }) => guarded(() => new ModelRegistrationService(ctx.ports).register(ctx.wctx, {
        ...input, decision: authorityOf(ctx, "Registro de modelo", decision, note),
        source: input.source.kind === "DOCX" ? { kind: "DOCX", docx: Buffer.from(input.source.docxBase64, "base64"), filename: input.source.filename } : input.source,
      }))),
  }),

  /**
   * Template Governance V2 — DERIVAÇÃO: a prefeitura adapta um modelo da plataforma ou um modelo próprio (nova identidade DRAFT no MESMO órgão, lineage preservado).
   * Mesmo piso de `register` (operator); nunca aprova/publica/vincula; a origem de outro tenant é indistinguível de inexistente.
   */
  derivation: router({
    derive: templatesProcedure("register").input(deriveInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() => new TemplateDerivationService(ctx.ports).derive(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Derivação de modelo", decision, note) }))),
    /** DOC-MODELS §7 — plano de adoção dos modelos da plataforma (somente leitura): o que adotar, o que está atual e o que tem atualização. */
    adoptionPlan: templatesProcedure("read").input(z.object({}).strict().optional())
      .query(({ ctx }) => guarded(async () => new TemplateAdoptionService(ctx.ports).plan(ctx.wctx, await usageSignalsOf(ctx.wctx)))),
    /** DOC-MODELS §7 — preparação EM LOTE: deriva cada modelo como rascunho (idempotente por item); nunca aprova, publica ou vincula. */
    deriveBatch: templatesProcedure("register").input(z.object({
      modelKeys: z.array(z.string().min(3).max(64)).min(1).max(MAX_BATCH_ITEMS), confirm: z.boolean(), idempotencyKey: z.string().min(8).max(60), // + ":" + modelKey(≤64) ≤ 128 (coluna idempotency_key)
      decision: declaredAuthority.optional(), note: z.string().max(2000).optional(),
    }).strict())
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() => new TemplateAdoptionService(ctx.ports).deriveBatch(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Preparação em lote de modelos", decision, note) }))),
    /**
     * MODEL-ONBOARDING-FAST-01 — pré-visualização (SOMENTE LEITURA) da adoção coordenada de modelos DISTRIBUÍDOS pela plataforma: estado por item,
     * efeitos que serão praticados, bloqueios e o digest que a confirmação precisa devolver.
     */
    adoptionPreview: templatesProcedure("read").input(adoptionSelectionInput)
      .query(({ ctx, input }) => guarded(() => new TemplateAdoptionCoordinator(ctx.ports).preview(ctx.wctx, input))),
    /**
     * MODEL-ONBOARDING-FAST-01 — ADOÇÃO COORDENADA: prepara (DRAFT + procedência) e, SÓ se pedido e autorizado, disponibiliza (aprovação e publicação
     * distintas) e vincula no escopo exato, sem substituir vínculo existente. Autoridade conferida POR EFEITO antes de qualquer escrita: preparar =
     * piso de registro; disponibilizar = membership real + pisos de aprovar E publicar da política; vincular = membership real + piso de vínculo.
     */
    adoptCoordinated: templatesProcedure("register").input(adoptionSelectionInput.extend({
      expectedDigest: z.string().regex(/^[0-9a-f]{64}$/), confirm: z.boolean(),
      idempotencyKey: z.string().min(8).max(40), // + sub-chave por item (≤19) + ":" + modelKey (≤64) ≤ 128 (coluna idempotency_key)
      decision: declaredAuthority.optional(), note: z.string().max(2000).optional(),
    }).strict())
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(async () => {
        const available = rest.effects.makeAvailable ? await assertTemplateActionAuthority(ctx, "available", ctx.wctx) : null;
        if (rest.effects.bind) await assertTemplateActionAuthority(ctx, "bind", ctx.wctx);
        return new TemplateAdoptionCoordinator(ctx.ports).adopt(ctx.wctx, {
          ...rest,
          decisions: {
            prepare: authorityOf(ctx, "Preparação em lote de modelos", decision, note),
            available: rest.effects.makeAvailable ? authorityOf({ ...ctx, institutionalAuthority: available }, "Disponibilização do modelo para elaboração", decision, note) : null,
          },
        });
      })),
    /** DOC-MODELS §6 — prévia da atualização de 3 vias (SOMENTE LEITURA): mudanças aproveitadas e conflitos a decidir. */
    updatePreview: templatesProcedure("read").input(z.object({
      identityId: z.string().min(1).max(24), resolutions: z.record(z.string().max(400), z.enum(["ORG", "PLATFORM"])).optional(),
    }).strict())
      .query(({ ctx, input }) => guarded(() => new TemplateUpdateService(ctx.ports).preview(ctx.wctx, input))),
    /** DOC-MODELS §6 — prepara o RASCUNHO de atualização na MESMA identidade; nunca altera a revisão publicada nem o vínculo vigente. */
    prepareUpdate: templatesProcedure("register").input(z.object({
      identityId: z.string().min(1).max(24), expectedOrgRevisionId: z.string().min(1).max(24),
      resolutions: z.record(z.string().max(400), z.enum(["ORG", "PLATFORM"])).optional(),
      confirm: z.boolean(), idempotencyKey: z.string().min(8).max(128),
      decision: declaredAuthority.optional(), note: z.string().max(2000).optional(),
    }).strict())
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() => new TemplateUpdateService(ctx.ports).prepare(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Preparação de atualização de modelo", decision, note) }))),
  }),

  /** Matriz de prontidão (só leitura). Na publicação o servidor a RECALCULA e qualquer BLOCKED impede publicar. */
  readiness: router({
    evaluate: templatesProcedure("read").input(z.object({ revisionId: id, inventory: inventoryInput.optional() }).strict())
      .query(({ ctx, input }) => guarded(() => new TemplateReadinessService(ctx.ports).evaluate(ctx.wctx, input))),
  }),

  /** Dossiê de pré-visualização com contexto de teste (sem persistência, emissão, publicação ou IA). */
  previewDossier: router({
    hints: templatesProcedure("preview").input(z.object({ revisionId: id }).strict())
      .query(({ ctx, input }) => guarded(() => new TemplatePreviewDossierService(ctx.ports).variableHints(ctx.wctx, input.revisionId))),
    run: templatesProcedure("preview")
      .input(z.object({
        target: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("REVISION"), revisionId: id }).strict(),
          z.object({ kind: z.literal("BOUND"), documentKind: z.enum(KINDS), asOf: iso.optional() }).strict(),
        ]),
        context: previewContext,
      }).strict())
      .query(({ ctx, input }) => guarded(() => new TemplatePreviewDossierService(ctx.ports).dossier(ctx.wctx, input.target, input.context))),
  }),

  preview: templatesProcedure("preview").input(z.object({ revisionId: id, sampleValues }).strict())
    .query(({ ctx, input }) => guarded(() => ctx.wf.preview(ctx.wctx, input))),
  previewBound: templatesProcedure("preview")
    .input(z.object({ documentKind: z.enum(KINDS), scope, asOf: iso.optional(), sampleValues }).strict())
    .query(({ ctx, input }) => guarded(() => ctx.wf.previewBound(ctx.wctx, input))),
  explainManifest: templatesProcedure("read").input(z.object({ manifestId: id }).strict())
    .query(({ ctx, input }) => guarded(() => ctx.wf.explainManifest(ctx.wctx, input.manifestId))),

  /**
   * Revisão HUMANA do documento composto (M1). A IA nunca aceita narrativa nem reconhece desvio: ator humano + confirmação
   * explícita; o aceite é EXATO (slot + execução + hash do texto registrados no M1). LICIGOV-FAST: a autoridade é o usuário autenticado
   * (registro eletrônico) salvo quando um ato formal COMPLETO é informado.
   */
  reviews: router({
    acceptAiNarrative: templatesProcedure("review").input(acceptAiNarrativeInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() => new TemplateReviewService(getTemplateWorkflowPorts().manifests!).acceptAiNarrative(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Aceite de narrativa de IA no documento composto", decision, note) }))),
    acknowledgeDeviation: templatesProcedure("review").input(acknowledgeDeviationInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() => new TemplateReviewService(getTemplateWorkflowPorts().manifests!).acknowledgeDeviation(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Reconhecimento de desvio estrutural do documento composto", decision, note) }))),
    resolveSlot: templatesProcedure("review").input(resolveSlotInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(async () => {
        if (rest.processId && !(await getProcess(rest.processId, ctx.wctx.organizationId))) throw new TemplateWorkflowError("NOT_FOUND", "processo não encontrado nesta organização");
        const what = rest.target ? "do termo do contrato" : "do Edital";
        const action = rest.resolution === "DECLARED_NONE" ? `Declaração de ausência de conteúdo adicional em trecho ${what}` : `Registro da redação de trecho pendente ${what}`;
        const out = await new TemplateSlotResolutionService(getTemplateCompositionPorts()).resolveSlot(ctx.wctx, { ...rest, decision: authorityOf(ctx, action, decision, note) });
        return { decisionId: out.decision.id, revision: out.decision.revision, replayed: out.replayed, contentHash: out.contentHash, documentChanged: out.documentChanged };
      })),
  }),

  /**
   * Campos das fontes canônicas governados por DECISÃO humana (ledger institucional existente). A evidência de aprovação
   * jurídica do modelo está em `governance.*` (uma só). Piso técnico `manager`; ator humano + confirmação explícita; sem defaults de resultado/parecer.
   * LICIGOV-FAST (M8-UX-GOV-001): sem `decision` ⇒ autoridade ELETRÔNICA do usuário autenticado (nome, papel, data do servidor); ato formal completo prevalece.
   */
  governed: router({
    recordProcessFields: templatesProcedure("govern").input(recordProcessFieldsInput)
      .mutation(({ ctx, input: { note, decision, aiProposal, ...rest } }) => guarded(async () => {
        const subject = await assertProcessInTenant(rest.processId, ctx.wctx.organizationId, { licitacaoOnly: CERTAME_ONLY_SOURCES.has(rest.source) });
        assertCanonicalOrigin(subject.kind, rest);
        assertCanonicalDirectForm(subject, rest);
        const { catalog } = getTemplateWorkflowPorts();
        if (aiProposal) {
          const origin = await resolveDfdProposalAcceptance({ ...rest, ...aiProposal, organizationId: ctx.wctx.organizationId, userId: ctx.user.id, catalogs: catalog });
          return new GovernedSourceService(catalog).recordProcessFields(ctx.wctx, {
            // A conferência refeita quando o documento muda existe só na Licitação, que tem a revisão do processo onde resolvê-la.
            ...rest, beforeInsert: origin.beforeInsert, ...(subject.kind === "licitacao" ? { conference: origin.conference } : {}), decision: electronicOrDeclared(ctx, "Registro de dados do processo", undefined, origin.note),
          });
        }
        return new GovernedSourceService(catalog).recordProcessFields(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Registro de dados do processo", decision, note) });
      })),
    /**
     * MINUTA-REUSE-01 (D) — UMA confirmação por processo dos padrões do Perfil aplicáveis ao Edital, com ajuste ou recusa. A lista aplicável é calculada
     * no servidor; a tela informa o que a pessoa viu e deixou. Sem esta confirmação a minuta segue elaborável e a emissão é recusada.
     */
    confirmProfileDefaults: templatesProcedure("govern").input(profileDefaultsInput)
      .mutation(({ ctx, input: { note, decision, modality, form, platform, officialPins, preliminaryPins, ...rest } }) => guarded(async () => {
        const orgId = ctx.wctx.organizationId;
        await assertProcessInTenant(rest.processId, orgId, { licitacaoOnly: true });
        const { catalog } = getTemplateWorkflowPorts();
        const state = await getEditalPreparationState({ ports: getTemplateCompositionPorts(), now: () => ctx.ports.clock.now() }, orgId, rest.processId,
          await editalBoundaryParams(orgId, rest.processId, { modality, form, platform }), officialPins?.TR, preliminaryPins?.TR, projetoBasicoPins({ officialPins, preliminaryPins }));
        if (state.status !== "READY_FOR_PREPARATION") throw new TemplateWorkflowError("VALIDATION_FAILED", "a preparação do Edital não está disponível para este processo");
        if (state.catalogVersion !== rest.catalogVersion) throw new TemplateWorkflowError("STALE_STATE", "o modelo do Edital mudou depois que a tela foi aberta; recarregue");
        const applicable = state.sections.flatMap((s) => s.fields.filter((f) => f.status === "ORG_DEFAULT").map((f) => f.name));
        const out = await new GovernedSourceService(catalog).confirmProfileDefaults(ctx.wctx, { ...rest, applicable, decision: authorityOf(ctx, "Confirmação dos padrões do Perfil neste processo", decision, note) });
        return { revision: out.recorded?.decision.revision ?? rest.expectedRevision, recorded: out.recorded !== null, confirmed: out.confirmed, adjusted: out.adjusted, rejected: out.rejected };
      })),
    /** MINUTA-REUSE-01 (C) — a pessoa conferiu com o documento atual e manteve dados cujo trecho de origem mudou. O valor não muda; a origem antiga fica no histórico. */
    keepAfterSourceChange: templatesProcedure("govern").input(keepAfterSourceChangeInput)
      .mutation(({ ctx, input: { note, decision, names, ...rest } }) => guarded(async () => {
        const orgId = ctx.wctx.organizationId;
        await assertProcessInTenant(rest.processId, orgId, { licitacaoOnly: true });
        const { catalog: catalogs } = getTemplateWorkflowPorts();
        const catalog = catalogs.byVersion(rest.catalogVersion);
        if (!catalog || !isCatalogV2(catalog)) throw new TemplateWorkflowError("VALIDATION_FAILED", `catálogo ${rest.catalogVersion} indisponível`);
        const open = (await supersededConferences({ organizationId: orgId, processId: rest.processId, catalog })).filter((c) => names.includes(c.variable));
        // Repetir um ato já registrado não encontra mais nada a refazer.
        const governedNames = open.filter((c) => c.store === "governed").map((c) => c.variable);
        const act = { ...rest, decision: authorityOf(ctx, "Dados mantidos após conferência com o documento atual", decision, note) };
        const recorded = governedNames.length ? await new GovernedSourceService(catalogs).keepAfterSourceChange(ctx.wctx, { ...act, names: governedNames }) : null;
        const facts = await keepContextFactsAfterSourceChange({ organizationId: orgId, processId: rest.processId, actorUserId: ctx.user.id, correlationId: ctx.wctx.correlationId, names: open.filter((c) => c.store === "context").map((c) => c.variable) });
        return { revision: recorded?.decision.revision ?? rest.expectedRevision, kept: governedNames.length + facts };
      })),
    /** DOC-MODELS (Frente C) — dados do contrato (sujeito próprio). Contrato de outro órgão é indistinguível de inexistente. */
    recordContractFields: templatesProcedure("govern").input(contractFieldsInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() =>
        new GovernedSourceService(getTemplateWorkflowPorts().catalog).recordContractFields(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Registro de dados do contrato", decision, note) }))),
    /**
     * DIRECT-CONTRACT-EXTINCTION-DELTA-01 — dados da EXTINÇÃO de contrato originado de Contratação Direta ratificada (registro próprio do contrato;
     * nunca o da instrução, que continua protegido). Contrato de outro órgão ⇒ NOT_FOUND; contrato de origem licitatória ⇒ recusa explícita
     * (a extinção dele é registrada no processo, comportamento inalterado).
     */
    recordContractExtinctionFields: templatesProcedure("govern").input(extinctionFieldsInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(async () => {
        const ws = await getContractWorkspace(rest.contractId, ctx.wctx.organizationId);
        if (!ws) throw new TemplateWorkflowError("NOT_FOUND", "contrato não encontrado nesta organização");
        if (ws.originType !== "contratacao_direta") {
          throw new TemplateWorkflowError("VALIDATION_FAILED", "este registro é só de contrato originado de Contratação Direta; a extinção de contrato de origem licitatória é registrada nos dados do processo");
        }
        return new GovernedSourceService(getTemplateWorkflowPorts().catalog).recordContractExtinctionFields(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Registro de dados da extinção do contrato", decision, note) });
      })),
    /**
     * DIRECT-CONTRACT-MODEL-ADOPTION-01 — dados da MINUTA CONTRATUAL de contrato originado de Contratação Direta ratificada (designações, garantia, reajuste e
     * origem do contrato): registro próprio do contrato (`<contrato>:contract`); a instrução ratificada continua protegida e intacta. Contrato de outro órgão ⇒
     * NOT_FOUND; contrato de origem licitatória ⇒ recusa explícita (os dados dele são do processo); contrato fora de minuta ⇒ recusa (a minuta já não é elaborada).
     */
    recordContractMinuteFields: templatesProcedure("govern").input(contractMinuteFieldsInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(async () => {
        const ws = await getContractWorkspace(rest.contractId, ctx.wctx.organizationId);
        if (!ws) throw new TemplateWorkflowError("NOT_FOUND", "contrato não encontrado nesta organização");
        if (ws.originType !== "contratacao_direta") {
          throw new TemplateWorkflowError("VALIDATION_FAILED", "este registro é só de contrato originado de Contratação Direta; os dados da minuta de contrato de origem licitatória são registrados nos dados do processo");
        }
        if (ws.status !== "minuta") {
          throw new TemplateWorkflowError("VALIDATION_FAILED", "o contrato já não está em minuta: os dados da minuta contratual só são registrados enquanto ela é elaborada");
        }
        const origin = await getContractingSubjectView(ctx.wctx.organizationId, ws.originProcess);
        assertCanonicalDirectForm({ kind: "direta", modality: origin?.kind === "direta" ? origin.modality : "" }, rest);
        return new GovernedSourceService(getTemplateWorkflowPorts().catalog).recordContractMinuteFields(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Registro de dados da minuta contratual", decision, note) });
      })),
    /**
     * CONTRACTUAL-READINESS-01 (Frente A) — dados do termo aditivo / apostilamento EXATO (registro próprio do instrumento; nunca do processo).
     * Instrumento de outro contrato ou órgão é indistinguível de inexistente (lock do ledger: contrato → instrumento, tenant-scoped).
     */
    recordInstrumentFields: templatesProcedure("govern").input(instrumentFieldsInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() =>
        new GovernedSourceService(getTemplateWorkflowPorts().catalog).recordInstrumentFields(ctx.wctx, { ...rest, decision: authorityOf(ctx, rest.addendumId ? "Registro de dados do termo aditivo" : "Registro de dados do apostilamento", decision, note) }))),
    /** DOC-MODELS (Frente C) — dados do parecer (sujeito próprio). Elaboração documental: não é a conclusão jurídica nem a assinatura do parecer. */
    recordLegalOpinionFields: templatesProcedure("govern").input(legalOpinionFieldsInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() =>
        new GovernedSourceService(getTemplateWorkflowPorts().catalog).recordLegalOpinionFields(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Registro de dados do parecer", decision, note) }))),
    /** CertameConfig: decisões tomadas UMA vez por processo (escrita semântica; o Edital apenas as consome). */
    recordCertameConfig: templatesProcedure("govern").input(processFieldsInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(async () => {
        await assertProcessInTenant(rest.processId, ctx.wctx.organizationId, { licitacaoOnly: true });
        return new GovernedSourceService(getTemplateWorkflowPorts().catalog).recordCertameConfig(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Registro das decisões do certame", decision, note) });
      })),
    /** Regime de participação dos Itens (item > lote > padrão): a configuração canônica da qual o Edital DERIVA o regime. */
    recordItemsParticipation: templatesProcedure("govern").input(participationInput)
      .mutation(({ ctx, input: { note, decision, rationale, ...rest } }) => guarded(async () => {
        const { kind } = await assertProcessInTenant(rest.processId, ctx.wctx.organizationId);
        // O modelo é o do vínculo real do processo, nunca só o que o cliente informa.
        if (kind === "licitacao") await assertBoundEditalCatalog({ ports: templateCompositionPortsConfigured() ? getTemplateCompositionPorts() : null, now: () => new Date().toISOString() }, ctx.wctx.organizationId, await editalBoundaryParams(ctx.wctx.organizationId, rest.processId, {}), rest.catalogVersion);
        return new GovernedSourceService(getTemplateWorkflowPorts().catalog).recordItemsParticipation(ctx.wctx, { ...rest, rationale: rationale || null, decision: authorityOf(ctx, "Registro do regime de participação dos itens", decision, note) });
      })),
    recordOrganizationFields: templatesProcedure("govern").input(orgFieldsInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() => new GovernedSourceService(getTemplateWorkflowPorts().catalog).recordOrganizationFields(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Registro de dados institucionais do órgão", decision, note) }))),
    /** Perfil institucional de Licitações (órgão): papéis + padrões institucionais EXPLÍCITOS. Nova revisão a cada gravação (CAS). */
    recordLicitacoesProfile: templatesProcedure("govern").input(profileInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(() => new GovernedSourceService(getTemplateWorkflowPorts().catalog).recordOrganizationProfile(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Registro do Perfil de Licitações do órgão", decision, note) }))),
    /** Data-base do orçamento: registrada UMA vez na Pesquisa de Preços (ledger governado, seção BUDGET); o Edital só consome. */
    recordBudgetBaseDate: templatesProcedure("govern").input(baseDateInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(async () => {
        await assertProcessInTenant(rest.processId, ctx.wctx.organizationId);
        return new GovernedSourceService(getTemplateWorkflowPorts().catalog).recordBudgetBaseDate(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Registro da data-base do orçamento", decision, note) });
      })),
    /**
     * LICIGOV-FAST PR-2 — dotação orçamentária e fonte de recursos do PROCESSO: declaradas UMA vez (Pesquisa de Preços, TR ou Edital oferecem
     * o mesmo registro), consumidas pelo TR e pelo Edital. Mesmo piso e mesmo ledger das demais gravações orçamentárias; tenant-scoped.
     */
    recordBudgetAllocation: templatesProcedure("govern").input(budgetAllocationInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(async () => {
        await assertProcessInTenant(rest.processId, ctx.wctx.organizationId);
        return new GovernedSourceService(getTemplateWorkflowPorts().catalog).recordBudgetAllocation(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Registro dos dados orçamentários do processo", decision, note) });
      })),
    recordBudgetDisclosure: templatesProcedure("govern").input(budgetInput)
      .mutation(({ ctx, input: { note, decision, ...rest } }) => guarded(async () => {
        await assertProcessInTenant(rest.processId, ctx.wctx.organizationId);
        return new GovernedSourceService(getTemplateWorkflowPorts().catalog).recordBudgetDisclosure(ctx.wctx, { ...rest, decision: authorityOf(ctx, "Registro da divulgação do orçamento", decision, note) });
      })),
  }),

  /** Geração governada por modelo: binding exato → composição determinística → rascunho + versão `gerado` + M1 (1 transação). */
  compose: router({
    generate: templatesProcedure("generate").input(generateInput)
      .mutation(({ ctx, input }) => guarded(async () => {
        const subjectKind = await assertCompositionAnchor(input.processId, ctx.wctx.organizationId, input.documentKind);
        if (subjectKind === "direta" && input.documentKind === "contrato") await assertDirectContractMinute(input.processId, ctx.wctx.organizationId, input.subjects?.contractId);
        const ports = getTemplateCompositionPorts();
        const assisted = await loadAssistedNarratives(ports, { organizationId: ctx.wctx.organizationId, processId: input.processId, documentKind: input.documentKind, executionIds: input.aiExecutionIds });
        const result = await generateTemplatedDocument({
          organizationId: ctx.wctx.organizationId, subjectId: input.processId, documentKind: input.documentKind, documentType: input.documentType,
          scope: input.scope, ...(input.asOf ? { asOf: input.asOf } : {}), title: input.title, actorUserId: ctx.wctx.actor.userId, correlationId: ctx.wctx.correlationId,
          ...assisted, ...(input.officialPins ? { officialPins: input.officialPins } : {}), ...(input.subjects ? { subjects: input.subjects } : {}), subjectKind,
          ...(input.recompose ? { recompose: { expectedContentHash: input.recompose.expectedContentHash, ...(input.recompose.confirmReplace ? { confirmReplace: true } : {}) } } : {}),
        }, ports);
        return {
          generationManifestId: result.generationManifest.id, generatedDocumentId: result.generatedDocumentId, replayed: result.replayed,
          composedOutputHash: result.composedOutputHash, officialDocument: result.officialDocument, reviewNotice: result.reviewNotice,
          aiNarratives: result.generationManifest.aiNarratives,
        };
      })),
  }),

  import: router({
    /** Valida (sem persistir) e devolve o AST candidato + resumo + avisos, ou os motivos da recusa. */
    validate: templatesProcedure("import").input(importInput)
      .mutation(({ input }) => guarded(() => runImport(input))),
    /** Cria SOMENTE uma revisão DRAFT a partir do AST candidato validado (nunca PUBLISHED). */
    createDraft: templatesProcedure("import").input(importInput.extend({ identityId: id }).strict())
      .mutation(({ ctx, input }) => guarded(async () => {
        const res = await runImport(input);
        if (!res.ok) throw new TemplateWorkflowError("IMPORT_REJECTED", "a importação foi recusada; nenhuma revisão foi criada", res.issues);
        const draft = await ctx.wf.createDraft(ctx.wctx, { identityId: input.identityId, ast: res.ast, sourceFormat: res.sourceFormat });
        return { revision: draft, summary: res.summary, warnings: res.warnings };
      })),
  }),
});

async function runImport(input: z.infer<typeof importInput>) {
  const catalog = getTemplateWorkflowPorts().catalog.current();
  if (input.format === "markdown") return runImportPipeline({ format: "markdown", markdown: input.markdown, filename: input.filename }, catalog);
  const docx = Buffer.from(input.docxBase64 ?? "", "base64");
  return runImportPipeline({ format: "docx", docx, filename: input.filename }, catalog);
}
