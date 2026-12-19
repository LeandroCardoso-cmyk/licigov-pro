/**
 * PROMPT 16 / LICIGOV-MODULAR — regras puras do registro de parecer jurídico externo (sem banco).
 */
import { describe, it, expect } from "vitest";
import {
  assessExternalBinding, evaluateLegalOpinionCompliance, externalLegalEvidence, externalLegalRecordReason, isGenericExternalReference,
  parseExternalLegalEvidence, validateExternalLegalRecordInput, LEGAL_PENDING_GUIDANCE,
} from "../../domain/externalLegalOpinion";
import { DECISION_OUTCOMES, DECISION_SUBJECT_TYPES, validateDecisionRequest } from "../../domain/institutionalDecision";

const base = { outcome: "parecer_externo_referenciado" as const, reference: "Parecer nº 12/2026", authorName: "Procuradoria", actDate: "2026-11-30", hasFile: false };
const binding = { originDomain: "contratacao_direta", version: 3, materialSource: '{"v":3,"object":"x"}' };

describe("PROMPT 16 — parecer externo (domínio)", () => {
  it("referências genéricas não identificam ato; específicas (com número) sim", () => {
    for (const r of ["", "parecer", "S/N", "ver anexo", "Parecer da Procuradoria", "n/a"]) expect(isGenericExternalReference(r), r).toBe(true);
    for (const r of ["Parecer nº 12/2026", "Proc. 123/2026", "Protocolo 9988"]) expect(isGenericExternalReference(r), r).toBe(false);
  });

  it("validação proporcional: só o que o ato exige; anexado exige arquivo; dispensa exige fundamento e cargo", () => {
    expect(validateExternalLegalRecordInput(base)).toEqual({ ok: true });
    expect(validateExternalLegalRecordInput({ ...base, authorRole: undefined })).toEqual({ ok: true }); // cargo não exigido no parecer
    expect(validateExternalLegalRecordInput({ ...base, outcome: "parecer_externo_anexado" })).toMatchObject({ ok: false });
    expect(validateExternalLegalRecordInput({ ...base, hasFile: true })).toMatchObject({ ok: false });
    expect(validateExternalLegalRecordInput({ ...base, actDate: "30/11/2026" })).toMatchObject({ ok: false });
    expect(validateExternalLegalRecordInput({ ...base, outcome: "analise_dispensada", notes: "curto", authorRole: "Secretário" })).toMatchObject({ ok: false });
    expect(validateExternalLegalRecordInput({ ...base, outcome: "analise_dispensada", notes: "Fundamento suficiente da dispensa.", authorRole: "" })).toMatchObject({ ok: false });
    expect(validateExternalLegalRecordInput({ ...base, outcome: "analise_dispensada", notes: "Fundamento suficiente da dispensa.", authorRole: "Secretário" })).toEqual({ ok: true });
  });

  it("evidências: origem externa, sem hash fictício na referência, nunca verificado/assinado", () => {
    const ref = externalLegalEvidence({ outcome: "parecer_externo_referenciado", conclusion: null, binding });
    expect(ref).toEqual(expect.arrayContaining(["origin:external", "content:not_verified", "conclusion:nao_informada", "correspondence:declared_by_recorder"]));
    expect(ref.some((e) => e.startsWith("file-sha256:"))).toBe(false);
    const v = parseExternalLegalEvidence("parecer_externo_referenciado", ref)!;
    expect(v).toMatchObject({ file: null, contentVerified: false, signatureVerified: false, conclusion: "nao_informada" });
    // Sem `origin:external` não é registro externo.
    expect(parseExternalLegalEvidence("parecer_externo_referenciado", ref.filter((e) => e !== "origin:external"))).toBeNull();
    expect(externalLegalRecordReason({ ...base, conclusion: "favoravel" })).toMatch(/conclusão informada: favorável/);
  });

  it("correspondência: mesma fonte ⇒ corresponde; alteração ⇒ divergente; versão desconhecida ⇒ não verificável", () => {
    const v = parseExternalLegalEvidence("parecer_externo_referenciado", externalLegalEvidence({ outcome: "parecer_externo_referenciado", conclusion: null, binding }))!;
    expect(assessExternalBinding(v, "contratacao_direta", new Map([[3, binding.materialSource]]))).toBe("corresponde");
    expect(assessExternalBinding(v, "contratacao_direta", new Map([[3, '{"v":3,"object":"y"}']]))).toBe("divergente");
    expect(assessExternalBinding(v, "contratacao_direta", new Map([[2, binding.materialSource]]))).toBe("nao_verificavel");
    expect(assessExternalBinding(v, "contratos", new Map([[3, binding.materialSource]]))).toBe("divergente"); // outro domínio não serve
  });

  it("atendimento: licença não é entrada; pendente orienta sem pressão comercial; divergente não satisfaz", () => {
    const v = parseExternalLegalEvidence("parecer_externo_anexado", externalLegalEvidence({ outcome: "parecer_externo_anexado", conclusion: "favoravel", binding, file: { sha256: "a".repeat(64), key: "contratacao_direta/ws/1-p.pdf", name: "p.pdf" } }))!;
    expect(evaluateLegalOpinionCompliance({ required: false, internalSatisfied: false, external: null })).toMatchObject({ satisfied: true, path: "nao_exigido" });
    const pending = evaluateLegalOpinionCompliance({ required: true, internalSatisfied: false, external: null });
    expect(pending).toMatchObject({ satisfied: false, path: "pendente", message: LEGAL_PENDING_GUIDANCE });
    expect(pending.message).not.toMatch(/contrat(e|ar) o m[óo]dulo/i);
    expect(evaluateLegalOpinionCompliance({ required: true, internalSatisfied: true, external: null })).toMatchObject({ satisfied: true, path: "parecer_interno" });
    expect(evaluateLegalOpinionCompliance({ required: true, internalSatisfied: false, external: { id: "idc_1", view: v, correspondence: "corresponde" } }))
      .toMatchObject({ satisfied: true, path: "parecer_externo_anexado", externalRecordId: "idc_1" });
    expect(evaluateLegalOpinionCompliance({ required: true, internalSatisfied: false, external: { id: "idc_1", view: v, correspondence: "divergente" } }))
      .toMatchObject({ satisfied: false, path: "pendente", externalRecordId: null });
  });

  it("ledger: novo tipo/assuntos registrados; autor externo nunca é outra identidade do sistema", () => {
    expect(DECISION_OUTCOMES.legal_opinion_record).toEqual(["parecer_externo_anexado", "parecer_externo_referenciado", "analise_dispensada"]);
    expect(DECISION_SUBJECT_TYPES).toEqual(expect.arrayContaining(["direct_procurement.legal_opinion", "contract_addendum.legal_opinion"]));
    const req = {
      organizationId: 99, subjectType: "direct_procurement.legal_opinion" as const, subjectId: "ws1", decisionType: "legal_opinion_record" as const,
      outcome: "parecer_externo_referenciado", decidedByName: "Procuradoria", decidedByRole: "não informado no documento externo", decidedByUserId: 5,
      decidedAt: "2026-11-30", basisReference: "Parecer nº 12/2026", reason: "Parecer jurídico externo registrado.", evidence: [], recordedByUserId: 7,
      expectedRevision: 0, idempotencyKey: "k-12345678", correlationId: "c",
    };
    expect(validateDecisionRequest(req)).toMatchObject({ ok: false, code: "DECISION_AUTHORITY_NOT_ACTOR" });
    expect(validateDecisionRequest({ ...req, decidedByUserId: null })).toEqual({ ok: true });
  });
});
