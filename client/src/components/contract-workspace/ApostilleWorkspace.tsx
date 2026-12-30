import React from "react";
import { trpc } from "../../lib/trpc";
import { useIdempotencyKey } from "@/hooks/useIdempotencyKey";
import { APOSTILLE_KIND_LABELS } from "./labels";
import InstrumentFieldsPanel from "./InstrumentFieldsPanel";
import ComposedTermAdoption from "./ComposedTermAdoption";
import { useOrgRole } from "@/_core/hooks/useOrgRole";

/**
 * CONTRACTUAL-OPERATIONAL-FINAL-01 (ACT-D11) — formalização do apostilamento (art. 136) sobre a versão EXATA do seu termo. Uma confirmação:
 * o botão diz o que registra. Reajuste sem valor registrado é recusado pelo servidor (nada é calculado nem presumido).
 */
function ApostilleFormalizeForm({ contractId, apostilleId }: { contractId: string; apostilleId: string }) {
  const { hasInstitutionalRole } = useOrgRole();
  const [open, setOpen] = React.useState(false);
  const state = trpc.contractWorkspace.contractLifecycleState.useQuery({ contractId }, { enabled: open });
  const [f, setF] = React.useState({ signedOn: "", actReference: "", authorityName: "", authorityRole: "" });
  const key = React.useRef<string>(crypto.randomUUID());
  const formalize = trpc.contractWorkspace.formalizeApostille.useMutation({ onSuccess: () => { key.current = crypto.randomUUID(); void state.refetch(); } });
  if (!hasInstitutionalRole("manager")) return null;
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="text-xs font-medium text-primary underline">Formalizar apostilamento</button>;
  const entry = state.data?.apostilleTerms.find((a) => a.apostilleId === apostilleId);
  if (!entry) return <p className="text-2xs text-muted-foreground">Carregando…</p>;
  if (entry.formalized) return <p className="text-2xs text-emerald-700 dark:text-emerald-300">Apostilamento formalizado.</p>;
  if (!entry.term) return <p className="text-2xs text-amber-700 dark:text-amber-300">Gere o termo do apostilamento antes de formalizá-lo.</p>;
  const term = entry.term;
  const INPUT = "w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm";
  return (
    <div className="mt-1 grid grid-cols-2 gap-2 rounded-md border border-border p-2 text-2xs" data-testid="apostille-formalize">
      <p className="col-span-2 text-muted-foreground">Termo versão {term.version} (hash {term.contentHash.slice(0, 12)}).</p>
      <label>Data do registro<input type="date" className={INPUT} value={f.signedOn} onChange={(e) => setF({ ...f, signedOn: e.target.value })} /></label>
      <label>Registro assinado (nº)<input className={INPUT} value={f.actReference} onChange={(e) => setF({ ...f, actReference: e.target.value })} /></label>
      <label>Autoridade<input className={INPUT} value={f.authorityName} onChange={(e) => setF({ ...f, authorityName: e.target.value })} /></label>
      <label>Cargo<input className={INPUT} value={f.authorityRole} onChange={(e) => setF({ ...f, authorityRole: e.target.value })} /></label>
      <button type="button" disabled={formalize.isPending} onClick={() => formalize.mutate({ contractId, apostilleId, ...f, termPin: term, idempotencyKey: key.current })}
        className="col-span-2 rounded-md bg-primary px-3 py-1 font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
        Registrar formalização do apostilamento (termo v{term.version})
      </button>
      {formalize.error && <p role="alert" className="col-span-2 text-red-700 dark:text-red-300">{formalize.error.message}</p>}
    </div>
  );
}

/**
 * ApostilleWorkspace — REAL (tRPC).
 *
 * Apostilamentos (reajuste, alteração de gestor/fiscal, alterações permitidas em
 * lei). A minuta é gerada automaticamente ao registrar o apostilamento.
 */

export interface ApostilleWorkspaceProps {
  /** OPERATIONAL-READINESS-02 (C4) — elegibilidade calculada pelo servidor com a MESMA guarda do backend (ausente ⇒ comportamento anterior). */
  eligibility?: { eligible: boolean; reason: string | null };
  contractId: string;
  apostilles?: Array<{ id: string; kind: string; sequence: number; description: string; newValue: number; newManager: string; newInspector: string }>;
}

const KINDS: Array<"reajuste" | "gestor" | "fiscal" | "legal"> = ["reajuste", "gestor", "fiscal", "legal"];

export default function ApostilleWorkspace({ contractId, apostilles = [], eligibility }: ApostilleWorkspaceProps) {
  const utils = trpc.useUtils();
  const [kind, setKind] = React.useState<"reajuste" | "gestor" | "fiscal" | "legal">("reajuste");
  const [description, setDescription] = React.useState("");
  const [newValue, setNewValue] = React.useState("");
  const [newManager, setNewManager] = React.useState("");
  const [newInspector, setNewInspector] = React.useState("");

  // SEM084-B — uma chave por tentativa lógica: o retry (inclusive após erro) reusa a MESMA chave e converge para o
  // mesmo apostilamento; só um novo registro, depois do sucesso, recebe chave nova.
  const { key: idempotencyKey, rotate } = useIdempotencyKey();
  const create = trpc.contractWorkspace.createApostille.useMutation({
    onSuccess: () => { rotate(); void utils.contractWorkspace.loadContract.invalidate({ contractId }); setDescription(""); setNewValue(""); setNewManager(""); setNewInspector(""); },
  });

  // A minuta do apostilamento mais recente já vem aberta; as demais abrem sob demanda.
  const current = apostilles.reduce<{ id: string; sequence: number } | null>((last, a) => (!last || a.sequence > last.sequence ? a : last), null)?.id;

  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-semibold text-foreground">Apostilamentos</h3>

      {eligibility && !eligibility.eligible ? (
        <p role="status" data-testid="instrument-not-eligible" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">{eligibility.reason}</p>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); create.mutate({ contractId, kind, description: description || undefined, newValue: newValue ? Number(newValue) : undefined, newManager: newManager || undefined, newInspector: newInspector || undefined, idempotencyKey }); }} className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {KINDS.map((k) => (
            <button key={k} type="button" onClick={() => setKind(k)} className={`rounded-full border px-3 py-1 text-xs font-medium transition ${kind === k ? "border-indigo-400 bg-indigo-50 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200" : "border-border text-muted-foreground hover:border-primary/40"}`}>{APOSTILLE_KIND_LABELS[k]}</button>
          ))}
        </div>
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="Descrição do apostilamento…" className="w-full resize-y rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        {kind === "reajuste" && <input type="number" step="0.01" value={newValue} onChange={(e) => setNewValue(e.target.value)} placeholder="Novo valor (R$)" className="w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />}
        {kind === "gestor" && <input value={newManager} onChange={(e) => setNewManager(e.target.value)} placeholder="Novo gestor" className="w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />}
        {kind === "fiscal" && <input value={newInspector} onChange={(e) => setNewInspector(e.target.value)} placeholder="Novo fiscal" className="w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />}
        <button type="submit" disabled={create.isPending} className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
          {create.isPending ? "Gerando…" : "Registrar apostilamento + minuta"}
        </button>
        {/* SEM-025 — recusa governada da máquina de estados do contrato (ex.: contrato rescindido) nunca é silenciosa. */}
        {create.error && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{create.error.message}</p>}
      </form>
      )}

      {apostilles.length > 0 && (
        <ul className="divide-y divide-border">
          {apostilles.map((a) => (
            <li key={a.id} className="py-2 text-sm">
              <p className="font-medium text-foreground">Apostilamento {a.sequence} — {APOSTILLE_KIND_LABELS[a.kind] ?? a.kind}</p>
              <p className="line-clamp-1 text-xs text-muted-foreground">{a.description}</p>
              {/* CONTRACTUAL-READINESS-01 — dados próprios do apostilamento e composição da minuta (sem formalização nesta etapa). */}
              <InstrumentFieldsPanel contractId={contractId} kind="apostilamento" instrumentId={a.id} defaultOpen={a.id === current} />
              <ComposedTermAdoption contractId={contractId} apostilleId={a.id} instrument="apostilamento" />
              <ApostilleFormalizeForm contractId={contractId} apostilleId={a.id} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
