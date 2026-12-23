/**
 * DFD-ITEMS-CONTEXT-REUSE-01 — quantidade preliminar do DFD (`dfd.quantidadePreliminar`) a partir dos ITENS DA CONTRATAÇÃO já cadastrados.
 * Pura e determinística; a fonte é só o cadastro estruturado do processo (contexto canônico), nunca texto do documento, cotação ou IA.
 *  - cada item aparece com a SUA quantidade e unidade; nada é somado, convertido ou deduplicado;
 *  - item sem quantidade/unidade (ou em conflito) ⇒ lista incompleta: nenhum texto é montado (nunca zerado nem omitido em silêncio);
 *  - o valor declarado por pessoa prevalece: os itens só preenchem o que ninguém informou (ver `buildContextReuse`).
 * A base/memória da estimativa é outra informação e não é deduzida daqui.
 */
import type { ProcurementCanonicalContext } from "../canonicalProcurementContext";
import { formatDecimalPtBr } from "./valueTypes2";

export const DEMAND_QUANTITY_VARIABLE = "dfd.quantidadePreliminar";
/** Acima disto a relação não cabe em um parágrafo (bem abaixo do limite de texto do motor, que bloquearia a composição): a pessoa informa um resumo. */
export const MAX_DEMAND_QUANTITY_CHARS = 50_000;

export type DemandQuantity =
  | { readonly state: "READY"; readonly text: string; readonly itemCount: number; readonly contextDigest: string }
  | { readonly state: "NO_ITEMS" }
  | { readonly state: "INCOMPLETE"; readonly itemCount: number; /** Descrição dos itens a completar na origem. */ readonly incomplete: readonly string[] }
  | { readonly state: "TOO_LONG"; readonly itemCount: number };

const known = <T extends string | number>(f: { value: T | null; status: string }): T | null => (f.status === "conflict" ? null : f.value);

export function demandQuantityFromItems(ctx: Pick<ProcurementCanonicalContext, "items" | "lots" | "digest">): DemandQuantity {
  if (ctx.items.length === 0) return { state: "NO_ITEMS" };
  const lotCode = new Map(ctx.lots.map((l) => [l.id, l.code]));
  const incomplete: string[] = [];
  const parts = ctx.items.map((it, i) => {
    const description = known(it.description)?.trim() ?? "";
    const unit = known(it.unit)?.trim() ?? "";
    const quantity = known(it.plannedQuantity);
    if (!description || !unit || quantity === null || !(quantity > 0)) {
      incomplete.push(description || `Item ${i + 1}`);
      return "";
    }
    const lot = it.lotId ? lotCode.get(it.lotId) : undefined;
    return `${ctx.items.length > 1 ? `${i + 1}) ` : ""}${lot ? `${/^lote\b/i.test(lot) ? lot : `Lote ${lot}`} — ` : ""}${description}: ${formatDecimalPtBr(quantity)} ${unit}`;
  });
  if (incomplete.length > 0) return { state: "INCOMPLETE", itemCount: ctx.items.length, incomplete };
  const text = parts.join("; ");
  return text.length > MAX_DEMAND_QUANTITY_CHARS
    ? { state: "TOO_LONG", itemCount: ctx.items.length }
    : { state: "READY", text, itemCount: ctx.items.length, contextDigest: ctx.digest };
}
