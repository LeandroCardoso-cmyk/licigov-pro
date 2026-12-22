/**
 * PROMPT 11 / INT-001 — regras de exibição (puras, testáveis) da aba Itens Inteligentes quando os itens existem sem
 * Pesquisa de Preços. A ausência de preço limita só a análise financeira: nunca exibir R$ 0,00 como estimativa.
 */
export type SpecCompleteness = "adequada" | "incompleta" | "insuficiente";

/** Texto da coluna de preço: sem cotação com valor ⇒ "Sem cotações" (nunca R$ 0,00). `null` ⇒ exibir o valor. */
export function noPriceText(quoteCount: number | null | undefined): string | null {
  return (quoteCount ?? 0) > 0 ? null : "Sem cotações — análise financeira indisponível";
}

/** Mensagem do estado vazio, conforme existam Itens da contratação aguardando preparação e o papel do usuário. */
export function emptyStateMessage(p: { pendingContractItems: number; canOperate: boolean; preparing: boolean }): string {
  if (p.pendingContractItems > 0) {
    if (p.preparing) return `Preparando ${p.pendingContractItems} item(ns) da contratação para análise técnica…`;
    return p.canOperate
      ? `${p.pendingContractItems} item(ns) da contratação ainda não preparado(s) para análise.`
      : `${p.pendingContractItems} item(ns) da contratação aguardam preparação para análise por um operador.`;
  }
  return "Nenhum item para analisar. Cadastre os itens em “Itens da contratação” (a análise técnica não depende de preços) ou importe uma pesquisa de preços.";
}

export const COMPLETENESS_LABELS: Record<SpecCompleteness, string> = {
  adequada: "Especificação adequada",
  incompleta: "Especificação incompleta",
  insuficiente: "Especificação insuficiente",
};

export const COMPLETENESS_CLASSES: Record<SpecCompleteness, string> = {
  adequada: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  incompleta: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  insuficiente: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
};

/**
 * PROMPT 14 / INT-019 — quantidade exibida na lista de Itens Inteligentes. Fonte autoritativa: a quantidade PREVISTA
 * dos Itens da contratação (ledger canônico). A quantidade COTADA (da Pesquisa) nunca a substitui em silêncio: só
 * aparece, rotulada como "cotada", para item que veio apenas da Pesquisa (sem Item da contratação vinculado).
 */
export function quantityDisplay(it: {
  plannedQuantity?: number | null; plannedQuantityStatus?: string | null; procurementItemId?: string | null; quantity: number;
}): { text: string; hint: string | null } {
  if (typeof it.plannedQuantity === "number") return { text: String(it.plannedQuantity), hint: "Quantidade prevista (Itens da contratação)." };
  if (it.procurementItemId) {
    return it.plannedQuantityStatus === "conflict"
      ? { text: "—", hint: "Quantidade prevista em conflito — resolva em Itens da contratação." }
      : { text: "—", hint: "Quantidade prevista não definida — defina em Itens da contratação." };
  }
  return it.quantity > 0 ? { text: `${it.quantity} (cotada)`, hint: "Quantidade informada na Pesquisa de Preços — não é a quantidade prevista." } : { text: "—", hint: null };
}
