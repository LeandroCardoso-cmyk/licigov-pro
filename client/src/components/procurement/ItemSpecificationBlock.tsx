import React from "react";
import { trpc } from "../../lib/trpc";
import { domainErrorMessage } from "@/lib/domainErrorMessage";
import { COMPLETENESS_CLASSES, COMPLETENESS_LABELS } from "./itemIntelligenceView";
import { canApplyImprovedDescription } from "./itemSpecificationView";

/**
 * PROMPT 11 / INT-001 — Especificação técnica do item, INDEPENDENTE de preços.
 *
 * - Análise determinística (completude, termos vagos, indícios de restrição, requisitos proporcionais sugeridos);
 * - proposta de descrição aprimorada pela IA (Cognitive Kernel) exibida LADO A LADO com a original, com alertas;
 * - a proposta só vira fato quando a pessoa a revisa e aplica — pela edição GOVERNADA do Item da contratação
 *   (`procurementItems.updateItem`, CAS por revisão, auditoria). Marcadores [definir: …] impedem a aplicação.
 */
export default function ItemSpecificationBlock({ itemId, processId, canOperate, onApplied }: {
  itemId: string; processId: string; canOperate: boolean; onApplied?: () => void;
}) {
  const analysis = trpc.procurementProcess.getItemSpecificationAnalysis.useQuery({ itemId }, { enabled: !!itemId, refetchOnWindowFocus: false });
  const list = trpc.procurementProcess.listItems.useQuery({ processId }, { enabled: !!processId && canOperate, refetchOnWindowFocus: false });
  const workspace = trpc.procurementItems.workspace.useQuery({ processId }, { enabled: !!processId && canOperate, refetchOnWindowFocus: false });
  const procurementItemId = list.data?.items.find((i) => i.id === itemId)?.procurementItemId ?? null;
  const contractItem = workspace.data?.items.find((i) => i.id === procurementItemId) ?? null;

  const [draft, setDraft] = React.useState<string>("");
  const [msg, setMsg] = React.useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const propose = trpc.procurementProcess.proposeItemDescription.useMutation({
    onSuccess: (r) => { setDraft(r.proposed); setMsg(null); },
    // PROMPT 14 (Frente D) — resposta inválida/truncada da IA é recusada no servidor: a tela explica, preserva a
    // descrição original e oferece nova tentativa (o servidor limita retries e custo).
    onError: (e) => { setDraft(""); setMsg({ tone: "warn", text: domainErrorMessage(e.message, "Não foi possível gerar a proposta agora. A descrição original foi preservada.") }); },
  });
  const utils = trpc.useUtils();
  const apply = trpc.procurementItems.updateItem.useMutation({
    onSuccess: () => {
      setMsg({ tone: "ok", text: "Descrição atualizada no Item da contratação (revisão registrada). A análise foi refeita." });
      setDraft("");
      propose.reset();
      void utils.procurementItems.workspace.invalidate({ processId });
      void utils.procurementProcess.listItems.invalidate({ processId });
      void utils.procurementProcess.getItemSpecificationAnalysis.invalidate({ itemId });
      void utils.itemIntelligence.getItem.invalidate({ itemId });
      onApplied?.();
    },
    onError: (e) => setMsg({ tone: "warn", text: domainErrorMessage(e.message, "Não foi possível aplicar a descrição.") }),
  });

  const a = analysis.data;
  const proposal = propose.data;
  const gate = canApplyImprovedDescription({ draft, original: proposal?.original ?? "", hasContractItem: !!contractItem });

  return (
    <section className="border-b border-border px-5 py-4" data-testid="item-specification">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Especificação técnica</h3>
      {!a ? (
        <p className="text-sm text-muted-foreground">{analysis.isError ? "Análise indisponível no momento." : "Analisando…"}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${COMPLETENESS_CLASSES[a.completeness]}`}>{COMPLETENESS_LABELS[a.completeness]}</span>
            {a.category && <span className="text-xs text-muted-foreground">Categoria: {a.category}</span>}
          </div>
          {a.presentAttributes && a.presentAttributes.length > 0 && (
            <p className="mt-1 text-xs text-foreground" data-testid="spec-present-attributes"><span className="font-medium">Já informado na descrição:</span> {a.presentAttributes.join("; ")}.</p>
          )}
          <p className="mt-1 text-[11px] text-muted-foreground">Análise técnica automática (não depende de preços). São recomendações: nada é alterado sem sua decisão.</p>
          {a.findings.length > 0 && (
            <ul className="mt-2 space-y-1">
              {a.findings.map((f, i) => (
                <li key={i} className="text-xs text-foreground">
                  <span className={f.severity === "alta" ? "font-medium text-destructive" : f.severity === "media" ? "font-medium text-amber-700 dark:text-amber-300" : "text-muted-foreground"}>{f.message}</span>
                  <span className="text-muted-foreground"> {f.suggestion}</span>
                </li>
              ))}
            </ul>
          )}
          {a.suggestedRequirements.length > 0 && (
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-muted-foreground">Requisitos proporcionais sugeridos — a confirmar pela Administração ({a.suggestedRequirements.length})</summary>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-foreground">
                {a.suggestedRequirements.map((r) => <li key={r}>{r}</li>)}
              </ul>
            </details>
          )}
        </>
      )}

      {canOperate && (
        <div className="mt-3 rounded-lg border border-border p-3">
          <button
            type="button"
            onClick={() => propose.mutate({ itemId })}
            disabled={propose.isPending}
            className="rounded bg-primary px-2 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
          >
            {propose.isPending ? "Elaborando proposta…" : proposal || propose.isError ? "Tentar novamente" : "Propor descrição aprimorada (IA)"}
          </button>
          {proposal && (
            <div className="mt-3 space-y-2" data-testid="description-comparison">
              <div>
                <p className="text-[11px] font-semibold uppercase text-muted-foreground">Descrição atual</p>
                <p className="rounded bg-muted p-2 text-xs text-foreground">{proposal.original}</p>
              </div>
              <div>
                <label htmlFor={`proposal-${itemId}`} className="text-[11px] font-semibold uppercase text-muted-foreground">Proposta (editável — revise antes de aplicar)</label>
                <textarea id={`proposal-${itemId}`} value={draft} onChange={(e) => setDraft(e.target.value)} rows={5} className="w-full rounded border border-border px-2 py-1 text-xs" />
              </div>
              {proposal.pending.length > 0 && (
                <div className="text-xs" data-testid="description-pending">
                  <p className="font-semibold text-foreground">Características pendentes de definição pela Administração</p>
                  <ul className="list-disc pl-4 text-muted-foreground">
                    {proposal.pending.map((pd) => <li key={pd}>{pd}</li>)}
                  </ul>
                </div>
              )}
              {proposal.alerts.length > 0 && (
                <ul className="list-disc pl-4 text-xs text-amber-700 dark:text-amber-300">
                  {proposal.alerts.map((al) => <li key={al}>{al}</li>)}
                </ul>
              )}
              <p className="text-[11px] text-muted-foreground">Proposta gerada por IA. Revisão humana obrigatória: confira cada característica com a área demandante.</p>
              {gate.reason && <p className="text-xs text-amber-700 dark:text-amber-300">{gate.reason}</p>}
              <button
                type="button"
                disabled={!gate.ok || apply.isPending || !contractItem}
                onClick={() => contractItem && apply.mutate({
                  processId, itemId: contractItem.id, expectedRevision: contractItem.revision, description: draft.trim(),
                  reason: "Descrição aprimorada a partir de proposta da IA, revisada e aplicada pelo servidor.",
                  idempotencyKey: crypto.randomUUID(),
                })}
                className="rounded bg-green-600 px-2 py-1 text-xs font-medium text-primary-foreground hover:bg-green-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
              >
                {apply.isPending ? "Aplicando…" : "Aplicar ao Item da contratação"}
              </button>
            </div>
          )}
        </div>
      )}
      {msg && <p role="status" className={`mt-2 text-xs ${msg.tone === "warn" ? "text-amber-700 dark:text-amber-300" : "text-green-700 dark:text-green-300"}`}>{msg.text}</p>}
    </section>
  );
}
