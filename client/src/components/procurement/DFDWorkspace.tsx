import { useEffect, useRef, useState } from "react";
import BoundTemplateDraftSection from "./BoundTemplateDraftSection";
import { useContractingSubject, useSubjectScope } from "./contractingSubjectScope";
import { useProcessPermissions } from "@/_core/hooks/useProcessPermissions";
import ReadOnlyNotice from "./ReadOnlyNotice";
import { trpc } from "../../lib/trpc";
import { awaitReconciliation } from "@/lib/generationReconciliation";
import { useIngestionCapabilities } from "@/hooks/ingestion/useIngestionCapabilities";
import { useIdempotencyKey } from "@/hooks/useIdempotencyKey";
import { DocumentImportPanel } from "@/components/ingestion/DocumentImportPanel";
import { shouldRotateSaveKeyOnError } from "./saveKeyPolicy";
import { editorSyncAction, savedBase, type EditorBase } from "./editorSync";
import DFDFieldSources from "./DFDFieldSources";
import DFDJustificationSuggestionPanel from "./DFDJustificationSuggestionPanel";
import OfficialPromotionSection from "./OfficialPromotionSection";
import Disclosure from "./Disclosure";
import DocumentWorkbench from "./DocumentWorkbench";
import { DRAFT_STATUS_LABEL, type WorkbenchStage } from "@/lib/documentWorkbench";
import DfdSourceFiles from "./DfdSourceFiles";
import DocumentMarkdownView from "../documents/DocumentMarkdownView";
import { dfdReadingText, supportsAssistedSections } from "./dfdDraftView";
import {
  LEGACY_DFD_REGISTER_BUTTON, LEGACY_DFD_REGISTER_ERROR, LEGACY_DFD_REGISTER_NOTE, LEGACY_DFD_REGISTER_PENDING, LEGACY_DFD_REGISTER_TITLE,
  legacyDfdRegisteredMessage,
} from "./legacyDfdImportCopy";
import { acceptedMessage, buildAcceptInput, isSuggestionObsolete, type JustificationSuggestionUI } from "./dfdJustificationSuggestion";
import { domainErrorMessage } from "@/lib/domainErrorMessage";
import { shouldProceedWithFieldAction, shouldRotateAssistKeyOnError, type DFDFieldViewUI } from "./dfdFieldSources";

/**
 * DFDWorkspace — REAL (wired to tRPC).
 *
 * UX: o DFD pode ser CRIADO do zero (rascunho estruturado editável, art. 12 §1º)
 * ou IMPORTADO de uma fonte. Ambos produzem um rascunho que o servidor revisa —
 * nunca um documento finalizado automaticamente. Contraste dark mode via tokens.
 */

type DFDSource = "pdf" | "docx" | "oficio" | "memorando";

const SOURCE_LABELS: Record<DFDSource, string> = {
  pdf: "PDF",
  docx: "DOCX",
  oficio: "Ofício",
  memorando: "Memorando",
};

const STATUS_LABELS: Record<string, string> = {
  rascunho: "Rascunho",
  em_revisao: "Em revisão",
  aprovado: "Aprovado",
};

export type DFDWorkspaceProps = {
  processId?: string;
  /** Abre a importação expandida (processo iniciado por "Importar DFD existente"). */
  startWithImport?: boolean;
  /** LICIGOV-FAST PR-1 — informa edição não salva ao processo (protege a troca de etapa). */
  onDirtyChange?: (dirty: boolean) => void;
  /** Abre a etapa dona de um dado (pendências da minuta). */
  onOpenStage?: (stage: WorkbenchStage) => void;
};

export default function DFDWorkspace({ processId = "", startWithImport = false, onDirtyChange, onOpenStage }: DFDWorkspaceProps) {
  const sx = useSubjectScope();
  const isLicitacao = useContractingSubject().kind === "licitacao";
  const utils = trpc.useUtils();
  // PROMPT 11 / Frente E — Visualizador: somente leitura (o backend recusa toda escrita abaixo de operator).
  const { canAuthor, readOnly } = useProcessPermissions();
  const { enabled: ingestionEnabled, capabilities: ingestionCapabilities } = useIngestionCapabilities();
  const { key: dfdKey, rotate: rotateDfdKey } = useIdempotencyKey();
  const { key: saveKey, rotate: rotateSaveKey } = useIdempotencyKey();
  const { key: reconcileKey, rotate: rotateReconcileKey } = useIdempotencyKey();
  const { key: aiKey, rotate: rotateAiKey } = useIdempotencyKey();
  const { key: acceptKey, rotate: rotateAcceptKey } = useIdempotencyKey();
  // SEM-058 — a sugestão de IA vive só na tela até um aceite humano explícito; descartar = zerar este estado.
  const [suggestion, setSuggestion] = useState<JustificationSuggestionUI | null>(null);
  const [acceptedEdited, setAcceptedEdited] = useState<boolean | null>(null);
  const [reconcilingKey, setReconcilingKey] = useState<string | null>(null);
  const [source, setSource] = useState<DFDSource>("pdf");
  const [draft, setDraft] = useState("");
  const [saveConflict, setSaveConflict] = useState(false);
  const loadedFor = useRef<string | null>(null);
  // LICIGOV-FAST-DFD-FRONTEND-01 — a minuta abre em leitura; com modelo vinculado, "do zero" vira alternativa recolhida.
  const [mode, setMode] = useState<"view" | "edit">("view");
  const [modelBound, setModelBound] = useState(false);
  const [otherWays, setOtherWays] = useState(false);

  const { data, isLoading } = trpc.procurementProcess.loadDFD.useQuery(
    sx({ processId }),
    { enabled: !!processId },
  );
  const doc = data?.document ?? null;
  // Contexto Canônico — estado por campo (read-only). Falha/indisponível ⇒ o DFD segue como antes.
  const { data: assist } = trpc.procurementProcess.dfdAssistState.useQuery(
    sx({ processId }),
    { enabled: !!processId && !!doc, retry: false },
  );

  // RELEASE-READINESS-01 (A) — o editor acompanha a versão PERSISTIDA (hash), não só o id do rascunho: após recompor pelo modelo
  // (mesmo id, novo conteúdo) o texto novo aparece sem reload; com alteração local o texto é preservado e a tela avisa (sem sobrescrita).
  const [base, setBase] = useState<EditorBase | null>(null);
  useEffect(() => {
    if (!doc) { loadedFor.current = null; setBase(null); return; }
    const incoming = { hash: doc.contentHash, content: doc.content };
    const forced = loadedFor.current !== doc.id; // novo rascunho ou recarga explícita (reloadEditor/CONFLICT)
    const action = forced ? { kind: "load" as const, base: incoming } : editorSyncAction(base, incoming, draft);
    if (action.kind === "load") { setDraft(action.base.content); setBase(action.base); loadedFor.current = doc.id; }
    else if (action.kind === "rebase") setBase(action.base);
  }, [doc?.id, doc?.contentHash]);
  const editorStale = !!doc && !!base && base.hash !== doc.contentHash;
  const loadCurrentVersion = () => { if (doc) { setDraft(doc.content); setBase({ hash: doc.contentHash, content: doc.content }); setSaveConflict(false); } };

  const invalidate = (): Promise<void> => {
    if (!processId) return Promise.resolve();
    return awaitReconciliation([
      utils.procurementProcess.loadDFD.invalidate({ processId }),
      utils.procurementProcess.dfdAssistState.invalidate({ processId }),
      utils.procurementProcess.loadProcess.invalidate({ processId }), // reflete na Visão Geral
      utils.procurementProcess.officialSummary.invalidate({ processId, kind: "dfd" }), // pendências do painel de emissão
      utils.procurementProcess.boundTemplateComposition.invalidate(), // hash da minuta usado na recomposição (CAS) e pendências
      utils.ingestion.listSessionHistory.invalidate({ procurementProcessId: processId }), // documento original importado
    ]);
  };
  // Write explícito que altera o conteúdo no servidor: re-sincroniza o editor com o conteúdo persistido.
  const reloadEditor = () => { loadedFor.current = null; void invalidate(); };

  // C5 — pendente até a reconciliação das consultas (o botão de geração não reabilita antes da nova versão aparecer).
  const generateDFD = trpc.procurementProcess.generateDFD.useMutation({ onSuccess: () => { rotateDfdKey(); return invalidate(); } });
  const saveDFD = trpc.procurementProcess.saveDFD.useMutation({
    onSuccess: (_r, vars) => { setBase((b) => savedBase(b, vars.content)); setSaveConflict(false); rotateSaveKey(); void invalidate(); },
    onError: (e) => {
      // C.4B.3A (Blocker 5) — rotaciona a chave SOMENTE em CONFLICT (o estado revisado expirou); em
      // erro transitório (rede/INTERNAL) MANTÉM a chave para retry seguro/idempotente.
      if (shouldRotateSaveKeyOnError(e.data?.code)) rotateSaveKey();
      // Concorrência otimista: se o rascunho mudou desde o carregamento (CONFLICT), NÃO sobrescreve —
      // recarrega o conteúdo vigente e sinaliza para o usuário revisar de novo.
      if (e.data?.code === "CONFLICT") {
        setSaveConflict(true);
        loadedFor.current = null; // força re-sincronizar o editor com o conteúdo recarregado
        void invalidate();
      }
    },
  });
  const importDFD = trpc.procurementProcess.importDFD.useMutation({ onSuccess: invalidate });
  const reconcileField = trpc.procurementProcess.reconcileDFDField.useMutation({
    onSuccess: () => { rotateReconcileKey(); reloadEditor(); },
    onError: (e) => { if (shouldRotateAssistKeyOnError(e.data?.code, e.message)) rotateReconcileKey(); if (e.data?.code === "CONFLICT") reloadEditor(); },
    onSettled: () => setReconcilingKey(null),
  });
  // SEM-058 — gerar NÃO altera o DFD: só traz a sugestão para comparar com o texto atual.
  const aiJustification = trpc.procurementProcess.generateDFDJustification.useMutation({
    onSuccess: (r) => { rotateAiKey(); setAcceptedEdited(null); setSuggestion(r as unknown as JustificationSuggestionUI); },
    onError: (e) => { if (shouldRotateAssistKeyOnError(e.data?.code, e.message)) rotateAiKey(); if (e.data?.code === "CONFLICT") reloadEditor(); },
  });
  // O único write do texto da IA: aceite humano explícito (consentimento literal + texto exibido).
  const acceptJustification = trpc.procurementProcess.acceptDFDJustification.useMutation({
    onSuccess: (r) => { rotateAcceptKey(); setSuggestion(null); setAcceptedEdited(r.edited); reloadEditor(); },
    onError: (e) => {
      if (shouldRotateAssistKeyOnError(e.data?.code, e.message)) rotateAcceptKey();
      if (e.data?.code === "CONFLICT") { setSuggestion(null); reloadEditor(); }
    },
  });

  const dirty = !!doc && draft !== (base?.content ?? doc.content);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  const assisted = !!assist?.available && !!doc && supportsAssistedSections(doc.content);
  const assistFields = (assisted && assist ? assist.fields : []) as DFDFieldViewUI[];

  const onFieldAction = (key: string) => {
    if (!processId || !doc) return;
    // Confirmação com valor atual × valor de origem; cancelar mantém o rascunho (nada é enviado).
    if (!shouldProceedWithFieldAction(assistFields.find((f) => f.key === key), (m) => window.confirm(m))) return;
    setReconcilingKey(key);
    reconcileField.mutate(sx({ processId, fieldKey: key, expectedContentHash: doc.contentHash, idempotencyKey: reconcileKey }));
  };

  const onGenerateJustification = () => {
    if (!processId || !doc) return;
    setSuggestion(null);
    setAcceptedEdited(null);
    aiJustification.mutate(sx({ processId, expectedContentHash: doc.contentHash, idempotencyKey: aiKey }));
  };

  const onAcceptJustification = (text: string) => {
    if (!processId || !doc || !suggestion) return;
    acceptJustification.mutate(sx(buildAcceptInput({ processId, docContentHash: doc.contentHash, suggestion, text, idempotencyKey: acceptKey })));
  };

  // Descartar/fechar: nenhuma chamada, nenhum campo alterado — só esquece a sugestão em tela.
  const onDiscardSuggestion = () => { setSuggestion(null); aiJustification.reset(); acceptJustification.reset(); };

  const state = doc ? (STATUS_LABELS[doc.status] ?? doc.status) : "Inexistente";

  const absent = doc ? null : !canAuthor ? (
        <div className="space-y-3">
          {readOnly && <ReadOnlyNotice />}
          <div className="rounded-xl border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">O DFD deste processo ainda não foi elaborado.</div>
        </div>
  ) : (
        <div className="space-y-4">
          {(() => {
            const manual = (
              <div className="space-y-4">
          {/* Criar do zero */}
          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="mb-1 font-medium text-foreground">Criar DFD do zero</h2>
            <p className="mb-3 text-sm text-muted-foreground">
              O sistema estrutura um rascunho editável com as seções do DFD (Lei nº 14.133/2021, art. 12, VII, e art. 18, I).
              Você revisa e complementa antes de salvar.
            </p>
            <button
              type="button"
              onClick={() => processId && generateDFD.mutate(sx({ processId, idempotencyKey: dfdKey }))}
              disabled={!processId || generateDFD.isPending}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
            >
              {generateDFD.isPending ? "Criando..." : "Criar DFD do zero"}
            </button>
            {generateDFD.isError && (
              <p className="mt-2 text-sm text-destructive">
                {domainErrorMessage(generateDFD.error?.message, "Falha ao criar o DFD.")}
              </p>
            )}
          </div>
          {!ingestionEnabled && (
            <div className="rounded-xl border border-border bg-card p-5">
              <h2 className="mb-1 font-medium text-foreground">{LEGACY_DFD_REGISTER_TITLE}</h2>
              <p className="mb-3 text-sm text-muted-foreground">{LEGACY_DFD_REGISTER_NOTE}</p>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <label className="flex flex-1 flex-col text-sm">
                  <span className="mb-1 font-medium text-foreground">Fonte</span>
                  <select
                    value={source}
                    onChange={(e) => setSource(e.target.value as DFDSource)}
                    className="rounded-lg border border-input bg-background px-3 py-2 text-foreground focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {(Object.keys(SOURCE_LABELS) as DFDSource[]).map((s) => (
                      <option key={s} value={s}>
                        {SOURCE_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => processId && importDFD.mutate(sx({ processId, source }))}
                  disabled={!processId || importDFD.isPending}
                  className="rounded-lg border border-input px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
                >
                  {importDFD.isPending ? LEGACY_DFD_REGISTER_PENDING : LEGACY_DFD_REGISTER_BUTTON}
                </button>
              </div>
              {importDFD.isError && (
                <p className="mt-2 text-sm text-destructive">{LEGACY_DFD_REGISTER_ERROR}</p>
              )}
              {importDFD.isSuccess && (
                <p role="status" className="mt-2 text-sm text-muted-foreground">{legacyDfdRegisteredMessage(SOURCE_LABELS[source])}</p>
              )}
            </div>
          )}
              </div>
            );
            // Sem modelo vinculado a entrada é a de sempre; com modelo, a ação principal é elaborar a minuta (acima).
            return modelBound ? (
              <Disclosure id="dfd-outras-formas" open={otherWays} onToggle={setOtherWays} title="Outras formas de começar"
                hint={ingestionEnabled ? "Rascunho sem o modelo institucional." : "Rascunho sem o modelo institucional ou registro de um DFD existente." + (ingestionCapabilities ? " A importação de arquivo não está habilitada para este órgão." : "")}>
                {manual}
              </Disclosure>
            ) : manual;
          })()}

          {!processId && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Selecione um processo para criar o DFD ou registrar a origem de um DFD existente.
            </p>
          )}
        </div>
  );

  const reviewNotice = doc && (
    <>
          <p className="text-xs text-amber-700 dark:text-amber-300">
            <strong>Revisão obrigatória.</strong> Minuta com as informações já conhecidas do processo. Leia, ajuste o que for preciso e salve.
            {assisted ? " Texto sugerido por IA só entra no DFD se você aceitar." : ""}
          </p>
    </>
  );
  const fieldSources = doc && (
    <>
          {canAuthor && assistFields.length > 0 && (
            <DFDFieldSources fields={assistFields} dirty={dirty} busyKey={reconcilingKey} onAction={onFieldAction} />
          )}
          {assist?.available && (assist.unlinkedItemRows ?? 0) > 0 && (
            <p className="text-xs text-muted-foreground">
              {assist.unlinkedItemRows} linha(s) da tabela de itens deste DFD ainda não estão em “Itens da contratação”.
              Use “Preparar a partir do DFD” naquela aba para aproveitá-las.
            </p>
          )}
          {reconcileField.isError && reconcileField.error?.data?.code !== "CONFLICT" && (
            <p className="text-sm text-destructive">{domainErrorMessage(reconcileField.error?.message, "Falha ao atualizar o campo.")}</p>
          )}
    </>
  );
  const replaceImport = (
    <>
          {/* Rascunho já existe: importar outro DFD exige substituição explícita (confirmação + motivo). */}
          {canAuthor && ingestionEnabled && processId && (
            <DocumentImportPanel kind="dfd" processId={processId} onPromoted={() => { loadedFor.current = null; void invalidate(); }} />
          )}
    </>
  );
  const minuta = doc && (
    <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-foreground">Conteúdo do DFD</span>
            {canAuthor && (
              <div role="group" aria-label="Modo do conteúdo" className="inline-flex rounded-lg border border-border p-0.5 text-xs">
                {([["view", "Ler"], ["edit", "Editar texto"]] as const).map(([m, label]) => (
                  <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}
                    className={`rounded-md px-3 py-1 font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${mode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"}`}>
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {(mode === "view" || !canAuthor) && (
            <div data-testid="dfd-reading" className="max-h-[75vh] overflow-auto rounded-xl border border-border bg-card p-5 shadow-xs sm:p-8">
              <DocumentMarkdownView content={dfdReadingText(draft)} ariaLabel="Minuta do DFD" />
            </div>
          )}
          <textarea
            aria-label="Texto do DFD"
            hidden={mode === "view" || !canAuthor}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            readOnly={!canAuthor}
            rows={18}
            className="w-full rounded-lg border border-input bg-card px-4 py-3 font-mono text-sm leading-7 text-foreground focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
    </>
  );
  const minutaActions = doc && (
    <>
          {editorStale && (
            <div role="alert" data-testid="dfd-editor-stale" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
              O DFD foi atualizado (nova versão) depois que você começou a editar. Suas alterações continuam abaixo e não serão gravadas sobre a nova versão.
              <button type="button" onClick={loadCurrentVersion} className="ml-2 rounded-md border border-amber-500/60 px-2 py-0.5 text-xs font-medium hover:bg-amber-500/20">Carregar a versão atual (descarta minhas alterações)</button>
            </div>
          )}
          {saveConflict && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
              O rascunho mudou desde o carregamento. O conteúdo foi recarregado — revise novamente antes de salvar.
            </div>
          )}
          {canAuthor && <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => processId && doc && saveDFD.mutate(sx({ processId, content: draft, expectedContentHash: base?.hash ?? doc.contentHash, idempotencyKey: saveKey }))}
              disabled={!processId || !draft.trim() || !dirty || editorStale || saveDFD.isPending}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
            >
              {saveDFD.isPending ? "Salvando..." : "Salvar rascunho"}
            </button>
            {assisted && (
              <button
                type="button"
                onClick={onGenerateJustification}
                disabled={!processId || dirty || aiJustification.isPending}
                title={dirty ? "Salve suas alterações antes de gerar a sugestão." : "A IA apenas sugere um texto para comparar com o atual; nada é alterado até você aceitar."}
                className="rounded-lg border border-input px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
              >
                {aiJustification.isPending ? "Gerando sugestão..." : "Sugerir justificativa (IA)"}
              </button>
            )}
            {saveDFD.isSuccess && !saveConflict && (
              <span className="text-sm text-green-700 dark:text-green-400">Rascunho salvo.</span>
            )}
            {saveDFD.isError && saveDFD.error?.data?.code !== "CONFLICT" && (
              <span className="text-sm text-destructive">
                {domainErrorMessage(saveDFD.error?.message, "Falha ao salvar o rascunho.")}
              </span>
            )}
          </div>}
          {suggestion && !isSuggestionObsolete(suggestion, doc.contentHash) && (
            <DFDJustificationSuggestionPanel
              key={suggestion.explanation.executionId}
              suggestion={suggestion}
              docContentHash={doc.contentHash}
              dirty={dirty}
              pending={acceptJustification.isPending}
              errorMessage={acceptJustification.isError && acceptJustification.error?.data?.code !== "CONFLICT" ? domainErrorMessage(acceptJustification.error?.message, "Falha ao registrar a justificativa.") : null}
              onAccept={onAcceptJustification}
              onDiscard={onDiscardSuggestion}
            />
          )}
          {suggestion && isSuggestionObsolete(suggestion, doc.contentHash) && (
            <div role="status" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
              <p>O rascunho do DFD mudou depois que a sugestão foi gerada; ela não pode mais ser aceita. Gere uma nova sugestão para comparar com o texto atual.</p>
              <button type="button" onClick={onDiscardSuggestion} className="rounded-lg border border-input px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">Descartar sugestão</button>
            </div>
          )}
          {acceptedEdited !== null && !suggestion && (
            <p role="status" className="text-xs text-muted-foreground">{acceptedMessage(acceptedEdited)}</p>
          )}
          {acceptJustification.isError && acceptJustification.error?.data?.code === "CONFLICT" && !suggestion && (
            <p role="alert" className="text-sm text-destructive">{domainErrorMessage(acceptJustification.error.message, "Não foi possível aceitar a sugestão.")}</p>
          )}
          {aiJustification.isError && (
            <p className="text-sm text-destructive" role="alert">{domainErrorMessage(aiJustification.error?.message, "Falha ao gerar a sugestão da justificativa.")}</p>
          )}
    </>
  );
  const official = (
    <>
      {/* PROMPT 15.2 — emissão OFICIAL do DFD pelo pipeline governado comum (Licitação e Contratação Direta). O review snapshot é o
          rascunho PERSISTIDO (conteúdo + hash) — edição não salva bloqueia a emissão; o backend revalida tudo. */}
      {doc && (
        <OfficialPromotionSection
          processId={processId}
          kind="dfd"
          reviewSnapshot={{ id: doc.id, kind: "dfd", title: doc.title, content: doc.content, status: doc.status, contentHash: doc.contentHash, updatedAt: String(doc.updatedAt) }}
          hasUnsavedEdits={dirty}
          importedDraft={Boolean(doc.importedOrigin)}
        />
      )}
    </>
  );
  // Importar DFD existente ou ofício: vem primeiro porque o documento é a fonte da minuta assistida.
  const firstImport = !isLoading && !doc && canAuthor && ingestionEnabled && <DocumentImportPanel kind="dfd" processId={processId} defaultOpen={startWithImport} onPromoted={invalidate} />;

  // LICIGOV-FAST-DOC-JOURNEY-01 — na Licitação a minuta fica no centro; a Contratação Direta mantém a tela de sempre (mesmos componentes).
  if (isLicitacao && processId) {
    return (
      <BoundTemplateDraftSection kind="dfd" processId={processId} reference="" onModelBound={setModelBound} onComposed={invalidate} workspace={(api) => (
        <DocumentWorkbench
          kind="dfd" processId={processId} title="DFD — Documento de Formalização da Demanda" basis="Lei nº 14.133/2021, art. 12, VII, e art. 18" status={doc ? DRAFT_STATUS_LABEL[doc.status] ?? doc.status : null}
          draftHash={doc?.contentHash ?? null} update={api.update} onOpenStage={onOpenStage} editorFor={api.editorFor} onOpenDetails={api.openDetails} railTop={api.notices}
          alerts={<>{api.alerts}{doc && readOnly && <ReadOnlyNotice />}{firstImport}</>} minuta={<div className="space-y-3">{minuta}{minutaActions}</div>}
        >
          {isLoading && <div className="h-40 animate-pulse rounded-xl bg-muted" />}
          {reviewNotice}
          {!isLoading && api.details}
          {!isLoading && absent}
          {fieldSources}
          <div className="empty:hidden"><DfdSourceFiles processId={processId} /></div>
          {doc && replaceImport}
          {official}
        </DocumentWorkbench>
      )} />
    );
  }

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">
            DFD — Documento de Formalização da Demanda
          </h1>
          <p className="text-sm text-muted-foreground">Lei nº 14.133/2021, art. 12, VII, e art. 18</p>
        </div>
        <span
          className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
            doc ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
          }`}
        >
          {state}
        </span>
      </div>
      {firstImport}
      {/* HOM-MODEL-JOURNEY-01 — modelo institucional vinculado (quando houver); o editor determinístico abaixo continua. */}
      {processId && <BoundTemplateDraftSection kind="dfd" processId={processId} reference="" onModelBound={setModelBound} onComposed={invalidate} />}
      {processId && <div className="mt-3 empty:hidden"><DfdSourceFiles processId={processId} /></div>}
      <div className="mt-4">
        {isLoading ? (
          <div className="animate-pulse space-y-3">
            <div className="h-24 rounded-xl bg-muted" />
            <div className="h-40 rounded-xl bg-muted" />
          </div>
        ) : !doc ? absent : (
          <div className="space-y-3">
            {readOnly && <ReadOnlyNotice />}
            {reviewNotice}{minuta}{fieldSources}{minutaActions}{replaceImport}
          </div>
        )}
      </div>
      {official}
    </div>
  );
}
