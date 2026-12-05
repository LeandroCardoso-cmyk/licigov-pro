import React from "react";
import { trpc } from "../../lib/trpc";
import DFDWorkspace from "@/components/procurement/DFDWorkspace";
import ETPWorkspace from "@/components/procurement/ETPWorkspace";
import TRWorkspace from "@/components/procurement/TRWorkspace";

/**
 * PROMPT 15 / Frente F — DFD, ETP e TR da Contratação Direta pelo MESMO motor documental da Licitação (rascunho, edição
 * governada, importação de documento existente, exportação). A aplicabilidade é ORIENTAÇÃO (art. 72, I, da Lei 14.133/2021):
 * DFD obrigatório; ETP/TR "se for o caso" — decisão do órgão, nunca do sistema ou da IA. Nada aqui bloqueia o processo.
 * Deve ficar dentro de `ContractingSubjectProvider kind="direta"`.
 */
type Kind = "dfd" | "etp" | "tr";

export const APPLICABILITY_LABEL: Record<string, string> = {
  obrigatorio: "Obrigatório",
  aplicavel: "Em elaboração",
  nao_aplicavel: "Não elaborado no sistema",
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
  const { data } = trpc.directProcurement.getPreparatoryDocuments.useQuery({ workspaceId }, { enabled: !!workspaceId });
  const [open, setOpen] = React.useState<Kind | null>(null);
  const guidance = data?.guidance ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Documentos preparatórios">
        {(["dfd", "etp", "tr"] as const).map((k) => {
          const g = guidance.find((x) => x.kind === k);
          const doc = data?.documents.find((d) => d.kind === k)?.document ?? null;
          return (
            <button
              key={k} type="button" role="tab" aria-selected={open === k}
              onClick={() => setOpen(open === k ? null : k)}
              title={g?.basis}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition ${open === k ? "border-primary bg-accent" : "border-border bg-card hover:bg-accent"}`}
            >
              <span className="font-medium text-foreground">{LABEL[k]}</span>
              {g && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${APPLICABILITY_CLASS[g.applicability] ?? ""}`}>{APPLICABILITY_LABEL[g.applicability] ?? g.applicability}</span>}
              {doc && <span className="text-xs text-muted-foreground">rascunho salvo</span>}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        Art. 72, I, da Lei 14.133/2021: o DFD instrui a contratação direta; ETP e TR quando for o caso — decisão do órgão.
        Orientação informativa: não bloqueia etapas. Rascunhos são editáveis e sujeitos a revisão humana.
      </p>
      {open === "dfd" && <DFDWorkspace processId={workspaceId} />}
      {open === "etp" && <ETPWorkspace processId={workspaceId} />}
      {open === "tr" && <TRWorkspace processId={workspaceId} />}
    </div>
  );
}
