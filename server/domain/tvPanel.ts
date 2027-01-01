/**
 * Modo TV — projeção mínima da agenda para exibição em ambiente comum (puro, sem I/O).
 *
 * A regra é de LISTA FECHADA: cada campo é escrito explicitamente; texto livre digitado por pessoas (título, objeto, observação) nunca
 * é copiado, porque pode conter nome ou dado pessoal. O item sai como tipo + número administrativo + data.
 */
import { agendaCategory, AGENDA_CATEGORIES, type AgendaCategory } from "../../shared/operationalAgenda";
import { addDays, isIsoDate, itemLastDate } from "../../shared/operationalCalendar";
import type { TvItem, TvPanel } from "../../shared/tvPanel";

export const TV_MAX_ITEMS = 400;

const TV_EVENT_TYPES = new Set([
  "sessao_publica", "certame", "reuniao", "audiencia", "visita_tecnica", "assinatura",
  "vencimento_contrato", "vencimento_aditivo", "vencimento_ata", "tarefa", "manual",
]);

/** Registros que não vão à TV: parecer é conteúdo jurídico. */
const HIDDEN_RECORD_TYPES = new Set(["parecer_externo"]);

export interface TvSourceEvent {
  readonly id: string;
  readonly eventType: string;
  readonly eventDate: string;
  readonly eventEndDate: string;
  readonly eventTime: string;
  readonly referenceType: string;
  readonly referenceId: string | null;
  readonly alertOffsetDays: number;
}

export interface TvReference { readonly number: string; readonly recordType?: string }

const NUMBER_ACRONYMS = new Set([
  "ARP", "ATA", "CC", "CD", "CE", "CP", "CR", "CRED", "CT", "CTR", "DISP", "DL", "IN", "INEX", "PA", "PE", "PL", "PP", "PROC", "RP", "SRP", "TP",
]);

/** Sequencial/ano ("12/2026", "0001-5/26", "1.234/2026") ou ano/sequencial ("2026/0012"), com até duas siglas antes. */
const ADMINISTRATIVE_NUMBER = /^(?:[A-Z]{1,5}[ .-]{0,2}){0,2}(?:(?:\d{1,6}|\d{1,3}\.\d{3})(?:-\d{1,3})?\/(?:(?:19|20)\d{2}|\d{2})|(?:19|20)\d{2}\/\d{1,6})$/;

/**
 * Número administrativo exibível. O campo é de digitação livre, então qualquer outra forma (nome, CPF, RG, telefone, data) é omitida,
 * nunca truncada.
 */
export function safeAdministrativeNumber(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  if (text.length > 30 || !ADMINISTRATIVE_NUMBER.test(text)) return null;
  return (text.match(/[A-Z]+/g) ?? []).every((letters) => NUMBER_ACRONYMS.has(letters)) ? text : null;
}

const referenceKey = (type: string, id: string): string => `${type}|${id}`;

export function buildTvPanel(input: {
  readonly organizationName: string;
  readonly scope: string;
  readonly generatedAt: string;
  readonly today: string;
  readonly timeZone: string;
  readonly elevatedSession: boolean;
  readonly incomplete: boolean;
  readonly events: readonly TvSourceEvent[];
  /** `referenceType|referenceId` ⇒ número e tipo do registro, já restritos ao órgão. */
  readonly references: ReadonlyMap<string, TvReference>;
}): TvPanel {
  const seen = new Set<string>();
  const slot = (e: TvSourceEvent): string => `${referenceKey(e.referenceType, e.referenceId ?? "")}|${e.eventDate}|${e.eventTime}`;
  const specific = new Set(input.events.filter((e) => e.referenceId && e.eventType !== "manual" && e.alertOffsetDays === 0).map(slot));
  const projected: Array<Omit<TvItem, "key">> = [];
  for (const e of input.events) {
    if (e.alertOffsetDays > 0 || !TV_EVENT_TYPES.has(e.eventType) || !isIsoDate(e.eventDate)) continue;
    const ref = e.referenceId ? input.references.get(referenceKey(e.referenceType, e.referenceId)) : undefined;
    if (ref?.recordType && HIDDEN_RECORD_TYPES.has(ref.recordType)) continue;
    // A agenda genérica do registro cede lugar ao evento específico do mesmo registro, dia e horário.
    if (e.eventType === "manual" && e.referenceId && specific.has(slot(e))) continue;
    // Mesmo compromisso registrado duas vezes (agenda do registro + evento vinculado) aparece uma vez.
    const identity = e.referenceId ? `${referenceKey(e.referenceType, e.referenceId)}|${e.eventType}|${e.eventDate}|${e.eventTime}` : e.id;
    if (seen.has(identity)) continue;
    seen.add(identity);
    projected.push({
      eventType: e.eventType, category: agendaCategory(e.eventType), number: safeAdministrativeNumber(ref?.number),
      date: e.eventDate, endDate: e.eventEndDate, time: /^\d{2}:\d{2}$/.test(e.eventTime) ? e.eventTime : "",
    });
  }
  projected.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time)
    || order(a.category) - order(b.category) || (a.number ?? "").localeCompare(b.number ?? "", "pt-BR", { numeric: true }));
  const within = (i: { date: string }, days: number): boolean => i.date >= input.today && i.date <= addDays(input.today, days);
  return {
    organizationName: input.organizationName, scope: input.scope, generatedAt: input.generatedAt, today: input.today,
    timeZone: input.timeZone, elevatedSession: input.elevatedSession,
    incomplete: input.incomplete || projected.length > TV_MAX_ITEMS,
    counters: {
      today: projected.filter((i) => i.date <= input.today && itemLastDate({ eventDate: i.date, eventEndDate: i.endDate }) >= input.today).length,
      // Hoje e os seis dias seguintes: os mesmos sete dias da visão semanal.
      sessions7d: projected.filter((i) => i.category === "sessoes" && within(i, 6)).length,
      expirations30d: projected.filter((i) => i.category === "vencimentos" && within(i, 30)).length,
    },
    items: trim(projected, input.today).map((i, n) => ({ key: String(n), ...i })),
  };
}

const order = (c: AgendaCategory): number => AGENDA_CATEGORIES.indexOf(c);

/** Acima do limite, os dias já passados saem primeiro: o que vem pela frente nunca é cortado antes deles. */
function trim<T extends { date: string; endDate: string }>(items: readonly T[], today: string): readonly T[] {
  if (items.length <= TV_MAX_ITEMS) return items;
  const upcoming = items.filter((i) => itemLastDate({ eventDate: i.date, eventEndDate: i.endDate }) >= today);
  return (upcoming.length >= TV_MAX_ITEMS ? upcoming : [...items.filter((i) => !upcoming.includes(i)).slice(upcoming.length - TV_MAX_ITEMS), ...upcoming])
    .slice(0, TV_MAX_ITEMS);
}
