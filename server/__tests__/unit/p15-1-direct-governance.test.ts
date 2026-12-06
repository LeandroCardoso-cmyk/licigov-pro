/**
 * PROMPT 15.1 — regras PURAS: estado da instrução derivado do ledger (Frentes C/D/F), fingerprint material versionado
 * (Frente A) e validação positiva da identidade do sujeito (Frente H). Sem banco.
 */
import { describe, it, expect } from "vitest";
import {
  directInstructionState, protectedWriteMessage, reopenedRatificationIdOf, REOPENED_RATIFICATION_EVIDENCE_PREFIX,
  type DirectInstructionFacts,
} from "../../domain/directInstructionGovernance";
import {
  assessMaterialCorrespondence, contractItemsDigest, contractItemsDigestV2, directMaterialFingerprintSource, MATERIAL_FP_DOCUMENT_ID,
  MATERIAL_FP_V1_LIMITATION, MATERIAL_FP_V2_LIMITATION, type DirectMaterialState,
} from "../../domain/directLegalOpinionTracking";
import { documentReferenceSnapshot } from "../../domain/documentReference";
import { businessDomainOfKind, classifyChildReference, registrationAdmits } from "../../domain/contractingSubject";

const base: DirectInstructionFacts = { ratification: null, reopening: null, publicationCount: 0, registeredContractCount: 0 };
const rat = (id: string, outcome = "ratificado", revision = 1) => ({ id, outcome, revision });
const reo = (ratId: string, revision = 1) => ({ id: `r-${ratId}`, outcome: "reaberta", revision, evidence: [`${REOPENED_RATIFICATION_EVIDENCE_PREFIX}${ratId}`] });

describe("PROMPT 15.1 — estado da instrução (derivado de atos registrados)", () => {
  it("sem decisão ⇒ em elaboração (editável)", () => {
    expect(directInstructionState(base)).toMatchObject({ state: "em_elaboracao", materialEditable: true, reopenable: false, ratificationApplies: false });
  });
  it("'não ratificado' não protege (instrução segue editável)", () => {
    expect(directInstructionState({ ...base, ratification: rat("a", "nao_ratificado") })).toMatchObject({ state: "em_elaboracao", materialEditable: true });
  });
  it("ratificado ⇒ protegida e reabrível", () => {
    expect(directInstructionState({ ...base, ratification: rat("a") })).toMatchObject({ state: "protegida", materialEditable: false, reopenable: true, ratificationApplies: true });
  });
  it("reabertura da ratificação CORRENTE ⇒ reaberta (ratificação não se aplica)", () => {
    expect(directInstructionState({ ...base, ratification: rat("a"), reopening: reo("a") })).toMatchObject({ state: "reaberta", materialEditable: true, ratificationApplies: false, reopenedRatificationId: "a" });
  });
  it("nova ratificação depois da reabertura ⇒ protegida de novo (a reabertura antiga referencia outra decisão)", () => {
    expect(directInstructionState({ ...base, ratification: rat("b", "ratificado", 2), reopening: reo("a") })).toMatchObject({ state: "protegida", ratificationApplies: true });
  });
  it("reabertura sem referência válida não reabre nada", () => {
    const bad = { id: "x", outcome: "reaberta", revision: 1, evidence: ["ratification:"] };
    expect(directInstructionState({ ...base, ratification: rat("a"), reopening: bad })).toMatchObject({ state: "protegida" });
    expect(reopenedRatificationIdOf(["outra:coisa"])).toBeNull();
  });
  it("publicação ou contrato registrado ⇒ histórica (nem edição nem reabertura), inclusive sem ratificação", () => {
    for (const f of [{ ...base, publicationCount: 1 }, { ...base, registeredContractCount: 1 }, { ...base, ratification: rat("a"), reopening: reo("a"), publicationCount: 2 }]) {
      expect(directInstructionState(f)).toMatchObject({ state: "historica", materialEditable: false, reopenable: false });
    }
  });
  it("mensagem de recusa nomeia a operação, o caminho legítimo e o código", () => {
    const m = protectedWriteMessage(directInstructionState({ ...base, ratification: rat("a") }), "Inclusão de item");
    expect(m).toMatch(/^Inclusão de item recusada: .*reabertura.*DIRECT_INSTRUCTION_PROTECTED/);
    expect(protectedWriteMessage(directInstructionState({ ...base, publicationCount: 1 }), "X")).toMatch(/DIRECT_INSTRUCTION_HISTORICAL/);
  });
});

describe("PROMPT 15.1 / Frente A — fingerprint material versionado", () => {
  const items = [
    { id: "i1", status: "active", fingerprint: "fp1", unit: "UN", lotId: null, plannedQuantity: "10" },
    { id: "i2", status: "active", fingerprint: "fp2", unit: "Caixa", lotId: "l1", plannedQuantity: 5 },
    { id: "i3", status: "withdrawn", fingerprint: "fp3", unit: "UN", lotId: null, plannedQuantity: 1 },
  ];
  it("v2: quantidade e lote são materiais; ordem, item retirado e representação numérica não", () => {
    const d = contractItemsDigestV2(items);
    expect(contractItemsDigestV2([...items].reverse())).toBe(d);
    expect(contractItemsDigestV2(items.map((i) => (i.id === "i1" ? { ...i, plannedQuantity: "10.0" } : i)))).toBe(d);
    expect(contractItemsDigestV2(items.map((i) => (i.id === "i3" ? { ...i, plannedQuantity: 99 } : i)))).toBe(d);
    expect(contractItemsDigestV2(items.map((i) => (i.id === "i1" ? { ...i, plannedQuantity: "11" } : i)))).not.toBe(d);
    expect(contractItemsDigestV2(items.map((i) => (i.id === "i1" ? { ...i, lotId: "l1" } : i)))).not.toBe(d);
    expect(contractItemsDigestV2(items.map((i) => (i.id === "i1" ? { ...i, plannedQuantity: null } : i)))).not.toBe(d);
  });
  it("v1 (legado) ignora quantidade — por isso a correspondência v1 declara a limitação", () => {
    expect(contractItemsDigest(items)).toBe(contractItemsDigest(items.map((i) => ({ ...i, plannedQuantity: 999 }))));
  });

  const m: DirectMaterialState = {
    procurementType: "dispensa", legalBasis: "Art. 75, II", object: "Materiais de limpeza",
    contractor: { name: "Fornecedor", document: "11.222.333/0001-81", selectedProposalId: null }, price: { status: "ok", value: 100 },
  };
  const ref = (version: number, source: string) => ({ documentId: MATERIAL_FP_DOCUMENT_ID, version, snapshot: documentReferenceSnapshot("contratacao_direta", MATERIAL_FP_DOCUMENT_ID, version, source) });
  const v1 = directMaterialFingerprintSource(m, 1);
  const v2 = directMaterialFingerprintSource({ ...m, preparatory: { dfd: null, etp: null, tr: null, items: "d2" } }, 2);
  const byVersion = new Map([[1, v1], [2, v2]]);

  it("pedido v1 é comparado pela fórmula v1 (sem reinterpretação) e informa a limitação", () => {
    expect(assessMaterialCorrespondence({ references: [ref(1, v1)], originDomain: "contratacao_direta", currentMaterialSource: v2, currentMaterialSourceByVersion: byVersion, currentEvidence: new Map() }))
      .toEqual({ kind: "matches", limitations: [MATERIAL_FP_V1_LIMITATION, MATERIAL_FP_V2_LIMITATION] });
  });
  it("pedido v2 compara v2; divergência material ⇒ diverges", () => {
    // PROMPT 15.2 — v2 deixou de ser a corrente: corresponde, declarando que o valor da proposta não integrava o vínculo.
    expect(assessMaterialCorrespondence({ references: [ref(2, v2)], originDomain: "contratacao_direta", currentMaterialSource: v2, currentMaterialSourceByVersion: byVersion, currentEvidence: new Map() }))
      .toEqual({ kind: "matches", limitations: [MATERIAL_FP_V2_LIMITATION] });
    const changed = new Map([[1, v1], [2, directMaterialFingerprintSource({ ...m, preparatory: { dfd: null, etp: null, tr: null, items: "OUTRO" } }, 2)]]);
    expect(assessMaterialCorrespondence({ references: [ref(2, v2)], originDomain: "contratacao_direta", currentMaterialSource: v2, currentMaterialSourceByVersion: changed, currentEvidence: new Map() }).kind).toBe("diverges");
  });
  it("versão de fórmula desconhecida nunca 'corresponde' por presunção", () => {
    expect(assessMaterialCorrespondence({ references: [ref(9, v2)], originDomain: "contratacao_direta", currentMaterialSource: v2, currentMaterialSourceByVersion: byVersion, currentEvidence: new Map() })).toEqual({ kind: "no_material_link" });
  });
});

describe("PROMPT 15.1 / Frente H — validação positiva da identidade do sujeito", () => {
  it("só 'created'/'demonstrated' com tipo e órgão válidos admitem", () => {
    expect(registrationAdmits("created", "direta", 7)).toBe(true);
    expect(registrationAdmits("demonstrated", "licitacao", 7)).toBe(true);
    for (const [reg, kind, org] of [["ambiguous", "direta", 7], ["conflicting", "direta", 7], ["valor_desconhecido", "direta", 7], ["created", "outro", 7], ["created", null, 7], ["created", "direta", null]] as const) {
      expect(registrationAdmits(reg, kind, org)).toBe(false);
    }
  });
  it("referência filha com registro fora do contrato ⇒ conflicting (nunca demonstrada)", () => {
    expect(classifyChildReference({ childOrganizationId: 7, registry: { kind: "direta", organizationId: 7, registration: "valor_desconhecido" as never }, existsInAnyDomain: true })).toBe("conflicting");
  });
  it("domínio de negócio sem fallback: cada tipo mapeia ao seu domínio", () => {
    expect(businessDomainOfKind("direta")).toBe("contratacao_direta");
    expect(businessDomainOfKind("licitacao")).toBe("processo_licitatorio");
  });
});
