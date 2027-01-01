/**
 * MEI-DOC-JOURNEY-01 — fatos que permitem dizer se o regime escolhido em Itens cabe na unidade de disputa, lidos do processo no órgão:
 * estrutura dos Itens, forma de adjudicação, data do cronograma, valor estimado e limite normativo. Só REÚNE autoridades existentes
 * (Contexto Canônico, registro governado, avaliação LC 123 do PR #464); não calcula limite nem decide. Usado pelo registro da decisão, pela
 * composição e pela emissão: o mesmo critério nos três.
 */
import { listContextFacts } from "../../db/procurementContext";
import { adjudicationFormSelection, resolveAdjudicationForEdital } from "../../domain/adjudicationFormSelection";
import type { ProcurementCanonicalContext } from "../../domain/canonicalProcurementContext";
import { deriveFormaJulgamento, isIsoDate, type ItemStructure } from "../../domain/institutionalTemplates/certameAuthority";
import type { ParticipationFacts, UnitAssessment } from "../../domain/institutionalTemplates/meiExclusivity";
import { resolveProcurementContext } from "../canonicalContextService";
import { assessLc123ForProcessItems, type ProcessItemForLc123, type ProcessLc123State } from "../lc123ExclusivityService";

/** Estrutura canônica dos Itens (item × lote). */
export function itemStructureOf(ctx: ProcurementCanonicalContext): ItemStructure[] {
  const lotCode = new Map(ctx.lots.map((l) => [l.id, l.code] as const));
  return ctx.items.map((it) => ({ key: it.key, lotId: it.lotId, lotCode: it.lotId ? lotCode.get(it.lotId) ?? null : null }));
}

const positive = (v: number | null | undefined): number | null => (typeof v === "number" && v > 0 ? v : null);
/** Preço de referência só quando autoritativo (sem ambiguidade nem bloqueio); quantidade planejada canônica, sem conflito. Zero é ausência. */
export function lc123ItemsOf(ctx: ProcurementCanonicalContext): ProcessItemForLc123[] {
  const lotCode = new Map(ctx.lots.map((l) => [l.id, l.code] as const));
  return ctx.items.map((it) => ({
    key: it.key, ordinal: it.ordinal, description: it.description.value ?? null,
    unitPriceCents: it.priceContext.priceAmbiguous || it.priceContext.priceBlockedReason ? null : positive(it.priceContext.unitReferencePriceCents),
    quantity: it.plannedQuantity.status === "conflict" ? null : positive(it.plannedQuantity.value),
    lotCode: it.lotId ? lotCode.get(it.lotId) ?? null : null,
  }));
}

/** Datas do cronograma DECIDIDAS no processo (nunca padrão do órgão nem a data de hoje). Mesmos caminhos em todos os catálogos de Edital. */
export function decidedSchedule(sections: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>> | null | undefined): { dataDivulgacaoPrevista: string | null; dataSessao: string | null } {
  const date = (v: unknown): string | null => (isIsoDate(v) ? v : null);
  return { dataDivulgacaoPrevista: date(sections?.PROCESS?.dataDivulgacaoPrevista), dataSessao: date(sections?.CERTAME_CONFIG?.dataAbertura) };
}

/** Puro: avaliação LC 123 + estrutura + forma de disputa ⇒ fatos. `ESTIMATIVA_HOJE` não é data do edital: não confirma nada. */
export function participationFactsFrom(
  items: readonly ItemStructure[], facts: Parameters<typeof adjudicationFormSelection>[0], lc123: ProcessLc123State,
): ParticipationFacts {
  const decided = lc123.status === "AVALIADO" && lc123.legalDateKind !== "ESTIMATIVA_HOJE";
  const selection = adjudicationFormSelection(facts);
  const structure = deriveFormaJulgamento(items);
  // Sem confirmação, a estrutura inequívoca define a unidade; confirmação divergente, global ou estrutura mista ⇒ indefinida.
  const confirmed = selection.form || selection.conflict ? resolveAdjudicationForEdital(selection, items) : null;
  const dispute: ParticipationFacts["dispute"] = confirmed
    ? confirmed.state === "CONFIRMED" ? { state: "OK", unit: confirmed.value } : { state: "UNDEFINED", reason: confirmed.reason }
    : structure.state === "OK" ? { state: "OK", unit: structure.value }
      : { state: "UNDEFINED", reason: structure.state === "AMBIGUOUS" ? structure.reason : "o processo ainda não tem Itens da contratação" };
  const mei = lc123.parameters.mei, meEpp = lc123.parameters.meEpp;
  const unit = (ref: string, label: string, a: { valueCents: number | null; meEpp: UnitAssessment["meEpp"]; mei: UnitAssessment["mei"]; reasons: readonly string[] }): UnitAssessment => ({ ref, label, ...a });
  return {
    items, dispute, legalDate: decided ? lc123.legalDate : null,
    parameter: decided && mei?.status === "VERIFICADO" ? { limitCents: mei.valueCents, source: mei.source } : null,
    parameterIssue: mei?.status === "NAO_VERIFICADO" ? mei.reason : null,
    meEppParameter: decided && meEpp && meEpp.status !== "NAO_VERIFICADO" ? { limitCents: meEpp.valueCents, source: meEpp.source } : null,
    meEppIssue: meEpp?.status === "NAO_VERIFICADO" ? meEpp.reason : null,
    itemAssessments: lc123.items.map((i) => unit(i.key, `Item ${i.ordinal}`, { valueCents: i.itemValueCents, meEpp: i.meEpp, mei: i.mei, reasons: i.reasons })),
    lotAssessments: lc123.lots.map((l) => unit(l.code, `Lote ${l.code}`, { valueCents: l.valueCents, meEpp: l.meEpp, mei: l.mei, reasons: l.reasons })),
  };
}

/** Leitura por (órgão, processo); `null` = processo inexistente neste órgão. */
export async function loadParticipationFacts(p: {
  readonly organizationId: number; readonly processId: string;
  readonly sections: Parameters<typeof decidedSchedule>[0];
  readonly context?: ProcurementCanonicalContext | null; readonly facts?: Parameters<typeof adjudicationFormSelection>[0];
}): Promise<ParticipationFacts | null> {
  const ctx = p.context ?? (await resolveProcurementContext({ organizationId: p.organizationId, processId: p.processId }).catch(() => null));
  if (!ctx) return null;
  const facts = p.facts ?? (await listContextFacts(p.organizationId, p.processId));
  const lc123 = await assessLc123ForProcessItems({ schedule: decidedSchedule(p.sections), items: lc123ItemsOf(ctx) });
  // Sem data: as unidades ainda precisam existir (rótulo/regime) para a recusa ser explicada.
  return participationFactsFrom(itemStructureOf(ctx), facts, lc123);
}
