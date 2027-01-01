import { daysBetween, type AgendaCategory, type AgendaEntry, type AgendaPeriod, type AgendaUrgency } from "@shared/operationalAgenda";
import { formatDate } from "./labels";

export const URGENCY_LABELS: Record<AgendaUrgency, string> = {
  atrasado: "Tarefas atrasadas", hoje: "Hoje", semana: "Próximos 7 dias", mes: "De 8 a 30 dias", depois: "Depois de 30 dias",
};

export const CATEGORY_LABELS: Record<AgendaCategory, string> = {
  sessoes: "Sessões e certames", vencimentos: "Vencimentos", reunioes: "Reuniões e visitas", tarefas: "Tarefas", outros: "Outros eventos",
};

export const PERIOD_LABELS: Record<AgendaPeriod, string> = {
  todos: "Qualquer data", "7": "Até 7 dias", "30": "Até 30 dias", "90": "Até 90 dias",
};

/** "hoje", "amanhã", "em 12 dias", "há 3 dias" — sempre ao lado da data, nunca no lugar dela. */
export function relativeDay(date: string, today: string): string {
  const d = daysBetween(today, date);
  if (d === 0) return "hoje";
  if (d === 1) return "amanhã";
  if (d === -1) return "ontem";
  return d > 0 ? `em ${d} dias` : `há ${-d} dias`;
}

/** Linha de data da entrada. Num grupo de contrato, diz o vencimento de fato e, se for o caso, o próximo lembrete. */
export function entryDateText(e: AgendaEntry, today: string): string {
  if (e.dueDate) {
    const due = `Vence em ${formatDate(e.dueDate)} (${relativeDay(e.dueDate, today)})`;
    return e.isReminder ? `${due} · próximo lembrete ${formatDate(e.date)}` : due;
  }
  // Período já iniciado: "há N dias" daria a impressão de atraso.
  const relative = e.endDate && e.date < today && e.endDate >= today ? "em andamento" : relativeDay(e.date, today);
  return `${formatDate(e.date)}${e.endDate ? ` a ${formatDate(e.endDate)}` : ""} (${relative}) · ${e.time || "Dia inteiro"}`;
}
