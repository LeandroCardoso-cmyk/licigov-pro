/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — o que a pessoa precisa saber ao revisar o Relatório de Pesquisa de Preços: o que entrou, o que ficou de fora e por quê,
 * preços discrepantes e itens com poucas cotações. Reaproveita o quadro de fontes e a análise de preços existentes; não decide validade nem preço. Puro.
 */
import { findPriceOutliers } from "@shared/itemApprovalGate";
import { reaisToCents } from "./money";
import type { PriceSources, SourceItem } from "./priceResearchSources";

export interface PriceReviewNote { readonly code: "FORA" | "RECUSADAS" | "CONFERIR" | "DISCREPANTE" | "POUCAS"; readonly text: string }
export interface PriceResearchReview { readonly registered: number; readonly listed: number; readonly notes: readonly PriceReviewNote[] }

const MIN = 3, SHOWN = 4;
const money = (cents: number): string => `R$ ${(cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const n = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
const list = (xs: readonly string[]): string => xs.length > SHOWN ? `${xs.slice(0, SHOWN).join("; ")} e mais ${xs.length - SHOWN}` : xs.join("; ");

export function priceResearchReview(p: { readonly sources: PriceSources | null; readonly items: readonly SourceItem[]; readonly rejectedOnImport: number }): PriceResearchReview {
  const s = p.sources;
  const notes: PriceReviewNote[] = [];
  const excluded = s ? s.excluded.ficticia + s.excluded.item_rejeitado + s.excluded.sem_origem : 0;
  if (s?.excluded.ficticia) notes.push({ code: "FORA", text: `${n(s.excluded.ficticia, "cotação declarada fictícia fica", "cotações declaradas fictícias ficam")} fora do quadro: dado demonstrativo não pode servir de preço de referência.` });
  if (s?.excluded.item_rejeitado) notes.push({ code: "FORA", text: `${n(s.excluded.item_rejeitado, "cotação fica", "cotações ficam")} fora do quadro porque o item foi rejeitado em Itens Inteligentes.` });
  if (s?.excluded.sem_origem) notes.push({ code: "FORA", text: `${n(s.excluded.sem_origem, "cotação fica", "cotações ficam")} fora do quadro por não ter origem comprovada no processo.` });
  if (p.rejectedOnImport) notes.push({ code: "RECUSADAS", text: `${n(p.rejectedOnImport, "linha do arquivo importado foi recusada", "linhas do arquivo importado foram recusadas")} na conferência e não ${p.rejectedOnImport === 1 ? "virou cotação" : "viraram cotações"}.` });
  if (s?.awaitingReview) notes.push({ code: "CONFERIR", text: `${n(s.awaitingReview, "cotação mudou", "cotações mudaram")} depois da revisão do item: confirme em Itens Inteligentes para o preço entrar.` });
  if (s?.withoutPrice) notes.push({ code: "CONFERIR", text: `${n(s.withoutPrice, "cotação está", "cotações estão")} sem preço informado.` });
  const active = p.items.filter((i) => i.status !== "rejeitado");
  const priced = (i: SourceItem) => i.suppliers.map((q) => ({ name: q.name, valueCents: reaisToCents(q.value) })).filter((q) => q.valueCents > 0);
  const outliers = active.flatMap((i) => findPriceOutliers(priced(i)).map((o) =>
    `${i.description}: ${money(o.valueCents)} de ${o.name || "fornecedor não identificado"}, ${Math.abs(o.deviationPercent)}% ${o.deviationPercent > 0 ? "acima" : "abaixo"} da média`));
  if (outliers.length) notes.push({ code: "DISCREPANTE", text: `Preço discrepante, confira a fonte: ${list(outliers)}.` });
  const few = active.flatMap((i) => { const c = priced(i).length; return c > 0 && c < MIN ? [`${i.description} (${c})`] : []; });
  if (few.length) notes.push({ code: "POUCAS", text: `Menos de ${MIN} cotações com preço: ${list(few)}.` });
  return { registered: (s?.rows.length ?? 0) + excluded, listed: s?.rows.length ?? 0, notes };
}
