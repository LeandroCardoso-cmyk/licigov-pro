/**
 * PROMPT 14.3 (Frente D) — COERÊNCIA FINANCEIRA DOCUMENTAL: valor total estimado (BUDGET) × quadro de itens (ITEMS).
 *
 * O catálogo do Edital declara a validação "Soma dos itens" para `julgamento.valorEstimado`, mas nada a executava. No caminho real as
 * duas fontes derivam do MESMO contexto canônico de preços (o total só existe quando TODOS os itens têm preço de referência não
 * bloqueado); a verificação é DEFESA EM PROFUNDIDADE contra fonte inconsistente (fixture, leitura não atômica, regra futura).
 *
 * Regras (puras, sem I/O; nunca devolvem nem registram valores — só códigos e contagens):
 *  - orçamento SIGILOSO ⇒ NOT_APPLICABLE (os valores já não existem no documento; nada é comparado nem exposto);
 *  - total ausente ⇒ NOT_APPLICABLE (a própria ausência é tratada pela regra de completude do catálogo; nunca R$ 0,00);
 *  - total presente e algum item sem valor total estimado ⇒ DIVERGENT `ITEM_VALUES_MISSING`;
 *  - total presente, todos os itens com valor e soma ≠ total além da tolerância de arredondamento (1 centavo por item: o total do item
 *    é arredondado por item e o global por produto exato) ⇒ DIVERGENT `TOTAL_MISMATCH`;
 *  - caso contrário COHERENT.
 * A metodologia por lote/global continua coberta: o quadro lista os itens (com o lote no rótulo) e a soma dos itens é o total global.
 * Divergência NÃO bloqueia a minuta: o texto recebe um marcador `[REVISAR: …]` explícito (o valor declarado é mantido — nada é
 * substituído em silêncio) e a EMISSÃO é recusada enquanto a divergência existir (marcador residual + reverificação na recomposição).
 */
export const BUDGET_VARIABLE = "julgamento.valorEstimado";
export const ITEMS_TABLE_VARIABLE = "processo.quadroItensContratacao";
export const SIGILO_VARIABLE = "controle.orcamentoSigilosoSimNao";
export const BUDGET_ITEMS_DIVERGENT = "BUDGET_ITEMS_DIVERGENT";

export type BudgetItemsCoherence =
  | { readonly status: "NOT_APPLICABLE"; readonly reason: "SIGILOSO" | "NO_TOTAL" | "NO_ITEMS_TABLE" }
  | { readonly status: "COHERENT"; readonly items: number }
  | { readonly status: "DIVERGENT"; readonly code: "ITEM_VALUES_MISSING" | "TOTAL_MISMATCH"; readonly items: number; readonly itemsWithoutValue: number };

const isCents = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

export function assessBudgetItemsCoherence(values: Readonly<Record<string, unknown>>): BudgetItemsCoherence {
  if (values[SIGILO_VARIABLE] === true) return { status: "NOT_APPLICABLE", reason: "SIGILOSO" };
  const total = values[BUDGET_VARIABLE];
  if (!isCents(total)) return { status: "NOT_APPLICABLE", reason: "NO_TOTAL" };
  const rows = values[ITEMS_TABLE_VARIABLE];
  if (!Array.isArray(rows) || rows.length === 0) return { status: "NOT_APPLICABLE", reason: "NO_ITEMS_TABLE" };
  let sum = 0;
  let missing = 0;
  for (const r of rows) {
    const v = r && typeof r === "object" ? (r as Record<string, unknown>)["valorTotalEstimado"] : undefined;
    if (isCents(v)) sum += v; else missing++;
  }
  if (missing > 0) return { status: "DIVERGENT", code: "ITEM_VALUES_MISSING", items: rows.length, itemsWithoutValue: missing };
  if (Math.abs(sum - total) > rows.length) return { status: "DIVERGENT", code: "TOTAL_MISMATCH", items: rows.length, itemsWithoutValue: 0 };
  return { status: "COHERENT", items: rows.length };
}

/** Marcador governado no texto (sem valores). `[REVISAR:` ⇒ a emissão recusa enquanto existir (regra comum dos marcadores). */
export function budgetItemsDivergenceMark(c: Extract<BudgetItemsCoherence, { status: "DIVERGENT" }>): string {
  return c.code === "ITEM_VALUES_MISSING"
    ? `[REVISAR: valor total estimado sem correspondência no quadro de itens — ${c.itemsWithoutValue} de ${c.items} item(ns) sem valor estimado; conferir na Pesquisa de Preços]`
    : "[REVISAR: valor total estimado diverge da soma dos valores do quadro de itens; conferir na Pesquisa de Preços]";
}
