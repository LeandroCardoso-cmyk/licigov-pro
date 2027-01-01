import React from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { ListPagination } from "@/components/ui/ListPagination";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { trpc } from "../../lib/trpc";
import { SITUATION_CLASSES, SITUATION_LABELS, RECORD_TYPE_LABELS, formatDate, documentProgressLabel, operationalStageLabel, situationLabel } from "./labels";

/**
 * OperationalMonitoringPanel — REAL (tRPC).
 *
 * ÁREA 2 — Painel de Acompanhamento: substitui a planilha por uma versão inteligente.
 * Cada linha = uma contratação; a informação vem automaticamente dos Business Domains.
 * Situação Geral por cores (verde/amarelo/azul/vermelho/cinza).
 */

export interface OperationalMonitoringPanelProps { onOpen?: (id: string, origin: string) => void }

const PAGE_SIZE = 10;
type OriginFilter = "processo_licitatorio" | "contratacao_direta" | "registro";
type SituationFilter = "verde" | "amarelo" | "azul" | "vermelho" | "cinza";
const FIELD = "h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const ORIGIN_LABELS: Record<string, string> = {
  processo_licitatorio: "Processo Licitatório", contratacao_direta: "Contratação Direta",
};

export default function OperationalMonitoringPanel({ onOpen }: OperationalMonitoringPanelProps) {
  const [searchText, setSearchText] = React.useState("");
  const [origin, setOrigin] = React.useState<OriginFilter | "">("");
  const [situation, setSituation] = React.useState<SituationFilter | "">("");
  const [page, setPage] = React.useState(1);
  const search = useDebouncedValue(searchText.trim());
  const { data, isLoading, isFetching, error, refetch } = trpc.departmentOperation.monitoringPage.useQuery(
    { search, origin: origin || null, situation: situation || null, page, pageSize: PAGE_SIZE }, { placeholderData: keepPreviousData },
  );
  const rows = data?.rows ?? [];
  const filtered = Boolean(search || origin || situation);

  return (
    <section className="rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h3 className="text-base font-semibold text-foreground">Painel de Acompanhamento</h3>
          <p className="text-xs text-muted-foreground">Processos do LiciGov e registros operacionais da organização.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" aria-label="Buscar no painel por número ou objeto" placeholder="Número ou objeto" maxLength={120} value={searchText} onChange={(e) => { setSearchText(e.target.value); setPage(1); }} className={`${FIELD} w-48`} />
          <select aria-label="Origem" value={origin} onChange={(e) => { setOrigin(e.target.value as OriginFilter | ""); setPage(1); }} className={FIELD}>
            <option value="">Todas as origens</option>
            <option value="processo_licitatorio">Processo Licitatório</option>
            <option value="contratacao_direta">Contratação Direta</option>
            <option value="registro">Registros operacionais</option>
          </select>
          <select aria-label="Situação geral" value={situation} onChange={(e) => { setSituation(e.target.value as SituationFilter | ""); setPage(1); }} className={FIELD}>
            <option value="">Todas as situações</option>
            {Object.entries(SITUATION_LABELS).filter(([k]) => k !== "vermelho").map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-amber-500/10 px-4 py-2 text-sm text-amber-700 dark:text-amber-300">
          <span>{data ? "Não foi possível atualizar o painel. As linhas são da última consulta bem-sucedida." : "Não foi possível carregar o painel."}</span>
          <button type="button" onClick={() => void refetch()} disabled={isFetching} className="underline disabled:opacity-60">Tentar novamente</button>
        </div>
      )}
      {isLoading ? (
        <div className="p-4"><div className="h-14 animate-pulse rounded-md bg-muted" /></div>
      ) : !data ? null : rows.length === 0 ? (
        <p className="p-6 text-center text-sm text-muted-foreground">{filtered ? "Nenhuma contratação com estes filtros." : "Nenhuma contratação para acompanhar."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">Processo</th>
                <th className="px-4 py-2 font-medium">Objeto</th>
                <th className="px-4 py-2 font-medium">Origem</th>
                <th className="px-4 py-2 font-medium">Etapa Atual</th>
                <th className="px-4 py-2 font-medium">Agenda</th>
                <th className="px-4 py-2 font-medium">Situação Geral</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.processId} onClick={() => { if (r.origin !== "processo_licitatorio" && r.origin !== "contratacao_direta") onOpen?.(r.processId, r.origin); }} className={onOpen && r.origin !== "processo_licitatorio" && r.origin !== "contratacao_direta" ? "cursor-pointer border-b border-border hover:bg-muted last:border-0" : "border-b border-border last:border-0"}>
                  <td className="px-4 py-2 font-medium text-foreground">{r.processNumber}</td>
                  <td className="px-4 py-2"><p className="line-clamp-1 text-xs text-muted-foreground">{r.object}</p></td>
                  <td className="px-4 py-2 text-xs text-muted-foreground">{ORIGIN_LABELS[r.origin] ?? RECORD_TYPE_LABELS[r.origin] ?? r.origin}</td>
                  <td className="px-4 py-2 text-xs text-muted-foreground">
                    <span>{operationalStageLabel(r.origin, r.currentStage)}</span>
                    {documentProgressLabel(r.documentProgress) && <span className="block text-2xs" data-testid="document-progress">Elaboração: {documentProgressLabel(r.documentProgress)}</span>}
                  </td>
                  <td className="px-4 py-2 text-xs text-muted-foreground">{r.eventDate ? `${formatDate(r.eventDate)}${r.eventEndDate ? ` a ${formatDate(r.eventEndDate)}` : ""} · ${r.eventTime || "Dia inteiro"}` : "—"}</td>
                  <td className="px-4 py-2"><span className={`rounded-full px-2 py-0.5 text-2xs font-medium ring-1 ring-inset ${SITUATION_CLASSES[r.situation] ?? SITUATION_CLASSES.cinza}`}>{situationLabel(r.situation, r.documentProgress)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.total > 0 && <div className="border-t border-border px-4 py-3"><ListPagination label="acompanhamento" page={data.page} pageCount={data.pageCount} pageSize={PAGE_SIZE} total={data.total} disabled={isFetching} onPage={setPage} /></div>}
    </section>
  );
}
