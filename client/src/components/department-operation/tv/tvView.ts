import { itemLastDate, occursOn, type OperationalCalendarItem } from "@shared/operationalCalendar";
import type { TvItem, TvPanel } from "@shared/tvPanel";
import { EVENT_TYPE_LABELS } from "../labels";

export type TvViewMode = "dia" | "semana" | "mes";
export const TV_VIEWS: readonly TvViewMode[] = ["dia", "semana", "mes"];
export const TV_VIEW_LABELS: Record<TvViewMode, string> = { dia: "Dia", semana: "Semana", mes: "Mês" };
export const ROTATION_MS = 30_000;

export const nextView = (v: TvViewMode): TvViewMode => TV_VIEWS[(TV_VIEWS.indexOf(v) + 1) % TV_VIEWS.length];

const EXPIRATION_LABELS: Record<string, string> = { vencimento_contrato: "Vence contrato", vencimento_aditivo: "Vence aditivo", vencimento_ata: "Vence ata" };

export function tvItemLabel(i: Pick<TvItem, "eventType" | "number">): string {
  const base = EXPIRATION_LABELS[i.eventType] ?? EVENT_TYPE_LABELS[i.eventType] ?? "Evento";
  return i.number ? `${base} ${i.number}` : base;
}

/** Item no formato do domínio do calendário (reusa a grade mensal e o agrupamento por dia). O rótulo substitui o título. */
export function asCalendarItem(i: TvItem): OperationalCalendarItem {
  return { id: i.key, eventType: i.eventType, title: tvItemLabel(i), eventDate: i.date, eventEndDate: i.endDate, eventTime: i.time, referenceType: "", referenceId: null };
}

export const itemsOn = (panel: TvPanel, day: string): TvItem[] =>
  panel.items.filter((i) => occursOn({ eventDate: i.date, eventEndDate: i.endDate }, day));

/** Próximos compromissos depois de `today` (o que é de hoje tem lugar próprio). */
export const upcoming = (panel: TvPanel, today: string): TvItem[] =>
  panel.items.filter((i) => i.date > today && itemLastDate({ eventDate: i.date, eventEndDate: i.endDate }) >= today);

const part = (at: number, timeZone: string, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat("pt-BR", { timeZone, ...options }).format(at);

export const tvTime = (at: number, timeZone: string): string => part(at, timeZone, { hour: "2-digit", minute: "2-digit", hour12: false });
export const tvLongDate = (at: number, timeZone: string): string => part(at, timeZone, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** Data local (AAAA-MM-DD) no fuso do painel, para virar o dia à meia-noite sem depender do fuso do aparelho. */
export const tvDate = (at: number, timeZone: string): string => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

export const shortDay = (iso: string): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" }).replace(".", "");
