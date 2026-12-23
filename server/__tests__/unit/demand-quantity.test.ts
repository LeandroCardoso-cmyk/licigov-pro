/** DFD-ITEMS-CONTEXT-REUSE-01 — projeção pura da quantidade do DFD a partir dos itens estruturados (fixtures sintéticas). */
import { describe, it, expect } from "vitest";
import { demandQuantityFromItems, MAX_DEMAND_QUANTITY_CHARS } from "../../domain/institutionalTemplates/demandQuantity";

const f = (value: unknown, status = "provided") => ({ value, status });
const item = (description: string, unit: string | null, q: unknown, extra: object = {}) => ({ id: description, lotId: null, description: f(description), unit: f(unit), plannedQuantity: q !== null && typeof q === "object" ? q : f(q), ...extra });
const run = (items: unknown[], lots: unknown[] = []) => demandQuantityFromItems({ items, lots, digest: "d".repeat(64) } as never);

describe("demandQuantityFromItems", () => {
  it("cada item com a sua quantidade e unidade; nada somado nem deduplicado", () => {
    const r = run([item("Papel", "resma", 120), item("Caneta", "un", 300), item("Caneta", "un", 300)]);
    expect(r).toMatchObject({ state: "READY", itemCount: 3, text: "1) Papel: 120 resma; 2) Caneta: 300 un; 3) Caneta: 300 un" });
  });
  it("quantidade fracionária em pt-BR e lote identificado", () => {
    expect(run([item("Cabo", "m", 1200.5, { lotId: "L" })], [{ id: "L", code: "02" }])).toMatchObject({ text: "Lote 02 — Cabo: 1.200,5 m" });
    expect(run([item("Cabo", "m", 1, { lotId: "L" })], [{ id: "L", code: "Lote 02" }])).toMatchObject({ text: "Lote 02 — Cabo: 1 m" });
  });
  it("sem itens, sem quantidade, zero, sem unidade ou em conflito: nenhum texto, nunca zero", () => {
    expect(run([])).toEqual({ state: "NO_ITEMS" });
    const r = run([item("A", "un", 1), item("B", "un", null), item("C", "un", 0), item("D", null, 5), item("E", "un", f(9, "conflict"))]);
    expect(r).toEqual({ state: "INCOMPLETE", itemCount: 5, incomplete: ["B", "C", "D", "E"] });
  });
  it("relação extensa demais não é truncada: a pessoa informa um resumo", () => {
    expect(run([item("x".repeat(MAX_DEMAND_QUANTITY_CHARS), "un", 1)])).toEqual({ state: "TOO_LONG", itemCount: 1 });
  });
});
