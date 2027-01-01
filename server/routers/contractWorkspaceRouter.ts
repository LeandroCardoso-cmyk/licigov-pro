/**
 * FASE 5 — Contract Workspace Router (Contratos, operacional).
 *
 * Engenharia documental contratual num Workspace próprio: nascimento (3 fluxos),
 * minutas inteligentes, aditivos, apostilamentos, ocorrências e parecer jurídico
 * (via Institutional Request Engine). Multi-tenant. Foco exclusivo em documentação —
 * nunca ERP/financeiro.
 *
 * NEW-006 — RBAC por procedure (matriz congelada em `./contractWorkspaceRbac.ts`): leituras →
 * tenantProcedure; rascunho/edição/minuta/ocorrência/solicitação → operator; instrumento que muda o
 * status institucional do contrato (aditivo/apostilamento) e mudança de status em `updateContract`
 * → manager. "manager" é só um PISO TÉCNICO: regras de competência legal (quem pode celebrar
 * aditivo, rescindir, dar vigência) estão fora do escopo (PR-07/PR-18/PR-20).
 */
import { requireAnyModuleLicense, requireModuleLicense } from "../services/moduleLicenseEnforcement";
import { z } from "zod";
import { createHash } from "crypto";
import { TRPCError } from "@trpc/server";
// NEW-006 — pisos de papel (import separado: não sobrepõe as linhas de import editadas por PR-08/PR-12).
import { orgRoleProcedure, assertOrgRoleAtLeast, institutionalProcedure, assertInstitutionalRoleAtLeast } from "../_core/trpc";
// PROMPT 16 / LICIGOV-MODULAR — parecer jurídico EXTERNO (ou dispensa fundamentada) registrado para o aditivo (import isolado).
import { recordAddendumExternalLegalOpinion, getAddendumExternalLegalOpinion, getAddendumExternalLegalOpinionDownload, recordContractExternalLegalOpinion, getContractExternalLegalOpinionDownload } from "../services/externalLegalOpinionService";
import { EXTERNAL_LEGAL_CONCLUSIONS, EXTERNAL_LEGAL_OUTCOMES } from "../domain/externalLegalOpinion";
import { MAX_TASK_ATTACHMENT_BASE64_CHARS as MAX_EXT_OPINION_BASE64 } from "../domain/taskAttachmentPolicy";
import { requireInstitutionalAuthority } from "../services/institutionalAuthorityService";
import { router, tenantProcedure } from "../_core/trpc";
import { getContractBoundComposition } from "../services/boundDocumentCompositionService";
import { updateContractFields, transitionContractStatus, ContractStatusTransitionError, instrumentEligibility, extinctionTermEligibility, type ContractStatus } from "../domain/contractWorkspace";
import {
  createFromProcurement, createFromDirectProcurement, importExternalContract,
  createManualContract, ManualContractConflictError, ContractStatusConflictError,
  generateContractDocument, createAddendum, createApostille, registerOccurrence,
  requestContractLegalOpinion, getContractLegalOpinion, registerInForceLegacyContract, formalizeAddendum, listAddendumLegalOpinions } from "../services/contractService";
import { validLocalDate } from "../domain/operationRecordSchedule";
import { MAX_PRIOR_AMENDMENTS, PRIOR_AMENDMENT_TYPES } from "../domain/legacyContractContinuity";
import { getCurrentExpirationDate } from "../db/departmentOperation";
import {
  getContractWorkspace, listContractWorkspaces, listImportedContractWorkspaces,
  listContractWsDocuments, listContractAddenda, listContractApostilles, listContractOccurrences,
} from "../db/contractWorkspace";
import { listProcessTimeline } from "../db/procurement";
import { getOrganizationMemberNames } from "../db/organizations";
// NEW-022 — bloqueio da ativação genérica (import isolado: não sobrepõe as linhas de import editadas por NEW-006/PR-08/PR-12).
import { assertNoGenericContractActivation } from "../services/contractActivationGuard";
import { checkIdempotency, saveIdempotencyResult, failIdempotencyKey } from "../services/idempotencyService";
// SEM-023 (PR-12) — edição governada do contrato (imports separados para não sobrepor PR-08 nas linhas acima).
import {
  ContractEconomicFieldsRequireInstrumentError, ContractAssignmentRequiresGovernedActionError, ContractRevisionConflictError,
  type ContractWorkspace,
} from "../domain/contractWorkspace";
import { assertExpectedContractRevision, saveGovernedContractEdit } from "../services/contractEditService";
// SEM-062 (SW-C1) — gestor/fiscal por apostilamento: recusa governada do instrumento (import isolado).
import { ContractApostilleAssignmentInvalidError } from "../domain/contractWorkspace";
// SEM-062 (SW-C1) — proposta de herança (contratado/valor) com procedência (import isolado).
import { proposeContractInheritance } from "../services/contractInheritanceService";
import { adoptComposedAddendumTerm, adoptComposedApostilleTerm, adoptComposedContractTerm, adoptComposedExtinctionTerm, getAddendumComposedTerm, getApostilleComposedTerm, getContractComposedTerm } from "../services/contractComposedTermService";
import { getInstrumentFieldsState } from "../services/contractInstrumentFieldsService";
import { getContractFieldsState } from "../services/registeredFactsService";
import { activateContract, extinguishContract, formalizeApostille, getContractLifecycleState, registerContractPublication } from "../services/contractLifecycleService";

/** Signatário do instrumento assinado (Administração e contratado) — declarado por quem registra. */
const SIGNATORY = z.object({ name: z.string().max(160), role: z.string().max(160) }).strict();

const DOC_KINDS = ["contrato", "aditivo", "apostilamento", "rescisao", "anexo"] as const;
const ADDENDUM_TYPES = ["prazo", "valor", "quantitativo", "qualitativo"] as const;
const ADDENDUM_ORIGINS = ["contract_workspace", "institutional_request", "documento_externo", "solicitacao_manual"] as const;
const APOSTILLE_KINDS = ["reajuste", "gestor", "fiscal", "legal"] as const;
const OPINION_TYPES = ["LEGAL_OPINION_INITIAL", "LEGAL_OPINION_FINAL"] as const;
const CONTRACT_STATUSES = ["minuta", "vigente", "aditado", "apostilado", "encerrado", "rescindido", "arquivado"] as const;

/**
 * SEM-023 — recusas GOVERNADAS da edição direta do contrato, com token estável na mensagem (o projeto não
 * tem errorFormatter customizado): revisão divergente ⇒ CONFLICT `CONTRACT_REVISION_CONFLICT`; campo
 * econômico/de identidade fora da minuta ⇒ BAD_REQUEST `CONTRACT_ECONOMIC_FIELDS_REQUIRE_INSTRUMENT`
 * (caminho: Termo Aditivo / Apostilamento); gestor/fiscal fora da minuta ⇒ BAD_REQUEST
 * `CONTRACT_ASSIGNMENT_REQUIRES_GOVERNED_ACTION` (exige ação própria de designação — capacidade futura).
 * Nada é gravado em todos os casos.
 */
function mapContractEditError(e: unknown): never {
  if (e instanceof ContractRevisionConflictError) throw new TRPCError({ code: "CONFLICT", message: e.message, cause: e });
  if (e instanceof ContractEconomicFieldsRequireInstrumentError) throw new TRPCError({ code: "BAD_REQUEST", message: e.message, cause: e });
  if (e instanceof ContractAssignmentRequiresGovernedActionError) throw new TRPCError({ code: "BAD_REQUEST", message: e.message, cause: e });
  throw e;
}

async function requireContract(id: string, orgId: number) {
  const ws = await getContractWorkspace(id, orgId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado nesta organização." });
  return ws;
}

/**
 * SEM-025 — recusa GOVERNADA da máquina de estados do contrato ao registrar aditivo/apostilamento.
 * Mesma convenção de `updateContract` (transição inválida ⇒ BAD_REQUEST com a mensagem da máquina), acrescida
 * do token estável `CONTRACT_STATUS_TRANSITION_INVALID`; corrida perdida ⇒ CONFLICT. Nada é gravado em ambos.
 */
function mapInstrumentStatusError(e: unknown): never {
  if (e instanceof ContractStatusTransitionError) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${e.message} — o contrato neste status não admite o instrumento (${e.code}).`,
    });
  }
  if (e instanceof ContractStatusConflictError) {
    throw new TRPCError({ code: "CONFLICT", message: e.message });
  }
  // SEM-062 — revisão do contrato divergente da que o cliente viu (CAS opcional do apostilamento) ⇒ CONFLICT; nada gravado.
  if (e instanceof ContractRevisionConflictError) throw new TRPCError({ code: "CONFLICT", message: e.message, cause: e });
  // SEM-062 — apostilamento gestor/fiscal sem o novo nome (ou com campo alheio) ⇒ BAD_REQUEST antes de qualquer efeito.
  if (e instanceof ContractApostilleAssignmentInvalidError) throw new TRPCError({ code: "BAD_REQUEST", message: e.message, cause: e });
  throw e;
}

export const contractWorkspaceRouter = router({
  createFromProcurement: orgRoleProcedure("operator").use(requireModuleLicense("contratos"))
    .input(z.object({ processId: z.string().min(1), contractNumber: z.string().min(1), contractor: z.string().optional(), value: z.number().optional(), term: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const workspace = await createFromProcurement({ organizationId: orgId, processId: input.processId, contractNumber: input.contractNumber, contractor: input.contractor, value: input.value, term: input.term, createdBy: ctx.user.id, correlationId: ctx.correlationId });
      return { workspace };
    }),

  // ADMIN-6 — contrato derivado da Contratação Direta: licença de Contratos OU da Direta (ver `requireAnyModuleLicense`).
  createFromDirectProcurement: orgRoleProcedure("operator").use(requireAnyModuleLicense(["contratos", "contratacao_direta"]))
    .input(z.object({
      directWorkspaceId: z.string().min(1), contractNumber: z.string().min(1), contractor: z.string().optional(), value: z.number().optional(), term: z.string().optional(),
      // SEM-062 — proposta registrada que o humano selecionou no assistente (proveniência do contratado/valor).
      sourceProposalId: z.string().min(1).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const workspace = await createFromDirectProcurement({
        organizationId: orgId, directWorkspaceId: input.directWorkspaceId, contractNumber: input.contractNumber, contractor: input.contractor,
        value: input.value, term: input.term, sourceProposalId: input.sourceProposalId, createdBy: ctx.user.id, correlationId: ctx.correlationId,
        requireRatifiedDirectSource: ctx.moduleLicenseGrantedBy === "contratacao_direta",
      });
      return { workspace };
    }),

  /**
   * SEM-062 — PROPOSTA de contratado/valor para o assistente "Novo contrato", com a procedência de cada candidata.
   * Somente leitura (tenant). Nunca preenche nada sozinha: o humano seleciona e confirma. Sem evidência canônica
   * (licitação sem registro de adjudicação; direta sem ratificação vigente/proposta) ⇒ `no_canonical_evidence`.
   */
  proposeInheritance: tenantProcedure
    .input(z.object({ sourceType: z.enum(["processo_licitatorio", "contratacao_direta"]), sourceId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      return proposeContractInheritance({ organizationId: orgId, sourceType: input.sourceType, sourceId: input.sourceId, correlationId: ctx.correlationId });
    }),

  createManual: orgRoleProcedure("operator").use(requireModuleLicense("contratos"))
    .input(z.object({
      // Gerada uma vez pelo cliente (ex.: crypto.randomUUID()) e reenviada em retries da
      // MESMA tentativa de submissão — nunca o número do contrato (ver revisão arquitetural:
      // idempotência do comando é separada da unicidade institucional do contrato).
      idempotencyKey: z.string().min(1),
      contractNumber: z.string().min(1),
      contractor: z.string().optional(),
      object: z.string().optional(),
      value: z.number().nonnegative().optional(),
      term: z.string().optional(),
      manager: z.string().optional(),
      inspector: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const userId = ctx.user.id;
      const { idempotencyKey, ...fields } = input;
      const payloadHash = createHash("sha256").update(JSON.stringify(fields)).digest("hex");

      const idem = await checkIdempotency(idempotencyKey, userId, orgId, "contractWorkspace.createManual", payloadHash);
      if (idem.status === "completed") {
        if (idem.payloadMismatch) {
          throw new TRPCError({ code: "CONFLICT", message: "Esta idempotencyKey já foi usada com dados diferentes." });
        }
        return idem.response as { workspace: Awaited<ReturnType<typeof createManualContract>> }; // replay seguro — mesmo resultado, sem repetir o efeito
      }

      try {
        const workspace = await createManualContract({ organizationId: orgId, ...fields, createdBy: userId, correlationId: ctx.correlationId });
        const result = { workspace };
        await saveIdempotencyResult(idempotencyKey, userId, orgId, result);
        return result;
      } catch (error) {
        await failIdempotencyKey(idempotencyKey, userId, orgId); // permite retry — não fica "processing" preso
        if (error instanceof ManualContractConflictError) {
          // O projeto não tem errorFormatter customizado (cause não chega ao cliente) —
          // o id do contrato existente vai embutido na mensagem, em formato parseável
          // pelo frontend, para oferecer "abrir o contrato existente".
          throw new TRPCError({ code: "CONFLICT", message: `${error.message} (id: ${error.existingId})` });
        }
        throw error;
      }
    }),

  /**
   * Contrato VIGENTE de processo anterior (legado): registro por DECLARAÇÃO do usuário autenticado, sem recriar etapas
   * anteriores. Pede só o necessário para acompanhar e emitir instrumentos (número, contratado, objeto, vigência). Piso
   * `manager` (o registro nasce vigente). Não altera contratos existentes; não é ativação de minuta.
   */
  registerInForceContract: institutionalProcedure("manager")
    .input(z.object({
      idempotencyKey: z.string().min(1),
      contractNumber: z.string().trim().min(1),
      contractor: z.string().trim().min(1),
      // Objeto opcional SOMENTE quando o contrato parte de um registro de processo anterior (o objeto vem do registro).
      object: z.string().trim().min(1).optional(),
      term: z.string().trim().min(1),
      value: z.number().nonnegative().optional(),
      manager: z.string().optional(),
      inspector: z.string().optional(),
      endDate: z.string().refine(validLocalDate, "Término da vigência inválido.").optional(),
      sourceReference: z.string().max(200).optional(),
      /** Registro operacional (processo/contratação legados ou contrato externo) de que o contrato parte — reaproveita os dados. */
      legacyRecordId: z.string().min(1).max(20).optional(),
      /** Aditivos já formalizados fora do sistema (histórico DECLARADO; continua a numeração). */
      priorAmendments: z.array(z.object({
        type: z.enum(PRIOR_AMENDMENT_TYPES), description: z.string().max(500).optional(), newTerm: z.string().max(200).optional(),
        newValue: z.number().nonnegative().optional(), signedOn: z.string().refine(validLocalDate, "Data de assinatura inválida.").optional(),
        reference: z.string().max(200).optional(),
      })).max(MAX_PRIOR_AMENDMENTS).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const userId = ctx.user.id;
      const { idempotencyKey, ...fields } = input;
      const payloadHash = createHash("sha256").update(JSON.stringify(fields)).digest("hex");
      const idem = await checkIdempotency(idempotencyKey, userId, orgId, "contractWorkspace.registerInForceContract", payloadHash);
      if (idem.status === "completed") {
        if (idem.payloadMismatch) throw new TRPCError({ code: "CONFLICT", message: "Esta idempotencyKey já foi usada com dados diferentes." });
        return idem.response as Awaited<ReturnType<typeof registerInForceLegacyContract>>;
      }
      try {
        const result = await registerInForceLegacyContract({ organizationId: orgId, ...fields, createdBy: userId, correlationId: ctx.correlationId });
        await saveIdempotencyResult(idempotencyKey, userId, orgId, result);
        return result;
      } catch (error) {
        await failIdempotencyKey(idempotencyKey, userId, orgId);
        throw error;
      }
    }),

  importExternalContract: orgRoleProcedure("operator")
    .input(z.object({ source: z.enum(["pdf", "docx"]), rawText: z.string().min(1), contractNumber: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const result = await importExternalContract({ organizationId: orgId, source: input.source, rawText: input.rawText, contractNumber: input.contractNumber, createdBy: ctx.user.id, correlationId: ctx.correlationId });
      return result;
    }),

  loadContract: tenantProcedure
    .input(z.object({ contractId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const workspace = await getContractWorkspace(input.contractId, orgId);
      if (!workspace) return { workspace: null, documents: [], addenda: [], apostilles: [], occurrences: [], timeline: [], expiration: null };
      const [documents, addenda, apostilles, occurrences, timeline, expirationDate] = await Promise.all([
        listContractWsDocuments(input.contractId, orgId),
        listContractAddenda(input.contractId, orgId),
        listContractApostilles(input.contractId, orgId),
        listContractOccurrences(input.contractId, orgId),
        listProcessTimeline(input.contractId, orgId),
        getCurrentExpirationDate(orgId, "contrato", input.contractId), // vigência acompanhada (derivada dos eventos do Centro de Operações)
      ]);
      // M8 — nome do ator na linha do tempo (o ledger guarda "user:<id>"; append-only, não é reescrito): resolvido só entre
      // membros DESTA organização; sem membro ⇒ sem nome (a tela mostra "Usuário nº …").
      const actorIds = timeline.map((ev) => /^(?:user:)?(\d+)$/.exec(String(ev.actor ?? ""))?.[1]).filter((v): v is string => !!v).map(Number);
      const names = await getOrganizationMemberNames(orgId, actorIds).catch(() => new Map<number, string>());
      const namedTimeline = timeline.map((ev) => {
        const id = /^(?:user:)?(\d+)$/.exec(String(ev.actor ?? ""))?.[1];
        return { ...ev, actorName: id ? names.get(Number(id)) ?? null : null };
      });
      return { workspace, documents, addenda, apostilles, occurrences, timeline: namedTimeline, expiration: expirationDate ? { endDate: expirationDate, source: "centro_operacoes" as const } : null,
        // C4 — elegibilidade derivada da MESMA guarda do backend (só apresentação; o serviço continua recusando o inelegível).
        instrumentEligibility: instrumentEligibility(workspace.status),
        // HOM-CT-EXT-01 — elegibilidade da minuta do termo de extinção, derivada da MESMA guarda do serviço (só apresentação).
        extinctionTermEligibility: extinctionTermEligibility(workspace.status) };
    }),

  listContracts: tenantProcedure
    .input(z.object({ limit: z.number().min(1).max(100).optional() }).optional())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const contracts = await listContractWorkspaces(orgId, input?.limit ?? 50);
      return { contracts, total: contracts.length };
    }),

  listImported: tenantProcedure
    .input(z.object({ limit: z.number().min(1).max(100).optional() }).optional())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const contracts = await listImportedContractWorkspaces(orgId, input?.limit ?? 50);
      return { contracts, total: contracts.length };
    }),

  updateContract: orgRoleProcedure("operator")
    .input(z.object({
      contractId: z.string().min(1),
      contractor: z.string().optional(), object: z.string().optional(), value: z.number().optional(),
      term: z.string().optional(), manager: z.string().optional(), inspector: z.string().optional(),
      contractNumber: z.string().optional(), status: z.enum(CONTRACT_STATUSES).optional(),
      // SEM-023 — CAS: a revisão (`workspace.updatedAt` de loadContract) que o cliente carregou. OBRIGATÓRIA:
      // sem ela não há como provar que o save não sobrescreve uma edição concorrente.
      expectedUpdatedAt: z.string().datetime(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await assertNoGenericContractActivation(input, orgId, ctx); // NEW-022 — minuta → vigente só por ação governada (antes de qualquer escrita)
      const ws = await requireContract(input.contractId, orgId);
      const { contractId: _contractId, status, ...fields } = input; // lint-only (pré-existente): contractId já usado acima
      const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));

      // SEM-023 — recusas ANTES de qualquer escrita: revisão divergente; campo econômico ou gestor/fiscal
      // alterado fora da minuta (a troca pós-formalização de gestor/fiscal exige ação própria — dívida registrada).
      let updated: ContractWorkspace;
      try {
        assertExpectedContractRevision(ws, input.expectedUpdatedAt);
        updated = updateContractFields(ws, patch);
      } catch (e) { mapContractEditError(e); }
      if (status && status !== ws.status) {
        assertOrgRoleAtLeast(ctx, "manager", "contractWorkspace.updateContract#status"); // NEW-006 — mudança de status: piso manager, antes de qualquer escrita
        // SECURITY-02 — rescindir/encerrar/arquivar é ato institucional: exige membership REAL (não a projeção do admin de plataforma).
        await requireInstitutionalAuthority({
          userId: ctx.user.id, organizationId: ctx.organizationId!, minRole: "manager",
          operation: "contractWorkspace.updateContract#status", correlationId: ctx.correlationId,
        });
        try { updated = transitionContractStatus(updated, status as ContractStatus); }
        catch (e) { throw new TRPCError({ code: "BAD_REQUEST", message: e instanceof Error ? e.message : "Transição inválida.", cause: e }); }
      }
      const workspace = await saveGovernedContractEdit({
        before: ws, after: updated, expectedUpdatedAt: input.expectedUpdatedAt, actorUserId: ctx.user.id, correlationId: ctx.correlationId,
      }).catch(mapContractEditError);
      return { workspace };
    }),

  /**
   * HOM-MODEL-JOURNEY-01 — minuta do CONTRATO pelo modelo institucional da NATUREZA declarada no processo de origem (bens, serviços,
   * obras/engenharia), com este contrato como sujeito pinado. Somente leitura; a composição usa a rota comum (sem IA obrigatória; trechos de
   * IA do modelo ficam como pendência). Avulso/sem natureza/sem vínculo ⇒ condição explícita; a geração atual continua. Contrato de origem Direta: compõe sobre o workspace da Direta (DIRECT-CONTRACT-MODEL-ADOPTION-01).
   */
  templateComposition: tenantProcedure
    .input(z.object({ contractId: z.string().min(1), kind: z.enum(["contrato", "rescisao"]).optional() }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return getContractBoundComposition({ organizationId: orgId, contractId: input.contractId, actorUserId: ctx.user!.id, correlationId: ctx.correlationId ?? "", kind: input.kind });
    }),

  generateDocuments: orgRoleProcedure("operator")
    // R7 / PR-17 (SEM-024): aditivo/apostilamento exigem `refId` do instrumento registrado (termo a partir dele).
    .input(z.object({ contractId: z.string().min(1), kind: z.enum(DOC_KINDS), refId: z.string().min(1).optional() }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return generateContractDocument({ organizationId: orgId, contractId: input.contractId, kind: input.kind, refId: input.refId, actorUserId: ctx.user.id, correlationId: ctx.correlationId });
    }),

  createAddendum: institutionalProcedure("manager") // piso TÉCNICO de RBAC — não é a autoridade legalmente competente (competência: PR-07/PR-18/PR-20)
    // SEM084-B — chave de idempotência OBRIGATÓRIA (uma por tentativa lógica): repetir o comando converge para o MESMO aditivo.
    .input(z.object({
      contractId: z.string().min(1), addendumType: z.enum(ADDENDUM_TYPES), justification: z.string().min(1), newValue: z.number().optional(), newTerm: z.string().optional(),
      /** Novo término PROPOSTO (AAAA-MM-DD) — só aditivo de prazo; entra no termo; vencimento/alertas mudam SÓ na formalização (D-2). */
      newEndDate: z.string().refine(validLocalDate, "Término da vigência inválido.").optional(),
      requestOrigin: z.enum(ADDENDUM_ORIGINS).optional(), idempotencyKey: z.string().trim().min(8).max(128),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return createAddendum({ organizationId: orgId, contractId: input.contractId, addendumType: input.addendumType, justification: input.justification, newValue: input.newValue, newTerm: input.newTerm, newEndDate: input.newEndDate, requestOrigin: input.requestOrigin, actorUserId: ctx.user.id, correlationId: ctx.correlationId, idempotencyKey: input.idempotencyKey })
        .catch(mapInstrumentStatusError);
    }),

  /**
   * CONTRACTUAL-CLOSURE-01 (Frente C) — adota a minuta EXATA composta por modelo institucional (pin: rascunho + hash) como nova versão do
   * termo deste aditivo, após a revalidação canônica STRICT da emissão. Não formaliza, não assina e não aprova: a formalização continua em
   * `formalizeAddendum`, sobre a versão vigente do termo.
   */
  adoptComposedAddendumTerm: institutionalProcedure("manager")
    .input(z.object({
      contractId: z.string().min(1).max(20), addendumId: z.string().min(1).max(20),
      generatedDocumentId: z.string().min(1).max(64), contentHash: z.string().regex(/^[0-9a-f]{64}$/),
      idempotencyKey: z.string().trim().min(8).max(128),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return adoptComposedAddendumTerm({
        organizationId: orgId, contractId: input.contractId, addendumId: input.addendumId, generatedDocumentId: input.generatedDocumentId,
        contentHash: input.contentHash, actorUserId: ctx.user.id, correlationId: ctx.correlationId, idempotencyKey: input.idempotencyKey,
      });
    }),

  /** INTEGRATION-FINAL-02 — minuta composta do contrato (ou do termo de extinção) × versão vigente do termo. Somente leitura, escopo do órgão. */
  contractComposedTerm: tenantProcedure
    .input(z.object({ contractId: z.string().min(1).max(20), kind: z.enum(["contrato", "rescisao"]) }).strict())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return getContractComposedTerm({ organizationId: orgId, contractId: input.contractId, kind: input.kind });
    }),

  /**
   * INTEGRATION-FINAL-02 — adota a minuta EXATA do CONTRATO composta por modelo (natureza do processo de origem; pin rascunho + hash) como
   * nova versão do termo do contrato — a MESMA linhagem que a formalização pina e o parecer interno examina. Não ativa, não assina, não aprova.
   */
  adoptComposedContractTerm: institutionalProcedure("manager")
    .input(z.object({
      contractId: z.string().min(1).max(20), generatedDocumentId: z.string().min(1).max(64), contentHash: z.string().regex(/^[0-9a-f]{64}$/),
      idempotencyKey: z.string().trim().min(8).max(128),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return adoptComposedContractTerm({
        organizationId: orgId, contractId: input.contractId, generatedDocumentId: input.generatedDocumentId, contentHash: input.contentHash,
        actorUserId: ctx.user.id, correlationId: ctx.correlationId, idempotencyKey: input.idempotencyKey,
      });
    }),

  /** INTEGRATION-FINAL-02 — adota o TERMO DE EXTINÇÃO composto por modelo (pin rascunho + hash). O ATO de extinção segue em `extinguishContract`. */
  adoptComposedExtinctionTerm: institutionalProcedure("manager")
    .input(z.object({
      contractId: z.string().min(1).max(20), generatedDocumentId: z.string().min(1).max(64), contentHash: z.string().regex(/^[0-9a-f]{64}$/),
      idempotencyKey: z.string().trim().min(8).max(128),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return adoptComposedExtinctionTerm({
        organizationId: orgId, contractId: input.contractId, generatedDocumentId: input.generatedDocumentId, contentHash: input.contentHash,
        actorUserId: ctx.user.id, correlationId: ctx.correlationId, idempotencyKey: input.idempotencyKey,
      });
    }),

  /** ADOPTION-FAST-01 — minuta composta do APOSTILAMENTO exato × versão vigente do termo. Somente leitura, escopo do órgão e do contrato. */
  apostilleComposedTerm: tenantProcedure
    .input(z.object({ contractId: z.string().min(1).max(20), apostilleId: z.string().min(1).max(20) }).strict())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return getApostilleComposedTerm({ organizationId: orgId, contractId: input.contractId, apostilleId: input.apostilleId });
    }),

  /**
   * ADOPTION-FAST-01 — adota a minuta EXATA do apostilamento composta por modelo (pin rascunho + hash) como nova versão do termo do
   * apostilamento (linhagem do instrumento). Não formaliza (`formalizeApostille`), não assina e não aprova.
   */
  adoptComposedApostilleTerm: institutionalProcedure("manager")
    .input(z.object({
      contractId: z.string().min(1).max(20), apostilleId: z.string().min(1).max(20),
      generatedDocumentId: z.string().min(1).max(64), contentHash: z.string().regex(/^[0-9a-f]{64}$/),
      idempotencyKey: z.string().trim().min(8).max(128),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return adoptComposedApostilleTerm({
        organizationId: orgId, contractId: input.contractId, apostilleId: input.apostilleId, generatedDocumentId: input.generatedDocumentId,
        contentHash: input.contentHash, actorUserId: ctx.user.id, correlationId: ctx.correlationId, idempotencyKey: input.idempotencyKey,
      });
    }),

  /**
   * PROMPT 08 / D-2 — registra a FORMALIZAÇÃO do aditivo (termo assinado fora do sistema) e aplica os efeitos UMA vez.
   * Piso TÉCNICO manager com membership REAL (não é a autoridade legalmente competente — PR-07/PR-18/PR-20); a formalização
   * exige data de assinatura, referência do instrumento assinado, termo gerado e, quando exigido, parecer governado.
   */
  formalizeAddendum: institutionalProcedure("manager")
    .input(z.object({
      contractId: z.string().min(1), addendumId: z.string().min(1),
      signedOn: z.string().refine(validLocalDate, "Data de assinatura inválida."),
      formalizationReference: z.string().trim().min(3).max(300),
      legalOpinionRequestId: z.string().trim().max(20).optional(),
      // PROMPT 09 — parecer com ressalvas: registro de como foram atendidas (declaração de quem formaliza).
      reservationsAddressed: z.string().trim().max(1000).optional(),
      // PROMPT 09 — confirmação explícita quando o término proposto é ANTERIOR ao vencimento vigente (redução de prazo).
      termReductionConfirmed: z.boolean().optional(),
      idempotencyKey: z.string().trim().min(8).max(128),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return formalizeAddendum({
        organizationId: orgId, contractId: input.contractId, addendumId: input.addendumId, signedOn: input.signedOn,
        formalizationReference: input.formalizationReference, legalOpinionRequestId: input.legalOpinionRequestId,
        reservationsAddressed: input.reservationsAddressed, termReductionConfirmed: input.termReductionConfirmed,
        actorUserId: ctx.user.id, correlationId: ctx.correlationId, idempotencyKey: input.idempotencyKey,
      }).catch(mapInstrumentStatusError);
    }),

  createApostille: institutionalProcedure("manager") // piso TÉCNICO de RBAC — não é a autoridade legalmente competente (competência: PR-07/PR-18/PR-20)
    .input(z.object({
      contractId: z.string().min(1), kind: z.enum(APOSTILLE_KINDS), description: z.string().optional(), newValue: z.number().optional(),
      // SEM-062 — `gestor` exige `newManager`; `fiscal` exige `newInspector` (o instrumento APLICA a designação ao contrato).
      newManager: z.string().optional(), newInspector: z.string().optional(),
      // SEM-062 — revisão do contrato que o cliente viu (opcional): divergente ⇒ CONFLICT, nada gravado.
      expectedUpdatedAt: z.string().datetime().optional(),
      // SEM084-B — chave de idempotência OBRIGATÓRIA (uma por tentativa lógica).
      idempotencyKey: z.string().trim().min(8).max(128),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      const apostille = await createApostille({ organizationId: orgId, contractId: input.contractId, kind: input.kind, description: input.description, newValue: input.newValue, newManager: input.newManager, newInspector: input.newInspector, expectedUpdatedAt: input.expectedUpdatedAt, actorUserId: ctx.user.id, correlationId: ctx.correlationId, idempotencyKey: input.idempotencyKey })
        .catch(mapInstrumentStatusError);
      return { apostille };
    }),

  registerOccurrence: orgRoleProcedure("operator")
    .input(z.object({ contractId: z.string().min(1), description: z.string().min(1), occurredOn: z.string().optional(), attachments: z.array(z.string()).optional(), notes: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      const occurrence = await registerOccurrence({ organizationId: orgId, contractId: input.contractId, description: input.description, occurredOn: input.occurredOn, attachments: input.attachments, notes: input.notes, correlationId: ctx.correlationId });
      return { occurrence };
    }),

  requestLegalOpinion: orgRoleProcedure("operator").use(requireModuleLicense("parecer_juridico"))
    .input(z.object({
      contractId: z.string().min(1), requestType: z.enum(OPINION_TYPES).optional(),
      documents: z.array(z.object({ documentId: z.string(), title: z.string().optional(), version: z.number().optional() })).optional(),
      // PROMPT 09 — parecer sobre UM aditivo: o servidor vincula o aditivo e a versão vigente do termo (documents ignorado).
      // OPERATIONAL-STABILIZATION-01 — sem aditivo e com minuta do contrato: o servidor vincula a versão vigente da minuta (id + versão + hash;
      // documents ignorado). `documents` só vale para contrato sem minuta (pedido no nível do processo; nunca satisfaz a formalização).
      addendumId: z.string().min(1).max(20).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      const { requestId } = await requestContractLegalOpinion({ organizationId: orgId, contractId: input.contractId, requestType: input.requestType ?? "LEGAL_OPINION_INITIAL", requestedBy: ctx.user.id, documents: input.addendumId ? undefined : input.documents, addendumId: input.addendumId, correlationId: ctx.correlationId });
      return { requestId, status: "aguardando_parecer" as const };
    }),

  /**
   * CONTRACTUAL-READINESS-01 (Frente D) — leitura da minuta composta EXATA do aditivo (id + hash + revisão do modelo), das pendências da MESMA
   * revalidação da emissão e da versão VIGENTE do termo (base da formalização e do parecer correspondente). Sem efeitos.
   */
  addendumComposedTerm: tenantProcedure
    .input(z.object({ contractId: z.string().min(1).max(20), addendumId: z.string().min(1).max(20) }).strict())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return getAddendumComposedTerm({ organizationId: orgId, contractId: input.contractId, addendumId: input.addendumId });
    }),

  /**
   * CONTRACTUAL-READINESS-01 (complemento) — dados a registrar para UM termo (aditivo OU apostilamento): campos próprios do termo e do
   * contrato do MESMO modelo que a composição usa, valores e revisão (CAS) dos registros governados, minuta e pendências. Sem efeitos; a
   * escrita segue em `institutionalTemplates.governed.recordInstrumentFields` / `recordContractFields`.
   */
  instrumentFieldsState: tenantProcedure
    .input(z.object({ contractId: z.string().min(1).max(20), addendumId: z.string().min(1).max(20).optional(), apostilleId: z.string().min(1).max(20).optional() }).strict()
      .refine((v) => !v.addendumId !== !v.apostilleId, { message: "informe o termo aditivo OU o apostilamento exato (exatamente um)" }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return getInstrumentFieldsState({ organizationId: orgId, ...input });
    }),

  /**
   * LG-OVERNIGHT-C3-FAST-DOMAINS-01 — dados do CONTRATO pedidos pelo modelo da minuta/extinção, com o que já está registrado no sistema e a origem.
   * Só leitura; a escrita segue em `institutionalTemplates.governed.recordContractFields` / `recordContractMinuteFields` / `recordContractExtinctionFields`.
   */
  contractFieldsState: tenantProcedure
    .input(z.object({ contractId: z.string().min(1).max(20), kind: z.enum(["contrato", "rescisao"]) }).strict())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return getContractFieldsState({ organizationId: orgId, ...input });
    }),

  listAddendumLegalOpinions: tenantProcedure
    .input(z.object({ contractId: z.string().min(1), addendumId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return listAddendumLegalOpinions({ organizationId: orgId, contractId: input.contractId, addendumId: input.addendumId });
    }),

  /**
   * PROMPT 16 / LICIGOV-MODULAR — REGISTRO de parecer jurídico EXTERNO (arquivo ou referência) ou dispensa fundamentada para UM aditivo,
   * declarado sobre a versão VIGENTE do termo. Registro de ato externo (ledger append-only, CAS, idempotência): não é parecer do sistema.
   * Membership REAL; dispensa ⇒ piso manager. A formalização continua manager+ e aplica as mesmas regras de conclusão do parecer interno.
   */
  recordAddendumExternalLegalOpinion: institutionalProcedure("operator")
    .input(z.object({
      contractId: z.string().min(1), addendumId: z.string().min(1).max(20),
      outcome: z.enum(EXTERNAL_LEGAL_OUTCOMES), reference: z.string().max(500), authorName: z.string().max(255),
      authorRole: z.string().max(255).optional(), actDate: z.string().max(10), conclusion: z.enum(EXTERNAL_LEGAL_CONCLUSIONS).optional(),
      notes: z.string().max(4000).optional(),
      file: z.object({
        fileName: z.string().min(1).max(255).regex(/^[^\\/]+$/, "Nome de arquivo inválido"),
        fileBase64: z.string().min(1).max(MAX_EXT_OPINION_BASE64), mimeType: z.string().min(1).max(120),
      }).optional(),
      expectedRevision: z.number().int().min(0), idempotencyKey: z.string().trim().min(8).max(128),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      if (input.outcome === "analise_dispensada") assertInstitutionalRoleAtLeast(ctx, "manager", "contractWorkspace.recordAddendumExternalLegalOpinion:dispensa");
      return recordAddendumExternalLegalOpinion({
        organizationId: orgId, contractId: input.contractId, addendumId: input.addendumId, outcome: input.outcome, reference: input.reference,
        authorName: input.authorName, authorRole: input.authorRole ?? null, actDate: input.actDate, conclusion: input.conclusion ?? null, notes: input.notes ?? null,
        file: input.file ? { fileName: input.file.fileName, mimeType: input.file.mimeType, content: Buffer.from(input.file.fileBase64, "base64") } : null,
        recordedByUserId: ctx.user.id, expectedRevision: input.expectedRevision, idempotencyKey: input.idempotencyKey, correlationId: ctx.correlationId,
      });
    }),

  getAddendumExternalLegalOpinion: tenantProcedure
    .input(z.object({ contractId: z.string().min(1), addendumId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return getAddendumExternalLegalOpinion({ organizationId: orgId, contractId: input.contractId, addendumId: input.addendumId });
    }),

  getAddendumExternalLegalOpinionDownload: tenantProcedure
    .input(z.object({ contractId: z.string().min(1), addendumId: z.string().min(1), decisionId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return getAddendumExternalLegalOpinionDownload({ organizationId: orgId, contractId: input.contractId, addendumId: input.addendumId, decisionId: input.decisionId });
    }),

  // ─── CONTRACTUAL-OPERATIONAL-FINAL-01 — ciclo de vida governado (ACT-D01..D13) ─────────────────────────────────────────
  /** Estado de formalização, controle jurídico, divulgação, eficácia (indicador) e extinção do contrato. Leitura sem efeitos. */
  contractLifecycleState: tenantProcedure
    .input(z.object({ contractId: z.string().min(1).max(20) }).strict())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return getContractLifecycleState({ organizationId: orgId, contractId: input.contractId });
    }),

  /** Parecer jurídico externo ou dispensa fundamentada SOBRE A VERSÃO EXATA da minuta do contrato (vínculo gravado; a minuta não é alterada). */
  recordContractExternalLegalOpinion: institutionalProcedure("operator")
    .input(z.object({
      contractId: z.string().min(1).max(20),
      outcome: z.enum(EXTERNAL_LEGAL_OUTCOMES), reference: z.string().max(500), authorName: z.string().max(255),
      authorRole: z.string().max(255).optional(), actDate: z.string().max(10), conclusion: z.enum(EXTERNAL_LEGAL_CONCLUSIONS).optional(),
      notes: z.string().max(4000).optional(),
      file: z.object({
        fileName: z.string().min(1).max(255).regex(/^[^\\/]+$/, "Nome de arquivo inválido"),
        fileBase64: z.string().min(1).max(MAX_EXT_OPINION_BASE64), mimeType: z.string().min(1).max(120),
      }).optional(),
      expectedRevision: z.number().int().min(0), idempotencyKey: z.string().trim().min(8).max(128),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      if (input.outcome === "analise_dispensada") assertInstitutionalRoleAtLeast(ctx, "manager", "contractWorkspace.recordContractExternalLegalOpinion:dispensa");
      return recordContractExternalLegalOpinion({
        organizationId: orgId, contractId: input.contractId, outcome: input.outcome, reference: input.reference,
        authorName: input.authorName, authorRole: input.authorRole ?? null, actDate: input.actDate, conclusion: input.conclusion ?? null, notes: input.notes ?? null,
        file: input.file ? { fileName: input.file.fileName, mimeType: input.file.mimeType, content: Buffer.from(input.file.fileBase64, "base64") } : null,
        recordedByUserId: ctx.user.id, expectedRevision: input.expectedRevision, idempotencyKey: input.idempotencyKey, correlationId: ctx.correlationId,
      });
    }),

  getContractExternalLegalOpinionDownload: tenantProcedure
    .input(z.object({ contractId: z.string().min(1).max(20), decisionId: z.string().min(1).max(40) }).strict())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return getContractExternalLegalOpinionDownload({ organizationId: orgId, contractId: input.contractId, decisionId: input.decisionId });
    }),

  /**
   * Formalização (contrato gerado no sistema: versão exata + assinatura externa + controle jurídico da versão) ou ingresso de contrato EXTERNO
   * (instrumento e controle jurídico declarados): minuta → vigente. Não assina, não publica, não declara eficácia. Piso manager + vínculo real.
   */
  activateContract: institutionalProcedure("manager")
    .input(z.object({
      contractId: z.string().min(1).max(20), expectedUpdatedAt: z.string().max(40).optional(), mode: z.enum(["interno", "externo"]),
      authorityName: z.string().max(160), authorityRole: z.string().max(160),
      signature: z.object({ signedOn: z.string().max(10), signedInstrumentReference: z.string().max(300), signatories: z.array(SIGNATORY).max(12), signedFileSha256: z.string().max(64).optional() }).strict(),
      termPin: z.object({ documentId: z.string().min(1).max(40), version: z.number().int().min(1), contentHash: z.string().regex(/^[0-9a-f]{64}$/i) }).strict().optional(),
      legalControl: z.object({ legalOpinionRequestId: z.string().min(1).max(40).optional(), reservationsAddressed: z.string().max(1000).optional() }).strict().optional(),
      externalInstrument: z.object({ documentReference: z.string().max(300), source: z.string().max(300) }).strict().optional(),
      declaredLegalControl: z.object({
        kind: z.enum(["parecer", "dispensa"]), reference: z.string().max(300), authorName: z.string().max(160), authorRole: z.string().max(160),
        actDate: z.string().max(10), basis: z.string().max(1000).optional(),
      }).strict().optional(),
      endDate: z.string().max(10).optional(),
      /** Confirma a formalização quando os dados do contrato mudaram depois da minuta conferida (a divergência fica registrada no ato). */
      termDivergenceConfirmed: z.boolean().optional(),
      notes: z.string().max(1000).optional(), idempotencyKey: z.string().trim().min(8).max(128),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return activateContract({ ...input, organizationId: orgId, actorUserId: ctx.user.id, correlationId: ctx.correlationId });
    }),

  /** Divulgação no PNCP (art. 94) ou urgência (§ 1º) — registro de ato externo; o sistema não publica. */
  registerContractPublication: institutionalProcedure("manager")
    .input(z.object({
      contractId: z.string().min(1).max(20), authorityName: z.string().max(160), authorityRole: z.string().max(160),
      publication: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("pncp"), reference: z.string().max(300), publishedOn: z.string().max(10) }).strict(),
        z.object({ kind: z.literal("urgencia"), basis: z.string().max(1000) }).strict(),
      ]),
      expectedRevision: z.number().int().min(0), idempotencyKey: z.string().trim().min(8).max(128),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return registerContractPublication({ ...input, organizationId: orgId, actorUserId: ctx.user.id, correlationId: ctx.correlationId });
    }),

  /** Extinção por hipótese suportada (arts. 137 a 139): o sistema registra o ato da autoridade; não decide, não indeniza, não paga. */
  extinguishContract: institutionalProcedure("manager")
    .input(z.object({
      contractId: z.string().min(1).max(20),
      extinction: z.object({
        hypothesis: z.enum(["conclusao_objeto", "termino_vigencia", "extincao_unilateral", "extincao_consensual", "extincao_judicial_arbitral"]),
        effectiveOn: z.string().max(10), reason: z.string().max(2000), authorityName: z.string().max(160), authorityRole: z.string().max(160),
        references: z.object({
          authorizationReference: z.string().max(500).optional(), dueProcessReference: z.string().max(500).optional(), agreementReference: z.string().max(500).optional(),
          decisionReference: z.string().max(500).optional(), completionReference: z.string().max(500).optional(), legalBasis: z.string().max(500).optional(),
        }).strict(),
      }).strict(),
      /** INTEGRATION-FINAL-02 — opcional: termo de extinção conferido (versão vigente + hash). */
      termPin: z.object({ documentId: z.string().min(1).max(64), version: z.number().int().positive(), contentHash: z.string().regex(/^[0-9a-fA-F]{64}$/) }).strict().optional(),
      idempotencyKey: z.string().trim().min(8).max(128),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return extinguishContract({ ...input, organizationId: orgId, actorUserId: ctx.user.id, correlationId: ctx.correlationId });
    }),

  /** Formalização do apostilamento (art. 136) sobre a versão exata do seu termo. */
  formalizeApostille: institutionalProcedure("manager")
    .input(z.object({
      contractId: z.string().min(1).max(20), apostilleId: z.string().min(1).max(20), signedOn: z.string().max(10), actReference: z.string().max(300),
      authorityName: z.string().max(160), authorityRole: z.string().max(160),
      termPin: z.object({ documentId: z.string().min(1).max(40), version: z.number().int().min(1), contentHash: z.string().regex(/^[0-9a-f]{64}$/i) }).strict(),
      idempotencyKey: z.string().trim().min(8).max(128),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      await requireContract(input.contractId, orgId);
      return formalizeApostille({ ...input, organizationId: orgId, actorUserId: ctx.user.id, correlationId: ctx.correlationId });
    }),

  getLegalOpinion: tenantProcedure
    .input(z.object({ requestId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      return getContractLegalOpinion(input.requestId, orgId);
    }),
});
