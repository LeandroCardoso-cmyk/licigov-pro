/**
 * RELEASE-READINESS-01 (A) — sincronização do editor de minuta com a versão PERSISTIDA.
 *
 * O editor nasce de uma versão exata (hash + texto = "base"). Quando a versão persistida muda (recomposição pelo modelo, reconciliação,
 * gravação concorrente), a regra é única para DFD, ETP, TR e Edital:
 *  - sem alteração local (texto = base): o editor passa a mostrar a nova versão, sem reload e sem "edição não salva" fantasma;
 *  - com alteração local: o texto local é preservado, a situação é sinalizada (`stale`) e nada é gravado sobre a nova versão
 *    (o salvar envia o hash da BASE ⇒ o servidor recusa por CAS; a tela oferece carregar a versão atual).
 */
export interface EditorBase { readonly hash: string; readonly content: string }
export type EditorSyncAction =
  | { readonly kind: "load"; readonly base: EditorBase }
  | { readonly kind: "keep" }
  | { readonly kind: "stale" };

export function editorSyncAction(base: EditorBase | null, incoming: EditorBase, local: string): EditorSyncAction {
  if (!base) return { kind: "load", base: incoming };
  if (base.hash === incoming.hash) return { kind: "keep" };
  if (local === base.content) return { kind: "load", base: incoming };
  return { kind: "stale" };
}
