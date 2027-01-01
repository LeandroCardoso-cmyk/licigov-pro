import React from "react";
import { CalendarDays } from "lucide-react";
import { buildMonthGrid, monthGridRange, monthOf, WEEKDAY_LABELS } from "@shared/operationalCalendar";
import { Button } from "@/components/ui/button";
import { trpc } from "../../lib/trpc";
import { capitalizeFirst } from "./OperationalCalendar";
import { formatDate, todayIso } from "./labels";

/** Mês atual em miniatura na Visão Geral: quantos eventos há em cada dia, com acesso ao calendário. Mesma consulta do calendário. */
export default function CalendarOverviewCard({ onOpenCalendar, today = todayIso() }: { onOpenCalendar: (date?: string) => void; today?: string }) {
  const month = monthOf(today);
  const { from, to } = monthGridRange(month);
  const { data, isError } = trpc.departmentOperation.calendar.useQuery({ from, to });
  const grid = React.useMemo(() => buildMonthGrid({ month, items: data?.events ?? [], today }), [month, data, today]);
  return (
    <section aria-label="Calendário do mês" className="rounded-lg border border-border bg-card p-4">
      <h3 className="mb-2 text-base font-semibold text-foreground">{capitalizeFirst(grid.label)}</h3>
      {isError && <p role="alert" className="mb-2 text-xs text-destructive">Não foi possível carregar os eventos do mês.</p>}
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {WEEKDAY_LABELS.map((d) => <span key={d} aria-hidden="true" className="py-1 text-2xs font-medium text-muted-foreground">{d}</span>)}
        {grid.weeks.flat().map((c) => (
          <button key={c.date} type="button" onClick={() => onOpenCalendar(c.date)} aria-current={c.isToday ? "date" : undefined}
            aria-label={`${formatDate(c.date)}${c.isToday ? " (hoje)" : ""}: ${c.items.length === 0 ? "sem eventos" : `${c.items.length} evento(s)`}`}
            className={`flex h-9 flex-col items-center justify-center rounded-md text-xs tabular-nums hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${c.isToday ? "bg-primary font-semibold text-primary-foreground hover:bg-primary/90" : c.inMonth ? "text-foreground" : "text-muted-foreground"}`}>
            {c.dayOfMonth}
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${c.items.length === 0 ? "invisible" : c.isToday ? "bg-primary-foreground" : c.items.some((i) => i.kind === "certame") ? "bg-violet-500" : "bg-blue-500"}`} />
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => onOpenCalendar()}><CalendarDays aria-hidden="true" />Abrir calendário</Button>
      </div>
    </section>
  );
}
