/**
 * PROMPT 14.1 / Frente D — contagens de itens pelo VÍNCULO EFETIVO entre Item da contratação e Item Inteligente.
 * Nunca por subtração entre entidades diferentes (antes: "pendentes" = Itens da contratação − Itens Inteligentes aprovados).
 */
import { describe, expect, it } from "vitest";
import { canonicalDocumentItems, type ContextItem } from "../../services/authoring/authoringContext";
import { resolveCanonicalContext, canonicalItemKey } from "../../domain/canonicalProcurementContext";
import { itemsRowView } from "../../../client/src/components/procurement/authoringSourcesView";

type II = { id: string; d: string; status: "aprovado" | "pendente" | "rejeitado"; price: number; fictitious?: number };
const P1 = "a1a1a1a1a1a1a1a1a1a1a1a1", P2 = "b2b2b2b2b2b2b2b2b2b2b2b2", P3 = "c3c3c3c3c3c3c3c3c3c3c3c3";

function project(pItems: Array<{ id: string; d: string }>, iis: II[], links: Array<[string, string]>, demonstrative = false) {
  const ctx = resolveCanonicalContext({
    organizationId: 7, processId: "p1", process: { number: "1", object: "Material", responsibleUserId: 3, createdAt: "2026-01-01T00:00:00.000Z" },
    organization: null, assertions: [],
    intelligentItems: iis.map((i) => ({
      id: i.id, description: i.d, unit: "UN", quantity: 1, status: i.status, averagePriceCents: i.price, quoteCount: 3,
      fictitiousQuoteCount: i.fictitious ?? 0,
    })),
    procurementItems: pItems.map((p, n) => ({ id: p.id, description: p.d, unit: "UN", lotId: null, ordinal: n + 1, status: "active", revision: 1, fingerprint: canonicalItemKey(p.d, "UN") })),
    priceLinks: links.map(([itemId, intelligentItemId]) => ({ itemId, intelligentItemId })),
    demonstrativePricesAllowed: demonstrative,
  });
  // `approved` = os aprovados, como em loadApprovedContextItems (Itens Inteligentes com decisão humana de aprovação).
  const approved: ContextItem[] = iis.filter((i) => i.status === "aprovado").map((i) => ({
    id: i.id, description: i.d, quantity: 1, unit: "UN", averagePriceCents: i.price, quoteCount: 3,
    fictitiousQuoteCount: i.fictitious ?? 0, confirmedCatalogCode: null, suggestedCatalogCode: null, sourceState: "current", quotes: [],
  }));
  return { state: canonicalDocumentItems(ctx, approved).state, approvedCount: approved.length };
}
const three = [{ id: P1, d: "Cimento" }, { id: P2, d: "Areia" }, { id: P3, d: "Brita" }];
const row = (r: ReturnType<typeof project>, total = 3) => itemsRowView({
  itemsMode: "canonical", documentItems: total, approvedItems: r.approvedCount, pendingItems: 0,
  itemLinks: { ...r.state.itemLinkCounts!, unlinkedApprovedIntelligentItems: r.state.unlinkedApprovedItemCount },
});

describe("P14.1 Frente D — contagem pelo vínculo efetivo", () => {
  it("nenhum Item Inteligente: 3 itens sem vínculo; nada é chamado de aprovado nem de 'em análise'", () => {
    const r = project(three, [], []);
    expect(r.state.itemLinkCounts).toEqual({ withApprovedIntelligentItem: 0, linkedPendingApproval: 0, withoutIntelligentItem: 3 });
    const v = row(r);
    expect(v.detail).toContain("nenhum com Item Inteligente aprovado");
    expect(v.detail).toContain("3 sem Item Inteligente vinculado");
    expect(v.detail).not.toMatch(/em análise/);
  });

  it("3 itens e 1 Item Inteligente aprovado vinculado ao item 1 ⇒ 1 aprovado · 2 sem vínculo (não '2 pendentes de aprovação')", () => {
    const r = project(three, [{ id: "ii1", d: "Cimento", status: "aprovado", price: 100 }], [[P1, "ii1"]]);
    expect(r.state.itemLinkCounts).toEqual({ withApprovedIntelligentItem: 1, linkedPendingApproval: 0, withoutIntelligentItem: 2 });
    expect(row(r).detail).toBe("1 com Item Inteligente aprovado · 2 sem Item Inteligente vinculado (preliminar)");
  });

  it("1 Item Inteligente aprovado que cobre 3 itens NÃO vira 3 aprovados por cardinalidade: conta o vínculo de cada item", () => {
    // Antes: approvedItems=1, total=3 ⇒ "2 ainda sem aprovação" — mesmo que os 3 estivessem vinculados ao mesmo II aprovado.
    const r = project(three, [{ id: "ii1", d: "Agregados", status: "aprovado", price: 100 }], [[P1, "ii1"], [P2, "ii1"], [P3, "ii1"]]);
    expect(r.state.itemLinkCounts).toEqual({ withApprovedIntelligentItem: 3, linkedPendingApproval: 0, withoutIntelligentItem: 0 });
    expect(row(r).detail).toBe("3 com Item Inteligente aprovado");
  });

  it("3 itens com 3 Itens Inteligentes: 2 aprovados e 1 em análise; aprovado sem vínculo é informado à parte", () => {
    const r = project(three, [
      { id: "ii1", d: "Cimento", status: "aprovado", price: 100 }, { id: "ii2", d: "Areia", status: "aprovado", price: 50 },
      { id: "ii3", d: "Brita", status: "pendente", price: 70 }, { id: "ii4", d: "Cal", status: "aprovado", price: 30 },
    ], [[P1, "ii1"], [P2, "ii2"], [P3, "ii3"]]);
    expect(r.state.itemLinkCounts).toEqual({ withApprovedIntelligentItem: 2, linkedPendingApproval: 1, withoutIntelligentItem: 0 });
    expect(r.state.unlinkedApprovedItemCount).toBe(1);
    expect(row(r).detail).toBe("2 com Item Inteligente aprovado · 1 com Item Inteligente em análise (preliminar) · 1 Item(ns) Inteligente(s) aprovado(s) sem vínculo (não entram)");
  });

  it("Item Inteligente rejeitado/substituído ou inexistente não conta como vínculo; item excluído não é contado", () => {
    const r = project(
      [{ id: P1, d: "Cimento" }, { id: P2, d: "Areia" }],
      [{ id: "ii1", d: "Cimento", status: "rejeitado", price: 100 }, { id: "ii2", d: "Areia", status: "aprovado", price: 50 }],
      [[P1, "ii1"], [P2, "ii2"], [P3, "ii2"], [P2, "ii-apagado"]],
    );
    expect(r.state.itemLinkCounts).toEqual({ withApprovedIntelligentItem: 1, linkedPendingApproval: 0, withoutIntelligentItem: 1 });
  });

  it("aprovação preservada após atualização de preço e preço demonstrativo: o vínculo aprovado continua contado", () => {
    const before = project(three, [{ id: "ii1", d: "Cimento", status: "aprovado", price: 100 }], [[P1, "ii1"]]);
    const after = project(three, [{ id: "ii1", d: "Cimento", status: "aprovado", price: 130 }], [[P1, "ii1"]]);
    expect(after.state.itemLinkCounts).toEqual(before.state.itemLinkCounts);
    const demo = project(three, [{ id: "ii1", d: "Cimento", status: "aprovado", price: 100, fictitious: 2 }], [[P1, "ii1"]], true);
    expect(demo.state.itemLinkCounts?.withApprovedIntelligentItem).toBe(1);
  });

  it("resposta antiga sem contagem por vínculo ⇒ não presume correspondência", () => {
    const v = itemsRowView({ itemsMode: "canonical", documentItems: 3, approvedItems: 1, pendingItems: 0 });
    expect(v.detail).toMatch(/não informada/);
    expect(v.detail).not.toMatch(/sem aprovação/);
  });
});
