/**
 * CONTRACTUAL-READINESS-01 (Frente D) — decisão de APRESENTAÇÃO da adoção da minuta composta do aditivo (pura, testável).
 * O servidor é a autoridade (RBAC, membership, pin exato, revalidação STRICT, idempotência): aqui só se decide o que mostrar e quando o
 * botão faz sentido. Nenhuma pendência informativa vira impedimento: só a revalidação BLOQUEADA impede a adoção (elaborar, ver e exportar
 * a minuta continuam livres).
 */
export interface ComposedTermViewLike {
  readonly formalized: boolean;
  readonly draft: { readonly id: string; readonly contentHash: string; readonly templateRevisionId: string | null } | null;
  readonly review: {
    readonly status: "PASSED" | "BLOCKED"; readonly issues: readonly { readonly code: string; readonly message: string }[]; readonly unresolvedMarkers: number;
    /** ADOPTION-FAST-01 — trechos de IA do modelo (mesma visão do Edital); ausente em respostas anteriores. */
    readonly slots?: readonly { readonly slotKey: string; readonly state: "PENDING" | "RESOLVED" | "STALE" }[];
  } | null;
  readonly currentTerm: { readonly version: number; readonly adoptedFromCurrentDraft: boolean } | null;
}

export type AdoptionState =
  | { readonly kind: "NO_DRAFT"; readonly message: string }
  | { readonly kind: "FORMALIZED"; readonly message: string }
  | { readonly kind: "ALREADY_CURRENT"; readonly message: string }
  | { readonly kind: "BLOCKED"; readonly message: string; readonly issues: readonly string[] }
  | { readonly kind: "NOT_ALLOWED"; readonly message: string }
  | { readonly kind: "READY"; readonly message: string };

/** Hash abreviado para conferência visual (o pin enviado é SEMPRE o hash completo). */
export const shortHash = (h: string): string => h.slice(0, 12);

/** INTEGRATION-FINAL-02 — o mesmo estado serve ao aditivo (padrão), à minuta do contrato e ao termo de extinção. */
export type AdoptableInstrument = "aditivo" | "apostilamento" | "contrato" | "rescisao";
const CLOSED_MESSAGE: Readonly<Record<AdoptableInstrument, string>> = {
  aditivo: "Aditivo formalizado: o termo não recebe nova versão.",
  apostilamento: "Apostilamento formalizado: o termo não recebe nova versão.",
  contrato: "O contrato já não está em minuta: a minuta não recebe nova versão.",
  rescisao: "O contrato não admite o termo de extinção na situação atual.",
};
const NO_DRAFT_MESSAGE: Readonly<Record<AdoptableInstrument, string>> = {
  aditivo: "Nenhuma minuta composta por modelo para este aditivo.",
  apostilamento: "Nenhuma minuta composta por modelo para este apostilamento.",
  contrato: "Nenhuma minuta composta por modelo para este contrato.",
  rescisao: "Nenhum termo de extinção composto por modelo para este contrato.",
};

export function adoptionState(view: ComposedTermViewLike, canManage: boolean, instrument: AdoptableInstrument = "aditivo"): AdoptionState {
  if (view.formalized) return { kind: "FORMALIZED", message: CLOSED_MESSAGE[instrument] };
  if (!view.draft) return { kind: "NO_DRAFT", message: NO_DRAFT_MESSAGE[instrument] };
  if (view.currentTerm?.adoptedFromCurrentDraft) {
    return { kind: "ALREADY_CURRENT", message: `A versão vigente do termo (v${view.currentTerm.version}) já é esta minuta.` };
  }
  // Marcador [REVISAR]/pendente: a emissão STRICT o recusa — impeditivo REAL da adoção (elaborar, ver e exportar continuam livres).
  if (!view.review || view.review.status === "BLOCKED" || view.review.unresolvedMarkers > 0) {
    const openSlots = (view.review?.slots ?? []).filter((x) => x.state !== "RESOLVED").length;
    return {
      kind: "BLOCKED",
      message: openSlots > 0
        ? `Há ${openSlots} trecho(s) do modelo sem redação humana: registre a redação abaixo para liberar a adoção (a minuta já pode ser conferida e exportada).`
        : "Pendências impedem a adoção desta minuta (revalidação da emissão).",
      issues: [
        ...(view.review && view.review.unresolvedMarkers > 0 ? [`UNRESOLVED_MARKERS: ${view.review.unresolvedMarkers} marcador(es) pendente(s) na minuta`] : []),
        ...(view.review?.issues ?? []).map((i) => `${i.code}: ${i.message}`),
      ].slice(0, 8),
    };
  }
  if (!canManage) return { kind: "NOT_ALLOWED", message: "A adoção é registrada por gestor(a) do órgão." };
  return { kind: "READY", message: "Pronta para adoção." };
}
