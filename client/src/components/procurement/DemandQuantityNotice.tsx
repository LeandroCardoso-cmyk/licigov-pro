import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";

/**
 * DFD-ITEMS-CONTEXT-REUSE-01 — de onde vem a quantidade do DFD: Itens da contratação (sem redigitar) ou valor declarado por pessoa. Havendo
 * divergência, mostra os dois textos; usar os itens é ação explícita de gestor pela rota governada existente. Nada é trocado sozinho.
 */
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `dqn-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export interface DemandQuantityNoticeView {
  readonly status: "REUSED" | "RECORDED_DIFFERENT" | "NO_ITEMS" | "INCOMPLETE" | "TOO_LONG";
  readonly itemsText: string | null; readonly recordedText: string | null; readonly itemCount: number; readonly incomplete: readonly string[];
  readonly draftOutdated: boolean;
  readonly useItems: { readonly catalogVersion: string; readonly processRecordRevision: number; readonly fields: Readonly<Record<string, unknown>> } | null;
}

export default function DemandQuantityNotice({ processId, view, onRecorded }: { processId: string; view: DemandQuantityNoticeView; onRecorded: () => void | Promise<unknown> }) {
  const canRecord = useOrgRole().hasInstitutionalRole("manager");
  const record = trpc.institutionalTemplates.governed.recordProcessFields.useMutation();
  const idem = React.useRef<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const useItems = async () => {
    if (!view.useItems) return;
    setError(null);
    const { catalogVersion, processRecordRevision, fields } = view.useItems;
    try {
      await record.mutateAsync({ processId, source: "PROCESS", catalogVersion, fields: { ...fields }, expectedRevision: processRecordRevision, confirm: true, idempotencyKey: (idem.current ??= newKey()) });
      idem.current = null;
      await onRecorded();
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) idem.current = null;
      await onRecorded();
      setError(err.data?.code === "CONFLICT" ? "Os dados do processo foram alterados em outra tela. Nada foi trocado: confira e tente de novo." : plainMessage(err.message) ?? "Não foi possível usar os itens.");
    }
  };

  const incomplete = `${view.incomplete.slice(0, 5).join("; ")}${view.incomplete.length > 5 ? "…" : ""}`;
  return (
    <div className="space-y-1 rounded-md border border-border p-2 text-xs text-foreground" data-testid="demand-quantity" data-status={view.status}>
      <p className="font-medium">Quantidade e unidade</p>
      {view.status === "REUSED" && <p>Reaproveitadas dos Itens da contratação: {view.itemsText}</p>}
      {view.status === "REUSED" && view.draftOutdated && (
        <p role="status" className="text-amber-700 dark:text-amber-300">A minuta atual foi composta com dados anteriores do processo. Recomponha a minuta para atualizá-la; nada é alterado automaticamente.</p>
      )}
      {view.status === "NO_ITEMS" && <p className="text-muted-foreground">Este processo ainda não tem Itens da contratação. Cadastre-os na aba própria e o DFD os reaproveita, ou informe a quantidade no campo do processo.</p>}
      {view.status === "INCOMPLETE" && (
        <p className="text-amber-700 dark:text-amber-300">Há itens sem quantidade ou unidade definida ({view.incomplete.length} de {view.itemCount}): {incomplete}. Complete-os em Itens da contratação para o DFD reaproveitá-los.</p>
      )}
      {view.status === "TOO_LONG" && <p className="text-amber-700 dark:text-amber-300">A relação de {view.itemCount} itens é extensa demais para este parágrafo. Informe um resumo no campo do processo.</p>}
      {view.status === "RECORDED_DIFFERENT" && (
        <>
          <p className="text-amber-700 dark:text-amber-300">O valor informado para o DFD é diferente dos Itens da contratação. O DFD usa o valor informado.</p>
          <p><span className="text-muted-foreground">Informado:</span> {view.recordedText}</p>
          <p><span className="text-muted-foreground">Itens da contratação:</span> {view.itemsText}</p>
          {canRecord && view.useItems && (
            <button type="button" disabled={record.isPending} onClick={() => void useItems()} className="rounded-md border border-input px-2 py-1 text-xs font-medium hover:bg-accent disabled:text-muted-foreground">
              {record.isPending ? "Registrando…" : "Usar os Itens da contratação no DFD"}
            </button>
          )}
          {!canRecord && <p className="text-[11px] text-muted-foreground">A troca cabe a gestor(a) do órgão.</p>}
        </>
      )}
      {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    </div>
  );
}
