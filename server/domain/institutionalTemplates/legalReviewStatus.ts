/**
 * Representação do ESTADO DE REVISÃO JURÍDICA de um pacote de modelo (Domain Layer, puro).
 *
 * Regra (DOC-MODELS §3): um rótulo autoral ("aprovado pela Procuradoria") NÃO é evidência de manifestação jurídica.
 * Só há aprovação quando existe evidência legítima registrada (`inSystemEvidence` com referência verificável);
 * sem ela, o estado efetivo é sempre `PENDENTE_REVISAO_JURIDICA`, qualquer que seja o rótulo declarado.
 */

export type LegalReviewStatus = "PENDENTE_REVISAO_JURIDICA" | "APROVADO_COM_EVIDENCIA";

export interface LegalReviewEvidence {
  /** Tipo do ato: parecer, despacho, ata… (registrado por pessoa real; nunca pelo agente). */
  readonly kind: string;
  /** Referência verificável do ato (número/processo) e SHA-256 do documento comprobatório. */
  readonly reference: string;
  readonly documentSha256: string;
}

export interface LegalReviewRepresentation {
  readonly schema: "legal-review/1";
  readonly modelKey: string;
  readonly sourceLogicalVersion: string;
  readonly status: LegalReviewStatus;
  readonly inSystemEvidence: LegalReviewEvidence | null;
  readonly declaredExternalStatus: { readonly value: string; readonly verified: boolean } | null;
  readonly sourceDeclaredStatus: { readonly value: string; readonly evidence: string } | null;
}

const SHA256 = /^[0-9a-f]{64}$/;

export function hasLegitimateEvidence(ev: LegalReviewEvidence | null | undefined): ev is LegalReviewEvidence {
  return !!ev && typeof ev.kind === "string" && ev.kind.trim().length > 0 && typeof ev.reference === "string" && ev.reference.trim().length > 0
    && typeof ev.documentSha256 === "string" && SHA256.test(ev.documentSha256);
}

/** Estado EFETIVO: aprovação só com evidência legítima; qualquer outra combinação é revisão pendente (fail-closed). */
export function effectiveLegalReviewStatus(rep: LegalReviewRepresentation | null | undefined): LegalReviewStatus {
  if (!rep) return "PENDENTE_REVISAO_JURIDICA";
  return rep.status === "APROVADO_COM_EVIDENCIA" && hasLegitimateEvidence(rep.inSystemEvidence) ? "APROVADO_COM_EVIDENCIA" : "PENDENTE_REVISAO_JURIDICA";
}

/** Problemas de coerência: alegar aprovação sem evidência, ou tratar rótulo declarado como verificado sem evidência. */
export function legalReviewIssues(rep: LegalReviewRepresentation): readonly string[] {
  const issues: string[] = [];
  if (rep.status === "APROVADO_COM_EVIDENCIA" && !hasLegitimateEvidence(rep.inSystemEvidence)) issues.push("APPROVAL_WITHOUT_EVIDENCE");
  if (rep.declaredExternalStatus?.verified === true && !hasLegitimateEvidence(rep.inSystemEvidence)) issues.push("DECLARED_LABEL_MARKED_VERIFIED_WITHOUT_EVIDENCE");
  return issues;
}
