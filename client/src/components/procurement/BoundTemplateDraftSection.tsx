import React from "react";
import DocumentMarkdownView from "@/components/documents/DocumentMarkdownView";
import { trpc } from "../../lib/trpc";
import DemandQuantityNotice from "./DemandQuantityNotice";
import DfdAssistedProposals from "./DfdAssistedProposals";
import type { DfdProposalSet } from "./dfdProposalView";
import DfdComplements from "./DfdComplements";
import RequestingUnitField from "./RequestingUnitField";
import DraftSnapshotExportDialog from "./DraftSnapshotExportDialog";
import Disclosure from "./Disclosure";
import type { MinutaUpdate } from "./DocumentCurrencyAlert";
import { dfdPendingSummary } from "./dfdDraftView";
import GovernedFieldsCapture, { type GovernedCapture } from "./GovernedFieldsCapture";
import { ContractingSubjectProvider, useContractingSubject, useSubjectScope } from "./contractingSubjectScope";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { isHumanEditOverwrite, plainMessage } from "@/components/contract-workspace/instrumentFields";
import { REF_LABEL, effectivePins, shortHash, type OfficialPin, type RefKind, type ReferenceView } from "@/lib/directInstructionComposition";
import { BOUND_KIND_LABEL, SECTION_EDITABLE_KINDS, boundComposeRequest, boundDraftTitle, exportSubjectOf, type BoundKind } from "@/lib/boundTemplateComposition";

/**
 * HOM-MODEL-JOURNEY-01 — minuta pelo MODELO INSTITUCIONAL VINCULADO na jornada existente (DFD, ETP, TR, Relatório de Pesquisa e Contrato),
 * pelo MOTOR DOCUMENTAL COMPARTILHADO:
 *  - modelo vinculado (revisão exata) lido do servidor — a mesma resolução da composição; sem vínculo ⇒ condição explícita e a jornada
 *    atual continua (nunca troca silenciosa de modelo);
 *  - a pessoa escolhe a versão oficial EXATA de cada documento citado (o servidor nunca escolhe "a última");
 *  - compor/recompor pela rota comum `institutionalTemplates.compose.generate` (M1, idempotência, CAS, confirmação ao substituir edição
 *    humana); pendências preservadas como `[REVISAR: …]`; exportação pela rota comum.
 * Compor a minuta NÃO emite, NÃO publica e NÃO altera etapa. Só a ação "Elaborar minuta assistida" chama IA (LICIGOV-FAST MINUTA ASSISTIDA 01): as
 * propostas aparecem na própria minuta, marcadas com a origem, e nada é registrado; sem IA a composição determinística continua disponível.
 */
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `btd-${Date.now()}-${Math.random().toString(36).slice(2)}`);

type Props =
  | { kind: Exclude<BoundKind, "contrato" | "rescisao">; processId: string; reference: string; onComposed?: () => void | Promise<unknown> }
  | { kind: "contrato" | "rescisao"; contractId: string; reference: string; onComposed?: () => void | Promise<unknown> };

/** LICIGOV-FAST-DOC-JOURNEY-01 — partes desta seção para a tela que põe a minuta no centro (jornada da Licitação). Sem `workspace`, nada muda. */
export interface BoundWorkspaceApi {
  /** Recomposição canônica com os dados atuais (`null` ⇒ sem modelo, sem minuta do modelo ou sem permissão). */
  readonly update: MinutaUpdate | null;
  /** Bloqueios, confirmação de substituição e resultado da última ação: sempre visíveis. */
  readonly alerts: React.ReactNode;
  /** Aviso de quantidade (DFD), ao lado do texto. */
  readonly notices: React.ReactNode;
  /** Minuta com leitura/edição nesta seção (só Pesquisa de Preços); nas demais o editor é o da etapa. */
  readonly minuta: React.ReactNode;
  /** Sem minuta: a elaboração, aberta. Com minuta: dados, propostas, documentos citados e modelo, recolhidos. */
  readonly details: React.ReactNode;
  readonly draft: { readonly contentHash: string } | null;
  /** Campo governado de uma pendência registrada por este documento. */
  readonly editorFor: (row: { readonly key: string }) => React.ReactNode | null;
  readonly openDetails: () => void;
}

export default function BoundTemplateDraftSection(props: Props & { onModelBound?: (bound: boolean) => void; workspace?: (api: BoundWorkspaceApi) => React.ReactNode }) {
  const scoped = useSubjectScope();
  const utils = trpc.useUtils();
  const { kind: scopedKind } = useContractingSubject();
  const { hasRole } = useOrgRole();
  const canAuthor = hasRole("operator");
  const [chosen, setChosen] = React.useState<Partial<Record<RefKind, OfficialPin>>>({});
  const isContract = props.kind === "contrato" || props.kind === "rescisao";
  const procId = "processId" in props ? props.processId : "";
  const prep = trpc.procurementProcess.boundTemplateComposition.useQuery(
    scoped({ processId: procId, documentKind: (isContract ? "dfd" : props.kind) as Exclude<BoundKind, "contrato" | "rescisao"> }),
    { enabled: !isContract && !!(props as { processId?: string }).processId, retry: false },
  );
  const contract = trpc.contractWorkspace.templateComposition.useQuery({ contractId: isContract ? props.contractId : "", kind: props.kind === "rescisao" ? "rescisao" : "contrato" }, { enabled: isContract, retry: false });
  const base = isContract ? contract : prep;
  const references = (base.data?.references ?? []) as ReferenceView[];
  const pins = effectivePins(references, chosen);
  const pinned = Object.keys(pins).length > 0;
  const withPins = trpc.procurementProcess.boundTemplateComposition.useQuery(
    scoped({ processId: procId, documentKind: (isContract ? "dfd" : props.kind) as Exclude<BoundKind, "contrato" | "rescisao">, officialPins: pins }),
    { enabled: !isContract && pinned, retry: false },
  );
  const view = !isContract && pinned ? (withPins.data ?? base.data) : base.data;

  const compose = trpc.institutionalTemplates.compose.generate.useMutation();
  const propose = trpc.procurementProcess.proposeDocumentFields.useMutation();
  const [proposalSet, setProposalSet] = React.useState<DfdProposalSet | null>(null);
  const proposeKey = React.useRef<string | null>(null);
  /** Proposta a usar quando a pessoa confirmar a substituição da minuta editada. */
  const pendingExecution = React.useRef<string | null>(null);
  const [assisting, setAssisting] = React.useState(false);
  const save = trpc.procurementProcess.saveReviewableDraft.useMutation();
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [needsReplaceConfirm, setNeedsReplaceConfirm] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [referencesOpen, setReferencesOpen] = React.useState<boolean | null>(null);
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [modelOpen, setModelOpen] = React.useState(false);
  const [divergencesOpen, setDivergencesOpen] = React.useState(false);
  const editKey = React.useRef<string | null>(null);
  // LICIGOV-FAST-UX-01 — a edição nasce de uma versão EXATA (hash + texto). Se a minuta persistida mudar (ex.: recomposição), o editor não fica com
  // o texto antigo: sem alteração local ele acompanha a nova versão; com alteração local mantém o texto, avisa e só oferece carregar a nova versão.
  const [editBase, setEditBase] = React.useState<{ hash: string; content: string } | null>(null);
  const liveDraft = view?.draft ?? null;
  const editStale = editing !== null && editBase !== null && !!liveDraft && liveDraft.contentHash !== editBase.hash;
  React.useEffect(() => {
    if (!editStale || !liveDraft || liveDraft.content === null) return;
    if (editing === editBase!.content) { setEditing(liveDraft.content); setEditBase({ hash: liveDraft.contentHash, content: liveDraft.content }); editKey.current = null; }
  }, [editStale, liveDraft?.contentHash]);
  const reloadEdit = () => { if (liveDraft?.content != null) { setEditing(liveDraft.content); setEditBase({ hash: liveDraft.contentHash, content: liveDraft.content }); editKey.current = null; } };
  const stopEdit = () => { setEditing(null); setEditBase(null); editKey.current = null; };

  // LICIGOV-FAST MINUTA PRIMEIRO — a mesma ordem em todos os documentos: elaborar, minuta, citações e pendências recolhidas (contadas uma vez).
  // DFD, ETP e TR têm ainda as propostas assistidas e o editor da própria etapa.
  const fastKind = props.kind === "dfd" || props.kind === "etp" || props.kind === "tr" || props.kind === "projeto_basico" ? props.kind : null;
  // MINUTA-REUSE-01 — a Pesquisa de Preços também confere e registra propostas; editor e avisos próprios continuam como estavam. Projeto Básico: sem IA.
  const proposalKind = (fastKind === "projeto_basico" ? null : fastKind) ?? (props.kind === "pesquisa_precos" ? props.kind : null);
  const modelBound = view?.model.status === "BOUND";
  // Propostas que já estão na minuta (elaborada antes ou por outra pessoa): conferidas e registradas sem repetir a leitura por IA.
  const storedAssist = (view as { assist?: { executionId: string | null; current: boolean } | null } | undefined)?.assist ?? null;
  const storedId = proposalKind && scopedKind === "licitacao" && canAuthor && storedAssist?.current && proposalSet?.assistedDraftId !== storedAssist.executionId ? storedAssist.executionId : null;
  const stored = trpc.procurementProcess.assistedProposals.useQuery({ processId: procId, executionId: storedId ?? "" }, { enabled: !!storedId, retry: false, staleTime: Infinity });
  const providedSet = storedId ? (stored.data as DfdProposalSet | null | undefined) ?? null : proposalSet;
  React.useEffect(() => { props.onModelBound?.(modelBound); }, [modelBound]);

  // As releituras da tela que hospeda a minuta começam JUNTO com as desta seção: em sequência, o painel de emissão ficava com o resumo
  // anterior (e sem sinal de atualização) enquanto esta seção relia a composição.
  const refresh = async () => {
    // Registrar um dado não muda a minuta, mas muda a atualidade e as pendências dela.
    if (props.workspace) { void utils.procurementProcess.documentCurrency.invalidate({ processId: procId }); void utils.procurementProcess.processReview.invalidate({ processId: procId }); }
    await Promise.all([props.onComposed?.(), base.refetch(), pinned ? withPins.refetch() : Promise.resolve()]);
  };

  // Com a tela da minuta, a leitura desta seção nunca esconde o texto: só as ações do modelo ficam à espera.
  const without = (alerts: React.ReactNode) => (props.workspace
    ? <>{props.workspace({ update: null, alerts, notices: null, minuta: null, details: null, draft: null, editorFor: () => null, openDetails: () => undefined })}</> : <>{alerts}</>);
  if (base.isLoading) return without(<div className="h-16 animate-pulse rounded-lg bg-muted" />);
  if (base.error) return without(<p role="alert" className="text-xs text-red-700 dark:text-red-300">{plainMessage(base.error.message)}</p>);
  if (!view) return without(null);
  const { model, preflight, draft, review } = view;
  const label = BOUND_KIND_LABEL[props.kind];
  const processId = view.processId;
  // Documento oficial emitido e ainda não escolhido: a escolha é da pessoa, então o bloco vem aberto.
  const selectable = references.some((r) => r.current && !pins[r.kind]);
  // Contrato: os dados só são registrados aqui quando têm registro próprio (origem na Contratação Direta); nos demais, a pendência só é indicada.
  const governedTarget = (view as { governedTarget?: { kind: string; contractId: string } | null }).governedTarget?.kind;
  const captureTarget = !isContract ? {} : governedTarget === "contract_extinction" ? { extinctionContractId: props.contractId } : governedTarget === "contract_minute" ? { minuteContractId: props.contractId } : {};
  const capturable = !isContract || Object.keys(captureTarget).length > 0;
  // Grupo excludente sem ramo: o servidor devolve as decisões que o controlam entre os campos a registrar.
  const choices = (view.governed?.blockingFields ?? []).filter((f) => f.type === "boolean").map((f) => f.label);
  const canCompose = canAuthor && view.canCompose && !compose.isPending && !assisting;
  const assist = (view as { assist?: { available: boolean; executionId: string | null; suggestions: number; current: boolean } | null }).assist ?? null;
  const keptExecution = assist?.current ? assist.executionId : null;
  const assistedStale = !!assist?.executionId && !assist.current;

  const doCompose = async (confirmReplace: boolean, execution: string | null = keptExecution, okText?: string) => {
    setNotice(null);
    try {
      // A rota comum identifica o sujeito pelo id (âncora tipada no servidor): o pedido não leva `subjectKind`.
      const r = await compose.mutateAsync(boundComposeRequest({
        kind: props.kind, processId, title: boundDraftTitle(props.kind, props.reference), pins, draftHash: draft?.contentHash ?? null, confirmReplace, aiExecutionId: execution,
        ...(isContract ? { contractId: props.contractId, legalOpinionId: (view as { legalOpinionId?: string | null }).legalOpinionId ?? null } : {}),
      }));
      setNeedsReplaceConfirm(false);
      await refresh();
      setNotice({ kind: "ok", text: okText ? okText : r.replayed ? "A minuta já corresponde aos dados atuais." : draft ? "Minuta recomposta pelo modelo; a versão anterior fica no histórico." : "Minuta elaborada pelo modelo institucional. Revise as pendências antes de qualquer emissão." });
    } catch (e) {
      const err = e as { message?: string };
      if (isHumanEditOverwrite(err.message)) { pendingExecution.current = execution; setNeedsReplaceConfirm(true); return; }
      // Resposta perdida ou conflito: o servidor pode já ter outra versão. Relê para a emissão não ficar disponível sobre o texto anterior.
      await refresh();
      setNotice({ kind: "error", text: plainMessage(err.message) ?? "Não foi possível elaborar a minuta." });
    }
  };

  const doAssist = async () => {
    setNotice(null);
    setAssisting(true);
    try {
      let set: DfdProposalSet;
      try {
        set = await propose.mutateAsync(scoped({ processId: processId!, documentKind: props.kind as "dfd", idempotencyKey: (proposeKey.current ??= newKey()) })) as DfdProposalSet;
        proposeKey.current = null;
      } catch (e) {
        const err = e as { message?: string; data?: { code?: string } };
        // Resposta do servidor encerra a tentativa; queda de rede ou pedido em andamento repete a MESMA chave (sem segunda chamada de IA).
        if (err.data?.code && !/GENERATION_IN_PROGRESS/.test(err.message ?? "")) proposeKey.current = null;
        const why = plainMessage(err.message) ?? "A IA não respondeu.";
        // Sem IA a minuta sai com os dados do processo; a que já existe não é tocada.
        if (!draft) await doCompose(false, null, `Minuta elaborada só com os dados do processo, sem sugestões da IA. ${why}`);
        else setNotice({ kind: "error", text: `${why} A minuta atual foi mantida.` });
        return;
      }
      const n = set.proposals.length;
      // Nada novo a mostrar sobre minuta existente: ela fica como está (recompor retiraria as sugestões anteriores sem a pessoa pedir).
      if (n === 0 && draft) { setNotice({ kind: "ok", text: "A IA não encontrou o que propor. A minuta atual foi mantida." }); return; }
      setProposalSet(set);
      await doCompose(false, n > 0 ? set.assistedDraftId ?? null : null, n > 0
        ? `Minuta assistida elaborada com ${n} ${n === 1 ? "sugestão marcada" : "sugestões marcadas"} para conferência. Nada foi registrado no processo.`
        : "A IA não encontrou o que propor; a minuta foi elaborada só com os dados do processo.");
    } finally { setAssisting(false); }
  };

  const doSave = async () => {
    if (!draft || editing === null || props.kind !== "pesquisa_precos") return;
    setNotice(null);
    const idempotencyKey = (editKey.current ??= newKey());
    try {
      await save.mutateAsync(scoped({ processId, kind: "pesquisa_precos" as const, content: editing, expectedContentHash: draft.contentHash, idempotencyKey }));
      editKey.current = null;
      stopEdit();
      await refresh();
      setNotice({ kind: "ok", text: "Alterações da minuta registradas (histórico preservado)." });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) editKey.current = null;
      setNotice({ kind: "error", text: err.data?.code === "CONFLICT" ? "A minuta mudou desde que você a abriu. Nada foi gravado: recarregue e refaça a alteração." : plainMessage(err.message) ?? "Não foi possível salvar." });
    }
  };

  const workspace = props.workspace;
  const headerEl = (<>
      <header className="space-y-1">
        <h3 className="text-base font-semibold text-foreground">{label} — minuta pelo modelo institucional</h3>
        {model.status === "BOUND" ? (
          <p className="text-xs text-muted-foreground" data-testid="bound-template-model">
            Modelo vinculado: <span className="font-medium text-foreground">{model.displayName}</span> — revisão {model.revision} · controle {shortHash(model.semanticHash)}
          </p>
        ) : (
          <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="bound-template-unavailable">
            Modelo institucional não aplicado: {plainMessage(model.reason)} {props.kind === "projeto_basico" ? "Sem modelo adotado pelo órgão, o Projeto Básico não é elaborado nem emitido nesta tela; as peças técnicas continuam podendo ser registradas." : "A elaboração atual desta tela continua disponível e não usa modelo institucional."}
          </p>
        )}
      </header>
  </>);
  const blockedEl = (<>
      {preflight?.status === "BLOCKED" && (
        <ul className="space-y-1 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200" data-testid="bound-template-blocked">
          {preflight.issues.slice(0, 6).map((i, n) => <li key={n}>{i.code === "CHOICE_NOT_EXACTLY_ONE" && choices.length > 0 ? `Falta uma decisão para elaborar a minuta: ${choices.join("; ")}.` : plainMessage(i.message) || i.code}</li>)}
        </ul>
      )}
  </>);
  const quantityEl = (<>
      {model.status === "BOUND" && props.kind === "dfd" && view.itemsQuantity && (
        <DemandQuantityNotice processId={processId} view={view.itemsQuantity} onRecorded={refresh} />
      )}
  </>);
  const cannotEl = (<>
      {model.status === "BOUND" && !view.canCompose && view.compositionBlockedReason && preflight?.status !== "BLOCKED" && (
        <p className="text-xs text-amber-700 dark:text-amber-300">{plainMessage(view.compositionBlockedReason)}</p>
      )}
  </>);
  const replaceEl = (<>
          {needsReplaceConfirm && (
            <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              A minuta atual tem conteúdo de outra origem ou alterações feitas por pessoa. Recompor substitui o texto atual (a versão anterior fica no histórico).
              <button type="button" onClick={() => void doCompose(true, pendingExecution.current)} className="ml-2 font-medium underline">Substituir e recompor</button>
            </div>
          )}
  </>);
  const composeEl = (<>
      {canAuthor && model.status === "BOUND" && view.canCompose && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {assist?.available && (
            <button type="button" disabled={!canCompose} onClick={() => void doAssist()} data-testid={`${props.kind}-assisted-draft`}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
              {assisting ? "Elaborando com IA…" : assist.executionId ? "Refazer minuta assistida" : "Elaborar minuta assistida"}
            </button>
          )}
          <button type="button" disabled={!canCompose} onClick={() => void doCompose(false)}
            className={assist?.available
              ? "rounded-md border border-input px-3 py-2 text-sm font-medium hover:bg-accent disabled:pointer-events-none disabled:text-muted-foreground"
              : "rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"}>
            {compose.isPending && !assisting ? "Elaborando…" : draft ? "Recompor minuta pelo modelo" : "Elaborar minuta pelo modelo"}
          </button>
          {(assist?.suggestions ?? 0) > 0 && (
            <button type="button" disabled={!canCompose} onClick={() => void doCompose(false, null, "Sugestões da IA retiradas da minuta; a versão anterior fica no histórico.")} className="text-xs font-medium underline disabled:text-muted-foreground">Retirar sugestões da IA</button>
          )}
          {!workspace && replaceEl}
          <p className="text-2xs text-muted-foreground">
            {assist?.available ? "A minuta assistida faz uma chamada de IA: lê o documento importado e os dados do processo e marca cada sugestão para conferência. " : ""}
            Elaborar a minuta pelo modelo não emite, não publica, não altera a etapa e não usa IA.
          </p>
        </div>
      )}
  </>);
  const unitEl = (<>
      {!isContract && scopedKind === "licitacao" && model.status === "BOUND" && (props.kind === "dfd" || view.governed?.contextFields?.some((f) => f.destination === "requesting_unit")) && (
        <RequestingUnitField processId={processId!} onRecorded={refresh} />
      )}
  </>);
  const proposalsEl = (<>
      {/* Propostas no ETP, no TR e na Pesquisa de Preços: só na Licitação (na Contratação Direta, o painel continua restrito ao DFD). */}
      {proposalKind && (proposalKind === "dfd" || scopedKind === "licitacao") && canAuthor && model.status === "BOUND" && draft?.status !== "aprovado" && view.governed && view.governed.blockingFields.length + (view.governed.contextFields?.length ?? 0) > 0 && (
        <DfdAssistedProposals key={processId} kind={proposalKind} processId={processId!} governed={view.governed} onRecorded={refresh} onCompose={() => doCompose(false)} provided={providedSet} viaAssistedDraft={!!assist?.available && !assist.executionId} />
      )}
  </>);
  const changedEl = (<>
      {fastKind && model.status === "BOUND" && draft?.composedByTemplate && !view.itemsQuantity?.draftOutdated && review?.issues.some((i) => i.code === "SOURCE_CHANGED") && (
        <p role="status" data-testid={`${fastKind}-source-changed`} className="text-xs text-amber-700 dark:text-amber-300">Há dados do processo mais recentes do que esta minuta. Recomponha para incluí-los; nada é alterado automaticamente.</p>
      )}
  </>);
  const staleEl = (<>
      {assistedStale && (
        <p role="status" data-testid={`${props.kind}-assisted-stale`} className="text-xs text-amber-700 dark:text-amber-300">O documento importado ou os dados do processo mudaram depois das sugestões da IA que estão na minuta. Ao recompor, elas saem; para obter novas, refaça a minuta assistida.</p>
      )}
  </>);
  const noticeEl = (<>
      {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-red-700 dark:text-red-300" : "text-green-700 dark:text-green-300"}`}>{notice.text}</p>}
  </>);
  const currentEl = (<>
      {draft && (
        <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-4" data-testid="bound-template-current">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {draft.title} · {draft.composedByTemplate ? "composta pelo modelo institucional" : "minuta de outra origem (sem vínculo de composição)"} · controle {shortHash(draft.contentHash)}
            </p>
            <span className="flex gap-2">
              <button type="button" onClick={() => setExportOpen(true)} className="rounded-md border border-input bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent">Exportar PDF/DOCX</button>
              {canAuthor && SECTION_EDITABLE_KINDS.has(props.kind) && editing === null && draft.content !== null && (
                <button type="button" onClick={() => { setEditing(draft.content); setEditBase({ hash: draft.contentHash, content: draft.content as string }); editKey.current = null; }} className="rounded-md border border-input bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent">Revisar texto</button>
              )}
            </span>
          </div>
          {review && review.unresolvedMarkers > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="bound-template-markers">
              {review.unresolvedMarkers} trecho(s) [REVISAR] no texto — revisão humana obrigatória; a emissão é bloqueada enquanto existirem.
            </p>
          )}
          {!SECTION_EDITABLE_KINDS.has(props.kind) && !isContract && !fastKind && <p className="text-2xs text-muted-foreground">A revisão do texto continua no editor desta tela.</p>}
          {editing !== null ? (
            <div className="space-y-2">
              {editStale && (
                <div role="alert" data-testid="bound-template-stale" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
                  A minuta foi atualizada (nova versão, controle {shortHash(liveDraft!.contentHash)}) depois que você começou a editar. Suas alterações continuam abaixo e NÃO serão gravadas sobre a nova versão.
                  <button type="button" onClick={reloadEdit} className="ml-2 rounded-md border border-amber-400 px-2 py-0.5 font-medium hover:bg-amber-100 dark:hover:bg-amber-900">Carregar a nova versão (descarta minhas alterações)</button>
                </div>
              )}
              <textarea aria-label="Texto da minuta" value={editing} onChange={(e) => setEditing(e.target.value)} rows={16} className="w-full rounded-lg border border-input bg-card px-4 py-3 font-mono text-sm leading-7" />
              <div className="flex gap-2">
                <button type="button" disabled={editStale || save.isPending || editing === (editBase?.content ?? draft.content) || !editing.trim()} onClick={() => void doSave()}
                  className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground">{save.isPending ? "Salvando…" : "Salvar alterações"}</button>
                <button type="button" onClick={stopEdit} className="rounded-md border border-input px-3 py-1.5 text-sm font-medium hover:bg-accent">Cancelar</button>
              </div>
            </div>
          ) : (SECTION_EDITABLE_KINDS.has(props.kind) || isContract) && draft.content ? (
            <div className="max-h-[70vh] overflow-auto rounded-lg border border-border bg-card p-5 sm:p-8"><DocumentMarkdownView content={draft.content} ariaLabel="Minuta elaborada" /></div>
          ) : null}
          {/* No DFD, no ETP e no TR o aviso de revisão obrigatória já acompanha a minuta, logo abaixo. */}
          {!fastKind && <p className="text-2xs text-muted-foreground">{view.reviewNotice}</p>}
        </div>
      )}
  </>);
  const referencesEl = (<>
      {model.status === "BOUND" && references.length > 0 && (
        <Disclosure id={`${props.kind}-documentos-citados`} open={referencesOpen ?? selectable} onToggle={setReferencesOpen} title={`Documentos citados (${references.length})`}
          hint={selectable ? "Há versão oficial disponível para escolher." : "Sem versão oficial escolhida, a citação fica como pendência na minuta."}>
          {references.map((r) => (
            <label key={r.kind} className="block text-xs text-foreground">
              <span className="font-medium">{REF_LABEL[r.kind]}{r.required ? "" : " (somente se elaborado)"}</span>
              {r.current ? (
                <select className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm" disabled={!canAuthor}
                  value={pins[r.kind] ? r.current.documentId : ""}
                  onChange={(e) => setChosen((c) => ({ ...c, [r.kind]: e.target.value && r.current ? { documentId: r.current.documentId, version: r.current.version, contentHash: r.current.contentHash } : undefined }))}>
                  <option value="">— selecione a versão oficial —</option>
                  <option value={r.current.documentId}>{r.current.title} — versão oficial {r.current.version} · {shortHash(r.current.contentHash)}</option>
                </select>
              ) : (
                <span className="mt-1 block text-amber-700 dark:text-amber-300">Sem versão oficial emitida neste processo.{r.required ? " A emissão exige a versão oficial exata; nenhuma é presumida." : ""}</span>
              )}
            </label>
          ))}
        </Disclosure>
      )}
  </>);
  const complementsEl = (<>
      {model.status === "BOUND" && (
        <DfdComplements kind={props.kind} processId={processId} governed={capturable ? view.governed : null} target={captureTarget} gaps={preflight?.status === "READY_FOR_COMPOSITION" ? preflight : null} blocked={preflight?.status === "BLOCKED"} onRecorded={refresh} />
      )}
  </>);
  const divergencesEl = (<>
      {fastKind && model.status === "BOUND" && (view as { textDivergences?: GovernedCapture | null }).textDivergences && (
        <Disclosure id={`${fastKind}-divergencias`} open={divergencesOpen} onToggle={setDivergencesOpen}
          title={`Texto diferente do documento anterior (${(view as { textDivergences: GovernedCapture }).textDivergences.blockingFields.length})`}
          hint={`${(view as { textDivergences: GovernedCapture }).textDivergences.blockingFields.map((f) => f.label).join("; ")}. O texto deste documento foi mantido.`}>
          <GovernedFieldsCapture processId={processId} governed={(view as { textDivergences: GovernedCapture }).textDivergences} onRecorded={refresh} testId={`${fastKind}-text-divergences`}
            legend="Textos registrados que diferem do documento anterior" note="A diferença pode ser intencional. Se quiser, use o texto do documento anterior ou ajuste o atual, registre e recomponha a minuta." />
        </Disclosure>
      )}
  </>);
  const exportingEl = (<>
      {exportOpen && draft && processId && (
        // Contrato derivado da Direta: o sujeito tipado do processo de origem é declarado ao servidor (a Licitação mantém o payload inalterado).
        <ContractingSubjectProvider kind={isContract && view.subjectKind === "direta" ? "direta" : scopedKind}>
          <DraftSnapshotExportDialog processId={processId} kind={props.kind} subject={exportSubjectOf(props.kind, isContract ? props.contractId : undefined)} open onOpenChange={(o) => { if (!o) setExportOpen(false); }} />
        </ContractingSubjectProvider>
      )}
  </>);

  if (!workspace) return (
    <section aria-label={`Minuta pelo modelo institucional — ${label}`} className="mt-4 space-y-4 rounded-xl border border-border bg-card p-5 shadow-xs" data-testid={`bound-template-${props.kind}`}>
      {headerEl}{blockedEl}{quantityEl}{cannotEl}{composeEl}{unitEl}{proposalsEl}{changedEl}{staleEl}{noticeEl}{currentEl}{referencesEl}{complementsEl}{divergencesEl}{exportingEl}
    </section>
  );

  // ── Minuta no centro (jornada da Licitação) ──
  const bound = model.status === "BOUND";
  const pendingHere = dfdPendingSummary(capturable ? view.governed?.blockingFields ?? [] : [], preflight?.status === "READY_FOR_COMPOSITION" ? preflight : null, view.governed?.elsewhere).total;
  const openDetails = () => { setDetailsOpen(true); window.setTimeout(() => document.getElementById(`${props.kind}-dados`)?.scrollIntoView({ block: "center" }), 0); };
  const editorFor = (row: { readonly key: string }): React.ReactNode | null => {
    const field = bound && capturable ? view.governed?.blockingFields.find((f) => f.name === row.key) : undefined;
    if (field) return <GovernedFieldsCapture processId={processId} governed={{ ...view.governed!, blockingFields: [field] }} onRecorded={refresh} testId={`pending-editor-${row.key}`} legend="Registrar no processo" note="O valor fica no processo e vale para todos os documentos. Depois, atualize a minuta." {...captureTarget} />;
    return bound && view.governed?.contextFields?.some((f) => f.name === row.key && f.destination === "requesting_unit") ? <RequestingUnitField processId={processId!} onRecorded={refresh} /> : null;
  };
  const choose = bound && selectable && !!draft && (
    <p role="status" className="rounded-lg border border-border bg-card px-4 py-2 text-sm">Há versão oficial emitida para citar nesta minuta. <button type="button" className="font-medium text-primary underline" onClick={openDetails}>Escolher o documento citado</button></p>
  );
  return (
    <>
      {workspace({
        update: canAuthor && bound && draft?.composedByTemplate && draft.status !== "aprovado" ? { run: () => void doCompose(false, keptExecution, "Minuta atualizada com as fontes atuais; a versão anterior fica no histórico."), busy: compose.isPending || assisting, blocked: view.canCompose ? null : plainMessage(view.compositionBlockedReason ?? undefined) ?? "A recomposição não está disponível agora." } : null,
        alerts: draft ? <>{blockedEl}{cannotEl}{replaceEl}{noticeEl}{choose}</> : null,
        notices: draft ? quantityEl : null, draft, editorFor, openDetails,
        minuta: SECTION_EDITABLE_KINDS.has(props.kind) ? currentEl : null,
        details: (
          <div data-testid={`bound-template-${props.kind}`}>
            {draft ? (
              <div className="space-y-3">
                <Disclosure id={`${props.kind}-dados`} open={detailsOpen} onToggle={setDetailsOpen} title={`Dados e propostas desta minuta${pendingHere ? ` (${pendingHere} ${pendingHere === 1 ? "pendente" : "pendentes"})` : ""}`}
                  hint={props.kind === "projeto_basico" ? "Registrar o que falta e escolher os documentos citados." : "Registrar o que falta, conferir propostas da IA e escolher os documentos citados."}>
                  {unitEl}{proposalsEl}{complementsEl}{divergencesEl}{referencesEl}
                </Disclosure>
                <Disclosure id={`${props.kind}-modelo`} open={modelOpen} onToggle={setModelOpen} title="Modelo e recomposição" hint={bound ? `Modelo vinculado: ${model.displayName}, revisão ${model.revision}.` : "Modelo institucional não aplicado a esta minuta."}>
                  {headerEl}{composeEl}{staleEl}
                  {!SECTION_EDITABLE_KINDS.has(props.kind) && <button type="button" onClick={() => setExportOpen(true)} className="rounded-md border border-input bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent">Exportar uma versão (PDF/DOCX)</button>}
                </Disclosure>
              </div>
            ) : (
              <section aria-label={`Elaborar ${label}`} className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-xs">
                <p className="text-base font-semibold text-foreground" data-testid="minuta-absent">A minuta ainda não foi elaborada.</p>
                {composeEl}{replaceEl}{noticeEl}{blockedEl}{cannotEl}{quantityEl}{unitEl}{proposalsEl}{referencesEl}{complementsEl}{divergencesEl}{headerEl}
              </section>
            )}
            {exportingEl}
          </div>
        ),
      })}
    </>
  );
}
