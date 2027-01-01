/**
 * CAMADA DE REUSO DE CONTEXTO do Edital (CONTEXT_REUSE 2.0). Fonte ÚNICA do que o sistema já sabe além das projeções canônicas:
 *
 *  - TR_PARAM    parâmetro estruturado do TR (fato `tr.param.<variável>` do Contexto Canônico; fonte `tr`, ator humano);
 *  - ORG_ROLE    papel institucional do Perfil de Licitações (nome/cargo/ato/vigência), projeção determinística por variável;
 *  - ORG_DEFAULT padrão institucional EXPLÍCITO (criado por ação humana) — só para variável elegível e valor válido;
 *  - ITEMS (DFD) quantidade preliminar da demanda a partir dos Itens da contratação — só quando nenhuma pessoa declarou o valor.
 *
 * Usada pela composição (`canonicalSources`) e pela preparação (`editalPreparationService`): o que a tela mostra como "reaproveitado" é
 * exatamente o que o composer consome. Nada é inferido: sem dado ⇒ sem valor (a variável segue pendente, com a entrada correta).
 * Multi-tenant: tudo é lido por (organizationId[, processId]); nunca "último processo".
 */
import { profileDefaultState, readProfileConfirmations } from "../../domain/institutionalTemplates/profileDefaults";
import { listContextFacts } from "../../db/procurementContext";
import { ADJUDICATION_DECISION_TEXT, adjudicationFormSelection, resolveAdjudicationForEdital } from "../../domain/adjudicationFormSelection";
import { resolveProcurementContext } from "../canonicalContextService";
import { getOfficialDocument } from "../../db/officialDocuments";
import type { VariableCatalog2 } from "../../domain/institutionalTemplates";
import {
  ROLE_LABEL, authorityEntryOf, isDefaultEligible, resolveRoleVariable, type EntryPoint, type RoleKey,
} from "../../domain/institutionalTemplates/editalAuthorityMatrix";
import {
  BLL_PLATFORM, DERIVED_VARIABLES, SCHEDULE, deriveRegimeParticipacao, deriveSchedule, isIsoDate, resolvePlatformVariable,
  type ItemStructure, type PlatformProfiles,
} from "../../domain/institutionalTemplates/certameAuthority";
import { assessMeiParticipation, mentionsMei, type MeiStatus } from "../../domain/institutionalTemplates/meiExclusivity";
import {
  legacyMarksOf, meEppScopeText, readParticipationCheck, regimesInUse, reviewParticipation, type ParticipationReview,
} from "../../domain/institutionalTemplates/participationGovernance";
import { ME_EPP_EXCLUSIVE_REGIME, RESERVED_QUOTA_REGIME } from "../../domain/institutionalTemplates/meiExclusivity";
import type { GovernedRecord } from "./governedFieldsStore";
import { itemStructureOf, loadParticipationFacts } from "./participationFacts";
import { TR_PARAMS_DIGEST_RE, resolveTrParams, trParamsDigest, type ResolvedTrParam } from "../../domain/trStructuredParams";
import type { DefinitionDocumentKind } from "../../domain/institutionalTemplates/definitionDocument";
import { validateDefaults } from "../../domain/institutionalTemplates/governedSources";
import { templateHash } from "../../domain/institutionalTemplates/semanticHash";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { DEMAND_QUANTITY_VARIABLE, demandQuantityFromItems, type DemandQuantity } from "../../domain/institutionalTemplates/demandQuantity";

export type ReuseKind = "TR_PARAM" | "ORG_ROLE" | "ORG_DEFAULT" | "PLATFORM" | "ITEMS" | "BUDGET" | "LIFECYCLE" | "SCHEDULE";

export interface ReusedValue {
  /** MINUTA-REUSE-01 (D) — derivado de um padrão do Perfil ainda não confirmado: também é sugestão. */
  readonly fromSuggestion?: true;
  readonly kind: ReuseKind;
  readonly value: unknown;
  readonly origin: { readonly label: string; readonly ref: Readonly<Record<string, string | number>> };
}

export type ReuseProblemCode =
  | "ROLE_MISSING" | "ROLE_STALE" | "DEFAULT_INCOMPATIBLE" | "TR_PARAM_INVALID" | "TR_PARAM_CONFLICT"
  | "PLATFORM_MISSING" | "ITEMS_MISSING" | "ITEMS_AMBIGUOUS" | "ITEMS_INVALID" | "BUDGET_DATE_MISSING" | "SCHEDULE_BASE_MISSING"
  /** LICIGOV-FAST PR-2 — informação orçamentária do processo ainda não registrada: pendência INFORMATIVA (não bloqueia). */
  | "BUDGET_ALLOCATION_PENDING"
  /** MODEL-ENABLEMENT-FAST-01 (OWN-03) — forma de adjudicação sem confirmação humana / incompatível com o modelo / em conflito com os Itens. */
  | "ADJUDICATION_PENDING" | "ADJUDICATION_UNSUPPORTED" | "ADJUDICATION_CONFLICT";
/** `fix` = onde a pessoa resolve (a origem da autoridade), nunca o Edital. */
export interface ReuseProblem { readonly name: string; readonly kind: ReuseKind; readonly code: ReuseProblemCode; readonly reason: string; readonly role?: RoleKey; readonly fix?: EntryPoint }

export interface ContextReuse {
  /** MINUTA-REUSE-01 (D) — padrões confirmados que mudaram no Perfil: o valor registrado deixa de valer até nova confirmação. */
  readonly reopenedDefaults?: ReadonlySet<string>;
  readonly values: ReadonlyMap<string, ReusedValue>;
  readonly problems: ReadonlyMap<string, ReuseProblem>;
  /** MEI-DOC-JOURNEY-01 — situação da opção por exclusividade de MEI registrada em Itens, conferida com os fatos atuais. */
  readonly mei: MeiStatus;
  /** PARTICIPATION-GOVERNANCE-CLOSURE-01 — os demais regimes registrados em Itens, conferidos com os fatos atuais. */
  readonly participation: ParticipationReview;
  /** Todos os parâmetros do TR do catálogo (inclusive UNSET) — base da seção do TR e da avaliação de condições. */
  readonly trParams: ReadonlyMap<string, ResolvedTrParam>;
  readonly trDigest: string;
  readonly orgProfile: { readonly revision: number; readonly hash: string } | null;
}

/** Variáveis do catálogo que o TR estruturado alimenta (entrada = seção de parâmetros do TR). */
export function trParamDefs(catalog: VariableCatalog2): VariableDef2[] {
  return catalog.vars.filter((v) => authorityEntryOf(v.name)?.entry === "TR_SECTION" && v.type !== "document_ref" && v.type !== "table");
}

export interface ReuseInputs {
  readonly catalog: VariableCatalog2;
  readonly orgRecord: GovernedRecord | null;
  readonly trAssertions: Parameters<typeof resolveTrParams>[1];
  /** Data (AAAA-MM-DD) de referência para vigência de papéis. */
  readonly asOf: string;
  /** Registro governado do PROCESSO (CertameConfig + participação): base do cronograma derivado e do regime de participação. */
  readonly processRecord?: GovernedRecord | null;
  /** Estrutura canônica dos Itens (item × lote); `null` = indisponível. */
  readonly items?: readonly ItemStructure[] | null;
  /** Conferência da opção por MEI (calculada por `loadContextReuse`). Registro com MEI sem conferência ⇒ bloqueado, nunca presumido. */
  readonly mei?: MeiStatus;
  /** Conferência dos demais regimes (calculada por `loadContextReuse`, só nos modelos que derivam o regime). */
  readonly participation?: ParticipationReview;
  /** Quantidade/unidade por item, projetada dos Itens da contratação (só o DFD declara a variável). */
  readonly demandQuantity?: DemandQuantity | null;
  /** Só na composição do PRÓPRIO TR: o objeto do processo (a emissão do TR registra este mesmo objeto). */
  readonly trObject?: string | null;
}

export const TR_ADJUDICATION_VARIABLE = "tr.formaAdjudicacao";
const TR_OBJECT_VARIABLE = "processo.objetoCompleto";
const hasText = (v: unknown): boolean => typeof v === "string" && v.trim() !== "";

const storedAt = (catalog: VariableCatalog2, record: GovernedRecord | null | undefined, name: string): unknown => {
  const v = catalog.vars.find((x) => x.name === name);
  if (!v) return undefined;
  const sec = record?.payload.sections[v.source] as Record<string, unknown> | undefined;
  return sec && Object.prototype.hasOwnProperty.call(sec, v.path) ? sec[v.path] : undefined;
};

/** Puro: monta o reuso a partir dos registros já lidos. */
export function buildContextReuse(input: ReuseInputs): ContextReuse {
  const { catalog, orgRecord, asOf } = input;
  const values = new Map<string, ReusedValue>();
  const problems = new Map<string, ReuseProblem>();
  const profileRef = { revision: orgRecord?.revision ?? 0, hash: (orgRecord?.hash ?? "").slice(0, 12) };

  const trParams = resolveTrParams(trParamDefs(catalog), input.trAssertions);
  const rejectedDefaults = new Map((orgRecord?.payload.defaultsRejected ?? []).map((r) => [r.name, r.reason] as const));

  const platforms = orgRecord?.payload.platforms as PlatformProfiles | undefined;
  const platformRef = { revision: orgRecord?.revision ?? 0, hash: (orgRecord?.hash ?? "").slice(0, 12) };
  const itemsList = input.items ?? null;
  const mei: MeiStatus = input.mei ?? (mentionsMei(input.processRecord?.payload.participation)
    ? { state: "BLOCKED", issues: [{ code: "MEI_BASIS_MISSING", ref: null, message: "O regime exclusivo de MEI ainda não foi conferido com os Itens da contratação." }] }
    : { state: "NOT_USED" });
  const participation: ParticipationReview = input.participation ?? { blocking: [], warnings: [] };
  const decidedParticipation = input.processRecord?.payload.participation;
  const derive = (v: VariableCatalog2["vars"][number], kind: NonNullable<(typeof DERIVED_VARIABLES)[string]>): void => {
    const problem = (kindR: ReuseKind, code: ReuseProblemCode, reason: string, fix: EntryPoint) => problems.set(v.name, { name: v.name, kind: kindR, code, reason, fix });
    switch (kind) {
      case "PLATFORM": {
        const r = resolvePlatformVariable(v.name, platforms);
        if (!r) return;
        if (r.state === "OK") values.set(v.name, { kind: "PLATFORM", value: r.value, origin: { label: `Perfil da plataforma · ${r.platform.toUpperCase()}`, ref: { ...platformRef, platform: r.platform } } });
        else problem("PLATFORM", "PLATFORM_MISSING", r.reason, "PLATFORM_PROFILE");
        return;
      }
      case "FORMA_JULGAMENTO": {
        // MODEL-ENABLEMENT-FAST-01 (OWN-03): o ramo item × lote do Edital segue a DECISÃO humana única (fato `selection.adjudicationForm`),
        // conferida contra a estrutura dos Itens. A estrutura sozinha é só SUGESTÃO: sem confirmação ⇒ pendência (minuta com lacuna,
        // emissão recusada); divergência ⇒ conflito explícito; "global" ⇒ sem ramo no modelo (pendência, nunca encaixada).
        const sel = adjudicationFormSelection(input.trAssertions);
        const r = resolveAdjudicationForEdital(sel, itemsList);
        if (r.state === "CONFIRMED") {
          values.set(v.name, { kind: "ITEMS", value: r.value, origin: { label: "Decisão do processo · forma de adjudicação confirmada (coerente com os Itens)", ref: { items: itemsList?.length ?? 0, decisionHash: sel.valueHash ?? "", actorUserId: sel.actorUserId ?? 0 } } });
        } else if (!itemsList && r.state !== "PENDING") problem("ITEMS", "ITEMS_MISSING", "estrutura dos Itens da contratação indisponível", "ITEMS");
        else problem("ITEMS", r.state === "PENDING" ? "ADJUDICATION_PENDING" : r.state === "UNSUPPORTED" ? "ADJUDICATION_UNSUPPORTED" : "ADJUDICATION_CONFLICT", r.reason, "ITEMS");
        return;
      }
      case "REGIME_PARTICIPACAO": {
        if (!itemsList) { problem("ITEMS", "ITEMS_MISSING", "estrutura dos Itens da contratação indisponível", "ITEMS"); return; }
        const review = [...(mei.state === "BLOCKED" ? mei.issues : []), ...participation.blocking];
        if (review.length) { problem("ITEMS", "ITEMS_INVALID", `Regime de participação: ${review.map((i) => i.message).join(" ")}`, "ITEMS"); return; }
        const r = deriveRegimeParticipacao(input.processRecord?.payload.participation, itemsList, v.enumValues ?? []);
        if (r.state === "OK") values.set(v.name, { kind: "ITEMS", value: r.value, origin: { label: r.combined ? "Itens da contratação (regimes diferentes por item/lote)" : "Itens da contratação (regime de participação)", ref: { items: itemsList.length, revision: input.processRecord?.revision ?? 0 } } });
        else problem("ITEMS", r.state === "MISSING" ? "ITEMS_MISSING" : "ITEMS_INVALID", r.reason, "ITEMS");
        return;
      }
      case "EXCLUSIVIDADE_MEI":
        // Só `true` com a opção CONFERIDA; bloqueada ⇒ `false` e a pendência (única) fica no regime de participação, que impede a emissão.
        values.set(v.name, { kind: "ITEMS", value: mei.state === "OK", origin: { label: "Itens da contratação (regime de participação)", ref: { items: itemsList?.length ?? 0, revision: input.processRecord?.revision ?? 0 } } });
        return;
      case "EXCLUSIVIDADE_ME_EPP":
      case "COTA_RESERVADA":
      case "ABRANGENCIA_ME_EPP": {
        // Mesmo estado do quadro de itens: a cláusula acompanha o regime decidido. Pendência de conferência fica (única) no regime acima.
        if (!itemsList) return;
        const value = kind === "ABRANGENCIA_ME_EPP" ? meEppScopeText(decidedParticipation, itemsList)
          : regimesInUse(decidedParticipation, itemsList).has(kind === "COTA_RESERVADA" ? RESERVED_QUOTA_REGIME : ME_EPP_EXCLUSIVE_REGIME);
        if (value !== null) values.set(v.name, { kind: "ITEMS", value, origin: { label: "Itens da contratação (regime de participação)", ref: { items: itemsList.length, revision: input.processRecord?.revision ?? 0 } } });
        return;
      }
      case "BUDGET_DATE": {
        // AUTORIDADE EXPLÍCITA: a data-base registrada UMA vez na Pesquisa de Preços/orçamento (ledger governado, BUDGET). Timestamps
        // técnicos (`price_research.created_at`) NUNCA entram aqui — no máximo são sugestão de UX que a pessoa confirma.
        const stored = storedAt(catalog, input.processRecord, v.name);
        if (typeof stored === "string" && isIsoDate(stored)) {
          values.set(v.name, { kind: "BUDGET", value: stored, origin: { label: "Pesquisa de Preços (data-base registrada)", ref: { baseDate: stored, revision: input.processRecord?.revision ?? 0, hash: (input.processRecord?.hash ?? "").slice(0, 12) } } });
        } else problem("BUDGET", "BUDGET_DATE_MISSING", "Data-base do orçamento não registrada.", "PRICE_RESEARCH");
        return;
      }
      case "BUDGET_ALLOCATION": {
        // LICIGOV-FAST PR-2: dotação/fonte DECLARADAS uma vez no processo (mesmo caminho do registro governado em que a CertameConfig as
        // gravava: valores anteriores continuam válidos). Declarado por pessoa autorizada ≠ verificado na contabilidade.
        const stored = storedAt(catalog, input.processRecord, v.name);
        if (typeof stored === "string" && stored.trim() !== "") {
          values.set(v.name, { kind: "BUDGET", value: stored, origin: { label: "Dados orçamentários do processo (declarado)", ref: { revision: input.processRecord?.revision ?? 0, hash: (input.processRecord?.hash ?? "").slice(0, 12) } } });
        } else problem("BUDGET", "BUDGET_ALLOCATION_PENDING", "Ainda não informada — pendência informativa (não impede gerar nem emitir o documento).", "PROCESS_BUDGET");
        return;
      }
      case "EMISSION_DATE":
        // Late-bound: NÃO há valor na composição. A data nasce no ato oficial de emissão (ciclo de vida); aqui nada é fabricado.
        return;
      default: return;
    }
  };

  for (const v of catalog.vars) {
    const entry = authorityEntryOf(v.name);
    if (!entry) continue;

    // 1) papel institucional
    const role = resolveRoleVariable(v.name, orgRecord?.payload.roles, asOf);
    if (role) {
      if (role.state === "OK") {
        values.set(v.name, { kind: "ORG_ROLE", value: role.value, origin: { label: `Perfil de Licitações · ${ROLE_LABEL[role.role]}`, ref: { ...profileRef, role: role.role } } });
      } else {
        problems.set(v.name, { name: v.name, kind: "ORG_ROLE", code: role.state === "STALE" ? "ROLE_STALE" : "ROLE_MISSING", reason: role.reason, role: role.role });
      }
      continue;
    }

    // 1b) autoridades DERIVADAS (PR #288): plataforma, itens, orçamento, ciclo de vida. Nunca entrada do Edital.
    const dk = DERIVED_VARIABLES[v.name];
    if (dk && dk !== "SCHEDULE") {
      derive(v, dk);
      continue;
    }

    // 2) parâmetro estruturado do TR
    const tp = trParams.get(v.name);
    if (tp) {
      if (tp.status === "SET") {
        values.set(v.name, {
          kind: "TR_PARAM", value: tp.value,
          origin: { label: "Parâmetros estruturados do TR", ref: { sourceId: tp.field.source?.id ?? "", sourceVersion: tp.field.source?.version ?? "", status: tp.field.status } },
        });
      } else if (tp.status === "INVALID") problems.set(v.name, { name: v.name, kind: "TR_PARAM", code: "TR_PARAM_INVALID", reason: tp.reason ?? "valor inválido" });
      else if (tp.status === "CONFLICT") problems.set(v.name, { name: v.name, kind: "TR_PARAM", code: "TR_PARAM_CONFLICT", reason: tp.reason ?? "conflito" });
      continue;
    }

    // 3) padrão institucional explícito (decisões do certame elegíveis)
    if ((entry.cls === "CERTAME_CONFIG" || entry.cls === "CERTAME_SCHEDULE") && isDefaultEligible(v.name) && orgRecord?.payload.defaults && Object.prototype.hasOwnProperty.call(orgRecord.payload.defaults, v.name)) {
      values.set(v.name, { kind: "ORG_DEFAULT", value: orgRecord.payload.defaults[v.name], origin: { label: "Padrão institucional", ref: profileRef } });
    } else if (rejectedDefaults.has(v.name)) {
      problems.set(v.name, { name: v.name, kind: "ORG_DEFAULT", code: "DEFAULT_INCOMPATIBLE", reason: rejectedDefaults.get(v.name)! });
    }
  }

  // DFD-ITEMS-CONTEXT-REUSE-01 — os itens cadastrados preenchem a quantidade do DFD SÓ onde não há valor declarado por pessoa (que prevalece;
  // a divergência é indicada na tela). Itens ausentes/incompletos ⇒ sem valor: a variável segue pendente.
  const demand = input.demandQuantity;
  if (demand?.state === "READY" && catalog.vars.some((v) => v.name === DEMAND_QUANTITY_VARIABLE)) {
    const declared = storedAt(catalog, input.processRecord, DEMAND_QUANTITY_VARIABLE);
    if (typeof declared !== "string" || declared.trim() === "") {
      values.set(DEMAND_QUANTITY_VARIABLE, { kind: "ITEMS", value: demand.text, origin: { label: "Itens da contratação (quantidade prevista e unidade)", ref: { items: demand.itemCount, contextDigest: demand.contextDigest.slice(0, 16) } } });
    }
  }

  // LICIGOV-FAST-PROCUREMENT-01 — forma de adjudicação já CONFIRMADA por pessoa no processo (Itens) entra no TR; valor declarado prevalece.
  const adjudication = adjudicationFormSelection(input.trAssertions);
  const adjVar = adjudication.form ? catalog.vars.find((v) => v.name === TR_ADJUDICATION_VARIABLE) : undefined;
  const adjText = adjudication.form ? ADJUDICATION_DECISION_TEXT[adjudication.form] : "";
  if (adjVar?.enumValues?.includes(adjText) && !hasText(storedAt(catalog, input.processRecord, TR_ADJUDICATION_VARIABLE))) {
    values.set(TR_ADJUDICATION_VARIABLE, { kind: "ITEMS", value: adjText, origin: { label: "Decisão do processo · forma de adjudicação confirmada", ref: { decisionHash: adjudication.valueHash ?? "", actorUserId: adjudication.actorUserId ?? 0 } } });
  }
  // Objeto do processo no próprio TR, quando nenhum objeto completo foi confirmado nos parâmetros: é o que a tela mostra como suprido.
  const trObject = input.trObject?.replace(/\s+/g, " ").trim();
  if (trObject && trParams.get(TR_OBJECT_VARIABLE)?.status === "UNSET" && !hasText(storedAt(catalog, input.processRecord, TR_OBJECT_VARIABLE))) {
    values.set(TR_OBJECT_VARIABLE, { kind: "TR_PARAM", value: trObject, origin: { label: "Objeto do processo", ref: {} } });
  }

  // MINUTA-REUSE-01 (D) — padrão recusado para este processo não é sugestão; padrão confirmado que mudou no Perfil volta a ser (só ele).
  const reopenedDefaults = new Set<string>();
  const confirmations = readProfileConfirmations(input.processRecord?.raw?.sections?.PROCESS);
  for (const [name, v] of [...values]) {
    if (v.kind !== "ORG_DEFAULT") continue;
    const state = profileDefaultState({ stored: storedAt(catalog, input.processRecord, name), defaultValue: v.value, link: confirmations[name] });
    if (state === "REJECTED") values.delete(name);
    if (state === "REOPENED") reopenedDefaults.add(name);
  }

  // Cronograma: equivalência técnica SOMENTE por regra declarada no Perfil da plataforma (valor-base conhecido = decisão registrada ou padrão).
  const rule = platforms?.[BLL_PLATFORM]?.cronograma;
  if (rule) {
    const known: Record<string, unknown> = {};
    const suggested = new Set<string>();
    for (const n of [SCHEDULE.divulgacao, SCHEDULE.abertura, SCHEDULE.horarioAbertura]) {
      const st = reopenedDefaults.has(n) ? undefined : storedAt(catalog, input.processRecord, n);
      const dv = values.get(n);
      const val = st !== undefined && st !== null && st !== "" ? st : dv?.kind === "ORG_DEFAULT" ? dv.value : undefined;
      if (val !== undefined) known[n] = val;
      if (val !== undefined && (st === undefined || st === null || st === "")) suggested.add(n);
    }
    const derived = deriveSchedule(rule, known);
    for (const [n, d] of derived) {
      if (!catalog.vars.some((x) => x.name === n)) continue;
      values.set(n, { kind: "SCHEDULE", value: d.value, ...(d.basis.some((b) => suggested.has(b)) ? { fromSuggestion: true as const } : {}), origin: { label: `Cronograma (${d.rule})`, ref: { basis: d.basis.join(","), platform: BLL_PLATFORM, revision: orgRecord?.revision ?? 0 } } });
    }
    // Regra DECLARADA ⇒ a variável é derivada, NUNCA digitada: enquanto a base (data/horário independente) falta, aguarda a base (não é decisão nova).
    const governedByRule: Array<[string, string]> = [];
    if (rule.limitePropostas === "ABERTURA_DA_SESSAO") governedByRule.push([SCHEDULE.fim, SCHEDULE.abertura], [SCHEDULE.horarioFim, SCHEDULE.horarioAbertura]);
    if (rule.inicioPropostas === "PUBLICACAO" && rule.horarioInicioPropostas) governedByRule.push([SCHEDULE.inicio, SCHEDULE.divulgacao]);
    for (const [n, base] of governedByRule) {
      if (derived.has(n) || !catalog.vars.some((x) => x.name === n)) continue;
      problems.set(n, { name: n, kind: "SCHEDULE", code: "SCHEDULE_BASE_MISSING", reason: `derivado pela regra da plataforma; aguarda ${base === SCHEDULE.abertura ? "a data da sessão" : base === SCHEDULE.horarioAbertura ? "o horário da sessão" : "a data prevista de divulgação"}`, fix: "CERTAME_CONFIG" });
    }
  }

  return { values, problems, reopenedDefaults, mei, participation, trParams, trDigest: trParamsDigest(trParams), orgProfile: orgRecord ? { revision: orgRecord.revision, hash: orgRecord.hash } : null };
}

/** Padrões institucionais ELEGÍVEIS para PROPOR no preenchimento dos parâmetros do TR (nunca aplicados sem confirmação humana). */
export function trParamProposals(catalog: VariableCatalog2, orgRecord: GovernedRecord | null): Map<string, { value: unknown; revision: number }> {
  const out = new Map<string, { value: unknown; revision: number }>();
  const defaults = orgRecord?.payload.defaults;
  if (!defaults) return out;
  const check = validateDefaults(catalog, defaults, "read");
  if (!check.ok) return out;
  for (const def of trParamDefs(catalog)) {
    if (isDefaultEligible(def.name) && Object.prototype.hasOwnProperty.call(check.value, def.name)) out.set(def.name, { value: check.value[def.name], revision: orgRecord!.revision });
  }
  return out;
}

/** Carrega o reuso: fatos do TR do PROCESSO (tenant-scoped) + registro do ÓRGÃO já lido. */
export async function loadContextReuse(p: {
  organizationId: number; processId: string; catalog: VariableCatalog2; orgRecord: GovernedRecord | null; asOf: string;
  /** Registro governado do PROCESSO já lido (evita nova leitura); ausente ⇒ tratado como sem registro. */
  processRecord?: GovernedRecord | null;
  /** Tipo do documento composto (`tr` ⇒ o objeto do processo supre o objeto completo). */
  documentKind?: string;
}): Promise<ContextReuse> {
  const [facts, ctx] = await Promise.all([
    listContextFacts(p.organizationId, p.processId),
    resolveProcurementContext({ organizationId: p.organizationId, processId: p.processId }).catch(() => null),
  ]);
  const participation = p.processRecord?.payload.participation;
  // Consulta normativa só com regime já decidido e documento que o deriva (Edital) ou opção por MEI.
  const derivesRegime = p.catalog.vars.some((v) => DERIVED_VARIABLES[v.name] === "REGIME_PARTICIPACAO");
  const itemsSection = p.processRecord?.raw.sections?.ITEMS as Readonly<Record<string, unknown>> | undefined;
  const partFacts = mentionsMei(participation) || (participation && derivesRegime) ? await loadParticipationFacts({ organizationId: p.organizationId, processId: p.processId, sections: p.processRecord?.raw.sections, context: ctx, facts }) : null;
  return buildContextReuse({
    ...(partFacts ? { mei: assessMeiParticipation(participation, partFacts, participation?.meiBasis ?? null) } : {}),
    ...(partFacts && derivesRegime ? { participation: reviewParticipation(participation, partFacts, readParticipationCheck(itemsSection), legacyMarksOf(itemsSection)) } : {}),
    catalog: p.catalog, orgRecord: p.orgRecord, trAssertions: facts, asOf: p.asOf, processRecord: p.processRecord ?? null,
    items: ctx ? itemStructureOf(ctx) : null, demandQuantity: ctx ? demandQuantityFromItems(ctx) : null,
    trObject: p.documentKind === "tr" && ctx?.process.object.value ? String(ctx.process.object.value) : null,
  });
}

/** Estrutura canônica dos Itens (item × lote), tenant-scoped; `null` quando o processo não pôde ser resolvido. */
export async function loadItemStructure(organizationId: number, processId: string): Promise<ItemStructure[] | null> {
  const ctx = await resolveProcurementContext({ organizationId, processId }).catch(() => null);
  return ctx ? itemStructureOf(ctx) : null;
}

/** Define `value` no caminho pontuado sem sobrescrever o que já existe. Retorna se definiu. */
export function setNestedIfAbsent(data: Record<string, unknown>, path: string, value: unknown): boolean {
  const segs = path.split(".");
  let cur = data;
  for (const seg of segs.slice(0, -1)) {
    const next = cur[seg];
    if (next === undefined) cur[seg] = {};
    else if (typeof next !== "object" || next === null || Array.isArray(next)) return false;
    cur = cur[seg] as Record<string, unknown>;
  }
  const leaf = segs[segs.length - 1];
  if (Object.prototype.hasOwnProperty.call(cur, leaf)) return false;
  cur[leaf] = value;
  return true;
}

/**
 * Impressão digital do Perfil de Licitações (papéis + padrões), anexada ao snapshot da fonte POLICY: a identidade institucional
 * (papéis em IDENTITY) não tem chave própria no manifest, então SEM isto a troca de um ocupante só apareceria como
 * COMPOSITION_DRIFT. Com ela, qualquer mudança de papel/padrão entre o M1 e a emissão é SOURCE_CHANGED. `null` quando o órgão não
 * usa papéis nem padrões ⇒ o snapshot (e o digest de manifests anteriores) permanece EXATAMENTE igual.
 */
export function profileFingerprint(record: GovernedRecord | null): string | null {
  const roles = record?.raw.roles, defaults = record?.raw.defaults, platforms = record?.raw.platforms;
  if (!roles && !defaults && !platforms) return null;
  // `platforms` só entra quando existe: o fingerprint de órgãos sem Perfil da plataforma permanece EXATAMENTE o anterior.
  return templateHash(platforms ? { roles: roles ?? null, defaults: defaults ?? null, platforms } : { roles: roles ?? null, defaults: defaults ?? null });
}

// ─── Lineage dos parâmetros estruturados × TR oficial EXATO ─────────────────────────────────────────────────────────

export const TR_STRUCTURED_LINEAGE_UNAVAILABLE = "TR_STRUCTURED_LINEAGE_UNAVAILABLE";
export const TR_STRUCTURED_SOURCE_CHANGED = "TR_STRUCTURED_SOURCE_CHANGED";
export const TR_STRUCTURED_LINEAGE_MESSAGE = "O Termo de Referência oficial selecionado não corresponde aos parâmetros estruturados atuais. Revise/emita a versão correspondente do TR antes de prosseguir.";
const DEFINITION_LINEAGE_MESSAGES: Readonly<Record<"OFFICIAL" | "PRELIMINARY", string>> = {
  OFFICIAL: "O Projeto Básico oficial selecionado não corresponde aos parâmetros estruturados atuais. Revise/emita a versão correspondente do Projeto Básico antes de prosseguir.",
  PRELIMINARY: "A minuta do Projeto Básico selecionada não corresponde aos parâmetros estruturados atuais da contratação. Atualize a minuta do Projeto Básico (gere-a novamente a partir dos parâmetros confirmados) e selecione a nova versão.",
};
/** PORT-04 — mensagem da mesma invariante, no documento que define o objeto neste Edital. */
export const definitionLineageMessage = (kind: DefinitionDocumentKind, reference: "OFFICIAL" | "PRELIMINARY"): string =>
  kind === "PROJETO_BASICO" ? DEFINITION_LINEAGE_MESSAGES[reference] : reference === "OFFICIAL" ? TR_STRUCTURED_LINEAGE_MESSAGE : TR_PRELIMINARY_LINEAGE_MESSAGE;

/** Digest COMPLETO (SHA-256, 64 hex) do snapshot lógico ATUAL — o mesmo do marcador `trparams:` do TR. */
export const currentTrDigest = (reuse: Pick<ContextReuse, "trDigest">): string => reuse.trDigest;
export const hasStructuredTrParams = (reuse: Pick<ContextReuse, "trParams">): boolean => [...reuse.trParams.values()].some((p) => p.status === "SET");

/**
 * INVARIANTE: o TR oficial pinado e os parâmetros estruturados que o Edital consome pertencem ao MESMO snapshot lógico. O TR emitido
 * carrega o digest dos parâmetros que participaram da versão (`metadata.structuredParamsDigest`, vindo do marcador `trparams:` do
 * rascunho). Compara com o snapshot ATUAL; nunca atribui o estado corrente a um TR sem lineage.
 *  - null  ⇒ compatível (ou não aplicável: TR legado e nenhum parâmetro estruturado confirmado);
 *  - LINEAGE_UNAVAILABLE ⇒ há parâmetros confirmados, mas o TR não registra o snapshot (TR anterior à feature / importado / gerado antes);
 *  - SOURCE_CHANGED ⇒ o snapshot do TR difere do estado atual (parâmetros alterados depois daquela versão, ou limpos).
 */
export async function checkTrStructuredLineage(organizationId: number, trPin: { documentId: string }, reuse: Pick<ContextReuse, "trDigest" | "trParams">): Promise<typeof TR_STRUCTURED_LINEAGE_UNAVAILABLE | typeof TR_STRUCTURED_SOURCE_CHANGED | null> {
  const doc = await getOfficialDocument(trPin.documentId, organizationId);
  const raw = doc?.metadata?.["structuredParamsDigest"];
  const expected = typeof raw === "string" && TR_PARAMS_DIGEST_RE.test(raw) ? raw : null;
  const has = hasStructuredTrParams(reuse);
  if (!expected && !has) return null;
  if (!expected) return TR_STRUCTURED_LINEAGE_UNAVAILABLE;
  return expected === currentTrDigest(reuse) ? null : TR_STRUCTURED_SOURCE_CHANGED;
}

export const TR_PRELIMINARY_LINEAGE_UNAVAILABLE = "TR_PRELIMINARY_LINEAGE_UNAVAILABLE";
export const TR_PRELIMINARY_SOURCE_CHANGED = "TR_PRELIMINARY_SOURCE_CHANGED";
export const TR_PRELIMINARY_LINEAGE_MESSAGE = "A minuta do Termo de Referência selecionada não corresponde aos parâmetros estruturados atuais do TR. Atualize a minuta do TR (gere-a novamente a partir dos parâmetros confirmados) e selecione a nova versão.";

/**
 * PROMPT 14.3 — mesma invariante de `checkTrStructuredLineage`, para a minuta EXATA do TR (marcador `trparams:` da geração do rascunho):
 * os parâmetros estruturados só são reaproveitados se pertencem à MESMA minuta. Puro (o marcador já foi relido do rascunho exato).
 */
export function checkPreliminaryTrLineage(
  draftDigest: string | null, reuse: Pick<ContextReuse, "trDigest" | "trParams">,
): typeof TR_PRELIMINARY_LINEAGE_UNAVAILABLE | typeof TR_PRELIMINARY_SOURCE_CHANGED | null {
  const has = hasStructuredTrParams(reuse);
  if (!draftDigest && !has) return null;
  if (!draftDigest) return TR_PRELIMINARY_LINEAGE_UNAVAILABLE;
  return draftDigest === currentTrDigest(reuse) ? null : TR_PRELIMINARY_SOURCE_CHANGED;
}
