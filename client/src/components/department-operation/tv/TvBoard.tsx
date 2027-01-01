import React from "react";
import { addDays, buildMonthGrid, monthOf, WEEKDAY_LABELS } from "@shared/operationalCalendar";
import { agendaCategory } from "@shared/operationalAgenda";
import type { TvItem, TvPanel } from "@shared/tvPanel";
import { formatDate } from "../labels";
import { asCalendarItem, itemsOn, shortDay, tvItemLabel, upcoming, type TvViewMode } from "./tvView";

/** Modo TV — conteúdo (apresentação pura, sem nenhuma ação). Limites por visão evitam rolagem; o excedente é sempre contado. */
const DAY_LIMIT = 8;
const WEEK_LIMIT = 5;
const NEXT_LIMIT = 6;

function Items({ items, limit, lead }: { items: readonly TvItem[]; limit: number; lead: (i: TvItem) => string }) {
  const shown = items.length > limit ? items.slice(0, limit - 1) : items;
  return (
    <ul className="tv-list">
      {shown.map((i) => <li key={i.key} className={`tv-item tv-cat-${i.category}`}><time dateTime={i.date}>{lead(i)}</time><span>{tvItemLabel(i)}</span></li>)}
      {items.length > shown.length && <li className="tv-more">e mais {items.length - shown.length}</li>}
    </ul>
  );
}

/** Horário no dia exibido: no 1º dia o horário; nos seguintes de um período, "Em curso". */
const timeOn = (day: string) => (i: TvItem): string => (i.date < day ? "Em curso" : i.time || "Dia todo");

function DayView({ panel, today }: { panel: TvPanel; today: string }) {
  const items = itemsOn(panel, today);
  return (
    <section className="tv-card tv-large" aria-label="Agenda de hoje">
      <h2>Hoje, {formatDate(today)}</h2>
      {items.length === 0 ? <p className="tv-empty">Nenhum compromisso registrado para hoje.</p> : <Items items={items} limit={DAY_LIMIT} lead={timeOn(today)} />}
    </section>
  );
}

function WeekView({ panel, today }: { panel: TvPanel; today: string }) {
  return (
    <section className="tv-week" aria-label="Próximos sete dias">
      {Array.from({ length: 7 }, (_, n) => addDays(today, n)).map((day) => {
        const items = itemsOn(panel, day);
        return (
          <div key={day} className="tv-day tv-card" data-today={day === today}>
            <h3>{day === today ? "Hoje" : shortDay(day)}</h3>
            {items.length === 0 ? <p className="tv-empty">Sem registros</p> : <Items items={items} limit={WEEK_LIMIT} lead={timeOn(day)} />}
          </div>
        );
      })}
    </section>
  );
}

function MonthView({ panel, today }: { panel: TvPanel; today: string }) {
  const grid = buildMonthGrid({ month: monthOf(today), items: panel.items.map(asCalendarItem), today, maxVisiblePerDay: 2 });
  return (
    <section className="tv-card" aria-label={`Calendário de ${grid.label}`}>
      <h2>{grid.label}</h2>
      <div className="tv-month">
        <div className="tv-month-row tv-month-head" aria-hidden="true">{WEEKDAY_LABELS.map((d) => <span key={d}>{d}</span>)}</div>
        {grid.weeks.map((week) => (
          <div key={week[0].date} className="tv-month-row">
            {week.map((c) => (
              <div key={c.date} className="tv-cell" data-out={!c.inMonth} data-today={c.isToday}>
                <b>{c.dayOfMonth}</b>{c.overflow > 0 && <small> +{c.overflow}</small>}
                {c.visible.map(({ item }) => <p key={item.id} className={`tv-cat-${agendaCategory(item.eventType)}`}>{item.eventTime && item.eventDate === c.date ? `${item.eventTime} ` : ""}{item.title}</p>)}
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

export default function TvBoard({ panel, today, view }: { panel: TvPanel; today: string; view: TvViewMode }) {
  const next = upcoming(panel, today);
  // Contadores são do dia da leitura: na virada do dia, sem leitura nova, não valem para hoje.
  const counters = panel.today === today ? panel.counters : null;
  return (
    <div className="tv-body">
      {view === "dia" ? <DayView panel={panel} today={today} /> : view === "semana" ? <WeekView panel={panel} today={today} /> : <MonthView panel={panel} today={today} />}
      <aside className="tv-rail" aria-label="Resumo">
        <div className="tv-counters">
          <div><strong>{counters?.today ?? "—"}</strong><span>Compromissos hoje</span></div>
          <div><strong>{counters?.sessions7d ?? "—"}</strong><span>Sessões em 7 dias</span></div>
          <div><strong>{counters?.expirations30d ?? "—"}</strong><span>Vencimentos em 30 dias</span></div>
        </div>
        <section className="tv-card" aria-label="Próximos compromissos">
          <h2>Próximos compromissos</h2>
          {next.length === 0 ? <p className="tv-empty">Nenhum compromisso futuro nos próximos 90 dias.</p>
            : <Items items={next} limit={NEXT_LIMIT} lead={(i) => `${shortDay(i.date)}${i.time ? `\n${i.time}` : ""}`} />}
        </section>
      </aside>
    </div>
  );
}
