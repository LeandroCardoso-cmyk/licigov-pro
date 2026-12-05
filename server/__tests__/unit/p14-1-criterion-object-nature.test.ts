/**
 * PROMPT 14.1 — Frentes A e B: critério de julgamento validado de verdade (mesma semântica UI/servidor) e natureza do
 * objeto conservadora (finalidade/destinatário não muda a natureza; misto ⇒ desconhecido).
 */
import { describe, expect, it } from "vitest";
import {
  assessJudgmentCriterion, classifyObjectNature, executionRegimeState, isJudgmentCriterionIncompatible,
  isNewJudgmentCriterionSubmission, judgmentCriteriaForModality, judgmentCriterionOptions, normalizeJudgmentCriterion,
} from "@shared/editalParameterSemantics";

describe("Frente A — critério de julgamento × modalidade", () => {
  it("pregão aceita SOMENTE menor preço / maior desconto (variações de grafia normalizadas para comparação)", () => {
    expect(assessJudgmentCriterion("pregao", "Menor preço")).toEqual({ kind: "valid", canonical: "menor preço" });
    expect(assessJudgmentCriterion("pregao", "  MENOR   PRECO. ")).toEqual({ kind: "valid", canonical: "menor preço" });
    expect(assessJudgmentCriterion("pregao", "Maior Desconto")).toMatchObject({ kind: "valid" });
    expect(assessJudgmentCriterion("pregao", "Técnica e preço")).toEqual({ kind: "incompatible", canonical: "técnica e preço" });
    expect(assessJudgmentCriterion("pregao", "Maior lance")).toMatchObject({ kind: "incompatible" });
  });
  it("valor fictício/arbitrário e forma de adjudicação NÃO são critério", () => {
    expect(assessJudgmentCriterion("pregao", "critério fictício")).toEqual({ kind: "unknown_value" });
    expect(assessJudgmentCriterion("pregao", "Menor preço global")).toEqual({ kind: "unknown_value" });
    expect(isJudgmentCriterionIncompatible("pregao", "qualquer coisa")).toBe(true);
    expect(normalizeJudgmentCriterion("por item")).toBeNull();
  });
  it("modalidade não mapeada (ou ausente) NÃO recebe todos os critérios", () => {
    for (const m of ["credenciamento", "chamada_publica", null, undefined, ""]) {
      expect(judgmentCriteriaForModality(m)).toEqual([]);
      expect(assessJudgmentCriterion(m, "menor preço")).toEqual({ kind: "modality_unmapped" });
    }
    expect(judgmentCriteriaForModality("registro_de_precos")).toEqual(["menor preço", "maior desconto"]);
    expect(judgmentCriteriaForModality("leilao")).toEqual(["maior lance"]);
  });
  it("vazio não é inválido (pendência, nunca critério presumido)", () => {
    expect(assessJudgmentCriterion("pregao", "  ")).toEqual({ kind: "empty" });
    expect(isJudgmentCriterionIncompatible("pregao", null)).toBe(false);
  });
  it("nova submissão × legado inalterado", () => {
    const persisted = { modality: "pregao", judgmentCriterion: "Técnica e preço" };
    // legado inalterado (mesma grafia, mesma modalidade) ⇒ NÃO é nova submissão (preservado, nunca reescrito)
    expect(isNewJudgmentCriterionSubmission({ persisted, effective: { modality: "pregao", judgmentCriterion: "técnica e preço" } })).toBe(false);
    // valor novo, ou nova modalidade com o mesmo valor, ou 1ª decisão ⇒ nova submissão (validada)
    expect(isNewJudgmentCriterionSubmission({ persisted, effective: { modality: "pregao", judgmentCriterion: "Maior lance" } })).toBe(true);
    expect(isNewJudgmentCriterionSubmission({ persisted, effective: { modality: "concorrencia", judgmentCriterion: "Técnica e preço" } })).toBe(true);
    expect(isNewJudgmentCriterionSubmission({ persisted: { modality: "pregao", judgmentCriterion: null }, effective: { modality: "pregao", judgmentCriterion: "Menor preço" } })).toBe(true);
    expect(isNewJudgmentCriterionSubmission({ persisted: null, effective: { modality: "pregao", judgmentCriterion: "x" } })).toBe(true);
    expect(isNewJudgmentCriterionSubmission({ persisted, effective: { modality: "pregao", judgmentCriterion: null } })).toBe(false);
  });
  it("opções da UI: legado preservado tal como gravado, sem duplicar a opção equivalente", () => {
    expect(judgmentCriterionOptions("pregao", "MENOR PREÇO")).toEqual(["MENOR PREÇO", "maior desconto"]);
    expect(judgmentCriterionOptions("pregao", "Técnica e preço")).toEqual(["menor preço", "maior desconto", "Técnica e preço"]);
    expect(judgmentCriterionOptions("credenciamento", "")).toEqual([]);
  });
});

describe("Frente B — natureza do objeto conservadora", () => {
  const cases: Array<[string, ReturnType<typeof classifyObjectNature>]> = [
    ["Aquisição de computadores para a Secretaria de Obras", "bens"],
    ["Compra de uniformes para servidores dos serviços urbanos", "bens"],
    ["Aquisição de materiais para manutenção predial", "bens"],
    ["Aquisição de materiais destinados à reforma da escola", "bens"],
    ["Fornecimento de equipamentos com instalação", "desconhecida"],
    ["Aquisição e instalação de ar-condicionado", "desconhecida"],
    ["Contratação de serviços de manutenção", "servicos_obras"],
    ["Contratação de empresa especializada para prestação de serviços de limpeza", "servicos_obras"],
    ["Execução de obra de pavimentação", "servicos_obras"],
    ["Reforma da escola", "servicos_obras"],
    ["Locação de veículos", "desconhecida"],
    // Auditoria 14.1 (P1) — serviço associado fora do núcleo nunca vira "bens".
    ["Aquisição de condicionadores de ar a serem instalados pela contratada", "desconhecida"],
    ["Fornecimento de material com mão de obra", "desconhecida"],
    ["Aquisição de software com suporte técnico", "desconhecida"],
    ["Aquisição de bebedouros para as escolas, com instalação", "desconhecida"],
    // Auditoria 14.1 (P2) — registro de preços é procedimento, não objeto.
    ["Registro de preços para futura e eventual aquisição de material de expediente", "bens"],
    ["Registro de preços para eventual contratação de serviços de manutenção", "servicos_obras"],
    ["", "desconhecida"],
  ];
  it.each(cases)("%s ⇒ %s", (obj, nature) => expect(classifyObjectNature(obj)).toBe(nature));

  it("estados do regime: definido · pendente · não se aplica · desconhecido (nunca certeza sem sustentação)", () => {
    expect(executionRegimeState({ value: "Empreitada por preço global", object: "Execução de obra" })).toBe("defined");
    expect(executionRegimeState({ value: null, object: "Execução de obra de pavimentação" })).toBe("pending");
    expect(executionRegimeState({ value: null, object: "Aquisição de computadores para a Secretaria de Obras" })).toBe("not_applicable");
    expect(executionRegimeState({ value: null, object: "Fornecimento de equipamentos com instalação" })).toBe("unknown");
    // valor histórico registrado é preservado (definido), qualquer que seja a inferência textual
    expect(executionRegimeState({ value: "Fornecimento e prestação de serviço associado", object: "Aquisição de computadores" })).toBe("defined");
  });
});
