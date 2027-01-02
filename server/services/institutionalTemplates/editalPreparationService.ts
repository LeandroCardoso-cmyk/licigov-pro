/**
 * Preparação OPERACIONAL do Edital institucional (somente leitura) — ZERO_REENTRY, orientada por exceções.
 *
 * Para a revisão EXATA vinculada, classifica TODA variável do catálogo (`editalPreparationModel`), resolve o que o sistema já sabe
 * (autoridade canônica, projeções determinísticas, perfil institucional do órgão, decisões já registradas) e devolve só o que a
 * pessoa precisa decidir. Os descritores vêm do CATÁLOGO da revisão no servidor; o navegador não tem segunda cópia do modelo.
 * A ESCRITA continua nos endpoints governados existentes (`institutionalTemplates.governed.*` → `GovernedSourceService`); nada
 * aqui persiste nem decide.
 *
 *  - campos de autoridade canônica (`AUTHORITY_OWNED_PATHS`) e projeções aparecem como valor + origem (nunca como input);
 *  - campos pós-homologação (`pos.*`) e condicionais com a condição inativa ficam ocultos;
 *  - `requiredWhen` aqui é só para ocultar/mostrar: a autoridade final da condição é o composer (preflight/geração).
 */
import { processNumberParts, processYearOf } from "../../domain/institutionalTemplates/processYear";
import { getCurrentDecision } from "../../db/institutionalDecisions";
import { getProcess } from "../../db/procurement";
import { isCatalogV2 } from "../../domain/institutionalTemplates/astVersions";
import { conditionVariables, evaluateCondition2, type Cond2 } from "../../domain/institutionalTemplates/conditionalDsl2";
import {
  PreparationClassificationUnsupportedError, classifyVariable, RULE_LABEL, type PreparationClass, type VariableClassification,
} from "../../domain/institutionalTemplates/editalPreparationModel";
import type { EditalBoundaryParams } from "../../domain/institutionalTemplates/editalBridgeScope";
import {
  AUTHORITY_OWNED_PATHS, ORG_SCOPE_SOURCES, PROCESS_SCOPE_SOURCES, type GovernedParticipation, type GovernedScope,
} from "../../domain/institutionalTemplates/governedSources";
import type { OrgId } from "../../domain/institutionalTemplates/types";
import { CONTENT_PENDING_VARIABLES, isContentPendingVariable } from "../../domain/institutionalTemplates/contentPending";
import { BUDGET_SRP_VARIABLE } from "../../domain/institutionalTemplates/budgetAllocation";
import { isDeferredPublication, supportsGovernedDraftRecomposition, type VariableDef2, type VariableSource2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { PUBLICATION_VARIABLES, projectPublicationSchedule, type PublicationReadiness, type PublicationScheduleProjection } from "../../domain/institutionalTemplates/publicationSchedule";
import { presentationOf } from "../../domain/institutionalTemplates/editalPresentation";
import { resolveProcurementContext } from "../canonicalContextService";
import { snapshotInstitutionalIdentity } from "../institutionalIdentityService";
import { PROJECTION_BY_VARIABLE, isCanonicalProjection } from "../../domain/institutionalTemplates/canonicalProjectionPolicy";
import { editalDefinitionDocument, type EditalDefinitionDocument } from "./templateCompositionService";
import { DEFINITION_DOCUMENT, type DefinitionDocumentKind } from "../../domain/institutionalTemplates/definitionDocument";
import { resolveEditalTemplate, type BridgeDeps, type EditalTemplateResolution } from "./editalBridgeService";
import { resolveEditalProjections, type ProjectedValue } from "./editalProjections";
import { checkPreliminaryTrLineage, checkTrStructuredLineage, definitionLineageMessage, loadContextReuse, type ContextReuse } from "./editalContextReuse";
import { pinPreliminaryDocuments, preliminaryStructuredParamsDigest } from "./preliminaryReferenceService";
import type { PreliminaryDocumentPin } from "../../domain/institutionalTemplates/preliminaryReference";
import { AUTHORITY_CLASSES, ROLE_LABEL, isDefaultEligible, type AuthorityClass, type EntryPoint } from "../../domain/institutionalTemplates/editalAuthorityMatrix";
import { ALWAYS_DERIVED, DERIVED_VARIABLES } from "../../domain/institutionalTemplates/certameAuthority";
import { LATE_BOUND_VARIABLES, isLateBoundVariable } from "../../domain/institutionalTemplates/lifecycleLateBound";
import { GOVERNED_ORG_SUBJECT, readGovernedRecord, type GovernedRecord } from "./governedFieldsStore";
import { TemplateSourceUnavailableError, type RequestedOfficialPin, type RequestedPreliminaryPin } from "./ports";
import type { OfficialDocumentPin } from "../../domain/institutionalTemplates/composer";

export type FieldStatus =
  | "AUTO"                 // resolvido pelo sistema (autoridade canônica ou projeção determinística)
  | "ORG_REUSED"           // reutilizado do perfil institucional vigente do órgão
  | "DECIDED"              // decisão humana já registrada para este processo
  | "PENDING"              // precisa de você (obrigatório e aplicável, ainda sem valor)
  | "OPTIONAL"             // opcional, sem valor (decisões que ativam campos adicionais ficam aqui)
  | "DEFERRED"             // dado de PUBLICAÇÃO (catálogo: DEFERRED_PUBLICATION) ainda sem valor: NÃO bloqueia a composição nem é decisão pendente
  | "AWAITING"             // depende de outra decisão ainda não registrada (ex.: divulgação do orçamento)
  | "UPSTREAM"             // valor vindo dos Parâmetros estruturados do TR (informado uma vez, no TR)
  | "ORG_DEFAULT"          // padrão institucional EXPLÍCITO aplicado (pode ser alterado neste processo)
  | "PENDING_TR"           // depende de parâmetro estruturado do TR ainda não confirmado (informe no TR)
  | "PROFILE_INCOMPLETE"   // depende do Perfil institucional de Licitações (papel/política ausente ou vencido)
  | "PENDING_SOURCE"       // autoridade DERIVADA ainda sem dado na ORIGEM (plataforma, itens, orçamento): resolva LÁ (`fix`), nunca no Edital
  | "CONTENT_PENDING"      // LICIGOV-FAST PR-2: informação do processo ainda não registrada (ex.: dotação) — pendência INFORMATIVA, NÃO bloqueia
  | "NOT_APPLICABLE"       // LICIGOV-FAST PR-2: dispensável nesta configuração (ex.: dotação em registro de preços), com o fundamento na origem
  | "CANONICAL_UNRESOLVED" // a autoridade canônica existe mas está incompleta (resolva na própria autoridade)
  | "HIDDEN_CONDITIONAL"   // condição inativa
  | "HIDDEN_POST_AWARD";   // pós-homologação

export interface PreparationOrigin {
  readonly label: string;
  /** Referência explicável (documentId/version/hash/revisão…). */
  readonly ref?: Readonly<Record<string, string | number>>;
}

export interface PreparationField {
  readonly name: string;
  readonly source: VariableSource2;
  readonly path: string;
  readonly type: string;
  readonly description: string;
  readonly required: boolean;
  /** `true` quando a obrigatoriedade depende de outra decisão (informativo; a autoridade é o servidor). */
  readonly conditional: boolean;
  readonly requiredWhenVariables: readonly string[];
  /** Política de completude do catálogo (dado de publicação diferido). Ausente = comportamento comum. */
  readonly completionPolicy?: "DEFERRED_PUBLICATION";
  /** Pergunta operacional ao servidor público (camada de apresentação; a semântica do catálogo não muda). */
  readonly question?: string;
  /** Condição (DSL v2) que torna o campo obrigatório: permite à tela mostrar/ocultar ao vivo; a autoridade final é o composer. */
  readonly requiredWhen?: Cond2;
  readonly enumValues?: readonly string[];
  readonly itemType?: string;
  readonly columns?: readonly { readonly key: string; readonly type: string; readonly label: string; readonly required: boolean }[];
  /** Há valor DECLARADO (governado) armazenado para este caminho. */
  readonly hasValue: boolean;
  readonly currentValue?: unknown;
  readonly class: PreparationClass;
  readonly rule: VariableClassification["rule"];
  /** Classe operacional da Authority Matrix e ponto de entrada quando o dado ainda não existe. */
  readonly authority: AuthorityClass;
  readonly entry: VariableClassification["entry"];
  readonly status: FieldStatus;
  /** Motivo explícito (papel vencido/ausente, padrão incompatível, parâmetro do TR inválido). */
  readonly reason?: string;
  /** Fonte da decisão/valor (cargo, valor reaproveitado) para explicabilidade expansível. */
  readonly canOverrideDefault?: boolean;
  /** Pode virar PADRÃO institucional por ação humana explícita (Authority Matrix). */
  readonly defaultEligible?: boolean;
  /** A pessoa pode digitar este valor (falso para AUTO/ORG_REUSED somente leitura na tela principal). */
  readonly editable: boolean;
  /** Valor a exibir (explicabilidade): canônico/projetado/reutilizado/decidido. Ausente em pendências. */
  readonly displayValue?: unknown;
  readonly origin?: PreparationOrigin;
  /**
   * Havia um valor governado LEGADO neste caminho, hoje coberto por autoridade canônica/projeção: ele é preservado no ledger como
   * história, mas IGNORADO (nunca promovido a autoridade). Explicabilidade técnica; não é editável nem entra na composição.
   */
  readonly shadowedLegacy?: boolean;
}

export type TrPinState =
  | { readonly state: "NOT_SELECTED" }
  | { readonly state: "VALID"; readonly ref: { readonly documentId: string; readonly version: number; readonly contentHash: string } }
  | { readonly state: "INVALID"; readonly code: string }
  /** PROMPT 14.3 — minuta EXATA do TR (preliminar, ainda não emitida): projeções e reuso valem para a MINUTA; a emissão exige o TR oficial. */
  | { readonly state: "PRELIMINARY"; readonly ref: { readonly documentId: string; readonly revision: number; readonly contentHash: string } };

export interface PreparationSection {
  readonly source: VariableSource2;
  readonly scope: GovernedScope;
  readonly fields: readonly PreparationField[];
  /** Obrigatórios aplicáveis sem valor (status PENDING). */
  readonly pendingRequired: number;
}

export interface CanonicalReadOnlyField {
  readonly name: string;
  readonly source: VariableSource2;
  readonly path: string;
  readonly type: string;
  readonly description: string;
  readonly status: FieldStatus;
  readonly displayValue?: unknown;
  readonly origin: PreparationOrigin;
  /** Classe de autoridade e ONDE resolver quando falta (deep-link da tela). */
  readonly authority?: AuthorityClass;
  readonly entry?: EntryPoint;
  readonly reason?: string;
}

export type SummaryGroupId = "institucional" | "politicas" | "processo" | "tr" | "itens" | "certame" | "normativo";
export interface SummaryGroup {
  readonly id: SummaryGroupId;
  readonly title: string;
  /** Campos aplicáveis (não ocultos, obrigatórios ou com valor). */
  readonly total: number;
  readonly resolved: number;
  readonly reused: number;
  readonly pending: number;
  /** Itens bloqueados por autoridade incompleta fora desta tela (ex.: Itens da contratação). */
  readonly blockedCanonical: number;
}

export interface PreparationMetrics {
  readonly TOTAL_TEMPLATE_FIELDS: number;
  readonly AUTO_RESOLVED: number;
  readonly ORG_REUSED: number;
  readonly TR_PROJECTED: number;
  readonly DECIDED: number;
  readonly CONDITIONAL_HIDDEN: number;
  readonly POST_AWARD_HIDDEN: number;
  readonly OPTIONAL_HIDDEN: number;
  readonly MANUAL_DECISIONS_VISIBLE: number;
  /** Valores legados do ledger ignorados por haver autoridade canônica/projeção (preservados como história). */
  readonly LEGACY_SHADOWED: number;
  /** CONTEXT_REUSE 2.0 */
  readonly UPSTREAM_TR_REUSED: number;
  readonly TR_PENDING: number;
  readonly PROFILE_INCOMPLETE: number;
  readonly ORG_ROLES_REUSED: number;
  readonly ORG_POLICIES_REUSED: number;
  readonly ORG_DEFAULTS_APPLIED: number;
  /** PR #288 — o que o sistema resolveu SEM reentrada, por autoridade de origem. */
  readonly AUTO_FROM_PLATFORM: number;
  readonly AUTO_FROM_PRICE_RESEARCH: number;
  readonly AUTO_FROM_ITEMS: number;
  readonly AUTO_FROM_CERTAME_CONFIG: number;
  readonly AUTO_FROM_SCHEDULE: number;
  readonly AUTO_FROM_LIFECYCLE: number;
  /** Decisões GENUINAMENTE independentes ainda visíveis (obrigatórias, aplicáveis e sem valor). */
  readonly TRUE_NEW_DECISIONS_VISIBLE: number;
  /** Pendências cuja resolução é NA ORIGEM (plataforma, itens, orçamento, cadastro), não no Edital. */
  readonly PENDING_IN_SOURCE: number;
  /** Dados de PUBLICAÇÃO diferidos ainda sem valor: fora das decisões pendentes e de qualquer bloqueio de composição. */
  readonly DEFERRED_PUBLICATION: number;
  readonly BY_AUTHORITY: Readonly<Record<AuthorityClass, number>>;
  readonly BY_CLASS: Readonly<Record<PreparationClass, number>>;
}

export type EditalPreparationState =
  | { readonly status: "UNAVAILABLE"; readonly resolution: EditalTemplateResolution["status"]; readonly reason: string }
  | {
    readonly status: "READY_FOR_PREPARATION";
    readonly revisionId: string; readonly catalogVersion: string;
    /** `expectedRevision` (CAS) do registro governado INTEIRO de cada escopo; 0 = nenhum registro ainda. */
    readonly revisions: { readonly process: number; readonly organization: number; readonly budget: number };
    readonly budgetDisclosure: "publico" | "sigiloso" | null;
    readonly participation: GovernedParticipation | null;
    /** Regime de participação dos itens é exigido pelo quadro de itens do modelo e ainda sem valor. */
    readonly participationPending: boolean;
    /** TR oficial EXATO usado nas projeções do TR: sem pin válido não há projeção do TR (nunca "o último"). */
    readonly trPin: TrPinState;
    /** PORT-04 — documento que define o objeto neste Edital. Fora de `FIXED`, a minuta pode ser composta antes de ele existir (lacuna explícita). */
    readonly definitionDocument: EditalDefinitionDocument;
    readonly sections: readonly PreparationSection[];
    /** Valores conhecidos por NOME de variável (decisões registradas + projeções + divulgação): base da avaliação ao vivo das condições. */
    readonly facts: Readonly<Record<string, unknown>>;
    /** Campos resolvidos pelo sistema (autoridade canônica / projeção): somente leitura, com origem. */
    readonly canonicalFields: readonly CanonicalReadOnlyField[];
    /** Perfil institucional do órgão: revisão/hash vigentes (lineage do que é reutilizado). */
    readonly orgProfile: { readonly revision: number; readonly hash: string | null } | null;
    /** CONTEXT_REUSE 2.0 — o que falta FORA desta tela (TR estruturado / Perfil de Licitações), com o motivo. */
    readonly upstream: {
      readonly trDigest: string;
      readonly trPending: readonly { readonly name: string; readonly description: string; readonly reason?: string }[];
      readonly profilePending: readonly { readonly name: string; readonly description: string; readonly reason: string; readonly role?: string }[];
      /** Pendências NA ORIGEM (Perfil da plataforma, Itens, Pesquisa de Preços): cada uma com o `fix` (onde resolver). */
      readonly sourcePending: readonly { readonly name: string; readonly description: string; readonly reason: string; readonly fix: EntryPoint }[];
      /**
       * LICIGOV-FAST PR-2 — pendências INFORMATIVAS (não bloqueiam composição nem emissão): o documento traz o marcador governado até o
       * dado ser registrado; `providedBy` orienta quem costuma fornecê-lo; `fix` = onde registrar (uma vez, para todos os documentos).
       */
      readonly contentPending: readonly {
        readonly name: string; readonly description: string; readonly reason: string; readonly fix: EntryPoint; readonly providedBy: string;
        /** Momento em que o dado passa a ser indispensável (orientação, não gate): formalização da contratação ou publicação do edital. */
        readonly neededBefore: "CONTRACTING" | "PUBLICATION";
      }[];
    };
    readonly summary: { readonly groups: readonly SummaryGroup[]; readonly reusedAutomatically: number; readonly pendingDecisions: number };
    readonly metrics: PreparationMetrics;
    /**
     * PublicationReadiness + projeção estável do cronograma (derivadas do estado; NÃO bloqueiam a composição). `deferredPolicy` = o catálogo
     * da revisão vinculada declara os dados de publicação como DEFERRED_PUBLICATION. Ausente quando o catálogo não tem nenhum deles.
     */
    readonly publication?: {
      readonly deferredPolicy: boolean;
      readonly schedule: PublicationScheduleProjection;
      readonly readiness: PublicationReadiness;
    };
    /**
     * Capabilities DERIVADAS do catálogo da revisão vinculada (informativo para a tela; o SERVIDOR reaplica o gate na composição).
     * `governedDraftRecomposition` = a revisão declara dados de publicação diferidos ⇒ preencher depois recompõe o rascunho (nova versão).
     */
    /** `progressiveDraft` (HOM20-COMP-01): a minuta compõe com lacunas explícitas; perfil, origem e decisões bloqueiam só a EMISSÃO. */
    readonly capabilities: { readonly governedDraftRecomposition: boolean; readonly progressiveDraft: boolean };
  };

/** Descritor serializável da variável (a tela não tem segunda cópia do catálogo). */
export function describeVariable(v: VariableDef2) {
  const requiredWhenVariables = v.requiredWhen ? [...new Set(conditionVariables(v.requiredWhen))].sort() : [];
  // Rótulo/pergunta OPERACIONAIS por variável (apresentação; o catálogo publicado não é alterado — o texto técnico fica nos detalhes).
  const presentation = presentationOf(v.name);
  return {
    name: v.name, source: v.source, path: v.path, type: v.type, description: presentation?.label ?? (v.description ?? "").replace(/\s*\[[^\]]*\]\s*$/, ""),
    ...(presentation?.question ? { question: presentation.question } : {}), ...(v.completionPolicy ? { completionPolicy: v.completionPolicy } : {}),
    required: v.required, conditional: !!v.requiredWhen, requiredWhenVariables, ...(v.requiredWhen ? { requiredWhen: v.requiredWhen } : {}),
    ...(v.enumValues ? { enumValues: v.enumValues } : {}), ...(v.itemType ? { itemType: v.itemType } : {}),
    ...(v.columns ? { columns: v.columns.map((col) => ({ key: col.key, type: col.type, label: col.label, required: col.required !== false })) } : {}),
  };
}

/**
 * A4 (pós-homologação H5) — "exigido quando…" em linguagem operacional, a partir da condição `requiredWhen` do catálogo (puro; o catálogo
 * publicado não muda). Usa o rótulo de apresentação da variável da condição (ex.: "Sistema de Registro de Preços (SRP): Sim"). Condição
 * composta ⇒ cita as variáveis envolvidas. `null` quando a variável não é condicional.
 */
export function requiredWhenHint(v: Pick<VariableDef2, "requiredWhen">, catalog: { vars: readonly VariableDef2[] }): string | null {
  if (!v.requiredWhen) return null;
  const labelOf = (name: string) => { const d = catalog.vars.find((x) => x.name === name); return d ? describeVariable(d).description || name : name; };
  const valueText = (x: unknown) => (x === true ? "Sim" : x === false ? "Não" : String(x));
  const c = v.requiredWhen as { op: string; var?: string; value?: unknown; values?: readonly unknown[] };
  if (c.op === "eq" && c.var) return `${labelOf(c.var)}: ${valueText(c.value)}`;
  if (c.op === "in" && c.var && c.values) return `${labelOf(c.var)}: ${c.values.map(valueText).join(" ou ")}`;
  if (c.op === "present" && c.var) return `${labelOf(c.var)} informado(a)`;
  const vars = [...new Set(conditionVariables(v.requiredWhen))].sort();
  return `configuração específica do processo (${vars.map(labelOf).join("; ")})`;
}

const SOURCE_ORDER: readonly VariableSource2[] = ["IDENTITY", "POLICY", "PROCESS", "TR", "CERTAME_CONFIG", "ITEMS", "BUDGET", "NORMATIVE", "LIFECYCLE"];
const GOVERNABLE = new Set<string>([...PROCESS_SCOPE_SOURCES, ...ORG_SCOPE_SOURCES]);
const scopeOf = (source: VariableSource2): GovernedScope => ((ORG_SCOPE_SOURCES as readonly string[]).includes(source) ? "ORG" : "PROCESS");
const isOwned = (v: VariableDef2): boolean => (AUTHORITY_OWNED_PATHS[v.source] ?? []).includes(v.path);

const GROUP_OF: Readonly<Partial<Record<VariableSource2, SummaryGroupId>>> = {
  IDENTITY: "institucional", POLICY: "politicas", PROCESS: "processo", TR: "tr", ITEMS: "itens", BUDGET: "itens",
  CERTAME_CONFIG: "certame", NORMATIVE: "normativo", LIFECYCLE: "normativo",
};
const GROUP_TITLE: Readonly<Record<SummaryGroupId, string>> = {
  institucional: "Dados institucionais", politicas: "Políticas do órgão", processo: "Processo", tr: "TR oficial",
  itens: "Itens e orçamento", certame: "Configuração do certame", normativo: "Fundamentos normativos e ciclo de vida",
};
const GROUP_ORDER: readonly SummaryGroupId[] = ["institucional", "processo", "tr", "itens", "certame", "politicas", "normativo"];

const ORIGIN_LABEL: Readonly<Partial<Record<EntryPoint, string>>> = {
  PLATFORM_PROFILE: "Configure no Perfil da plataforma", ITEMS: "Defina em Itens da contratação", PRICE_RESEARCH: "Registre na Pesquisa de Preços",
  PROCESS_BUDGET: "Informe nos Dados orçamentários do processo",
  ORG_REGISTRY: "Corrija o cadastro do órgão", REQUESTING_UNIT: "Corrija a unidade requisitante",
};
const originLabelOf = (entry: EntryPoint): string => ORIGIN_LABEL[entry] ?? "Resolva na origem do dado";
/** Fundamento exibido quando a dotação não se aplica ao Edital (registro de preços). Não presume o regulamento federal para o município. */
export const NOT_APPLICABLE_SRP_LABEL = "Não aplicável no Edital: em registro de preços, a dotação é indicada na formalização de cada contratação, conforme o regulamento de SRP aplicável ao órgão.";

function storedValue(source: VariableSource2, path: string, process: GovernedRecord | null, org: GovernedRecord | null): unknown {
  const rec = scopeOf(source) === "ORG" ? org : process;
  const section = rec?.payload.sections[source] as Record<string, unknown> | undefined;
  return section && Object.prototype.hasOwnProperty.call(section, path) ? section[path] : undefined;
}

const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

export async function getEditalPreparationState(
  deps: BridgeDeps, organizationId: OrgId, processId: string, params: EditalBoundaryParams, trPin?: RequestedOfficialPin,
  trDraftPin?: RequestedPreliminaryPin,
  /** PORT-04 — o Projeto Básico escolhido, no modelo que o admite como documento que define o objeto. */
  projetoBasico?: { readonly official?: RequestedOfficialPin; readonly preliminary?: RequestedPreliminaryPin },
): Promise<EditalPreparationState> {
  const resolution = await resolveEditalTemplate(deps, organizationId, params);
  if (resolution.status !== "BOUND" || !deps.ports) {
    return { status: "UNAVAILABLE", resolution: resolution.status, reason: "a preparação existe apenas quando um modelo institucional publicado está vinculado ao escopo do Edital" };
  }
  const revision = await deps.ports.repository.getRevision(organizationId, resolution.template.revisionId);
  const catalog = revision ? deps.ports.catalog.byVersion(revision.variableCatalogVersion) : null;
  if (!revision || revision.organizationId !== organizationId || !catalog || !isCatalogV2(catalog)) {
    return { status: "UNAVAILABLE", resolution: "INVALID", reason: "revisão vinculada ou catálogo tpl-catalog/2 indisponível" };
  }
  // Classificação EXAUSTIVA: variável/fonte sem política explícita falha fechado (nunca vira decisão humana por omissão).
  let classes: Map<string, VariableClassification>;
  try { classes = new Map(catalog.vars.map((v) => [v.name, classifyVariable(v)])); } catch (e) {
    if (e instanceof PreparationClassificationUnsupportedError) return { status: "UNAVAILABLE", resolution: "INVALID", reason: e.message };
    throw e;
  }
  // PORT-04 — documento que define o objeto: TR (modelo com TR incondicional) ou o do ramo registrado no processo. O pino de ramo não escolhido
  // não vale como seleção; sem decisão registrada nenhum documento é pedido.
  const definition = await editalDefinitionDocument(deps.ports, organizationId, processId, resolution.template.identityId, revision.id);
  const kind: DefinitionDocumentKind = definition.kind ?? "TR";
  if (definition.state !== "FIXED") {
    trPin = definition.kind === null ? undefined : definition.kind === "TR" ? trPin : projetoBasico?.official;
    trDraftPin = definition.kind === null ? undefined : definition.kind === "TR" ? trDraftPin : projetoBasico?.preliminary;
  }
  const docLabel = DEFINITION_DOCUMENT[kind].short;
  // TR EXATO: a projeção do TR só existe para um pin válido (a MESMA validação da geração); stale/divergente ⇒ sem projeção.
  let trPinState: TrPinState = { state: "NOT_SELECTED" };
  let official: Partial<Record<DefinitionDocumentKind, OfficialDocumentPin>> | undefined;
  if (trPin) {
    try {
      const pinned = await deps.ports.canonical.pinOfficialDocuments(organizationId, processId, [kind], { [kind]: trPin });
      if (pinned[kind]) { official = { [kind]: pinned[kind] }; trPinState = { state: "VALID", ref: { documentId: trPin.documentId, version: trPin.version, contentHash: trPin.contentHash } }; }
    } catch (e) {
      if (!(e instanceof TemplateSourceUnavailableError)) throw e;
      trPinState = { state: "INVALID", code: e.reason };
    }
  }
  // PROMPT 14.3 — minuta EXATA do TR (somente quando não há TR oficial escolhido): a MESMA validação da composição.
  let preliminary: Partial<Record<DefinitionDocumentKind, PreliminaryDocumentPin>> | undefined;
  // Mesma regra da composição/preflight: TR oficial E minuta juntos ⇒ inválido (nunca um deles ignorado em silêncio).
  if (trPin && trDraftPin) { official = undefined; trPinState = { state: "INVALID", code: "OFFICIAL_AND_PRELIMINARY_PIN" }; }
  if (!trPin && trDraftPin) {
    try {
      const pinned = await pinPreliminaryDocuments(organizationId, processId, [kind], { [kind]: trDraftPin });
      const pin = pinned[kind];
      if (pin) { preliminary = { [kind]: pin }; trPinState = { state: "PRELIMINARY", ref: { documentId: pin.documentId, revision: pin.revision, contentHash: pin.contentHash } }; }
    } catch (e) {
      if (!(e instanceof TemplateSourceUnavailableError)) throw e;
      trPinState = { state: "INVALID", code: e.reason };
    }
  }
  // Registro corrompido/fora do contrato do catálogo propaga como erro (fail-closed): nunca é "consertado" aqui.
  const readRecord = (scope: GovernedScope, subject: string) => readGovernedRecord(organizationId, scope, subject, catalog);
  const [processRec, orgRec, budget, projections, process, identity, ctx] = await Promise.all([
    readRecord("PROCESS", processId),
    readRecord("ORG", GOVERNED_ORG_SUBJECT),
    getCurrentDecision(null, organizationId, "procurement.budget_disclosure", processId),
    resolveEditalProjections(organizationId, processId, catalog, official, preliminary).catch((e: unknown) => {
      if (e instanceof TemplateSourceUnavailableError) { trPinState = { state: "INVALID", code: e.reason }; return new Map<string, ProjectedValue>(); }
      throw e;
    }),
    getProcess(processId, organizationId).catch(() => null),
    snapshotInstitutionalIdentity(organizationId).catch(() => null),
    resolveProcurementContext({ organizationId, processId }).catch(() => null),
  ]);
  const disclosure: "publico" | "sigiloso" | null = budget?.outcome === "publico" || budget?.outcome === "sigiloso" ? budget.outcome : null;
  // Reuso de contexto (parâmetros do TR, papéis e padrões do Perfil de Licitações): MESMA resolução da composição.
  let reuse: ContextReuse = await loadContextReuse({
    organizationId, processId, catalog, orgRecord: orgRec, asOf: deps.now().slice(0, 10), processRecord: processRec,
  });
  // INVARIANTE: TR oficial exato + parâmetros estruturados do MESMO snapshot. Divergente ⇒ os parâmetros atuais NÃO são reaproveitados
  // (o Edital não mistura TR v1 com parâmetros posteriores) e o preflight bloqueia; a pessoa revisa/emite a versão correspondente do TR.
  let trLineageBad = false;
  let trLineageMessage = definitionLineageMessage(kind, "OFFICIAL");
  if (trPinState.state === "VALID" && official?.[kind]) {
    const bad = await checkTrStructuredLineage(organizationId, official[kind]!, reuse);
    if (bad) {
      trLineageBad = true;
      trPinState = { state: "INVALID", code: bad };
      reuse = { ...reuse, values: new Map([...reuse.values].filter(([, v]) => v.kind !== "TR_PARAM")) };
    }
  } else if (trPinState.state === "PRELIMINARY" && preliminary?.[kind]) {
    // Mesma invariante para a MINUTA do TR: parâmetros estruturados só da MESMA minuta exata (marcador da geração = digest atual).
    const bad = checkPreliminaryTrLineage(await preliminaryStructuredParamsDigest(organizationId, preliminary[kind]!), reuse);
    if (bad) {
      trLineageBad = true;
      trLineageMessage = definitionLineageMessage(kind, "PRELIMINARY");
      trPinState = { state: "INVALID", code: bad };
      reuse = { ...reuse, values: new Map([...reuse.values].filter(([, v]) => v.kind !== "TR_PARAM")) };
    }
  }

  // ── valores conhecidos por NOME (base da avaliação das condições): decisão registrada + canônico + projeção ──────────
  const known = new Map<string, unknown>();
  for (const v of catalog.vars) {
    const c = classes.get(v.name)!;
    if (c.class === "POST_AWARD") continue;
    if (!isOwned(v)) {
      const stored = storedValue(v.source, v.path, processRec, orgRec);
      const proj = projections.get(v.name);
      const ru = reuse.values.get(v.name);
      // Autoridade ÚNICA por variável: projeção CANONICAL ignora o ledger; projeção do TR exato vence a decisão humana; papel do
      // Perfil e parâmetro estruturado do TR vencem o valor governado legado; padrão institucional só preenche o que falta.
      if (proj) known.set(v.name, proj.value);
      else if (ru && ru.kind !== "ORG_DEFAULT") known.set(v.name, ru.value);
      else if (!isCanonicalProjection(v.name) && !ALWAYS_DERIVED(v.name) && !isEmpty(stored) && !reuse.reopenedDefaults?.has(v.name)) known.set(v.name, stored);
      else if (ru?.kind === "ORG_DEFAULT") known.set(v.name, ru.value);
    }
  }
  if (disclosure && catalog.vars.some((v) => v.name === "controle.orcamentoSigilosoSimNao")) known.set("controle.orcamentoSigilosoSimNao", disclosure === "sigiloso");

  const facts = Object.fromEntries(known);

  // Condição inativa ⇒ o valor guardado de uma variável condicional NÃO conta (propaga a cadeia até estabilizar).
  const inactive = new Set<string>();
  for (let round = 0; round < 12; round++) {
    let changed = false;
    for (const v of catalog.vars) {
      if (!v.requiredWhen || inactive.has(v.name)) continue;
      const facts = Object.fromEntries([...known].filter(([k]) => !inactive.has(k)));
      if (!evaluateCondition2(v.requiredWhen, facts).result) { inactive.add(v.name); known.delete(v.name); changed = true; }
    }
    if (!changed) break;
  }

  // ── owned: valor de exibição + origem ───────────────────────────────────────────────────────────────────────────────
  const itemsOk = !!ctx && ctx.items.length > 0 && ctx.priceContext.itemsMissingPlannedQuantity === 0;
  const ownedView = (v: VariableDef2): { status: FieldStatus; displayValue?: unknown; origin: PreparationOrigin } => {
    switch (`${v.source}.${v.path}`) {
      case "PROCESS.numeroProcesso": return process ? { status: "AUTO", displayValue: processNumberParts(process.processNumber).sequence, origin: { label: "Processo", ref: { processId } } } : { status: "CANONICAL_UNRESOLVED", origin: { label: "Processo" } };
      case "PROCESS.ano": { const y = process ? processYearOf(process.processNumber) : null; return y ? { status: "AUTO", displayValue: y, origin: { label: "Processo", ref: { processId } } } : { status: "CANONICAL_UNRESOLVED", origin: { label: "o número do processo não indica o exercício — use AAAA/NNNN ou NNNN/AAAA no cadastro do processo" } }; }
      case "PROCESS.orcamentoSigilosoSimNao": return disclosure ? { status: "AUTO", displayValue: disclosure === "sigiloso", origin: { label: "Divulgação do orçamento (registrada na Pesquisa de Preços)", ref: { revision: budget?.revision ?? 0 } } } : { status: "PENDING_SOURCE", origin: { label: "Registre a divulgação do orçamento (público ou sigiloso) na Pesquisa de Preços" } };
      case "IDENTITY.municipioNome": return identity?.snapshot.municipio ? { status: "AUTO", displayValue: identity.snapshot.municipio, origin: { label: "Cadastro do órgão", ref: { organizationId } } } : { status: "CANONICAL_UNRESOLVED", origin: { label: "Cadastro do órgão" } };
      case "IDENTITY.municipioCnpj": return identity?.snapshot.cnpj ? { status: "AUTO", displayValue: identity.snapshot.cnpj, origin: { label: "Cadastro do órgão", ref: { organizationId } } } : { status: "CANONICAL_UNRESOLVED", origin: { label: "Cadastro do órgão" } };
      case "IDENTITY.municipioEndereco": return identity?.snapshot.address ? { status: "AUTO", displayValue: identity.snapshot.address, origin: { label: "Cadastro do órgão", ref: { organizationId } } } : { status: "CANONICAL_UNRESOLVED", origin: { label: "Cadastro do órgão" } };
      case "IDENTITY.municipioTelefone": return identity?.snapshot.phone ? { status: "AUTO", displayValue: identity.snapshot.phone, origin: { label: "Cadastro do órgão", ref: { organizationId } } } : { status: "CANONICAL_UNRESOLVED", origin: { label: "Cadastro do órgão" } };
      case "IDENTITY.municipioSite": return identity?.snapshot.website ? { status: "AUTO", displayValue: identity.snapshot.website, origin: { label: "Cadastro do órgão", ref: { organizationId } } } : { status: "CANONICAL_UNRESOLVED", origin: { label: "Cadastro do órgão" } };
      case "ITEMS.quadroItensContratacao": return itemsOk
        ? { status: "AUTO", displayValue: `${ctx!.items.length} item(ns) com quantidade prevista`, origin: { label: "Itens da contratação", ref: { items: ctx!.items.length, contextVersion: ctx!.version } } }
        : { status: "CANONICAL_UNRESOLVED", origin: { label: "Itens da contratação" } };
      case "BUDGET.valorEstimado": {
        if (!disclosure) return { status: "PENDING_SOURCE", origin: { label: "Registre a divulgação do orçamento na Pesquisa de Preços" } };
        if (disclosure === "sigiloso") return { status: "AUTO", displayValue: "não divulgado (orçamento sigiloso)", origin: { label: "Divulgação do orçamento", ref: { revision: budget?.revision ?? 0 } } };
        return ctx?.priceContext.complete && ctx.priceContext.estimatedTotalCents !== null
          ? { status: "AUTO", displayValue: ctx.priceContext.estimatedTotalCents, origin: { label: "Pesquisa de preços", ref: { contextVersion: ctx.version } } }
          : { status: "CANONICAL_UNRESOLVED", origin: { label: "Pesquisa de preços" } };
      }
      default: return { status: "CANONICAL_UNRESOLVED", origin: { label: RULE_LABEL.AUTHORITY_OWNED } };
    }
  };

  // ── campos ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const orgLineage = orgRec ? { revision: orgRec.revision, hash: orgRec.hash } : null;
  const canonicalFields: CanonicalReadOnlyField[] = [];
  const bySource = new Map<VariableSource2, PreparationField[]>();
  const groupAcc = new Map<SummaryGroupId, { total: number; resolved: number; reused: number; pending: number; blocked: number }>();
  const bump = (g: SummaryGroupId | undefined, k: "total" | "resolved" | "reused" | "pending" | "blocked") => {
    if (!g) return;
    const a = groupAcc.get(g) ?? { total: 0, resolved: 0, reused: 0, pending: 0, blocked: 0 };
    a[k]++;
    groupAcc.set(g, a);
  };
  const m = { AUTO: 0, ORG: 0, TRP: 0, DEC: 0, CH: 0, PH: 0, OH: 0, MAN: 0, LS: 0, UTR: 0, TRP_PEND: 0, PROF_PEND: 0, ROLES: 0, POLS: 0, DEFS: 0, PLAT: 0, PRICE: 0, ITEMS: 0, CFG: 0, SCHED: 0, LIFE: 0, SRC_PEND: 0, DEFER: 0 };
  const sourcePending: Array<{ name: string; description: string; reason: string; fix: EntryPoint }> = [];
  const contentPending: Array<{ name: string; description: string; reason: string; fix: EntryPoint; providedBy: string; neededBefore: "CONTRACTING" | "PUBLICATION" }> = [];
  const byAuthority = Object.fromEntries(AUTHORITY_CLASSES.map((k) => [k, 0])) as Record<AuthorityClass, number>;
  const trPending: Array<{ name: string; description: string; reason?: string }> = [];
  const profilePending: Array<{ name: string; description: string; reason: string; role?: string }> = [];
  /** Valor EFETIVO (decidido/derivado/padrão) por variável de publicação, para a PublicationReadiness (nunca inventado). */
  const publicationValues: Record<string, unknown> = {};
  let hasPublicationVars = false; let deferredPolicy = false;
  const byClass = Object.fromEntries((["CANONICAL", "ORG_PROFILE", "TR_PROJECTION", "PROCESS_DECISION", "CONDITIONAL", "POST_AWARD"] as const).map((k) => [k, 0])) as Record<PreparationClass, number>;

  for (const v of catalog.vars) {
    const c = classes.get(v.name)!;
    byClass[c.class]++;
    byAuthority[c.authority]++;
    const group = GROUP_OF[v.source];
    if (c.class === "POST_AWARD") { m.PH++; continue; }

    const descriptor = describeVariable(v);

    // Autoridade canônica "dona" (nunca digitada): lista à parte, somente leitura.
    if (c.rule === "AUTHORITY_OWNED" || c.rule === "DOCUMENT_PIN") {
      const view = ownedView(v);
      canonicalFields.push({
        name: v.name, source: v.source, path: v.path, type: v.type, description: descriptor.description, status: view.status,
        ...(view.displayValue !== undefined ? { displayValue: view.displayValue } : {}), origin: view.origin, authority: c.authority, entry: c.entry,
        ...(view.status === "PENDING_SOURCE" || view.status === "CANONICAL_UNRESOLVED" ? { reason: view.origin.label } : {}),
      });
      if (view.status === "AUTO") { m.AUTO++; bump(group, "total"); bump(group, "resolved"); bump(group, "reused"); }
      else if (view.status === "CANONICAL_UNRESOLVED" || view.status === "PENDING_SOURCE") {
        bump(group, "total"); bump(group, "blocked");
        sourcePending.push({ name: v.name, description: descriptor.description, reason: view.origin.label, fix: c.entry });
        m.SRC_PEND++;
      }
      continue;
    }

    // PR #288 — autoridade DERIVADA (Perfil da plataforma, Itens, Pesquisa de Preços, ciclo de vida): valor + origem, ou pendência NA ORIGEM.
    if (c.rule === "PLATFORM" || c.rule === "DERIVED") {
      const ru = reuse.values.get(v.name); const pb = reuse.problems.get(v.name);
      const legacy = storedValue(v.source, v.path, processRec, orgRec);
      const late = LATE_BOUND_VARIABLES[v.name];
      if (late && isLateBoundVariable(v)) {
        // Campo de SISTEMA late-bound: a data nasce no ato oficial de emissão; nada é digitado nem fabricado antes disso.
        canonicalFields.push({ name: v.name, source: v.source, path: v.path, type: v.type, description: descriptor.description, status: "AUTO", displayValue: `${late.pendingMessage}`, origin: { label: "Ciclo de vida documental (atribuída pelo sistema no ato da emissão oficial)" }, authority: c.authority, entry: c.entry });
        m.AUTO++; m.LIFE++; bump(group, "total"); bump(group, "resolved"); bump(group, "reused");
      } else if (ru) {
        canonicalFields.push({ name: v.name, source: v.source, path: v.path, type: v.type, description: descriptor.description, status: "AUTO", displayValue: ru.value, origin: { label: ru.origin.label, ref: ru.origin.ref }, authority: c.authority, entry: c.entry });
        m.AUTO++; bump(group, "total"); bump(group, "resolved"); bump(group, "reused");
        // LICIGOV-FAST PR-2: dotação/fonte são do PROCESSO (não creditadas à Pesquisa de Preços).
        if (ru.kind === "PLATFORM") m.PLAT++; else if (ru.kind === "BUDGET" && DERIVED_VARIABLES[v.name] !== "BUDGET_ALLOCATION") m.PRICE++; else if (ru.kind === "ITEMS") m.ITEMS++; else if (ru.kind === "LIFECYCLE") m.LIFE++;
      } else if (isContentPendingVariable(v) && inactive.has(v.name) && facts[BUDGET_SRP_VARIABLE] === true) {
        // Registro de preços DECLARADO no processo (condição inativa): a dotação não é exigida no Edital; é indicada na formalização de cada
        // contratação, conforme o regulamento de SRP aplicável ao órgão (o regulamento federal não é presumido para o município).
        // A1 (pós-homologação H1): condição inativa só porque o SRP AINDA NÃO FOI DECIDIDO não é registro de preços — nada é presumido; o campo
        // segue como pendência informativa (ramo abaixo), igual ao estado orçamentário do processo (`budgetAllocationView`: srp null ⇒ PENDING).
        canonicalFields.push({ name: v.name, source: v.source, path: v.path, type: v.type, description: descriptor.description, status: "NOT_APPLICABLE", origin: { label: NOT_APPLICABLE_SRP_LABEL }, authority: c.authority, entry: c.entry });
        m.CH++;
      } else if (isContentPendingVariable(v)) {
        // LICIGOV-FAST PR-2: pendência INFORMATIVA — não bloqueia a composição nem a emissão; o documento traz o marcador governado.
        const spec = CONTENT_PENDING_VARIABLES[v.name]!;
        const reason = pb?.reason ?? "Ainda não informada — pendência informativa (não impede gerar nem emitir o documento).";
        canonicalFields.push({ name: v.name, source: v.source, path: v.path, type: v.type, description: descriptor.description, status: "CONTENT_PENDING", origin: { label: originLabelOf(c.entry) }, authority: c.authority, entry: pb?.fix ?? c.entry, reason });
        contentPending.push({ name: v.name, description: descriptor.description, reason, fix: pb?.fix ?? c.entry, providedBy: spec.providedBy, neededBefore: spec.neededBefore });
      } else if (inactive.has(v.name)) {
        // Condicional derivada com a condição inativa (ex.: alcance da exclusividade de ME/EPP sem item exclusivo): fica no inventário, sem pendência.
        canonicalFields.push({ name: v.name, source: v.source, path: v.path, type: v.type, description: descriptor.description, status: "NOT_APPLICABLE", origin: { label: originLabelOf(c.entry) }, authority: c.authority, entry: c.entry });
        m.CH++;
      } else {
        const reason = pb?.reason ?? "dado ainda não disponível na origem";
        canonicalFields.push({ name: v.name, source: v.source, path: v.path, type: v.type, description: descriptor.description, status: "PENDING_SOURCE", origin: { label: originLabelOf(c.entry) }, authority: c.authority, entry: pb?.fix ?? c.entry, reason });
        sourcePending.push({ name: v.name, description: descriptor.description, reason, fix: pb?.fix ?? c.entry });
        m.SRC_PEND++; bump(group, "total"); bump(group, "blocked");
      }
      if (legacy !== undefined && !isEmpty(legacy) && ru?.kind !== "BUDGET") m.LS++;   // valor legado no ledger: preservado como história e IGNORADO
      continue;
    }

    const stored = storedValue(v.source, v.path, processRec, orgRec);
    const hasValue = stored !== undefined;
    const projected: ProjectedValue | undefined = projections.get(v.name);
    const projPolicy = PROJECTION_BY_VARIABLE[v.name];
    const canonProj = isCanonicalProjection(v.name);
    const trProj = projPolicy?.key === "TR_OBJECT";
    let status: FieldStatus; let displayValue: unknown; let origin: PreparationOrigin | undefined; let editable = true;
    let shadowedLegacy = false;
    let fieldReason: string | undefined;
    let canOverrideDefault = false;

    if (inactive.has(v.name)) { status = "HIDDEN_CONDITIONAL"; m.CH++; }
    else if (reuse.values.get(v.name)?.kind === "SCHEDULE") {
      // Cronograma DERIVADO por regra declarada no Perfil da plataforma: nunca digitado (o valor do ledger, se houver, é ignorado).
      const ru = reuse.values.get(v.name)!;
      status = "AUTO"; displayValue = ru.value; origin = { label: ru.origin.label, ref: ru.origin.ref }; editable = false; m.AUTO++; m.SCHED++;
      shadowedLegacy = hasValue && !isEmpty(stored);
    } else if (reuse.problems.get(v.name)?.kind === "SCHEDULE") {
      // Cronograma governado por regra da plataforma, mas a base independente ainda não foi decidida: aguarda a base (não é decisão nova).
      status = "AWAITING"; editable = false; origin = { label: reuse.problems.get(v.name)!.reason }; shadowedLegacy = hasValue && !isEmpty(stored);
    } else if (canonProj) {
      // CANONICAL: nunca input, nunca decisão humana; o ledger legado é ignorado. Sem dado na autoridade de origem ⇒ aguarda LÁ.
      editable = false;
      shadowedLegacy = hasValue && !isEmpty(stored);
      if (projected) { status = "AUTO"; displayValue = projected.value; origin = { label: projected.origin, ref: projected.ref }; m.AUTO++; }
      else { status = "CANONICAL_UNRESOLVED"; origin = { label: projPolicy!.origin }; }
    } else if (trProj) {
      // TR_PROJECTION: o TR EXATO vence quando traz o dado; sem pin válido aguarda a seleção; sem dado no TR a pessoa supre (pendência explícita).
      if (projected) {
        status = "AUTO"; displayValue = projected.value; origin = { label: projected.origin, ref: projected.ref }; editable = false; m.TRP++;
        shadowedLegacy = hasValue && !isEmpty(stored);
      } else if (reuse.values.get(v.name)) {
        const ru = reuse.values.get(v.name)!;
        status = "UPSTREAM"; displayValue = ru.value; origin = { label: ru.origin.label, ref: ru.origin.ref }; editable = false; m.UTR++;
      } else if (trPinState.state !== "VALID" && trPinState.state !== "PRELIMINARY") {
        status = "AWAITING"; editable = false;
        origin = { label: trPinState.state === "INVALID" ? `${docLabel} selecionado inválido ou desatualizado (${trPinState.code}) — selecione o ${docLabel} (oficial ou minuta exata) novamente`
          : definition.state === "PENDING" ? "Registre qual documento define o objeto (Termo de Referência ou Projeto Básico)" : `Selecione o ${docLabel} oficial exato ou a minuta do ${docLabel}` };
      } else if (hasValue && !isEmpty(stored)) {
        status = "DECIDED"; displayValue = stored; m.DEC++;
        origin = { label: "Decisão registrada (o TR exato não traz este dado estruturado)", ref: { revision: processRec?.revision ?? 0 } };
      } else {
        // Sem o dado estruturado no TR exato nem parâmetro confirmado: a entrada é o TR (não a preparação do Edital).
        status = "PENDING_TR"; editable = false; origin = { label: "Informe em Parâmetros estruturados do TR" }; m.TRP_PEND++;
        trPending.push({ name: v.name, description: descriptor.description });
      }
    } else if (c.rule === "ORG_ROLE") {
      // Papel institucional: projeção do Perfil de Licitações (nunca input aqui). Ausente/vencido ⇒ perfil incompleto, com o motivo.
      editable = false;
      const ru = reuse.values.get(v.name); const pb = reuse.problems.get(v.name);
      if (ru) { status = "ORG_REUSED"; displayValue = ru.value; origin = { label: ru.origin.label, ref: ru.origin.ref }; m.ORG++; m.ROLES++; }
      else if (hasValue && !isEmpty(stored) && !pb) {
        // Campo institucional LEGADO (registrado antes dos papéis): continua válido enquanto o papel não for designado no Perfil.
        status = "ORG_REUSED"; displayValue = stored; m.ORG++; m.POLS++;
        origin = { label: "Perfil institucional do órgão (campo registrado)", ref: { revision: orgLineage?.revision ?? 0, hash: (orgLineage?.hash ?? "").slice(0, 12) } };
      } else { status = "PROFILE_INCOMPLETE"; origin = { label: "Perfil institucional de Licitações" }; profilePending.push({ name: v.name, description: descriptor.description, reason: pb?.reason ?? "papel não designado", ...(pb?.role ? { role: ROLE_LABEL[pb.role] } : {}) }); m.PROF_PEND++; }
      if (pb?.reason) fieldReason = pb.reason;
    } else if (c.rule === "TR_PARAM" || (c.authority === "CONDITIONAL" && c.entry === "TR_SECTION")) {
      // Parâmetro estruturado do TR: informado UMA vez no fluxo do TR; o Edital apenas consome. Valor governado legado (se houver) é
      // preservado como "Decisão registrada" até o TR confirmar o parâmetro.
      editable = false;
      const ru = reuse.values.get(v.name); const pb = reuse.problems.get(v.name);
      if (ru) {
        status = "UPSTREAM"; displayValue = ru.value; origin = { label: ru.origin.label, ref: ru.origin.ref }; m.UTR++;
        shadowedLegacy = hasValue && !isEmpty(stored);
      } else if (hasValue && !isEmpty(stored)) {
        status = "DECIDED"; displayValue = stored; m.DEC++;
        origin = { label: "Decisão registrada anteriormente (confirme em Parâmetros estruturados do TR)", ref: { revision: processRec?.revision ?? 0 } };
      } else if (v.required || (v.requiredWhen && !inactive.has(v.name))) {
        status = "PENDING_TR"; origin = { label: trLineageBad ? trLineageMessage : "Informe em Parâmetros estruturados do TR" }; m.TRP_PEND++;
        trPending.push({ name: v.name, description: descriptor.description, ...(trLineageBad ? { reason: trLineageMessage } : pb?.reason ? { reason: pb.reason } : {}) });
        if (pb?.reason) fieldReason = pb.reason;
      } else { status = "OPTIONAL"; m.OH++; origin = { label: "Opcional — informe nos Parâmetros estruturados do TR, se aplicável" }; }
    } else if (c.class === "ORG_PROFILE" || (c.class === "CONDITIONAL" && c.scope === "ORG")) {
      // Política do órgão: registrada UMA vez no Perfil de Licitações. Sem valor ⇒ perfil incompleto (não é digitada aqui).
      editable = false;
      if (hasValue && !isEmpty(stored)) {
        status = "ORG_REUSED"; displayValue = stored; m.ORG++; m.POLS++;
        origin = { label: "Perfil institucional do órgão", ref: { revision: orgLineage?.revision ?? 0, hash: (orgLineage?.hash ?? "").slice(0, 12) } };
      } else if (!v.required && v.requiredWhen && !inactive.has(v.name) && isContentPendingVariable(v)) {
        // LICIGOV-FAST (H5): política do órgão exigida por ESTE processo, ainda não registrada, com pendência INFORMATIVA de conteúdo — não
        // bloqueia a elaboração: a minuta traz o marcador governado; informar no Perfil de Licitações (uma vez; reaproveitado em todo Edital).
        const spec = CONTENT_PENDING_VARIABLES[v.name]!;
        const reason = `Ainda não registrada no Perfil de Licitações — pendência informativa deste processo (${requiredWhenHint(v, catalog)}): a minuta indica "${spec.absentText}" até ser informada.`;
        status = "CONTENT_PENDING"; origin = { label: "Perfil institucional de Licitações (pendência informativa)" }; fieldReason = reason;
        contentPending.push({ name: v.name, description: descriptor.description, reason, fix: "ORG_PROFILE", providedBy: spec.providedBy, neededBefore: spec.neededBefore });
      } else if (v.required || (v.requiredWhen && !inactive.has(v.name))) {
        status = "PROFILE_INCOMPLETE"; origin = { label: "Perfil institucional de Licitações" };
        // A4: política CONDICIONAL exigida por este processo ⇒ o motivo diz por quê (a tela do Perfil, sem processo, a mostra como condicional).
        const when = v.required ? null : requiredWhenHint(v, catalog);
        profilePending.push({ name: v.name, description: descriptor.description, reason: when ? `política do órgão ainda não registrada — exigida neste processo (${when})` : "política do órgão ainda não registrada" }); m.PROF_PEND++;
      } else { status = "OPTIONAL"; m.OH++; }
    } else if ((!hasValue || reuse.reopenedDefaults?.has(v.name)) && reuse.values.get(v.name)?.kind === "ORG_DEFAULT") {
      // Padrão institucional EXPLÍCITO (criado por ação humana): aplicado, com origem e revisão; alterável neste processo.
      const ru = reuse.values.get(v.name)!;
      status = "ORG_DEFAULT"; displayValue = ru.value; origin = { label: "Padrão institucional do órgão", ref: ru.origin.ref }; canOverrideDefault = true; m.DEFS++;
    } else if (hasValue && !isEmpty(stored)) {
      displayValue = stored;
      if (c.scope === "ORG") {
        status = "ORG_REUSED"; m.ORG++;
        origin = { label: "Perfil institucional do órgão", ref: { revision: orgLineage?.revision ?? 0, hash: (orgLineage?.hash ?? "").slice(0, 12) } };
      } else {
        status = "DECIDED"; m.DEC++;
        if (c.authority === "CERTAME_CONFIG" || c.authority === "CERTAME_SCHEDULE") m.CFG++;
        origin = { label: "Configuração do certame (registrada neste processo)", ref: { revision: processRec?.revision ?? 0 } };
      }
    } else if (isDeferredPublication(v)) {
      // Dado de PUBLICAÇÃO diferido (catálogo): sem valor NÃO é decisão pendente nem bloqueio — a composição segue (o documento traz
      // "A DEFINIR PARA PUBLICAÇÃO"); com valor, o valor real é usado (ramo "DECIDED" acima). A autoridade (CertameConfig/Cronograma) não muda.
      status = "DEFERRED"; m.DEFER++;
      origin = { label: "Dado para publicação — informe quando o certame estiver pronto para publicação" };
    } else if (v.required || (v.requiredWhen && !inactive.has(v.name))) {
      status = "PENDING"; m.MAN++;
    } else { status = "OPTIONAL"; m.OH++; }
    if (shadowedLegacy) m.LS++;
    // Padrão institucional incompatível com o catálogo atual NÃO é aplicado; o motivo fica visível (a decisão segue pendente).
    if (!fieldReason) { const pbAny = reuse.problems.get(v.name); if (pbAny && pbAny.code === "DEFAULT_INCOMPATIBLE") fieldReason = `Padrão institucional não aplicado: ${pbAny.reason}`; }

    // Denominador do resumo: aplicáveis (não ocultos) que são obrigatórios/condicionais ativos ou já têm valor.
    const applicable = !(["HIDDEN_CONDITIONAL", "OPTIONAL", "DEFERRED", "AWAITING", "CANONICAL_UNRESOLVED", "PENDING_TR", "PROFILE_INCOMPLETE", "CONTENT_PENDING"] as FieldStatus[]).includes(status);
    if (status === "CANONICAL_UNRESOLVED" || status === "PENDING_TR" || status === "PROFILE_INCOMPLETE") { bump(group, "total"); bump(group, "blocked"); }
    if (applicable) {
      bump(group, "total");
      if (status === "PENDING") bump(group, "pending");
      else { bump(group, "resolved"); if (status === "AUTO" || status === "ORG_REUSED" || status === "UPSTREAM" || status === "ORG_DEFAULT") bump(group, "reused"); }
    }

    if (PUBLICATION_VARIABLES.includes(v.name)) {
      hasPublicationVars = true; deferredPolicy = deferredPolicy || isDeferredPublication(v);
      if (status === "DECIDED" || status === "AUTO" || status === "ORG_DEFAULT") publicationValues[v.name] = displayValue ?? stored;
    }
    const field: PreparationField = {
      ...descriptor, hasValue, ...(hasValue ? { currentValue: stored } : {}), class: c.class, rule: c.rule, authority: c.authority, entry: c.entry, status, editable,
      ...(fieldReason ? { reason: fieldReason } : {}), ...(canOverrideDefault ? { canOverrideDefault: true } : {}), ...(isDefaultEligible(v.name) ? { defaultEligible: true } : {}),
      ...(displayValue !== undefined ? { displayValue } : {}), ...(origin ? { origin } : {}), ...(shadowedLegacy ? { shadowedLegacy: true } : {}),
    };
    if (!GOVERNABLE.has(v.source) || v.type === "document_ref") continue;
    (bySource.get(v.source) ?? bySource.set(v.source, []).get(v.source)!).push(field);
  }

  const sections: PreparationSection[] = [];
  for (const source of SOURCE_ORDER) {
    const fields = (bySource.get(source) ?? []).slice().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    if (fields.length === 0) continue;
    sections.push({ source, scope: scopeOf(source), fields, pendingRequired: fields.filter((f) => f.status === "PENDING").length });
  }

  // Regime de participação dos itens: DERIVADO da configuração dos Itens (nunca segunda decisão do Edital). Ausente ⇒ pendência NA ORIGEM (Itens).
  const itemsTable = catalog.vars.find((v) => v.source === "ITEMS" && v.path === "quadroItensContratacao");
  const participationNeeded = !!itemsTable?.columns?.some((col) => col.key === "regimeParticipacao" && col.required !== false);
  const part = processRec?.payload.participation ?? null;
  const regimeProblem = [...reuse.problems.values()].some((p) => p.kind === "ITEMS" && p.fix === "ITEMS" && /regime/i.test(p.reason));
  const participationPending = participationNeeded && regimeProblem;

  const groups: SummaryGroup[] = GROUP_ORDER.filter((id) => groupAcc.has(id)).map((id) => {
    const a = groupAcc.get(id)!;
    return { id, title: GROUP_TITLE[id], total: a.total, resolved: a.resolved, reused: a.reused, pending: a.pending, blockedCanonical: a.blocked };
  });
  const pendingDecisions = groups.reduce((n, g) => n + g.pending, 0);
  const reusedAutomatically = m.AUTO + m.ORG + m.TRP + m.UTR + m.DEFS;

  return {
    status: "READY_FOR_PREPARATION", revisionId: revision.id, catalogVersion: catalog.version,
    revisions: { process: processRec?.revision ?? 0, organization: orgRec?.revision ?? 0, budget: budget?.revision ?? 0 },
    budgetDisclosure: disclosure, participation: part, participationPending, trPin: trPinState, definitionDocument: definition,
    sections, facts, canonicalFields: canonicalFields.sort((a, b) => (a.name < b.name ? -1 : 1)), orgProfile: orgLineage,
    upstream: { trDigest: reuse.trDigest, trPending, profilePending, sourcePending, contentPending },
    summary: { groups, reusedAutomatically, pendingDecisions },
    capabilities: { governedDraftRecomposition: supportsGovernedDraftRecomposition(catalog), progressiveDraft: true },
    ...(hasPublicationVars ? (() => { const p = projectPublicationSchedule(publicationValues); return { publication: { deferredPolicy, schedule: p.schedule, readiness: p.readiness } }; })() : {}),
    metrics: {
      TOTAL_TEMPLATE_FIELDS: catalog.vars.length, AUTO_RESOLVED: m.AUTO, ORG_REUSED: m.ORG, TR_PROJECTED: m.TRP, DECIDED: m.DEC,
      CONDITIONAL_HIDDEN: m.CH, POST_AWARD_HIDDEN: m.PH, OPTIONAL_HIDDEN: m.OH, MANUAL_DECISIONS_VISIBLE: m.MAN, LEGACY_SHADOWED: m.LS, BY_CLASS: byClass,
      UPSTREAM_TR_REUSED: m.UTR, TR_PENDING: m.TRP_PEND, PROFILE_INCOMPLETE: m.PROF_PEND, ORG_ROLES_REUSED: m.ROLES, ORG_POLICIES_REUSED: m.POLS, ORG_DEFAULTS_APPLIED: m.DEFS,
      AUTO_FROM_PLATFORM: m.PLAT, AUTO_FROM_PRICE_RESEARCH: m.PRICE, AUTO_FROM_ITEMS: m.ITEMS, AUTO_FROM_CERTAME_CONFIG: m.CFG, AUTO_FROM_SCHEDULE: m.SCHED, AUTO_FROM_LIFECYCLE: m.LIFE,
      TRUE_NEW_DECISIONS_VISIBLE: m.MAN, PENDING_IN_SOURCE: m.SRC_PEND, DEFERRED_PUBLICATION: m.DEFER, BY_AUTHORITY: byAuthority,
    },
  };
}
