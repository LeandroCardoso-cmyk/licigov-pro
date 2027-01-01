/**
 * MEI-DOC-JOURNEY-01 — exclusividade FACULTATIVA de MEI (LC nº 123/2006, art. 48, IV, na redação da LC nº 238/2026) como mais um valor da
 * decisão ÚNICA de participação por Itens/lotes. Puro: sem banco, relógio ou rede.
 *
 * O que este módulo NÃO faz: não calcula limite nem vigência (isso é de `lc123Exclusivity`, pela referência normativa governada); não
 * escolhe o regime; não reinterpreta o valor "Exclusiva para ME/EPP/MEI", que segue sendo a exclusividade de ME/EPP do art. 48, I; não presume o enquadramento de fornecedor.
 *
 * O que ele responde: a opção por MEI registrada pela pessoa pode ser considerada válida HOJE, em cada unidade real de disputa (item, ou
 * lote quando a disputa é por lote)? A base conferida no registro fica gravada junto da decisão; mudou valor, unidade, forma de disputa ou
 * parâmetro ⇒ a pessoa confere e registra de novo. Nada é corrigido em silêncio.
 */
import { effectiveRegime, type ItemStructure, type ParticipationConfig } from "./certameAuthority";

/** Valor próprio, distinto de "Exclusiva para ME/EPP/MEI" (catálogos anteriores não o declaram e continuam sem oferecê-lo). */
export const MEI_EXCLUSIVE_REGIME = "Exclusiva para MEI (art. 48, IV, da LC nº 123/2006)";
/** Valor histórico: exclusividade de ME/EPP (que inclui o MEI) do art. 48, I. */
export const ME_EPP_EXCLUSIVE_REGIME = "Exclusiva para ME/EPP/MEI";
export const RESERVED_QUOTA_REGIME = "Ampla participação, com cota reservada para ME/EPP/MEI";
/** Booleano DERIVADO da participação (nunca escrito por pessoa): controla a cláusula do art. 48, IV, no Edital. */
export const MEI_EXCLUSIVITY_VARIABLE = "decisao.exclusivoMei";
/** Também DERIVADOS da participação (PARTICIPATION-GOVERNANCE-CLOSURE-01): antes eram uma segunda marcação nas decisões do certame. */
export const ME_EPP_EXCLUSIVITY_VARIABLE = "decisao.exclusivoMeEpp";
export const RESERVED_QUOTA_VARIABLE = "decisao.cotaReservada";
export const ME_EPP_SCOPE_VARIABLE = "participacao.abrangenciaExclusividadeMeEpp";
/** Fundamento mínimo, no mesmo campo de justificativa do registro da decisão. */
export const MIN_RATIONALE = 20;

export type DisputeUnitKind = "item" | "lote";
export interface MeiBasisUnit { readonly ref: string; readonly valueCents: number }
/** Base conferida pelo SERVIDOR no registro (nunca aceita do cliente). `legalDate` é só trilha: o que se compara é o parâmetro. */
export interface MeiBasis {
  readonly unit: DisputeUnitKind;
  readonly legalDate: string;
  readonly limitCents: number;
  readonly source: string;
  readonly units: readonly MeiBasisUnit[];
}

type Applicability = "OBRIGATORIA" | "FACULTATIVA" | "NAO_APLICAVEL" | "INDETERMINADA" | "INEXISTENTE_NO_REGIME";
export interface UnitAssessment { readonly ref: string; readonly label: string; readonly valueCents: number | null; readonly meEpp: Applicability; readonly mei: Applicability; readonly reasons: readonly string[] }
/** Leitura da avaliação LC 123 já existente, na data do cronograma (estimativa pela data de hoje NÃO serve para confirmar). */
export interface ParticipationFacts {
  readonly items: readonly ItemStructure[];
  readonly dispute: { readonly state: "OK"; readonly unit: DisputeUnitKind } | { readonly state: "UNDEFINED"; readonly reason: string };
  readonly legalDate: string | null;
  readonly parameter: { readonly limitCents: number; readonly source: string } | null;
  readonly parameterIssue: string | null;
  /** PARTICIPATION-GOVERNANCE-CLOSURE-01 — limite da exclusividade de ME/EPP (art. 48, I) na data decidida; `null` = não verificado. */
  readonly meEppParameter: { readonly limitCents: number; readonly source: string } | null;
  readonly meEppIssue: string | null;
  readonly itemAssessments: readonly UnitAssessment[];
  readonly lotAssessments: readonly UnitAssessment[];
}

export type MeiIssueCode =
  | "MEI_DISPUTE_UNDEFINED" | "MEI_DATE_MISSING" | "MEI_REFERENCE_UNAVAILABLE" | "MEI_NOT_IN_FORCE" | "MEI_VALUE_MISSING" | "MEI_OVER_LIMIT"
  | "MEI_LOT_MIXED" | "MEI_BASIS_MISSING" | "MEI_BASIS_CHANGED";
export interface MeiIssue { readonly code: MeiIssueCode; readonly ref: string | null; readonly message: string }
export type MeiStatus =
  | { readonly state: "NOT_USED" }
  | { readonly state: "OK"; readonly basis: MeiBasis }
  | { readonly state: "BLOCKED"; readonly issues: readonly MeiIssue[] };

export const brl = (c: number): string => `R$ ${(c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A pessoa escolheu MEI em alguma regra do registro (mesmo que nenhum item atual caia nela). */
export function mentionsMei(p: ParticipationConfig | null | undefined): boolean {
  return !!p && [p.default, ...Object.values(p.byLot ?? {}), ...Object.values(p.byItem ?? {})].includes(MEI_EXCLUSIVE_REGIME);
}

/** Lotes em que a mesma disputa teria regimes diferentes (override de item dentro do lote). */
export function mixedLots(p: ParticipationConfig | null | undefined, items: readonly ItemStructure[]): string[] {
  const byLot = new Map<string, Set<string | null>>();
  for (const it of items) if (it.lotCode) byLot.set(it.lotCode, (byLot.get(it.lotCode) ?? new Set()).add(effectiveRegime(p, it)));
  return [...byLot].filter(([, s]) => s.size > 1).map(([code]) => code);
}

/** Unidades de disputa com o regime efetivo. Por lote, um regime por lote (lotes mistos são recusados antes). */
export function disputeUnits(p: ParticipationConfig | null | undefined, facts: ParticipationFacts): { readonly unit: UnitAssessment; readonly regime: string | null }[] {
  if (facts.dispute.state !== "OK") return [];
  if (facts.dispute.unit === "item") {
    const byKey = new Map(facts.items.map((i) => [i.key, i] as const));
    return facts.itemAssessments.map((unit) => ({ unit, regime: effectiveRegime(p, byKey.get(unit.ref)!) }));
  }
  return facts.lotAssessments.map((unit) => ({ unit, regime: effectiveRegime(p, facts.items.find((i) => i.lotCode === unit.ref)!) }));
}

/**
 * Situação da opção por MEI. `stored` = base gravada com a decisão (leitura/emissão) ou `undefined` no momento do registro (a base é montada).
 * Fail-closed: qualquer fato ausente, indeterminado ou diferente do conferido ⇒ BLOCKED com motivo em linguagem de servidor.
 */
export function assessMeiParticipation(p: ParticipationConfig | null | undefined, facts: ParticipationFacts, stored?: MeiBasis | null): MeiStatus {
  const chosen = facts.items.filter((i) => effectiveRegime(p, i) === MEI_EXCLUSIVE_REGIME);
  if (chosen.length === 0) return { state: "NOT_USED" };
  const block = (code: MeiIssueCode, message: string, ref: string | null = null): MeiStatus => ({ state: "BLOCKED", issues: [{ code, ref, message }] });
  if (facts.dispute.state !== "OK") return block("MEI_DISPUTE_UNDEFINED", `Defina se a disputa é por item ou por lote antes de reservar a MEI: ${facts.dispute.reason}`);
  if (facts.dispute.unit === "lote") {
    const mixed = mixedLots(p, facts.items);
    if (mixed.length) return { state: "BLOCKED", issues: mixed.map((c) => ({ code: "MEI_LOT_MIXED" as const, ref: c, message: `Lote ${c}: a disputa é por lote, então todos os itens do lote precisam do mesmo regime.` })) };
  }
  if (!facts.legalDate) return block("MEI_DATE_MISSING", "Informe a data prevista de divulgação do edital (ou da sessão): ela define se a exclusividade de MEI existe e qual limite vale.");
  const units = disputeUnits(p, facts).filter((u) => u.regime === MEI_EXCLUSIVE_REGIME).map((u) => u.unit);
  const issues = units.flatMap((u): MeiIssue[] => {
    switch (u.mei) {
      case "FACULTATIVA": return [];
      case "INEXISTENTE_NO_REGIME": return [{ code: "MEI_NOT_IN_FORCE", ref: u.ref, message: `${u.label}: a exclusividade de MEI só existe a partir de 01/01/2027.` }];
      case "NAO_APLICAVEL": return [{ code: "MEI_OVER_LIMIT", ref: u.ref, message: `${u.label}: valor de ${brl(u.valueCents ?? 0)} acima do limite de ${facts.parameter ? brl(facts.parameter.limitCents) : "MEI"} para exclusividade de MEI.` }];
      default: return [u.valueCents === null || !facts.parameterIssue
        ? { code: "MEI_VALUE_MISSING", ref: u.ref, message: `${u.label}: ${u.reasons.find((x) => x.includes("centavos inteiros")) ?? "sem valor estimado conferido (preço de referência e quantidade)"}; não dá para confirmar o limite de MEI.` }
        : { code: "MEI_REFERENCE_UNAVAILABLE", ref: u.ref, message: `${u.label}: limite de MEI não verificado para a data do edital (${facts.parameterIssue}).` }];
    }
  });
  if (issues.length) return { state: "BLOCKED", issues };
  if (!facts.parameter) return block("MEI_REFERENCE_UNAVAILABLE", "Limite de MEI não verificado para a data do edital.");
  const basis: MeiBasis = {
    unit: facts.dispute.unit, legalDate: facts.legalDate, limitCents: facts.parameter.limitCents, source: facts.parameter.source,
    units: units.map((u) => ({ ref: u.ref, valueCents: u.valueCents! })).sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0)),
  };
  if (stored === undefined) return { state: "OK", basis };
  if (stored === null) return block("MEI_BASIS_MISSING", "O regime exclusivo de MEI não tem a conferência do limite registrada; registre a decisão novamente em Itens da contratação.");
  const label = new Map(units.map((u) => [u.ref, u.label] as const));
  const was = new Map(stored.units.map((u) => [u.ref, u.valueCents] as const));
  const changed: MeiIssue[] = [];
  const again = "Confira e registre de novo o regime em Itens da contratação.";
  if (stored.unit !== basis.unit) changed.push({ code: "MEI_BASIS_CHANGED", ref: null, message: `A disputa passou a ser por ${basis.unit}. ${again}` });
  else {
    for (const u of basis.units) {
      const before = was.get(u.ref);
      if (before === undefined) changed.push({ code: "MEI_BASIS_CHANGED", ref: u.ref, message: `${label.get(u.ref)}: incluído depois da decisão pelo regime exclusivo de MEI. ${again}` });
      else if (before !== u.valueCents) changed.push({ code: "MEI_BASIS_CHANGED", ref: u.ref, message: `${label.get(u.ref)}: o valor mudou depois da decisão pelo regime exclusivo de MEI. ${again}` });
    }
  }
  if (stored.limitCents !== basis.limitCents || stored.source !== basis.source) changed.push({ code: "MEI_BASIS_CHANGED", ref: null, message: `O limite aplicável mudou depois da decisão pelo regime exclusivo de MEI. ${again}` });
  return changed.length ? { state: "BLOCKED", issues: changed } : { state: "OK", basis: stored };
}

/** Unidades dentro do limite obrigatório de ME/EPP (art. 48, I) levadas a disputa aberta: exceção do art. 49, que exige fundamento. */
export function unitsNeedingException(p: ParticipationConfig | null | undefined, facts: ParticipationFacts): UnitAssessment[] {
  return disputeUnits(p, facts).filter((u) => u.unit.meEpp === "OBRIGATORIA" && u.regime !== null && u.regime !== ME_EPP_EXCLUSIVE_REGIME && u.regime !== MEI_EXCLUSIVE_REGIME).map((u) => u.unit);
}

/** Forma exata da base gravada. Registro adulterado/fora do contrato ⇒ `null` no chamador recusa. */
export function isMeiBasis(v: unknown): v is MeiBasis {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  const cents = (x: unknown) => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
  return Object.keys(o).sort().join() === "legalDate,limitCents,source,unit,units"
    && (o.unit === "item" || o.unit === "lote") && typeof o.legalDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.legalDate)
    && cents(o.limitCents) && typeof o.source === "string" && o.source.trim() !== "" && Array.isArray(o.units) && o.units.length > 0
    && o.units.every((u) => typeof u === "object" && u !== null && Object.keys(u).sort().join() === "ref,valueCents" && typeof (u as MeiBasisUnit).ref === "string" && (u as MeiBasisUnit).ref !== "" && cents((u as MeiBasisUnit).valueCents));
}

// ─── Coerência da cláusula com o quadro ───────────────────────────────────────────────────────────────────────────────────────────

export const PARTICIPATION_CLAUSE_MISMATCH = "PARTICIPATION_CLAUSE_MISMATCH";
/**
 * Quadro e cláusulas de participação derivam da MESMA decisão em Itens (PARTICIPATION-GOVERNANCE-CLOSURE-01), em todos os modelos de Edital.
 * Esta é a trava final, caso um dos dois mude sozinho, e a conferência com o afastamento geral dos benefícios (art. 49), que segue sendo
 * decisão própria do certame. Nada é escolhido aqui.
 */
export function participationClauseIssues(values: Readonly<Record<string, unknown>>): { code: string; path: string; message: string }[] {
  const rows = values["processo.quadroItensContratacao"];
  if (!Array.isArray(rows)) return [];
  const regimes = new Set(rows.map((r) => (typeof r === "object" && r !== null ? (r as Record<string, unknown>).regimeParticipacao : undefined)));
  const out: { code: string; path: string; message: string }[] = [];
  for (const [regime, variable, name] of [[MEI_EXCLUSIVE_REGIME, MEI_EXCLUSIVITY_VARIABLE, "exclusividade de MEI"], [ME_EPP_EXCLUSIVE_REGIME, ME_EPP_EXCLUSIVITY_VARIABLE, "exclusividade de ME/EPP"], [RESERVED_QUOTA_REGIME, RESERVED_QUOTA_VARIABLE, "cota reservada"]] as const) {
    if (typeof values[variable] !== "boolean" || regimes.has(regime) === values[variable]) continue;
    out.push({ code: PARTICIPATION_CLAUSE_MISMATCH, path: variable, message: `O quadro de itens e a cláusula de ${name} não coincidem. Confira o regime em Itens da contratação e gere a minuta de novo.` });
  }
  if (values["decisao.beneficioAfastado"] === true && (regimes.has(ME_EPP_EXCLUSIVE_REGIME) || regimes.has(RESERVED_QUOTA_REGIME))) {
    out.push({ code: PARTICIPATION_CLAUSE_MISMATCH, path: "decisao.beneficioAfastado", message: "As decisões do certame afastam a exclusividade e a cota de ME/EPP (art. 49), mas há item ou lote com esse regime em Itens da contratação. Corrija uma das duas." });
  }
  return out;
}
