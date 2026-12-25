import { describe, it, expect } from "vitest";
import { canOfferEmission, isOtherWrite, summaryDescribesReview, type EmissionGateInput } from "./emissionGate";

const stable: EmissionGateInput = {
  roleCanEmit: true, summary: { isSuccess: true, isFetching: false, hasData: true }, hasReview: true, promotePending: false, blockerCount: 0, hasUnsavedEdits: false,
  summaryMatchesReview: true, writeInFlight: false,
};

describe("RELEASE-READINESS-01 (B) — oferta da emissão oficial falha fechada", () => {
  it("estado estável, sem bloqueio ⇒ oferecida", () => {
    expect(canOfferEmission(stable)).toBe(true);
  });
  it("resumo carregando, relendo, com erro ou sem dados ⇒ não oferecida (lista vazia não é 'sem bloqueio')", () => {
    expect(canOfferEmission({ ...stable, summary: { isSuccess: false, isFetching: true, hasData: false } })).toBe(false);
    expect(canOfferEmission({ ...stable, summary: { isSuccess: true, isFetching: true, hasData: true } })).toBe(false);
    expect(canOfferEmission({ ...stable, summary: { isSuccess: false, isFetching: false, hasData: false } })).toBe(false);
    expect(canOfferEmission({ ...stable, summary: { isSuccess: true, isFetching: false, hasData: false } })).toBe(false);
  });
  it("bloqueio do servidor, edição não salva, sem revisão, sem papel ou emissão em curso ⇒ não oferecida", () => {
    expect(canOfferEmission({ ...stable, blockerCount: 1 })).toBe(false);
    expect(canOfferEmission({ ...stable, hasUnsavedEdits: true })).toBe(false);
    expect(canOfferEmission({ ...stable, hasReview: false })).toBe(false);
    expect(canOfferEmission({ ...stable, roleCanEmit: false })).toBe(false);
    expect(canOfferEmission({ ...stable, promotePending: true })).toBe(false);
  });
  it("resumo de outro conteúdo ou gravação em curso ⇒ não oferecida", () => {
    expect(canOfferEmission({ ...stable, summaryMatchesReview: false })).toBe(false);
    expect(canOfferEmission({ ...stable, writeInFlight: true })).toBe(false);
  });
  it("resumo e prévia só combinam com os dois hashes presentes e iguais", () => {
    expect(summaryDescribesReview("h1", "h1")).toBe(true);
    expect(summaryDescribesReview("h1", "h2")).toBe(false);
    expect(summaryDescribesReview(null, null)).toBe(false);
    expect(summaryDescribesReview(undefined, "h1")).toBe(false);
  });
  it("só a própria emissão fica fora da contagem de gravações em curso (chave ausente conta: falha fechada)", () => {
    expect(isOtherWrite([["procurementProcess", "promoteOfficial"]])).toBe(false);
    expect(isOtherWrite([["institutionalTemplates", "compose", "generate"]])).toBe(true);
    expect(isOtherWrite(undefined)).toBe(true);
  });
});
