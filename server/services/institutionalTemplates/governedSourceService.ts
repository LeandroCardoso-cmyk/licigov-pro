/**
 * Registro HUMANO dos campos governados das fontes canônicas (por processo e por órgão) e da divulgação do orçamento.
 * Ledger EXISTENTE (`institutional_decisions`); validação fail-closed contra o catálogo; ator humano + confirmação explícita;
 * CAS por revisão; idempotência. NÃO existe default de resultado, de autoridade, de data nem de número: tudo é informado por pessoa.
 *
 * `authorityValidation` permanece NOT_VALIDATED_POLICY_PENDING — o sistema registra o ato e a referência; não valida
 * competência e nenhuma IA decide. A evidência de aprovação jurídica do MODELO vive em `governanceService` (uma só).
 */
import type { TemplateIssue } from "../../domain/institutionalTemplates";
import {
  BUDGET_DISCLOSURES, CONTRACT_ORIGIN_PATH, GOVERNED_FIELDS_SCHEMA, contradictoryDirectFormPaths, contradictsCanonicalOrigin, INSTRUMENT_FIELD_OWNED, allowedSources, instrumentKindOfPath, isContractMinutePath, isExtinctionPath, declaredPaths, encodeGovernedPayload, validateDefaults, validateGovernedPayload, validateGovernedSection, validateParticipation, validatePlatforms,
  type BudgetDisclosure, type GovernedParticipation, type GovernedPayload, type GovernedScope, type InstrumentKind,
} from "../../domain/institutionalTemplates/governedSources";
import { ALWAYS_DERIVED, DERIVED_VARIABLES } from "../../domain/institutionalTemplates/certameAuthority";
import { normalizeValue2 } from "../../domain/institutionalTemplates/valueTypes2";
import { authorityEntryOf, isDefaultEligible, validateRoleAssignments } from "../../domain/institutionalTemplates/editalAuthorityMatrix";
import { PROPOSAL_CONFERENCE_PATH, readConferenceLinks, type ProposalConferenceLink } from "../../domain/proposalConference";
import { PROFILE_CONFIRMATION_PATH, profileDefaultState, readProfileConfirmations, valueFingerprint, type ProfileConfirmationLink } from "../../domain/institutionalTemplates/profileDefaults";
import type { VariableSource2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { canonicalProjectedPaths } from "../../domain/institutionalTemplates/canonicalProjectionPolicy";
import { isCatalogV2 } from "../../domain/institutionalTemplates/astVersions";
import { serviceLogger } from "../observabilityService";
import { assertHumanActor } from "./authority";
import { recordHumanDecision, type DecisionActInput, type RecordDecisionSpec, type RecordedDecision } from "./decisionRecorder";
import { TemplateWorkflowError } from "./errors";
import { PARTICIPATION_CHECK_PATH, buildParticipationCheck, overLimitMessage, unitsOverMeEppLimit, type ParticipationCheck } from "../../domain/institutionalTemplates/participationGovernance";
import { MEI_EXCLUSIVE_REGIME, MIN_RATIONALE, assessMeiParticipation, mentionsMei, mixedLots, unitsNeedingException } from "../../domain/institutionalTemplates/meiExclusivity";
import { loadParticipationFacts } from "./participationFacts";
import {
  GOVERNED_DECISION_TYPE, GOVERNED_ORG_SUBJECT, GOVERNED_OUTCOME, GOVERNED_SUBJECT_TYPE, readGovernedRecord,
} from "./governedFieldsStore";
import type { VariableCatalogPort, WorkflowContext } from "./ports";
import type { ContractingSubjectKind } from "../../domain/contractingSubject";

const log = serviceLogger("GovernedSourceService");
const toIssues = (issues: readonly TemplateIssue[]) => issues.map((i) => ({ code: i.code, path: i.path, message: i.message }));

function requireConfirmed(act: DecisionActInput, what: string): void {
  if (act.confirm !== true) throw new TemplateWorkflowError("CONFIRMATION_REQUIRED", `confirmação humana explícita obrigatória para ${what} (nada foi alterado)`);
}

export interface RecordFieldsInput extends DecisionActInput {
  /** Versão do catálogo v2 da revisão que consumirá os campos (define caminhos e tipos válidos). */
  readonly catalogVersion: string;
  readonly source: VariableSource2;
  /** Campos da seção ({ caminho do catálogo → valor }); SUBSTITUI a seção inteira (as demais seções são preservadas). */
  readonly fields: unknown;
  readonly expectedRevision: number;
  /** Regime de participação por item/lote (apenas escopo do processo, apenas junto da seção ITEMS). */
  readonly participation?: unknown;
  /** Conferência adicional na transação da decisão (origem de proposta de IA). */
  readonly beforeInsert?: RecordDecisionSpec["beforeInsert"];
  /** MINUTA-REUSE-01 (C) — vínculo dos valores aceitos com a proposta de origem (só pelo servidor). */
  readonly conference?: Readonly<Record<string, ProposalConferenceLink>>;
}

/** Assunto do registro do instrumento: exatamente UM pin (aditivo OU apostilamento) — nunca escolhido pelo servidor. */
export function instrumentSubject(p: { contractId: string; addendumId?: string; apostilleId?: string }): { subjectId: string; kind: InstrumentKind } {
  const ids = [p.contractId, p.addendumId, p.apostilleId].filter((x): x is string => typeof x === "string");
  if (ids.some((x) => !/^[A-Za-z0-9_-]{1,20}$/.test(x))) throw new TemplateWorkflowError("VALIDATION_FAILED", "identificador de contrato/instrumento inválido");
  if (!p.addendumId === !p.apostilleId) throw new TemplateWorkflowError("VALIDATION_FAILED", "informe o termo aditivo OU o apostilamento exato (exatamente um)");
  return p.addendumId
    ? { subjectId: `${p.contractId}:addendum:${p.addendumId}`, kind: "aditivo" }
    : { subjectId: `${p.contractId}:apostille:${p.apostilleId}`, kind: "apostilamento" };
}

/** DIRECT-CONTRACT-EXTINCTION-DELTA-01 — assunto do registro da EXTINÇÃO de um contrato de origem Direta (`<contratoId>:extinction`). */
export function extinctionSubject(contractId: string): string {
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(contractId)) throw new TemplateWorkflowError("VALIDATION_FAILED", "identificador de contrato inválido");
  return `${contractId}:extinction`;
}
/** DIRECT-CONTRACT-MODEL-ADOPTION-01 — assunto do registro dos fatos da MINUTA contratual de um contrato de origem Direta (`<contratoId>:contract`). */
export function contractMinuteSubject(contractId: string): string {
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(contractId)) throw new TemplateWorkflowError("VALIDATION_FAILED", "identificador de contrato inválido");
  return `${contractId}:contract`;
}
/**
 * DOMAIN-ORIGIN-INTEGRITY-01 — recusa (nada gravado) a origem da contratação que contradiz o tipo canônico do processo. O tipo é resolvido pelo
 * chamador no tenant (`getContractingSubjectView`); o campo ausente não é exigido nem preenchido.
 */
export function assertCanonicalOrigin(kind: ContractingSubjectKind, input: { readonly source: VariableSource2; readonly fields: unknown }): void {
  if (input.source !== "PROCESS" || !input.fields || typeof input.fields !== "object" || Array.isArray(input.fields)) return;
  if (!contradictsCanonicalOrigin(kind, (input.fields as Record<string, unknown>)[CONTRACT_ORIGIN_PATH])) return;
  throw new TemplateWorkflowError("VALIDATION_FAILED", kind === "direta"
    ? "a origem deste contrato é a Contratação Direta: a decisão de origem só pode ser \"contratacao_direta\""
    : "este processo é uma Licitação: a decisão de origem do contrato só pode ser \"licitacao\"");
}
/**
 * DIRECT-FORM-INTEGRITY-01 — recusa (nada gravado) a forma (dispensa/inexigibilidade) que contradiz o tipo canônico da Contratação Direta. O sujeito é
 * resolvido pelo chamador no tenant (`getContractingSubjectView`); o campo ausente não é exigido nem preenchido.
 */
export function assertCanonicalDirectForm(
  subject: { readonly kind: ContractingSubjectKind; readonly modality: string }, input: { readonly source: VariableSource2; readonly fields: unknown },
): void {
  if (input.source !== "PROCESS" || !input.fields || typeof input.fields !== "object" || Array.isArray(input.fields)) return;
  if (contradictoryDirectFormPaths(subject, input.fields as Record<string, unknown>).length === 0) return;
  throw new TemplateWorkflowError("VALIDATION_FAILED", `a forma da contratação direta informada não corresponde ao tipo deste processo (${subject.modality || "não identificado"}): corrija o campo da forma de contratação; nada foi gravado`);
}
const conferenceSection = (input: RecordFieldsInput, processSection: Readonly<Record<string, unknown>> | undefined): Record<string, unknown> =>
  (input.source === "PROCESS" && input.conference && Object.keys(input.conference).length
    ? { [PROPOSAL_CONFERENCE_PATH]: { ...readConferenceLinks(processSection), ...input.conference } } : {});
type RecordOwner = InstrumentKind | "extincao" | "minuta";

export class GovernedSourceService {
  constructor(private readonly catalogs: VariableCatalogPort) {}

  private catalog(version: string) {
    const c = this.catalogs.byVersion(version);
    if (!c || !isCatalogV2(c)) throw new TemplateWorkflowError("VALIDATION_FAILED", `catálogo ${version} indisponível ou não é um catálogo tpl-catalog/2`);
    return c;
  }

  private async record(ctx: WorkflowContext, scope: GovernedScope, subjectId: string, input: RecordFieldsInput, what: string, instrument?: RecordOwner): Promise<RecordedDecision> {
    assertHumanActor(ctx.actor);
    requireConfirmed(input, what);
    const catalog = this.catalog(input.catalogVersion);
    if (!(allowedSources(scope) as readonly string[]).includes(input.source)) {
      throw new TemplateWorkflowError("VALIDATION_FAILED", `a fonte ${input.source} não aceita campos governados neste escopo`);
    }
    // CONTRACTUAL-READINESS-01 (Frente A) — o fato de um termo (aditivo/apostilamento) pertence ao PRÓPRIO instrumento: nunca ao registro do
    // processo (seria compartilhado por todos os termos) nem ao de outro tipo de instrumento. Recusa explícita, nada gravado.
    // Extinção (origem Direta): os caminhos `extincao.*`/`decisoes.extincao*`/`gestorContrato` são do registro da EXTINÇÃO só quando este É o registro
    // da extinção; no registro do processo (licitação) continuam fatos do processo e nos demais instrumentos são recusados (nunca ignorados).
    const ownerOf = (path: string): RecordOwner | undefined => (input.source === "PROCESS"
      ? (instrument === "extincao" && isExtinctionPath(path) ? "extincao" : instrument === "minuta" && isContractMinutePath(path) ? "minuta" : instrumentKindOfPath(path)) : undefined);
    if (input.fields && typeof input.fields === "object" && !Array.isArray(input.fields)) {
      const misplaced = Object.keys(input.fields).filter((path) => ownerOf(path) !== instrument);
      if (misplaced.length) {
        throw new TemplateWorkflowError("VALIDATION_FAILED", instrument
          ? `${INSTRUMENT_FIELD_OWNED}: este registro aceita só os fatos ${instrument === "extincao" ? "da extinção do contrato" : instrument === "minuta" ? "da minuta contratual (designações, garantia, reajuste e origem do contrato)" : instrument === "aditivo" ? "do termo aditivo informado" : "do apostilamento informado"}`
          : `${INSTRUMENT_FIELD_OWNED}: fatos de termo aditivo/apostilamento são registrados no PRÓPRIO instrumento, não no processo`,
          misplaced.slice(0, 20).map((path) => ({ code: INSTRUMENT_FIELD_OWNED, path: `${input.source}.${path}`, message: "caminho reservado ao registro do instrumento" })));
      }
    }
    const section = validateGovernedSection(catalog, scope, input.source, input.fields, "write");
    if (!section.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "campos governados inválidos", toIssues(section.issues));
    if (input.participation !== undefined) {
      if (scope !== "PROCESS" || input.source !== "ITEMS") throw new TemplateWorkflowError("VALIDATION_FAILED", "a participação por item/lote só é registrada na seção ITEMS do processo");
      // Todo regime depende da conferência do servidor (valor, limite, fundamento), qualquer que seja o modelo: só o registro próprio de Itens o grava.
      throw new TemplateWorkflowError("VALIDATION_FAILED", "o regime de participação é registrado em Itens da contratação, com a conferência do limite por item ou lote");
    }
    // Lê o registro corrente (a leitura é revalidada: registro corrompido bloqueia, nunca é mesclado em silêncio).
    const current = await readGovernedRecord(ctx.organizationId, scope, subjectId, catalog).catch((e: unknown) => {
      throw new TemplateWorkflowError("VALIDATION_FAILED", e instanceof Error ? e.message : "registro corrente ilegível");
    });
    // Substitui APENAS os campos que este catálogo declara para a fonte; campos de outros modelos permanecem intactos.
    // Caminhos de projeção CANONICAL ficam FORA da substituição: um valor legado no ledger é preservado como história (não é apagado
    // nem migrado), mas nunca entra na composição/preparação.
    const canonicalPaths = new Set([
      ...canonicalProjectedPaths(catalog.vars, input.source),
      // Autoridades DERIVADAS têm escritor próprio (ex.: data-base do orçamento): uma escrita genérica da seção nunca as apaga.
      ...catalog.vars.filter((v) => v.source === input.source && ALWAYS_DERIVED(v.name)).map((v) => v.path),
      // A sequência do termo é canônica (linha do instrumento): valor legado no registro do contrato é preservado como história, nunca
      // apagado por uma gravação que não o reenvia (a tela não o mostra como campo).
      ...(scope === "CONTRACT" ? ["instrumento.sequencia"] : []),
    ]);
    // Caminhos de OUTRO dono (instrumento ≠ este registro) ficam fora da substituição: valores legados são preservados como história.
    const declared = new Set([...declaredPaths(catalog, input.source)].filter((p) => !canonicalPaths.has(p) && ownerOf(p) === instrument));
    const foreign = Object.fromEntries(Object.entries(current?.raw.sections?.[input.source] ?? {}).filter(([p]) => !declared.has(p)));
    const merged: GovernedPayload = {
      sections: { ...((current?.raw.sections ?? {}) as GovernedPayload["sections"]), [input.source]: { ...foreign, ...(section.ok ? section.value : {}), ...conferenceSection(input, current?.raw.sections?.PROCESS) } },
      ...(current?.payload.participation ? { participation: current.payload.participation } : {}),
      // Papéis e padrões do Perfil de Licitações são preservados INTEGRALMENTE (inclusive nomes de outros modelos) ao gravar campos.
      ...(current?.raw.roles ? { roles: current.raw.roles as GovernedPayload["roles"] } : {}),
      ...(current?.raw.defaults ? { defaults: current.raw.defaults as GovernedPayload["defaults"] } : {}),
      ...(current?.raw.platforms ? { platforms: current.raw.platforms as GovernedPayload["platforms"] } : {}),
    };
    const whole = validateGovernedPayload(catalog, scope, merged);
    if (!whole.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "o registro resultante é inválido", toIssues(whole.issues));
    const { evidence } = encodeGovernedPayload(GOVERNED_FIELDS_SCHEMA, merged);
    const out = await recordHumanDecision(ctx, {
      subjectType: GOVERNED_SUBJECT_TYPE[scope], decisionType: GOVERNED_DECISION_TYPE[scope], outcome: GOVERNED_OUTCOME[scope], mode: "revision",
      subjectId, evidence, act: input, expectedRevision: input.expectedRevision, beforeInsert: input.beforeInsert,
    });
    log.info("governed_fields_recorded", { organizationId: ctx.organizationId, scope, source: input.source, subjectId, decisionId: out.decision.id, revision: out.decision.revision, replayed: out.replayed, actorUserId: ctx.actor.userId, correlationId: ctx.correlationId });
    return out;
  }

  /** Campos governados de uma fonte da CONTRATAÇÃO (assunto = id do processo): PROCESS, TR, ITEMS, CERTAME_CONFIG, NORMATIVE, BUDGET, LIFECYCLE. */
  recordProcessFields(ctx: WorkflowContext, input: RecordFieldsInput & { processId: string }): Promise<RecordedDecision> {
    return this.record(ctx, "PROCESS", input.processId, input, "registrar os campos governados do processo");
  }

  /**
   * DOC-MODELS (Frente C) — fatos do CONTRATO como sujeito documental próprio (assunto = id do Contract Workspace do órgão). Dados com
   * autoridade canônica na linha do contrato (número, contratado, valor) não são escritos aqui: a composição os projeta da própria linha.
   */
  recordContractFields(ctx: WorkflowContext, input: RecordFieldsInput & { contractId: string }): Promise<RecordedDecision> {
    return this.record(ctx, "CONTRACT", input.contractId, input, "registrar os dados do contrato");
  }

  /**
   * CONTRACTUAL-READINESS-01 (Frente A) — fatos do INSTRUMENTO exato (termo aditivo OU apostilamento de um contrato do órgão): valores,
   * justificativas e decisões do termo. Assunto = `<contratoId>:addendum|apostille:<id>`; o lock do ledger valida contrato + instrumento no
   * órgão (outro órgão/contrato ⇒ NOT_FOUND). A sequência do termo segue canônica (`instrumento.sequencia`, nunca digitada).
   */
  recordInstrumentFields(ctx: WorkflowContext, input: RecordFieldsInput & { contractId: string; addendumId?: string; apostilleId?: string }): Promise<RecordedDecision> {
    const { subjectId, kind } = instrumentSubject(input);
    return this.record(ctx, "INSTRUMENT", subjectId, input, `registrar os dados do ${kind === "aditivo" ? "termo aditivo" : "apostilamento"}`, kind);
  }

  /**
   * DIRECT-CONTRACT-EXTINCTION-DELTA-01 — fatos da EXTINÇÃO de um contrato originado de Contratação Direta ratificada: registro PRÓPRIO do contrato
   * (assunto `<contratoId>:extinction`, escopo INSTRUMENT, mesmo ledger/CAS/idempotência). Nunca grava no registro da instrução (protegido). A
   * origem Direta do contrato é verificada pelo chamador (router); aqui o lock do ledger valida contrato + órgão.
   */
  recordContractExtinctionFields(ctx: WorkflowContext, input: RecordFieldsInput & { contractId: string }): Promise<RecordedDecision> {
    return this.record(ctx, "INSTRUMENT", extinctionSubject(input.contractId), input, "registrar os dados da extinção do contrato", "extincao");
  }

  /**
   * DIRECT-CONTRACT-MODEL-ADOPTION-01 — fatos da MINUTA contratual de um contrato originado de Contratação Direta ratificada: registro PRÓPRIO do contrato
   * (assunto `<contratoId>:contract`, escopo INSTRUMENT, mesmo ledger/CAS/idempotência). Nunca grava no registro da instrução (protegido). A origem
   * Direta e a situação do contrato (minuta) são verificadas pelo chamador (router); aqui o lock do ledger valida contrato + órgão.
   */
  recordContractMinuteFields(ctx: WorkflowContext, input: RecordFieldsInput & { contractId: string }): Promise<RecordedDecision> {
    // A origem do contrato é fato canônico do próprio registro (Contratação Direta): decisão contraditória não é aceita (nada de ramo de licitação em contrato de Direta).
    assertCanonicalOrigin("direta", input);
    return this.record(ctx, "INSTRUMENT", contractMinuteSubject(input.contractId), input, "registrar os dados da minuta contratual", "minuta");
  }

  /** DOC-MODELS (Frente C) — fatos do PARECER como sujeito documental próprio (assunto = id do workspace do parecer do órgão). */
  recordLegalOpinionFields(ctx: WorkflowContext, input: RecordFieldsInput & { legalOpinionId: string }): Promise<RecordedDecision> {
    return this.record(ctx, "LEGAL_OPINION", input.legalOpinionId, input, "registrar os dados do parecer");
  }

  /**
   * CONFIGURAÇÃO DO CERTAME (CertameConfig): a escrita SEMÂNTICA das decisões tomadas UMA vez por processo (e do cronograma
   * independente). Mesmo ledger/registro do processo (CAS por registro inteiro); a diferença é o CONTRATO: só variáveis das classes
   * CERTAME_CONFIG / CERTAME_SCHEDULE (e condicionais cuja entrada é a CertameConfig) podem ser NOVAS ou ALTERADAS por aqui — nunca
   * plataforma, itens, orçamento, ciclo de vida, papéis ou parâmetros do TR. Valores legados preservados em outras variáveis não bloqueiam.
   */
  async recordCertameConfig(ctx: WorkflowContext, input: RecordFieldsInput & { processId: string }): Promise<RecordedDecision> {
    assertHumanActor(ctx.actor);
    const catalog = this.catalog(input.catalogVersion);
    const current = await readGovernedRecord(ctx.organizationId, "PROCESS", input.processId, catalog).catch((e: unknown) => {
      throw new TemplateWorkflowError("VALIDATION_FAILED", e instanceof Error ? e.message : "registro corrente ilegível");
    });
    const before = (current?.payload.sections[input.source] ?? {}) as Record<string, unknown>;
    const next = (input.fields ?? {}) as Record<string, unknown>;
    const byPath = new Map(catalog.vars.filter((v) => v.source === input.source).map((v) => [v.path, v] as const));
    const foreignWrites: string[] = [];
    for (const [path, value] of Object.entries(next)) {
      if (JSON.stringify(before[path]) === JSON.stringify(value)) continue;          // inalterado (preservação de legado) não conta
      const def = byPath.get(path);
      const entry = def ? authorityEntryOf(def.name) : undefined;
      const ok = !!entry && (entry.cls === "CERTAME_CONFIG" || entry.cls === "CERTAME_SCHEDULE" || (entry.cls === "CONDITIONAL" && entry.entry === "CERTAME_CONFIG"));
      if (!ok) foreignWrites.push(def?.name ?? `${input.source}.${path}`);
    }
    if (foreignWrites.length) {
      throw new TemplateWorkflowError("VALIDATION_FAILED", "a CertameConfig só registra decisões do certame; outras autoridades têm a própria origem", foreignWrites.map((n) => ({ code: "NOT_CERTAME_CONFIG", path: n, message: `${n} não é decisão da CertameConfig (resolva na origem: Perfil da plataforma, Itens, Pesquisa de Preços, TR ou Perfil do órgão)` })));
    }
    const out = await this.record(ctx, "PROCESS", input.processId, input, "registrar a Configuração do certame");
    log.info("certame_config_recorded", { organizationId: ctx.organizationId, processId: input.processId, source: input.source, decisionId: out.decision.id, revision: out.decision.revision, replayed: out.replayed, actorUserId: ctx.actor.userId, correlationId: ctx.correlationId });
    return out;
  }

  /**
   * MINUTA-REUSE-01 (D) — UMA confirmação por processo dos padrões do Perfil que se aplicam a ele. `values` traz o que a pessoa manteve ou ajustou
   * e `rejected` o que ela recusou; juntos cobrem exatamente os aplicáveis (`applicable`, calculados pelo servidor), senão nada é gravado. Vínculo
   * com o valor, a revisão e a impressão do Perfil: se um padrão mudar depois, só ele volta a ser sugestão. Repetir a mesma confirmação não grava.
   */
  async confirmProfileDefaults(ctx: WorkflowContext, input: DecisionActInput & {
    processId: string; catalogVersion: string; expectedRevision: number; profileRevision: number;
    values: Readonly<Record<string, unknown>>; rejected: readonly string[]; applicable: readonly string[];
  }): Promise<{ readonly recorded: RecordedDecision | null; readonly confirmed: readonly string[]; readonly adjusted: readonly string[]; readonly rejected: readonly string[] }> {
    assertHumanActor(ctx.actor);
    requireConfirmed(input, "confirmar os padrões do Perfil neste processo");
    const catalog = this.catalog(input.catalogVersion);
    const readable = async <T>(p: Promise<T>): Promise<T> => p.catch((e: unknown) => { throw new TemplateWorkflowError("VALIDATION_FAILED", e instanceof Error ? e.message : "registro corrente ilegível"); });
    const [org, current] = await Promise.all([
      readable(readGovernedRecord(ctx.organizationId, "ORG", GOVERNED_ORG_SUBJECT, catalog)), readable(readGovernedRecord(ctx.organizationId, "PROCESS", input.processId, catalog)),
    ]);
    const sections = (current?.raw.sections ?? {}) as Record<string, Record<string, unknown>>;
    const links = readProfileConfirmations(sections.PROCESS);
    const names = [...new Set([...Object.keys(input.values), ...input.rejected])];
    if (names.length === 0) throw new TemplateWorkflowError("VALIDATION_FAILED", "nenhum padrão do Perfil foi informado para confirmar");
    const next: Record<string, Record<string, unknown>> = Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, { ...v }]));
    const nextLinks: Record<string, ProfileConfirmationLink> = { ...links };
    const confirmed: string[] = [], adjusted: string[] = [];
    let changed = false;
    for (const name of names) {
      const def = catalog.vars.find((v) => v.name === name);
      const defaults = org?.payload.defaults ?? {};
      const cls = authorityEntryOf(name)?.cls;
      if (!def || !isDefaultEligible(name) || (cls !== "CERTAME_CONFIG" && cls !== "CERTAME_SCHEDULE") || !Object.hasOwn(defaults, name)) {
        throw new TemplateWorkflowError("VALIDATION_FAILED", `${name} não é um padrão do Perfil aplicável a este processo`);
      }
      const isRejected = input.rejected.includes(name);
      if (isRejected && Object.hasOwn(input.values, name)) throw new TemplateWorkflowError("VALIDATION_FAILED", `${name} não pode ser confirmado e recusado ao mesmo tempo`);
      const defaultValue = defaults[name];
      const stored = (current?.payload.sections[def.source] as Record<string, unknown> | undefined)?.[def.path];
      const state = profileDefaultState({ stored, defaultValue, link: links[name] });
      const link = { profileRevision: org!.revision, profileHash: org!.hash.slice(0, 16) };
      if (isRejected) {
        if (state === "REJECTED") continue;
        if (state === "DECIDED") throw new TemplateWorkflowError("STALE_STATE", `${name} já foi decidido neste processo; recarregue`);
        if (next[def.source]) delete next[def.source][def.path];
        nextLinks[name] = { value: valueFingerprint(defaultValue), ...link, rejected: true };
        changed = true;
        continue;
      }
      const value = normalizeValue2(def, input.values[name]);
      if (!value.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "valor inválido para o padrão ajustado", [{ code: "SOURCE_PAYLOAD_INVALID", path: name, message: value.reason }]);
      const same = valueFingerprint(value.value) === valueFingerprint(defaultValue);
      (same ? confirmed : adjusted).push(name);
      if (state === "DECIDED" && valueFingerprint(stored) === valueFingerprint(value.value)) continue;
      if (state === "DECIDED") throw new TemplateWorkflowError("STALE_STATE", `${name} já foi decidido neste processo; recarregue`);
      (next[def.source] ??= {})[def.path] = value.value;
      if (same) nextLinks[name] = { value: valueFingerprint(value.value), ...link }; else delete nextLinks[name];
      changed = true;
    }
    const result = { confirmed, adjusted, rejected: [...input.rejected] };
    if (!changed) return { recorded: null, ...result };
    // Conferido só quando há o que gravar: repetir a mesma confirmação continua sem efeito mesmo depois de a lista esvaziar.
    if ((org?.revision ?? 0) !== input.profileRevision) throw new TemplateWorkflowError("STALE_STATE", "o Perfil de Licitações mudou depois que a tela foi aberta; confira os padrões atuais");
    const expected = new Set(input.applicable);
    if (names.length !== expected.size || names.some((n) => !expected.has(n))) {
      throw new TemplateWorkflowError("STALE_STATE", "os padrões aplicáveis a este processo mudaram; recarregue e confira a lista completa");
    }
    next.PROCESS = { ...(next.PROCESS ?? {}), [PROFILE_CONFIRMATION_PATH]: nextLinks };
    const merged: GovernedPayload = { sections: next as GovernedPayload["sections"], ...(current?.payload.participation ? { participation: current.payload.participation } : {}) };
    const whole = validateGovernedPayload(catalog, "PROCESS", merged);
    if (!whole.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "o registro resultante é inválido", toIssues(whole.issues));
    const { evidence } = encodeGovernedPayload(GOVERNED_FIELDS_SCHEMA, merged);
    const out = await recordHumanDecision(ctx, {
      subjectType: GOVERNED_SUBJECT_TYPE.PROCESS, decisionType: GOVERNED_DECISION_TYPE.PROCESS, outcome: GOVERNED_OUTCOME.PROCESS, mode: "revision",
      subjectId: input.processId, evidence, act: input, expectedRevision: input.expectedRevision,
    });
    log.info("profile_defaults_confirmed", {
      organizationId: ctx.organizationId, processId: input.processId, profileRevision: org!.revision, confirmed, adjusted, rejected: input.rejected,
      decisionId: out.decision.id, revision: out.decision.revision, replayed: out.replayed, actorUserId: ctx.actor.userId, correlationId: ctx.correlationId,
    });
    return { recorded: out, ...result };
  }

  /**
   * MINUTA-REUSE-01 (C) — a pessoa conferiu, com o documento atual, valores cujo trecho de apoio mudou, e os manteve. O valor não muda; o vínculo com
   * a proposta antiga sai (o registro passa a ser da pessoa) e o ato fica no histórico.
   */
  async keepAfterSourceChange(ctx: WorkflowContext, input: DecisionActInput & { processId: string; catalogVersion: string; expectedRevision: number; names: readonly string[] }): Promise<RecordedDecision> {
    assertHumanActor(ctx.actor);
    requireConfirmed(input, "manter os dados conferidos com o documento atual");
    const catalog = this.catalog(input.catalogVersion);
    const current = await readGovernedRecord(ctx.organizationId, "PROCESS", input.processId, catalog).catch((e: unknown) => {
      throw new TemplateWorkflowError("VALIDATION_FAILED", e instanceof Error ? e.message : "registro corrente ilegível");
    });
    const sections = (current?.raw.sections ?? {}) as Record<string, Record<string, unknown>>;
    const links = { ...readConferenceLinks(sections.PROCESS) };
    for (const n of input.names) {
      if (!links[n]) throw new TemplateWorkflowError("STALE_STATE", `${n} não tem conferência a refazer; recarregue`);
      delete links[n];
    }
    const merged: GovernedPayload = {
      sections: { ...sections, PROCESS: { ...(sections.PROCESS ?? {}), [PROPOSAL_CONFERENCE_PATH]: links } } as GovernedPayload["sections"],
      ...(current?.payload.participation ? { participation: current.payload.participation } : {}),
    };
    const { evidence } = encodeGovernedPayload(GOVERNED_FIELDS_SCHEMA, merged);
    const out = await recordHumanDecision(ctx, {
      subjectType: GOVERNED_SUBJECT_TYPE.PROCESS, decisionType: GOVERNED_DECISION_TYPE.PROCESS, outcome: GOVERNED_OUTCOME.PROCESS, mode: "revision",
      subjectId: input.processId, evidence, act: input, expectedRevision: input.expectedRevision,
    });
    log.info("proposal_conference_kept", { organizationId: ctx.organizationId, processId: input.processId, names: input.names, decisionId: out.decision.id, revision: out.decision.revision, replayed: out.replayed, actorUserId: ctx.actor.userId, correlationId: ctx.correlationId });
    return out;
  }

  /**
   * REGIME DE PARTICIPAÇÃO dos Itens (item > lote > padrão): a configuração CANÔNICA que o Edital deriva. Registrada em Itens da
   * contratação, no mesmo registro do processo; as seções existentes são preservadas integralmente.
   */
  async recordItemsParticipation(ctx: WorkflowContext, input: DecisionActInput & { processId: string; catalogVersion: string; expectedRevision: number; participation: unknown;
    /** Fundamento ESCRITO pela pessoa no campo próprio; nunca a observação, a justificativa do ato formal ou o texto automático. */
    rationale?: string | null }): Promise<RecordedDecision> {
    assertHumanActor(ctx.actor);
    requireConfirmed(input, "registrar o regime de participação dos itens");
    const catalog = this.catalog(input.catalogVersion);
    const p = validateParticipation(input.participation);
    if (!p.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "participação inválida", toIssues(p.issues));
    const regimeDef = catalog.vars.find((v) => v.name === "julgamento.regimeParticipacao");
    const allowed = (regimeDef?.enumValues ?? []).filter((v) => !v.startsWith("Combinação por item"));
    const used = [p.value.default, ...Object.values(p.value.byLot ?? {}), ...Object.values(p.value.byItem ?? {})].filter((x): x is string => typeof x === "string");
    const bad = used.find((r) => !allowed.includes(r));
    if (bad) throw new TemplateWorkflowError("VALIDATION_FAILED", `regime de participação fora das opções do modelo: ${bad}`);
    const current = await readGovernedRecord(ctx.organizationId, "PROCESS", input.processId, catalog).catch((e: unknown) => {
      throw new TemplateWorkflowError("VALIDATION_FAILED", e instanceof Error ? e.message : "registro corrente ilegível");
    });
    // A conferência não depende do modelo informado pelo cliente: vale para todos, e a base gravada é montada só aqui.
    const { participation, check } = await this.checkedParticipation(ctx, input, p.value, current?.raw.sections);
    const sections = (current?.raw.sections ?? {}) as GovernedPayload["sections"];
    const merged: GovernedPayload = { sections: { ...sections, ITEMS: { ...sections.ITEMS, [PARTICIPATION_CHECK_PATH]: check } }, participation };
    const whole = validateGovernedPayload(catalog, "PROCESS", merged);
    if (!whole.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "o registro resultante é inválido", toIssues(whole.issues));
    const { evidence } = encodeGovernedPayload(GOVERNED_FIELDS_SCHEMA, merged);
    const out = await recordHumanDecision(ctx, {
      subjectType: GOVERNED_SUBJECT_TYPE.PROCESS, decisionType: GOVERNED_DECISION_TYPE.PROCESS, outcome: GOVERNED_OUTCOME.PROCESS, mode: "revision",
      subjectId: input.processId, evidence, act: input, expectedRevision: input.expectedRevision,
    });
    log.info("items_participation_recorded", { organizationId: ctx.organizationId, processId: input.processId, decisionId: out.decision.id, revision: out.decision.revision, replayed: out.replayed, actorUserId: ctx.actor.userId, correlationId: ctx.correlationId });
    return out;
  }

  /**
   * Conferência no SERVIDOR antes de gravar, em qualquer modelo: referências existentes, mesmo regime em todo o lote quando a disputa é por
   * lote, limites de MEI e de ME/EPP por unidade real de disputa e fundamento escrito onde a lei pede motivação (opção facultativa do
   * art. 48, IV, e exceção do art. 49 à exclusividade de ME/EPP). Nada é ajustado: recusa com o que falta e a decisão anterior permanece.
   * Limite ainda não verificável (sem data, valor ou referência vigente) não impede registrar a exclusividade de ME/EPP; impede a emissão.
   */
  private async checkedParticipation(
    ctx: WorkflowContext, input: { readonly processId: string; readonly rationale?: string | null }, p: GovernedParticipation,
    sections: Parameters<typeof loadParticipationFacts>[0]["sections"],
  ): Promise<{ readonly participation: GovernedParticipation; readonly check: ParticipationCheck }> {
    const refuse = (message: string, issues: { code: string; path: string; message: string }[] = []): never => { throw new TemplateWorkflowError("VALIDATION_FAILED", message, issues); };
    const facts = await loadParticipationFacts({ organizationId: ctx.organizationId, processId: input.processId, sections });
    if (!facts) throw new TemplateWorkflowError("NOT_FOUND", "recurso não encontrado nesta organização");
    const lots = new Set(facts.items.map((i) => i.lotCode)), keys = new Set(facts.items.map((i) => i.key));
    const unknown = [...Object.keys(p.byLot ?? {}).filter((c) => !lots.has(c)).map((c) => `byLot.${c}`), ...Object.keys(p.byItem ?? {}).filter((k) => !keys.has(k)).map((k) => `byItem.${k}`)];
    if (unknown.length) refuse("há item ou lote que não existe mais neste processo; recarregue os Itens da contratação", unknown.slice(0, 20).map((path) => ({ code: "PARTICIPATION_REF_UNKNOWN", path: `participation.${path}`, message: "item ou lote inexistente neste processo" })));
    if (facts.dispute.state === "OK" && facts.dispute.unit === "lote") {
      const mixed = mixedLots(p, facts.items);
      if (mixed.length) refuse(`a disputa é por lote: defina um único regime para cada lote (${mixed.map((c) => `Lote ${c}`).join(", ")})`, mixed.map((c) => ({ code: "MEI_LOT_MIXED", path: `participation.byLot.${c}`, message: "itens do mesmo lote com regimes diferentes" })));
    }
    const mei = assessMeiParticipation(p, facts);
    if (mei.state === "BLOCKED") refuse(mei.issues.map((i) => i.message).join(" "), mei.issues.map((i) => ({ code: i.code, path: i.ref ? `participation.${i.ref}` : "participation", message: i.message })));
    // Regra de MEI que não alcança nenhum item hoje viraria reserva automática para item futuro.
    if (mei.state === "NOT_USED" && mentionsMei(p)) refuse(`nenhum item usa "${MEI_EXCLUSIVE_REGIME}" nesta configuração; retire a opção ou aplique-a a um item ou lote`);
    const over = unitsOverMeEppLimit(p, facts);
    if (over.length) refuse(over.slice(0, 10).map((u) => overLimitMessage(u, facts)).join(" "), over.map((u) => ({ code: "PARTICIPATION_OVER_LIMIT", path: `participation.${u.ref}`, message: overLimitMessage(u, facts) })));
    const exceptions = unitsNeedingException(p, facts);
    if ((mei.state === "OK" || exceptions.length > 0) && (input.rationale ?? "").trim().length < MIN_RATIONALE) {
      refuse(mei.state === "OK"
        ? `explique por que reservar a MEI (a exclusividade do art. 48, IV, é opcional)${exceptions.length ? ` e por que não aplicar a exclusividade de ME/EPP (art. 49 da LC nº 123/2006) em ${exceptions.map((u) => u.label).slice(0, 10).join(", ")}` : ""}`
        : `explique por que não aplicar a exclusividade de ME/EPP (art. 49 da LC nº 123/2006): ${exceptions.map((u) => u.label).slice(0, 10).join(", ")}`,
        [{ code: "PARTICIPATION_RATIONALE_REQUIRED", path: "rationale", message: `fundamento com ao menos ${MIN_RATIONALE} caracteres` }]);
    }
    return {
      participation: mei.state === "OK" ? { ...p, meiBasis: mei.basis } : p,
      check: buildParticipationCheck(p, facts, input.rationale ?? null),
    };
  }

  /** Campos governados do ÓRGÃO: POLICY (política institucional) e IDENTITY (extensão da identidade). */
  recordOrganizationFields(ctx: WorkflowContext, input: RecordFieldsInput): Promise<RecordedDecision> {
    return this.record(ctx, "ORG", GOVERNED_ORG_SUBJECT, input, "registrar os campos governados do órgão");
  }

  /**
   * PERFIL INSTITUCIONAL DE LICITAÇÕES (escopo ÓRGÃO): papéis (nome/cargo/ato/vigência) e PADRÕES institucionais explícitos.
   * Mesmo ledger e mesma revisão do registro do órgão (CAS por registro inteiro); cada gravação cria uma NOVA revisão — a anterior
   * continua no histórico e os manifests antigos mantêm seu fingerprint. `roles` e `defaults`, quando informados, SUBSTITUEM por
   * inteiro o respectivo bloco (para os nomes deste catálogo); o que não for informado é preservado.
   * Padrão só para variável elegível (Authority Matrix) e valor válido pelo tipo; nada é copiado de "último processo".
   */
  async recordOrganizationProfile(ctx: WorkflowContext, input: DecisionActInput & { catalogVersion: string; expectedRevision: number; roles?: unknown; defaults?: unknown; platforms?: unknown }): Promise<RecordedDecision> {
    assertHumanActor(ctx.actor);
    requireConfirmed(input, "registrar o Perfil institucional de Licitações");
    if (input.roles === undefined && input.defaults === undefined && input.platforms === undefined) throw new TemplateWorkflowError("VALIDATION_FAILED", "informe papéis, padrões institucionais e/ou o Perfil da plataforma");
    const catalog = this.catalog(input.catalogVersion);
    if (input.roles !== undefined) {
      const r = validateRoleAssignments(input.roles);
      if (!r.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "papéis institucionais inválidos", r.issues.map((m) => ({ code: "SOURCE_PAYLOAD_INVALID", path: "roles", message: m })));
    }
    let nextDefaults: Record<string, unknown> | undefined;
    const current = await readGovernedRecord(ctx.organizationId, "ORG", GOVERNED_ORG_SUBJECT, catalog).catch((e: unknown) => {
      throw new TemplateWorkflowError("VALIDATION_FAILED", e instanceof Error ? e.message : "registro corrente ilegível");
    });
    if (input.defaults !== undefined) {
      const d = validateDefaults(catalog, input.defaults, "write");
      if (!d.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "padrões institucionais inválidos", toIssues(d.issues));
      // Substitui só os nomes DESTE catálogo; padrões de outros modelos permanecem.
      const declaredNames = new Set(catalog.vars.map((v) => v.name));
      const foreign = Object.fromEntries(Object.entries((current?.raw.defaults ?? {}) as Record<string, unknown>).filter(([n]) => !declaredNames.has(n)));
      nextDefaults = { ...foreign, ...d.value };
    }
    // Perfil da plataforma: cada plataforma informada SUBSTITUI o seu perfil inteiro (revisão nova, histórico preservado); as demais permanecem.
    let nextPlatforms: Record<string, unknown> | undefined;
    if (input.platforms !== undefined) {
      const pl = validatePlatforms(catalog, input.platforms);
      if (!pl.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "Perfil da plataforma inválido", toIssues(pl.issues));
      nextPlatforms = { ...((current?.raw.platforms ?? {}) as Record<string, unknown>), ...pl.value };
    }
    const merged: GovernedPayload = {
      sections: { ...((current?.raw.sections ?? {}) as GovernedPayload["sections"]) },
      ...(nextPlatforms !== undefined ? { platforms: nextPlatforms as GovernedPayload["platforms"] } : current?.raw.platforms ? { platforms: current.raw.platforms as GovernedPayload["platforms"] } : {}),
      ...(input.roles !== undefined ? { roles: input.roles as GovernedPayload["roles"] } : current?.raw.roles ? { roles: current.raw.roles as GovernedPayload["roles"] } : {}),
      ...(nextDefaults !== undefined ? { defaults: nextDefaults } : current?.raw.defaults ? { defaults: current.raw.defaults as GovernedPayload["defaults"] } : {}),
    };
    const whole = validateGovernedPayload(catalog, "ORG", merged);
    if (!whole.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "o registro resultante é inválido", toIssues(whole.issues));
    const { evidence } = encodeGovernedPayload(GOVERNED_FIELDS_SCHEMA, merged);
    const out = await recordHumanDecision(ctx, {
      subjectType: GOVERNED_SUBJECT_TYPE.ORG, decisionType: GOVERNED_DECISION_TYPE.ORG, outcome: GOVERNED_OUTCOME.ORG, mode: "revision",
      subjectId: GOVERNED_ORG_SUBJECT, evidence, act: input, expectedRevision: input.expectedRevision,
    });
    log.info("licitacoes_profile_recorded", {
      organizationId: ctx.organizationId, decisionId: out.decision.id, revision: out.decision.revision, replayed: out.replayed, actorUserId: ctx.actor.userId,
      roles: input.roles !== undefined ? Object.keys(input.roles as object).length : undefined, platforms: nextPlatforms ? Object.keys(nextPlatforms).length : undefined, defaults: nextDefaults ? Object.keys(nextDefaults).length : undefined, correlationId: ctx.correlationId,
    });
    return out;
  }

  /**
   * DATA-BASE DO ORÇAMENTO (PR #288 final): a data de referência do orçamento estimado é uma decisão registrada UMA vez, NA ORIGEM
   * (Pesquisa de Preços / orçamento), no ledger governado existente (seção BUDGET do registro do processo, CAS do registro inteiro).
   * O Edital e os demais documentos apenas a CONSOMEM. Timestamps técnicos (`price_research.created_at`) não são autoridade.
   * Único escritor deste caminho: a escrita genérica do Edital o recusa (`DERIVED_AUTHORITY_OWNED`).
   */
  async recordBudgetBaseDate(ctx: WorkflowContext, input: DecisionActInput & { processId: string; catalogVersion: string; baseDate: string; expectedRevision: number }): Promise<RecordedDecision> {
    assertHumanActor(ctx.actor);
    requireConfirmed(input, "registrar a data-base do orçamento");
    const catalog = this.catalog(input.catalogVersion);
    const def = catalog.vars.find((v) => DERIVED_VARIABLES[v.name] === "BUDGET_DATE");
    if (!def) throw new TemplateWorkflowError("VALIDATION_FAILED", "o modelo vinculado não usa data-base do orçamento");
    const norm = normalizeValue2(def, input.baseDate);
    if (!norm.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "data-base inválida", [{ code: "SOURCE_PAYLOAD_INVALID", path: `${def.source}.${def.path}`, message: norm.reason }]);
    const current = await readGovernedRecord(ctx.organizationId, "PROCESS", input.processId, catalog).catch((e: unknown) => {
      throw new TemplateWorkflowError("VALIDATION_FAILED", e instanceof Error ? e.message : "registro corrente ilegível");
    });
    const rawSections = (current?.raw.sections ?? {}) as Record<string, Record<string, unknown>>;
    const merged: GovernedPayload = {
      sections: { ...rawSections, [def.source]: { ...(rawSections[def.source] ?? {}), [def.path]: norm.value } } as GovernedPayload["sections"],
      ...(current?.payload.participation ? { participation: current.payload.participation } : {}),
    };
    const whole = validateGovernedPayload(catalog, "PROCESS", merged);
    if (!whole.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "o registro resultante é inválido", toIssues(whole.issues));
    const { evidence } = encodeGovernedPayload(GOVERNED_FIELDS_SCHEMA, merged);
    const out = await recordHumanDecision(ctx, {
      subjectType: GOVERNED_SUBJECT_TYPE.PROCESS, decisionType: GOVERNED_DECISION_TYPE.PROCESS, outcome: GOVERNED_OUTCOME.PROCESS, mode: "revision",
      subjectId: input.processId, evidence, act: input, expectedRevision: input.expectedRevision,
    });
    log.info("budget_base_date_recorded", { organizationId: ctx.organizationId, processId: input.processId, baseDate: input.baseDate, decisionId: out.decision.id, revision: out.decision.revision, replayed: out.replayed, actorUserId: ctx.actor.userId, correlationId: ctx.correlationId });
    return out;
  }

  /**
   * DADOS ORÇAMENTÁRIOS DO PROCESSO (LICIGOV-FAST PR-2): dotação orçamentária e fonte de recursos, DECLARADAS uma vez por pessoa autorizada
   * e consumidas pelo TR e pelo Edital. Escritor ÚNICO deste caminho (a escrita genérica e a CertameConfig o recusam: `DERIVED_AUTHORITY_OWNED`
   * / `NOT_CERTAME_CONFIG`). Mesmo registro governado do processo e MESMO caminho em que a CertameConfig gravava (sem segunda fonte de verdade,
   * sem migração). CAS do registro inteiro + idempotência + confirmação humana; histórico no ledger existente.
   *
   * `undefined` = não altera o campo; `null` = remove o valor declarado (volta a pendente; o histórico permanece). Substituir um valor JÁ
   * registrado por outro diferente exige `confirmReplace` (nunca sobrescrita silenciosa). Declarado ≠ verificado: nada aqui afirma conferência
   * contábil.
   */
  async recordBudgetAllocation(ctx: WorkflowContext, input: DecisionActInput & {
    processId: string; catalogVersion: string; expectedRevision: number;
    dotacaoOrcamentaria?: string | null; fonteRecursos?: string | null; confirmReplace?: boolean;
  }): Promise<RecordedDecision> {
    assertHumanActor(ctx.actor);
    requireConfirmed(input, "registrar os dados orçamentários do processo");
    const catalog = this.catalog(input.catalogVersion);
    const wanted: Array<[string, string | null]> = [];
    if (input.dotacaoOrcamentaria !== undefined) wanted.push(["julgamento.dotacaoOrcamentaria", input.dotacaoOrcamentaria]);
    if (input.fonteRecursos !== undefined) wanted.push(["julgamento.fonteRecursos", input.fonteRecursos]);
    if (wanted.length === 0) throw new TemplateWorkflowError("VALIDATION_FAILED", "informe a dotação orçamentária e/ou a fonte de recursos (nada foi alterado)");
    const current = await readGovernedRecord(ctx.organizationId, "PROCESS", input.processId, catalog).catch((e: unknown) => {
      throw new TemplateWorkflowError("VALIDATION_FAILED", e instanceof Error ? e.message : "registro corrente ilegível");
    });
    const rawSections = (current?.raw.sections ?? {}) as Record<string, Record<string, unknown>>;
    const nextSections: Record<string, Record<string, unknown>> = { ...rawSections };
    const replaced: string[] = [];
    for (const [name, raw] of wanted) {
      const def = catalog.vars.find((v) => v.name === name && DERIVED_VARIABLES[v.name] === "BUDGET_ALLOCATION");
      if (!def) throw new TemplateWorkflowError("VALIDATION_FAILED", `o modelo vinculado não usa ${name}`);
      const section = { ...(nextSections[def.source] ?? {}) };
      const before = section[def.path];
      if (raw === null) {
        delete section[def.path];
      } else {
        const norm = normalizeValue2(def, raw);
        if (!norm.ok || typeof norm.value !== "string" || norm.value.trim() === "") {
          throw new TemplateWorkflowError("VALIDATION_FAILED", "valor inválido", [{ code: "SOURCE_PAYLOAD_INVALID", path: `${def.source}.${def.path}`, message: norm.ok ? "texto vazio" : norm.reason }]);
        }
        if (typeof before === "string" && before.trim() !== "" && before !== norm.value) replaced.push(name);
        section[def.path] = norm.value;
      }
      if (raw === null && typeof before === "string" && before.trim() !== "") replaced.push(name);
      nextSections[def.source] = section;
    }
    if (replaced.length > 0 && input.confirmReplace !== true) {
      throw new TemplateWorkflowError("CONFLICT", "já existe valor registrado diferente; confirme a substituição (nada foi alterado)",
        replaced.map((n) => ({ code: "BUDGET_ALLOCATION_REPLACE_UNCONFIRMED", path: n, message: `${n}: substituir o valor registrado exige confirmação explícita` })));
    }
    const merged: GovernedPayload = {
      sections: nextSections as GovernedPayload["sections"],
      ...(current?.payload.participation ? { participation: current.payload.participation } : {}),
    };
    const whole = validateGovernedPayload(catalog, "PROCESS", merged);
    if (!whole.ok) throw new TemplateWorkflowError("VALIDATION_FAILED", "o registro resultante é inválido", toIssues(whole.issues));
    const { evidence } = encodeGovernedPayload(GOVERNED_FIELDS_SCHEMA, merged);
    const out = await recordHumanDecision(ctx, {
      subjectType: GOVERNED_SUBJECT_TYPE.PROCESS, decisionType: GOVERNED_DECISION_TYPE.PROCESS, outcome: GOVERNED_OUTCOME.PROCESS, mode: "revision",
      subjectId: input.processId, evidence, act: input, expectedRevision: input.expectedRevision,
    });
    log.info("budget_allocation_recorded", {
      organizationId: ctx.organizationId, processId: input.processId, fields: wanted.map(([n]) => n), replaced, decisionId: out.decision.id,
      revision: out.decision.revision, replayed: out.replayed, actorUserId: ctx.actor.userId, correlationId: ctx.correlationId,
    });
    return out;
  }

  /** Divulgação do orçamento do processo: o resultado (público | sigiloso) é a decisão — sem padrão. */
  async recordBudgetDisclosure(ctx: WorkflowContext, input: DecisionActInput & { processId: string; disclosure: BudgetDisclosure; expectedRevision: number }): Promise<RecordedDecision> {
    assertHumanActor(ctx.actor);
    requireConfirmed(input, "registrar a divulgação do orçamento");
    if (!(BUDGET_DISCLOSURES as readonly string[]).includes(input.disclosure)) throw new TemplateWorkflowError("VALIDATION_FAILED", "divulgação do orçamento deve ser publico ou sigiloso");
    const out = await recordHumanDecision(ctx, {
      subjectType: "procurement.budget_disclosure", decisionType: "budget_disclosure", outcome: input.disclosure, mode: "revision",
      subjectId: input.processId, evidence: [`disclosure:${input.disclosure}`], act: input, expectedRevision: input.expectedRevision,
    });
    log.info("budget_disclosure_recorded", { organizationId: ctx.organizationId, processId: input.processId, disclosure: input.disclosure, decisionId: out.decision.id, revision: out.decision.revision, replayed: out.replayed, actorUserId: ctx.actor.userId, correlationId: ctx.correlationId });
    return out;
  }
}
