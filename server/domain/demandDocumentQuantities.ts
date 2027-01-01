/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — quantidades que o DOCUMENTO DA DEMANDA importado (ofício/DFD) traz em tabela. Pura e determinística: lê só as
 * tabelas do texto, com a mesma regra de cabeçalhos da importação (`suggestItemsFromBlocks`), nunca texto corrido, IA ou cotação.
 *  - vale o conteúdo VIGENTE do documento: quantidade alterada ou linha incluída na revisão humana é a que se lê;
 *  - tabela com linha sem descrição, unidade ou quantidade legível ⇒ nada é proposto (nunca uma lista pela metade);
 *  - ligação com um item só quando é inequívoca (mesma descrição e unidade, uma única vez de cada lado).
 * O resultado é PROPOSTA: a necessidade é confirmada por uma pessoa, e quantidade cotada nunca é usada aqui.
 */
import { canonicalItemKey } from "./canonicalProcurementContext";
import { parseQuantityPtBr } from "./dfdPrefill";
import { formatDecimalPtBr } from "./institutionalTemplates/valueTypes2";
import { MAX_DEMAND_QUANTITY_CHARS } from "./institutionalTemplates/demandQuantity";
import { normalizeDescription } from "./priceQuoteConsolidation";

export interface DemandDocumentRow { readonly description: string; readonly unit: string; readonly quantity: number }
export interface DemandTableRow { readonly description: string; readonly quantity: string | null; readonly unit: string | null }

/** Uma tabela do texto: as células por linha e o trecho literal (a evidência que a pessoa e a conferência releem). */
export interface ContentTable { readonly rows: readonly (readonly string[])[]; readonly text: string }

/** Tabelas do conteúdo VIGENTE (texto em Markdown, com a revisão humana), na ordem. */
export function contentTables(content: string): ContentTable[] {
  const out: { rows: string[][]; lines: string[] }[] = [];
  let open = false;
  for (const raw of content.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("|")) { open = false; continue; }
    if (!open) out.push({ rows: [], lines: [] });
    open = true;
    const table = out[out.length - 1];
    table.lines.push(raw);
    const cells = line.replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
    if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) table.rows.push(cells);
  }
  return out.map((t) => ({ rows: t.rows, text: t.lines.join("\n") }));
}

/** `dataRows` = linhas de dados da tabela: linha que o leitor não entendeu ⇒ `null` (a relação nunca sai pela metade). */
export function demandDocumentRows(table: readonly DemandTableRow[], dataRows: number): readonly DemandDocumentRow[] | null {
  if (table.length === 0 || table.length !== dataRows) return null;
  const rows: DemandDocumentRow[] = [];
  for (const s of table) {
    const quantity = s.quantity === null ? null : parseQuantityPtBr(s.quantity);
    const unit = s.unit?.trim() ?? "";
    const description = s.description.replace(/\s+/g, " ").trim();
    if (!description || !unit || quantity === null) return null;
    rows.push({ description, unit, quantity });
  }
  return rows;
}

/** Mesmo formato da quantidade reaproveitada dos Itens da contratação (`demandQuantityFromItems`). */
export function demandRowsText(rows: readonly DemandDocumentRow[]): string | null {
  const text = rows.map((r, i) => `${rows.length > 1 ? `${i + 1}) ` : ""}${r.description}: ${formatDecimalPtBr(r.quantity)} ${r.unit}`).join("; ");
  return text.length > 0 && text.length <= MAX_DEMAND_QUANTITY_CHARS ? text : null;
}

export type DemandRelation = "equal" | "different" | "unit_differs" | "no_quantity";
export interface DemandMatch { readonly key: string; readonly relation: DemandRelation; readonly demandQuantity: number; readonly demandUnit: string }
export interface DemandComparison { readonly matches: readonly DemandMatch[]; /** Linhas do documento sem correspondente inequívoco. */ readonly unmatched: readonly DemandDocumentRow[] }

/** Compara o pedido com as linhas de outra fonte (cotações) ou com os itens já cadastrados. Ambiguidade dos dois lados fica sem ligação. */
export function compareWithDemand(rows: readonly DemandDocumentRow[], items: ReadonlyArray<{ readonly key: string; readonly description: string; readonly unit: string; readonly quantity: number | null }>): DemandComparison {
  const single = <T>(list: readonly T[], keyOf: (x: T) => string): Map<string, T> => {
    const count = new Map<string, number>();
    for (const x of list) count.set(keyOf(x), (count.get(keyOf(x)) ?? 0) + 1);
    return new Map(list.filter((x) => count.get(keyOf(x)) === 1).map((x) => [keyOf(x), x]));
  };
  const exact = (x: { description: string; unit: string }) => canonicalItemKey(x.description, x.unit);
  const byName = (x: { description: string }) => normalizeDescription(x.description);
  const itemsExact = single(items, exact), rowsExact = single(rows, exact), itemsName = single(items, byName), rowsName = single(rows, byName);
  const matches: DemandMatch[] = [];
  const unmatched: DemandDocumentRow[] = [];
  for (const r of rows) {
    const same = rowsExact.has(exact(r)) ? itemsExact.get(exact(r)) : undefined;
    const named = !same && rowsName.has(byName(r)) ? itemsName.get(byName(r)) : undefined;
    const item = same ?? named;
    if (!item) { unmatched.push(r); continue; }
    const relation: DemandRelation = named ? "unit_differs" : item.quantity === null ? "no_quantity" : item.quantity === r.quantity ? "equal" : "different";
    matches.push({ key: item.key, relation, demandQuantity: r.quantity, demandUnit: r.unit });
  }
  return { matches, unmatched };
}
