/**
 * RELEASE-READINESS-01 (B) — quando a ação "Emitir documento oficial" pode ser oferecida. Falha fechada no estado transitório: sem o resumo
 * oficial carregado e atual (troca de tela/documento, releitura após invalidação, erro), os bloqueios do servidor não são conhecidos — uma
 * lista vazia nesse momento NÃO significa "sem bloqueio". O servidor revalida tudo na emissão; isto só evita oferecer a ação cedo demais.
 */
export interface EmissionGateInput {
  readonly roleCanEmit: boolean;
  readonly summary: { readonly isSuccess: boolean; readonly isFetching: boolean; readonly hasData: boolean };
  readonly hasReview: boolean;
  readonly promotePending: boolean;
  readonly blockerCount: number;
  readonly hasUnsavedEdits: boolean;
}

export function canOfferEmission(i: EmissionGateInput): boolean {
  const summaryReady = i.summary.isSuccess && i.summary.hasData && !i.summary.isFetching;
  return i.roleCanEmit && summaryReady && i.hasReview && !i.promotePending && i.blockerCount === 0 && !i.hasUnsavedEdits;
}
