import { describe, it, expect } from "vitest";
import { operationalSummary } from "./processOverviewView";

const price = (o: Partial<Parameters<typeof operationalSummary>[0]["price"] & object> = {}) => ({
  estimatedTotalCents: null, complete: false, itemsMissingPlannedQuantity: 0, itemsMissingReferencePrice: 6, partialTotalCents: 0, itemCount: 6, ...o,
});

describe("PROMPT 11 / Frente F — Visão Geral operacional", () => {
  it("cenário da homologação: 6 itens aprovados, sem CATMAT e sem preço válido ⇒ estimativa INDISPONÍVEL (nunca R$ 0,00)", () => {
    const s = operationalSummary({
      documents: [{ kind: "dfd", status: "rascunho" }, { kind: "etp", status: "rascunho" }, { kind: "tr", status: "rascunho" }, { kind: "edital", status: "rascunho" }],
      emittedKinds: new Set(),
      items: Array.from({ length: 6 }, () => ({ status: "aprovado", suggestedCATMAT: null, quoteCount: 2 })),
      price: price(),
    });
    expect(s.estimate).toEqual({ kind: "indisponivel", reason: "6 item(ns) sem preço de referência válido" });
    expect(s.itemsApproved).toBe(6);
    expect(s.catalogPending).toBe(6);
    expect(s.draftedCount).toBe(4);
    expect(s.emittedCount).toBe(0);
    expect(s.docs.map((d) => d.kind)).toEqual(["dfd", "etp", "tr", "edital"]);
    expect(s.nextAction).toMatch(/pesquisa de preços: 6 item/);
  });

  it("estimativa parcial é dita parcial; completa é válida", () => {
    expect(operationalSummary({ documents: [], emittedKinds: new Set(), items: [], price: price({ partialTotalCents: 5000, itemsMissingReferencePrice: 2 }) }).estimate)
      .toEqual({ kind: "parcial", partialCents: 5000, pricedItems: 4, itemCount: 6 });
    expect(operationalSummary({ documents: [], emittedKinds: new Set(), items: [], price: price({ complete: true, estimatedTotalCents: 9000, itemsMissingReferencePrice: 0 }) }).estimate)
      .toEqual({ kind: "valido", totalCents: 9000 });
  });

  it("próxima ação segue a sequência lógica: itens → quantidade → minuta faltante → preços", () => {
    expect(operationalSummary({ documents: [], emittedKinds: new Set(), items: [], price: price({ itemCount: 0 }) }).nextAction).toMatch(/Cadastrar os itens/);
    expect(operationalSummary({ documents: [], emittedKinds: new Set(), items: [], price: price({ itemsMissingPlannedQuantity: 2 }) }).nextAction).toMatch(/quantidade prevista de 2/);
    expect(operationalSummary({ documents: [{ kind: "dfd", status: "rascunho" }], emittedKinds: new Set(), items: [], price: price() }).nextAction).toBe("Elaborar a minuta do ETP.");
    expect(operationalSummary({ documents: [{ kind: "dfd", status: "x" }], emittedKinds: new Set(["dfd"]), items: [], price: price() }).docs[0].situation).toBe("emitido");
  });
});
