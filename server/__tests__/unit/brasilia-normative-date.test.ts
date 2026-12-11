/** Data de referência normativa no calendário de Brasília (não UTC): virada de ano e virada de dia após as 21h (BRT = UTC−3). */
import { describe, expect, it } from "vitest";
import { brasiliaDateIso } from "../../domain/brazilianDateTime";

describe("brasiliaDateIso — referência temporal de parâmetros normativos", () => {
  it("31/12 às 22h em Brasília (01/01 01h UTC) ainda é 31/12 — o limite do exercício seguinte não é antecipado", () => {
    expect(brasiliaDateIso(new Date("2027-01-01T01:00:00Z"))).toBe("2026-12-31");
    expect(new Date("2027-01-01T01:00:00Z").toISOString().slice(0, 10)).toBe("2027-01-01");   // o defeito corrigido
  });
  it("01/01 à 00h em Brasília (03h UTC) já é o novo exercício", () => {
    expect(brasiliaDateIso(new Date("2027-01-01T03:00:00Z"))).toBe("2027-01-01");
  });
  it("instante inválido falha fechado", () => {
    expect(() => brasiliaDateIso(new Date("x"))).toThrow();
  });
});
