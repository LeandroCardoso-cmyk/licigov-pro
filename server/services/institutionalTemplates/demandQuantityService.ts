/**
 * DFD-ITEMS-CONTEXT-REUSE-01 — o que a tela do DFD mostra sobre a quantidade reaproveitada dos Itens da contratação. Somente LEITURA e pela
 * mesma projeção que a composição consome (`demandQuantityFromItems`): o que aparece como reaproveitado é o que entra na minuta.
 * Divergência entre o valor declarado e os itens é INDICADA; trocar para os itens é ação explícita da pessoa, pela gravação governada
 * existente (`governed.recordProcessFields`: gestor, CAS, idempotência, histórico) — a seção é regravada sem o valor digitado.
 */
import { DEMAND_QUANTITY_VARIABLE, demandQuantityFromItems } from "../../domain/institutionalTemplates/demandQuantity";
import { formatDecimalPtBr } from "../../domain/institutionalTemplates/valueTypes2";
import type { VariableCatalog2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { inlineText } from "../../domain/institutionalTemplates/composerShared";
import { compareWithDemand, type DemandDocumentRow } from "../../domain/demandDocumentQuantities";
import { readDemandDocument } from "../demandDocumentService";
import { resolveProcurementContext } from "../canonicalContextService";
import { computeGovernedCapture } from "./governedBlockingFields";

export interface DemandQuantityView {
  /** REUSED: vem dos itens · RECORDED_DIFFERENT: pessoa declarou outro texto · demais: sem reaproveitamento possível agora. */
  readonly status: "REUSED" | "RECORDED_DIFFERENT" | "NO_ITEMS" | "INCOMPLETE" | "TOO_LONG";
  readonly itemsText: string | null;
  readonly recordedText: string | null;
  readonly itemCount: number;
  readonly incomplete: readonly string[];
  /** A minuta atual do modelo não corresponde aos dados atuais do processo (recompor é decisão da pessoa). */
  readonly draftOutdated: boolean;
  /**
   * LICIGOV-FAST-DOC-JOURNEY-01 — quantidades em tabela no documento da demanda importado. `record` presente ⇒ nada foi informado ainda e a
   * pessoa pode registrá-las (ajustando o texto); senão, `divergent` lista as linhas que diferem dos Itens da contratação.
   */
  readonly document: {
    readonly fileName: string; readonly text: string; readonly rows: readonly DemandDocumentRow[];
    readonly divergent: ReadonlyArray<{ readonly description: string; readonly demand: string; readonly items: string }>;
    readonly record: { readonly catalogVersion: string; readonly processRecordRevision: number; readonly path: string; readonly fields: Readonly<Record<string, unknown>> } | null;
  } | null;
  /** Regravação que passa a usar os itens: seção PROCESS vigente SEM o valor digitado. Só com divergência e registro legível. */
  readonly useItems: { readonly catalogVersion: string; readonly processRecordRevision: number; readonly fields: Readonly<Record<string, unknown>> } | null;
}

/** `null` ⇒ nada a mostrar (modelo sem a variável, contexto indisponível ou valor declarado sem itens a comparar). */
export async function getDemandQuantityView(p: {
  readonly organizationId: number; readonly processId: string; readonly catalog: VariableCatalog2; 
  /** Minuta composta pelo modelo: conteúdo e resultado da revalidação das fontes (acusa também item RETIRADO, que o texto sozinho não revela). */
  readonly composed: { readonly content: string; readonly sourceChanged: boolean } | null;
}): Promise<DemandQuantityView | null> {
  const def = p.catalog.vars.find((v) => v.name === DEMAND_QUANTITY_VARIABLE);
  if (!def) return null;
  const [ctx, capture, demand] = await Promise.all([
    resolveProcurementContext({ organizationId: p.organizationId, processId: p.processId }).catch(() => null),
    computeGovernedCapture({ organizationId: p.organizationId, processId: p.processId, catalog: p.catalog, pendingPaths: [`vars.${def.name}`] }),
    readDemandDocument({ organizationId: p.organizationId, processId: p.processId }).catch(() => null),
  ]);
  if (!ctx) return null;
  const q = demandQuantityFromItems(ctx);
  const { [def.path]: recorded, ...others } = capture.currentBySource[def.source] ?? {};
  const recordedText = typeof recorded === "string" && recorded.trim() ? recorded : null;
  const show = (q: number, unit: string) => `${formatDecimalPtBr(q)} ${unit}`;
  const items = ctx.items.map((i) => ({ key: i.key, description: i.description.value ?? "", unit: i.unit.value ?? "", quantity: i.plannedQuantity.status === "conflict" ? null : i.plannedQuantity.value }));
  const document: DemandQuantityView["document"] = !demand ? null : {
    fileName: demand.fileName, text: demand.text, rows: demand.rows,
    divergent: compareWithDemand(demand.rows, items).matches.filter((m) => m.relation === "different" || m.relation === "unit_differs").map((m) => {
      const it = items.find((i) => i.key === m.key)!;
      return { description: it.description, demand: show(m.demandQuantity, m.demandUnit), items: it.quantity === null ? "sem quantidade" : show(it.quantity, it.unit) };
    }),
    record: recordedText || q.state === "READY" || capture.processRecordRevision === null ? null
      : { catalogVersion: capture.catalogVersion, processRecordRevision: capture.processRecordRevision, path: def.path, fields: others },
  };
  const base = { document, itemsText: null, recordedText, itemCount: ctx.items.length, incomplete: [], draftOutdated: false, useItems: null };
  if (q.state !== "READY") {
    if (recordedText) return null;
    return { ...base, status: q.state, ...(q.state === "INCOMPLETE" ? { incomplete: q.incomplete } : {}) };
  }
  if (recordedText && inlineText(recordedText) !== inlineText(q.text)) {
    return {
      ...base, status: "RECORDED_DIFFERENT", itemsText: q.text,
      useItems: capture.processRecordRevision === null ? null : { catalogVersion: capture.catalogVersion, processRecordRevision: capture.processRecordRevision, fields: others },
    };
  }
  return { ...base, status: "REUSED", itemsText: q.text, draftOutdated: p.composed !== null && (p.composed.sourceChanged || !p.composed.content.includes(inlineText(q.text))) };
}
