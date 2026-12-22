/**
 * OPERATIONAL-CLOSURE-01 (Frente A) — natureza do objeto como dimensão de escopo do binding (coexistência dos 3 modelos de contrato).
 * Regras puras: tradução EXATA do campo governado, decisão fail-closed, validação do escopo e declaração dos pacotes candidatos.
 */
import { describe, it, expect } from "vitest";
import {
  NATUREZA_OBJETO_TO_SCOPE, OBJECT_NATURE_SCOPES, decideNatureScope, natureScopeOf,
} from "../../domain/institutionalTemplates/objectNature";
import { BINDING_SCOPE_KEYS, scopeIssues } from "../../domain/institutionalTemplates/binding";
import { validateExplicitScope } from "../../domain/institutionalTemplates/governance/scopeDimensions";
import { CANDIDATE_MODEL_PACKAGES as MODEL_PACKAGES } from "../../services/institutionalTemplates/candidateModelPackages";

describe("Frente A — natureza do objeto (escopo do binding)", () => {
  it("traduz os 8 valores do enum governado para as 3 naturezas, sem normalização aproximada", () => {
    expect(Object.keys(NATUREZA_OBJETO_TO_SCOPE)).toHaveLength(8);
    expect(new Set(Object.values(NATUREZA_OBJETO_TO_SCOPE))).toEqual(new Set(OBJECT_NATURE_SCOPES));
    expect(natureScopeOf("bem comum")).toBe("bens");
    expect(natureScopeOf("serviço comum de natureza continuada")).toBe("servicos");
    expect(natureScopeOf("serviço comum de engenharia")).toBe("obras-engenharia");
    expect(natureScopeOf("obra")).toBe("obras-engenharia");
    for (const bad of ["Bem comum", "bem  comum", "servico comum", "", undefined, null, 1, "toString", "__proto__"]) expect(natureScopeOf(bad), String(bad)).toBeUndefined();
  });

  it("decisão fail-closed: sem vínculo por natureza ⇒ não se aplica; sem natureza confirmada ⇒ NOT_CONFIRMED; divergente ⇒ MISMATCH", () => {
    expect(decideNatureScope(false, undefined, undefined)).toEqual({ status: "NOT_APPLICABLE" });
    expect(decideNatureScope(false, "obra", "bens")).toEqual({ status: "NOT_APPLICABLE" });       // legado intacto
    expect(decideNatureScope(true, undefined, undefined)).toEqual({ status: "NOT_CONFIRMED" });
    expect(decideNatureScope(true, "valor inventado", "bens")).toEqual({ status: "NOT_CONFIRMED" }); // o cliente nunca supre a natureza
    expect(decideNatureScope(true, "obra", undefined)).toEqual({ status: "DERIVED", nature: "obras-engenharia" });
    expect(decideNatureScope(true, "obra", "obras-engenharia")).toEqual({ status: "DERIVED", nature: "obras-engenharia" });
    expect(decideNatureScope(true, "obra", "bens")).toEqual({ status: "MISMATCH", requested: "bens", derived: "obras-engenharia" });
  });

  it("o escopo do binding aceita só as 3 naturezas do vocabulário", () => {
    expect(BINDING_SCOPE_KEYS).toContain("nature");
    expect(scopeIssues({ nature: "bens" })).toEqual([]);
    expect(scopeIssues({ nature: "obras-engenharia" })).toEqual([]);
    expect(scopeIssues({ nature: "bem comum" }).length).toBeGreaterThan(0);
    expect(scopeIssues({ nature: "imoveis" }).length).toBeGreaterThan(0);
  });

  it("a natureza só escopa vínculos de CONTRATO (Edital/TR/… recusam: ficariam inalcançáveis pela ponte do Edital)", () => {
    expect(validateExplicitScope("contrato", { nature: "bens" })).toEqual([]);
    expect(validateExplicitScope("edital", { modality: "pregao", form: "presencial", nature: "bens" }).map((i) => i.code)).toEqual(["NATURE_NOT_APPLICABLE"]);
    expect(validateExplicitScope("tr", { nature: "servicos" }).map((i) => i.code)).toEqual(["NATURE_NOT_APPLICABLE"]);
  });

  it("os 3 pacotes candidatos de contrato declaram naturezas DISTINTAS (coexistem); os demais não declaram natureza", () => {
    const ctr = MODEL_PACKAGES.filter((p) => p.candidate && p.documentKind === "contrato");
    expect(Object.fromEntries(ctr.map((p) => [p.slug, p.declaredScope.nature]))).toEqual({
      "contrato-aquisicao-bens": "bens", "contrato-obras-engenharia": "obras-engenharia", "contrato-prestacao-servicos": "servicos",
    });
    for (const p of MODEL_PACKAGES.filter((x) => x.documentKind !== "contrato")) expect(p.declaredScope.nature, p.slug).toBeUndefined();
  });
});
