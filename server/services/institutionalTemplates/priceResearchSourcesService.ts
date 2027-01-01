/** Fontes da Pesquisa de Preços a partir do cadastro: a MESMA leitura para a minuta e para a sugestão da tela. Nada é gravado. */
import { countRejectedImportRows, listPriceSourceItems, listPriceSourceQuotes, listPriceSourceResearches } from "../../db/priceResearchSources";
import { buildPriceSources, type PriceSources } from "../../domain/priceResearchSources";
import { priceResearchReview, type PriceResearchReview } from "../../domain/priceResearchReview";
import { resolveProcurementContext } from "../canonicalContextService";

export async function loadPriceSources(organizationId: number, processId: string): Promise<PriceSources | null> {
  const quotes = await listPriceSourceQuotes(organizationId, processId);
  if (quotes.length === 0) return null;
  const [items, researches, ctx] = await Promise.all([
    listPriceSourceItems(organizationId, processId), listPriceSourceResearches(organizationId, processId), resolveProcurementContext({ organizationId, processId }),
  ]);
  return buildPriceSources({
    quotes, items, researches,
    contractItems: ctx.items.map((i) => ({
      description: String(i.description.value ?? ""), unit: i.unit.status === "conflict" || !i.unit.value ? null : String(i.unit.value),
      plannedQuantity: i.plannedQuantity.status === "conflict" ? null : i.plannedQuantity.value, intelligentItemIds: i.priceContext.intelligentItemIds,
    })),
  });
}

/** LICIGOV-FAST-DOC-JOURNEY-01 — o que entrou, o que ficou de fora e o que conferir na Pesquisa de Preços. */
export async function getPriceResearchReview(organizationId: number, processId: string): Promise<PriceResearchReview> {
  const [sources, items, rejectedOnImport] = await Promise.all([loadPriceSources(organizationId, processId), listPriceSourceItems(organizationId, processId), countRejectedImportRows(organizationId, processId)]);
  return priceResearchReview({ sources, items, rejectedOnImport });
}
