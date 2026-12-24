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
  /** O resumo oficial e a prévia exibida descrevem o MESMO conteúdo (mesmo hash). */
  readonly summaryMatchesReview: boolean;
  /** Há gravação em curso nesta tela (recomposição, geração, registro de campos, salvamento): o conteúdo exibido pode estar para mudar. */
  readonly writeInFlight: boolean;
}

/** O resumo foi calculado sobre o conteúdo exibido? Sem um dos hashes não há como afirmar: falha fechada. */
export function summaryDescribesReview(summaryHash: string | null | undefined, reviewHash: string | null | undefined): boolean {
  return !!summaryHash && !!reviewHash && summaryHash === reviewHash;
}

/** Chave de mutação do tRPC (`[["router", "procedimento"]]`): a própria emissão tem estado próprio (`promotePending`). */
export function isOtherWrite(mutationKey: readonly unknown[] | undefined): boolean {
  const path = mutationKey?.[0];
  return !(Array.isArray(path) && path[path.length - 1] === "promoteOfficial");
}

export function canOfferEmission(i: EmissionGateInput): boolean {
  const summaryReady = i.summary.isSuccess && i.summary.hasData && !i.summary.isFetching;
  return i.roleCanEmit && summaryReady && i.hasReview && !i.promotePending && i.blockerCount === 0 && !i.hasUnsavedEdits
    && i.summaryMatchesReview && !i.writeInFlight;
}
