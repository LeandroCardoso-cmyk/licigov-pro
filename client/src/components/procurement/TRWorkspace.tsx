import React, { useEffect, useRef, useState } from "react";
import BoundTemplateDraftSection from "./BoundTemplateDraftSection";
import { useProcessPermissions } from "@/_core/hooks/useProcessPermissions";
import ReadOnlyNotice from "./ReadOnlyNotice";
import { trpc } from "../../lib/trpc";
import { awaitReconciliation } from "@/lib/generationReconciliation";
import { useContractingSubject, useSubjectScope } from "./contractingSubjectScope";
import { useIdempotencyKey } from "@/hooks/useIdempotencyKey";
import { DocumentImportPanel } from "@/components/ingestion/DocumentImportPanel";
import OfficialPromotionSection from "./OfficialPromotionSection";
import DemonstrativePriceNotice from "./DemonstrativePriceNotice";
import TrStructuredParamsSection from "./TrStructuredParamsSection";
import { BudgetPendingNotice } from "./BudgetPendingNotice";
import DefinitionDocumentNotice from "./DefinitionDocumentNotice";
import Disclosure from "./Disclosure";
import DraftEditor from "./DraftEditor";
import DocumentWorkbench from "./DocumentWorkbench";
import { DRAFT_STATUS_LABEL, type WorkbenchStage } from "@/lib/documentWorkbench";
import GroundingNotice from "./GroundingNotice";
import RegenerationConfirmDialog from "./RegenerationConfirmDialog";
import RegenerationBlockedNotice from "./RegenerationBlockedNotice";
import { generationFollowUp, useGenerationFollowUp } from "./generationFollowUp";
import GenerationFollowUpNotice from "./GenerationFollowUpNotice";
import { isHumanEditRefusal, needsReplaceConfirmation, planRegeneration } from "./regenerationGuard";
import AuthoringSourcesSummary from "./AuthoringSourcesSummary";
import { sourceChangedNoticeText } from "./authoringSourcesView";
import { domainErrorMessage } from "@/lib/domainErrorMessage";
import { DraftReviewNotice } from "./DraftReviewNotice";

/**
 * TRWorkspace — REAL (wired to tRPC).
 *
 * P0 piloto — duas entradas para o MESMO rascunho canônico:
 *   - "Gerar TR com base no processo": autoria com o contexto REAL (DFD, ETP, Itens aprovados, cotações,
 *     classificação confirmada); quantidades/preços/totais entram por quadro gerado pelo sistema;
 *   - "Importar TR existente": a Secretaria já tem o TR — importado, revisado, aprovado e promovido a
 *     rascunho (o Edital reaproveita da mesma forma que um TR gerado).
 * Toda saída exige revisão humana; a emissão interna exige papel de gestor (ver DraftReviewNotice / documentPromotionService).
 */

export type TRWorkspaceProps = {
  processId?: string;
  /** Abre a importação expandida (processo iniciado por "Importar TR existente"). */
  startWithImport?: boolean;
  /** LICIGOV-FAST PR-1 — informa edição não salva ao processo (protege a troca de etapa). */
  onDirtyChange?: (dirty: boolean) => void;
  /** Abre a etapa dona de um dado (pendências da minuta). */
  onOpenStage?: (stage: WorkbenchStage) => void;
};

export default function TRWorkspace({ processId = "", startWithImport = false, onDirtyChange, onOpenStage }: TRWorkspaceProps) {
  const { canAuthor, readOnly } = useProcessPermissions();
  const [object, setObject] = useState("");
  const utils = trpc.useUtils();
  // Objeto pré-preenchido com o do processo (sem reentrada de dado já existente).
  // PROMPT 15 — mesma tela para Licitação e Contratação Direta: na Direta o objeto vem do workspace (o `loadProcess` é da Licitação).
  const subject = useContractingSubject();
  const sx = useSubjectScope();
  const isLicitacao = subject.kind === "licitacao";
  const processQuery = trpc.procurementProcess.loadProcess.useQuery({ processId }, { enabled: !!processId && isLicitacao });
  const processObject = (isLicitacao ? processQuery.data?.process?.object : subject.object) ?? "";
  useEffect(() => { if (!object && processObject) setObject(processObject); }, [processObject]);

  const { key: trKey, rotate: rotateTrKey } = useIdempotencyKey();
  // C.4B.2 — leitura canônica RELOAD-SAFE do rascunho persistido (fonte única de verdade do conteúdo).
  // M8 — acompanhamento limitado da geração cuja resposta não chegou (o intervalo vem do hook, por ref: a query é declarada antes dele).
  const followInterval = useRef<number | false>(false);
  const reviewable = trpc.procurementProcess.reviewableDraft.useQuery(
    sx({ processId, kind: "tr" as const }), { enabled: !!processId, refetchInterval: () => followInterval.current },
  );
  // PR-09 (SEM-014) — regenerar sobre conteúdo humano exige confirmação explícita (diálogo).
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [modelBound, setModelBound] = useState(false);
  // Com modelo vinculado, a minuta pelo modelo é a ação principal; gerar com IA e importar ficam recolhidos (abertos quando a pessoa entrou por "Importar").
  const [otherWays, setOtherWays] = useState(startWithImport);
  // R9 / SEM-057 — edição não salva no DraftEditor bloqueia a emissão oficial.
  const [editorDirty, setEditorDirty] = useState(false);
  useEffect(() => { onDirtyChange?.(editorDirty); }, [editorDirty, onDirtyChange]);
  const draftAtRequest = useRef<{ contentHash?: string | null; updatedAt?: string | Date | null } | null>(null);
  const followUp = useGenerationFollowUp(reviewable.data?.draft, () => {
    rotateTrKey();
    if (processId) utils.procurementProcess.authoringSourceState.invalidate({ processId, kind: "tr" });
    if (processId) utils.procurementProcess.officialSummary.invalidate({ processId, kind: "tr" });
  });
  followInterval.current = followUp.refetchInterval;
  useEffect(() => { if (followUp.following) void reviewable.refetch(); }, [followUp.following]);
  const generateTR = trpc.procurementProcess.generateTR.useMutation({
    // Recusa governada do servidor (conteúdo humano sem confirmação) ⇒ abre o diálogo; nada foi gravado.
    // Resposta que não chegou / geração em voo ⇒ acompanha o rascunho persistido (sem reenviar).
    onError: (e) => {
      if (isHumanEditRefusal(e.message)) { setConfirmOpen(true); return; }
      if (generationFollowUp(e.data?.code, e.message) === "follow") followUp.start(draftAtRequest.current);
    },
    onSuccess: () => {
      setConfirmOpen(false);
      rotateTrKey();
      // C5 — a mutação só deixa de estar pendente quando as consultas já refletem a nova versão (botão não reabilita antes).
      if (processId) {
        return awaitReconciliation([
          utils.procurementProcess.reviewableDraft.invalidate({ processId, kind: "tr" }),
          // PROMPT 11 / GOV-012 — bloqueios de emissão recalculados logo após a geração (antes só ao recarregar a tela).
          utils.procurementProcess.officialSummary.invalidate({ processId, kind: "tr" }),
          utils.procurementProcess.authoringSourceState.invalidate({ processId, kind: "tr" }),
        ]);
      }
    },
  });
  // Escrita fora do editor (recomposição pelo modelo, importação, dados estruturados): prévia, resumo de emissão e origem relidos juntos.
  const refreshDraft = () => awaitReconciliation([
    utils.procurementProcess.reviewableDraft.invalidate({ processId, kind: "tr" }),
    utils.procurementProcess.officialSummary.invalidate({ processId, kind: "tr" }),
    utils.procurementProcess.authoringSourceState.invalidate({ processId, kind: "tr" }),
    utils.procurementProcess.documentCurrency.invalidate({ processId }),
    utils.procurementProcess.boundTemplateComposition.invalidate(), // hash da minuta usado ao recompor e pendências
  ]);
  const draft = reviewable.data?.draft ?? null;

  // R5 — documento aprovado/oficial: sem regeneração direta (o botão fica indisponível e a tela explica).
  const regenerationBlock = draft?.regenerationBlock ?? null;

  const handleGenerate = (confirmReplace = false) => {
    if (!processId || !object.trim()) return;
    // Decisão PURA antes de qualquer chamada: bloqueado ⇒ nada; humano sem confirmação ⇒ diálogo (cancelar =
    // zero efeito); só `mutate` chama o servidor. Sem justificativa textual obrigatória.
    const plan = planRegeneration({ confirmed: confirmReplace, needsReplace: needsReplaceConfirmation(draft), block: regenerationBlock });
    if (plan === "blocked") return;
    if (plan === "confirm") { setConfirmOpen(true); return; }
    draftAtRequest.current = draft;
    followUp.clear();
    generateTR.mutate(sx({
      processId, object: object.trim(), idempotencyKey: trKey,
      // Hash do rascunho que o humano VIU: a confirmação vale só para este conteúdo (divergente ⇒ CONFLICT).
      expectedContentHash: draft?.contentHash, confirmReplace: confirmReplace || undefined,
    }));
  };

  // Avisos que não podem ficar dentro da seção recolhida.
  const sourceState = trpc.procurementProcess.authoringSourceState.useQuery(
    sx({ processId, kind: "tr" as const, object }), { enabled: !!processId && modelBound && object.trim().length > 0, refetchOnWindowFocus: false },
  );
  const outsideNotices = modelBound && (
    <>
      {readOnly && <ReadOnlyNotice className="mt-3" />}
      {sourceState.data?.state === "source_changed" && (
        <p role="status" className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
          {sourceChangedNoticeText("tr", regenerationBlock)}
        </p>
      )}
    </>
  );

  const otherStarts = (
    <>
      <div className="mt-5 space-y-4 rounded-xl border border-border bg-card p-5">
        <h2 className="font-medium text-foreground">Gerar TR com base no processo</h2>
        {processId && object.trim() && <AuthoringSourcesSummary processId={processId} kind="tr" object={object} regenerationBlock={reviewable.isLoading ? "loading" : regenerationBlock} />}
        <label className="flex flex-col text-sm">
          <span className="mb-1 font-medium text-foreground">Objeto</span>
          <input
            type="text"
            value={object}
            onChange={(e) => setObject(e.target.value)}
            placeholder="Aquisição de mobiliário corporativo"
            className="rounded-lg border border-input px-3 py-2 focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          />
        </label>
        {readOnly && !modelBound && <ReadOnlyNotice className="mt-3" />}
        {canAuthor && <button
          type="button"
          onClick={() => handleGenerate()}
          disabled={!processId || !object.trim() || generateTR.isPending || followUp.following || !!regenerationBlock}
          className="mt-3 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
        >
          {generateTR.isPending || followUp.following ? "Gerando..." : "Gerar TR com base no processo"}
        </button>}
        {!processId && (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
            Selecione um processo para gerar o TR.
          </p>
        )}
        <RegenerationBlockedNotice documentLabel="TR" block={regenerationBlock} />
        <GenerationFollowUpNotice status={followUp.status} documentLabel="TR" onCheckAgain={() => { followUp.restart(); void reviewable.refetch(); }} />
        {generateTR.isError && !isHumanEditRefusal(generateTR.error?.message) && followUp.status === "idle"
          && generationFollowUp(generateTR.error?.data?.code, generateTR.error?.message) === "error" && (
          <p className="mt-2 text-sm text-destructive" role="alert">{domainErrorMessage(generateTR.error?.message, "Falha ao gerar o TR.")}</p>
        )}
      </div>

      {processId && (
        <div className="mt-5">
          <DocumentImportPanel
            kind="tr" processId={processId} defaultOpen={startWithImport}
            onPromoted={refreshDraft}
          />
        </div>
      )}
    </>
  );

  const editor = draft && (
    // C.4B.3B — edição humana governada do rascunho persistido.
    <DraftEditor processId={processId} kind="tr" content={draft.content} contentHash={draft.contentHash} onDirtyChange={setEditorDirty} />
  );
  const draftNotices = draft && (
    <>
          {/* A2 — explicabilidade mínima de fundamentação (estado + nº de evidências reais). */}
          <GroundingNotice grounding={reviewable.data?.draft?.grounding ?? null} content={draft.content} />
          <DemonstrativePriceNotice notice={reviewable.data?.draft?.priceNotice} />
          <DraftReviewNotice origin="Gerado com base no processo ou importado." />
    </>
  );
  const rest = (
    <>
      {!modelBound && otherStarts}

      {/* CONTEXT_REUSE 2.0 — camada estruturada do MESMO fluxo do TR: o Edital e o texto do TR consomem estes fatos. */}
      {/* PROMPT 15 — parâmetros estruturados (Edital) e dotação do certame são da Licitação. */}
      {processId && isLicitacao && <TrStructuredParamsSection processId={processId} onChanged={refreshDraft} startCollapsed={modelBound} />}
      {/* LICIGOV-FAST PR-2 — dotação/fonte: pendência informativa (não bloqueia) com registro único do processo. */}
      {processId && isLicitacao && <BudgetPendingNotice processId={processId} documentLabel="TR" variant="drafting" />}

      {modelBound && (
        <div className="mt-5">
          <Disclosure id="tr-outras-formas" open={otherWays} onToggle={setOtherWays} title="Outras formas de começar"
            hint="Gerar TR com IA a partir do processo ou importar um TR pronto.">
            {otherStarts}
          </Disclosure>
        </div>
      )}

      <RegenerationConfirmDialog
        open={confirmOpen} onOpenChange={setConfirmOpen} documentLabel="TR"
        humanEdit={draft?.humanEdit ?? null} currentLength={draft?.content.length}
        pending={generateTR.isPending} onConfirm={() => handleGenerate(true)}
      />

      {/* C.4B.1/C.4B.2 — autoridade oficial: revisão pré-emissão do conteúdo exato + emissão governada. */}
      {processId && isLicitacao && reviewable.data?.draft && <BudgetPendingNotice processId={processId} documentLabel="TR" variant="finalizing" draftBudgetDigest={reviewable.data.draft.budgetDigest} />}
      {/* PROMPT 15.1 — emissão oficial pelo pipeline comum também na Contratação Direta (sujeito tipado no payload). */}
      <OfficialPromotionSection processId={processId} kind="tr" reviewSnapshot={reviewable.data?.draft ?? null} hasUnsavedEdits={editorDirty} />
    </>
  );

  // LICIGOV-FAST-DOC-JOURNEY-01 — na Licitação a minuta fica no centro; a Contratação Direta mantém a tela de sempre (mesmos componentes).
  if (isLicitacao && processId) {
    return (
      <BoundTemplateDraftSection kind="tr" processId={processId} reference="" onComposed={refreshDraft} onModelBound={setModelBound} workspace={(api) => (
        <DocumentWorkbench
          kind="tr" processId={processId} title="TR — Termo de Referência" basis="Art. 6º, XXIII da Lei 14.133/2021" status={draft ? DRAFT_STATUS_LABEL[draft.status] ?? draft.status : null}
          draftHash={draft?.contentHash ?? null} update={api.update} onOpenStage={onOpenStage} editorFor={api.editorFor} onOpenDetails={api.openDetails} railTop={api.notices}
          alerts={<>{api.alerts}<DefinitionDocumentNotice processId={processId} screen="TR" onOpenStage={onOpenStage} onRecorded={refreshDraft} />{modelBound && readOnly && <ReadOnlyNotice />}</>} minuta={editor}
        >
          {draftNotices}
          {api.details}
          {rest}
        </DocumentWorkbench>
      )} />
    );
  }

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <h1 className="text-xl font-semibold text-foreground">
        TR — Termo de Referência
      </h1>
      <p className="text-sm text-muted-foreground">Art. 6º, XXIII da Lei 14.133/2021</p>
      {/* HOM-MODEL-JOURNEY-01 — modelo institucional vinculado (quando houver); a geração contextual abaixo continua, com IA só quando pedida. */}
      {processId && <BoundTemplateDraftSection kind="tr" processId={processId} reference="" onComposed={refreshDraft} onModelBound={setModelBound} />}
      {outsideNotices}

      {draft && (
        <div className="mt-6">
          {draftNotices}
          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="mb-2 font-semibold text-foreground">{draft.title}</h2>
            {editor}
          </div>
        </div>
      )}

      {rest}
    </div>
  );
}
