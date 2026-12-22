/**
 * DOC-MODELS §3 — um rótulo autoral não é evidência de manifestação da Procuradoria.
 * Nenhum pacote de modelo pode representar aprovação jurídica sem evidência legítima; a candidata 1.0.2 tem estado próprio, pendente.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson, sha256Hex } from "../../domain/canonicalJson";
import { effectiveLegalReviewStatus, legalReviewIssues, type LegalReviewRepresentation } from "../../domain/institutionalTemplates/legalReviewStatus";
import { verifyCandidatePackage, type CandidatePackageLike } from "../../domain/institutionalTemplates/candidatePackage";
import { PUBLICATION_VARIABLES } from "../../domain/institutionalTemplates/publicationSchedule";
import { CANDIDATE_CATALOG_PINS } from "../../services/institutionalTemplates/candidateRegistrationService";
import { BLL_MODEL_KEY, MODEL_PACKAGES, getModelPackage, getModelPackageVersion } from "../../services/institutionalTemplates/modelPackages";

const R1 = getModelPackage(BLL_MODEL_KEY)!;
const R2 = getModelPackageVersion(BLL_MODEL_KEY, "1.0.2-draft")!;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const EXP = {
  modelKey: BLL_MODEL_KEY, sourceLogicalVersion: "1.0.2-draft", sourceSha256: R1.provenance.sourceSha256,
  semanticHash: "33ee30bc76b79fa92dfe7952e5e6fbce1c5e830d8da9227d3333bac68a63c0cd", baselineSemanticHash: "e62297e16e4d3c2e0bbef5d288f1a0e675675c4d741f6b2afe1d5c265431da5d",
  deferredVariables: PUBLICATION_VARIABLES, ...CANDIDATE_CATALOG_PINS[`${BLL_MODEL_KEY}@1.0.2-draft`],
};
const lrFailed = (c: unknown) => verifyCandidatePackage(c as CandidatePackageLike, R1 as unknown as CandidatePackageLike, EXP).filter((x) => !x.ok).map((x) => x.id);

describe("estado de revisão jurídica dos pacotes", () => {
  it("nenhum pacote representa aprovação jurídica efetiva sem evidência", () => {
    for (const p of MODEL_PACKAGES) {
      expect(effectiveLegalReviewStatus(p.legalReview)).toBe("PENDENTE_REVISAO_JURIDICA");
      expect(p.legalReview.inSystemEvidence).toBeNull();
      expect(legalReviewIssues(p.legalReview)).toEqual([]);
      expect(p.legalReview.sourceLogicalVersion).toBe(p.provenance.sourceLogicalVersion);
    }
  });
  it("o rótulo declarado da Revisão 1 fica registrado como NÃO verificado; a fonte diz FROZEN_FOR_LEGAL_REVIEW", () => {
    expect(R1.legalReview.declaredExternalStatus).toMatchObject({ value: "APROVADO_PELA_PROCURADORIA_EXTERNO_AO_SISTEMA", verified: false });
    expect(R1.legalReview.sourceDeclaredStatus?.value).toBe("FROZEN_FOR_LEGAL_REVIEW");
  });
  it("a candidata 1.0.2 tem estado PRÓPRIO, sem alegação de aprovação, e continua candidata (não promovida)", () => {
    expect(R2.candidate).toBe(true);
    expect(R2.legalReview).not.toBe(R1.legalReview);
    expect(R2.legalReview.declaredExternalStatus).toBeNull();
    expect(R2.legalReview.sourceDeclaredStatus?.value).toBe("READY_FOR_LEGAL_REVIEW");
    expect(getModelPackage(BLL_MODEL_KEY)).toBe(R1); // o pacote vigente/registrável continua sendo a Revisão 1
  });
  it("o pacote-fonte congelado da Revisão 1 NÃO foi reescrito (registro histórico preservado)", () => {
    const raw = readFileSync(join(__dirname, "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll/approvedPackage.json"), "utf8");
    expect(JSON.parse(raw).approvedPackage.status).toBe("APROVADO_PELA_PROCURADORIA_EXTERNO_AO_SISTEMA");
    expect(sha256Hex(canonicalJson(R2.approvedPackage as never))).toBe(sha256Hex(canonicalJson(R1.approvedPackage as never)));
  });
  it("aprovação sem evidência, ou rótulo marcado como verificado sem evidência ⇒ fail-closed e problema apontado", () => {
    const bad: LegalReviewRepresentation = { ...R2.legalReview, status: "APROVADO_COM_EVIDENCIA" };
    expect(effectiveLegalReviewStatus(bad)).toBe("PENDENTE_REVISAO_JURIDICA");
    expect(legalReviewIssues(bad)).toContain("APPROVAL_WITHOUT_EVIDENCE");
    const lbl: LegalReviewRepresentation = { ...R1.legalReview, declaredExternalStatus: { value: "X", verified: true } };
    expect(legalReviewIssues(lbl)).toContain("DECLARED_LABEL_MARKED_VERIFIED_WITHOUT_EVIDENCE");
    expect(effectiveLegalReviewStatus(null)).toBe("PENDENTE_REVISAO_JURIDICA");
    const evid: LegalReviewRepresentation = { ...R2.legalReview, status: "APROVADO_COM_EVIDENCIA", inSystemEvidence: { kind: "parecer", reference: "sintético-1", documentSha256: "0".repeat(64) } };
    expect(effectiveLegalReviewStatus(evid)).toBe("APROVADO_COM_EVIDENCIA");
  });
  it("verificação da candidata recusa: estado ausente, reaproveitado da base, de outra versão ou com aprovação sem evidência", () => {
    expect(lrFailed(R2)).toEqual([]);
    const none = clone(R2) as unknown as Record<string, unknown>; delete none.legalReview;
    expect(lrFailed(none)).toContain("LEGAL_REVIEW_OWN_NO_UNEVIDENCED_APPROVAL");
    expect(lrFailed({ ...R2, legalReview: R1.legalReview })).toContain("LEGAL_REVIEW_OWN_NO_UNEVIDENCED_APPROVAL");
    expect(lrFailed({ ...R2, legalReview: { ...R2.legalReview, sourceLogicalVersion: "1.0.1-draft" } })).toContain("LEGAL_REVIEW_OWN_NO_UNEVIDENCED_APPROVAL");
    expect(lrFailed({ ...R2, legalReview: { ...R2.legalReview, status: "APROVADO_COM_EVIDENCIA" } })).toContain("LEGAL_REVIEW_OWN_NO_UNEVIDENCED_APPROVAL");
  });
});
