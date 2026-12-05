/**
 * PROMPT 15 — escopo do sujeito de contratação no cliente: Licitação mantém o payload BYTE A BYTE (nenhum campo novo);
 * Contratação Direta declara `subjectKind: "direta"` ao servidor (que confere o tipo contra o registro do órgão).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { scopedInput } from "./contractingSubjectScope";

describe("PROMPT 15 — scopedInput", () => {
  it("Licitação: mesmo objeto, sem campo novo", () => {
    const input = { processId: "abc", kind: "etp" as const };
    expect(scopedInput("licitacao", input)).toBe(input);
    expect(JSON.stringify(scopedInput("licitacao", input))).toBe(JSON.stringify(input));
  });
  it("Direta: acrescenta subjectKind sem mutar o original", () => {
    const input = { processId: "abc" };
    expect(scopedInput("direta", input)).toEqual({ processId: "abc", subjectKind: "direta" });
    expect(input).toEqual({ processId: "abc" });
  });
});

describe("PROMPT 15 — telas compartilhadas escopadas (fonte)", () => {
  const read = (f: string) => readFileSync(path.join(__dirname, f), "utf8");
  it("a Contratação Direta monta itens, Itens Inteligentes e DFD/ETP/TR dentro do provider tipado", () => {
    const home = read("../direct-procurement/DirectProcurementHome.tsx");
    expect(home).toMatch(/<ContractingSubjectProvider kind="direta"[\s\S]*<ProcurementItemsWorkspace[\s\S]*<ItemIntelligenceWorkspace[\s\S]*<PreparatoryDocumentsSection[\s\S]*<\/ContractingSubjectProvider>/);
  });
  it("ETP/TR não consultam o processo licitatório nem oferecem emissão oficial fora da Licitação", () => {
    for (const f of ["ETPWorkspace.tsx", "TRWorkspace.tsx"]) {
      const src = read(f);
      expect(src).toContain("enabled: !!processId && isLicitacao");
      expect(src).toMatch(/\{isLicitacao && <OfficialPromotionSection/);
    }
  });
  it("aprovação de Item Inteligente com especificação divergente envia o digest da especificação exibida", () => {
    expect(read("ItemIntelligenceWorkspace.tsx")).toContain("acknowledgedSpecificationDigest: it.specificationDivergence.digest");
  });
});
