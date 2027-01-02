import { useEffect, useRef, useState } from "react";
import { useProcessPermissions } from "@/_core/hooks/useProcessPermissions";
import ReadOnlyNotice from "@/components/procurement/ReadOnlyNotice";
import { trpc } from "@/lib/trpc";
import {
  ChevronRight,
  ArrowLeft,
  FileText,
  FileSearch,
  ListChecks,
  ListOrdered,
  FileSignature,
  ScrollText,
  DraftingCompass,
  Gauge,
} from "lucide-react";
import ProcessoLicitatorioHome, { INITIAL_PROCESS_FILTERS, type ProcessFilters } from "@/components/procurement/ProcessoLicitatorioHome";
import NovoProcessoWizard from "@/components/procurement/NovoProcessoWizard";
import ProcessOverview from "@/components/procurement/ProcessOverview";
import DFDWorkspace from "@/components/procurement/DFDWorkspace";
import PesquisaPrecosWorkspace from "@/components/procurement/PesquisaPrecosWorkspace";
import ItemIntelligenceWorkspace from "@/components/procurement/ItemIntelligenceWorkspace";
import ProcurementItemsWorkspace from "@/components/procurement/ProcurementItemsWorkspace";
import ETPWorkspace from "@/components/procurement/ETPWorkspace";
import TRWorkspace from "@/components/procurement/TRWorkspace";
import ProjetoBasicoWorkspace from "@/components/procurement/ProjetoBasicoWorkspace";
import EditalWorkspace from "@/components/procurement/EditalWorkspace";
import ProcurementItemPanel, { ITEM_PANEL_TITLE_ID } from "@/components/procurement/ProcurementItemPanel";
import { processIdFromSearch, processRouteSearch, tabFromSearch } from "@shared/operationalCalendar";
import { startTargetFor } from "@/components/procurement/startOptions";
import DocumentJourneyBar from "@/components/procurement/DocumentJourneyBar";
import { useJourneyExport } from "@/components/procurement/useJourneyExport";
import { canLeaveStage, isJourneyKind, journeyKindsOf, journeyStates, unsavedLeaveMessage } from "@/lib/documentJourney";
import { useLeaveGuard } from "@/lib/leaveGuard";
import { useProcessCurrency } from "@/components/procurement/useDocumentCurrency";
import { exportCurrencyNote } from "@/lib/documentWorkbench";

/**
 * PR B — Processo Licitatório (fluxo canônico, jornada única).
 *
 * Shell/orquestrador do pipeline canônico. Substitui o Dashboard legado na rota
 * `/processos`. Conduz o servidor pela jornada institucional sem URL manual:
 *
 *   Processo Licitatório → listagem → criar/abrir → DFD → ETP → TR → Edital
 *
 * DFD, ETP, TR e Edital NÃO são módulos: são ETAPAS INTERNAS deste processo,
 * expostas como abas do mesmo `processId`. Toda a navegação é por estado local
 * (nenhuma rota nova, nenhuma URL manual). Toda a persistência/regra vive no
 * backend (`procurementProcess.*`, tenantProcedure, fail-closed) — este shell
 * apenas compõe a experiência.
 */

type View = "list" | "new" | "process";

type StageTab =
  | "overview"
  | "dfd"
  | "price"
  | "contract_items"
  | "items"
  | "etp"
  | "tr"
  | "projeto_basico"
  | "edital";

const STAGE_TABS: { key: StageTab; label: string; icon: typeof FileText }[] = [
  { key: "overview", label: "Visão Geral", icon: Gauge },
  { key: "dfd", label: "DFD", icon: FileText },
  { key: "price", label: "Pesquisa de Preços", icon: FileSearch },
  // Área transversal: disponível qualquer que seja a etapa em que o processo começou.
  { key: "contract_items", label: "Itens da contratação", icon: ListOrdered },
  { key: "items", label: "Itens Inteligentes", icon: ListChecks },
  { key: "etp", label: "ETP", icon: FileSignature },
  { key: "tr", label: "TR", icon: ScrollText },
  { key: "projeto_basico", label: "Projeto Básico", icon: DraftingCompass },
  { key: "edital", label: "Edital", icon: FileSignature },
];

const STAGE_TAB_LABELS: Record<StageTab, string> = STAGE_TABS.reduce(
  (acc, t) => ({ ...acc, [t.key]: t.label }),
  {} as Record<StageTab, string>,
);

export default function ProcessoLicitatorio() {
  const utils = trpc.useUtils();
  const perms = useProcessPermissions();
  const [view, setView] = useState<View>("list");
  // Filtros e página da listagem sobrevivem a abrir um processo e voltar.
  const [listFilters, setListFilters] = useState<ProcessFilters>(INITIAL_PROCESS_FILTERS);
  const [activeProcessId, setActiveProcessId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<StageTab>("overview");
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  // Aba cuja importação documental abre expandida (processo iniciado por "Importar DFD/ETP/TR").
  const [importOpenFor, setImportOpenFor] = useState<StageTab | null>(null);

  // Cabeçalho/breadcrumb do processo aberto. Compartilha a query key de
  // `loadProcess` com o ProcessOverview (React Query deduplica), então não há
  // custo extra de rede.
  const processQuery = trpc.procurementProcess.loadProcess.useQuery(
    { processId: activeProcessId ?? "" },
    { enabled: view === "process" && !!activeProcessId },
  );
  const processNumber = processQuery.data?.process?.processNumber ?? null;

  // LICIGOV-FAST PR-1 — jornada DFD → ETP → TR → Edital: estado derivado do MESMO `loadProcess` (sem persistência
  // nova). Edição não salva na etapa aberta é informada pelo workspace e protege a navegação (confirmar ou ficar).
  // Em tela estreita a faixa de abas rola: mantém a etapa aberta visível (só rolagem horizontal da própria faixa).
  const stageNavRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = stageNavRef.current;
    const tab = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && tab) nav.scrollLeft = tab.offsetLeft - nav.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2;
  }, [view, activeTab]);
  const journeyKind = view === "process" && isJourneyKind(activeTab) ? activeTab : null;
  const [stageDirty, setStageDirty] = useState(false);
  // PB-DOC-JOURNEY-01 — TR ou Projeto Básico: a decisão é do processo; a etapa do documento não adotado (e inexistente) não aparece.
  const definitionQuery = trpc.procurementProcess.definitionDocument.useQuery({ processId: activeProcessId ?? "" }, { enabled: view === "process" && !!activeProcessId, retry: false });
  const journeyKinds = journeyKindsOf(definitionQuery.data?.journey, journeyKind);
  const stageTabs = STAGE_TABS.filter((t) => !isJourneyKind(t.key) || journeyKinds.includes(t.key));
  const journeyExport = useJourneyExport(activeProcessId ?? "");
  // LICIGOV-FAST-DOC-JOURNEY-01 — a jornada mostra quais minutas ficaram desatualizadas (mesma leitura da tela da minuta).
  const currency = useProcessCurrency(activeProcessId ?? "", view === "process" && !!journeyKind).documents;
  // ETP/TR/Edital gravam pelo rascunho revisável (não invalidam `loadProcess`): quando o rascunho da etapa aberta
  // muda (gerado, salvo, importado, emitido), relê o processo para a jornada refletir o estado real.
  const draftKind = journeyKind && journeyKind !== "dfd" ? journeyKind : null;
  const draftProbe = trpc.procurementProcess.reviewableDraft.useQuery(
    { processId: activeProcessId ?? "", kind: draftKind ?? "etp" },
    { enabled: !!activeProcessId && !!draftKind },
  );
  const probeDraft = draftProbe.data ? draftProbe.data.draft : undefined;
  const probeKey = probeDraft === undefined ? undefined
    : JSON.stringify(probeDraft ? [probeDraft.status, probeDraft.contentHash, probeDraft.regenerationBlock ?? null] : null);
  const lastProbe = useRef<{ kind: string | null; key: string | undefined }>({ kind: null, key: undefined });
  useEffect(() => {
    const prev = lastProbe.current;
    lastProbe.current = { kind: draftKind, key: probeKey };
    if (prev.kind === draftKind && prev.key !== undefined && probeKey !== undefined && prev.key !== probeKey) void processQuery.refetch();
  }, [draftKind, probeKey]);

  // Edição não salva: menu lateral / Sair (shell), recarregar/fechar a aba e Voltar do navegador pedem confirmação (mesma mensagem).
  useLeaveGuard(stageDirty && journeyKind ? unsavedLeaveMessage(journeyKind) : null);

  /** Sai da etapa aberta só com confirmação quando há edição não salva (cancelar mantém a etapa e o texto). */
  function confirmLeaveStage(): boolean {
    if (!canLeaveStage(stageDirty && journeyKind ? journeyKind : null, (m) => window.confirm(m))) return false;
    setStageDirty(false);
    return true;
  }

  function navigateTab(tab: StageTab) {
    if (tab === activeTab || !confirmLeaveStage()) return;
    setActiveTab(tab);
  }

  function leaveToList() {
    if (confirmLeaveStage()) backToList();
  }

  /**
   * Após criar/atualizar um processo canônico, invalida a listagem E as consultas
   * da Central de Operações — assim o processo recém-criado aparece na Central
   * sem refresh manual (Escopo 3: "processos criados aparecem no Centro de
   * Operações"). A Central lê a MESMA fonte canônica (`procurementProcessesTable`).
   */
  function invalidateProcessSurfaces() {
    utils.procurementProcess.listProcesses.invalidate();
    utils.procurementProcess.searchProcesses.invalidate();
    utils.departmentOperation.dashboard.invalidate();
    utils.departmentOperation.indicators.invalidate();
    utils.departmentOperation.monitoringPanel.invalidate();
    utils.departmentOperation.monitoringPage.invalidate();
    utils.departmentOperation.agenda.invalidate();
  }

  function openProcess(processId: string, tab: StageTab = "overview") {
    setActiveProcessId(processId);
    setActiveTab(tab);
    setOpenItemId(null);
    setStageDirty(false);
    setView("process");
  }

  // Link direto (ex.: evento do Calendário Operacional) e RELOAD: `/processos?processId=…&tab=…` reabre o processo e a aba; o
  // servidor valida o acesso (processo de outra organização ⇒ `process: null` ⇒ volta à lista, abaixo).
  useEffect(() => {
    const id = typeof window !== "undefined" ? processIdFromSearch(window.location.search) : null;
    if (!id) return;
    openProcess(id, tabFromSearch(window.location.search, STAGE_TABS.map((t) => t.key)) ?? "overview");
  }, []);

  // M8 — a URL acompanha o processo e a aba abertos (replaceState: sem nova entrada no histórico; voltar/ESC inalterados).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const target = view === "process" && activeProcessId ? `${window.location.pathname}${processRouteSearch(activeProcessId, activeTab)}` : window.location.pathname;
    if (`${window.location.pathname}${window.location.search}` !== target) window.history.replaceState(window.history.state, "", target);
  }, [view, activeProcessId, activeTab]);

  // Processo inexistente ou de outra organização (link antigo/editado): não fica numa tela vazia.
  const [notFoundNotice, setNotFoundNotice] = useState(false);
  useEffect(() => {
    if (view === "process" && activeProcessId && processQuery.isSuccess && !processQuery.data?.process) {
      setNotFoundNotice(true);
      backToList();
    }
  }, [view, activeProcessId, processQuery.isSuccess, processQuery.data]);

  // Mapeia a forma de início escolhida no wizard para a etapa (aba) inicial — P0 piloto: o processo
  // começa no ponto em que a Prefeitura já está (DFD, ETP, Pesquisa ou TR), sem pré-requisito artificial.
  // Formas "importar_*" abrem a importação já expandida.
  function openForStartOption(processId: string, startOption: string) {
    const { tab, importOpen } = startTargetFor(startOption);
    setImportOpenFor(importOpen ? tab : null);
    openProcess(processId, tab);
  }

  function backToList() {
    setView("list");
    setActiveProcessId(null);
    setOpenItemId(null);
    invalidateProcessSurfaces();
  }

  // ── Listagem ────────────────────────────────────────────────────────────
  if (view === "list") {
    return (
      <div className="page-canvas min-h-full">
        {notFoundNotice && (
          <p role="status" className="mx-6 mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
            Processo não encontrado nesta organização. Selecione um processo da lista.
          </p>
        )}
        <ProcessoLicitatorioHome
          filters={listFilters}
          onFiltersChange={setListFilters}
          onCreateProcess={() => setView("new")}
          onOpenProcess={(id: string) => { setNotFoundNotice(false); openProcess(id); }}
        />
      </div>
    );
  }

  // ── Novo processo ───────────────────────────────────────────────────────
  // PROMPT 11 / Frente E — sem papel de autoria a tela de criação não é oferecida (o backend recusa createProcess).
  if (view === "new" && !perms.loading && !perms.canAuthor) {
    return (
      <div className="page-canvas min-h-full p-6">
        <ReadOnlyNotice />
        <button type="button" className="mt-3 text-sm text-primary underline" onClick={() => setView("list")}>Voltar aos processos</button>
      </div>
    );
  }
  if (view === "new") {
    return (
      <div className="page-canvas min-h-full">
        <div className="border-b border-border bg-card px-6 py-3">
          <Breadcrumb
            trail={[
              { label: "Processo Licitatório", onClick: () => setView("list") },
              { label: "Novo processo" },
            ]}
          />
        </div>
        <NovoProcessoWizard
          onCreated={(processId, startOption) => {
            invalidateProcessSurfaces();
            openForStartOption(processId, startOption);
          }}
        />
      </div>
    );
  }

  // ── Processo aberto (abas de etapa) ───────────────────────────────────────
  return (
    <div className="page-canvas min-h-full">
      {/* Barra de contexto: breadcrumb + voltar */}
      <div className="border-b border-border bg-card px-4 py-3 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <Breadcrumb
            trail={[
              { label: "Processo Licitatório", onClick: leaveToList },
              {
                label: processNumber ?? "Processo",
                onClick: () => navigateTab("overview"),
              },
              { label: STAGE_TAB_LABELS[activeTab] },
            ]}
          />
          <button
            type="button"
            onClick={leaveToList}
            aria-label="Voltar aos processos"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Voltar aos processos</span>
          </button>
        </div>
      </div>

      {/* Abas de etapa (DFD → ETP → TR → Edital + apoio) */}
      <div className="border-b border-border bg-card">
        <nav
          className="flex gap-1 overflow-x-auto px-4"
          aria-label="Etapas do processo"
          ref={stageNavRef}
        >
          {stageTabs.map((tab) => {
            const active = tab.key === activeTab;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => navigateTab(tab.key)}
                aria-current={active ? "page" : undefined}
                className={`inline-flex shrink-0 items-center gap-2 border-b-[3px] px-3.5 py-3.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  active
                    ? "border-primary font-semibold text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <tab.icon className="size-[1.1rem]" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* LICIGOV-FAST PR-1 — jornada documental + exportação individual do documento aberto */}
      {activeProcessId && journeyKind && (
        <DocumentJourneyBar
          current={journeyKind}
          states={journeyStates(processQuery.data?.documents, processQuery.data?.officialVersions, processQuery.data?.officialEmissions, journeyKinds)}
          loading={processQuery.isLoading}
          onNavigate={navigateTab}
          onExport={(action) => void journeyExport.run(journeyKind, action)}
          pendingAction={journeyExport.pending?.kind === journeyKind ? journeyExport.pending.action : null}
          exportBusy={!!journeyExport.pending}
          hasUnsavedEdits={stageDirty}
          outdatedKinds={currency?.filter((c) => c.state === "OUTDATED").map((c) => c.kind)}
          currencyNote={exportCurrencyNote(currency?.find((c) => c.kind === journeyKind))}
        />
      )}

      {/* Conteúdo da etapa ativa */}
      <div>
        {activeProcessId && (
          <StagePanel
            tab={activeTab}
            processId={activeProcessId}
            onOpenItem={setOpenItemId}
            startWithImport={importOpenFor === activeTab}
            onNavigate={navigateTab}
            onDirtyChange={setStageDirty}
          />
        )}
      </div>

      {/* Painel lateral de inteligência do item (drawer à direita) */}
      {openItemId && (
        <ItemDrawer itemId={openItemId} onClose={() => setOpenItemId(null)} />
      )}
    </div>
  );
}

function StagePanel({
  tab,
  processId,
  onOpenItem,
  startWithImport = false,
  onNavigate,
  onDirtyChange,
}: {
  tab: StageTab;
  processId: string;
  onOpenItem: (itemId: string) => void;
  startWithImport?: boolean;
  onNavigate?: (tab: StageTab) => void;
  /** Edição não salva na etapa (DFD/ETP/TR/Edital) — protege a navegação. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  switch (tab) {
    case "overview":
      return <ProcessOverview processId={processId} onOpenStage={(stage) => onNavigate?.(stage)} />;
    case "dfd":
      return <DFDWorkspace processId={processId} onOpenStage={(stage) => onNavigate?.(stage)} startWithImport={startWithImport} onDirtyChange={onDirtyChange} />;
    case "price":
      return <PesquisaPrecosWorkspace processId={processId} onOpenStage={(stage) => onNavigate?.(stage)} onReviewItems={() => onNavigate?.("items")} />;
    case "contract_items":
      return <ProcurementItemsWorkspace processId={processId} onOpenStage={(stage) => onNavigate?.(stage)} />;
    case "items":
      return (
        <ItemIntelligenceWorkspace
          processId={processId}
          onOpenItem={onOpenItem}
          onOpenContractItems={() => onNavigate?.("contract_items")}
        />
      );
    case "etp":
      return <ETPWorkspace processId={processId} onOpenStage={(stage) => onNavigate?.(stage)} startWithImport={startWithImport} onDirtyChange={onDirtyChange} />;
    case "tr":
      return <TRWorkspace processId={processId} onOpenStage={(stage) => onNavigate?.(stage)} startWithImport={startWithImport} onDirtyChange={onDirtyChange} />;
    case "projeto_basico":
      return <ProjetoBasicoWorkspace processId={processId} onOpenStage={(stage) => onNavigate?.(stage)} onDirtyChange={onDirtyChange} />;
    case "edital":
      return <EditalWorkspace processId={processId} onOpenTr={() => onNavigate?.("tr")} onOpenStage={(stage) => onNavigate?.(stage)} onDirtyChange={onDirtyChange} />;
    default:
      return null;
  }
}

/**
 * Drawer do item: o painel (`ProcurementItemPanel`) é o ÚNICO dono do título e do botão Fechar (um cabeçalho só);
 * aqui ficam o fundo, o diálogo acessível (nome pelo título do painel) e o Escape.
 */
export function ItemDrawer({
  itemId,
  onClose,
}: {
  itemId: string;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Foco: entra no diálogo ao abrir e volta ao gatilho ao fechar.
  useEffect(() => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => trigger?.focus();
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Fechar painel do item"
        onClick={onClose}
        className="absolute inset-0 bg-black/40"
      />
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ITEM_PANEL_TITLE_ID}
        className="relative z-10 flex h-full w-full max-w-full sm:max-w-xl lg:max-w-3xl flex-col overflow-y-auto bg-card shadow-xl focus:outline-none"
      >
        <ProcurementItemPanel itemId={itemId} onClose={onClose} />
      </div>
    </div>
  );
}

type Crumb = { label: string; onClick?: () => void };

function Breadcrumb({ trail }: { trail: Crumb[] }) {
  return (
    <nav aria-label="Trilha de navegação" className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-sm">
      {trail.map((crumb, i) => {
        const isLast = i === trail.length - 1;
        // Em telas estreitas o primeiro nível ("Processo Licitatório") sai da trilha: o número do processo e a etapa
        // continuam visíveis e o botão "Voltar" cobre a navegação de retorno (evita sobreposição a 390 px).
        return (
          <span key={i} className={`flex min-w-0 items-center gap-1 ${i === 0 && trail.length > 2 ? "hidden sm:flex" : ""}`}>
            {crumb.onClick && !isLast ? (
              <button
                type="button"
                onClick={crumb.onClick}
                className="truncate whitespace-nowrap rounded font-medium text-muted-foreground transition-colors hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {crumb.label}
              </button>
            ) : (
              <span
                className={`truncate whitespace-nowrap ${isLast ? "font-semibold text-foreground" : "text-muted-foreground"}`}
              >
                {crumb.label}
              </span>
            )}
            {!isLast && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />}
          </span>
        );
      })}
    </nav>
  );
}
