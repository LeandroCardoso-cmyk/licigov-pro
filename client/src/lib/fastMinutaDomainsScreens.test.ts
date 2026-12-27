/** LICIGOV-FAST MINUTA PRIMEIRO — ordem das telas de Contratação Direta, contratos e parecer (leitura estrutural do código das páginas). */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const source = (file: string) => readFileSync(path.resolve(__dirname, "../components", file), "utf8");
const inOrder = (text: string, marks: string[]) => {
  const at = marks.map((m) => text.indexOf(m));
  at.forEach((x, i) => expect(x, marks[i]).toBeGreaterThanOrEqual(0));
  expect([...at].sort((a, b) => a - b)).toEqual(at);
};

describe("a minuta vem antes dos formulários", () => {
  it("Contratação Direta: elaborar, ler e só depois documentos citados, registros e complementos", () => {
    const text = source("direct-procurement/DirectInstructionDraftSection.tsx");
    inOrder(text, ["\"Elaborar minuta pelo modelo\"", "direct-instruction-not-an-act", "contr_direta-documentos-citados", "contr_direta-registrados", "<DfdComplements"]);
    expect(text).toContain("getMutationCache().subscribe");           // hipótese e itens salvos em outro painel relêem a instrução
    expect(text).toContain("expectedContentHash: editing.baseHash");  // a edição nunca grava sobre versão que a pessoa não viu
    inOrder(source("direct-procurement/DirectProcurementHome.tsx"), ["<DirectInstructionDraftSection", "<LegalBasisWorkspace"]);
  });
  it("Contrato: minuta pelo modelo antes dos dados; sem modelo, a geração existente continua em primeiro plano", () => {
    const text = source("contract-workspace/DocumentsWorkspace.tsx");
    inOrder(text, ["generateButtons(kinds.filter((k) => !byModel(k)))", "<BoundTemplateDraftSection kind=\"contrato\"", "<ContractFieldsPanel contractId={contractId} kind=\"contrato\"", "{kinds.some(byModel) && ("]);
  });
  it("Parecer: o relatório parte dos dados do pedido, sem chamar IA ao abrir e sem sugerir conclusão", () => {
    const text = source("legal-opinion/LegalOpinionEditor.tsx");
    expect(text).toContain("{ report: reportStarter.text }");
    expect(text).not.toMatch(/loadReasoning|invokeLLM|useEffect\(/);
  });
});
