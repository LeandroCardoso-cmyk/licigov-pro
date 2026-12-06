import React from "react";
import { trpc } from "../../lib/trpc";
import DFDWorkspace from "@/components/procurement/DFDWorkspace";
import ETPWorkspace from "@/components/procurement/ETPWorkspace";
import TRWorkspace from "@/components/procurement/TRWorkspace";
import { JourneyExportButtons, JourneyExportNote } from "@/components/procurement/DocumentJourneyBar";
import { useJourneyExport } from "@/components/procurement/useJourneyExport";
import { journeyDocState } from "@/lib/documentJourney";

/**
 * PROMPT 15 / Frente F — DFD, ETP e TR da Contratação Direta pelo MESMO motor documental da Licitação (rascunho, edição
 * governada, importação de documento existente, exportação). A aplicabilidade é ORIENTAÇÃO (art. 72, I, da Lei 14.133/2021):
 * DFD obrigatório; ETP/TR "se for o caso" — decisão do órgão, nunca do sistema ou da IA. Nada aqui bloqueia o processo.
 * Deve ficar dentro de `ContractingSubjectProvider kind="direta"`.
 *
 * PROMPT 15.1 — exportação DOCX/PDF do documento aberto sem sair do workspace (exportador canônico; minuta sai identificada como
 * não emitida), versão oficial emitida (ETP/TR, ledger de promoção) e aviso quando a instrução está protegida pela ratificação.
 */
type Kind = "dfd" | "etp" | "tr";

export const APPLICABILITY_LABEL: Record<string, string> = {
  obrigatorio: "Obrigatório",
  aplicavel: "Em elaboração",
  // PROMPT 15.1 / Frente M — "sem DFD no sistema" NÃO significa que o DFD deixou de ser exigido (art. 72, I): ele é externo.
  nao_aplicavel: "DFD externo (não elaborado no sistema)",
  pendente_decisao: "Se for o caso — decisão do órgão",
};
const APPLICABILITY_CLASS: Record<string, string> = {
  obrigatorio: "bg-indigo-50 text-indigo-800 ring-indigo-200 dark:bg-indigo-950 dark:text-indigo-200 dark:ring-indigo-800",
  aplicavel: "bg-green-50 text-green-800 ring-green-200 dark:bg-green-950 dark:text-green-200 dark:ring-green-800",
  nao_aplicavel: "bg-muted text-muted-foreground ring-border",
  pendente_decisao: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950 dark:text-amber-200 dark:ring-amber-800",
};
const LABEL: Record<Kind, string> = { dfd: "DFD", etp: "ETP", tr: "TR" };

export default function PreparatoryDocumentsSection({ workspaceId }: { workspaceId: string }) {
  const utils = trpc.useUtils();
  const { data } = trpc.directProcurement.getPreparatoryDocuments.useQuery({ workspaceId }, { enabled: !!workspaceId });
  const [open, setOpen] = React.useState<Kind | null>(null);
  const [dirty, setDirty] = React.useState(false);
  const exporter = useJourneyExport(workspaceId);
  const guidance = data?.guidance ?? [];
  const docs = data?.documents ?? [];

  // Selos (rascunho salvo / emitido) acompanham as mudanças feitas nos workspaces do motor compartilhado.
  React.useEffect(() => {
    if (!open) return;
    return () => { void utils.directProcurement.getPreparatoryDocuments.invalidate({ workspaceId }); };
  }, [open, utils, workspaceId]);

  const stateOf = (k: Kind) => journeyDocState(
    k,
    docs.flatMap((d) => (d.document ? [{ kind: d.kind, status: d.document.status }] : [])),
    Object.fromEntries(docs.flatMap((d) => (d.official ? [[d.kind, d.official.version]] : []))),
    Object.fromEntries(docs.flatMap((d) => (d.official ? [[d.kind, d.official.emissionNumber]] : []))),
  );
  const openState = open ? stateOf(open) : null;
  const instruction = data?.instruction ?? null;

  return (
    <div className="space-y-4">
      {instruction && !instruction.materialEditable && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {instruction.message} Leitura, exportação e histórico continuam disponíveis.
        </div>
      )}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Documentos preparatórios">
        {(["dfd", "etp", "tr"] as const).map((k) => {
          const g = guidance.find((x) => x.kind === k);
          const entry = docs.find((d) => d.kind === k);
          return (
            <button
              key={k} type="button" role="tab" aria-selected={open === k}
              onClick={() => { setOpen(open === k ? null : k); setDirty(false); }}
              title={g?.basis}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition ${open === k ? "border-primary bg-accent" : "border-border bg-card hover:bg-accent"}`}
            >
              <span className="font-medium text-foreground">{LABEL[k]}</span>
              {g && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${APPLICABILITY_CLASS[g.applicability] ?? ""}`}>{APPLICABILITY_LABEL[g.applicability] ?? g.applicability}</span>}
              {entry?.official ? <span className="text-xs text-green-700 dark:text-green-300">{stateOf(k).label}</span>
                : entry?.document && <span className="text-xs text-muted-foreground">rascunho salvo</span>}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        Art. 72, I, da Lei 14.133/2021: o DFD instrui a contratação direta; ETP e TR quando for o caso — decisão do órgão.
        Orientação informativa: não bloqueia etapas. Rascunhos são editáveis e sujeitos a revisão humana.
      </p>
      {open && openState && (
        <section aria-label={`Exportar ${LABEL[open]}`} className="rounded-lg border border-border bg-card/60 px-3 py-2">
          <JourneyExportButtons
            kind={open} canExport={openState.exportable} onExport={(action) => void exporter.run(open, action)}
            pendingAction={exporter.pending?.kind === open ? exporter.pending.action : null} exportBusy={!!exporter.pending}
          />
          <JourneyExportNote state={openState} hasUnsavedEdits={dirty} />
        </section>
      )}
      {open === "dfd" && <DFDWorkspace processId={workspaceId} onDirtyChange={setDirty} />}
      {open === "etp" && <ETPWorkspace processId={workspaceId} onDirtyChange={setDirty} />}
      {open === "tr" && <TRWorkspace processId={workspaceId} onDirtyChange={setDirty} />}
    </div>
  );
}
