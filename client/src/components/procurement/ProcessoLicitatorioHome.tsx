import React from "react";
import { useProcessPermissions } from "@/_core/hooks/useProcessPermissions";
import { trpc } from "../../lib/trpc";
import { latestOfficialSummary, processStatusLabel, stageLabel } from "../../lib/processDocumentStatus";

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

export type ProcessoLicitatorioHomeProps = {
  /** Callback ao clicar em "Novo Processo". */
  onCreateProcess?: () => void;
  /** Callback ao abrir um processo existente. */
  onOpenProcess?: (processId: string) => void;
};

export default function ProcessoLicitatorioHome({
  onCreateProcess,
  onOpenProcess,
}: ProcessoLicitatorioHomeProps) {
  // PROMPT 11 / Frente E — criar processo exige operator (createProcess é orgRoleProcedure("operator")).
  const { canAuthor } = useProcessPermissions();
  const { data, isLoading, isFetching, error, refetch } = trpc.procurementProcess.listProcesses.useQuery({
    limit: 50,
  });

  return (
    <div className="mx-auto max-w-[92rem] p-4 sm:p-6">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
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
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="animate-pulse rounded-xl border border-border bg-card p-5"
            >
              <div className="mb-3 h-4 w-24 rounded bg-muted" />
              <div className="mb-2 h-3 w-full rounded bg-muted" />
              <div className="mb-4 h-3 w-2/3 rounded bg-muted" />
              <div className="h-5 w-20 rounded-full bg-muted" />
            </div>
          ))}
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
          {!data || data.processes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <p className="text-muted-foreground">Nenhum processo cadastrado ainda.</p>
          {canAuthor && <button
            type="button"
            onClick={onCreateProcess}
            className="mt-3 text-sm font-medium text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Criar o primeiro processo
          </button>}
        </div>
      ) : (
        <>
          <p className="mb-3 text-xs text-muted-foreground">
            {data.total} processo(s) encontrado(s)
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.processes.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onOpenProcess?.(p.id)}
                className="rounded-xl border border-border bg-card p-5 text-left shadow-xs transition-[border-color,box-shadow] hover:border-primary/50 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-base font-bold tabular-nums text-foreground">
                    {p.processNumber}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                      PROCESS_STATUS_CLASSES[p.status] ??
                      "bg-muted text-muted-foreground"
                    }`}
                  >
                    {processStatusLabel(p.status)}
                  </span>
                </div>
                <p className="mb-4 line-clamp-2 min-h-[3em] text-sm text-foreground/85">
                  {p.object}
                </p>
                <div className="flex items-center justify-between gap-2">
                  {/* Documento oficial mais avançado (ledger de emissões); sem emissão, a etapa registrada. */}
                  {latestOfficialSummary(p.officialVersions, p.officialEmissions) ? (
                    <span className="rounded-md bg-green-100 dark:bg-green-900 px-2 py-1 text-xs font-medium text-green-700 dark:text-green-300">
                      {latestOfficialSummary(p.officialVersions, p.officialEmissions)}
                    </span>
                  ) : (
                    <span className="rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary" title="Etapa registrada no processo">
                      {stageLabel(p.currentStage)}
                    </span>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {new Date(p.updatedAt).toLocaleDateString("pt-BR")}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </>
          )}
        </>
      )}
    </div>
  );
}
