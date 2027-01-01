/**
 * Institutional Templates — serviço de COMPOSIÇÃO e EMISSÃO governadas (Lane B).
 *
 * Fluxo (o Template Composer é uma ETAPA governada da geração; o domínio continua sendo a verdade):
 *   dados canônicos do domínio → revisão EXATA do template (binding com pin) → composição determinística
 *   → narrativas de IA supervisionadas (só em aiSlot, já produzidas) → M1 → revisão/edição humana
 *   → revalidação canônica → M2 → promoção/emissão oficial.
 *
 *  - O `documentEngineService` continua o ÚNICO ponto de geração oficial: a versão `gerado` do texto composto é
 *    criada por `generateOfficialDocument`, na MESMA transação que grava o rascunho e o M1.
 *  - Toda leitura (binding, revisão, fontes canônicas, referências oficiais, IA) acontece FORA da transação; a
 *    transação (com o retry de deadlock do SEM-084, que a repete INTEIRA) só escreve. Ids determinísticos ⇒ repetir
 *    a transação ou o comando não duplica efeito semântico.
 *  - A emissão usa `promoteOfficialDocument` (C.4B.1): este módulo fornece o hook que revalida antes da transação e
 *    grava o M2 dentro dela. `SOURCE_CHANGED` bloqueia a emissão; nada é regenerado nem mutado automaticamente.
 *  - Fail-closed: organização não habilitada, ports sem backing ou qualquer inconsistência ⇒ erro, sem fallback.
 * Sem publicação externa (PNCP/BLL/Diário), sem router e sem feature flag.
 */
import { changedExcerpts } from "../../domain/documentCurrency";
import { supersededConferences } from "../authoring/proposalConferenceService";
import { CNPJ_GUIDANCE, IDENTITY_SETTINGS_PLACE, WEBSITE_GUIDANCE } from "@shared/institutionalIdentityRules";
import { assertDirectInstructionWritableTx } from "../directInstructionGuard";
import type { ProcurementExecutor } from "../../db/procurement";
import type { ContractingSubjectKind } from "../../domain/contractingSubject";
import type { DocumentSubjectPins } from "./adapters/canonicalSources";
import { TRPCError } from "@trpc/server";
import { getDb } from "../../db/connection";
import type { DocumentBusinessDomain, OfficialDocumentType } from "../../domain/officialDocument";
import {
  findAnyVariable, isAstV2, isCatalogV2, referencedVariablesAny, templateRequirementsAny, type AnyVariableCatalog,
} from "../../domain/institutionalTemplates/astVersions";
import { DEFINITION_DOCUMENT_KINDS, type DefinitionDocumentKind } from "../../domain/institutionalTemplates/definitionDocument";
import { docRefActivation, docRefGuardVariables, type DocRefActivationMap } from "../../domain/institutionalTemplates/docRefActivation";
import { conditionVariables } from "../../domain/institutionalTemplates/conditionalDsl2";
import { hasManifestSubjects, type ManifestSubjectPins } from "../../domain/institutionalTemplates/manifest";
import type { ModelRules } from "../../domain/institutionalTemplates/modelRules";
import { getModelRulesForCatalog } from "./modelPackages";
import { OBJECT_NATURE_MISMATCH, OBJECT_NATURE_NOT_CONFIRMED, decideNatureScope, natureScopeOf } from "../../domain/institutionalTemplates/objectNature";
import { readGovernedObjectNature } from "./objectNatureSource";
import { resolveCurrentTemplateBinding, resolveTemplateBinding, type BindingScope } from "../../domain/institutionalTemplates/binding";
import {
  composeTemplate,
  type AiNarrativeOutput, type ComposedDocument, type DraftGaps, type ComposeResult, type TemplateComposeRequest,
  type AppliedDraftFact, type CanonicalSourceSnapshot,
} from "../../domain/institutionalTemplates/composer";
import { manifestRevisionIssues, validateManifest, type GenerationManifest, type IssuanceManifest } from "../../domain/institutionalTemplates/manifest";
import { issuanceDateOf } from "./compositionDate";
import { LATE_BOUND_VARIABLES, bindLifecycleVariables, type LifecycleBinding } from "../../domain/institutionalTemplates/lifecycleLateBound";
import { isCatalogV2 as isCatalogV2Late } from "../../domain/institutionalTemplates/astVersions";
import { buildIssuanceManifest, changedAuthorities, revalidateForIssuance, sourceRefreshRecompositionAllowed, structuralDeviationStatus, type StructuralDeviationKind } from "../../domain/institutionalTemplates/revalidation";
import type { TemplateIdentity, TemplateRevision } from "../../domain/institutionalTemplates/revision";
import type { ProgressiveScope } from "../../domain/institutionalTemplates/progressiveDraft";
import {
  evaluateSlotResolutions, isStandaloneSegment, locateSegment, pendingSlotMark, slotContext, slotPolicy,
  type SlotResolutionRecord, type SlotResolutionType, type SlotState,
} from "../../domain/institutionalTemplates/slotResolution";
import type { OrgId, TemplateDocumentKind } from "../../domain/institutionalTemplates/types";
import { supportsGovernedDraftRecomposition, type VariableSource2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { sha256Hex } from "../../domain/canonicalJson";
import { generateOfficialDocument } from "../documentEngineService";
import { serviceLogger } from "../observabilityService";
import { runTransactionWithDeadlockRetry } from "../transactionDeadlockRetry";
import {
  TEMPLATE_SOURCE_UNAVAILABLE, TemplatePersistenceUnavailableError, TemplateSourceUnavailableError,
  type ClockPort, type RequestedOfficialPin, type RequestedPreliminaryPin, type TemplatePorts, type TemplateTransactionPort, type TemplateTxExecutor,
} from "./ports";
import type { DocRefKind2 } from "../../domain/institutionalTemplates/ast2";
import { PRELIMINARY_REFERENCE_NOT_ISSUABLE, type PreliminaryDocumentPin } from "../../domain/institutionalTemplates/preliminaryReference";
import { BUDGET_ITEMS_DIVERGENT, assessBudgetItemsCoherence } from "../../domain/institutionalTemplates/budgetItemsCoherence";
import { PARTICIPATION_CLAUSE_MISMATCH, participationClauseIssues } from "../../domain/institutionalTemplates/meiExclusivity";
import { SELECTION_ADJUDICATION_CONFLICT, adjudicationCoherenceIssue, assessAdjudicationCoherence } from "../../domain/institutionalTemplates/selectionCoherence";
import { OFFICIAL_AND_PRELIMINARY_PIN } from "./preliminaryReferenceService";

const log = serviceLogger("TemplateCompositionService");

/** Marcas deixadas pelo composer: `[REVISAR: …]` (valor não informado ou narrativa de IA pendente). Documento oficial não as contém. */
const UNRESOLVED_MARKER_RE = /\[REVISAR:[^\]\n]*\]/g;
export function unresolvedMarkers(text: string): string[] {
  return [...text.matchAll(UNRESOLVED_MARKER_RE)].map((m) => m[0]);
}

export const TEMPLATE_COMPOSITION_DISABLED = "TEMPLATE_COMPOSITION_DISABLED";
export const TEMPLATE_NOT_BOUND = "TEMPLATE_NOT_BOUND";
export const TEMPLATE_BINDING_AMBIGUOUS = "TEMPLATE_BINDING_AMBIGUOUS";
export const TEMPLATE_BINDING_INVALID = "TEMPLATE_BINDING_INVALID";
/** O vínculo ativo mudou entre a decisão do chamador e a composição (troca concorrente): falha FECHADA e retentável — nunca compõe com revisão diferente da exibida. */
export const TEMPLATE_BINDING_CHANGED = "TEMPLATE_BINDING_CHANGED";
export const TEMPLATE_COMPOSITION_FAILED = "TEMPLATE_COMPOSITION_FAILED";
export const TEMPLATE_ISSUANCE_BLOCKED = "TEMPLATE_ISSUANCE_BLOCKED";

/** Aviso obrigatório: todo texto composto (e toda narrativa de IA) é revisado e aceito por humano antes da emissão. */
export const TEMPLATE_REVIEW_NOTICE = "Documento composto a partir de modelo institucional: revisão humana obrigatória antes da emissão; narrativas de IA exigem aceite humano explícito.";

/** Tipo documental do template → domínio/tipo do documento oficial (o tipo oficial é informado explicitamente). */
const KIND_TARGETS: Readonly<Record<TemplateDocumentKind, { readonly businessDomain: DocumentBusinessDomain; readonly documentTypes: readonly OfficialDocumentType[] }>> = {
  dfd: { businessDomain: "processo_licitatorio", documentTypes: ["dfd"] },
  etp: { businessDomain: "processo_licitatorio", documentTypes: ["etp"] },
  tr: { businessDomain: "processo_licitatorio", documentTypes: ["tr"] },
  edital: { businessDomain: "processo_licitatorio", documentTypes: ["edital"] },
  parecer: { businessDomain: "parecer_juridico", documentTypes: ["parecer_inicial", "parecer_final"] },
  contrato: { businessDomain: "contratos", documentTypes: ["contrato"] },
  aditivo: { businessDomain: "contratos", documentTypes: ["aditivo"] },
  // DOC-MODELS — cada tipo novo tem tipo oficial PRÓPRIO (nunca "TR renomeado"); a Ata segue com lista vazia (composição recusada:
  // SRP_WITHOUT_ATA_LOCAL_PRACTICE). Contrato/termos/parecer exigem o SUJEITO pinado (contrato/parecer) na composição.
  // DOC-MODELS — pesquisa de preços e projeto básico: tipos oficiais PRÓPRIOS do processo (nunca "TR renomeado").
  pesquisa_precos: { businessDomain: "processo_licitatorio", documentTypes: ["pesquisa_precos"] },
  projeto_basico: { businessDomain: "processo_licitatorio", documentTypes: ["projeto_basico"] },
  // Frente C — instrução da Contratação Direta: tipo oficial PRÓPRIO (nunca "justificativa renomeada"), ancorado no workspace da Direta.
  contr_direta: { businessDomain: "contratacao_direta", documentTypes: ["instrucao_direta"] },
  ata_rp: { businessDomain: "contratos", documentTypes: [] },
  apostilamento: { businessDomain: "contratos", documentTypes: ["apostilamento"] },
  extincao: { businessDomain: "contratos", documentTypes: ["rescisao"] },
};

/** Tipos preparatórios que a Contratação Direta também elabora sobre o próprio workspace (Edital nunca se aplica à Direta). */
export const DIRECT_PREPARATORY_KINDS: ReadonlySet<TemplateDocumentKind> = new Set<TemplateDocumentKind>(["dfd", "etp", "tr", "pesquisa_precos", "projeto_basico"]);

/**
 * DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01 — ampliação da MINUTA progressiva por tipo documental, decidida pelo servidor (nunca pelo cliente).
 * Instrução da Contratação Direta: o workspace não tem máquina de ciclo de vida (LIFECYCLE = dado governado pré-existente) e a instrução
 * é elaborada antes de TR/Pesquisa/ETP emitidos — citação ausente vira lacuna explícita. A emissão recompõe em STRICT sem escopo
 * (referências oficiais exatas, sem marcadores). O Edital recebe só `absentItems` e `absentBranchDocumentRefs`; contrato, termos e parecer não têm ampliação.
 */
const PROGRESSIVE_SCOPE: Partial<Record<TemplateDocumentKind, ProgressiveScope>> = {
  contr_direta: { absentDocumentRefs: true, governedLifecycle: true },
  // LICIGOV-FAST-UX-01 — preparação ≠ emissão: a MINUTA de Pesquisa/ETP/TR/Projeto Básico pode ser elaborada, visualizada, editada e exportada
  // antes de os documentos citados (DFD/Pesquisa/ETP) serem emitidos. A citação ausente vira lacuna EXPLÍCITA ([REVISAR: referência ao …]) —
  // o número do DFD (dado governado do ciclo) ausente também é lacuna; nenhum pin oficial é criado nem presumido; a EMISSÃO recompõe em STRICT sem escopo (referência oficial exata + sem marcadores).
  // `absentItems` (LICIGOV-FAST MINUTA PRIMEIRO): ETP, Pesquisa de Preços, TR e Edital admitem MINUTA antes do cadastro dos itens ou
  // das quantidades (TR e Edital: HD-01-A, decisão do Owner de 27/12/2026; ETP e Pesquisa não eram alcançados pela HD-01); a emissão continua exigindo os dois.
  pesquisa_precos: { absentDocumentRefs: true, governedLifecycle: true, absentItems: true },
  etp: { absentDocumentRefs: true, governedLifecycle: true, absentItems: true },
  tr: { absentDocumentRefs: true, governedLifecycle: true, absentItems: true },
  // PORT-04 — só o documento citado em ramo (Anexo I = Termo de Referência OU Projeto Básico) pode faltar na minuta, como lacuna explícita. O Edital cuja
  // referência é incondicional continua exigindo o TR (oficial ou minuta) para compor.
  edital: { absentItems: true, absentBranchDocumentRefs: true },
  projeto_basico: { absentDocumentRefs: true, governedLifecycle: true },
};
export function progressiveScopeFor(kind: TemplateDocumentKind): ProgressiveScope | undefined {
  return PROGRESSIVE_SCOPE[kind];
}

/** Domínio da versão oficial: preparatório da Direta ⇒ `contratacao_direta`; demais ⇒ o do tipo documental. */
export function businessDomainFor(kind: TemplateDocumentKind, subjectKind: ContractingSubjectKind | undefined): DocumentBusinessDomain {
  return subjectKind === "direta" && DIRECT_PREPARATORY_KINDS.has(kind) ? "contratacao_direta" : KIND_TARGETS[kind].businessDomain;
}

/** Fonte canônica indisponível/inconsistente ⇒ recusa governada (PRECONDITION_FAILED), sem nenhum efeito. */
function sourceUnavailableToPrecondition(err: unknown): never {
  if (err instanceof TemplateSourceUnavailableError) throw preconditionFailed(TEMPLATE_SOURCE_UNAVAILABLE, `${err.source} — ${err.reason}: ${err.detail}`);
  throw err;
}

/** Dados que a minuta reaproveitou de outros registros, de todas as fontes. */
function draftFactsOf(sources: Readonly<Record<string, CanonicalSourceSnapshot | undefined>>): readonly AppliedDraftFact[] {
  return Object.values(sources).flatMap((s) => s?.draftFacts ?? []);
}

function codesOf(issues: readonly { code: string }[]): string {
  return [...new Set(issues.map((i) => i.code))].join(", ");
}

function preconditionFailed(code: string, detail: string): TRPCError {
  return new TRPCError({ code: "PRECONDITION_FAILED", message: `${code}: ${detail}` });
}

/** Transação DONA da escrita com o retry do SEM-084 (repete a transação inteira; só deadlock). */
export function createTemplateTransactionPort(): TemplateTransactionPort {
  return {
    async run(label, organizationId, correlationId, fn) {
      const db = await getDb();
      if (!db) throw new TemplatePersistenceUnavailableError("transactions");
      return runTransactionWithDeadlockRetry({ label, organizationId, correlationId }, () => db.transaction(async (tx) => fn(tx)));
    },
  };
}

async function assertEnabled(ports: TemplatePorts, organizationId: OrgId): Promise<void> {
  if (!(await ports.enablement.isEnabled(organizationId))) {
    throw preconditionFailed(TEMPLATE_COMPOSITION_DISABLED, "modelos institucionais não estão habilitados para esta organização (nenhuma composição/emissão por template)");
  }
}

/**
 * Fontes canônicas consultadas pelas variáveis do AST (via catálogo). Para o catálogo v2 o fecho inclui as variáveis das
 * condições `requiredWhen` das variáveis resolvidas (o composer as avalia).
 */
function requiredSources(revision: TemplateRevision, catalog: AnyVariableCatalog): VariableSource2[] {
  return [...new Set(referencedDefinitions(revision, catalog).map((d) => d.source as VariableSource2))].sort();
}

/** Definições do catálogo alcançadas pelo AST (fecho das condições `requiredWhen` no v2) — só o que a composição realmente consulta. */
function referencedDefinitions(revision: TemplateRevision, catalog: AnyVariableCatalog): Array<{ readonly name: string; readonly source: string; readonly path?: string }> {
  return variableClosure(referencedVariablesAny(revision.ast), catalog);
}

function variableClosure(names: readonly string[], catalog: AnyVariableCatalog): Array<{ readonly name: string; readonly source: string; readonly path?: string }> {
  const out: Array<{ readonly name: string; readonly source: string; readonly path?: string }> = [];
  const seen = new Set<string>();
  const work = [...names];
  while (work.length) {
    const name = work.pop()!;
    if (seen.has(name)) continue;
    seen.add(name);
    const def = findAnyVariable(catalog, name);
    if (!def) continue;
    out.push(def as { readonly name: string; readonly source: string; readonly path?: string });
    if (isCatalogV2(catalog) && "requiredWhen" in def && def.requiredWhen) work.push(...conditionVariables(def.requiredWhen));
  }
  return out;
}

/** Regras governadas do pacote do modelo (só catálogo v2). Valem na geração E na revalidação: o mesmo conjunto, o mesmo resultado. */
function rulesFor(t: { readonly catalog: AnyVariableCatalog }): { modelRules?: ModelRules } {
  const rules = isCatalogV2(t.catalog) ? getModelRulesForCatalog(t.catalog.version) : null;
  return rules ? { modelRules: rules } : {};
}

interface LoadedTemplate {
  readonly identity: TemplateIdentity;
  readonly revision: TemplateRevision;
  readonly catalog: AnyVariableCatalog;
}

/** Carrega identidade + revisão EXATA + catálogo da revisão (tenant-scoped; ausente ⇒ falha fechada). */
async function loadExactTemplate(ports: TemplatePorts, organizationId: OrgId, identityId: string, revisionId: string): Promise<LoadedTemplate> {
  const [identity, revision] = await Promise.all([
    ports.repository.getIdentity(organizationId, identityId),
    ports.repository.getRevision(organizationId, revisionId),
  ]);
  if (!identity || !revision || identity.organizationId !== organizationId || revision.organizationId !== organizationId
      || revision.identityId !== identityId || revision.id !== revisionId) {
    throw preconditionFailed(TEMPLATE_BINDING_INVALID, "revisão fixada não encontrada para a organização");
  }
  const catalog = ports.catalog.byVersion(revision.variableCatalogVersion);
  if (!catalog || catalog.version !== revision.variableCatalogVersion) {
    throw preconditionFailed(TEMPLATE_COMPOSITION_FAILED, `catálogo de variáveis ${revision.variableCatalogVersion} indisponível (CATALOG_VERSION_MISMATCH)`);
  }
  return { identity, revision, catalog };
}

/** Citação EM LINHA de documento oficial alcançada por uma variável do catálogo (mesma regra da geração e das telas). */
function inlineDocKindOf(d: { readonly source: string; readonly path?: string }): DocRefKind2[] {
  return d.source === "DFD" || d.source === "ETP" ? [d.source] : d.source === "PRICE_RESEARCH" && d.path === "referencia" ? ["PESQUISA"]
    : d.source === "TR" && d.path === "referencia" ? ["TR"] : [];
}

/**
 * DIRECT-PROCUREMENT-COMPOSITION-FAST-01 — documentos oficiais que a revisão EXATA cita (bloco `docRef` ou citação em linha) e se a citação é
 * incondicional (`required`) ou só num ramo condicional (ex.: ETP "quando elaborado"). Leitura pura para a tela oferecer a escolha humana do
 * pin — a MESMA regra de `loadCanonicalInputs` (nenhum segundo critério); o servidor nunca escolhe a versão.
 */
// PORT-04 — `docRef` que só existe dentro de ramo entra como condicional (`required: false`), como a citação em linha com `requiredWhen`.
export function officialReferenceNeeds(t: { readonly revision: TemplateRevision; readonly catalog: AnyVariableCatalog }): Array<{ readonly kind: DocRefKind2; readonly required: boolean }> {
  const reached = referencedDefinitions(t.revision, t.catalog);
  const { docRefKinds: blockKinds, unconditionalDocRefKinds } = templateRequirementsAny(t.revision.ast);
  const mandatory = new Set<DocRefKind2>([
    ...unconditionalDocRefKinds,
    ...reached.filter((d) => (d as { required?: boolean }).required === true && !(d as { requiredWhen?: unknown }).requiredWhen).flatMap(inlineDocKindOf),
  ]);
  const all = [...new Set<DocRefKind2>([...blockKinds, ...reached.flatMap(inlineDocKindOf)])].sort();
  return all.map((kind) => ({ kind, required: mandatory.has(kind) }));
}

/**
 * PORT-04 — documentos de `docRef` que a configuração ATUAL do processo alcança neste modelo (`docRefActivation.ts`). Lê só as fontes das
 * condições e sem nenhum documento oficial: a escolha do ramo nunca depende do documento que o próprio ramo cita. Modelo sem referência
 * condicional ⇒ nenhuma leitura. Usado pela composição, pela revalidação e pelas telas: um critério só.
 */
export async function resolveDocRefActivation(
  ports: TemplatePorts, organizationId: OrgId, subjectId: string, t: Pick<LoadedTemplate, "identity" | "revision" | "catalog">,
  opts: { readonly allowAbsentItems?: boolean; readonly includeDraftFacts?: boolean } = {},
): Promise<DocRefActivationMap> {
  const { ast } = t.revision;
  if (!isAstV2(ast) || !isCatalogV2(t.catalog)) return Object.fromEntries(templateRequirementsAny(ast).docRefKinds.map((k) => [k, "ACTIVE"]));
  const rules = rulesFor(t).modelRules;
  const names = docRefGuardVariables(ast);
  if (!names.length) return docRefActivation(organizationId, ast, t.catalog, {}, rules);
  const closure = variableClosure(names, t.catalog);
  const sources = await ports.canonical.resolveSources(organizationId, subjectId, [...new Set(closure.map((d) => d.source as VariableSource2))].sort(), t.catalog, {}, {
    documentKind: t.identity.documentKind, ...(opts.allowAbsentItems ? { allowAbsentItems: true } : {}), ...(opts.includeDraftFacts ? { includeDraftFacts: closure.map((d) => d.name) } : {}),
  });
  return docRefActivation(organizationId, ast, t.catalog, sources, rules);
}

/**
 * PORT-04 — documento que define o objeto neste Edital (Anexo I), para a tela e para a ponte do Edital. `FIXED`: o modelo cita o TR de forma
 * incondicional (nada muda). Demais estados: o modelo escolhe entre TR e Projeto Básico pela decisão registrada no processo; `PENDING` ⇒ a
 * decisão ainda falta e nenhum documento é pedido. Só leitura.
 */
export interface EditalDefinitionDocument { readonly state: "FIXED" | "CHOSEN" | "PENDING"; readonly kind: DefinitionDocumentKind | null }
export const FIXED_TR_DEFINITION: EditalDefinitionDocument = { state: "FIXED", kind: "TR" };
export async function editalDefinitionDocument(ports: TemplatePorts, organizationId: OrgId, subjectId: string, identityId: string, revisionId: string): Promise<EditalDefinitionDocument> {
  const revision = await ports.repository.getRevision(organizationId, revisionId);
  if (!revision || templateRequirementsAny(revision.ast).unconditionalDocRefKinds.includes("TR") || !templateRequirementsAny(revision.ast).docRefKinds.some((k) => k === "TR" || k === "PROJETO_BASICO")) return FIXED_TR_DEFINITION;
  const t = await loadExactTemplate(ports, organizationId, identityId, revisionId);
  // As mesmas opções de leitura da minuta: a tela mostra o documento que a composição vai pedir.
  const activation = await resolveDocRefActivation(ports, organizationId, subjectId, t, { allowAbsentItems: progressiveScopeFor("edital")?.absentItems === true, includeDraftFacts: true });
  const kind = DEFINITION_DOCUMENT_KINDS.find((k) => activation[k] === "ACTIVE") ?? null;
  return kind ? { state: "CHOSEN", kind } : { state: "PENDING", kind: null };
}

/**
 * Lê do domínio institucional tudo de que a revisão precisa (fora da transação).
 *  - GERAÇÃO (`officialPins` informado, mesmo vazio): o documento oficial referenciado é o PIN EXATO escolhido por pessoa
 *    (validado contra a versão vigente); sem pin para um `docRef` ⇒ falha fechada. Nunca "o último" decidido pelo servidor.
 *  - REVALIDAÇÃO (`officialPins` ausente): lê a AUTORIDADE ATUAL para detectar que o documento oficial mudou (SOURCE_CHANGED).
 */
async function loadCanonicalInputs(
  ports: TemplatePorts, organizationId: OrgId, subjectId: string, t: LoadedTemplate,
  officialPins?: Partial<Record<DocRefKind2, RequestedOfficialPin>>,
  preliminaryPins?: Partial<Record<DocRefKind2, RequestedPreliminaryPin>>,
  subjects?: DocumentSubjectPins,
  /** DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01 — geração de MINUTA com `absentDocumentRefs`: só os pins informados são lidos/validados. */
  deferAbsentReferences = false,
  /** LICIGOV-FAST MINUTA PRIMEIRO — escopo `absentItems` da MINUTA (geração e inspeção); a revalidação da emissão nunca o informa. */
  allowAbsentItems = false,
  /** LICIGOV-FAST MINUTA PRIMEIRO — geração e inspeção da MINUTA: dado ausente recebe o fato já registrado no processo. */
  includeDraftFacts = false,
) {
  const needs = templateRequirementsAny(t.revision.ast);
  // PORT-04 — pino de documento citado só em ramo NÃO alcançado (ou com a decisão ainda pendente) não participa: depois de validado, é
  // descartado antes da leitura das fontes, e por isso não chega ao texto, às projeções, às referências, ao M1 nem ao hash.
  const activation = await resolveDocRefActivation(ports, organizationId, subjectId, t, { allowAbsentItems, includeDraftFacts });
  const unreached = (k: DocRefKind2): boolean => activation[k] !== undefined && activation[k] !== "ACTIVE";
  // PROMPT 14.3 — cada `docRef` tem UMA autoridade: a minuta EXATA (preliminar) quando a pessoa a escolheu, senão o documento oficial.
  // Pedir as duas para o mesmo tipo é recusado (nunca "oficial se houver, senão preliminar" decidido em silêncio).
  const requestedPrelimKinds = needs.docRefKinds.filter((k) => preliminaryPins?.[k] !== undefined);
  for (const k of requestedPrelimKinds) {
    if (officialPins?.[k] !== undefined) throw new TemplateSourceUnavailableError(`preliminary:${k}`, OFFICIAL_AND_PRELIMINARY_PIN, "informe a versão oficial OU a minuta preliminar do documento, nunca as duas");
  }
  if (requestedPrelimKinds.length && !ports.canonical.pinPreliminaryDocuments) {
    throw new TemplateSourceUnavailableError(`preliminary:${requestedPrelimKinds[0]}`, "PRELIMINARY_UNSUPPORTED", "referência preliminar indisponível neste ambiente");
  }
  const prelimKinds = requestedPrelimKinds.filter((k) => !unreached(k));
  // DOC-MODELS — citação EM LINHA de outro documento (variável das fontes DFD/ETP, ex.: "conforme o ETP …"): a mesma autoridade do docRef —
  // o documento oficial EXATO pinado por pessoa (geração) ou a autoridade atual (revalidação); sem pin ⇒ falha fechada, nunca "o último".
  // Só a citação que o AST ALCANÇA exige pin: uma variável declarada no catálogo e não usada no texto (ex.: a autorreferência do
  // próprio Relatório de Pesquisa de Preços, presente apenas em nota do sistema) não cria dependência de documento oficial.
  const reached = referencedDefinitions(t.revision, t.catalog);
  const inlineKindOf = inlineDocKindOf;
  const inlineDocKinds: DocRefKind2[] = [...new Set(reached.flatMap(inlineKindOf))];
  // Auditoria P1-1 — citação em linha INCONDICIONAL (obrigatória, sem `requiredWhen`) exige o pin; citação só em ramo condicional
  // (ex.: ETP quando elaborado) é pinada SE informada — sem pin fica ausente e o composer recusa (MISSING_REQUIRED) se a condição valer.
  const mandatoryInline = new Set<DocRefKind2>(reached.filter((d) => (d as { required?: boolean }).required === true
    && !(d as { requiredWhen?: unknown }).requiredWhen).flatMap(inlineKindOf));
  // `docRef` de ramo alcançado sem pino (PORT-04): fica ausente e o composer decide (lacuna na minuta com escopo; recusa na emissão).
  const officialKinds = [...new Set<DocRefKind2>([...needs.docRefKinds.filter((k) => !unreached(k)), ...inlineDocKinds])]
    .filter((k) => !prelimKinds.includes(k))
    .filter((k) => officialPins === undefined || officialPins[k] !== undefined
      || (!deferAbsentReferences && (needs.unconditionalDocRefKinds.includes(k) || mandatoryInline.has(k))));
  // Pino informado para ramo não alcançado: conferido como qualquer outro (outro órgão, processo, tipo, versão ou hash ⇒ recusa) e só então
  // descartado. Na revalidação não há pedido novo a conferir: a referência histórica fica no M1 e a mudança de ramo aparece como desatualização.
  if (officialPins !== undefined) {
    const extraOfficial = needs.docRefKinds.filter((k) => unreached(k) && officialPins[k] !== undefined && !officialKinds.includes(k));
    const extraPrelim = requestedPrelimKinds.filter(unreached);
    if (extraOfficial.length) await ports.canonical.pinOfficialDocuments(organizationId, subjectId, extraOfficial, officialPins);
    if (extraPrelim.length) await ports.canonical.pinPreliminaryDocuments!(organizationId, subjectId, extraPrelim, preliminaryPins ?? {});
  }
  // UMA autoridade por documento oficial: primeiro o pin validado (geração) / a autoridade atual (revalidação); as fontes — inclusive
  // projeções que vêm do TR — derivam EXATAMENTE desse documento (nunca uma segunda leitura "latest" em paralelo).
  const [officialDocuments, preliminaryDocuments, identityFingerprint] = await Promise.all([
    officialPins !== undefined
      ? ports.canonical.pinOfficialDocuments(organizationId, subjectId, officialKinds, officialPins)
      : ports.canonical.resolveOfficialDocuments(organizationId, subjectId, officialKinds),
    prelimKinds.length
      ? ports.canonical.pinPreliminaryDocuments!(organizationId, subjectId, prelimKinds, preliminaryPins ?? {})
      : Promise.resolve({} as Partial<Record<DocRefKind2, PreliminaryDocumentPin>>),
    ports.canonical.identityFingerprint(organizationId),
  ]);
  // OPERATIONAL-CLOSURE-01 (Frente C) — fonte de SUJEITO (contrato/parecer) alcançada SÓ por variáveis não obrigatórias (ex.: parecer na instrução
  // da Direta, `requiredWhen` parecer "emitido") e sem pin informado: não é lida — os valores ficam AUSENTES e o composer aplica a regra
  // vinculante (`requiredWhen` verdadeiro ⇒ MISSING_REQUIRED). Nunca se presume parecer nem dispensa; com pin, a fonte é lida e validada.
  const conditionalSubjectSources = new Set((Object.entries(SUBJECT_SOURCE_PIN) as Array<[string, "contractId" | "legalOpinionId"]>)
    .filter(([src, key]) => !subjects?.[key] && reached.some((d) => d.source === src)
      && reached.filter((d) => d.source === src).every((d) => (d as { required?: boolean }).required !== true))
    .map(([src]) => src));
  const sources = await ports.canonical.resolveSources(
    organizationId, subjectId, requiredSources(t.revision, t.catalog).filter((s) => !conditionalSubjectSources.has(s)), t.catalog, officialDocuments,
    { pinned: officialPins !== undefined, ...(prelimKinds.length ? { preliminary: preliminaryDocuments } : {}), ...(subjects ? { subjects } : {}), documentKind: t.identity.documentKind, ...(allowAbsentItems ? { allowAbsentItems } : {}), ...(includeDraftFacts ? { includeDraftFacts: reached.map((d) => d.name) } : {}) },
  );
  return { sources, officialDocuments, preliminaryDocuments, identityFingerprint };
}

/**
 * OPERATIONAL-CLOSURE-01 (Frente B) — sujeito documental PRINCIPAL de cada tipo: contrato e seus termos são do CONTRATO; parecer, do
 * PARECER. Define a identidade do rascunho e da linhagem oficial (um por sujeito; dois contratos do mesmo processo nunca se sobrepõem).
 */
const SUBJECT_PRIMARY: Readonly<Record<string, "contractId" | "legalOpinionId">> = {
  contrato: "contractId", aditivo: "contractId", apostilamento: "contractId", rescisao: "contractId",
  parecer_inicial: "legalOpinionId", parecer_final: "legalOpinionId",
};
/**
 * CONTRACTUAL-CLOSURE-01 (Frente B) — termos com registro PRÓPRIO no Contract Workspace: cada aditivo e cada apostilamento é um
 * instrumento individual (vários por contrato), com rascunho, M1 e linhagem próprios. A extinção (rescisao) não tem registro próprio no
 * workspace (é transição de status do contrato) e continua identificada pelo contrato.
 */
const INSTRUMENT_PIN: Readonly<Record<string, { pin: "addendumId" | "apostilleId"; tag: string; label: string }>> = {
  aditivo: { pin: "addendumId", tag: "addendum", label: "o termo aditivo" },
  apostilamento: { pin: "apostilleId", tag: "apostille", label: "o apostilamento" },
};
/**
 * Chave do sujeito (`contract:<id>`, `contract:<id>:addendum:<id>`, `contract:<id>:apostille:<id>` / `opinion:<id>`) ou `undefined` para
 * tipos sem sujeito (identidade legada). Sem pin ⇒ falha fechada; pin de termo em tipo que não o usa ⇒ recusado (nunca ignorado).
 */
export function subjectKeyFor(documentType: string, subjects: DocumentSubjectPins | undefined): string | undefined {
  const instrument = INSTRUMENT_PIN[documentType];
  for (const pin of ["addendumId", "apostilleId"] as const) {
    if (subjects?.[pin] && instrument?.pin !== pin) {
      throw new TemplateSourceUnavailableError("CONTRACT", "SUBJECT_PIN_NOT_APPLICABLE",
        `${pin === "addendumId" ? "termo aditivo" : "apostilamento"} informado para ${documentType}: o pin só identifica o próprio tipo de termo`);
    }
  }
  const key = SUBJECT_PRIMARY[documentType];
  if (!key) return undefined;
  const id = subjects?.[key];
  if (!id) {
    throw new TemplateSourceUnavailableError(key === "contractId" ? "CONTRACT" : "LEGAL_OPINION", "SUBJECT_PIN_REQUIRED",
      `informe o ${key === "contractId" ? "contrato" : "parecer"} (sujeito) da minuta: cada ${key === "contractId" ? "contrato" : "parecer"} tem rascunho e histórico próprios`);
  }
  const base = `${key === "contractId" ? "contract" : "opinion"}:${id}`;
  if (!instrument) return base;
  const termId = subjects?.[instrument.pin];
  if (!termId) {
    throw new TemplateSourceUnavailableError("CONTRACT", "SUBJECT_PIN_REQUIRED",
      `informe ${instrument.label} EXATO: cada termo do contrato tem rascunho e histórico próprios (o servidor não escolhe "o último")`);
  }
  return `${base}:${instrument.tag}:${termId}`;
}
/** Só os pins informados (nunca chave vazia): o M1 sem sujeito (ou sem termo) permanece byte a byte igual ao anterior. */
function definedSubjects(s: DocumentSubjectPins | undefined): ManifestSubjectPins | undefined {
  if (!s) return undefined;
  const out = {
    ...(s.contractId ? { contractId: s.contractId } : {}), ...(s.legalOpinionId ? { legalOpinionId: s.legalOpinionId } : {}),
    ...(s.addendumId ? { addendumId: s.addendumId } : {}), ...(s.apostilleId ? { apostilleId: s.apostilleId } : {}),
  };
  return hasManifestSubjects(out) ? out : undefined;
}

const SUBJECT_SOURCE_PIN: Readonly<Record<string, "contractId" | "legalOpinionId">> = { CONTRACT: "contractId", LEGAL_OPINION: "legalOpinionId" };

/** Pins preliminares registrados no M1 (para recompor/inspecionar a MESMA minuta exata — divergência ⇒ fonte indisponível/desatualizada). */
function preliminaryPinsOf(m1: GenerationManifest): Partial<Record<DocRefKind2, RequestedPreliminaryPin>> | undefined {
  const refs = m1.preliminaryDocRefs ?? [];
  if (!refs.length) return undefined;
  // Revalidação do que JÁ foi composto: a ciência de minuta devolvida já constou da composição; estado/linhagem precisam coincidir.
  return Object.fromEntries(refs.map((r) => [r.kind, {
    documentId: r.documentId, revision: r.revision, contentHash: r.contentHash, acknowledgeReturnedForAdjustments: r.draftStatus === "rejeitado",
    expected: { draftStatus: r.draftStatus, structuredParamsDigest: r.structuredParamsDigest ?? null },
  }]));
}

// ─── Geração (composição → M1 → versão `gerado` pelo Document Engine) ─────────────────────────────────────────────

export interface GenerateTemplatedDocumentParams {
  readonly organizationId: OrgId;
  /** Sujeito institucional (processo/contrato/solicitação) — `origin` do documento oficial. */
  readonly subjectId: string;
  readonly documentKind: TemplateDocumentKind;
  readonly documentType: OfficialDocumentType;
  readonly scope: BindingScope;
  /**
   * Instante EXPLÍCITO para uma resolução HISTÓRICA/por instante declarado (ISO-8601 UTC). AUSENTE ⇒ resolução OPERACIONAL: o vínculo ATIVO lido
   * numa leitura consistente (o commit da troca é o ponto de linearização); nenhum relógio de aplicação é capturado antes da leitura.
   */
  readonly asOf?: string;
  /**
   * PIN da revisão que o chamador JÁ resolveu e exibiu (ex.: o bridge do Edital decide o modelo e depois compõe — duas leituras). Se, na composição, o vínculo
   * ativo fixar OUTRA revisão (troca concorrente), a geração falha com `TEMPLATE_BINDING_CHANGED` sem escrever nada: o `template` informado ao usuário e o
   * manifest M1 nunca divergem (revision pinning/explicabilidade). Ausente ⇒ vale o vínculo lido na composição.
   */
  readonly expectedRevisionId?: string;
  readonly title: string;
  readonly actorUserId: number;
  readonly correlationId: string;
  /** Narrativas de IA já produzidas para os `aiSlot` da revisão (opcional; nunca aceitas por padrão). */
  readonly aiNarratives?: readonly AiNarrativeOutput[];
  /**
   * Documentos oficiais EXATOS (id + versão + hash) escolhidos por pessoa para cada `docRef` da revisão (ex.: o TR). Obrigatório
   * quando a revisão referencia documento oficial; ausente ⇒ TEMPLATE_SOURCE_UNAVAILABLE (OFFICIAL_PIN_REQUIRED).
   */
  readonly officialPins?: Partial<Record<DocRefKind2, RequestedOfficialPin>>;
  /**
   * DOC-MODELS (Frente C) — sujeitos documentais PINADOS por pessoa (contrato / parecer do órgão, vinculados ao processo). Fontes CONTRACT e
   * LEGAL_OPINION só resolvem com o pin. A revalidação na emissão ainda não recebe o pin do sujeito ⇒ falha fechada (SUBJECT_PIN_REQUIRED).
   */
  readonly subjects?: DocumentSubjectPins;
  /**
   * Frente C — tipo do sujeito de contratação JÁ VALIDADO na fronteira (rota). Documentos preparatórios compostos sobre o
   * workspace da Contratação Direta gravam a linhagem oficial no domínio `contratacao_direta` (nunca rotulados como Licitação).
   * Ausente ⇒ comportamento anterior (Licitação).
   */
  readonly subjectKind?: ContractingSubjectKind;
  /**
   * PROMPT 14.3 — minuta EXATA (id + versão + hash do rascunho canônico) escolhida por pessoa para um `docRef` ainda não emitido.
   * Disjunto de `officialPins` por tipo. Permite compor/exportar a MINUTA; a emissão é recusada enquanto houver referência preliminar.
   */
  readonly preliminaryPins?: Partial<Record<DocRefKind2, RequestedPreliminaryPin>>;
  /** Recomposição governada do rascunho existente (nova versão do rascunho; ver `TemplateDraftPort.writeDraft`). */
  readonly recompose?: { readonly expectedContentHash: string; readonly confirmReplace?: boolean };
  /** MINUTA ASSISTIDA — conferência, na transação da gravação, de que a base das propostas continua a mesma (recusa ⇒ nada é escrito). */
  readonly beforeWrite?: (tx: TemplateTxExecutor) => Promise<void>;
}

export interface GenerateTemplatedDocumentResult {
  readonly generationManifest: GenerationManifest;
  readonly content: string;
  readonly composedOutputHash: string;
  readonly generatedDocumentId: string;
  readonly officialDocument: { readonly id: string; readonly version: number; readonly lineageId: string } | null;
  /** true ⇒ o mesmo M1 já existia (mesmas entradas canônicas): nada foi escrito de novo. */
  readonly replayed: boolean;
  readonly reviewNotice: string;
}

/**
 * Resolução do binding EXATO (regra pura do T1 sobre os vínculos vigentes e suas revisões). Fonte ÚNICA usada pela geração e por
 * qualquer leitura de "qual modelo se aplica" (ex.: o bridge do workspace do Edital): nenhum resolvedor paralelo.
 */
export async function resolveBindingForGeneration(
  ports: Pick<TemplatePorts, "repository">, organizationId: OrgId, documentKind: TemplateDocumentKind, scope: BindingScope, asOf?: string,
) {
  const bindings = await ports.repository.listBindings(organizationId, { documentKind, activeOnly: true });
  const revisions: TemplateRevision[] = [];
  for (const identityId of [...new Set(bindings.map((b) => b.identityId))].sort()) {
    revisions.push(...(await ports.repository.listRevisions(organizationId, identityId)));
  }
  // `asOf` explícito ⇒ consulta histórica (vigência comparada ao instante); ausente ⇒ vínculo ATIVO lido agora (estado corrente, sem janela NOT_BOUND).
  return asOf === undefined
    ? resolveCurrentTemplateBinding({ organizationId, documentKind, scope }, bindings, revisions)
    : resolveTemplateBinding({ organizationId, documentKind, scope, asOf }, bindings, revisions);
}

interface PreparedComposition {
  readonly template: LoadedTemplate;
  readonly generatedDocumentId: string;
  readonly subjectKey: string | undefined;
  readonly composed: ComposeResult<ComposedDocument>;
  readonly draftFacts: readonly AppliedDraftFact[];
}

/**
 * Passos 1–4 da geração, SEM nenhuma escrita: binding exato (ambíguo/sem pin/não publicado ⇒ erro), revisão exata, fontes
 * canônicas + pins exatos e composição pura. Usado pela geração E pelo preflight — a mesma revisão, as mesmas fontes, o mesmo
 * composer. Fonte indisponível propaga como `TemplateSourceUnavailableError`; falha da composição vem em `composed`.
 */
/**
 * OPERATIONAL-CLOSURE-01 (Frente A) — escopo de GERAÇÃO com a natureza do objeto AUTORITATIVA. Só quando algum vínculo ativo do tipo
 * usa a dimensão (sem isso o escopo segue exatamente o informado — legado intacto). A natureza vem do campo governado do processo;
 * não confirmada ⇒ falha fechada (nenhum modelo escolhido); a informada pelo cliente nunca prevalece sobre a governada.
 */
async function generationScope(ports: TemplatePorts, params: GenerateTemplatedDocumentParams): Promise<BindingScope> {
  const bindings = await ports.repository.listBindings(params.organizationId, { documentKind: params.documentKind, activeOnly: true });
  const usesNature = bindings.some((b) => b.scope.nature !== undefined);
  if (!usesNature) return params.scope;
  const decision = decideNatureScope(true, await readGovernedObjectNature(params.organizationId, params.subjectId), params.scope.nature);
  if (decision.status === "NOT_CONFIRMED") {
    throw preconditionFailed(OBJECT_NATURE_NOT_CONFIRMED, "o órgão vincula modelos por natureza do objeto e a natureza deste processo não foi registrada (campo governado «Natureza do objeto»); nenhum modelo é escolhido automaticamente");
  }
  if (decision.status === "MISMATCH") {
    throw new TRPCError({ code: "CONFLICT", message: `${OBJECT_NATURE_MISMATCH}: a natureza informada (${decision.requested}) diverge da registrada no processo (${decision.derived})` });
  }
  return decision.status === "DERIVED" ? { ...params.scope, nature: decision.nature } : params.scope;
}

/**
 * CONTRACTUAL-READINESS-01 (complemento) — revisão e catálogo EXATOS que a composição usaria agora para o tipo e o processo (mesmo vínculo,
 * mesma natureza governada, mesma revisão fixada). Leitura pura para telas de preparação: nenhuma segunda regra de escolha de modelo.
 */
export async function resolveBoundTemplateForSubject(
  ports: TemplatePorts, organizationId: OrgId, subjectId: string, documentKind: TemplateDocumentKind, scope: BindingScope = {},
): Promise<{ readonly revisionId: string; readonly catalog: LoadedTemplate["catalog"]; readonly identity: TemplateIdentity; readonly revision: TemplateRevision }> {
  await assertEnabled(ports, organizationId);
  const resolution = await resolveBindingForGeneration(ports, organizationId, documentKind,
    await generationScope(ports, { organizationId, subjectId, documentKind, scope } as GenerateTemplatedDocumentParams));
  if (resolution.status === "NOT_BOUND") throw preconditionFailed(TEMPLATE_NOT_BOUND, "nenhum modelo vigente vinculado a este tipo/escopo");
  if (resolution.status === "AMBIGUOUS") throw new TRPCError({ code: "CONFLICT", message: `${TEMPLATE_BINDING_AMBIGUOUS}: mais de um vínculo vigente — nenhum é escolhido automaticamente` });
  if (resolution.status === "INVALID") throw preconditionFailed(TEMPLATE_BINDING_INVALID, codesOf(resolution.issues));
  const t = await loadExactTemplate(ports, organizationId, resolution.binding.identityId, resolution.binding.pinnedRevisionId!);
  return { revisionId: t.revision.id, catalog: t.catalog, identity: t.identity, revision: t.revision };
}

/**
 * OPERATIONAL-CLOSURE-01 (Frente A) — na EMISSÃO, o modelo fixado no M1 tem de continuar correspondendo à natureza GOVERNADA atual do
 * processo quando a identidade foi vinculada por natureza (o M1 não guarda o escopo). Natureza corrigida depois da composição ⇒ emissão
 * bloqueada (recompor com o modelo da natureza registrada), nunca emitida em silêncio com o modelo da natureza anterior. Identidades sem
 * vínculo por natureza: nada muda.
 */
async function natureDriftIssue(ports: TemplatePorts, organizationId: OrgId, processId: string, identityId: string): Promise<string | null> {
  const natures = new Set((await ports.repository.listBindings(organizationId, {}))
    .filter((b) => b.identityId === identityId && b.scope.nature !== undefined).map((b) => b.scope.nature!));
  if (natures.size === 0) return null;
  const current = natureScopeOf(await readGovernedObjectNature(organizationId, processId));
  if (!current) return `${OBJECT_NATURE_NOT_CONFIRMED}: a natureza do objeto do processo não está registrada; o modelo foi vinculado por natureza (${[...natures].join(", ")})`;
  if (!natures.has(current)) return `${OBJECT_NATURE_MISMATCH}: a minuta foi composta com o modelo de natureza ${[...natures].join(", ")} e a natureza registrada agora é ${current}; recomponha com o modelo vigente`;
  return null;
}

async function prepareComposition(params: GenerateTemplatedDocumentParams, ports: TemplatePorts): Promise<PreparedComposition> {
  // 1. Binding determinístico (regra pura do T1): ambíguo/sem pin/não publicado ⇒ falha fechada. Natureza do objeto: autoritativa (Frente A).
  const resolution = await resolveBindingForGeneration(ports, params.organizationId, params.documentKind, await generationScope(ports, params), params.asOf);
  if (resolution.status === "NOT_BOUND") throw preconditionFailed(TEMPLATE_NOT_BOUND, "nenhum modelo vigente vinculado a este tipo/escopo");
  if (resolution.status === "AMBIGUOUS") {
    throw new TRPCError({ code: "CONFLICT", message: `${TEMPLATE_BINDING_AMBIGUOUS}: mais de um vínculo vigente (${resolution.bindingIds.join(", ")}) — nenhum é escolhido automaticamente` });
  }
  if (resolution.status === "INVALID") throw preconditionFailed(TEMPLATE_BINDING_INVALID, codesOf(resolution.issues));
  if (params.expectedRevisionId !== undefined && resolution.revision.id !== params.expectedRevisionId) {
    throw new TRPCError({ code: "CONFLICT", message: `${TEMPLATE_BINDING_CHANGED}: o modelo vinculado mudou durante a operação (troca concorrente de vínculo); nada foi gerado — repita para usar o modelo vigente` });
  }

  // 2. Revisão EXATA (relida pelo id fixado) + catálogo da revisão.
  const t = await loadExactTemplate(ports, params.organizationId, resolution.binding.identityId, resolution.binding.pinnedRevisionId!);
  if (t.revision.semanticHash !== resolution.revision.semanticHash) throw preconditionFailed(TEMPLATE_BINDING_INVALID, "revisão fixada divergente entre leituras");

  // 3. Fontes canônicas + rascunho de destino (leituras, fora da transação). Rascunho por SUJEITO quando o tipo tem sujeito (Frente B).
  const subjectKey = subjectKeyFor(params.documentType, params.subjects);
  const [canonical, generatedDocumentId] = await Promise.all([
    loadCanonicalInputs(ports, params.organizationId, params.subjectId, t, params.officialPins ?? {}, params.preliminaryPins, params.subjects,
      progressiveScopeFor(params.documentKind)?.absentDocumentRefs === true, progressiveScopeFor(params.documentKind)?.absentItems === true, true),
    ports.drafts.reserveDraftId(params.organizationId, params.subjectId, params.documentType, subjectKey),
  ]);
  const subjects = definedSubjects(params.subjects);

  // 4. Composição pura + M1 selado.
  const request: TemplateComposeRequest = {
    organizationId: params.organizationId, identity: t.identity, revision: t.revision, catalog: t.catalog,
    pin: { identityId: t.identity.id, revisionId: t.revision.id, semanticHash: t.revision.semanticHash },
    sources: canonical.sources, officialDocuments: canonical.officialDocuments, aiNarratives: params.aiNarratives ?? [],
    ...(Object.keys(canonical.preliminaryDocuments).length ? { preliminaryDocuments: canonical.preliminaryDocuments } : {}),
    identityFingerprint: canonical.identityFingerprint, generatedDocumentId, createdAt: ports.clock.now(), purpose: "GENERATION",
    ...(subjects ? { subjects } : {}),
    // HOM20-COMP-01 — elaboração PROGRESSIVA da minuta (lacunas explícitas; decisões pendentes sem ramo escolhido). A emissão continua
    // fail-closed: `UNRESOLVED_MARKERS`, referência preliminar não emissível e revalidação STRICT no hook de emissão.
    draftMode: "PROGRESSIVE",
    ...(progressiveScopeFor(params.documentKind) ? { progressiveScope: progressiveScopeFor(params.documentKind) } : {}),
    ...rulesFor(t),
  };
  return { template: t, generatedDocumentId, subjectKey, composed: composeTemplate(request), draftFacts: draftFactsOf(canonical.sources) };
}

export interface PreflightIssue {
  readonly code: string;
  /** Fonte canônica envolvida (quando identificável). */
  readonly source?: string;
  /** Variável/caminho envolvido (quando identificável). */
  readonly path?: string;
  readonly message: string;
  /** Decisão(ões) que controlam o grupo excludente sem ramo verdadeiro (`CHOICE_NOT_EXACTLY_ONE`): a tela as oferece para registro. */
  readonly variables?: readonly string[];
}
export type PreflightResult =
  | {
    readonly status: "READY_FOR_COMPOSITION"; readonly templateRevisionId: string; readonly templateSemanticHash: string;
    /** HOM20-COMP-01 — a minuta compõe com lacunas explícitas; emissão bloqueada até resolvê-las nas fontes de origem. */
    readonly draftGaps?: DraftGaps;
    /** MINUTA PRIMEIRO — dados de outros registros do processo que a minuta reaproveita, com a origem; registrá-los é exigido só na emissão. */
    readonly draftFacts?: readonly AppliedDraftFact[];
  }
  | { readonly status: "BLOCKED"; readonly issues: readonly PreflightIssue[] };

function trpcIssue(err: TRPCError): PreflightIssue {
  const m = /^([A-Z][A-Z0-9_]+):\s*(.*)$/s.exec(err.message);
  return { code: m ? m[1] : err.code, message: m ? m[2] : err.message };
}

/**
 * PREFLIGHT somente leitura: responde se o processo tem TODAS as autoridades para compor (mesma revisão exata, mesmas fontes, mesmo
 * composer e mesmos pins que a geração). Não reserva geração, não grava rascunho/M1, não chama IA.
 */
export async function preflightTemplatedDocument(params: GenerateTemplatedDocumentParams, ports: TemplatePorts): Promise<PreflightResult> {
  const blocked = (issues: PreflightIssue[]): PreflightResult => ({ status: "BLOCKED", issues });
  try {
    await assertEnabled(ports, params.organizationId);
    const target = KIND_TARGETS[params.documentKind];
    if (!target || !target.documentTypes.includes(params.documentType)) {
      return blocked([{ code: "DOCUMENT_TYPE_INCOMPATIBLE", message: `Tipo oficial ${params.documentType} incompatível com o modelo ${params.documentKind}.` }]);
    }
    const prep = await prepareComposition(params, ports);
    if (prep.composed.ok) {
      return {
        status: "READY_FOR_COMPOSITION", templateRevisionId: prep.template.revision.id, templateSemanticHash: prep.template.revision.semanticHash,
        ...(prep.composed.value.draftGaps ? { draftGaps: prep.composed.value.draftGaps } : {}),
        ...(prep.draftFacts.length ? { draftFacts: prep.draftFacts } : {}),
      };
    }
    return blocked(prep.composed.issues.map((i) => {
      const def = findAnyVariable(prep.template.catalog, i.path);
      return { code: i.code, ...(def ? { source: def.source } : {}), path: i.path, message: i.message, ...(i.variables ? { variables: i.variables } : {}) };
    }));
  } catch (err) {
    if (err instanceof TemplateSourceUnavailableError) return blocked([{ code: err.reason, source: err.source, message: err.detail }]);
    if (err instanceof TRPCError) return blocked([trpcIssue(err)]);
    throw err;
  }
}

export async function generateTemplatedDocument(params: GenerateTemplatedDocumentParams, ports: TemplatePorts): Promise<GenerateTemplatedDocumentResult> {
  if (!Number.isSafeInteger(params.actorUserId) || params.actorUserId <= 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Geração por template exige o usuário que a solicita." });
  }
  await assertEnabled(ports, params.organizationId);
  const target = KIND_TARGETS[params.documentKind];
  if (!target || !target.documentTypes.includes(params.documentType)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Tipo oficial ${params.documentType} incompatível com o modelo ${params.documentKind}.` });
  }

  // 1–4. Binding exato → revisão exata → fontes canônicas + pins → composição pura + M1 selado (passos COMPARTILHADOS com o preflight).
  // TR — os parâmetros confirmados são lidos antes e depois da composição: iguais ⇒ são os que ela usou, e a minuta os leva como linhagem ao Edital.
  // PORT-04: o mesmo vale para o Projeto Básico, que define o objeto nas obras com os mesmos parâmetros.
  const paramsDigest = async () => (params.documentType === "tr" || params.documentType === "projeto_basico" ? await ports.canonical.structuredParamsDigest?.(params.organizationId, params.subjectId) : undefined);
  const structuredParamsDigest = await paramsDigest();
  const prep = await prepareComposition(params, ports).catch(sourceUnavailableToPrecondition);
  if (await paramsDigest() !== structuredParamsDigest) {
    throw new TRPCError({ code: "CONFLICT", message: "Os parâmetros da contratação mudaram durante a elaboração. Nada foi gravado: elabore a minuta de novo." });
  }
  const { composed, generatedDocumentId, subjectKey } = prep;
  if (!composed.ok) throw preconditionFailed(TEMPLATE_COMPOSITION_FAILED, codesOf(composed.issues));
  const m1 = composed.value.manifest;
  // CAPABILITY-GATE (servidor é a autoridade): a recomposição governada existe se a revisão EXATA que acabou de ser composta declara a
  // capability no próprio catálogo (DEFERRED_PUBLICATION) OU — R3, para revisões sem ela (ex.: Revisão 1) — se a minuta ficou desatualizada pelas
  // FONTES do processo (mesma revisão exata; `sourceRefreshRecompositionAllowed`). Fora disso, `expectedContentHash`/`confirmReplace` são
  // válidos SÓ para adotar minuta de outra origem (HOM20-PERSIST-01, abaixo) e o comportamento legado permanece: rascunho composto por modelo com outro conteúdo ⇒ CONFLICT.
  let recompose: (NonNullable<GenerateTemplatedDocumentParams["recompose"]> & { readonly legacyAdoption?: boolean }) | undefined =
    params.recompose && supportsGovernedDraftRecomposition(prep.template.catalog) ? params.recompose : undefined;
  if (params.recompose && !recompose) {
    const previous = await ports.manifests.findGenerationManifestForDraft(params.organizationId, generatedDocumentId);
    // MINUTA ASSISTIDA — execuções cuja saída tem natureza declarada (`kind`) são propostas assistidas: entram e saem por ação da pessoa.
    const executionIds = [...new Set([...(previous?.aiNarratives ?? []), ...m1.aiNarratives].map((n) => n.executionId))];
    const outputs = executionIds.length > 0 ? await ports.review.loadAiOutputs(params.organizationId, executionIds) : [];
    if (sourceRefreshRecompositionAllowed(previous, m1, new Set(outputs.filter((o) => o.kind).map((o) => o.executionId)))) {
      recompose = params.recompose;
      log.info("template_recomposition_source_refresh", {
        organizationId: params.organizationId, templateRevisionId: m1.templateRevisionId, previousManifestId: previous!.id,
        changed: changedAuthorities(previous!, m1), correlationId: params.correlationId,
      });
    } else {
      // HOM20-PERSIST-01 — o hash visto segue SÓ para a ADOÇÃO do modelo sobre minuta de OUTRA origem (gerador legado): nova versão governada
      // (CAS, edição humana, oficial), nunca descarte. O adapter recusa `legacyAdoption` num rascunho já composto por modelo (CONFLICT, como antes).
      recompose = { ...params.recompose, legacyAdoption: true };
      log.warn("template_recomposition_capability_absent", { organizationId: params.organizationId, templateRevisionId: m1.templateRevisionId, legacyAdoptionOnly: true, correlationId: params.correlationId });
    }
  }

  // 5. Escrita atômica (rascunho + versão `gerado` + M1), repetida inteira em deadlock.
  const written = await ports.transactions.run("template.compose", params.organizationId, params.correlationId, async (tx: TemplateTxExecutor) => {
    // Frente C (auditoria P0-1) — instrução da Contratação Direta protegida (ratificada/reaberta): a composição é escrita de material
    // da instrução e passa pela MESMA guarda dos demais escritores, como primeira instrução da transação (trava a linha do workspace).
    // DIRECT-CONTRACT-EXTINCTION-DELTA-01 — o termo de extinção do CONTRATO derivado da Direta é pós-contratual: não é material da instrução
    // (a minuta fica no sujeito `contract:<id>`; a instrução, suas decisões e seus documentos permanecem intactos e protegidos).
    // DIRECT-CONTRACT-MODEL-ADOPTION-01 — idem a minuta do `contrato` do contrato derivado (rascunho `contract:<id>`; a instrução não é tocada).
    if (params.subjectKind === "direta" && params.documentKind !== "extincao" && params.documentKind !== "contrato") {
      await assertDirectInstructionWritableTx(tx as unknown as ProcurementExecutor, params.organizationId, params.subjectId, "Composição por modelo institucional");
    }
    await params.beforeWrite?.(tx);
    // PROMPT 14.3.1 (Frente A) — PONTO DE CONSISTÊNCIA: antes de qualquer leitura/escrita, trava as minutas referenciadas e reconfirma a
    // referência exata do M1 (inclusive no replay/ressincronização). Mudou desde a validação ⇒ nada é gravado.
    if (m1.preliminaryDocRefs?.length) {
      if (!ports.drafts.confirmPreliminaryReferences) {
        throw preconditionFailed(TEMPLATE_COMPOSITION_FAILED, "PRELIMINARY_CONSISTENCY_UNAVAILABLE");
      }
      await ports.drafts.confirmPreliminaryReferences(params.organizationId, params.subjectId, m1.preliminaryDocRefs, tx);
    }
    const existing = await ports.manifests.getManifest(params.organizationId, m1.id, tx);
    if (existing) {
      if (existing.stage !== "GENERATION" || existing.manifestHash !== m1.manifestHash || existing.organizationId !== params.organizationId) {
        throw new TRPCError({ code: "CONFLICT", message: `${TEMPLATE_COMPOSITION_FAILED}: manifest ${m1.id} já existe com outro conteúdo (MANIFEST_HASH_MISMATCH)` });
      }
      // X → Y → X (gate do PR #342): conteúdo idêntico a uma composição anterior NÃO significa que a minuta está nela. O rascunho é
      // ressincronizado ao M1 reproduzido pelas MESMAS regras governadas (no-op se já vinculado; texto idêntico ⇒ vínculo; recomposição
      // governada ⇒ conteúdo, com CAS/confirmação/histórico; sem ela ⇒ CONFLICT). Nenhum M1 nem versão técnica nova.
      const changed = await ports.drafts.writeDraft({
        id: generatedDocumentId, organizationId: params.organizationId, subjectId: params.subjectId, documentType: params.documentType,
        title: params.title, content: composed.value.content.text, actorUserId: params.actorUserId, correlationId: params.correlationId,
        generationManifestId: m1.id, reuseExistingManifest: true, ...(subjectKey ? { subjectKey } : {}),
        ...(recompose ? { replace: recompose } : {}), ...(structuredParamsDigest !== undefined ? { structuredParamsDigest } : {}),
      }, tx);
      // `replayed` = nada mudou; rascunho ressincronizado ao M1 existente ⇒ não é replay (nenhum M1/versão nova, mas a minuta mudou).
      return { official: null, replayed: changed !== true, manifest: existing as GenerationManifest };
    }
    await ports.drafts.writeDraft({
      id: generatedDocumentId, organizationId: params.organizationId, subjectId: params.subjectId, documentType: params.documentType,
      title: params.title, content: composed.value.content.text, actorUserId: params.actorUserId, correlationId: params.correlationId,
      generationManifestId: m1.id, ...(subjectKey ? { subjectKey } : {}),
      ...(recompose ? { replace: recompose } : {}), ...(structuredParamsDigest !== undefined ? { structuredParamsDigest } : {}),
    }, tx);
    // M1 ANTES da versão `gerado`: o INSERT é convergente (o mesmo M1 concorrente/repetido ⇒ `created = false`) e só quem o
    // criou gera a versão oficial — repetir ou competir nunca duplica a versão `gerado` (o rascunho/M1 já a representam).
    const stored = await ports.manifests.insertGenerationManifest(m1, { actorUserId: params.actorUserId, correlationId: params.correlationId }, tx);
    if (!stored.created) return { official: null, replayed: true, manifest: m1 };
    const official = await generateOfficialDocument({
      organizationId: params.organizationId, businessDomain: businessDomainFor(params.documentKind, params.subjectKind), documentType: params.documentType,
      origin: params.subjectId, title: params.title, content: composed.value.content.text, author: String(params.actorUserId),
      // Frente B — linhagem POR SUJEITO (processo + contrato/parecer real): a versão `gerado` de um contrato nunca entra na linhagem de
      // outro, nem na linhagem do workspace do contrato (origem = workspace, sem sujeito) — e o endpoint genérico (sem instrumentId) não a alcança.
      ...(subjectKey ? { instrumentId: subjectKey } : {}),
      status: "gerado", correlationId: params.correlationId,
      metadata: {
        templateGenerationManifestId: m1.id, templateManifestHash: m1.manifestHash, templateRevisionId: m1.templateRevisionId,
        templateSemanticHash: m1.templateSemanticHash, composedOutputHash: m1.composedOutputHash,
        aiNarrativesPendingAcceptance: m1.aiNarratives.length, reviewNotice: TEMPLATE_REVIEW_NOTICE,
      },
    }, tx);
    return { official: { id: official.id, version: official.version, lineageId: official.lineageId }, replayed: false, manifest: m1 };
  }).catch(sourceUnavailableToPrecondition);

  log.info("template_composed", {
    organizationId: params.organizationId, generationManifestId: m1.id, templateRevisionId: m1.templateRevisionId,
    composedOutputHash: m1.composedOutputHash, replayed: written.replayed, correlationId: params.correlationId,
  });
  return {
    generationManifest: written.manifest, content: composed.value.content.text, composedOutputHash: m1.composedOutputHash,
    generatedDocumentId, officialDocument: written.official, replayed: written.replayed, reviewNotice: TEMPLATE_REVIEW_NOTICE,
  };
}

// ─── Emissão (revalidação canônica → M2 na transação da promoção) ────────────────────────────────────────────────

/**
 * Resultado da materialização do ato oficial para UM instante de emissão. Puro e síncrono: não lê relógio nem banco.
 */
export interface MaterializedTemplateIssuance {
  readonly issuanceManifest: IssuanceManifest;
  /**
   * Conteúdo OFICIAL final: o texto revisado com os campos de sistema do ciclo de vida (ex.: data de emissão) materializados NO ATO da
   * emissão. Igual ao conteúdo revisado quando o M1 não tem campos late-bound. Seu hash = `issuanceManifest.documentContentHash`.
   */
  readonly officialContent: string;
  readonly lifecycleBindings: readonly LifecycleBinding[];
  /** Grava o M2 na transação da promoção (repetida inteira pelo retry do SEM-084; o id do M2 é determinístico). */
  persist(link: { readonly officialDocumentId: string; readonly officialVersion: number }, tx: TemplateTxExecutor): Promise<void>;
}

/**
 * Plano de emissão PREPARADO (leituras/revalidações fora da transação). NÃO decide o instante oficial: quem abre a transação que
 * efetivamente commita a emissão captura `clock.now()` DENTRO da tentativa e chama `materializeForOfficialIssuance(instante)`.
 */
export interface TemplateIssuancePreparation {
  /** Relógio da emissão (o mesmo `ports.clock` dos Modelos Institucionais) — lido pela fronteira transacional, dentro da tentativa. */
  readonly clock: ClockPort;
  /** Instante REAL da revalidação canônica (fora da transação) — registrado no M2 como `canonicalRevalidation.checkedAt`, nunca falsificado. */
  readonly revalidatedAt: string;
  /** Data de emissão, hashes, bindings e M2 para ESTE instante oficial. Falha fechada (TRPCError) se o marcador late-bound foi adulterado. */
  materializeForOfficialIssuance(officialIssuanceAt: string): MaterializedTemplateIssuance;
}

/** Hook consumido por `promoteOfficialDocument`. `null` ⇒ o rascunho não foi composto por template. */
export interface PromotionTemplateIssuanceHook {
  prepare(input: {
    readonly organizationId: OrgId; readonly processId: string; readonly draftId: string;
    readonly content: string; readonly contentHash: string; readonly actorUserId: number; readonly correlationId: string;
  }): Promise<TemplateIssuancePreparation | null>;
}

/** Só as saídas que o M1 registrou: a execução assistida tem uma por campo e a minuta pode ter usado parte delas. */
const narrativesOf = (m1: GenerationManifest, outputs: readonly AiNarrativeOutput[]): AiNarrativeOutput[] =>
  outputs.filter((o) => m1.aiNarratives.some((n) => n.executionId === o.executionId && n.slotKey === o.slotKey));

/** Recompõe com as fontes ATUAIS a mesma revisão/rascunho/narrativas do M1 (para a revalidação). */
/**
 * `mode`: STRICT (padrão) na EMISSÃO — o hook exige as fontes completas (lacuna/decisão pendente ⇒ MISSING_REQUIRED, nunca texto digitado no
 * lugar da lacuna). PROGRESSIVE só na INSPEÇÃO da revisão (HOM20-COMP-01): a mesma regra da geração, para detectar drift/fonte alterada.
 */
async function recompose(ports: TemplatePorts, organizationId: OrgId, subjectId: string, m1: GenerationManifest, t: LoadedTemplate, narratives: readonly AiNarrativeOutput[], mode: "STRICT" | "PROGRESSIVE" = "STRICT", onDraftFacts?: (facts: readonly AppliedDraftFact[]) => void): Promise<ComposeResult<ComposedDocument>> {
  // M1 com referência PRELIMINAR: recompõe com a MESMA minuta exata (minuta alterada ⇒ PRELIMINARY_PIN_MISMATCH = desatualizada); os demais
  // documentos seguem a autoridade atual. A emissão desse M1 é recusada antes (PRELIMINARY_REFERENCE_NOT_ISSUABLE); aqui é só inspeção.
  const prelim = preliminaryPinsOf(m1);
  // Frente B — o sujeito pinado na composição vem do PRÓPRIO M1 (nunca "o contrato atual do processo"): revalidação sem SUBJECT_PIN_REQUIRED espúrio.
  const canonical = await loadCanonicalInputs(ports, organizationId, subjectId, t, undefined, prelim, m1.subjects, false,
    mode === "PROGRESSIVE" && progressiveScopeFor(t.identity.documentKind)?.absentItems === true, mode === "PROGRESSIVE");
  onDraftFacts?.(draftFactsOf(canonical.sources));
  return composeTemplate({
    organizationId, identity: t.identity, revision: t.revision, catalog: t.catalog,
    pin: { identityId: m1.templateIdentityId, revisionId: m1.templateRevisionId, semanticHash: m1.templateSemanticHash },
    sources: canonical.sources, officialDocuments: canonical.officialDocuments, aiNarratives: narratives,
    ...(Object.keys(canonical.preliminaryDocuments).length ? { preliminaryDocuments: canonical.preliminaryDocuments } : {}),
    identityFingerprint: canonical.identityFingerprint, generatedDocumentId: m1.generatedDocumentId, createdAt: m1.createdAt,
    ...(m1.subjects ? { subjects: m1.subjects } : {}),
    purpose: "REVALIDATION", draftMode: mode, ...rulesFor(t),
    // DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01 — a INSPEÇÃO (PROGRESSIVE) usa a mesma ampliação da geração; a EMISSÃO (STRICT) nunca a recebe.
    ...(mode === "PROGRESSIVE" && progressiveScopeFor(t.identity.documentKind) ? { progressiveScope: progressiveScopeFor(t.identity.documentKind) } : {}),
  });
}


// ─── Inspeção da revisão humana (somente leitura) ────────────────────────────────────────────────────────────────────

export interface TemplateReviewState {
  /** false ⇒ o rascunho não foi composto por modelo (nada a revisar por este caminho). */
  readonly composedByTemplate: boolean;
  readonly generationManifestId?: string;
  readonly templateRevisionId?: string;
  readonly unresolvedMarkers: { readonly count: number; readonly slots: readonly string[]; readonly samples: readonly string[] };
  readonly structuralDeviations: readonly { readonly blockId: string; readonly kind: StructuralDeviationKind; readonly acknowledged: boolean }[];
  /** Campos de SISTEMA do ciclo de vida (ex.: data de emissão): atribuídos no ato oficial da emissão — informativo, sem ação humana. */
  readonly lateBound?: readonly { readonly variable: string; readonly label: string; readonly message: string }[];
  readonly aiNarratives: readonly { readonly slotKey: string; readonly executionId: string; readonly outputHash: string; readonly label: string; readonly humanAccepted: boolean }[];
  /** E2 — trechos pendentes do modelo (slots de IA sem narrativa) e a resolução humana de cada um (mesma regra da emissão). */
  readonly slots?: readonly TemplateSlotView[];
  /**
   * PROMPT 14.3 — referências PRELIMINARES do M1 (minuta exata de outro documento ainda não emitido). Presentes ⇒ a emissão é recusada
   * (pendência SÓ DE EMISSÃO: a minuta pode ser revisada e exportada); `stale` ⇒ a minuta referenciada mudou desde a composição.
   */
  readonly preliminaryReferences?: readonly { readonly kind: string; readonly documentId: string; readonly revision: number; readonly draftStatus: string; readonly stale: boolean }[];
  /** Resultado da MESMA revalidação canônica da emissão (nenhum detector paralelo). */
  readonly revalidation: { readonly status: "PASSED" | "BLOCKED"; readonly issues: readonly { readonly code: string; readonly path: string; readonly message: string }[] };
  /** MINUTA PRIMEIRO — dados reaproveitados de outros registros do processo, com a origem (cada um também é pendência de emissão). */
  readonly draftFacts?: readonly AppliedDraftFact[];
  /** LICIGOV-FAST-DOC-JOURNEY-01 — fontes/autoridades que mudaram desde a composição (as mesmas chaves de `SOURCE_CHANGED`); ausente = nenhuma. */
  readonly changedAuthorities?: readonly string[];
  /** As fontes mudaram, mas a recomposição produz exatamente o mesmo texto: nada a atualizar na leitura (a emissão continua exigindo recompor). */
  readonly sameComposedText?: boolean;
  /** Linhas que a recomposição com os dados atuais traria e que o rascunho ainda não tem (amostra curta). */
  readonly changedExcerpts?: readonly string[];
  /**
   * OPERATIONAL-READINESS-02 (HF-VIS-01) — avisos de coerência NÃO vinculantes (ex.: forma de adjudicação apenas presumida pela estrutura
   * dos Itens). Não alteram o texto nem o status da revalidação; conflitos vinculantes continuam em `revalidation.issues`.
   */
  readonly coherenceNotices?: readonly { readonly code: string; readonly path: string; readonly message: string }[];
}

const SLOT_IN_MARKER_RE = /narrativa "([^"]+)"/;

export interface TemplateSlotView {
  readonly slotKey: string;
  readonly label: string;
  readonly state: SlotState;
  readonly reason: string | null;
  /** Trecho completa uma frase do modelo (em linha): uma linha, sem "não há conteúdo adicional". */
  readonly inline: boolean;
  readonly declaredNoneAllowed: boolean;
  /** Frase fixa registrada quando a pessoa declara que não há conteúdo adicional (só slots elegíveis). */
  readonly declaredNoneText: string | null;
  /** Revisão atual da resolução (0 = nenhuma) — o CAS do próximo registro. */
  readonly revision: number;
  readonly resolution: SlotResolutionType | null;
  readonly resolvedByName: string | null;
  readonly resolvedAt: string | null;
  /** Trecho atual localizado (para reapresentar à pessoa ao registrar novamente). */
  readonly currentText: string | null;
  /** Entorno do trecho no rascunho atual (onde e como o texto entra); `null` se o trecho não foi localizado. Só apresentação. */
  readonly context: { readonly before: string; readonly after: string } | null;
}

/** Visão por slot: a MESMA regra da emissão (`evaluateSlotResolutions`) sobre o texto composto e o conteúdo atual. */
function slotViews(organizationId: OrgId, manifestId: string, composedText: string, content: string, records: readonly SlotResolutionRecord[]): TemplateSlotView[] {
  return evaluateSlotResolutions({ organizationId, manifestId, composedText, issuedContent: content, resolutions: records }).map((c) => {
    const mark = pendingSlotMark(c.slotKey);
    const at = composedText.indexOf(mark);
    // Onde o trecho está no rascunho ATUAL: o marcador ou, se já resolvido, o trecho localizado pelas âncoras da última resolução.
    const markAt = content.indexOf(mark);
    const seg = markAt !== -1 ? { start: markAt, end: markAt + mark.length } : c.record ? locateSegment(content, c.record.prefix, c.record.suffix) : null;
    return {
      slotKey: c.slotKey, label: c.label, state: c.state, reason: c.reason,
      inline: at !== -1 && !isStandaloneSegment(composedText, at, at + mark.length),
      declaredNoneAllowed: c.declaredNoneAllowed, declaredNoneText: c.declaredNoneAllowed ? slotPolicy(c.slotKey).declaredNoneText : null,
      revision: c.record?.revision ?? 0, resolution: c.record?.resolution ?? null, resolvedByName: c.record?.resolvedByName ?? null,
      resolvedAt: c.record?.decidedAt ?? null, currentText: c.currentText,
      context: ((ctx) => (ctx && (ctx.before || ctx.after) ? ctx : null))(seg ? slotContext(content, seg.start, seg.end) : null),
    };
  });
}

/**
 * Estado de revisão do rascunho composto por modelo: marcadores pendentes, desvios estruturais (com reconhecimento), narrativas de IA e a
 * revalidação canônica. Usa as MESMAS peças da emissão (`recompose`, `revalidateForIssuance`, `structuralDeviationStatus`); só lê.
 */
export async function inspectTemplateReview(
  ports: TemplatePorts, input: { readonly organizationId: OrgId; readonly processId: string; readonly draftId: string; readonly content: string },
): Promise<TemplateReviewState> {
  const m1 = await ports.manifests.findGenerationManifestForDraft(input.organizationId, input.draftId);
  const markers = unresolvedMarkers(input.content);
  const markerView = {
    count: markers.length,
    slots: [...new Set(markers.map((m) => SLOT_IN_MARKER_RE.exec(m)?.[1]).filter((x): x is string => !!x))],
    samples: markers.slice(0, 5),
  };
  if (!m1 || m1.organizationId !== input.organizationId) {
    return { composedByTemplate: false, unresolvedMarkers: markerView, structuralDeviations: [], aiNarratives: [], revalidation: { status: "BLOCKED", issues: [] } };
  }
  await assertEnabled(ports, input.organizationId);
  const t = await loadExactTemplate(ports, input.organizationId, m1.templateIdentityId, m1.templateRevisionId);
  const outputs = m1.aiNarratives.length ? narrativesOf(m1, await ports.review.loadAiOutputs(input.organizationId, m1.aiNarratives.map((n) => n.executionId))) : [];
  const [humanEdits, aiAcceptances, acknowledgments, slotResolutions] = await Promise.all([
    ports.review.listHumanEdits(input.organizationId, m1.generatedDocumentId, m1.composedOutputHash),
    ports.review.listAiAcceptances(input.organizationId, m1.id),
    ports.review.listDeviationAcknowledgments(input.organizationId, m1.id),
    ports.review.listSlotResolutions(input.organizationId, m1.id),
  ]);
  const aiNarratives = m1.aiNarratives.map((n) => ({
    slotKey: n.slotKey, executionId: n.executionId, outputHash: n.outputHash, label: slotPolicy(n.slotKey).label,
    humanAccepted: aiAcceptances.some((a) => a.organizationId === input.organizationId && a.manifestId === m1.id && a.slotKey === n.slotKey && a.executionId === n.executionId && a.outputHash === n.outputHash),
  }));
  const prelimRefs = m1.preliminaryDocRefs ?? [];
  const prelimView = (staleKinds: ReadonlySet<string>) => prelimRefs.length
    ? { preliminaryReferences: prelimRefs.map((r) => ({ kind: r.kind, documentId: r.documentId, revision: r.revision, draftStatus: r.draftStatus, stale: staleKinds.has(r.kind) })) }
    : {};
  // Pendência SÓ DE EMISSÃO (mesma regra do hook): a referência preliminar precisa ser substituída pela oficial exata antes de emitir.
  const prelimIssues = prelimRefs.map((r) => ({
    code: PRELIMINARY_REFERENCE_NOT_ISSUABLE, path: `preliminary:${r.kind}`,
    message: `${r.kind}: referência à minuta preliminar (versão ${r.revision}); recomponha com a versão oficial emitida antes de emitir.`,
  }));
  let recomposition: ComposeResult<ComposedDocument>;
  let draftFacts: readonly AppliedDraftFact[] = [];
  try {
    recomposition = await recompose(ports, input.organizationId, input.processId, m1, t, outputs, "PROGRESSIVE", (facts) => { draftFacts = facts; });
  } catch (err) {
    if (err instanceof TemplateSourceUnavailableError) {
      // Minuta alterada (hash) OU parâmetros estruturados do TR divergentes da minuta (linhagem) ⇒ referência preliminar desatualizada.
      const stale = err.source.startsWith("preliminary:") ? new Set([err.source.slice("preliminary:".length)])
        : err.reason.startsWith("TR_PRELIMINARY_") ? new Set<string>(prelimRefs.map((r) => r.kind).filter((k) => k === "TR" || k === "PROJETO_BASICO")) : new Set<string>();
      // Sem recomposição, os trechos pendentes visíveis são os marcadores ainda presentes no rascunho (a emissão bloqueia de qualquer forma).
      return { composedByTemplate: true, generationManifestId: m1.id, templateRevisionId: m1.templateRevisionId, unresolvedMarkers: markerView, structuralDeviations: [], aiNarratives,
        lateBound: lateBoundView(m1.lateBound), slots: slotViews(input.organizationId, m1.id, input.content, input.content, slotResolutions), ...prelimView(stale),
        revalidation: { status: "BLOCKED", issues: [...prelimIssues, { code: "SOURCE_UNAVAILABLE", path: err.source, message: `${err.source} — ${err.reason}` }] } };
    }
    throw err;
  }
  const outcome = revalidateForIssuance({
    organizationId: input.organizationId, generation: m1, recomposition, issuedContent: input.content,
    humanEdits, aiAcceptances, acknowledgments, slotResolutions, checkedAt: ports.clock.now(),
  });
  const conference = await conferenceIssues(input.organizationId, input.processId, t, m1.subjects);
  const structuralDeviations = recomposition.ok
    ? structuralDeviationStatus(recomposition.value.structuralBlocks, recomposition.value.content.text, input.content, acknowledgments)
      .map((d) => ({ blockId: d.blockId, kind: d.kind, acknowledged: d.acknowledgmentRef !== null }))
    : [];
  const changed = recomposition.ok ? changedAuthorities(m1, recomposition.value.manifest) : [];
  return {
    composedByTemplate: true, generationManifestId: m1.id, templateRevisionId: m1.templateRevisionId, unresolvedMarkers: markerView, structuralDeviations, aiNarratives,
    ...(changed.length ? { changedAuthorities: changed, sameComposedText: recomposition.ok && recomposition.value.manifest.composedOutputHash === m1.composedOutputHash,
      ...(recomposition.ok ? { changedExcerpts: changedExcerpts(input.content, recomposition.value.content.text) } : {}) } : {}),
    lateBound: lateBoundView(m1.lateBound),
    slots: slotViews(input.organizationId, m1.id, recomposition.ok ? recomposition.value.content.text : input.content, input.content, slotResolutions),
    ...prelimView(new Set()),
    ...(draftFacts.length ? { draftFacts } : {}),
    coherenceNotices: coherenceNotices(recomposition),
    revalidation: ((issues) => (issues.length ? { status: "BLOCKED" as const, issues } : { status: "PASSED" as const, issues: [] }))([
      ...prelimIssues,
      ...(outcome.ok ? [] : outcome.issues.map((i) => ({ code: i.code, path: i.path, message: i.message }))),
      ...coherenceIssues(recomposition),
      ...draftGapIssues(recomposition),
      ...conference,
      ...draftFacts.map((f) => (f.suggestion
        ? { code: "PROFILE_DEFAULT_NOT_CONFIRMED", path: f.variable, message: `${f.label}: sugestão do Perfil de Licitações ainda não confirmada neste processo; confirme na preparação do Edital e recomponha antes de emitir.` }
        : { code: "DRAFT_FACT_NOT_REGISTERED", path: f.variable, message: `${f.label}: reaproveitado de ${f.origin}; registre o dado no documento antes de emitir.` })),
    ]),
  };
}

/** MINUTA-REUSE-01 (C) — a mesma regra na revisão e na emissão. Só documentos do processo (contrato, termo e parecer têm registro próprio). */
async function conferenceIssues(organizationId: OrgId, processId: string, t: LoadedTemplate, subjects: DocumentSubjectPins | undefined): Promise<{ code: string; path: string; message: string }[]> {
  if (subjects || !isCatalogV2(t.catalog)) return [];
  const used = new Set(referencedVariablesAny(t.revision.ast));
  return (await supersededConferences({ organizationId, processId, catalog: t.catalog })).filter((c) => used.has(c.variable)).map((c) => ({
    code: "PROPOSAL_SOURCE_SUPERSEDED", path: c.variable, message: `${c.label}: o documento importado mudou e o trecho que sustentou o registro não consta mais dele; confira na revisão do processo antes de emitir.`,
  }));
}

/**
 * HOM20-COMP-01 — lacunas da minuta progressiva (dado não informado / decisão pendente na ORIGEM) são pendência de EMISSÃO visível, mesmo
 * que a pessoa tenha digitado um texto no lugar do marcador: a emissão recompõe em STRICT e recusaria. O motivo aponta a origem.
 */
function draftGapIssues(recomposition: ComposeResult<ComposedDocument>): { code: string; path: string; message: string }[] {
  if (!recomposition.ok || !recomposition.value.draftGaps) return [];
  const g = recomposition.value.draftGaps;
  return [
    ...(g.invalidRegistry ?? []).map((v) => ({ code: "REGISTRY_VALUE_INVALID", path: v, message: `${v === "instituicao.municipioSite" ? WEBSITE_GUIDANCE : CNPJ_GUIDANCE} Corrija em ${IDENTITY_SETTINGS_PLACE} e recomponha antes de emitir.` })),
    ...g.missingValues.filter((v) => !g.invalidRegistry?.includes(v)).map((v) => ({ code: "DRAFT_GAP_MISSING_VALUE", path: v, message: `${v}: dado ainda não informado na origem; informe-o e recomponha antes de emitir.` })),
    ...g.pendingDecisions.map((v) => ({ code: "DRAFT_GAP_PENDING_DECISION", path: v, message: `${v}: decisão ainda não registrada; registre-a e recomponha antes de emitir.` })),
    ...g.missingTableCells.map((v) => ({ code: "DRAFT_GAP_TABLE_CELL", path: v, message: `${v}: coluna obrigatória incompleta na origem; complete-a e recomponha antes de emitir.` })),
  ];
}

/** Mesmas regras de coerência do hook de emissão (BUDGET × ITEMS e conflito de adjudicação), como pendência visível (sem valores). */
function coherenceIssues(recomposition: ComposeResult<ComposedDocument>): { code: string; path: string; message: string }[] {
  if (!recomposition.ok) return [];
  const c = assessBudgetItemsCoherence(recomposition.value.values);
  const adj = assessAdjudicationCoherence(recomposition.value.values);
  const adjIssue = adj.status === "CONFLICT" ? adjudicationCoherenceIssue(adj) : null;
  return [
    ...(c.status === "DIVERGENT"
      ? [{ code: BUDGET_ITEMS_DIVERGENT, path: "julgamento.valorEstimado", message: c.code === "ITEM_VALUES_MISSING"
        ? `Valor total estimado sem correspondência no quadro de itens (${c.itemsWithoutValue} de ${c.items} item(ns) sem valor estimado).`
        : "Valor total estimado diverge da soma dos valores do quadro de itens." }]
      : []),
    ...(adjIssue ? [adjIssue] : []),
    // MEI-DOC-JOURNEY-01 — quadro de itens × cláusulas de participação (só nos modelos com a cláusula de MEI).
    ...participationClauseIssues(recomposition.value.values),
  ];
}

/** HF-VIS-01 — aviso NÃO vinculante: forma de adjudicação renderizada só pela estrutura dos Itens, sem decisão confirmada. */
function coherenceNotices(recomposition: ComposeResult<ComposedDocument>): { code: string; path: string; message: string }[] {
  if (!recomposition.ok) return [];
  const adj = assessAdjudicationCoherence(recomposition.value.values);
  const notice = adj.status === "PRESUMED" ? adjudicationCoherenceIssue(adj) : null;
  return notice ? [notice] : [];
}

const lateBoundView = (refs: readonly { readonly variable: string }[] | undefined) =>
  (refs ?? []).map((r) => ({ variable: r.variable, label: LATE_BOUND_VARIABLES[r.variable]?.label ?? r.variable, message: `${LATE_BOUND_VARIABLES[r.variable]?.label ?? r.variable}: ${LATE_BOUND_VARIABLES[r.variable]?.pendingMessage ?? "atribuída pelo sistema no ato da emissão oficial"}.` }));

/** MINUTA-REUSE-01 (E) — o que a minuta de um documento usa HOJE: marcadores com a informação de que dependem, valores e textos propostos. */
export interface DocumentInformation {
  readonly catalog: AnyVariableCatalog;
  readonly composed: ComposedDocument;
  readonly draftFacts: readonly AppliedDraftFact[];
  readonly proposals: ReadonlyMap<string, AiNarrativeOutput>;
  /** `false` ⇒ ainda não há minuta por modelo: prévia com os dados atuais. */
  readonly fromDraft: boolean;
}

/** Só leitura. Com minuta por modelo, recompõe com as fontes atuais (a mesma peça da revisão); sem ela, usa a prévia da elaboração. */
export async function inspectDocumentInformation(ports: TemplatePorts, p: {
  readonly organizationId: OrgId; readonly processId: string; readonly draftId: string | null; readonly preview: GenerateTemplatedDocumentParams | null;
}): Promise<DocumentInformation | null> {
  const m1 = p.draftId ? await ports.manifests.findGenerationManifestForDraft(p.organizationId, p.draftId) : null;
  await assertEnabled(ports, p.organizationId);
  if (m1 && m1.organizationId === p.organizationId) {
    const t = await loadExactTemplate(ports, p.organizationId, m1.templateIdentityId, m1.templateRevisionId);
    const outputs = m1.aiNarratives.length ? narrativesOf(m1, await ports.review.loadAiOutputs(p.organizationId, m1.aiNarratives.map((n) => n.executionId))) : [];
    let draftFacts: readonly AppliedDraftFact[] = [];
    const r = await recompose(ports, p.organizationId, p.processId, m1, t, outputs, "PROGRESSIVE", (facts) => { draftFacts = facts; });
    return r.ok ? { catalog: t.catalog, composed: r.value, draftFacts, proposals: new Map(outputs.map((o) => [o.slotKey, o])), fromDraft: true } : null;
  }
  if (!p.preview) return null;
  const prep = await prepareComposition(p.preview, ports);
  return prep.composed.ok ? { catalog: prep.template.catalog, composed: prep.composed.value, draftFacts: prep.draftFacts, proposals: new Map(), fromDraft: false } : null;
}

export function createTemplateIssuanceHook(ports: TemplatePorts): PromotionTemplateIssuanceHook {
  return {
    async prepare(input) {
      const m1 = await ports.manifests.findGenerationManifestForDraft(input.organizationId, input.draftId);
      if (!m1) return null; // rascunho não composto por template: a promoção segue o caminho existente, sem M2.
      // Rascunho COMPOSTO por modelo: com o módulo desabilitado ele NÃO é emitido (sem M2/revalidação não há emissão templated).
      await assertEnabled(ports, input.organizationId);

      const blocked = (codes: string, detail: string): TRPCError => {
        log.warn("template_issuance_blocked", { organizationId: input.organizationId, generationManifestId: m1.id, codes, correlationId: input.correlationId });
        return preconditionFailed(TEMPLATE_ISSUANCE_BLOCKED, `${codes} — ${detail}`);
      };
      const m1Check = validateManifest(m1);
      if (!m1Check.ok || m1.stage !== "GENERATION" || m1.organizationId !== input.organizationId || m1.generatedDocumentId !== input.draftId) {
        throw blocked(m1Check.ok ? "MANIFEST_INVALID" : codesOf(m1Check.issues), "M1 inválido para este rascunho");
      }
      if (sha256Hex(input.content) !== input.contentHash) throw blocked("MANIFEST_HASH_MISMATCH", "hash do conteúdo a emitir não confere");
      const drift = await natureDriftIssue(ports, input.organizationId, input.processId, m1.templateIdentityId);
      if (drift) throw blocked("OBJECT_NATURE_CHANGED", drift);
      // PROMPT 14.3 — minuta composta com referência PRELIMINAR (ex.: TR ainda não emitido) NUNCA é emitida, nem com texto idêntico ao que a
      // versão oficial produziria: a pessoa recompõe com a referência OFICIAL exata (nova versão da minuta, novo M1) e só então emite.
      if ((m1.preliminaryDocRefs?.length ?? 0) > 0) {
        throw blocked(PRELIMINARY_REFERENCE_NOT_ISSUABLE, `a minuta referencia ${m1.preliminaryDocRefs!.map((r) => `${r.kind} (minuta preliminar, versão ${r.revision})`).join(", ")}; recomponha com a versão oficial emitida antes de emitir`);
      }
      // Emissão OFICIAL nunca carrega marcador pendente: narrativa de IA não redigida/aceita ou valor não informado. A pessoa resolve
      // (aceita a narrativa exata, informa o dado ou edita o texto com linhagem) ANTES de emitir.
      const residual = unresolvedMarkers(input.content);
      if (residual.length) throw blocked("UNRESOLVED_MARKERS", `${residual.length} marcador(es) pendente(s) no texto a emitir: ${residual.slice(0, 5).join("; ")}`);

      const t = await loadExactTemplate(ports, input.organizationId, m1.templateIdentityId, m1.templateRevisionId);
      const consistency = manifestRevisionIssues(m1, t.revision);
      if (consistency.length) throw blocked(codesOf(consistency), "M1 não corresponde à revisão exata");
      // MINUTA-REUSE-01 (C) — dado registrado a partir de trecho que não existe mais no documento importado: a conferência precisa ser refeita.
      const superseded = await conferenceIssues(input.organizationId, input.processId, t, m1.subjects);
      if (superseded.length) throw blocked("PROPOSAL_SOURCE_SUPERSEDED", superseded.map((i) => i.message).join(" "));

      // Narrativas de IA auditáveis: o texto recarregado precisa ser EXATAMENTE o registrado no M1.
      const outputs = m1.aiNarratives.length
        ? narrativesOf(m1, await ports.review.loadAiOutputs(input.organizationId, m1.aiNarratives.map((n) => n.executionId)))
        : [];
      for (const n of m1.aiNarratives) {
        const o = outputs.find((x) => x.executionId === n.executionId && x.slotKey === n.slotKey && x.organizationId === input.organizationId);
        if (!o || sha256Hex(o.text) !== n.outputHash) throw blocked("AI_NARRATIVE_NOT_ACCEPTED", `saída de IA do slot ${n.slotKey} ausente ou divergente do registrado`);
      }

      const [recomposition, humanEdits, aiAcceptances, acknowledgments, slotResolutions] = await Promise.all([
        // Fonte que deixou de estar disponível/íntegra (ex.: configuração corrompida, set normativo desativado) BLOQUEIA a emissão.
        recompose(ports, input.organizationId, input.processId, m1, t, outputs).catch((err: unknown) => {
          if (err instanceof TemplateSourceUnavailableError) throw blocked("SOURCE_UNAVAILABLE", `${err.source} — ${err.reason}`);
          throw err;
        }),
        ports.review.listHumanEdits(input.organizationId, m1.generatedDocumentId, m1.composedOutputHash),
        ports.review.listAiAcceptances(input.organizationId, m1.id),
        ports.review.listDeviationAcknowledgments(input.organizationId, m1.id),
        ports.review.listSlotResolutions(input.organizationId, m1.id),
      ]);
      // A revalidação acontece AQUI (fora da transação) e registra o seu PRÓPRIO instante. O instante OFICIAL da emissão NÃO nasce
      // aqui: é capturado pela fronteira transacional que commita o ato (ver `materializeForOfficialIssuance`).
      const revalidatedAt = ports.clock.now();
      const outcome = revalidateForIssuance({
        organizationId: input.organizationId, generation: m1, recomposition, issuedContent: input.content,
        humanEdits, aiAcceptances, acknowledgments, slotResolutions, checkedAt: revalidatedAt,
      });
      if (!outcome.ok) throw blocked(codesOf(outcome.issues), outcome.issues.map((i) => i.message).join(" "));
      // PROMPT 14.3 (Frente D) — coerência BUDGET × ITEMS reverificada sobre os valores ATUAIS da recomposição: apagar o marcador do texto não
      // libera a emissão enquanto a divergência existir na fonte (sem valores no erro; orçamento sigiloso ⇒ não aplicável).
      if (recomposition.ok) {
        const coherence = assessBudgetItemsCoherence(recomposition.value.values);
        if (coherence.status === "DIVERGENT") throw blocked(BUDGET_ITEMS_DIVERGENT, `valor total estimado incoerente com o quadro de itens (${coherence.code}); corrija a Pesquisa de Preços e recomponha`);
        // OPERATIONAL-READINESS-02 (HF-VIS-01) — forma de adjudicação CONFIRMADA diferente da renderizada pelo Edital: emissão recusada.
        const adj = assessAdjudicationCoherence(recomposition.value.values);
        if (adj.status === "CONFLICT") throw blocked(SELECTION_ADJUDICATION_CONFLICT, adjudicationCoherenceIssue(adj)!.message);
        const clauses = participationClauseIssues(recomposition.value.values);
        if (clauses.length) throw blocked(PARTICIPATION_CLAUSE_MISMATCH, clauses.map((i) => i.message).join(" "));
      }

      // Campos de SISTEMA late-bound (data de emissão): materializados no instante OFICIAL, antes do conteúdo oficial final e do seu hash.
      // Transformação do ciclo de vida (registrada no M2), distinta da edição humana revisada acima.
      const materialize = (officialIssuanceAt: string): MaterializedTemplateIssuance => {
        let officialContent = input.content;
        let lifecycleBindings: readonly LifecycleBinding[] = [];
        if ((m1.lateBound?.length ?? 0) > 0) {
          if (!isCatalogV2Late(t.catalog)) throw blocked("LATE_BOUND_TAMPERED", "campo late-bound exige catálogo tpl-catalog/2");
          const bound = bindLifecycleVariables(input.content, t.catalog, m1.lateBound!, officialIssuanceAt, issuanceDateOf(officialIssuanceAt));
          if (!bound.ok) throw blocked("LATE_BOUND_TAMPERED", bound.reason);
          officialContent = bound.text;
          lifecycleBindings = bound.bindings;
        }
        const m2 = buildIssuanceManifest(m1, outcome.value, officialIssuanceAt, lifecycleBindings);
        if (!m2.ok) throw blocked(codesOf(m2.issues), "M2 inválido");
        const issuanceManifest = m2.value;
        log.info("template_issuance_materialized", {
          organizationId: input.organizationId, generationManifestId: m1.id, issuanceManifestId: issuanceManifest.id,
          status: issuanceManifest.canonicalRevalidation.status, correlationId: input.correlationId,
        });
        return {
          issuanceManifest, officialContent, lifecycleBindings,
          persist: (link, tx) => ports.manifests.insertIssuanceManifest(issuanceManifest, link, { actorUserId: input.actorUserId, correlationId: input.correlationId }, tx),
        };
      };

      // Pré-checagem ANTES de abrir a transação (adulteração do marcador/M2 inválido bloqueia sem efeito): materialização de PROVA com o
      // instante da revalidação — descartada, nunca persistida e nunca usada como autoridade temporal.
      materialize(revalidatedAt);
      return { clock: ports.clock, revalidatedAt, materializeForOfficialIssuance: materialize };
    },
  };
}
