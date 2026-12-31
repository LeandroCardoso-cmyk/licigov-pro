import React from "react";
import { trpc } from "../../lib/trpc";
import { buildSavePatch, hydrationKey, useHydratedForm } from "../../lib/formHydration";
import { CopilotAnalysisBadge, CopilotAnalysisNote } from "../copilots/CopilotAnalysisBadge";
import { RECOMMENDATION_LABELS } from "@/lib/recommendationLabels";
import { useIdempotencyKey } from "@/hooks/useIdempotencyKey";
import { shouldRotateAssistKeyOnError } from "../procurement/dfdFieldSources";

/**
 * ContractJustificationWorkspace — REAL (tRPC).
 *
 * R5 / PR-11 (SEM-021) — a IA SUGERE, a pessoa DECIDE:
 *  - o formulário hidrata a justificativa já registrada (nunca abre em branco sobre um registro existente);
 *  - "Gerar sugestão com copilotos" só devolve uma SUGESTÃO (com reasoning/explainability/provenance e o ESTADO
 *    veraz da análise — Prompt 12: sem percentual sintético de "confiança"); nada é gravado nem vira documento oficial;
 *  - sem análise concluída da IA (falha/indisponibilidade/formato inválido) NÃO há sugestão para copiar ao formulário;
 *  - a pessoa pode copiar a sugestão para o formulário, editar e então REGISTRAR com aceite explícito — só aí a
 *    justificativa é persistida e o documento oficial é gerado, com o autor humano;
 *  - campos centrais em branco nunca sobrescrevem o registro (o servidor também recusa).
 */

export interface ContractJustificationWorkspaceProps {
  workspaceId: string;
  readOnly?: boolean;
}

const FIELDS = [
  ["need", "Necessidade"], ["publicInterest", "Interesse público"], ["motivation", "Motivação"],
  ["legalFoundation", "Fundamento"], ["benefits", "Benefícios"], ["alternatives", "Alternativas"],
] as const;
type FieldKey = (typeof FIELDS)[number][0];
const EMPTY: Record<FieldKey, string> = { need: "", publicInterest: "", motivation: "", legalFoundation: "", benefits: "", alternatives: "" };

export default function ContractJustificationWorkspace({ workspaceId, readOnly = false }: ContractJustificationWorkspaceProps) {
  const utils = trpc.useUtils();
  const persisted = trpc.directProcurement.getJustifications.useQuery({ workspaceId });
  const current = persisted.data?.contract ?? null;
  const form = useHydratedForm({ server: current, empty: EMPTY, key: hydrationKey(workspaceId, current?.id, current?.updatedAt), loading: persisted.isLoading });
  const [basedOnSuggestion, setBasedOnSuggestion] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);

  // OPERATIONAL-READINESS-02 — uma chave por tentativa lógica: rotaciona após sucesso; preservada em "em processamento" (retry da mesma).
  const { key: suggestKey, rotate: rotateSuggestKey } = useIdempotencyKey();
  const generate = trpc.directProcurement.generateJustification.useMutation({
    onSuccess: () => rotateSuggestKey(),
    onError: (e) => { if (shouldRotateAssistKeyOnError(e.data?.code, e.message)) rotateSuggestKey(); },
  });
  const accept = trpc.directProcurement.acceptJustification.useMutation({
    onSuccess: () => { setConfirm(false); void utils.directProcurement.getJustifications.invalidate({ workspaceId }); },
  });
  const rec = generate.data?.recommendation;
  const suggestion = generate.data?.suggestion;
  const changed = Object.keys(buildSavePatch(current, form.values)).length > 0;
  const centralFilled = (["need", "motivation", "legalFoundation"] as const).every((k) => (form.values[k] ?? "").trim().length >= 10);

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">Justificativa da Contratação</h3>
        {!readOnly && <button type="button" onClick={() => generate.mutate({ workspaceId, idempotencyKey: suggestKey })} disabled={generate.isPending}
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
          {generate.isPending ? "Gerando…" : "Gerar sugestão com copilotos"}
        </button>}
      </div>
      {generate.isError && <p className="text-xs text-red-600 dark:text-red-400">{generate.error.message}</p>}

      {rec && (
        <div className="space-y-2 rounded-md border border-indigo-100 dark:border-indigo-900 bg-indigo-50/40 dark:bg-indigo-950/40 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-indigo-900 dark:text-indigo-200">{suggestion ? "Sugestão dos copilotos (não registrada)" : "Sem sugestão da IA"}</span>
            <CopilotAnalysisBadge analysis={rec.analysis} />
          </div>
          <p className="text-foreground"><strong>{RECOMMENDATION_LABELS.reasoning}:</strong> {rec.reasoning}</p>
          <p className="text-muted-foreground"><strong>{RECOMMENDATION_LABELS.explainability}:</strong> {rec.explainability}</p>
          <p className="text-muted-foreground"><strong>{RECOMMENDATION_LABELS.provenance}:</strong> {rec.provenance}</p>
          {rec.pendingFacts.length > 0 && (
            <div className="text-muted-foreground">
              <strong>Informações pendentes (a IA não presumiu):</strong>
              <ul className="ml-4 list-disc">{rec.pendingFacts.map((p, i) => <li key={i}>{p}</li>)}</ul>
            </div>
          )}
          <CopilotAnalysisNote analysis={rec.analysis} />
          {suggestion && (
            <button type="button" onClick={() => { for (const [k] of FIELDS) if (suggestion[k]) form.setField(k, suggestion[k]); setBasedOnSuggestion(true); }}
              className="rounded-md border border-indigo-300 dark:border-indigo-700 px-2 py-1 text-xs font-medium text-indigo-800 dark:text-indigo-200">
              Usar sugestão no formulário (para revisar)
            </button>
          )}
        </div>
      )}

      {FIELDS.map(([k, label]) => (
        <label key={k} className="block text-xs font-medium text-foreground">{label}
          <textarea value={form.values[k] ?? ""} onChange={(e) => form.setField(k, e.target.value)} rows={2} readOnly={readOnly}
            className="mt-1 w-full resize-y rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        </label>
      ))}
      {!readOnly && <>
      <label className="flex items-start gap-2 text-xs text-foreground">
        <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} className="mt-0.5" />
        Revisei o conteúdo e confirmo que esta é a justificativa institucional (a sugestão da IA não é registrada sem este aceite).
      </label>
      {accept.isError && <p className="text-xs text-red-600 dark:text-red-400">{accept.error.message}</p>}
      {accept.isSuccess && <p className="text-xs text-green-700 dark:text-green-300">Justificativa registrada.</p>}
      <button type="button" disabled={!form.ready || !confirm || !centralFilled || !changed || accept.isPending}
        onClick={() => accept.mutate({ workspaceId, ...EMPTY, ...Object.fromEntries(FIELDS.map(([k]) => [k, form.values[k] ?? ""])), basedOnSuggestion, confirmAccept: true })}
        className="w-full rounded-md bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
        {!form.ready ? "Carregando…" : accept.isPending ? "Registrando…" : current ? "Registrar nova versão da justificativa" : "Registrar justificativa"}
      </button>
      {!centralFilled && <p className="text-2xs text-muted-foreground">Necessidade, motivação e fundamento precisam de ao menos 10 caracteres.</p>}
      </>}
    </div>
  );
}
