import { SHORT_LABEL, STAGE_OF, outdatedSummary, updateConsequences, type DocumentCurrencyView, type WorkbenchStage } from "@/lib/documentWorkbench";

/** O que a tela sabe fazer para atualizar a minuta (a recomposição canônica já existente). */
export interface MinutaUpdate { readonly run: () => void; readonly busy: boolean; /** Ainda lendo o estado da minuta: indisponível, mas nada está em andamento. */ readonly waiting?: boolean; /** Motivo de estar indisponível. */ readonly blocked?: string | null }

/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — alerta único de minuta desatualizada: o que mudou, o que entra, o que sai e a atualização em um clique pela recomposição
 * governada existente. Não recompõe sozinho, não chama IA e não emite; a versão atual fica no histórico.
 */
export default function DocumentCurrencyAlert({ currency, update, onOpenStage, canAuthor = false }: { canAuthor?: boolean; currency: DocumentCurrencyView | null; update: MinutaUpdate | null; onOpenStage?: (s: WorkbenchStage) => void }) {
  // Registro novo que não muda o texto: não é alarme, mas a emissão confere as fontes e pede a atualização antes.
  if (currency?.state === "CURRENT" && currency.unaffectedBy?.length) {
    const labels = currency.unaffectedBy.map((c) => c.label).join("; ");
    const consequences = update ? updateConsequences(currency) : [];
    return (
      <div role="status" data-testid="document-new-records" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2 text-sm text-foreground">
        <div className="min-w-0 flex-1 space-y-1">
          {/* Com consequência a avisar (ex.: sugestão que sai do texto), não se afirma que a atualização deixa tudo igual. */}
          <p>{consequences.length ? `Há registro novo no processo (${labels}). Atualize a minuta antes de emitir.` : `Há registro novo no processo (${labels}) que não muda este texto. Atualize a minuta antes de emitir.`}</p>
          {consequences.map((t) => <p key={t} className="text-xs text-muted-foreground">{t}</p>)}
          {update?.blocked && <p className="text-xs text-amber-800 dark:text-amber-200">{update.blocked}</p>}
        </div>
        {update && <button type="button" disabled={update.busy || !!update.blocked} onClick={update.run} data-testid="update-minuta" className="rounded-lg border border-input bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent disabled:pointer-events-none disabled:text-muted-foreground">{update.busy && !update.waiting ? "Atualizando…" : "Atualizar minuta"}</button>}
      </div>
    );
  }
  if (currency?.state !== "OUTDATED") return null;
  const first = currency.updateFirst;
  const canOpenFirst = !!first && !!onOpenStage;
  const consequences = updateConsequences(currency);
  return (
    <section role="alert" aria-label="Minuta desatualizada" data-testid="document-outdated" className="rounded-xl border border-amber-500/60 bg-amber-500/10 px-4 py-3 text-sm text-foreground">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-semibold text-amber-800 dark:text-amber-200">Esta minuta está desatualizada</p>
          <p>{outdatedSummary(currency)}</p>
          {currency.changedExcerpts.length > 0 && <p>Entra ao atualizar: {currency.changedExcerpts.map((e) => `“${e}”`).join("; ")}.</p>}
          {first && <p>Atualize antes {SHORT_LABEL[first]}, que também mudou: esta minuta é elaborada a partir dele.</p>}
          {update && consequences.map((t) => <p key={t} className="text-xs text-muted-foreground">{t}</p>)}
          {!update && canAuthor && !currency.composedByTemplate && <p className="text-xs">Esta minuta não foi elaborada pelo modelo institucional: refaça-a pelas opções de elaboração, mais abaixo.</p>}
          {update?.blocked && <p className="text-xs text-amber-800 dark:text-amber-200">{update.blocked}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {canOpenFirst && <button type="button" onClick={() => onOpenStage!(STAGE_OF[first!])} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Abrir {SHORT_LABEL[first!]}</button>}
          {update && (
            <button type="button" disabled={update.busy || !!update.blocked} onClick={update.run} data-testid="update-minuta"
              className={`rounded-lg px-4 py-2 text-sm font-medium disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground ${canOpenFirst ? "border border-input bg-card hover:bg-accent" : "bg-primary text-primary-foreground hover:bg-primary/90"}`}>
              {update.busy && !update.waiting ? "Atualizando…" : "Atualizar minuta com fontes atuais"}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
