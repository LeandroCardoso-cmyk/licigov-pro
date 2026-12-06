/**
 * PROMPT 11.6 — a EXPORTAÇÃO de planilha (dados confiáveis do próprio sistema) continua funcionando com o
 * SheetJS 0.20.3 (import ESM `* as XLSX`), e o arquivo gerado é lido de volta pelo leitor isolado.
 * Dados fictícios; banco substituído.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("../../db", () => ({
  getProcessById:  vi.fn(async () => ({ id: 1, name: "Processo fictício", processNumber: "2026/0001" })),
  getPlatformById: vi.fn(async () => null),
  getProcessItems: vi.fn(async () => [
    { itemType: "material", catmatCode: "000123", catserCode: null, description: "Caneta azul — ação", unit: "UN", quantity: 10, estimatedPrice: 250 },
    { itemType: "servico", catmatCode: null, catserCode: "4567", description: "Manutenção preventiva", unit: "SV", quantity: 1, estimatedPrice: 123456 },
  ]),
}));

describe("excelService com SheetJS 0.20.3", () => {
  it("gera XLSX válido que o leitor isolado relê com os mesmos itens", async () => {
    const { generateItemsSpreadsheet } = await import("../../services/excelService");
    const { readWorkbookIsolated } = await import("../../parsers/spreadsheetSandbox");
    const buf = await generateItemsSpreadsheet(1, null);
    expect(buf.subarray(0, 2).toString("latin1")).toBe("PK");
    const r = await readWorkbookIsolated(buf);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sheetNames).toContain("Itens");
    const flat = (r.matrices.get("Itens") ?? []).flat().map(String);
    expect(flat).toContain("Caneta azul — ação");
    expect(flat).toContain("Manutenção preventiva");
    expect(flat).toContain("000123");
  });
});
