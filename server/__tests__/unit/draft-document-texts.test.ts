import { describe, expect, it } from "vitest";
import { draftDocumentTexts } from "../../domain/draftDocumentTexts";

const BOUND = [
  "## 2. OBJETO DA DEMANDA", "", "2.1. A demanda tem por objeto: papel.", "",
  "## 3. JUSTIFICATIVA DA NECESSIDADE", "",
  "3.1. **Problema a ser resolvido.** O estoque não cobre as escolas.", "", "Segundo parágrafo da pessoa.", "",
  "3.2. **Interesse público envolvido.** Continuidade do ensino.", "",
  "3.3. **Consequências do não atendimento.** [REVISAR: Consequências não informado]", "",
  "## 4. QUANTIDADE ESTIMADA", "", "4.2. **Base da estimativa.** Consumo médio do semestre.",
].join("\n");

describe("draftDocumentTexts", () => {
  it("DFD pelo modelo: lê o parágrafo rotulado inteiro e ignora a pendência em aberto", () => {
    expect(draftDocumentTexts("dfd", BOUND)).toEqual({
      "dfd.justificativaNecessidade": "O estoque não cobre as escolas.\n\nSegundo parágrafo da pessoa.",
      "dfd.baseEstimativaQuantidade": "Consumo médio do semestre.",
    });
  });

  it("pendência no problema a resolver não é contornada pela seção: nada entra", () => {
    expect(draftDocumentTexts("dfd", BOUND.replace("O estoque não cobre as escolas.", "[REVISAR: Problema não informado]"))).not.toHaveProperty("dfd.justificativaNecessidade");
  });

  it("DFD sem os rótulos do modelo: aproveita só a seção de justificativa, com ou sem marcação de título", () => {
    const native = "## 1. Identificação\nObjeto: papel\n\n## 2. Justificativa da necessidade da contratação\nAs escolas estão sem papel.\n\n## 3. Descrição sucinta do objeto\nPapel";
    const external = "DOCUMENTO DE FORMALIZAÇÃO\n1. OBJETO\nPapel\n2. JUSTIFICATIVA DA NECESSIDADE\nAs escolas estão sem papel.\n3. QUANTIDADE\n10 resmas";
    for (const text of [native, external]) expect(draftDocumentTexts("dfd", text)).toEqual({ "dfd.justificativaNecessidade": "As escolas estão sem papel." });
  });

  it("lista e subtítulo da pessoa entram inteiros; tabela ou numeração duvidosa deixa a pendência, nunca meio texto", () => {
    const own = "Faltam itens em duas frentes:\n1. escolas da área urbana\n2. creches\n\n**Zona rural.** Sem reposição.\n\nSem isso as aulas param.";
    expect(draftDocumentTexts("dfd", BOUND.replace("O estoque não cobre as escolas.\n\nSegundo parágrafo da pessoa.", own))["dfd.justificativaNecessidade"]).toBe(own);
    for (const unsure of ["Faltam:\n| item | qtd |\n| --- | --- |\n| papel | 1 |", "Faltam:\n1.1. escolas\n1.2. creches"]) {
      expect(draftDocumentTexts("dfd", BOUND.replace("O estoque não cobre as escolas.", unsure))).not.toHaveProperty("dfd.justificativaNecessidade");
    }
    expect(draftDocumentTexts("dfd", "2. JUSTIFICATIVA DA NECESSIDADE\nFaltam:\n1. escolas\n2. creches\n3. QUANTIDADE\n10")).toEqual({});
    expect(draftDocumentTexts("dfd", "## 2. Justificativa da necessidade\nFaltam:\n1. escolas\n2. creches\n\n## 3. Objeto\nPapel")).toEqual({ "dfd.justificativaNecessidade": "Faltam:\n1. escolas\n2. creches" });
    expect(draftDocumentTexts("dfd", "## 2. Justificativa da necessidade\nParte um.\n### 2.1 Detalhe\nParte dois.")).toEqual({});
  });

  it("não aproveita modelo em branco, seção repetida, justificativa de prazo nem texto grande demais", () => {
    const section = (title: string, body: string) => `## ${title}\n${body}\n`;
    expect(draftDocumentTexts("dfd", section("2. Justificativa da necessidade", "Descrever a necessidade. [preencher]"))).toEqual({});
    expect(draftDocumentTexts("dfd", section("2. Justificativa da necessidade", "A") + section("5. Justificativa da demanda", "B"))).toEqual({});
    expect(draftDocumentTexts("dfd", section("5. Justificativa do prazo", "Início das aulas"))).toEqual({});
    expect(draftDocumentTexts("dfd", section("5. Justificativa da contratação direta", "Dispensa por valor."))).toEqual({});
    expect(draftDocumentTexts("dfd", section("2. Justificativa da necessidade", "x".repeat(6001)))).toEqual({});
    expect(draftDocumentTexts("dfd", "")).toEqual({});
  });

  it("ETP: lê solução, ciclo de vida e assistência; rótulo repetido é ambíguo e fica de fora", () => {
    const etp = "7.1. **Solução escolhida.** Compra parcelada.\n\n7.2. **Ciclo de vida do objeto.** Doze meses.\n\n7.3. **Manutenção e assistência técnica.** Troca em 5 dias.";
    expect(draftDocumentTexts("etp", etp)).toEqual({ "etp.descricaoSolucao": "Compra parcelada.", "etp.cicloVidaObjeto": "Doze meses.", "etp.manutencaoAssistencia": "Troca em 5 dias." });
    expect(draftDocumentTexts("etp", `${etp}\n\n7.4. **Solução escolhida.** Locação.`)).not.toHaveProperty("etp.descricaoSolucao");
  });
});
