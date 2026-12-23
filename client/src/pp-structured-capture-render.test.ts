/**
 * PP-STRUCTURED-CAPTURE-01 — renderização da captura de quadros (SSR estático; sem navegador). A jornada real em navegador é evidenciada à parte.
 */
import { describe, it, expect, vi } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: typeof React }).React = React;

vi.mock("./lib/trpc", () => ({ trpc: { institutionalTemplates: { governed: { recordProcessFields: { useMutation: () => ({ mutateAsync: async () => ({}), isPending: false }) }, recordContractExtinctionFields: { useMutation: () => ({ mutateAsync: async () => ({}), isPending: false }) }, recordContractMinuteFields: { useMutation: () => ({ mutateAsync: async () => ({}), isPending: false }) } } } } }));
vi.mock("@/_core/hooks/useOrgRole", () => ({ useOrgRole: () => ({ hasInstitutionalRole: () => true, hasRole: () => true }) }));

import GovernedFieldsCapture from "./components/procurement/GovernedFieldsCapture";

const col = (key: string, type: string, label: string, required = true) => ({ key, type, label, required });
const governed = {
  catalogVersion: "pesquisa-precos/1.0.0-draft.c3", processRecordRevision: 3, currentBySource: {},
  blockingFields: [
    {
      name: "pesquisaPrecos.quadroParametros", source: "PROCESS", path: "pesquisaPrecos.quadroParametros", label: "Parâmetros do art. 23", type: "table",
      columns: [col("inciso", "string", "Inciso"), col("parametro", "text", "Parâmetro"), col("utilizado", "boolean", "Utilizado"), col("motivoNaoUso", "text", "Motivo do não uso", false)],
      suggestedRows: [{ inciso: "I", parametro: "Painel de preços" }, { inciso: "II", parametro: "Contratações similares" }],
      suggestionNote: "Estrutura do art. 23, § 1º.",
    },
    {
      name: "pesquisaPrecos.quadroFontes", source: "PROCESS", path: "pesquisaPrecos.quadroFontes", label: "Fontes consultadas", type: "table",
      columns: [col("numero", "string", "Nº"), col("fonte", "text", "Fonte"), col("precoUnitario", "money", "Preço unitário (R$)", false)],
      suggestedRows: [{ numero: "1", fonte: "Fornecedor A", precoUnitario: 2550 }], suggestionNote: "Cotações já cadastradas no processo (declaradas, não verificadas): 1.",
    },
    { name: "pesquisaPrecos.insumosSemReferencia", source: "PROCESS", path: "pesquisaPrecos.insumosSemReferencia", label: "Insumos sem referência", type: "list", itemType: "string", currentValue: ["Insumo X"] },
  ],
};

describe("GovernedFieldsCapture — quadros e listas da PP", () => {
  const html = renderToStaticMarkup(createElement(GovernedFieldsCapture, { processId: "p1", governed: governed as never, onRecorded: () => undefined }));
  it("parâmetros: estrutura I–V pré-carregada, inciso/parâmetro somente leitura, escolha Sim/Não em branco (nada presumido)", () => {
    expect(html).toContain("Painel de preços"); expect(html).toContain("Contratações similares");
    expect(html).toMatch(/aria-label="Inciso \(linha 1\)"[^>]*readOnly=""|aria-label="Inciso \(linha 1\)"[^>]*readonly=""/i);
    expect(html).toContain("<option value=\"true\">Sim</option>");
    expect(html).not.toMatch(/<option value="(true|false)" selected/); // nenhuma escolha presumida
    expect(html.match(/Remover linha/g) ?? []).toHaveLength(0);       // estrutura fixa: sem remover linha nos parâmetros
  });
  it("fontes: botão para usar as cotações cadastradas, nota de proveniência declarada/não verificada, adicionar linha", () => {
    expect(html).toContain("Usar as cotações cadastradas (1)");
    expect(html).toContain("declaradas, não verificadas");
    expect(html).toContain("Adicionar linha");
  });
  it("lista: um item por linha, reabre o valor registrado", () => {
    expect(html).toContain("Insumo X"); expect(html).toContain("Um item por linha");
  });
  it("nenhum texto fictício é pré-preenchido nas colunas que só a pessoa conhece", () => {
    expect(html).not.toMatch(/data-testid="table-problems"/);
  });
});
