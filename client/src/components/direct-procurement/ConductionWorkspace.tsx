import React from "react";
import { trpc } from "../../lib/trpc";
import { PLATFORM_LABELS, RECEIPT_LABELS } from "./labels";

/**
 * ConductionWorkspace — REAL (tRPC). PROMPT 13 / Frente D.
 *
 * Forma de condução (eletrônica com escolha da plataforma, ou presencial com a forma de recebimento). Antes a plataforma
 * era fixa (Compras.gov.br) e cada clique gerava um registro. O servidor só grava/registra evento quando a configuração muda.
 * Registro DECLARADO: o LiciGov Pro não opera a plataforma de disputa.
 */

export interface ConductionWorkspaceProps {
  workspaceId: string;
  procedure?: { procedureType: string; platform?: string | null; receiptMethod?: string | null } | null;
  readOnly?: boolean;
}

const MODE_LABELS: Record<string, string> = { eletronico: "Eletrônica", presencial: "Presencial" };

export default function ConductionWorkspace({ workspaceId, procedure, readOnly = false }: ConductionWorkspaceProps) {
  const utils = trpc.useUtils();
  const [mode, setMode] = React.useState<"eletronico" | "presencial">((procedure?.procedureType as "eletronico" | "presencial") ?? "eletronico");
  const [platform, setPlatform] = React.useState(procedure?.platform ?? "compras_gov");
  const [receipt, setReceipt] = React.useState(procedure?.receiptMethod ?? "protocolo");
  const save = trpc.directProcurement.configureProcedure.useMutation({
    onSuccess: () => void utils.directProcurement.loadProcess.invalidate({ workspaceId }),
  });
  const unchanged = !!procedure && procedure.procedureType === mode
    && (mode === "eletronico" ? procedure.platform === platform : procedure.receiptMethod === receipt);

  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-semibold text-foreground">Forma de condução</h3>
      {procedure ? (
        <p className="text-xs text-muted-foreground" data-testid="conduction-current">
          Definida: {MODE_LABELS[procedure.procedureType] ?? procedure.procedureType}
          {procedure.platform ? ` · ${PLATFORM_LABELS[procedure.platform] ?? procedure.platform}` : ""}
          {procedure.receiptMethod ? ` · recebimento por ${(RECEIPT_LABELS[procedure.receiptMethod] ?? procedure.receiptMethod).toLowerCase()}` : ""}
        </p>
      ) : <p className="text-xs text-muted-foreground">Ainda não definida.</p>}
      {!readOnly && (
        <form onSubmit={(e) => {
          e.preventDefault();
          save.mutate(mode === "eletronico"
            ? { workspaceId, procedureType: "eletronico", platform: platform as "compras_gov" }
            : { workspaceId, procedureType: "presencial", receiptMethod: receipt as "protocolo" });
        }} className="space-y-2">
          <div className="flex gap-2" role="radiogroup" aria-label="Forma de condução">
            {(["eletronico", "presencial"] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
                className={`flex-1 rounded-md border px-3 py-2 text-xs font-medium transition ${mode === m ? "border-indigo-400 bg-indigo-50 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200" : "border-border text-foreground hover:border-primary/40"}`}>{MODE_LABELS[m]}</button>
            ))}
          </div>
          {mode === "eletronico" ? (
            <label className="block text-xs font-medium text-foreground">Plataforma
              <select value={platform} onChange={(e) => setPlatform(e.target.value)} className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm">
                {Object.entries(PLATFORM_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          ) : (
            <label className="block text-xs font-medium text-foreground">Recebimento das propostas
              <select value={receipt} onChange={(e) => setReceipt(e.target.value)} className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm">
                {Object.entries(RECEIPT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          )}
          {save.isError && <p className="text-xs text-red-600 dark:text-red-400">{save.error.message}</p>}
          <button type="submit" disabled={save.isPending || unchanged}
            className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
            {save.isPending ? "Salvando…" : unchanged ? "Configuração atual" : "Salvar forma de condução"}
          </button>
        </form>
      )}
    </div>
  );
}
