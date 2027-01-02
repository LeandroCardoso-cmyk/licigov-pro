import { useSubjectScope } from "./contractingSubjectScope";
import { useEffect, useRef, useState } from "react";
import { useProcessPermissions } from "@/_core/hooks/useProcessPermissions";
import { trpc } from "../../lib/trpc";
import { useIdempotencyKey } from "@/hooks/useIdempotencyKey";
import { shouldRotateSaveKeyOnError } from "./saveKeyPolicy";
import DocumentMarkdownView from "../documents/DocumentMarkdownView";
import { hasInternalMarkers } from "@shared/documentMarkers";
import { editorSyncAction, savedBase, type EditorBase } from "./editorSync";

/**
 * C.4B.3B — Edição HUMANA governada do rascunho canônico (ETP/TR/Edital).
 *
 * Superfície de edição mínima e controlada (textarea; sem rich editor). Carrega o conteúdo persistido
 * (reload-safe, via reviewableDraft) e envia a alteração governada com o `expectedContentHash` do
 * snapshot carregado — concorrência otimista revalidada no backend sob lock. NÃO emite/aprova: apenas
 * atualiza o working draft; a emissão governada (C.4B.1) e a SoD (C.4B.3A) seguem intactas.
 *
 * SUCCESS: rotaciona a key, invalida reviewableDraft+officialSummary, re-sincroniza com o snapshot.
 * CONFLICT: rotaciona a key, invalida/refetch, substitui o editor pelo conteúdo canônico recarregado.
 * Erro transitório/INTERNAL/network: MANTÉM a key e o conteúdo local (retry seguro/idempotente).
 */
export type DraftEditorProps = {
  processId: string;
  kind: "etp" | "tr" | "projeto_basico" | "edital";
  /** Conteúdo + hash do snapshot persistido (reviewableDraft) — par inseparável. */
  content: string;
  contentHash: string;
  /** R9 / SEM-057 — avisa a workspace quando há edição NÃO salva (a emissão fica bloqueada até salvar). */
  onDirtyChange?: (dirty: boolean) => void;
};

export default function DraftEditor({ processId, kind, content, contentHash, onDirtyChange }: DraftEditorProps) {
  const sx = useSubjectScope();
  const utils = trpc.useUtils();
  // PROMPT 11 / Frente E — Visualizador só visualiza (o backend recusa saveReviewableDraft abaixo de operator).
  const { canAuthor } = useProcessPermissions();
  const { key: saveKey, rotate: rotateSaveKey } = useIdempotencyKey();
  const [text, setText] = useState(content);
  const [conflict, setConflict] = useState(false);
  // M8 — visualização formatada (leitura) separada do texto técnico (edição); começa na visualização.
  const [mode, setMode] = useState<"view" | "edit">("view");
  // RELEASE-READINESS-01 (A) — sincroniza com o snapshot persistido quando o HASH muda: sem alteração local mostra a nova versão;
  // com alteração local preserva o texto e sinaliza (nunca apaga em silêncio). `forceReload` = recarga explícita após CONFLICT.
  const [base, setBase] = useState<EditorBase | null>(null);
  const forceReload = useRef(false);

  useEffect(() => {
    const incoming = { hash: contentHash, content };
    const action = forceReload.current ? { kind: "load" as const, base: incoming } : editorSyncAction(base, incoming, text);
    if (action.kind === "load") {
      setText(action.base.content);
      setBase(action.base);
      forceReload.current = false;
      setConflict(false);
    } else if (action.kind === "rebase") setBase(action.base);
  }, [content, contentHash]);
  const stale = !!base && base.hash !== contentHash;
  const loadCurrentVersion = () => { setText(content); setBase({ hash: contentHash, content }); setConflict(false); };

  const invalidate = () => {
    utils.procurementProcess.reviewableDraft.invalidate({ processId, kind });
    utils.procurementProcess.officialSummary.invalidate({ processId, kind });
    utils.procurementProcess.boundTemplateComposition.invalidate();   // hash da minuta usado ao recompor pelo modelo
  };

  const save = trpc.procurementProcess.saveReviewableDraft.useMutation({
    onSuccess: (_r, vars) => { setBase((b) => savedBase(b, vars.content)); setConflict(false); rotateSaveKey(); invalidate(); },
    onError: (e) => {
      // Política única (saveKeyPolicy): rotaciona só em CONFLICT; erro transitório mantém a key.
      if (shouldRotateSaveKeyOnError(e.data?.code)) rotateSaveKey();
      if (e.data?.code === "CONFLICT") {
        setConflict(true);
        forceReload.current = true; // força re-sincronizar o editor com o conteúdo canônico recarregado
        invalidate();
      }
    },
  });

  const dirty = text !== (base?.content ?? content);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  return (
    <div>
      {stale && !conflict && (
        <div role="alert" data-testid="draft-editor-stale" className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
          O rascunho foi atualizado (nova versão) depois que você começou a editar. Suas alterações continuam abaixo e não serão gravadas sobre a nova versão.
          <button type="button" onClick={loadCurrentVersion} className="ml-2 rounded-md border border-amber-500/60 px-2 py-0.5 text-xs font-medium hover:bg-amber-500/20">Carregar a versão atual (descarta minhas alterações)</button>
        </div>
      )}
      {conflict && (
        <div className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
          O rascunho mudou desde o carregamento. Revise novamente antes de salvar.
        </div>
      )}
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">Conteúdo</span>
        <div role="tablist" aria-label="Modo do conteúdo" className="inline-flex rounded-lg border border-border p-0.5 text-xs">
          {(canAuthor ? [["view", "Visualizar"], ["edit", "Editar texto"]] as const : [["view", "Visualizar"]] as const).map(([m, label]) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={`rounded-md px-3 py-1 font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${mode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {mode === "view" || !canAuthor ? (
        <div className="max-h-[75vh] overflow-auto rounded-xl border border-border bg-card p-5 shadow-xs sm:p-8">
          <DocumentMarkdownView content={text} ariaLabel="Visualização do rascunho" />
        </div>
      ) : (
        <label className="flex flex-col text-sm">
          <span className="sr-only">Texto do rascunho (formato técnico)</span>
          {hasInternalMarkers(text) && (
            <span className="mb-1 text-xs text-muted-foreground">
              Trechos entre marcadores <code>licigov:</code> são gerados pelo sistema (quadro de itens) — não os altere.
            </span>
          )}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={18}
            className="rounded-lg border border-input bg-card px-4 py-3 font-mono text-sm leading-7 text-foreground focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
      )}
      {canAuthor && <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={() => save.mutate(sx({ processId, kind, content: text, expectedContentHash: base?.hash ?? contentHash, idempotencyKey: saveKey }))}
          disabled={!text.trim() || !dirty || stale || save.isPending}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
        >
          {save.isPending ? "Salvando..." : "Salvar alterações"}
        </button>
        {save.isSuccess && !conflict && !dirty && (
          <span className="text-sm text-green-700 dark:text-green-400">Alterações salvas.</span>
        )}
        {save.isError && save.error?.data?.code !== "CONFLICT" && (
          <span className="text-sm text-destructive">{save.error?.message || "Falha ao salvar as alterações."}</span>
        )}
      </div>}
    </div>
  );
}
