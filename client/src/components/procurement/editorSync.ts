/**
 * RELEASE-READINESS-01 (A) — sincronização do editor de minuta com a versão PERSISTIDA.
 *
 * O editor nasce de uma versão exata (hash + texto = "base"). Quando a versão persistida muda (recomposição pelo modelo, reconciliação,
 * gravação concorrente), a regra é única para DFD, ETP, TR e Edital:
 *  - sem alteração local (texto = base): o editor passa a mostrar a nova versão, sem reload e sem "edição não salva" fantasma;
 *  - com alteração local: o texto local é preservado, a situação é sinalizada (`stale`) e nada é gravado sobre a nova versão
 *    (o salvar envia o hash da BASE ⇒ o servidor recusa por CAS; a tela oferece carregar a versão atual).
 *  - após o PRÓPRIO salvar, a tela marca o texto gravado como conteúdo da base (`savedBase`); a releitura traz o mesmo texto com hash
 *    novo ⇒ `rebase` (nunca um aviso falso de versão obsoleta).
 */
/** Base pendente após um salvar bem-sucedido: o texto gravado vira o conteúdo da base; o hash novo chega na releitura (`rebase`). */
export function savedBase(base: EditorBase | null, savedText: string): EditorBase | null {
  return base ? { hash: base.hash, content: savedText } : base;
}
export interface EditorBase { readonly hash: string; readonly content: string }
export type EditorSyncAction =
  | { readonly kind: "load"; readonly base: EditorBase }
  | { readonly kind: "keep" }
  /** A versão persistida nova tem o MESMO texto da base (ex.: o próprio salvar): adota o hash novo e mantém o texto local em edição. */
  | { readonly kind: "rebase"; readonly base: EditorBase }
  | { readonly kind: "stale" };

export function editorSyncAction(base: EditorBase | null, incoming: EditorBase, local: string): EditorSyncAction {
  if (!base) return { kind: "load", base: incoming };
  if (base.hash === incoming.hash) return { kind: "keep" };
  // O texto persistido é o da base (o próprio salvar acabou de gravá-lo): só o hash muda; edições feitas depois continuam no editor.
  if (incoming.content === base.content) return { kind: "rebase", base: incoming };
  // Sem alteração local, ou o texto local já É a versão nova: adota a nova base, nada se perde.
  if (local === base.content || local === incoming.content) return { kind: "load", base: incoming };
  return { kind: "stale" };
}
