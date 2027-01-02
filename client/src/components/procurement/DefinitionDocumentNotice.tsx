import React from "react";
import { trpc } from "../../lib/trpc";
import { definitionNotice } from "@/lib/projetoBasicoView";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import type { WorkbenchStage } from "@/lib/documentWorkbench";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";
import GovernedFieldsCapture, { type GovernedCapture } from "./GovernedFieldsCapture";

/**
 * PB-DOC-JOURNEY-01 — documento que define o objeto: Termo de Referência ou Projeto Básico. Mostra a decisão registrada no processo (ou a falta dela) e
 * permite registrá-la ali mesmo, pela captura governada de sempre (gestor, revisão esperada, histórico). O sistema não infere a escolha pelo objeto.
 */
export default function DefinitionDocumentNotice({ processId, screen, onOpenStage, onRecorded }: {
  processId: string; screen: "TR" | "PROJETO_BASICO"; onOpenStage?: (s: WorkbenchStage) => void; onRecorded?: () => void | Promise<unknown>;
}) {
  const utils = trpc.useUtils();
  const query = trpc.procurementProcess.definitionDocument.useQuery({ processId }, { enabled: !!processId, retry: false });
  const canDecide = useOrgRole().hasInstitutionalRole("manager");
  const [open, setOpen] = React.useState(false);
  if (query.error) return <p role="status" className="text-xs text-amber-800 dark:text-amber-200">{plainMessage(query.error.message) ?? "Não foi possível ler se o processo adota Termo de Referência ou Projeto Básico."}</p>;
  if (!query.data) return null;
  const n = definitionNotice(query.data, screen);
  const capture = query.data.capture as GovernedCapture | null;
  const refresh = async () => {
    await utils.procurementProcess.definitionDocument.invalidate({ processId });
    void utils.procurementProcess.editalTemplatePreparation.invalidate();
    void utils.procurementProcess.editalTemplatePreflight.invalidate();
    void utils.procurementProcess.documentCurrency.invalidate({ processId });
    void utils.procurementProcess.processReview.invalidate({ processId });
    await onRecorded?.();
  };
  return (
    <section aria-label="Documento que define o objeto" data-testid="definition-document" data-decision={query.data.decision ?? "PENDENTE"}
      className={`rounded-lg border px-4 py-2 text-sm ${n.tone === "warn" ? "border-amber-500/40 bg-amber-500/10" : "border-border bg-card"}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-foreground">{n.text}</p>
        {n.openStage && onOpenStage && <button type="button" className="font-medium text-primary underline" onClick={() => onOpenStage(n.openStage!)}>{n.openStage === "tr" ? "Abrir o TR" : "Abrir o Projeto Básico"}</button>}
        {!canDecide && query.data.decision === null && <p className="text-xs text-muted-foreground">O registro cabe a gestor ou gestora do órgão.</p>}
        {capture && canDecide && !query.data.unreadable && (
          <button type="button" aria-expanded={open} className="font-medium text-primary underline" onClick={() => setOpen((v) => !v)}>{open ? "Recolher" : query.data.decision ? "Alterar" : "Registrar a decisão"}</button>
        )}
      </div>
      {open && capture && canDecide && (
        <div className="mt-2">
          <GovernedFieldsCapture processId={processId} governed={capture} onRecorded={refresh} testId="definition-document-capture" legend="Documento que define o objeto"
            note="A decisão é do órgão e vale para todo o processo: o Edital cita no Anexo I o documento escolhido. Obra e serviço especial de engenharia costumam exigir Projeto Básico; serviço comum de engenharia pode adotar Termo de Referência quando o órgão assim decidir." />
        </div>
      )}
    </section>
  );
}
