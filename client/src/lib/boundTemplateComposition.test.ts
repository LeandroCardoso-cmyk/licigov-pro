import { describe, expect, it } from "vitest";
import { SECTION_EDITABLE_KINDS, boundComposeRequest, boundDraftTitle, exportSubjectOf } from "./boundTemplateComposition";

const PIN = { documentId: "od_1", version: 2, contentHash: "a".repeat(64) };

describe("HOM-MODEL-JOURNEY-01 — pedido da composição pela rota comum", () => {
  it("preparatório: tipo = tipo oficial, escopo vazio (natureza decidida no servidor), pins exatos, sem sujeito", () => {
    const r = boundComposeRequest({ kind: "etp", processId: "p1", title: boundDraftTitle("etp", ""), pins: { PESQUISA: PIN }, draftHash: null, confirmReplace: false });
    expect(r).toEqual({ processId: "p1", documentKind: "etp", documentType: "etp", scope: {}, title: "ETP", officialPins: { PESQUISA: PIN } });
  });
  it("recomposição só com o hash visto (CAS); confirmação explícita só quando pedida", () => {
    const h = "b".repeat(64);
    expect(boundComposeRequest({ kind: "dfd", processId: "p1", title: "DFD", pins: {}, draftHash: h, confirmReplace: false }).recompose).toEqual({ expectedContentHash: h });
    expect(boundComposeRequest({ kind: "dfd", processId: "p1", title: "DFD", pins: {}, draftHash: h, confirmReplace: true }).recompose).toEqual({ expectedContentHash: h, confirmReplace: true });
  });
  it("contrato: âncora no processo de origem e o contrato EXATO como sujeito; sem contrato ⇒ recusa", () => {
    const r = boundComposeRequest({ kind: "contrato", processId: "proc", contractId: "ct1", title: boundDraftTitle("contrato", "12/2026"), pins: {}, draftHash: null, confirmReplace: false });
    expect(r).toMatchObject({ processId: "proc", documentKind: "contrato", documentType: "contrato", subjects: { contractId: "ct1" }, title: "Minuta do Contrato 12/2026" });
    expect(() => boundComposeRequest({ kind: "contrato", processId: "proc", title: "x", pins: {}, draftHash: null, confirmReplace: false })).toThrow();
    expect(exportSubjectOf("contrato", "ct1")).toBe("contract:ct1");
    expect(exportSubjectOf("tr")).toBeUndefined();
  });
  it("edição na própria seção só para o Relatório de Pesquisa (DFD/ETP/TR mantêm seus editores)", () => {
    expect([...SECTION_EDITABLE_KINDS]).toEqual(["pesquisa_precos"]);
  });
});
