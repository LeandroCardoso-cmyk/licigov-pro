import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";

/**
 * MINUTA-REUSE-01 (A) — unidade requisitante informada ou corrigida depois da criação do processo. Um registro vale para DFD, ETP, Pesquisa de Preços, TR e
 * Edital; o valor anterior fica no histórico. Nada é sugerido nem presumido aqui.
 */
export default function RequestingUnitField({ processId, onRecorded }: { processId: string; onRecorded: () => void | Promise<unknown> }) {
  const canRecord = useOrgRole().hasInstitutionalRole("operator");
  const utils = trpc.useUtils();
  const query = trpc.procurementProcess.requestingUnit.useQuery({ processId }, { enabled: !!processId, retry: false });
  const record = trpc.procurementProcess.recordRequestingUnit.useMutation();
  const [text, setText] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const id = React.useId();
  const state = query.data;
  if (!state) return null;
  const conflict = state.conflictingValues.length > 0;
  const missing = state.value === null;
  const editing = text !== null || missing;

  const save = async () => {
    setNotice(null);
    try {
      const r = await record.mutateAsync({ processId, unit: text ?? "", expectedRevision: state.revision });
      setText(null);
      setNotice({ kind: "ok", text: r.recorded ? "Unidade requisitante registrada. Recomponha as minutas para incluí-la." : "Sem alteração: esta já é a unidade registrada." });
    } catch (e) {
      const err = e as { message?: string };
      setNotice({ kind: "error", text: plainMessage(err.message) ?? "Não foi possível registrar a unidade requisitante." });
    }
    await Promise.allSettled([utils.procurementProcess.requestingUnit.invalidate({ processId }), utils.procurementProcess.processReview.invalidate({ processId }), onRecorded()]);
  };

  return (
    <section aria-label="Unidade requisitante" data-testid="requesting-unit" className="space-y-2 rounded-lg border border-border p-3 text-xs text-foreground">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p><span className="font-semibold">Unidade requisitante:</span> {conflict ? <span className="text-amber-700 dark:text-amber-300">há registros diferentes: {state.conflictingValues.join("; ")}. Informe o correto.</span>
          : state.value ?? <span className="text-amber-700 dark:text-amber-300">não informada</span>}</p>
        {canRecord && state.editable && !editing && <button type="button" onClick={() => { setNotice(null); setText(state.value ?? ""); }} className="font-medium underline">Corrigir</button>}
        {!state.editable && <span className="text-muted-foreground">Definida em documento já aprovado.</span>}
      </div>
      {canRecord && state.editable && editing && (
        <div className="flex flex-wrap items-end gap-2">
          <label htmlFor={id} className="min-w-[14rem] flex-1">
            <span className="sr-only">Nome da unidade requisitante</span>
            <input id={id} type="text" maxLength={200} value={text ?? ""} disabled={record.isPending} placeholder="Ex.: Secretaria Municipal de Educação" onChange={(e) => setText(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-2 py-1.5" />
          </label>
          <button type="button" disabled={record.isPending || (text ?? "").trim().length < 2 || (text ?? "").trim() === state.value} onClick={() => void save()}
            className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">{record.isPending ? "Registrando…" : "Registrar unidade"}</button>
          {!missing && <button type="button" disabled={record.isPending} onClick={() => setText(null)} className="rounded-md border border-input px-3 py-1.5">Cancelar</button>}
        </div>
      )}
      <p className="text-muted-foreground">Um registro vale para DFD, ETP, Pesquisa de Preços, TR e Edital. Documentos já emitidos não mudam.</p>
      {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={notice.kind === "error" ? "text-red-700 dark:text-red-300" : "text-green-700 dark:text-green-300"}>{notice.text}</p>}
    </section>
  );
}
