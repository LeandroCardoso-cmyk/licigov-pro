import React from "react";

/**
 * TimelinePanel — PRESENTATIONAL.
 *
 * Linha do tempo do processo de contratação direta (Timeline Engine reutilizado).
 * Append-only, imutável — rastreabilidade obrigatória.
 */

export interface TimelineEvent {
  id: string;
  order: number;
  eventType: string;
  actor: string;
  summary: string;
  createdAt: string;
}

export interface TimelinePanelProps {
  timeline?: TimelineEvent[];
}

/** PROMPT 13 / Frente K — rótulos em português para os tipos técnicos de evento. */
export const TIMELINE_EVENT_LABELS: Record<string, string> = {
  decision: "Decisão / registro",
  change: "Alteração",
  recommendation: "Sugestão (IA)",
  created: "Criação",
  stage_change: "Mudança de etapa",
};
export const timelineEventLabel = (t: string): string => TIMELINE_EVENT_LABELS[t] ?? "Evento";
export const timelineActorLabel = (a: string): string => (/^\d+$/.test(a) ? `usuário nº ${a}` : a === "sistema" ? "sistema" : a);

function formatDateTime(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default function TimelinePanel({ timeline = [] }: TimelinePanelProps) {
  const ordered = [...timeline].sort((a, b) => a.order - b.order);
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <h3 className="mb-1 text-sm font-semibold text-foreground">Linha do tempo</h3>
      <p className="mb-4 text-xs text-muted-foreground">Registro append-only — cada evento é imutável.</p>
      {ordered.length === 0 ? (
        <p className="text-xs text-muted-foreground">Sem eventos registrados.</p>
      ) : (
        <ol className="relative space-y-5 border-l border-border pl-5">
          {ordered.map((ev) => (
            <li key={ev.id} className="relative">
              <span className="absolute -left-[27px] top-1 h-3 w-3 rounded-full border-2 border-white bg-indigo-500" />
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-indigo-700">{timelineEventLabel(ev.eventType)}</span>
                <span className="text-[11px] text-muted-foreground">{formatDateTime(ev.createdAt)}</span>
              </div>
              <p className="text-sm text-foreground">{ev.summary}</p>
              <p className="text-xs text-muted-foreground">por {timelineActorLabel(ev.actor)}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
