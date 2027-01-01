/**
 * MEI-DOC-JOURNEY-01 — leitura da decisão de participação por unidade de disputa (item, ou lote quando a disputa é por lote). Puro. Só apresenta:
 * quem valida o regime e o limite é o servidor, no registro e na emissão.
 */
import { brlFromCents, type Lc123Applicability } from "./lc123View";

export interface Participation { default?: string; byLot?: Record<string, string>; byItem?: Record<string, string> }
interface UnitAssessment { readonly meEpp: Lc123Applicability; readonly mei: Lc123Applicability }
export interface ParticipationData {
  readonly lots: readonly { readonly code: string; readonly name: string }[];
  readonly items: readonly { readonly key: string; readonly ordinal: number; readonly description: string | null; readonly lotCode: string | null }[];
  readonly dispute: { readonly unit: "item" | "lote" | null };
  readonly mei: { readonly regime: string | null; readonly state?: string };
  readonly lc123: {
    readonly status: string; readonly legalDateKind: string | null;
    readonly items: readonly ({ readonly key: string; readonly itemValueCents: number | null } & UnitAssessment)[];
    readonly lots: readonly ({ readonly code: string; readonly valueCents: number | null } & UnitAssessment)[];
  } | null;
}

export interface ParticipationUnit {
  readonly kind: "item" | "lote"; readonly ref: string; readonly label: string; readonly value: string;
  /** Regime em vigor no rascunho (próprio ou padrão) e a exceção própria, se houver. */
  readonly regime: string | null; readonly own: string | null;
  readonly hint: string;
  readonly meiAllowed: boolean; readonly meiReason: string;
  readonly meEppRequired: boolean;
}

const ME_EPP_EXCLUSIVE = "Exclusiva para ME/EPP/MEI";

/** Motivo curto pelo qual MEI não pode ser escolhida na unidade; vazio quando cabe. */
function meiReason(data: ParticipationData, a: UnitAssessment | undefined): string {
  if (data.dispute.unit === null) return "defina antes se a disputa é por item ou por lote";
  if (!data.lc123 || data.lc123.status !== "AVALIADO" || data.lc123.legalDateKind === "ESTIMATIVA_HOJE") return "informe a data prevista de divulgação do edital";
  switch (a?.mei) {
    case "FACULTATIVA": return "";
    case "NAO_APLICAVEL": return "valor acima do limite";
    case "INEXISTENTE_NO_REGIME": return "só a partir de 01/01/2027";
    default: return "valor ou limite ainda não verificado";
  }
}

const hintFor = (a: UnitAssessment | undefined, reason: string, hasMei: boolean): string => {
  const parts: string[] = [];
  if (a?.meEpp === "OBRIGATORIA") parts.push("Dentro do limite da exclusividade de ME/EPP.");
  else if (a?.meEpp === "NAO_APLICAVEL") parts.push("Acima do limite da exclusividade de ME/EPP.");
  else parts.push("Limite de ME/EPP ainda não verificado.");
  if (hasMei && reason === "") parts.push("A reserva a MEI também cabe (opcional).");
  return parts.join(" ");
};

export function participationUnits(data: ParticipationData, p: Participation): ParticipationUnit[] {
  const hasMei = data.mei.regime !== null;
  if (data.dispute.unit === "item") {
    return data.items.map((it) => {
      const a = data.lc123?.items.find((x) => x.key === it.key);
      const reason = meiReason(data, a), own = p.byItem?.[it.key] ?? null;
      return { kind: "item", ref: it.key, label: `Item ${it.ordinal}${it.description ? ` — ${it.description}` : ""}`, value: brlFromCents(a?.itemValueCents ?? null),
        regime: own ?? p.default ?? null, own, hint: hintFor(a, reason, hasMei), meiAllowed: hasMei && reason === "", meiReason: reason, meEppRequired: a?.meEpp === "OBRIGATORIA" };
    });
  }
  return data.lots.map((l) => {
    const a = data.lc123?.lots.find((x) => x.code === l.code);
    const reason = meiReason(data, a), own = p.byLot?.[l.code] ?? null;
    const members = data.items.filter((i) => i.lotCode === l.code).map((i) => i.ordinal);
    return { kind: "lote", ref: l.code, label: `Lote ${l.code} — ${l.name}${members.length ? ` (${members.length === 1 ? "item" : "itens"} ${members.join(", ")})` : ""}`, value: brlFromCents(a?.valueCents ?? null),
      regime: own ?? p.default ?? null, own, hint: hintFor(a, reason, hasMei), meiAllowed: hasMei && reason === "", meiReason: reason, meEppRequired: a?.meEpp === "OBRIGATORIA" };
  });
}

/** MEI como padrão só quando cabe em TODAS as unidades que seguiriam o padrão. */
export function meiAllowedAsDefault(units: readonly ParticipationUnit[]): boolean {
  const following = units.filter((u) => u.own === null);
  return following.length > 0 && following.every((u) => u.meiAllowed);
}

export type RationaleNeed = "MEI" | "ART49" | "AMBOS" | null;
/** O registro pede fundamento na opção facultativa por MEI e na exceção do art. 49 (só nos modelos com a cláusula de MEI). */
export function rationaleNeed(data: ParticipationData, units: readonly ParticipationUnit[]): RationaleNeed {
  if (data.mei.regime === null) return null;
  const mei = units.some((u) => u.regime === data.mei.regime);
  const exception = units.some((u) => u.meEppRequired && u.regime !== null && u.regime !== ME_EPP_EXCLUSIVE && u.regime !== data.mei.regime);
  return mei && exception ? "AMBOS" : mei ? "MEI" : exception ? "ART49" : null;
}

export function rationaleCopy(need: Exclude<RationaleNeed, null>): { readonly question: string; readonly help: string } {
  const mei = "A reserva a MEI é opcional (art. 48, IV).", exception = "Não aplicar a exclusividade de ME/EPP dentro do limite é exceção do art. 49 da LC nº 123/2006.";
  if (need === "MEI") return { question: "Por que reservar a MEI?", help: mei };
  if (need === "ART49") return { question: "Por que não aplicar a exclusividade de ME/EPP?", help: exception };
  return { question: "Por que reservar a MEI e por que não aplicar a exclusividade de ME/EPP nos outros?", help: `${mei} ${exception}` };
}

/** A conferência gravada ficou antiga, mas a MEI ainda cabe em todas as unidades escolhidas: a mesma escolha pode ser registrada de novo. */
export function canReconfirmMei(data: ParticipationData, units: readonly ParticipationUnit[]): boolean {
  const chosen = units.filter((u) => u.regime !== null && u.regime === data.mei.regime);
  return data.mei.state === "BLOCKED" && chosen.length > 0 && chosen.every((u) => u.meiAllowed);
}

/** Só as exceções da unidade de disputa em vigor seguem para o registro (as da outra forma não valem mais). */
export function participationPayload(data: ParticipationData, p: Participation): Participation {
  const keep = (m: Record<string, string> | undefined, refs: readonly string[]) => Object.fromEntries(Object.entries(m ?? {}).filter(([k, v]) => v && refs.includes(k)));
  const byLot = data.dispute.unit === "item" ? {} : keep(p.byLot, data.lots.map((l) => l.code));
  const byItem = data.dispute.unit === "lote" ? {} : keep(p.byItem, data.items.map((i) => i.key));
  return { ...(p.default ? { default: p.default } : {}), ...(Object.keys(byLot).length ? { byLot } : {}), ...(Object.keys(byItem).length ? { byItem } : {}) };
}

export const MIN_RATIONALE = 20;
