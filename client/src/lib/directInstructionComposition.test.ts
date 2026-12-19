/**
 * DIRECT-PROCUREMENT-COMPOSITION-FAST-01 — lógica pura da minuta da instrução da Direta (sem DOM) + guarda estrutural da integração:
 * a jornada usa a rota COMUM do motor documental, não exige ratificação/parecer/publicação e não reutiliza o fluxo de publicação.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { blockingFieldWrites, composeRequest, effectivePins, instructionTitle, missingOfficialDocuments, variableLabel, type ReferenceView } from "./directInstructionComposition";

const H = "a".repeat(64);
const refs: ReferenceView[] = [
  { kind: "TR", required: true, current: { documentId: "tr1", version: 2, contentHash: H, title: "TR" } },
  { kind: "PESQUISA", required: true, current: null },
  { kind: "ETP", required: false, current: { documentId: "etp1", version: 1, contentHash: H, title: "ETP" } },
];

describe("directInstructionComposition", () => {
  it("só envia pins que correspondem à versão oficial VIGENTE (versão superada/inexistente nunca vai ao servidor)", () => {
    expect(effectivePins(refs, { TR: { documentId: "tr1", version: 2, contentHash: H } })).toEqual({ TR: { documentId: "tr1", version: 2, contentHash: H } });
    expect(effectivePins(refs, { TR: { documentId: "tr1", version: 1, contentHash: H } })).toEqual({});
    expect(effectivePins(refs, { PESQUISA: { documentId: "p", version: 1, contentHash: H } })).toEqual({});
  });
  it("aponta documentos obrigatórios sem versão oficial", () => {
    expect(missingOfficialDocuments(refs)).toEqual(["PESQUISA"]);
  });
  it("monta o pedido da rota comum: tipo próprio da Direta, escopo vazio, título estável; recompor só com o hash visto (CAS)", () => {
    const first = composeRequest({ workspaceId: "ws1", processNumber: "2026/0001", pins: {}, draftHash: null, confirmReplace: false });
    expect(first).toEqual({ processId: "ws1", documentKind: "contr_direta", documentType: "instrucao_direta", scope: {}, title: instructionTitle("2026/0001"), officialPins: {} });
    const again = composeRequest({ workspaceId: "ws1", processNumber: "2026/0001", pins: {}, draftHash: H, confirmReplace: true });
    expect(again.recompose).toEqual({ expectedContentHash: H, confirmReplace: true });
    expect(composeRequest({ workspaceId: "ws1", processNumber: "x", pins: {}, draftHash: H, confirmReplace: false }).recompose).toEqual({ expectedContentHash: H });
  });
  it("registro dos dados bloqueantes preserva os valores já registrados da seção e ignora campo em branco/número inválido", () => {
    const fields = [
      { name: "referencia.numeroDfd", source: "LIFECYCLE", path: "numeroDfd", label: "Número do DFD", type: "string" },
      { name: "x.qtd", source: "PROCESS", path: "qtd", label: "Qtd", type: "integer" },
    ];
    expect(blockingFieldWrites(fields, { "referencia.numeroDfd": " DFD 1 ", "x.qtd": "abc" }, { LIFECYCLE: { outro: "mantido" } }))
      .toEqual([{ source: "LIFECYCLE", fields: { outro: "mantido", numeroDfd: "DFD 1" } }]);
    expect(blockingFieldWrites(fields, {})).toEqual([]);
  });
  it("rótulo legível de variável técnica", () => {
    expect(variableLabel("decisao.etpElaborado")).toBe("ETP Elaborado");
  });
  it("guarda estrutural: rota comum do motor, sem publicação/ratificação/IA na seção", () => {
    const src = readFileSync(path.resolve(__dirname, "../components/direct-procurement/DirectInstructionDraftSection.tsx"), "utf8");
    expect(src).toContain("institutionalTemplates.compose.generate");
    expect(src).not.toMatch(/PublicationWorkspace|ratify|publish|aiExecution|invokeLLM/);
    const home = readFileSync(path.resolve(__dirname, "../components/direct-procurement/DirectProcurementHome.tsx"), "utf8");
    expect(home).toContain("<DirectInstructionDraftSection");
  });
});
