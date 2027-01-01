import React from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { AGENDA_CATEGORIES, AGENDA_PERIODS, AGENDA_URGENCIES, type AgendaCategory, type AgendaEntry, type AgendaPeriod, type AgendaUrgency } from "@shared/operationalAgenda";
import { calendarItemOriginText } from "@shared/operationalCalendar";
import { Button } from "@/components/ui/button";
import { trpc } from "../../lib/trpc";
import { CATEGORY_LABELS, PERIOD_LABELS, URGENCY_LABELS, entryDateText } from "./agendaView";
import { EVENT_TYPE_LABELS, EVENT_TYPE_CLASSES, formatDate, todayIso } from "./labels";

/**
 * OperationalDashboard — REAL (tRPC).
 *
 * ÁREA 1 — Centro de Operações: "o que precisa de atenção agora?". Compromissos por urgência, com os lembretes de um mesmo contrato
 * reunidos numa linha (os prazos individuais continuam acessíveis em "Ver prazos").
 */

export interface OperationalDashboardProps { onOpenReference?: (type: string, id: string) => void; today?: string }

export const AGENDA_INITIAL_SIZE = 8;
const AGENDA_EXPANDED_SIZE = 500;
const OPENABLE = new Set(["operation_record", "procurement_process", "contrato", "aditivo", "ata"]);
const FIELD = "h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function EntryRow({ entry, today, onOpen }: { entry: AgendaEntry; today: string; onOpen?: OperationalDashboardProps["onOpenReference"] }) {
  const [expanded, setExpanded] = React.useState(false);
  const listId = React.useId();
  const canOpen = Boolean(onOpen && entry.referenceId && OPENABLE.has(entry.referenceType));
  const origin = calendarItemOriginText(entry);
  return (
    <li className="rounded-md border border-transparent px-2 py-1.5 hover:border-border hover:bg-muted/60">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {canOpen ? (
            <button type="button" title={entry.title} onClick={() => onOpen?.(entry.referenceType, entry.referenceId!)} className="line-clamp-1 rounded text-left text-sm font-medium text-foreground hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">{entry.title}</button>
          ) : <p title={entry.title} className="line-clamp-1 text-sm font-medium text-foreground">{entry.title}</p>}
          <p className="text-xs text-muted-foreground">{entryDateText(entry, today)}</p>
          {origin && <p className="text-2xs text-muted-foreground">{origin}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className={`rounded-full px-2 py-0.5 text-2xs font-medium ${EVENT_TYPE_CLASSES[entry.eventType] ?? "bg-muted text-foreground"}`}>{EVENT_TYPE_LABELS[entry.eventType] ?? entry.eventType}</span>
          {entry.members.length > 1 && (
            <button type="button" aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded((v) => !v)} className="rounded text-xs text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {expanded ? "Ocultar prazos" : `Ver prazos (${entry.members.length})`}<span className="sr-only"> de {entry.title}</span>
            </button>
          )}
        </div>
      </div>
      {expanded && (
        <ul id={listId} className="mt-2 space-y-1 border-l-2 border-border pl-3 text-xs text-muted-foreground">
          {entry.members.map((m) => (
            <li key={m.id}><span className="font-medium tabular-nums text-foreground">{formatDate(m.date)}</span> · {m.title}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default function OperationalDashboard({ onOpenReference, today: todayProp }: OperationalDashboardProps) {
  const today = todayProp ?? todayIso();
  const [period, setPeriod] = React.useState<AgendaPeriod>("todos");
  const [category, setCategory] = React.useState<AgendaCategory | "">("");
  const [urgency, setUrgency] = React.useState<AgendaUrgency | null>(null);
  const [showAll, setShowAll] = React.useState(false);
  const { data, isLoading, isFetching, error, refetch } = trpc.departmentOperation.agenda.useQuery(
    { period, category: category || null, urgency, limit: showAll ? AGENDA_EXPANDED_SIZE : AGENDA_INITIAL_SIZE },
    { placeholderData: keepPreviousData },
  );
  const entries = data?.entries ?? [];
  const filtered = period !== "todos" || category !== "" || urgency !== null;
  const clear = () => { setPeriod("todos"); setCategory(""); setUrgency(null); };
  const groups = AGENDA_URGENCIES.map((u) => [u, entries.filter((e) => e.urgency === u)] as const).filter(([, list]) => list.length > 0);

  return (
    <section aria-label="Compromissos" className="rounded-lg border border-border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-foreground">Compromissos</h3>
          <p className="text-xs text-muted-foreground">Lembretes do mesmo contrato aparecem juntos.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Período dos compromissos" value={period} onChange={(e) => setPeriod(e.target.value as AgendaPeriod)} className={FIELD}>
            {(["todos", ...AGENDA_PERIODS.filter((p) => p !== "todos")] as const).map((p) => <option key={p} value={p}>{PERIOD_LABELS[p]}</option>)}
          </select>
          <select aria-label="Tipo de compromisso" value={category} onChange={(e) => setCategory(e.target.value as AgendaCategory | "")} className={FIELD}>
            <option value="">Todos os tipos</option>
            {AGENDA_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
        </div>
      </div>

      {data && (
        <div role="group" aria-label="Filtrar por urgência" className="mb-3 flex flex-wrap gap-1.5">
          {AGENDA_URGENCIES.filter((u) => data.byUrgency[u] > 0 || urgency === u).map((u) => (
            <button key={u} type="button" aria-pressed={urgency === u} onClick={() => setUrgency(urgency === u ? null : u)}
              className={`rounded-full border px-2.5 py-1 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${urgency === u ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-muted"}`}>
              {URGENCY_LABELS[u]} <span className="tabular-nums">{data.byUrgency[u]}</span>
            </button>
          ))}
        </div>
      )}

      {error && (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
          <span>{data ? "Não foi possível atualizar os compromissos. A lista é da última consulta bem-sucedida." : "Não foi possível carregar os compromissos."}</span>
          <button type="button" onClick={() => void refetch()} disabled={isFetching} className="underline disabled:opacity-60">Tentar novamente</button>
        </div>
      )}
      {data?.incomplete && <p role="status" className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">Parte da agenda não pôde ser lida. Confira também no calendário e nos processos.</p>}

      {isLoading ? (
        <div role="status" aria-label="Carregando compromissos" className="space-y-2">{Array.from({ length: 5 }, (_, i) => <div key={i} className="h-10 animate-pulse rounded-md bg-muted" />)}</div>
      ) : !data ? null : entries.length === 0 ? (
        <div className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          <p>{filtered ? "Nenhum compromisso com estes filtros." : "Nenhum compromisso registrado daqui em diante."}</p>
          {filtered && <button type="button" onClick={clear} className="mt-2 font-medium text-primary hover:underline">Limpar filtros</button>}
        </div>
      ) : (
        <div className="space-y-3">
          {groups.map(([u, list]) => (
            <div key={u}>
              <h4 className={`px-2 text-xs font-semibold ${u === "atrasado" ? "text-destructive" : "text-muted-foreground"}`}>{URGENCY_LABELS[u]}</h4>
              <ul>{list.map((e) => <EntryRow key={e.key} entry={e} today={today} onOpen={onOpenReference} />)}</ul>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
            <p>{entries.length} de {data.total} compromisso(s), {data.totalDeadlines} prazo(s) no total</p>
            {data.total > AGENDA_INITIAL_SIZE && (
              <Button type="button" size="sm" variant="outline" disabled={isFetching} onClick={() => setShowAll((v) => !v)}>{showAll ? "Mostrar menos" : "Ver todos"}</Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
