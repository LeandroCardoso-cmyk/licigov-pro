import { useEffect, useRef, useState } from "react";
import BoundTemplateDraftSection from "./BoundTemplateDraftSection";
import { useProcessPermissions } from "@/_core/hooks/useProcessPermissions";
import ReadOnlyNotice from "./ReadOnlyNotice";
import { trpc } from "../../lib/trpc";
import { awaitReconciliation } from "@/lib/generationReconciliation";
import { useContractingSubject, useSubjectScope } from "./contractingSubjectScope";
import { DocumentImportPanel } from "@/components/ingestion/DocumentImportPanel";
import { useIdempotencyKey } from "@/hooks/useIdempotencyKey";
import AuthoringSourcesSummary from "./AuthoringSourcesSummary";
import { sourceChangedNoticeText } from "./authoringSourcesView";
import DemonstrativePriceNotice from "./DemonstrativePriceNotice";
import OfficialPromotionSection from "./OfficialPromotionSection";
import Disclosure from "./Disclosure";
import DraftEditor from "./DraftEditor";
import DocumentWorkbench from "./DocumentWorkbench";
import { DRAFT_STATUS_LABEL, type WorkbenchStage } from "@/lib/documentWorkbench";
import GroundingNotice from "./GroundingNotice";
import RegenerationConfirmDialog from "./RegenerationConfirmDialog";
import RegenerationBlockedNotice from "./RegenerationBlockedNotice";
import { domainErrorMessage } from "@/lib/domainErrorMessage";
import { generationFollowUp, useGenerationFollowUp } from "./generationFollowUp";
import GenerationFollowUpNotice from "./GenerationFollowUpNotice";
import { isHumanEditRefusal, needsReplaceConfirmation, planRegeneration } from "./regenerationGuard";
import { DraftReviewNotice } from "./DraftReviewNotice";

/**
 * ETPWorkspace — REAL (wired to tRPC).
 *
 * UX: o operador informa o objeto e o sistema GERA um rascunho a partir do processo. O rascunho é
 * PERSISTIDO em generated_documents (C.4A) e carregado de forma RELOAD-SAFE pela query canônica
 * `reviewableDraft` (C.4B.2) — o conteúdo reaparece após recarregar a página. A saída de IA é revisável
 * e validada por humano antes de virar autoridade institucional via emissão governada (C.4B.1).
 *
 * P0 piloto — ações distintas para o MESMO rascunho canônico: "Gerar ETP com base no processo" (contexto
 * real: processo + DFD, inclusive importado) e "Importar ETP existente" (projeção documental real de
 * PDF/DOCX → revisão → aprovação → rascunho). Edição humana governada via DraftEditor (C.4B.3B).
 */

export type ETPWorkspaceProps = {
  processId?: string;
  /** Abre a importação expandida (processo iniciado por "Importar ETP existente"). */
  startWithImport?: boolean;
  /** LICIGOV-FAST PR-1 — informa edição não salva ao processo (protege a troca de etapa). */
  onDirtyChange?: (dirty: boolean) => void;
  /** Abre a etapa dona de um dado (pendências da minuta). */
  onOpenStage?: (stage: WorkbenchStage) => void;
};

export default function ETPWorkspace({ processId = "", startWithImport = false, onDirtyChange, onOpenStage }: ETPWorkspaceProps) {
  const [object, setObject] = useState("");
  const { canAuthor, readOnly } = useProcessPermissions();
  const utils = trpc.useUtils();
  // PROMPT 15 — mesma tela para Licitação e Contratação Direta: na Direta o objeto vem do workspace (o `loadProcess` é da Licitação).
  const subject = useContractingSubject();
  const sx = useSubjectScope();
  const isLicitacao = subject.kind === "licitacao";
  const processQuery = trpc.procurementProcess.loadProcess.useQuery({ processId }, { enabled: !!processId && isLicitacao });
  const processObject = (isLicitacao ? processQuery.data?.process?.object : subject.object) ?? "";
  useEffect(() => { if (!object && processObject) setObject(processObject); }, [processObject]);

  const { key: etpKey, rotate: rotateEtpKey } = useIdempotencyKey();
  // C.4B.2 — leitura canônica RELOAD-SAFE do rascunho persistido (fonte única de verdade do conteúdo).
  // M8 — acompanhamento limitado da geração cuja resposta não chegou (o intervalo vem do hook, por ref: a query é declarada antes dele).
  const followInterval = useRef<number | false>(false);
  const reviewable = trpc.procurementProcess.reviewableDraft.useQuery(
    sx({ processId, kind: "etp" as const }), { enabled: !!processId, refetchInterval: () => followInterval.current },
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
    rotateEtpKey();
    if (processId) utils.procurementProcess.authoringSourceState.invalidate({ processId, kind: "etp" });
    if (processId) utils.procurementProcess.officialSummary.invalidate({ processId, kind: "etp" });
  });
  followInterval.current = followUp.refetchInterval;
  useEffect(() => { if (followUp.following) void reviewable.refetch(); }, [followUp.following]);
  const generateETP = trpc.procurementProcess.generateETP.useMutation({
    // Recusa governada do servidor (conteúdo humano sem confirmação) ⇒ abre o diálogo; nada foi gravado.
    // Resposta que não chegou / geração em voo ⇒ acompanha o rascunho persistido (sem reenviar).
    onError: (e) => {
      if (isHumanEditRefusal(e.message)) { setConfirmOpen(true); return; }
      if (generationFollowUp(e.data?.code, e.message) === "follow") followUp.start(draftAtRequest.current);
    },
    onSuccess: () => {
      setConfirmOpen(false);
      rotateEtpKey();
      // C5 — a mutação só deixa de estar pendente quando as consultas já refletem a nova versão (botão não reabilita antes).
      if (processId) {
        return awaitReconciliation([
          utils.procurementProcess.reviewableDraft.invalidate({ processId, kind: "etp" }),
          // PROMPT 11 / GOV-012 — bloqueios de emissão recalculados logo após a geração (antes só ao recarregar a tela).
          utils.procurementProcess.officialSummary.invalidate({ processId, kind: "etp" }),
          utils.procurementProcess.authoringSourceState.invalidate({ processId, kind: "etp" }),
        ]);
      }
    },
  });
  // Escrita fora do editor (recomposição pelo modelo, importação, dados estruturados): prévia, resumo de emissão e origem relidos juntos.
  const refreshDraft = () => awaitReconciliation([
    utils.procurementProcess.reviewableDraft.invalidate({ processId, kind: "etp" }),
    utils.procurementProcess.officialSummary.invalidate({ processId, kind: "etp" }),
    utils.procurementProcess.authoringSourceState.invalidate({ processId, kind: "etp" }),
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
    generateETP.mutate(sx({
      processId, object: object.trim(), idempotencyKey: etpKey,
      // Hash do rascunho que o humano VIU: a confirmação vale só para este conteúdo (divergente ⇒ CONFLICT).
      expectedContentHash: draft?.contentHash, confirmReplace: confirmReplace || undefined,
    }));
  };

  // Avisos que não podem ficar dentro da seção recolhida.
  const sourceState = trpc.procurementProcess.authoringSourceState.useQuery(
    sx({ processId, kind: "etp" as const, object }), { enabled: !!processId && modelBound && object.trim().length > 0, refetchOnWindowFocus: false },
  );
  const outsideNotices = modelBound && (
    <>
      {readOnly && <ReadOnlyNotice className="mt-3" />}
      {sourceState.data?.state === "source_changed" && (
        <p role="status" className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
          {sourceChangedNoticeText("etp", regenerationBlock)}
        </p>
      )}
    </>
  );

  const otherStarts = (
    <>
      <div className="mt-5 rounded-xl border border-border bg-card p-5">
        <h2 className="mb-1 font-medium text-foreground">Gerar ETP com base no processo</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          O sistema estrutura um rascunho a partir do processo (objeto e DFD, se houver). Rascunho editável e
          sujeito a revisão humana — nunca um documento oficial automático.
        </p>
        {processId && object.trim() && <div className="mb-3"><AuthoringSourcesSummary processId={processId} kind="etp" object={object} regenerationBlock={reviewable.isLoading ? "loading" : regenerationBlock} /></div>}
        <label className="flex flex-col text-sm">
          <span className="mb-1 font-medium text-foreground">Objeto</span>
          <input
            type="text"
            value={object}
            onChange={(e) => setObject(e.target.value)}
            placeholder="Contratação de solução de conectividade"
            className="rounded-lg border border-input px-3 py-2 focus-visible:ring-2 focus-visible:ring-ring focus:outline-none"
          />
        </label>
        {readOnly && !modelBound && <ReadOnlyNotice className="mt-3" />}
        {canAuthor && <button
          type="button"
          onClick={() => handleGenerate()}
          disabled={!processId || !object.trim() || generateETP.isPending || followUp.following || !!regenerationBlock}
          className="mt-3 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
        >
          {generateETP.isPending || followUp.following ? "Gerando..." : "Gerar ETP com base no processo"}
        </button>}
        {!processId && (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
            Selecione um processo para gerar o ETP.
          </p>
        )}
        <RegenerationBlockedNotice documentLabel="ETP" block={regenerationBlock} />
        <GenerationFollowUpNotice status={followUp.status} documentLabel="ETP" onCheckAgain={() => { followUp.restart(); void reviewable.refetch(); }} />
        {generateETP.isError && !isHumanEditRefusal(generateETP.error?.message) && followUp.status === "idle"
          && generationFollowUp(generateETP.error?.data?.code, generateETP.error?.message) === "error" && (
          <p className="mt-2 text-sm text-destructive" role="alert">{domainErrorMessage(generateETP.error?.message, "Falha ao gerar o ETP.")}</p>
        )}
      </div>

      {/* Importar ETP existente — projeção documental real (PDF/DOCX) no MESMO motor de ingestão. */}
      {processId && (
        <div className="mt-5">
          <DocumentImportPanel
            kind="etp" processId={processId} defaultOpen={startWithImport}
            onPromoted={refreshDraft}
          />
        </div>
      )}
    </>
  );

  const editor = draft && (
    // C.4B.3B — edição humana governada do rascunho persistido.
    <DraftEditor processId={processId} kind="etp" content={draft.content} contentHash={draft.contentHash} onDirtyChange={setEditorDirty} />
  );
  const draftNotices = draft && (
    <>
          {/* A2 — explicabilidade mínima de fundamentação (estado + nº de evidências reais). */}
          <GroundingNotice grounding={reviewable.data?.draft?.grounding ?? null} content={draft.content} />
          <DemonstrativePriceNotice notice={reviewable.data?.draft?.priceNotice} />
          <DraftReviewNotice />
    </>
  );
  const rest = (
    <>
      {!modelBound && otherStarts}

      {modelBound && (
        <div className="mt-5">
          <Disclosure id="etp-outras-formas" open={otherWays} onToggle={setOtherWays} title="Outras formas de começar"
            hint="Gerar ETP com IA a partir do processo ou importar um ETP pronto.">
            {otherStarts}
          </Disclosure>
        </div>
      )}

      <RegenerationConfirmDialog
        open={confirmOpen} onOpenChange={setConfirmOpen} documentLabel="ETP"
        humanEdit={draft?.humanEdit ?? null} currentLength={draft?.content.length}
        pending={generateETP.isPending} onConfirm={() => handleGenerate(true)}
      />

      {/* C.4B.1/C.4B.2 — autoridade oficial: revisão pré-emissão do conteúdo exato + emissão governada. */}
      {/* PROMPT 15.1 — emissão oficial pelo pipeline comum também na Contratação Direta (sujeito tipado no payload). */}
      <OfficialPromotionSection processId={processId} kind="etp" reviewSnapshot={reviewable.data?.draft ?? null} hasUnsavedEdits={editorDirty} />
    </>
  );

  // LICIGOV-FAST-DOC-JOURNEY-01 — na Licitação a minuta fica no centro; a Contratação Direta mantém a tela de sempre (mesmos componentes).
  if (isLicitacao && processId) {
    return (
      <BoundTemplateDraftSection kind="etp" processId={processId} reference="" onComposed={refreshDraft} onModelBound={setModelBound} workspace={(api) => (
        <DocumentWorkbench
          kind="etp" processId={processId} title="ETP — Estudo Técnico Preliminar" basis="Art. 18 da Lei 14.133/2021" status={draft ? DRAFT_STATUS_LABEL[draft.status] ?? draft.status : null}
          draftHash={draft?.contentHash ?? null} update={api.update} onOpenStage={onOpenStage} editorFor={api.editorFor} onOpenDetails={api.openDetails} railTop={api.notices}
          alerts={<>{api.alerts}{modelBound && readOnly && <ReadOnlyNotice />}</>} minuta={editor}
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
        ETP — Estudo Técnico Preliminar
      </h1>
      <p className="text-sm text-muted-foreground">Art. 18 da Lei 14.133/2021</p>
      {/* HOM-MODEL-JOURNEY-01 — modelo institucional vinculado (quando houver); a geração contextual abaixo continua, com IA só quando pedida. */}
      {processId && <BoundTemplateDraftSection kind="etp" processId={processId} reference="" onComposed={refreshDraft} onModelBound={setModelBound} />}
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
