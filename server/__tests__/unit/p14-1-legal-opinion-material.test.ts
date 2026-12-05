/** PROMPT 14.1 / Frente C — fingerprint material e correspondência do parecer (funções puras). */
import { describe, expect, it } from "vitest";
import {
  assessMaterialCorrespondence, directMaterialFingerprintSource, EVIDENCE_SNAPSHOT_PREFIX, MATERIAL_FP_DOCUMENT_ID, MATERIAL_FP_VERSION,
  type DirectMaterialState,
} from "../../domain/directLegalOpinionTracking";
import { documentReferenceSnapshot } from "../../domain/documentReference";

const base: DirectMaterialState = {
  procurementType: "dispensa", legalBasis: "Art. 75, II", object: "Aquisição de material de expediente",
  contractor: { name: "Fornecedor A", document: "11.222.333/0001-81", selectedProposalId: null },
  price: { status: "declarada", value: 1234.5 },
};
const fp = (m: Partial<DirectMaterialState>) => directMaterialFingerprintSource({ ...base, ...m });
const D = "contratacao_direta";
const refsFor = (source: string, evidence: Record<string, string | null> = {}) => [
  { documentId: MATERIAL_FP_DOCUMENT_ID, version: MATERIAL_FP_VERSION, snapshot: documentReferenceSnapshot(D, MATERIAL_FP_DOCUMENT_ID, MATERIAL_FP_VERSION, source) },
  ...Object.entries(evidence).map(([id, h]) => ({ documentId: id, version: 1, snapshot: documentReferenceSnapshot(D, id, 1, h === null ? undefined : `${EVIDENCE_SNAPSHOT_PREFIX}${h}`) })),
];

describe("fingerprint material", () => {
  it("formal (caixa, acentos, espaços, pontuação final, máscara do CNPJ) não altera", () => {
    expect(fp({ legalBasis: "  art. 75,   ii. " })).toBe(fp({}));
    expect(fp({ object: "AQUISICAO DE MATERIAL DE EXPEDIENTE" })).toBe(fp({}));
    expect(fp({ contractor: { name: "fornecedor  a", document: "11222333000181", selectedProposalId: null } })).toBe(fp({}));
  });
  it("material (fundamento, objeto, contratado, valor — qualquer centavo —, situação do preço, modalidade) altera", () => {
    for (const m of [
      { legalBasis: "Art. 75, VIII" }, { object: "Aquisição de mobiliário" }, { procurementType: "inexigibilidade" },
      { contractor: { name: "Fornecedor B", document: "11.444.777/0001-61", selectedProposalId: null } }, { contractor: null },
      { price: { status: "declarada", value: 1234.51 } }, { price: { status: "suspensa", value: null } },
    ] as Array<Partial<DirectMaterialState>>) expect(fp(m)).not.toBe(fp({}));
  });
});

describe("correspondência do parecer", () => {
  const ev = new Map<string, string | null>([["doc1", "a".repeat(64)]]);
  it("corresponde ⇒ matches; sem vínculo ⇒ no_material_link (nada fabricado)", () => {
    expect(assessMaterialCorrespondence({ references: refsFor(fp({}), { doc1: "a".repeat(64) }), originDomain: D, currentMaterialSource: fp({}), currentEvidence: ev })).toEqual({ kind: "matches" });
    expect(assessMaterialCorrespondence({ references: [], originDomain: D, currentMaterialSource: fp({}), currentEvidence: ev })).toEqual({ kind: "no_material_link" });
  });
  it("estado material ou evidência divergentes ⇒ diverges com causa", () => {
    expect(assessMaterialCorrespondence({ references: refsFor(fp({})), originDomain: D, currentMaterialSource: fp({ legalBasis: "Art. 75, VIII" }), currentEvidence: ev }))
      .toMatchObject({ kind: "diverges", reasons: [expect.stringMatching(/fundamento legal/)] });
    expect(assessMaterialCorrespondence({ references: refsFor(fp({}), { doc1: "a".repeat(64) }), originDomain: D, currentMaterialSource: fp({}), currentEvidence: new Map([["doc1", "c".repeat(64)]]) }))
      .toMatchObject({ kind: "diverges", reasons: [expect.stringMatching(/evidência/)] });
    expect(assessMaterialCorrespondence({ references: refsFor(fp({}), { doc1: "a".repeat(64) }), originDomain: D, currentMaterialSource: fp({}), currentEvidence: new Map() }))
      .toMatchObject({ kind: "diverges" });
  });
  it("referência de evidência sem hash (pedido antigo / informada pelo solicitante) não é comparada", () => {
    expect(assessMaterialCorrespondence({ references: refsFor(fp({}), { docX: null }), originDomain: D, currentMaterialSource: fp({}), currentEvidence: new Map() })).toEqual({ kind: "matches" });
  });
});
