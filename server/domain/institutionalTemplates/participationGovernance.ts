/**
 * PARTICIPATION-GOVERNANCE-CLOSURE-01 — a decisão de participação registrada em Itens ainda vale com os fatos de HOJE? Puro: sem banco, relógio
 * ou rede. Completa `meiExclusivity` (opção por MEI) para os demais regimes: exclusividade de ME/EPP (art. 48, I) e disputa aberta dentro do
 * limite, que é exceção do art. 49 e exige fundamento.
 *
 * A conferência feita pelo SERVIDOR no registro fica no mesmo registro governado do processo, em caminho que nenhum catálogo declara (como a
 * confirmação de padrões): escritores genéricos o preservam, nenhum cliente o grava, builds anteriores o ignoram sem erro e ele nunca entra nos
 * dados do documento. Registro antigo sem conferência não é reinterpretado: só fica pendente quando há contradição ou exceção sem fundamento.
 *
 * Nada aqui escolhe regime, supre fundamento ou decide mérito jurídico.
 */
import { effectiveRegime, type ItemStructure, type ParticipationConfig } from "./certameAuthority";
import {
  MEI_EXCLUSIVE_REGIME, ME_EPP_EXCLUSIVE_REGIME, MIN_RATIONALE, RESERVED_QUOTA_REGIME, brl, disputeUnits, mixedLots, unitsNeedingException,
  type DisputeUnitKind, type ParticipationFacts, type UnitAssessment,
} from "./meiExclusivity";

/** Caminho (seção ITEMS do registro do processo) da conferência do servidor. Nenhum catálogo o declara. */
export const PARTICIPATION_CHECK_PATH = "conferenciaParticipacao";

export interface ParticipationCheckUnit {
  readonly ref: string; readonly regime: string;
  /** `null` = valor não verificado no registro. */
  readonly valueCents: number | null;
  /** Disputa aberta dentro do limite de ME/EPP (ou com limite ainda não verificável), com fundamento escrito pela pessoa (art. 49). */
  readonly exception: boolean;
}
export interface ParticipationCheck {
  readonly v: 1;
  readonly unit: DisputeUnitKind | null;
  readonly legalDate: string | null;
  readonly limitCents: number | null;
  readonly source: string | null;
  readonly units: readonly ParticipationCheckUnit[];
  /** Fundamento ESCRITO pela pessoa no registro (também está no ato do ledger). `null` = não foi exigido nem informado. */
  readonly rationale: string | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const centsOrNull = (v: unknown): boolean => v === null || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0);
const textOrNull = (v: unknown): boolean => v === null || typeof v === "string";

/** Leitura estrita: conferência malformada não vale como conferência (fica como registro sem ela). */
export function readParticipationCheck(itemsSection: Readonly<Record<string, unknown>> | undefined): ParticipationCheck | null {
  const c = itemsSection?.[PARTICIPATION_CHECK_PATH];
  if (!isObj(c) || c.v !== 1 || !(c.unit === null || c.unit === "item" || c.unit === "lote")) return null;
  if (!textOrNull(c.legalDate) || !textOrNull(c.source) || !textOrNull(c.rationale) || !centsOrNull(c.limitCents) || !Array.isArray(c.units)) return null;
  const ok = c.units.every((u) => isObj(u) && typeof u.ref === "string" && typeof u.regime === "string" && centsOrNull(u.valueCents) && typeof u.exception === "boolean");
  return ok ? (c as unknown as ParticipationCheck) : null;
}

/** Unidades abertas cujo limite ainda não dá para verificar (sem data, valor ou referência): o fundamento do art. 49 pode ser antecipado. */
function openUnverified(p: ParticipationConfig, facts: ParticipationFacts): { readonly ref: string; readonly regime: string; readonly valueCents: number | null }[] {
  const open = (r: string | null): r is string => r !== null && r !== ME_EPP_EXCLUSIVE_REGIME && r !== MEI_EXCLUSIVE_REGIME;
  if (facts.dispute.state !== "OK") return [];
  if (facts.legalDate) return disputeUnits(p, facts).flatMap(({ unit, regime }) => (unit.meEpp === "INDETERMINADA" && open(regime) ? [{ ref: unit.ref, regime, valueCents: unit.valueCents }] : []));
  // Sem data não há avaliação: as unidades saem da própria estrutura dos Itens.
  const byLot = facts.dispute.unit === "lote";
  const refs = new Map(facts.items.flatMap((i) => { const ref = byLot ? i.lotCode : i.key; return ref === null ? [] : [[ref, effectiveRegime(p, i)] as const]; }));
  return [...refs].flatMap(([ref, regime]) => (open(regime) ? [{ ref, regime, valueCents: null }] : []));
}

/**
 * Conferência a gravar com a decisão, montada só com fatos do servidor e o fundamento escrito pela pessoa. Com opção por MEI, o fundamento
 * escrito é o dela e não vale, sozinho, para unidade aberta cujo limite nem foi verificado.
 */
export function buildParticipationCheck(p: ParticipationConfig, facts: ParticipationFacts, rationale: string | null): ParticipationCheck {
  const exceptions = new Set(unitsNeedingException(p, facts).map((u) => u.ref));
  const meiUsed = regimesInUse(p, facts.items).has(MEI_EXCLUSIVE_REGIME);
  const early = !meiUsed && (rationale ?? "").trim().length >= MIN_RATIONALE ? openUnverified(p, facts) : [];
  return {
    v: 1, unit: facts.dispute.state === "OK" ? facts.dispute.unit : null, legalDate: facts.legalDate,
    limitCents: facts.meEppParameter?.limitCents ?? null, source: facts.meEppParameter?.source ?? null,
    // Só as unidades cuja decisão depende do limite: nas demais, o valor não muda nada e não há o que reconferir.
    units: [...early.map((u) => ({ ...u, exception: true })), ...disputeUnits(p, facts).flatMap(({ unit, regime }) => (regime === ME_EPP_EXCLUSIVE_REGIME || (regime !== null && exceptions.has(unit.ref))
      ? [{ ref: unit.ref, regime, valueCents: unit.valueCents, exception: exceptions.has(unit.ref) }] : []))],
    rationale: meiUsed || exceptions.size > 0 || early.length > 0 ? rationale?.trim() || null : null,
  };
}

export type ParticipationIssueCode =
  | "PARTICIPATION_LOT_MIXED" | "PARTICIPATION_OVER_LIMIT" | "PARTICIPATION_LIMIT_UNVERIFIED" | "PARTICIPATION_EXCEPTION_UNJUSTIFIED"
  | "PARTICIPATION_BASIS_CHANGED" | "PARTICIPATION_LEGACY_DIVERGENT";
export interface ParticipationIssue { readonly code: ParticipationIssueCode; readonly ref: string | null; readonly message: string }
export interface ParticipationReview {
  /** Impedem a emissão oficial (a minuta sai com a lacuna avisada). */
  readonly blocking: readonly ParticipationIssue[];
  /** Só informam: não impedem minuta, exportação nem emissão. */
  readonly warnings: readonly ParticipationIssue[];
}

/** Marcações antigas das decisões do certame (preservadas no registro; deixaram de ser editáveis). */
export interface LegacyParticipationMarks { readonly exclusivoMeEpp?: unknown; readonly cotaReservada?: unknown; readonly beneficioAfastado?: unknown }
export function legacyMarksOf(itemsSection: Readonly<Record<string, unknown>> | undefined): LegacyParticipationMarks {
  return { exclusivoMeEpp: itemsSection?.["decisoes.exclusivoMeEpp"], cotaReservada: itemsSection?.["decisoes.cotaReservada"], beneficioAfastado: itemsSection?.["decisoes.beneficioAfastado"] };
}

export const regimesInUse = (p: ParticipationConfig | null | undefined, items: readonly ItemStructure[]): ReadonlySet<string | null> => new Set(items.map((i) => effectiveRegime(p, i)));

/** Alcance da exclusividade de ME/EPP na cláusula; `null` = ninguém tem esse regime. Aponta para o quadro quando não alcança tudo. */
export function meEppScopeText(p: ParticipationConfig | null | undefined, items: readonly ItemStructure[]): string | null {
  const regimes = regimesInUse(p, items);
  if (!regimes.has(ME_EPP_EXCLUSIVE_REGIME)) return null;
  const lots = items.every((i) => i.lotCode !== null);
  return regimes.size === 1 ? `em todos os ${lots ? "lotes" : "itens"}` : `nos ${lots ? "lotes" : "itens"} identificados no quadro de itens como "${ME_EPP_EXCLUSIVE_REGIME}"`;
}

const AGAIN = "Confira e registre de novo o regime em Itens da contratação.";

/** `check` = conferência gravada com a decisão (`null` = registro anterior a ela). */
export function reviewParticipation(p: ParticipationConfig | null | undefined, facts: ParticipationFacts, check: ParticipationCheck | null, legacy: LegacyParticipationMarks = {}): ParticipationReview {
  const blocking: ParticipationIssue[] = [], warnings: ParticipationIssue[] = [];
  const block = (code: ParticipationIssueCode, ref: string | null, message: string) => { blocking.push({ code, ref, message }); };
  if (!p) return { blocking, warnings };
  const regimes = regimesInUse(p, facts.items);

  // Registro antigo em que as duas marcações discordam: nenhuma delas é escolhida pelo sistema; decidir em Itens resolve.
  if (!check) {
    for (const [mark, regime, name] of [[legacy.exclusivoMeEpp, ME_EPP_EXCLUSIVE_REGIME, "exclusividade de ME/EPP"], [legacy.cotaReservada, RESERVED_QUOTA_REGIME, "cota reservada"]] as const) {
      if (typeof mark === "boolean" && mark !== regimes.has(regime)) {
        block("PARTICIPATION_LEGACY_DIVERGENT", null, `${mark ? `As decisões antigas do certame marcavam ${name}, mas nenhum item tem esse regime` : `Há item com ${name}, mas as decisões antigas do certame diziam que não`}. ${AGAIN}`);
      }
    }
  }
  if (facts.dispute.state !== "OK") return { blocking, warnings };   // a forma de disputa já é pendência própria
  if (facts.dispute.unit === "lote") {
    for (const c of mixedLots(p, facts.items)) block("PARTICIPATION_LOT_MIXED", c, `Lote ${c}: a disputa é por lote, então todos os itens do lote precisam do mesmo regime.`);
    if (blocking.some((i) => i.code === "PARTICIPATION_LOT_MIXED")) return { blocking, warnings };
  }
  if (!facts.legalDate) {
    if (regimes.has(ME_EPP_EXCLUSIVE_REGIME)) block("PARTICIPATION_LIMIT_UNVERIFIED", null, "Informe a data prevista de divulgação do edital (ou da sessão): ela define o limite da exclusividade de ME/EPP.");
    return { blocking, warnings };
  }

  const sameUnit = !check || check.unit === null || check.unit === facts.dispute.unit;
  const before = new Map((sameUnit ? check?.units ?? [] : []).map((u) => [u.ref, u] as const));
  const limitChanged = !!check && check.limitCents !== null && !!facts.meEppParameter && (check.limitCents !== facts.meEppParameter.limitCents || check.source !== facts.meEppParameter.source);
  let dependsOnLimit = false;
  /** O que mudou desde a conferência, para uma unidade cujo regime depende do valor. */
  const changed = (u: UnitAssessment, regime: string): void => {
    dependsOnLimit = true;
    // Registrada sem data do edital: não havia valor conferido com que comparar; a régua de hoje já é aplicada acima.
    if (!check || check.unit === null || check.legalDate === null || !sameUnit) return;
    const was = before.get(u.ref);
    if (!was) block("PARTICIPATION_BASIS_CHANGED", u.ref, `${u.label}: incluído depois da decisão de participação. ${AGAIN}`);
    else if (was.regime !== regime) block("PARTICIPATION_BASIS_CHANGED", u.ref, `${u.label}: o regime registrado não foi conferido. ${AGAIN}`);
    else if (was.valueCents !== null && was.valueCents !== u.valueCents) block("PARTICIPATION_BASIS_CHANGED", u.ref, `${u.label}: o valor passou de ${brl(was.valueCents)} para ${brl(u.valueCents ?? 0)} depois da decisão. ${AGAIN}`);
  };
  for (const { unit: u, regime } of disputeUnits(p, facts)) {
    if (regime === null || regime === MEI_EXCLUSIVE_REGIME) continue;   // ausente ⇒ pendência do regime; MEI ⇒ `assessMeiParticipation`
    if (u.meEpp === "INDETERMINADA") {
      const why = u.valueCents === null ? "sem valor estimado conferido (preço de referência e quantidade)" : `limite não verificado para a data do edital${facts.meEppIssue ? ` (${facts.meEppIssue})` : ""}`;
      if (regime === ME_EPP_EXCLUSIVE_REGIME) block("PARTICIPATION_LIMIT_UNVERIFIED", u.ref, `${u.label}: ${why}; não dá para confirmar a exclusividade de ME/EPP.`);
      else warnings.push({ code: "PARTICIPATION_LIMIT_UNVERIFIED", ref: u.ref, message: `${u.label}: ${why}; confira se a exclusividade de ME/EPP se aplica.` });
      continue;
    }
    if (regime === ME_EPP_EXCLUSIVE_REGIME) {
      if (u.meEpp === "NAO_APLICAVEL") block("PARTICIPATION_OVER_LIMIT", u.ref, overLimitMessage(u, facts));
      else changed(u, regime);
      continue;
    }
    if (u.meEpp !== "OBRIGATORIA") continue;   // disputa aberta acima do limite: o valor não muda a decisão
    const was = before.get(u.ref);
    if (was?.exception && was.regime === regime && (check?.rationale ?? "").length >= MIN_RATIONALE) { changed(u, regime); continue; }
    if (!check && legacy.beneficioAfastado === true) continue;   // registro antigo com o afastamento do art. 49 decidido e fundamentado no próprio Edital
    if (!sameUnit) { dependsOnLimit = true; continue; }
    block("PARTICIPATION_EXCEPTION_UNJUSTIFIED", u.ref, `${u.label}: o valor de ${brl(u.valueCents ?? 0)} está dentro do limite da exclusividade de ME/EPP e a disputa está aberta. Mude o regime ou registre o fundamento do art. 49 em Itens da contratação.`);
  }
  if (!sameUnit && dependsOnLimit) block("PARTICIPATION_BASIS_CHANGED", null, `A disputa passou a ser por ${facts.dispute.unit}. ${AGAIN}`);
  else if (limitChanged && dependsOnLimit) block("PARTICIPATION_BASIS_CHANGED", null, `O limite da exclusividade de ME/EPP mudou depois da decisão. ${AGAIN}`);
  return { blocking, warnings };
}

export function overLimitMessage(u: UnitAssessment, facts: ParticipationFacts): string {
  return `${u.label}: valor de ${brl(u.valueCents ?? 0)} acima do limite de ${facts.meEppParameter ? brl(facts.meEppParameter.limitCents) : "ME/EPP"} para exclusividade de ME/EPP. Escolha outro regime em Itens da contratação.`;
}

/** Unidades em que a exclusividade de ME/EPP foi escolhida acima do limite (recusa no registro). */
export function unitsOverMeEppLimit(p: ParticipationConfig, facts: ParticipationFacts): UnitAssessment[] {
  return disputeUnits(p, facts).filter((u) => u.regime === ME_EPP_EXCLUSIVE_REGIME && u.unit.meEpp === "NAO_APLICAVEL").map((u) => u.unit);
}
