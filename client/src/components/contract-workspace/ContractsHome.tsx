import React from "react";
import ContractOverview from "./ContractOverview";
import NewContractWizard from "./NewContractWizard";
import ImportedContracts from "./ImportedContracts";
import ContractWorkspace from "./ContractWorkspace";
import { contractsEntryFromSearch } from "./contractsEntry";

/**
 * ContractsHome — REAL (tRPC via filhos).
 *
 * Página raiz do Business Domain Contratos. Foco EXCLUSIVO em engenharia documental
 * contratual (não ERP). Permite: gerar contratos do Processo Licitatório e da
 * Contratação Direta, importar contratos externos e produzir minutas robustas de
 * contratos, aditivos, apostilamentos e rescisões.
 */

type View = "list" | "new" | "imported";

export default function ContractsHome() {
  // Entrada a partir de outra tela (ex.: Contratação Direta): abre o contrato ou o assistente já com a origem escolhida.
  const [entry] = React.useState(() => contractsEntryFromSearch(typeof window === "undefined" ? "" : window.location.search));
  const [view, setView] = React.useState<View>(entry.directWorkspaceId ? "new" : "list");
  const [contractId, setContractId] = React.useState(entry.contractId);

  const open = (id: string) => setContractId(id);

  if (contractId) {
    return (
      <div className="space-y-4">
        <ContractWorkspace contractId={contractId} onBack={() => setContractId("")} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Micro-Polish: sem título duplicado — "Contratos" já é fornecido pelo PageHeader
          canônico. Aqui fica apenas o contexto operacional (posicionamento + alternador). */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs font-medium text-muted-foreground">Gere e gerencie contratos, aditivos, apostilamentos e rescisões — foco documental, nunca ERP.</p>
        <div className="inline-flex rounded-lg bg-muted p-0.5 text-xs font-medium">
          <button type="button" onClick={() => setView("list")} className={`rounded-md px-3 py-1 transition ${view === "list" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Todos</button>
          <button type="button" onClick={() => setView("imported")} className={`rounded-md px-3 py-1 transition ${view === "imported" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Importados</button>
          <button type="button" onClick={() => setView("new")} className={`rounded-md px-3 py-1 transition ${view === "new" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Novo</button>
        </div>
      </div>

      {view === "new" && <NewContractWizard onCreated={open} initialDirectWorkspaceId={entry.directWorkspaceId} />}
      {view === "imported" && <ImportedContracts onOpen={open} />}
      {view === "list" && <ContractOverview onOpen={open} />}
    </div>
  );
}
