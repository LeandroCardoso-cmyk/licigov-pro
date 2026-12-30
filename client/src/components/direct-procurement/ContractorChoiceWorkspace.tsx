import React from "react";
import { trpc } from "../../lib/trpc";
import { formatCurrency } from "./labels";

/**
 * ContractorChoiceWorkspace — REAL (tRPC). PROMPT 13 / Frente D.
 *
 * Identificação do futuro contratado e RAZÃO DA ESCOLHA (art. 72, VI, da Lei nº 14.133/2021), na dispensa e na
 * inexigibilidade. Cada registro gera uma nova versão do documento no motor documental (não emitido) e um evento na
 * linha do tempo. Não é a decisão da contratação: essa é da autoridade competente, na ratificação.
 */

export interface ContractorChoiceWorkspaceProps {
  workspaceId: string;
  procurementType: "dispensa" | "inexigibilidade";
  proposals?: Array<{ id: string; supplierName: string; supplierDocument: string; proposalValue: number }>;
  readOnly?: boolean;
}

const MIN_REASON = 30;

export default function ContractorChoiceWorkspace({ workspaceId, procurementType, proposals = [], readOnly = false }: ContractorChoiceWorkspaceProps) {
  const utils = trpc.useUtils();
  const current = trpc.directProcurement.getContractorChoice.useQuery({ workspaceId });
  const choice = current.data?.choice ?? null;
  const [proposalId, setProposalId] = React.useState("");
  const [name, setName] = React.useState("");
  const [doc, setDoc] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [hydrated, setHydrated] = React.useState(false);

  React.useEffect(() => {
    if (hydrated || !current.isSuccess) return;
    if (choice) {
      setProposalId(choice.selectedProposalId ?? "");
      setName(choice.selectedProposalId ? "" : choice.contractorName);
      setDoc(choice.selectedProposalId ? "" : choice.contractorDocument ?? "");
      setReason(choice.reason);
    }
    setHydrated(true);
  }, [hydrated, current.isSuccess, choice]);

  const save = trpc.directProcurement.recordContractorChoice.useMutation({
    onSuccess: () => {
      void utils.directProcurement.getContractorChoice.invalidate({ workspaceId });
      void utils.directProcurement.loadProcess.invalidate({ workspaceId });
    },
  });

  const fromProposal = proposalId !== "";
  const canSave = reason.trim().length >= MIN_REASON && (fromProposal || name.trim().length >= 2);
  const hint = procurementType === "inexigibilidade"
    ? "Explique por que este profissional/empresa é o escolhido (exclusividade, notória especialização, consagração, singularidade do imóvel…)."
    : "Explique por que esta proposta/fornecedor é o escolhido (menor preço entre as propostas válidas, prazo, condições…).";

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Futuro contratado e razão da escolha</h3>
        <p className="text-xs text-muted-foreground">Art. 72, VI. Registro da instrução — a decisão é da autoridade competente na ratificação.</p>
      </div>
      {choice && (
        <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground" data-testid="contractor-choice-current">
          Registrado (versão {choice.version}): <span className="font-medium text-foreground">{choice.contractorName}</span>{choice.contractorDocument ? ` — ${choice.contractorDocument}` : ""}
        </p>
      )}
      {readOnly ? (
        choice ? <p className="whitespace-pre-wrap text-sm text-foreground">{choice.reason}</p> : <p className="text-xs text-muted-foreground">Ainda não registrado.</p>
      ) : (
        <form onSubmit={(e) => {
          e.preventDefault();
          if (!canSave) return;
          save.mutate({ workspaceId, reason, ...(fromProposal ? { selectedProposalId: proposalId } : { contractorName: name, contractorDocument: doc || undefined }) });
        }} className="space-y-2">
          {proposals.length > 0 && (
            <label className="block text-xs font-medium text-foreground">
              Proposta escolhida
              <select value={proposalId} onChange={(e) => setProposalId(e.target.value)}
                className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                <option value="">Informar o contratado manualmente</option>
                {proposals.map((p) => <option key={p.id} value={p.id}>{p.supplierName}{p.proposalValue ? ` — ${formatCurrency(p.proposalValue)}` : ""}</option>)}
              </select>
            </label>
          )}
          {!fromProposal && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome / razão social" aria-label="Nome do futuro contratado"
                className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
              <input value={doc} onChange={(e) => setDoc(e.target.value)} placeholder="CNPJ ou CPF" aria-label="CNPJ ou CPF do futuro contratado"
                className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
            </div>
          )}
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={4} placeholder={hint} aria-label="Razão da escolha"
            className="w-full resize-y rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
          {save.isError && <p className="text-xs text-red-600 dark:text-red-400">{save.error.message}</p>}
          {save.isSuccess && <p className="text-xs text-green-700 dark:text-green-300">Razão da escolha registrada (versão {save.data.choice.version}).</p>}
          <button type="submit" disabled={save.isPending || !canSave}
            className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
            {save.isPending ? "Registrando…" : choice ? "Registrar nova versão" : "Registrar razão da escolha"}
          </button>
        </form>
      )}
    </div>
  );
}
