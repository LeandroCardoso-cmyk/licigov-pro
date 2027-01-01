/** Regras puras de exibição do Parecer Jurídico. O servidor continua sendo a autoridade: aqui só se evita oferecer o que ele recusa. */

const OPINION_FIELDS = ["report", "foundation", "conclusion", "conclusionType"] as const;
type OpinionFields = { readonly [K in (typeof OPINION_FIELDS)[number]]?: string | null };

/** O texto na tela difere do salvo? Inclui campo apagado (que o salvamento descarta, mas a pessoa já não vê). Sem parecer salvo ⇒ nada a comparar. */
export function hasUnsavedOpinionChanges(saved: OpinionFields | null, current: OpinionFields): boolean {
  return saved !== null && OPINION_FIELDS.some((k) => (current[k] ?? "") !== (saved[k] ?? ""));
}

/**
 * Pendências da Caixa = o que ainda precisa ser recebido. Sai da lista o pedido cujo trabalho já é de outro procurador ou já foi recebido por
 * completo; recebimento interrompido no meio (INBOX/RECEIVED do próprio usuário) continua com "Receber", que o servidor retoma.
 */
export function pendingInboxRequests<R extends { id: string }>(
  requests: readonly R[], workspaces: ReadonlyArray<{ requestId: string; assignedLawyer: number | null; currentStage: string }>, userId: number | undefined,
): R[] {
  const taken = new Set(workspaces
    .filter((w) => w.assignedLawyer !== null && (w.assignedLawyer !== userId || (w.currentStage !== "INBOX" && w.currentStage !== "RECEIVED")))
    .map((w) => w.requestId));
  return requests.filter((r) => !taken.has(r.id));
}
