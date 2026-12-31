import React from "react";
import { trpc } from "../../lib/trpc";
import { formatDate } from "./labels";

/**
 * OccurrenceWorkspace — REAL (tRPC).
 *
 * Registro SIMPLES de ocorrências (descrição, data, anexos, observações). Sem
 * workflow complexo e sem fiscalização avançada — foco documental apenas.
 */

export interface OccurrenceWorkspaceProps {
  contractId: string;
  occurrences?: Array<{ id: string; description: string; occurredOn: string; notes: string; createdAt: string }>;
}

export default function OccurrenceWorkspace({ contractId, occurrences = [] }: OccurrenceWorkspaceProps) {
  const utils = trpc.useUtils();
  const [description, setDescription] = React.useState("");
  const [notes, setNotes] = React.useState("");

  const register = trpc.contractWorkspace.registerOccurrence.useMutation({
    onSuccess: () => { void utils.contractWorkspace.loadContract.invalidate({ contractId }); setDescription(""); setNotes(""); },
  });

  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-semibold text-foreground">Ocorrências</h3>

      <form onSubmit={(e) => { e.preventDefault(); if (description.trim()) register.mutate({ contractId, description, notes: notes || undefined }); }} className="space-y-2">
        <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Descrição da ocorrência" className="w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Observações (opcional)…" className="w-full resize-y rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        <button type="submit" disabled={register.isPending || !description.trim()} className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
          {register.isPending ? "Registrando…" : "Registrar ocorrência"}
        </button>
      </form>

      {occurrences.length > 0 && (
        <ul className="divide-y divide-border">
          {occurrences.map((o) => (
            <li key={o.id} className="flex items-start justify-between gap-2 py-2 text-sm">
              <div><p className="text-foreground">{o.description}</p>{o.notes && <p className="text-xs text-muted-foreground">{o.notes}</p>}</div>
              <span className="shrink-0 text-2xs text-muted-foreground">{formatDate(o.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
