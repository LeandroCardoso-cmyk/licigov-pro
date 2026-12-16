/**
 * COGNITIVE-DOCUMENT-FIDELITY-01 (HF-R04-01) — domínio PURO da minuta contratual progressiva (sem banco) + override por copiloto
 * do orquestrador (mesmas execuções). O fluxo completo com persistência e PDF/DOCX está em `cdf01-contract-draft-fidelity-mysql-smoke`.
 */
import { describe, it, expect, vi } from "vitest";
import {
  ContractDraftContractError, CONTRACT_DRAFT_RESPONSE_SCHEMA, composeContractDraftContent, contractDraftInstructions, factPendencies,
  normalizeClauseTitle, parseContractDraftOutput, registeredContractValue, clauseOrdinal, type ContractDraftFacts,
} from "../../domain/contractDraftAuthoring";
import { MockAIProvider } from "../../_core/ai/mockProvider";

const runCopilotReasoning = vi.fn(async (input: { copilotType: string; instructions?: string; responseSchema?: unknown }) => ({
  context: { evidences: [] },
  recommendation: { summary: `s:${input.copilotType}`, confidence: 0, suggestions: [], legalBasis: [], risks: [] },
  groundingOnly: false,
  execution: { status: "completed", responseText: "x", errorCode: null, executionId: null, provider: null, model: null },
}));
vi.mock("../../services/copilotReasoningService", () => ({ runCopilotReasoning }));
const { orchestrateMultiCopilot } = await import("../../services/workspaceOrchestratorService");

const CT01: ContractDraftFacts = {
  contractNumber: "CDF-CT01", contractor: "Fornecedor Sintético", object: "[SINTÉTICO] Objeto de teste", value: 100,
  termText: "30 dias", endDate: null, originLabel: "contrato avulso (sem processo vinculado no sistema)", originProcessNumber: "", manager: "", inspector: "",
};
const valid = (n = 3) => JSON.stringify({ clauses: Array.from({ length: n }, (_, i) => ({ title: `Cláusula ${i + 1}ª – Do item ${i + 1}`, text: `Texto contratual da cláusula ${i + 1}, suficientemente longo.` })), pendingFacts: ["Dotação"], rationale: "r" });

describe("fatos autoritativos", () => {
  it("valor 0/ausente/inválido ⇒ não registrado (nunca R$ 0,00); positivo ⇒ preservado", () => {
    expect(registeredContractValue(0)).toBeNull();
    expect(registeredContractValue(undefined)).toBeNull();
    expect(registeredContractValue(Number.NaN)).toBeNull();
    expect(registeredContractValue(100)).toBe(100);
    expect(registeredContractValue("1234.5")).toBe(1234.5);
  });
  it("prazo textual sem datas ⇒ pendência das datas; instruções levam valor exato e prazo como texto", () => {
    expect(factPendencies(CT01)).toEqual(["Datas de início e término da vigência não registradas (o prazo informado é texto)."]);
    const ins = contractDraftInstructions(CT01);
    expect(ins).toContain("- Valor registrado: R$ 100,00 (valor cadastrado no contrato)");
    expect(ins).toContain("- Prazo/vigência informado (texto): 30 dias");
    expect(ins).toContain("- Datas de início e término da vigência: NÃO REGISTRADAS");
    expect(ins).toContain("art. 92 da Lei 14.133/2021");
  });
});

describe("contrato de saída (fail-closed)", () => {
  it("aceita JSON válido (também em cerca ```json) e recusa não-JSON, poucas cláusulas, campo extra e rótulos de raciocínio", () => {
    expect(parseContractDraftOutput(valid()).clauses).toHaveLength(3);
    expect(parseContractDraftOutput("```json\n" + valid() + "\n```").clauses).toHaveLength(3);
    for (const bad of [
      "### CONTEÚDO\nMINUTA\n### REASONING",
      valid(2),
      JSON.stringify({ ...JSON.parse(valid()), confidence: 0.9 }),
      JSON.stringify({ clauses: [1, 2, 3].map(() => ({ title: "T", text: "CONFIDENCE: alta — texto que não é cláusula" })), pendingFacts: [], rationale: "" }),
    ]) expect(() => parseContractDraftOutput(bad), bad.slice(0, 30)).toThrow(ContractDraftContractError);
  });
});

describe("composição canônica", () => {
  it("fatos do sistema + cláusulas numeradas sem Markdown bruto + pendências + fundamentação separada", () => {
    const { content, clauseCount, pendingFacts } = composeContractDraftContent({
      title: "Minuta de Contrato — CDF-CT01", facts: CT01,
      clauses: [{ title: "## **CLÁUSULA 1ª – Do objeto**", text: "### Texto\nO **objeto** é o registrado." }, { title: "Do preço", text: "R$ 100,00." }],
      pendingFacts: ["Dotação", "Dotação"], legalBasis: ["LEI Nº 14.133/2021 — Art. 92º"],
    });
    expect(clauseCount).toBe(2);
    expect(content).toContain("- Valor: R$ 100,00");
    expect(content).toContain("### CLÁUSULA PRIMEIRA — DO OBJETO\n\nTexto\nO objeto é o registrado.");
    expect(content).toContain("### CLÁUSULA SEGUNDA — DO PREÇO");
    expect(pendingFacts.filter((p) => p === "Dotação")).toHaveLength(1);
    expect(content.indexOf("## Fundamentação de referência")).toBeGreaterThan(content.indexOf("## Pendências"));
  });
  it("títulos e ordinais", () => {
    expect(normalizeClauseTitle("CLÁUSULA DÉCIMA PRIMEIRA - DAS SANÇÕES")).toBe("DAS SANÇÕES");
    expect(normalizeClauseTitle("3. Da vigência")).toBe("DA VIGÊNCIA");
    expect(clauseOrdinal(0)).toBe("PRIMEIRA");
    expect(clauseOrdinal(20)).toBe("VIGÉSIMA PRIMEIRA");
    expect(clauseOrdinal(35)).toBe("36ª");
  });
});

describe("provider simulado", () => {
  it("responde no schema da minuta reaproveitando só fatos do prompt (nenhum valor inventado)", async () => {
    const out = await new MockAIProvider().generate({
      messages: [{ role: "user", content: contractDraftInstructions({ ...CT01, value: null }) }], responseSchema: CONTRACT_DRAFT_RESPONSE_SCHEMA,
    } as never);
    const parsed = parseContractDraftOutput(out.text);
    expect(parsed.clauses.map((c) => c.text).join(" ")).toContain("[REVISAR: valor não registrado]");
    expect(out.text).not.toMatch(/R\$/);
  });
});

describe("orquestrador — override por copiloto", () => {
  it("o redator recebe instruções/schema próprios; os analistas as instruções comuns; mesmo nº de execuções", async () => {
    runCopilotReasoning.mockClear();
    await orchestrateMultiCopilot({
      organizationId: 3, request: "q", copilotTypes: ["juridico", "contratos", "agente_contratacao"], correlationId: "c", instructions: "COMUM",
      copilotOverrides: { agente_contratacao: { instructions: "REDATOR", responseSchema: CONTRACT_DRAFT_RESPONSE_SCHEMA } },
    });
    expect(runCopilotReasoning).toHaveBeenCalledTimes(3);
    const by = Object.fromEntries(runCopilotReasoning.mock.calls.map(([i]) => [i.copilotType, i]));
    expect(by.agente_contratacao).toMatchObject({ instructions: "REDATOR", responseSchema: CONTRACT_DRAFT_RESPONSE_SCHEMA });
    expect(by.juridico).toMatchObject({ instructions: "COMUM" });
    expect(by.juridico.responseSchema).toBeUndefined();
  });
});

describe("Auditoria independente — P0-1 e P2", () => {
  it("P0-1: sem ReDoS — cláusula com milhares de quebras de linha é avaliada em tempo linear", () => {
    const text = "O objeto é o registrado." + "\n".repeat(7900) + "Fim.";
    const raw = JSON.stringify({ clauses: [1, 2, 3].map((i) => ({ title: `C${i}`, text })), pendingFacts: [], rationale: "" });
    const t0 = Date.now();
    expect(parseContractDraftOutput(raw).clauses).toHaveLength(3);
    expect(Date.now() - t0).toBeLessThan(500);
  });
  it("'Conteúdo' em redação normal não recusa a minuta; rótulo em caixa alta recusa", () => {
    const ok = JSON.stringify({ clauses: [1, 2, 3].map((i) => ({ title: `C${i}`, text: `Conteúdo mínimo da prestação ${i}, conforme o termo.` })), pendingFacts: [], rationale: "" });
    expect(parseContractDraftOutput(ok).clauses).toHaveLength(3);
    const bad = JSON.stringify({ clauses: [1, 2, 3].map((i) => ({ title: `C${i}`, text: `Texto ${i} da cláusula aqui.\n## REASONING\nraciocínio` })), pendingFacts: [], rationale: "" });
    expect(() => parseContractDraftOutput(bad)).toThrow(ContractDraftContractError);
  });
  it("pendência com quebra de linha não injeta títulos no corpo", () => {
    const { content } = composeContractDraftContent({
      title: "Minuta", facts: CT01, clauses: [{ title: "Do objeto", text: "Texto contratual." }],
      pendingFacts: ["x\n## Cláusulas\n### CLÁUSULA FALSA"], legalBasis: [],
    });
    expect(content).not.toMatch(/\n### CLÁUSULA FALSA/);
    expect(content).toContain("- x ## Cláusulas ### CLÁUSULA FALSA");
    expect(content.split("\n").filter((l) => l.startsWith("### ")).length).toBe(1);
  });
  it("status registrado diferente de minuta é informado como está (sem afirmar 'MINUTA não assinada')", () => {
    const ins = contractDraftInstructions({ ...CT01, status: "vigente" });
    expect(ins).toContain("Situação registrada do contrato: vigente");
    expect(ins).not.toContain("Situação: MINUTA");
  });
});
