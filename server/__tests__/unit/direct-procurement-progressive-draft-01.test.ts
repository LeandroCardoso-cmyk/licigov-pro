/**
 * DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01 — política pura da ampliação progressiva: concedida só por tipo documental no servidor,
 * nunca altera STRICT nem os demais tipos (Edital BLL, contratos, termos).
 */
import { describe, expect, it } from "vitest";
import { draftReferenceGapMark, isDeferrableGap } from "../../domain/institutionalTemplates/progressiveDraft";
import { progressiveScopeFor } from "../../services/institutionalTemplates/templateCompositionService";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";

const def = (over: Partial<VariableDef2>): VariableDef2 => ({ name: "x.y", source: "PROCESS", path: "y", description: "Y", type: "string", renderable: true, required: true, ...over } as VariableDef2);
const none = new Set<string>();

describe("ampliação progressiva por tipo documental", () => {
  it("sem escopo: referência documental e LIFECYCLE continuam não diferíveis (comportamento anterior)", () => {
    expect(isDeferrableGap(def({ type: "document_ref", source: "TR", path: "referencia" }), none)).toBe(false);
    expect(isDeferrableGap(def({ source: "LIFECYCLE", path: "numeroDfd" }), none)).toBe(false);
    expect(isDeferrableGap(def({}), none)).toBe(true);
  });
  it("com escopo: referência ausente e LIFECYCLE governado viram lacuna; controle e não renderizável nunca", () => {
    const scope = { absentDocumentRefs: true, governedLifecycle: true };
    expect(isDeferrableGap(def({ type: "document_ref", source: "TR", path: "referencia" }), none, scope)).toBe(true);
    expect(isDeferrableGap(def({ source: "LIFECYCLE", path: "numeroDfd" }), none, scope)).toBe(true);
    expect(isDeferrableGap(def({ name: "decisao.x", type: "document_ref" }), new Set(["decisao.x"]), scope)).toBe(false);
    expect(isDeferrableGap(def({ source: "ITEMS", type: "table" }), none, scope)).toBe(false);   // quadro de itens segue nunca diferido
  });
  it("só a Instrução da Contratação Direta recebe a ampliação", () => {
    expect(progressiveScopeFor("contr_direta")).toEqual({ absentDocumentRefs: true, governedLifecycle: true });
    for (const k of ["edital", "tr", "etp", "dfd", "pesquisa_precos", "contrato", "aditivo", "apostilamento", "parecer"] as const) expect(progressiveScopeFor(k)).toBeUndefined();
  });
  it("marcador de referência ausente não presume versão", () => {
    const m = draftReferenceGapMark("Termo de Referência");
    expect(m).toMatch(/^\[REVISAR: /);
    expect(m).not.toMatch(/\d/);
  });
});
