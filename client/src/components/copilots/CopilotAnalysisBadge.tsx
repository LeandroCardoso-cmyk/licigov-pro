import React from "react";
import { copilotAnalysisLabel, copilotAnalysisNote, type CopilotAnalysisSummary } from "@shared/copilotAnalysis";

/**
 * Prompt 12 (GOV-018/GOV-019) — estado VERAZ da análise dos copilotos, no lugar do antigo "confiança X%".
 * Mostra se a IA concluiu, concluiu em parte ou falhou, e quantas evidências reais fundamentaram o contexto.
 */
const TONE: Record<CopilotAnalysisSummary["state"], string> = {
  completed: "text-indigo-700 dark:text-indigo-300 ring-indigo-200 dark:ring-indigo-800",
  partial: "text-amber-700 dark:text-amber-300 ring-amber-200 dark:ring-amber-800",
  evidence_only: "text-amber-700 dark:text-amber-300 ring-amber-200 dark:ring-amber-800",
  failed: "text-red-700 dark:text-red-300 ring-red-200 dark:ring-red-800",
};

export function CopilotAnalysisBadge({ analysis }: { analysis?: CopilotAnalysisSummary | null }) {
  if (!analysis) return null;
  return (
    <span className={`rounded-full bg-card px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${TONE[analysis.state]}`}>
      {copilotAnalysisLabel(analysis)}
    </span>
  );
}

export function CopilotAnalysisNote({ analysis }: { analysis?: CopilotAnalysisSummary | null }) {
  if (!analysis) return null;
  return <p className="text-[11px] text-muted-foreground">{copilotAnalysisNote(analysis)}</p>;
}
