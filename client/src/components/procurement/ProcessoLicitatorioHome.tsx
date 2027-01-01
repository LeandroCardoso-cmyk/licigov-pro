import React from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { LayoutGrid, Rows3, Search } from "lucide-react";
import { ListPagination } from "@/components/ui/ListPagination";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useProcessPermissions } from "@/_core/hooks/useProcessPermissions";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import { trpc } from "../../lib/trpc";
import { latestOfficialSummary, modalityLabel, processStatusLabel, stageLabel } from "../../lib/processDocumentStatus";

/**
 * ProcessoLicitatorioHome — REAL (wired to tRPC).
 *
 * UX: esta é a porta de entrada do domínio Processo Licitatório.
 * A experiência é baseada em REVISÃO/validação, nunca em grandes formulários:
 * o operador escolhe um processo (card) e passa a validar recomendações do servidor.
 *
 * PR B: contraste dark mode via tokens semânticos (bg-card, text-foreground,
 * text-muted-foreground, border-border, bg-primary). Cores funcionais de status
 * (blue/amber/green) preservadas.
 */

const PROCESS_STATUS_CLASSES: Record<string, string> = {
  rascunho: "bg-muted text-muted-foreground",
  em_andamento: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  em_revisao: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  emitido: "bg-green-500/15 text-green-700 dark:text-green-400",
  arquivado: "bg-muted text-muted-foreground",
};

const PAGE_SIZE = 20;

export interface ProcessFilters {
  search: string; year: string; modality: string; stage: string; status: string;
  sort: "atualizacao" | "numero" | "objeto"; direction: "asc" | "desc"; page: number;
}
export const INITIAL_PROCESS_FILTERS: ProcessFilters = {
  search: "", year: "", modality: "", stage: "", status: "", sort: "atualizacao", direction: "desc", page: 1,
};

type ListView = "tabela" | "cartoes";
/** Preferência do aparelho (não é dado do órgão): só o formato da lista. Sem escolha, tela estreita começa em cartões. */
const VIEW_KEY = "licigov:processListView";
function readView(): ListView {
  try {
    const stored = localStorage.getItem(VIEW_KEY);
    return stored === "cartoes" || (stored !== "tabela" && window.matchMedia("(max-width: 767px)").matches) ? "cartoes" : "tabela";
  } catch { return "tabela"; }
}
function storeView(view: ListView): void {
  try { localStorage.setItem(VIEW_KEY, view); } catch { /* preferência opcional */ }
}

type ListedProcess = inferRouterOutputs<AppRouter>["procurementProcess"]["searchProcesses"]["processes"][number];
type Facets = inferRouterOutputs<AppRouter>["procurementProcess"]["searchProcesses"]["facets"];

const SORT_OPTIONS = [
  ["atualizacao:desc", "Atualização mais recente"], ["atualizacao:asc", "Atualização mais antiga"],
  ["numero:desc", "Número, do maior ao menor"], ["numero:asc", "Número, do menor ao maior"], ["objeto:asc", "Objeto, de A a Z"],
] as const;
const FIELD = "h-10 rounded-md border border-input bg-background px-2 text-sm text-foreground focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function FacetSelect({ label, all, value, options, format, onChange }: { label: string; all: string; value: string; options: readonly string[]; format: (v: string) => string; onChange: (v: string) => void }) {
  if (options.length === 0) return null;
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${FIELD} max-sm:min-w-[9rem] max-sm:flex-1`}>
      <option value="">{all}</option>
      {options.map((o) => <option key={o} value={o}>{format(o)}</option>)}
    </select>
  );
}

function FilterBar({ filters, facets, view, onView, onChange }: { filters: ProcessFilters; facets: Facets; view: ListView; onView: (v: ListView) => void; onChange: (patch: Partial<ProcessFilters>) => void }) {
  return (
    <div role="search" aria-label="Buscar processos" className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[16rem] flex-1">
        <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-3 h-4 w-4 text-muted-foreground" />
        <input type="search" aria-label="Buscar por número, objeto ou unidade requisitante" placeholder="Número, objeto ou unidade requisitante" maxLength={120} value={filters.search} onChange={(e) => onChange({ search: e.target.value })} className={`${FIELD} w-full pl-8`} />
      </div>
      <FacetSelect label="Exercício" all="Todos os exercícios" value={filters.year} options={facets.years} format={(v) => v} onChange={(year) => onChange({ year })} />
      <FacetSelect label="Modalidade" all="Todas as modalidades" value={filters.modality} options={facets.modalities} format={modalityLabel} onChange={(modality) => onChange({ modality })} />
      <FacetSelect label="Etapa registrada" all="Todas as etapas" value={filters.stage} options={facets.stages} format={stageLabel} onChange={(stage) => onChange({ stage })} />
      <FacetSelect label="Situação" all="Todas as situações" value={filters.status} options={facets.statuses} format={processStatusLabel} onChange={(status) => onChange({ status })} />
      <select aria-label="Ordenar por" value={`${filters.sort}:${filters.direction}`} onChange={(e) => { const [sort, direction] = e.target.value.split(":") as [ProcessFilters["sort"], ProcessFilters["direction"]]; onChange({ sort, direction }); }} className={FIELD}>
        {SORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <div role="group" aria-label="Formato da lista" className="inline-flex rounded-md border border-input">
        {([["tabela", "Tabela", Rows3], ["cartoes", "Cartões", LayoutGrid]] as const).map(([key, label, Icon]) => (
          <button key={key} type="button" aria-label={label} title={label} aria-pressed={view === key} onClick={() => onView(key)} className={`flex h-[2.375rem] w-10 items-center justify-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${view === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}>
            <Icon aria-hidden="true" className="h-4 w-4" />
          </button>
        ))}
      </div>
    </div>
  );
}

function StatusChip({ status }: { status: string }) {
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${PROCESS_STATUS_CLASSES[status] ?? "bg-muted text-muted-foreground"}`}>{processStatusLabel(status)}</span>;
}

/** Documentos: a versão oficial mais avançada (ledger de emissões) ou, sem emissão, quantas minutas têm conteúdo. Nunca altera a etapa. */
function DocumentsText({ process: p }: { process: ListedProcess }) {
  const official = latestOfficialSummary(p.officialVersions, p.officialEmissions);
  if (official) return <span className="font-medium text-green-700 dark:text-green-300">{official}</span>;
  const drafted = p.draftedKinds?.length ?? 0;
  return <span className="text-muted-foreground">{drafted === 0 ? "Nenhuma minuta" : `${drafted} minuta(s), nenhuma emitida`}</span>;
}

/** Unidade requisitante e modalidade, só quando registradas. */
const secondaryText = (p: ListedProcess): string => [p.requestingUnit, p.modality ? modalityLabel(p.modality) : null].filter(Boolean).join(" · ") || "Unidade e modalidade não registradas";

function ProcessTable({ processes, onOpen }: { processes: readonly ListedProcess[]; onOpen?: (id: string) => void }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-[56rem] text-left text-sm">
        <thead>
          <tr className="border-b border-border text-xs text-muted-foreground">
            {["Processo", "Objeto", "Etapa registrada", "Situação", "Documentos", "Atualizado"].map((h) => <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {processes.map((p) => (
            <tr key={p.id} onClick={() => onOpen?.(p.id)} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/60">
              <th scope="row" className="whitespace-nowrap px-3 py-2 font-semibold">
                <button type="button" onClick={(e) => { e.stopPropagation(); onOpen?.(p.id); }} className="rounded tabular-nums text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">{p.processNumber}</button>
              </th>
              <td className="w-full min-w-[18rem] px-3 py-2">
                <p title={p.object} className="line-clamp-1 text-foreground">{p.object}</p>
                <p className="line-clamp-1 text-xs text-muted-foreground">{secondaryText(p)}</p>
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-xs text-foreground">{stageLabel(p.currentStage)}</td>
              <td className="px-3 py-2"><StatusChip status={p.status} /></td>
              <td className="min-w-[8rem] px-3 py-2 text-xs"><DocumentsText process={p} /></td>
              <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums text-muted-foreground">{new Date(p.updatedAt).toLocaleDateString("pt-BR")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProcessCards({ processes, onOpen }: { processes: readonly ListedProcess[]; onOpen?: (id: string) => void }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
      {processes.map((p) => (
        <button key={p.id} type="button" onClick={() => onOpen?.(p.id)} className="rounded-xl border border-border bg-card p-4 text-left shadow-xs transition-[border-color,box-shadow] hover:border-primary/50 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <div className="mb-1.5 flex items-center justify-between gap-2"><span className="text-base font-bold tabular-nums text-foreground">{p.processNumber}</span><StatusChip status={p.status} /></div>
          <p title={p.object} className="line-clamp-2 text-sm text-foreground/85">{p.object}</p>
          <p className="line-clamp-1 text-xs text-muted-foreground">{secondaryText(p)}</p>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span title="Etapa registrada no processo" className="rounded-md bg-primary/10 px-2 py-0.5 font-medium text-primary">{stageLabel(p.currentStage)}</span>
            <DocumentsText process={p} />
            <span className="tabular-nums text-muted-foreground">{new Date(p.updatedAt).toLocaleDateString("pt-BR")}</span>
          </div>
        </button>
      ))}
    </div>
  );
}

export type ProcessoLicitatorioHomeProps = {
  /** Filtros controlados por quem contém a lista (preserva a busca ao voltar de um processo). */
  filters?: ProcessFilters;
  onFiltersChange?: (filters: ProcessFilters) => void;
  /** Callback ao clicar em "Novo Processo". */
  onCreateProcess?: () => void;
  /** Callback ao abrir um processo existente. */
  onOpenProcess?: (processId: string) => void;
};

export default function ProcessoLicitatorioHome({
  filters,
  onFiltersChange,
  onCreateProcess,
  onOpenProcess,
}: ProcessoLicitatorioHomeProps) {
  // PROMPT 11 / Frente E — criar processo exige operator (createProcess é orgRoleProcedure("operator")).
  const { canAuthor } = useProcessPermissions();
  const [local, setLocal] = React.useState<ProcessFilters>(INITIAL_PROCESS_FILTERS);
  const current = filters ?? local;
  const setFilters = onFiltersChange ?? setLocal;
  const [view, setView] = React.useState<ListView>(readView);
  const search = useDebouncedValue(current.search.trim());
  const { data, isLoading, isFetching, error, refetch } = trpc.procurementProcess.searchProcesses.useQuery({
    search, year: current.year || null, modality: current.modality || null, stage: current.stage || null, status: current.status || null,
    sort: current.sort, direction: current.direction, page: current.page, pageSize: PAGE_SIZE,
  }, { placeholderData: keepPreviousData });
  const hasFilters = Boolean(current.search.trim() || current.year || current.modality || current.stage || current.status);
  const update = (patch: Partial<ProcessFilters>) => setFilters({ ...current, ...patch, page: 1 });
  const changeView = (next: ListView) => { setView(next); storeView(next); };

  return (
    <div className="mx-auto max-w-[92rem] p-4 sm:p-6">
      <div className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Processos Licitatórios
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            DFD → ETP → Pesquisa de Preços → Itens Inteligentes → TR → Edital.
            Comece no ponto em que o processo está; você revisa e decide.
          </p>
        </div>
        {canAuthor && (
        <button
          type="button"
          onClick={onCreateProcess}
          className="shrink-0 self-start rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          + Novo Processo
        </button>
        )}
      </div>

      {isLoading ? (
        <div role="status" aria-label="Carregando processos" className="space-y-2">
          {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-12 animate-pulse rounded-lg border border-border bg-card" />)}
        </div>
      ) : error && !data ? (
        // Primeira carga falhou (sem dados em cache): estado de erro completo.
        <div role="alert" className="rounded-xl border border-destructive/40 bg-card p-6 text-sm text-destructive">
          <p>Não foi possível carregar os processos. Confira a organização selecionada e tente novamente.</p>
          <button type="button" onClick={() => void refetch()} disabled={isFetching} className="mt-3 underline disabled:no-underline disabled:opacity-60">Tentar novamente</button>
        </div>
      ) : (
        <>
          {/* Refetch falhou com dados válidos em cache: aviso NÃO bloqueante; a lista anterior permanece. */}
          {error && (
            <div role="alert" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 dark:text-amber-300">
              <span>Não foi possível atualizar os dados agora. As informações abaixo são da última consulta bem-sucedida.</span>
              <button type="button" onClick={() => void refetch()} disabled={isFetching} className="underline disabled:no-underline disabled:opacity-60">Tentar novamente</button>
            </div>
          )}
          {!data ? null : data.totalAll === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
              <p className="text-muted-foreground">Nenhum processo cadastrado ainda.</p>
              {canAuthor && <button type="button" onClick={onCreateProcess} className="mt-3 text-sm font-medium text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Criar o primeiro processo
              </button>}
            </div>
          ) : (
            <div className="space-y-3">
              <FilterBar filters={current} facets={data.facets} view={view} onView={changeView} onChange={update} />
              <p role="status" className="text-xs text-muted-foreground">
                {data.total} processo(s) encontrado(s){hasFilters ? ` de ${data.totalAll}` : ""}
                {hasFilters && <button type="button" onClick={() => setFilters(INITIAL_PROCESS_FILTERS)} className="ml-2 font-medium text-primary hover:underline">Limpar filtros</button>}
              </p>
              {data.processes.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">Nenhum processo corresponde à busca.</p>
              ) : view === "tabela" ? <ProcessTable processes={data.processes} onOpen={onOpenProcess} /> : <ProcessCards processes={data.processes} onOpen={onOpenProcess} />}
              <ListPagination label="processos" page={data.page} pageCount={data.pageCount} pageSize={PAGE_SIZE} total={data.total} disabled={isFetching} onPage={(page) => setFilters({ ...current, page })} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
