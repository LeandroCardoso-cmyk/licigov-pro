/**
 * PROMPT 14 — Frente F — pertinência normativa por seção do Edital + Frente G — regime/critério controlados.
 */
import { describe, expect, it } from "vitest";
import {
  assessSectionNormativePertinence, editalSectionNormativeGuidance, parseLegalLocator, EDITAL_SECTION_NORMATIVE_BASIS,
} from "../../domain/authoring/editalSectionNormativeBasis";
import { EDITAL_CANONICAL_SECTIONS } from "../../domain/authoring/authoringSchema";
import {
  classifyObjectNature, executionRegimeState, judgmentCriteriaForModality, isJudgmentCriterionIncompatible,
} from "@shared/editalParameterSemantics";

describe("P14 Frente F — cobertura normativa ≠ pertinência", () => {
  it("toda seção canônica do Edital tem base normativa mapeada", () => {
    for (const s of EDITAL_CANONICAL_SECTIONS) expect(EDITAL_SECTION_NORMATIVE_BASIS[s.key], s.key).toBeDefined();
  });

  it.each([
    ["modo_disputa", "lei-14133-2021:art-56"], ["criterio_julgamento", "lei-14133-2021:art-33"], ["habilitacao", "lei-14133-2021:art-62"],
    ["recursos", "lei-14133-2021:art-165"], ["sancoes", "lei-14133-2021:art-156"], ["adjudicacao_homologacao", "lei-14133-2021:art-71"],
    ["contratacao_obrigacoes", "lei-14133-2021:art-95"], ["impugnacoes_esclarecimentos", "lei-14133-2021:art-164"],
  ])("%s: só o art. 25 é GENÉRICO; o dispositivo específico é pertinente", (key, specific) => {
    expect(assessSectionNormativePertinence(key, ["lei-14133-2021:art-25"])).toBe("generic_only");
    expect(assessSectionNormativePertinence(key, ["lei-14133-2021:art-25", specific])).toBe("pertinent");
  });

  it("art. 25 é pertinente onde ele regula a matéria (reajuste/anexos/conteúdo); ME/EPP pela LC 123", () => {
    expect(assessSectionNormativePertinence("execucao_pagamento", ["lei-14133-2021:art-25:par-7"])).toBe("pertinent");
    expect(assessSectionNormativePertinence("disposicoes_anexos", ["lei-14133-2021:art-25:par-3"])).toBe("pertinent");
    expect(assessSectionNormativePertinence("participacao", ["lc-123-2006:art-44"])).toBe("pertinent");
    expect(assessSectionNormativePertinence("recursos", [])).toBe("no_reference");
    expect(assessSectionNormativePertinence("secao_desconhecida", ["x"])).toBe("not_mapped");
  });

  it("parse de localizadores e orientação do prompt", () => {
    expect(parseLegalLocator("lei-14133-2021:art-165:inc-i")).toEqual({ diploma: "lei14133", article: 165 });
    expect(parseLegalLocator("lc-123-2006:art-43")).toEqual({ diploma: "lc123", article: 43 });
    const g = editalSectionNormativeGuidance(["recursos", "impugnacoes_esclarecimentos"]).join("\n");
    expect(g).toMatch(/arts\. 165 a 168/);
    expect(g).toMatch(/art\. 164/);
    expect(g).toMatch(/DIAS ÚTEIS/);
  });
});

describe("P14 Frente G — regime de execução pela natureza do objeto; critério compatível com a modalidade", () => {
  it("fornecimento de bens ⇒ não se aplica (sem pendência); serviço ⇒ aplicável e pendente; indefinido ⇒ desconhecido", () => {
    expect(classifyObjectNature("Aquisição de notebooks, monitores e mouses")).toBe("bens");
    expect(executionRegimeState({ value: null, object: "Aquisição de materiais de limpeza" })).toBe("not_applicable");
    expect(executionRegimeState({ value: null, object: "Contratação de serviço de capacitação de servidores" })).toBe("pending");
    expect(executionRegimeState({ value: null, object: "Itens diversos" })).toBe("unknown");
    expect(executionRegimeState({ value: "empreitada por preço unitário", object: "Serviço de manutenção" })).toBe("defined");
    // "por item" não é regime de execução — não conta como definido.
    expect(executionRegimeState({ value: "por item", object: "Aquisição de materiais" })).toBe("not_applicable");
  });

  it("critério: Pregão só menor preço/maior desconto; incompatível e valor livre sinalizados (PROMPT 14.1)", () => {
    expect(judgmentCriteriaForModality("pregao")).toEqual(["menor preço", "maior desconto"]);
    expect(judgmentCriteriaForModality("leilao")).toEqual(["maior lance"]);
    expect(isJudgmentCriterionIncompatible("pregao", "técnica e preço")).toBe(true);
    expect(isJudgmentCriterionIncompatible("pregao", "menor preço")).toBe(false);
    // PROMPT 14.1 / Frente A — valor livre NÃO é válido para a modalidade (antes era tratado como "não incompatível").
    // A preservação do LEGADO inalterado é responsabilidade de isNewJudgmentCriterionSubmission (ver p14-1-*).
    expect(isJudgmentCriterionIncompatible("pregao", "menor preço por item")).toBe(true);
  });
});

describe("P14 Frente G — opções do critério preservam o valor persistido sem duplicar", () => {
  it("grafia gravada substitui a opção equivalente; valor livre é acrescentado", async () => {
    const { judgmentCriterionOptions } = await import("@shared/editalParameterSemantics");
    expect(judgmentCriterionOptions("pregao", "Menor preço")).toEqual(["Menor preço", "maior desconto"]);
    expect(judgmentCriterionOptions("pregao", "")).toEqual(["menor preço", "maior desconto"]);
    expect(judgmentCriterionOptions("pregao", "critério livre legado")).toEqual(["menor preço", "maior desconto", "critério livre legado"]);
  });
});
