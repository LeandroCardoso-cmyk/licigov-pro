import { useEffect } from "react";
import { trpc } from "../../lib/trpc";

export interface PriceResearchReviewView { readonly registered: number; readonly listed: number; readonly notes: ReadonlyArray<{ readonly code: "FORA" | "RECUSADAS" | "CONFERIR" | "DISCREPANTE" | "POUCAS"; readonly text: string }> }
const ATTENTION = new Set(["DISCREPANTE", "POUCAS", "CONFERIR"]);

/** LICIGOV-FAST-DOC-JOURNEY-01 — ao lado do relatório: o que entrou, o que ficou de fora e por quê, e os preços a conferir. Leitura do servidor; nada é decidido aqui. */
export function PriceReviewView({ view }: { view: PriceResearchReviewView }) {
  if (view.registered === 0 && view.notes.length === 0) return null;
  return (
    <section aria-label="Cotações do relatório" data-testid="price-review" className="space-y-1.5 border-b border-border pb-3">
      <h2 className="text-sm font-semibold text-foreground">Cotações do relatório</h2>
      {view.registered > 0 && <p className="text-xs text-foreground">{view.listed === 0 ? `O quadro de fontes está vazio: nenhuma das ${view.registered} cotações cadastradas pôde entrar.` : `${view.listed} de ${view.registered} cotações cadastradas estão no quadro de fontes.`}</p>}
      <ul className="space-y-1.5">
        {view.notes.map((n) => <li key={n.text} data-code={n.code} className={`text-xs ${ATTENTION.has(n.code) ? "text-amber-800 dark:text-amber-200" : "text-muted-foreground"}`}>{n.text}</li>)}
      </ul>
    </section>
  );
}

export default function PriceResearchReviewNotes({ processId, draftHash }: { processId: string; draftHash: string | null }) {
  const q = trpc.procurementProcess.priceResearchReview.useQuery({ processId }, { enabled: !!processId, retry: false });
  const { refetch } = q;
  useEffect(() => { if (draftHash) void refetch(); }, [draftHash, refetch]);
  return q.data ? <PriceReviewView view={q.data} /> : null;
}
