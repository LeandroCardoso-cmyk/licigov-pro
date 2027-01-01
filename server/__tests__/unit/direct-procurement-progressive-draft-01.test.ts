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
    expect(isDeferrableGap(def({ source: "ITEMS", type: "table" }), none, scope)).toBe(false);   // quadro de itens: só com `absentItems`
    expect(isDeferrableGap(def({ source: "ITEMS", type: "table" }), none, { absentItems: true })).toBe(true);
  });
  it("a ampliação é concedida só à Instrução da Direta e às minutas preparatórias que citam outros documentos (LICIGOV-FAST-UX-01)", () => {
    expect(progressiveScopeFor("contr_direta")).toEqual({ absentDocumentRefs: true, governedLifecycle: true });
    // preparação ≠ emissão: citação ausente de DFD/Pesquisa/ETP vira lacuna explícita; a emissão recompõe em STRICT sem escopo
    expect(progressiveScopeFor("projeto_basico")).toEqual({ absentDocumentRefs: true, governedLifecycle: true });
    // LICIGOV-FAST MINUTA PRIMEIRO (HD-01-A): a minuta pode vir antes dos itens; o Edital não ganha a ampliação geral de citações (pino preliminar do TR próprio)
    for (const k of ["etp", "pesquisa_precos", "tr"] as const) expect(progressiveScopeFor(k)).toEqual({ absentDocumentRefs: true, governedLifecycle: true, absentItems: true });
    // PORT-04: só o documento citado DENTRO de ramo (Anexo I como TR ou Projeto Básico) pode faltar na minuta; TR incondicional continua exigido.
    expect(progressiveScopeFor("edital")).toEqual({ absentItems: true, absentBranchDocumentRefs: true });
    // sem ampliação: DFD (não cita outros), contratos e pareceres
    for (const k of ["dfd", "contrato", "aditivo", "apostilamento", "parecer"] as const) expect(progressiveScopeFor(k)).toBeUndefined();
  });
  it("marcador de referência ausente não presume versão", () => {
    const m = draftReferenceGapMark("Termo de Referência");
    expect(m).toMatch(/^\[REVISAR: /);
    expect(m).not.toMatch(/\d/);
  });
});
