import React from "react";
import { trpc } from "../../lib/trpc";
import { useProcessPermissions } from "@/_core/hooks/useProcessPermissions";
import { awaitReconciliation } from "@/lib/generationReconciliation";
import { DRAFT_STATUS_LABEL, type WorkbenchStage } from "@/lib/documentWorkbench";
import BoundTemplateDraftSection from "./BoundTemplateDraftSection";
import { BudgetPendingNotice } from "./BudgetPendingNotice";
import DefinitionDocumentNotice from "./DefinitionDocumentNotice";
import DocumentWorkbench from "./DocumentWorkbench";
import DraftEditor from "./DraftEditor";
import { DraftReviewNotice } from "./DraftReviewNotice";
import OfficialPromotionSection from "./OfficialPromotionSection";
import ReadOnlyNotice from "./ReadOnlyNotice";
import TechnicalPiecesPanel from "./TechnicalPiecesPanel";
import TrStructuredParamsSection from "./TrStructuredParamsSection";

/**
 * PB-DOC-JOURNEY-01 — etapa Projeto Básico da Licitação, com os MESMOS componentes das demais etapas: minuta pelo modelo institucional, edição, pendências,
 * atualidade e emissão. O que já foi feito fora do sistema entra como peça técnica. Sem IA e sem cálculo: conteúdo de engenharia é de quem o assina.
 */
export default function ProjetoBasicoWorkspace({ processId, onDirtyChange, onOpenStage }: { processId: string; onDirtyChange?: (dirty: boolean) => void; onOpenStage?: (s: WorkbenchStage) => void }) {
  const { readOnly } = useProcessPermissions();
  const utils = trpc.useUtils();
  const reviewable = trpc.procurementProcess.reviewableDraft.useQuery({ processId, kind: "projeto_basico" }, { enabled: !!processId });
  const draft = reviewable.data?.draft ?? null;
  const [dirty, setDirty] = React.useState(false);
  React.useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  const refresh = () => awaitReconciliation([
    utils.procurementProcess.reviewableDraft.invalidate({ processId, kind: "projeto_basico" }),
    utils.procurementProcess.officialSummary.invalidate({ processId, kind: "projeto_basico" }),
    utils.procurementProcess.documentCurrency.invalidate({ processId }),
    utils.procurementProcess.definitionDocument.invalidate({ processId }),
    utils.procurementProcess.boundTemplateComposition.invalidate(),
  ]);
  return (
    <BoundTemplateDraftSection kind="projeto_basico" processId={processId} reference="" onComposed={refresh} workspace={(api) => (
      <DocumentWorkbench
        kind="projeto_basico" processId={processId} title="Projeto Básico" basis="Art. 6º, XXV, da Lei 14.133/2021" status={draft ? DRAFT_STATUS_LABEL[draft.status] ?? draft.status : null}
        draftHash={draft?.contentHash ?? null} update={api.update} onOpenStage={onOpenStage} editorFor={api.editorFor} onOpenDetails={api.openDetails} railTop={api.notices}
        alerts={<>{api.alerts}{reviewable.error && <p role="alert" className="text-sm text-destructive">Não foi possível ler a minuta agora. Recarregue a página.</p>}<DefinitionDocumentNotice processId={processId} screen="PROJETO_BASICO" onOpenStage={onOpenStage} onRecorded={refresh} />{readOnly && <ReadOnlyNotice />}</>}
        minuta={draft && <DraftEditor processId={processId} kind="projeto_basico" content={draft.content} contentHash={draft.contentHash} onDirtyChange={setDirty} />}
      >
        {draft && <DraftReviewNotice origin="Elaborado com os dados do processo." />}
        {api.details}
        <TechnicalPiecesPanel processId={processId} />
        <TrStructuredParamsSection processId={processId} onChanged={refresh} startCollapsed documentName="Projeto Básico" />
        {draft && <BudgetPendingNotice processId={processId} documentLabel="Projeto Básico" variant="finalizing" draftBudgetDigest={reviewable.data?.draft?.budgetDigest} />}
        <OfficialPromotionSection processId={processId} kind="projeto_basico" reviewSnapshot={draft} hasUnsavedEdits={dirty} />
      </DocumentWorkbench>
    )} />
  );
}
