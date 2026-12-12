/** DOC-MODELS §7 — plano de adoção (puro): adotar, atual, atualização sem customização × com customização (fusão é decisão humana). */
import { describe, expect, it } from "vitest";
import { customizationOf, planAdoption, type AdoptedModelView, type PlatformPackageView } from "../../domain/institutionalTemplates/adoptionPlan";

const PKG: PlatformPackageView = { modelKey: "M", displayName: "Modelo", documentKind: "edital", slug: "m", version: "2.0.0", semanticHash: "h2", declaredScope: {}, legalReviewStatus: "PENDENTE_REVISAO_JURIDICA" };
const adopted = (over: Partial<AdoptedModelView>): AdoptedModelView => ({
  identityId: "i1", slug: "m", modelKey: "M", adoptedVersion: "1.0.0", adoptedPackageSemanticHash: "h1",
  latestRevision: { id: "r1", revision: 1, status: "PUBLISHED", semanticHash: "h1" }, activelyBound: true, ...over,
});

describe("plano de adoção", () => {
  it("não adotado ⇒ DERIVE; adotado na versão vigente ⇒ NONE; nota de revisão jurídica pendente", () => {
    const [p0] = planAdoption([PKG], []);
    expect(p0).toMatchObject({ state: "NOT_ADOPTED", action: "DERIVE" });
    expect(p0.notes.join(" ")).toMatch(/revisão jurídica pendente/);
    expect(planAdoption([PKG], [adopted({ adoptedVersion: "2.0.0", adoptedPackageSemanticHash: "h2", latestRevision: { id: "r", revision: 1, status: "DRAFT", semanticHash: "h2" } })])[0]).toMatchObject({ state: "ADOPTED_CURRENT", action: "NONE" });
  });
  it("versão nova + modelo do órgão idêntico ao pacote adotado ⇒ DERIVE_UPDATE_DRAFT; vínculo vigente preservado", () => {
    const [p] = planAdoption([PKG], [adopted({})]);
    expect(p).toMatchObject({ state: "UPDATE_AVAILABLE", action: "DERIVE_UPDATE_DRAFT", adopted: [{ customization: "NOT_CUSTOMIZED" }] });
    expect(p.notes.join(" ")).toMatch(/vínculo vigente continua/);
  });
  it("versão nova + customização (ou comparação impossível) ⇒ REVIEW_UPDATE: nada é sobrescrito automaticamente", () => {
    expect(planAdoption([PKG], [adopted({ latestRevision: { id: "r2", revision: 2, status: "PUBLISHED", semanticHash: "hX" } })])[0]).toMatchObject({ action: "REVIEW_UPDATE", adopted: [{ customization: "CUSTOMIZED" }] });
    expect(customizationOf(adopted({ adoptedPackageSemanticHash: null }))).toBe("UNKNOWN");
    expect(planAdoption([PKG], [adopted({ adoptedPackageSemanticHash: null })])[0].action).toBe("REVIEW_UPDATE");
  });
});
