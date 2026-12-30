import React from "react";
import { CopilotAnalysisBadge, CopilotAnalysisNote } from "../copilots/CopilotAnalysisBadge";
import type { CopilotAnalysisSummary } from "@shared/copilotAnalysis";
import { RECOMMENDATION_LABELS } from "@/lib/recommendationLabels";

/**
 * CopilotPanel — PRESENTATIONAL.
 *
 * Exibe a recomendação dos copilotos (Jurídico, Contratos, Agente de Contratação)
 * com reasoning, explainability, provenance e o estado veraz da análise (Prompt 12 — sem percentual sintético). Toda recomendação é
 * SUPERVISIONADA — os copilotos nunca decidem.
 *
 * SEM-060 — "Aceitar"/"Rejeitar" só existem quando o chamador fornece o handler REAL; sem handler a recomendação é
 * apenas informativa (nenhum botão que finge registrar um aceite/rejeição que não acontece).
 */

export interface CopilotRecommendation {
  reasoning: string;
  explainability: string;
  provenance: string;
  analysis: CopilotAnalysisSummary;
}

export interface CopilotPanelProps {
  recommendation?: CopilotRecommendation | null;
  onAccept?: () => void;
  onReject?: () => void;
  busy?: boolean;
}

export default function CopilotPanel({ recommendation = null, onAccept, onReject, busy = false }: CopilotPanelProps) {
  return (
    <div className="rounded-lg border border-indigo-100 dark:border-indigo-900 bg-indigo-50/40 dark:bg-indigo-950/40 p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-indigo-900 dark:text-indigo-200">Copilotos (supervisionados)</h3>
        {recommendation && (
          <CopilotAnalysisBadge analysis={recommendation.analysis} />
        )}
      </div>

      {!recommendation ? (
        <p className="text-xs text-muted-foreground">{busy ? "Consultando copilotos…" : "Nenhuma recomendação gerada ainda. Os copilotos nunca decidem — apenas sugerem."}</p>
      ) : (
        <div className="space-y-2 text-xs">
          <p className="text-foreground"><strong>{RECOMMENDATION_LABELS.reasoning}:</strong> {recommendation.reasoning}</p>
          <p className="text-muted-foreground"><strong>{RECOMMENDATION_LABELS.explainability}:</strong> {recommendation.explainability}</p>
          <p className="text-muted-foreground"><strong>{RECOMMENDATION_LABELS.provenance}:</strong> {recommendation.provenance}</p>
          <CopilotAnalysisNote analysis={recommendation.analysis} />
          {(onAccept || onReject) && (
            <div className="flex gap-2 pt-1">
              {onAccept && <button type="button" onClick={onAccept} className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90">Aceitar (revisar)</button>}
              {onReject && <button type="button" onClick={onReject} className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted">Rejeitar</button>}
            </div>
          )}
          <p className="pt-1 text-2xs italic text-indigo-700 dark:text-indigo-300">
            {onAccept || onReject ? "Sugestão revisável — nunca automática." : "Recomendação apenas informativa — esta tela não registra aceite nem rejeição; nunca é aplicada automaticamente."}
          </p>
        </div>
      )}
    </div>
  );
}
