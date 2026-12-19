/**
 * PROMPT 11 / Frente C + GOV-005/006/007/008/009 — política de redação substantiva (MECANISMO): o que o prompt exige da IA.
 * Não é avaliação substantiva com provedor real (ver relatório: classificada como NOT_VERIFIED neste ambiente).
 * Cenários de objetos de naturezas diferentes: material de consumo, serviço contínuo, equipamento de TI.
 */
import { describe, it, expect } from "vitest";
import { substantiveDraftingInstructions, SUBSTANTIVE_POLICY_VERSION } from "../../domain/authoring/substantiveDraftingPolicy";
import { assessExecutionRegimeValue } from "@shared/editalParameterSemantics";
import { buildJustificationPrompt } from "../../services/authoring/dfdJustificationAuthoring";

const all = (k: "etp" | "tr" | "edital") => substantiveDraftingInstructions(k).join("\n");

describe("PROMPT 11 — política única: norma × fato × padrão × recomendação × decisão pendente", () => {
  it.each(["etp", "tr", "edital"] as const)("%s: separa as 5 naturezas e proíbe preencher decisão humana", (k) => {
    const t = all(k);
    expect(t).toContain(SUBSTANTIVE_POLICY_VERSION);
    for (const s of ["REGRA NORMATIVA", "FATO CONFIRMADO", "PADRÃO INSTITUCIONAL", "RECOMENDAÇÃO TÉCNICA", "DECISÃO HUMANA PENDENTE"]) expect(t).toContain(s);
    expect(t).toMatch(/Regra legal conhecida NÃO é lacuna/);
    expect(t).toMatch(/inventar consumo, estoque, histórico, orçamento/);
    // GOV-005 / IA-014 — sugestão reaproveitada não vira fato (ex.: almoxarifado).
    expect(t).toMatch(/local de entrega só é fato se constar dos parâmetros confirmados/);
    // GOV-009 — jurisprudência contextual por jurisdição.
    expect(t).toMatch(/tribunal de contas do próprio estado/);
    expect(t).toMatch(/nunca de tribunal de outra unidade da federação como vinculante/);
  });

  it("ETP: alternativas, parcelamento (art. 40, V, b) e impacto ambiental proporcional, sem simular pesquisa", () => {
    const t = all("etp");
    expect(t).toMatch(/ANÁLISE DE ALTERNATIVAS/);
    expect(t).toMatch(/art\. 40, V, b/);
    expect(t).toMatch(/sem afirmar pesquisa realizada/);
  });

  it("TR: recebimento (art. 140), substituição, gestão/fiscalização (art. 117) e reajuste (art. 25, § 7º)", () => {
    const t = all("tr");
    for (const s of ["art. 140", "substituição", "art. 117", "art. 25, § 7º"]) expect(t).toContain(s);
  });

  it("Edital: GOV-006 separa os parâmetros; GOV-007 adjudica/homologa a autoridade superior após recursos; GOV-008 reajuste obrigatório", () => {
    const t = all("edital");
    expect(t).toMatch(/critério de julgamento .*art\. 33/);
    expect(t).toMatch(/regime de execução \(art\. 46\) — só para obras e serviços/);
    expect(t).toContain("Nunca escreva \"regime de execução por item\"");
    expect(t).toMatch(/autoridade superior\/competente .*art\. 71, IV/);
    expect(t).toMatch(/DEVE prever índice de reajuste com data-base vinculada à data do orçamento estimado \(art\. 25, § 7º\)/);
    for (const s of ["art. 164", "arts. 165 a 168", "arts. 155 a 163", "LC 123/2006", "art. 59", "arts. 62 a 70"]) expect(t).toContain(s);
  });

  it("jurisdição informada entra no prompt (aplicabilidade de regulamento/jurisprudência)", () => {
    expect(substantiveDraftingInstructions("edital", { jurisdiction: "Paraná (PR)" }).join("\n")).toContain("Jurisdição do órgão (para avaliar aplicabilidade de regulamentos e jurisprudência): Paraná (PR).");
  });
});

describe("PROMPT 11 / GOV-006 — regime de execução × forma de adjudicação", () => {
  it.each([["por item"], ["Por Lote"], ["global"], ["itens"]])("'%s' é forma de adjudicação, não regime de execução", (v) => {
    expect(assessExecutionRegimeValue(v).kind).toBe("adjudication_value");
  });
  it.each([["Empreitada por preço unitário"], ["empreitada por preço global"], ["Tarefa"], ["fornecimento e prestação de serviço associado"]])("'%s' é regime de execução válido", (v) => {
    expect(assessExecutionRegimeValue(v).kind).toBe("ok");
  });
  it("vazio não é lacuna (fornecimento de bens)", () => expect(assessExecutionRegimeValue("  ").kind).toBe("empty"));
});

describe("PROMPT 11 / IA-001 — justificativa do DFD: mais substância técnica, sem fato inventado (cenários de 3 naturezas)", () => {
  const scenarios = [
    { objeto: "Aquisição de materiais de expediente", itens: [{ descricao: "Papel A4", unidade: "Resma", quantidadePrevista: "40" }] },
    { objeto: "Contratação de serviço contínuo de limpeza", itens: [{ descricao: "Serviço de limpeza predial", unidade: "Mês", quantidadePrevista: "12" }] },
    { objeto: "Aquisição de computadores", itens: [{ descricao: "Computador desktop", unidade: "UN", quantidadePrevista: null }] },
  ];
  it.each(scenarios)("$objeto: permite desenvolver finalidade/continuidade em linguagem condicional; mantém as proibições", (sc) => {
    const p = buildJustificationPrompt({ objeto: sc.objeto, orgao: "Órgão sintético", localidade: null, unidadeDemandante: null, planejamento: null, prioridade: null, itens: sc.itens });
    expect(p).toContain(sc.objeto);
    expect(p).toMatch(/DESENVOLVA, porém, o que é conhecimento técnico legítimo/);
    expect(p).toMatch(/linguagem condicional ou geral/);
    expect(p).toMatch(/Não presuma motivação ESPECÍFICA/);
    expect(p).toMatch(/acentuação correta/);
    expect(p).toContain("art. 12, VII");
    expect(p).not.toMatch(/12, ?§ ?1/);
  });
});
