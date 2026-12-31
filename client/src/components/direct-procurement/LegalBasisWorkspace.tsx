import React from "react";
import { trpc } from "../../lib/trpc";

/**
 * LegalBasisWorkspace — REAL (tRPC).
 *
 * PROMPT 13 / Frente B — enquadramento PRELIMINAR por hipótese estruturada (arts. 74/75 da Lei nº 14.133/2021), com
 * descrição, requisitos de instrução e conferência informativa do limite de valor governado. O texto persistido continua
 * sendo o fundamento canônico ("Art. 74, III, f"); outro dispositivo pode ser informado livremente. Nunca bloqueia: a
 * decisão sobre o enquadramento é da autoridade competente.
 */

export interface LegalBasisWorkspaceProps {
  workspaceId: string;
  procurementType?: "dispensa" | "inexigibilidade";
  currentBasis?: string;
  readOnly?: boolean;
  onSaved?: () => void;
}

const OTHER = "__outro__";
const PLACEHOLDER: Record<string, string> = {
  dispensa: "Ex.: Art. 75, IV, alínea c",
  inexigibilidade: "Ex.: Art. 74, III, alínea c",
};
const LIMIT_CLASSES: Record<string, string> = {
  dentro: "text-green-700 dark:text-green-300",
  acima: "text-red-700 dark:text-red-300",
};

export default function LegalBasisWorkspace({ workspaceId, procurementType = "dispensa", currentBasis = "", readOnly = false, onSaved }: LegalBasisWorkspaceProps) {
  const utils = trpc.useUtils();
  const guidance = trpc.directProcurement.getLegalBasisGuidance.useQuery({ workspaceId });
  const hypotheses = guidance.data?.hypotheses ?? [];
  const [choice, setChoice] = React.useState<string>("");
  const [freeText, setFreeText] = React.useState(currentBasis);
  const [justification, setJustification] = React.useState("");
  const [hydrated, setHydrated] = React.useState(false);

  // Hidrata a escolha a partir do fundamento persistido (hipótese reconhecida ⇒ seleção; senão ⇒ outro dispositivo).
  React.useEffect(() => {
    if (!guidance.data || hydrated) return;
    if (guidance.data.selected) setChoice(guidance.data.selected.id);
    else if (currentBasis) setChoice(OTHER);
    setHydrated(true);
  }, [guidance.data, currentBasis, hydrated]);

  const selected = hypotheses.find((h) => h.id === choice) ?? null;
  const legalBasis = choice === OTHER ? freeText.trim() : selected?.display ?? "";

  const save = trpc.directProcurement.selectLegalBasis.useMutation({
    onSuccess: () => {
      void utils.directProcurement.loadProcess.invalidate({ workspaceId });
      void utils.directProcurement.getLegalBasisGuidance.invalidate({ workspaceId });
      onSaved?.();
    },
  });
  const persistedIsSelection = !!currentBasis && currentBasis === legalBasis;

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (legalBasis) save.mutate({ workspaceId, legalBasis, justification: justification || undefined }); }}
      className="space-y-3 rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-semibold text-foreground">Fundamento Legal (enquadramento preliminar)</h3>
      <p className="text-xs text-muted-foreground">Indique a hipótese que o setor entende aplicável. O enquadramento é confirmado pela autoridade competente, com análise jurídica quando cabível.</p>
      <label className="block text-xs font-medium text-foreground">
        Hipótese legal
        <select value={choice} onChange={(e) => setChoice(e.target.value)} disabled={readOnly}
          className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
          <option value="">Selecione…</option>
          {hypotheses.map((h) => <option key={h.id} value={h.id}>{h.display} — {h.title}</option>)}
          <option value={OTHER}>Outro dispositivo (informar)</option>
        </select>
      </label>
      {choice === OTHER && (
        <input value={freeText} onChange={(e) => setFreeText(e.target.value)} placeholder={PLACEHOLDER[procurementType]} disabled={readOnly}
          aria-label="Dispositivo legal"
          className="w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
      )}
      {selected && (
        <div className="space-y-1 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground" data-testid="legal-hypothesis-detail">
          <p>{selected.description}</p>
          <p className="font-medium text-foreground">Documentos que a hipótese exige (somados ao checklist do art. 72):</p>
          <ul className="list-disc pl-4">{selected.requirements.map((r) => <li key={r}>{r}</li>)}</ul>
          {selected.alerts?.map((a) => <p key={a} className="text-amber-700 dark:text-amber-300">Atenção: {a}</p>)}
        </div>
      )}
      {persistedIsSelection && guidance.data?.limitCheck && (
        <p className={`text-xs ${LIMIT_CLASSES[guidance.data.limitCheck.status] ?? "text-muted-foreground"}`} data-testid="legal-limit-check">
          Limite de valor: {guidance.data.limitCheck.message}
        </p>
      )}
      {!readOnly && (
        <>
          <textarea value={justification} onChange={(e) => setJustification(e.target.value)} rows={3} placeholder="Por que esta hipótese se aplica a esta contratação…"
            className="w-full resize-y rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
          {save.isError && <p className="text-xs text-red-600 dark:text-red-400">{save.error.message}</p>}
          <button type="submit" disabled={save.isPending || !legalBasis} className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
            {save.isPending ? "Salvando…" : "Salvar fundamento"}
          </button>
        </>
      )}
    </form>
  );
}
