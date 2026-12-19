/**
 * PROMPT 15 — domínio puro do sujeito de contratação tipado: classificação de identidade (nunca presumida), referências
 * filhas, aplicabilidade dos documentos preparatórios (art. 72, I — não vinculante) e compatibilidade do fingerprint
 * material do parecer (pareceres anteriores não divergem por mudança de fórmula).
 */
import { describe, it, expect } from "vitest";
import {
  classifyChildReference, classifySubjectIdentity, derivedDiretaId, derivedGenerationId, derivedLicitacaoId,
  isContractingSubjectKind, preparatoryDocumentGuidance, subjectKindFromSourceDomain,
} from "../../domain/contractingSubject";
import {
  contractItemsDigest, directMaterialFingerprintSource, preparatoryContentDigest, type DirectMaterialState,
} from "../../domain/directLegalOpinionTracking";

describe("PROMPT 15 — identidade do sujeito de contratação", () => {
  it("derivações são distintas por domínio para o mesmo órgão/número", () => {
    expect(derivedLicitacaoId(1, "002/2026")).not.toBe(derivedDiretaId(1, "002/2026"));
    expect(derivedLicitacaoId(1, "002/2026")).toHaveLength(20);
    expect(derivedGenerationId(1, "lin", 2)).not.toBe(derivedLicitacaoId(1, "lin"));
  });

  it("classifica: demonstrado (derivado/presença única), ambíguo, conflitante; sem ocorrências ⇒ null", () => {
    const L = derivedLicitacaoId(7, "A");
    expect(classifySubjectIdentity(L, [])).toBeNull();
    expect(classifySubjectIdentity(L, [{ kind: "licitacao", organizationId: 7, processNumber: "A" }]))
      .toMatchObject({ registration: "demonstrated", kind: "licitacao", organizationId: 7, evidence: "derived_identity" });
    expect(classifySubjectIdentity(L, [{ kind: "licitacao", organizationId: 7, processNumber: "A-renumerado" }]))
      .toMatchObject({ registration: "demonstrated", evidence: "unique_membership" });
    const G = derivedGenerationId(7, "lin-1", 2);
    expect(classifySubjectIdentity(G, [{ kind: "licitacao", organizationId: 7, processNumber: "A", lineageId: "lin-1", generationNo: 2 }]))
      .toMatchObject({ evidence: "derived_identity" });
    expect(classifySubjectIdentity("x", [{ kind: "licitacao", organizationId: 7, processNumber: "A" }, { kind: "direta", organizationId: 7, processNumber: "B" }]))
      .toMatchObject({ registration: "ambiguous", kind: null, organizationId: 7, evidence: null });
    expect(classifySubjectIdentity("x", [{ kind: "direta", organizationId: 7, processNumber: "A" }, { kind: "direta", organizationId: 8, processNumber: "A" }]))
      .toMatchObject({ registration: "conflicting", kind: null, organizationId: null });
  });

  it("referências filhas: órfã, não verificada, ambígua, conflitante (inclusive outro órgão), demonstrada", () => {
    expect(classifyChildReference({ childOrganizationId: 1, registry: null, existsInAnyDomain: false })).toBe("orphan");
    expect(classifyChildReference({ childOrganizationId: 1, registry: null, existsInAnyDomain: true })).toBe("unverified");
    expect(classifyChildReference({ childOrganizationId: 1, registry: { kind: null, organizationId: 1, registration: "ambiguous" }, existsInAnyDomain: true })).toBe("ambiguous");
    expect(classifyChildReference({ childOrganizationId: 1, registry: { kind: null, organizationId: null, registration: "conflicting" }, existsInAnyDomain: true })).toBe("conflicting");
    expect(classifyChildReference({ childOrganizationId: 2, registry: { kind: "direta", organizationId: 1, registration: "created" }, existsInAnyDomain: true })).toBe("conflicting");
    expect(classifyChildReference({ childOrganizationId: 1, registry: { kind: "direta", organizationId: 1, registration: "demonstrated" }, existsInAnyDomain: true })).toBe("demonstrated_direta");
  });

  it("tipos e mapeamento de domínio de negócio", () => {
    expect(isContractingSubjectKind("direta")).toBe(true);
    expect(isContractingSubjectKind("edital")).toBe(false);
    expect(subjectKindFromSourceDomain("contratacao_direta")).toBe("direta");
    expect(subjectKindFromSourceDomain("processo_licitatorio")).toBe("licitacao");
    expect(subjectKindFromSourceDomain("contrato")).toBeNull();
  });
});

describe("PROMPT 15 — aplicabilidade dos documentos preparatórios (art. 72, I)", () => {
  it("DFD obrigatório quando elaborado no sistema; ETP/TR dependem de decisão humana; nunca vinculante", () => {
    const g = preparatoryDocumentGuidance({ usesDFD: true, existing: new Set() });
    expect(g.map((x) => [x.kind, x.applicability])).toEqual([["dfd", "obrigatorio"], ["etp", "pendente_decisao"], ["tr", "pendente_decisao"]]);
    expect(g.every((x) => x.binding === false)).toBe(true);
  });
  it("sem DFD (decisão registrada na criação) ⇒ não aplicável; minuta existente ⇒ aplicável", () => {
    const g = preparatoryDocumentGuidance({ usesDFD: false, existing: new Set(["etp"] as const) });
    expect(g.map((x) => [x.kind, x.applicability])).toEqual([["dfd", "nao_aplicavel"], ["etp", "aplicavel"], ["tr", "pendente_decisao"]]);
    expect(preparatoryDocumentGuidance({ usesDFD: false, existing: new Set(["dfd"] as const) })[0].applicability).toBe("obrigatorio");
  });
});

describe("PROMPT 15 — fingerprint material do parecer com documentos preparatórios", () => {
  const base: DirectMaterialState = {
    procurementType: "dispensa", legalBasis: "Art. 75, II", object: "Materiais de limpeza",
    contractor: null, price: { status: "pendente", value: null },
  };
  it("sem artefatos preparatórios o fingerprint é BYTE A BYTE o da fórmula anterior", () => {
    const legacy = directMaterialFingerprintSource(base);
    expect(directMaterialFingerprintSource({ ...base, preparatory: { dfd: null, etp: null, tr: null, items: null } })).toBe(legacy);
    expect(legacy).not.toContain("preparatory");
  });
  it("mudança material de DFD/itens altera; ajuste formal (caixa/espaços) não altera", () => {
    const a = directMaterialFingerprintSource({ ...base, preparatory: { dfd: preparatoryContentDigest("Necessidade: 10 itens."), etp: null, tr: null, items: null } });
    expect(directMaterialFingerprintSource({ ...base, preparatory: { dfd: preparatoryContentDigest("  NECESSIDADE:   10 itens"), etp: null, tr: null, items: null } })).toBe(a);
    expect(directMaterialFingerprintSource({ ...base, preparatory: { dfd: preparatoryContentDigest("Necessidade: 12 itens."), etp: null, tr: null, items: null } })).not.toBe(a);
    expect(preparatoryContentDigest("   ")).toBeNull();
    const i1 = contractItemsDigest([{ id: "a", status: "active", fingerprint: "f1", unit: "UN" }, { id: "b", status: "removed", fingerprint: "f2", unit: "UN" }]);
    expect(contractItemsDigest([{ id: "a", status: "active", fingerprint: "f1", unit: "un" }])).toBe(i1);
    expect(contractItemsDigest([{ id: "a", status: "active", fingerprint: "f9", unit: "UN" }])).not.toBe(i1);
    expect(contractItemsDigest([])).toBeNull();
  });
});
