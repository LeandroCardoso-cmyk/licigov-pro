import React from "react";
import { trpc } from "../../lib/trpc";

/**
 * PROMPT 15.1 / Frentes C e D — situação da instrução da Contratação Direta depois da decisão da autoridade e REABERTURA
 * governada. O estado vem do backend (derivado do ledger de decisões, publicações e contratos registrados), nunca da etapa.
 * Reabrir NÃO é revogar, anular, autorizar de novo nem retificar: só devolve a instrução para correção, preservando a
 * ratificação anterior no histórico (que deixa de se aplicar à instrução atual). Quem registra informa o responsável pela
 * decisão de reabrir — o sistema não presume que o usuário logado é esse responsável.
 */

const STATE_LABEL: Record<string, string> = {
  em_elaboracao: "Em elaboração",
  protegida: "Protegida pela ratificação",
  reaberta: "Reaberta para correção",
  historica: "Histórica (publicada ou com contrato registrado)",
};

const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `reo-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export default function InstructionGovernanceCard({ workspaceId, canDecide = true }: { workspaceId: string; canDecide?: boolean }) {
  const utils = trpc.useUtils();
  const gov = trpc.directProcurement.getInstructionGovernance.useQuery({ workspaceId });
  const [openForm, setOpenForm] = React.useState(false);
  const [decidedByName, setDecidedByName] = React.useState("");
  const [decidedByRole, setDecidedByRole] = React.useState("");
  const [decidedAt, setDecidedAt] = React.useState("");
  const [basisReference, setBasisReference] = React.useState("");
  const [justification, setJustification] = React.useState("");
  const [idempotencyKey, setIdempotencyKey] = React.useState(newKey);

  const reopen = trpc.directProcurement.reopenInstruction.useMutation({
    onSuccess: () => {
      setIdempotencyKey(newKey());
      setOpenForm(false);
      void utils.directProcurement.getInstructionGovernance.invalidate({ workspaceId });
      void utils.directProcurement.getRatificationDecision.invalidate({ workspaceId });
      void utils.directProcurement.getPreparatoryDocuments.invalidate({ workspaceId });
      void utils.directProcurement.loadProcess.invalidate({ workspaceId });
    },
  });

  const state = gov.data?.state ?? null;
  if (!state) return null;
  const tone = state.materialEditable
    ? "border-border bg-muted/40 text-foreground"
    : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100";

  return (
    <section aria-label="Situação da instrução" className="space-y-2 rounded-lg border border-border bg-card p-4" data-testid="instruction-governance">
      <h3 className="text-sm font-semibold text-foreground">Situação da instrução: {STATE_LABEL[state.state] ?? state.state}</h3>
      <p role="status" className={`rounded-md border p-2 text-xs ${tone}`}>{state.message}</p>
      {(gov.data?.reopenings.length ?? 0) > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {gov.data!.reopenings.map((r) => (
            <li key={r.id}>Reabertura (revisão {r.revision}) — responsável declarado: {r.decidedByName} — {r.decidedByRole} · {r.decidedAt} ({r.basisReference})</li>
          ))}
        </ul>
      )}
      {state.reopenable && canDecide && !openForm && (
        <button type="button" onClick={() => setOpenForm(true)} className="rounded-md border border-amber-400 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-50 dark:text-amber-100 dark:hover:bg-amber-950">
          Reabrir instrução para correção
        </button>
      )}
      {state.reopenable && openForm && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            reopen.mutate({
              workspaceId, decidedByName, decidedByRole, decidedAt, basisReference, justification,
              expectedRevision: gov.data?.currentReopeningRevision ?? 0, idempotencyKey,
            });
          }}>
          <div className="grid gap-2 sm:grid-cols-2">
            <input value={decidedByName} onChange={(e) => setDecidedByName(e.target.value)} placeholder="Responsável pela decisão de reabrir (nome)"
              className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
            <input value={decidedByRole} onChange={(e) => setDecidedByRole(e.target.value)} placeholder="Cargo / função"
              className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
            <input type="date" value={decidedAt} onChange={(e) => setDecidedAt(e.target.value)} aria-label="Data da decisão de reabrir"
              className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
            <input value={basisReference} onChange={(e) => setBasisReference(e.target.value)} placeholder="Referência (despacho, memorando, documento)"
              className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
          </div>
          <textarea value={justification} onChange={(e) => setJustification(e.target.value)} rows={3} placeholder="O que precisa ser corrigido e por quê (mín. 10 caracteres)…"
            className="w-full resize-y rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
          <p className="text-xs text-muted-foreground">
            A reabertura preserva a ratificação, o parecer, os documentos e o histórico. A ratificação anterior deixa de se aplicar à
            instrução atual: depois da correção, será necessária nova decisão da autoridade competente. Não é revogação nem anulação.
          </p>
          {reopen.isError && <p className="text-xs text-red-600 dark:text-red-400">{reopen.error.message}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={reopen.isPending} className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
              {reopen.isPending ? "Registrando…" : "Registrar reabertura"}
            </button>
            <button type="button" onClick={() => setOpenForm(false)} className="rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent">Cancelar</button>
          </div>
        </form>
      )}
      {reopen.isSuccess && <p className="text-xs text-green-700 dark:text-green-300">{reopen.data?.replayed ? "Reabertura já registrada (nenhuma alteração)." : "Reabertura registrada."}</p>}
    </section>
  );
}
