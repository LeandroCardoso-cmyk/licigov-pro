import React from "react";
import { trpc } from "../../lib/trpc";

/**
 * NewDirectProcurementWizard — REAL (tRPC).
 *
 * Assistente de nova Contratação Direta: como iniciar (DFD elaborado no sistema ou DFD externo — o DFD segue exigido, art. 72, I), modalidade
 * (Dispensa/Inexigibilidade) e dados básicos. O Adaptive Process Engine define as
 * etapas seguintes automaticamente.
 */

export interface NewDirectProcurementWizardProps {
  onCreated?: (workspaceId: string) => void;
}

const START_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "criar_dfd", label: "A partir de DFD a elaborar" },
  { value: "importar_dfd", label: "A partir de DFD existente" },
  { value: "importar_pdf", label: "A partir de documento (PDF)" },
  { value: "importar_memorando", label: "A partir de memorando" },
  { value: "importar_oficio", label: "A partir de ofício" },
  { value: "sem_dfd", label: "DFD externo — não elaborar no sistema" },
];

export default function NewDirectProcurementWizard({ onCreated }: NewDirectProcurementWizardProps) {
  const utils = trpc.useUtils();
  const [step, setStep] = React.useState(1);
  const [startOption, setStartOption] = React.useState("criar_dfd");
  const [procurementType, setProcurementType] = React.useState<"dispensa" | "inexigibilidade">("dispensa");
  const [processNumber, setProcessNumber] = React.useState("");
  const [object, setObject] = React.useState("");

  const create = trpc.directProcurement.createProcess.useMutation({
    onSuccess: (res) => {
      void utils.directProcurement.listProcesses.invalidate();
      onCreated?.(res.workspace.id);
    },
  });

  const canSubmit = processNumber.trim() && object.trim();

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-foreground">Nova Contratação Direta</h2>
        <span className="text-xs text-muted-foreground">Etapa {step} de 3</span>
      </div>

      {step === 1 && (
        <div className="space-y-3">
          <p className="text-sm font-medium text-foreground">Qual é a origem da demanda?</p>
          {/* PROMPT 13 / Frente A — honestidade: a escolha REGISTRA a origem; o documento de origem é anexado depois no checklist
              (a importação/leitura automática de DFD/PDF ainda depende da infraestrutura do Processo Licitatório). */}
          <p className="text-xs text-muted-foreground">A opção registra a origem do processo. O documento de origem é anexado depois na Documentação Obrigatória — nada é importado ou lido automaticamente nesta etapa.</p>
          <div className="grid grid-cols-2 gap-2">
            {START_OPTIONS.map((o) => (
              <button key={o.value} type="button" onClick={() => setStartOption(o.value)}
                className={`rounded-md border px-3 py-2 text-xs font-medium transition ${startOption === o.value ? "border-indigo-400 bg-indigo-50 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200" : "border-border text-muted-foreground hover:border-primary/40"}`}>
                {o.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setStep(2)} className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Continuar</button>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-3">
          <p className="text-sm font-medium text-foreground">Tipo de contratação</p>
          <div className="grid grid-cols-2 gap-2">
            {(["dispensa", "inexigibilidade"] as const).map((t) => (
              <button key={t} type="button" onClick={() => setProcurementType(t)}
                className={`rounded-md border px-3 py-3 text-sm font-medium capitalize transition ${procurementType === t ? "border-indigo-400 bg-indigo-50 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200" : "border-border text-muted-foreground hover:border-primary/40"}`}>
                {t === "dispensa" ? "Dispensa" : "Inexigibilidade"}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setStep(1)} className="flex-1 rounded-md border border-border px-4 py-2 text-sm text-foreground hover:bg-muted">Voltar</button>
            <button type="button" onClick={() => setStep(3)} className="flex-1 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Continuar</button>
          </div>
        </div>
      )}

      {step === 3 && (
        <form onSubmit={(e) => { e.preventDefault(); if (canSubmit) create.mutate({ processNumber, object, procurementType, startOption: startOption as "criar_dfd" }); }} className="space-y-3">
          <label className="block text-xs font-medium text-foreground">Número do processo
            <input value={processNumber} onChange={(e) => setProcessNumber(e.target.value)} placeholder="2026/0001"
              className="mt-1 w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
          </label>
          <label className="block text-xs font-medium text-foreground">Objeto
            <textarea value={object} onChange={(e) => setObject(e.target.value)} rows={2}
              className="mt-1 w-full resize-y rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
          </label>
          {create.isError && <p className="rounded-md border border-red-100 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-xs text-red-600 dark:text-red-400">{create.error.message}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={() => setStep(2)} className="flex-1 rounded-md border border-border px-4 py-2 text-sm text-foreground hover:bg-muted">Voltar</button>
            <button type="submit" disabled={!canSubmit || create.isPending} className="flex-1 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
              {create.isPending ? "Criando…" : "Criar processo"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
