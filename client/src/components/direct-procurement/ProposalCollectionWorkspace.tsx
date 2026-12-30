import React from "react";
import { trpc } from "../../lib/trpc";
import { formatCurrency } from "./labels";

/**
 * ProposalCollectionWorkspace — REAL (tRPC).
 *
 * Recebimento das propostas: cadastro de fornecedores, registro de propostas e
 * anexos por REFERÊNCIA (nunca cópia). SEM envio automático (Future Evolution).
 */

export interface ProposalCollectionWorkspaceProps {
  workspaceId: string;
  proposals?: Array<{ id: string; supplierName: string; supplierDocument: string; proposalValue: number; protocol: string; receivedVia: string }>;
  readOnly?: boolean;
}

export default function ProposalCollectionWorkspace({ workspaceId, proposals = [], readOnly = false }: ProposalCollectionWorkspaceProps) {
  const utils = trpc.useUtils();
  const [supplierName, setSupplierName] = React.useState("");
  const [supplierDocument, setSupplierDocument] = React.useState("");
  const [proposalValue, setProposalValue] = React.useState("");
  const [protocol, setProtocol] = React.useState("");

  const register = trpc.directProcurement.registerProposal.useMutation({
    onSuccess: () => {
      void utils.directProcurement.loadProcess.invalidate({ workspaceId });
      setSupplierName(""); setSupplierDocument(""); setProposalValue(""); setProtocol("");
    },
  });

  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-4">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Recebimento das Propostas</h3>
        <p className="text-xs text-muted-foreground">Registre as propostas recebidas (CNPJ/CPF conferido pelos dígitos verificadores). O LiciGov Pro não envia convites nem recebe propostas pela internet.</p>
      </div>

      {!readOnly && <form onSubmit={(e) => { e.preventDefault(); if (supplierName.trim()) register.mutate({ workspaceId, supplierName, supplierDocument: supplierDocument || undefined, proposalValue: proposalValue ? Number(proposalValue) : undefined, protocol: protocol || undefined, index: proposals.length }); }}
        className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input value={supplierName} onChange={(e) => setSupplierName(e.target.value)} placeholder="Fornecedor" className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        <input value={supplierDocument} onChange={(e) => setSupplierDocument(e.target.value)} placeholder="CNPJ/CPF" className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        <input type="number" step="0.01" value={proposalValue} onChange={(e) => setProposalValue(e.target.value)} placeholder="Valor (R$)" className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        <input value={protocol} onChange={(e) => setProtocol(e.target.value)} placeholder="Nº do protocolo de recebimento (opcional)" className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        <button type="submit" disabled={register.isPending || !supplierName.trim()} className="sm:col-span-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
          {register.isPending ? "Registrando…" : "Registrar proposta"}
        </button>
      </form>}
      {register.isError && <p className="text-xs text-red-600 dark:text-red-400">{register.error.message}</p>}

      {proposals.length > 0 && (
        <ul className="divide-y divide-border">
          {proposals.map((p) => (
            <li key={p.id} className="flex items-center justify-between py-2 text-sm">
              <div>
                <p className="font-medium text-foreground">{p.supplierName}</p>
                <p className="text-xs text-muted-foreground">{p.supplierDocument || "—"} · {p.protocol || "sem protocolo"} · {p.receivedVia}</p>
              </div>
              <span className="font-medium text-foreground">{formatCurrency(p.proposalValue)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
