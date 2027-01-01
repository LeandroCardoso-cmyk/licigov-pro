import type { TemplateResolutionView, TrCandidateView, TrDraftCandidateView } from "@/lib/editalTemplateBridge";
import { TR_SELECTION_ANCHOR } from "@/lib/editalReadiness";
import {
  DEFINITION_ABSENT_MESSAGE, DEFINITION_PENDING_MESSAGE, definitionOf, withDefinitionLabel,
  LEGACY_GENERATOR_MESSAGE, MODEL_NOT_ENABLED_HINT, NOT_BOUND_MESSAGE, PARAMETERS_INCOMPLETE_HINT, TR_DRAFT_STATUS_LABEL, TR_PRELIMINARY_NOTICE, TR_REQUIRED_MESSAGE,
  TR_SOLE_SELECTION_NOTICE, TR_RETURNED_DRAFT_ACK_LABEL, TR_RETURNED_DRAFT_WARNING, isReturnedTrDraft, scopeLabel, shortHash, trDraftSelectionId, trDraftUnverifiableReason,
} from "@/lib/editalTemplateBridge";

export interface EditalTemplateBridgeCardProps {
  resolution: TemplateResolutionView | undefined;
  candidates: readonly TrCandidateView[];
  selectedTrId: string | null;
  onSelectTr: (documentId: string | null) => void;
  candidatesLoading?: boolean;
  /** PROMPT 14.3 — minuta vigente do TR (opção PRELIMINAR no mesmo grupo); `null` ⇒ sem minuta do TR. */
  draftCandidate?: TrDraftCandidateView | null;
  /** PROMPT 14.3.1 — ciência da minuta devolvida para ajustes, presa à versão exibida (a tela zera ao trocar a seleção). */
  returnedDraftAcknowledged?: boolean;
  onAcknowledgeReturnedDraft?: (acknowledged: boolean) => void;
  /** A seleção exibida foi feita pela tela (não por um clique): a tela diz isso. */
  soleSelection?: boolean;
}

/**
 * Mostra, ANTES de gerar, qual motor o servidor usará: modelo institucional (BOUND) ou o fluxo governado atual. Em BOUND exige a
 * confirmação humana do TR oficial EXATO (versão + hash vêm do servidor). Presentacional: não decide nada.
 */
export default function EditalTemplateBridgeCard({ resolution, candidates, selectedTrId, onSelectTr, candidatesLoading = false, draftCandidate = null, returnedDraftAcknowledged = false, onAcknowledgeReturnedDraft, soleSelection = false }: EditalTemplateBridgeCardProps) {
  if (!resolution) return null;
  if (resolution.status === "FEATURE_OFF" || resolution.status === "NOT_BOUND") {
    // P14 — fallback explícito: o servidor público sabe que a minuta sairá do gerador resumido (não do modelo completo).
    const hint = resolution.status === "FEATURE_OFF" ? MODEL_NOT_ENABLED_HINT
      : resolution.reason === "NO_BINDING" ? NOT_BOUND_MESSAGE
      : resolution.reason === "PARAMETERS_INCOMPLETE" ? PARAMETERS_INCOMPLETE_HINT : null;
    return (
      <div role="status" data-testid="edital-legacy-generator-notice" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-foreground">
        <p className="font-medium">{LEGACY_GENERATOR_MESSAGE}</p>
        {hint && <p className="mt-1 text-muted-foreground">{hint}</p>}
      </div>
    );
  }
  if (resolution.status === "CONFLICT" || resolution.status === "INVALID") {
    return (
      <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
        <strong>{resolution.status === "CONFLICT" ? "Conflito de vínculos." : "Vínculo inválido."}</strong>{" "}
        {resolution.status === "CONFLICT"
          ? "Há mais de um modelo institucional vigente para este escopo; nenhum é escolhido automaticamente. A geração está bloqueada."
          : `O vínculo do modelo institucional não é válido (${resolution.codes.join(", ")}). A geração está bloqueada.`}
      </div>
    );
  }
  const t = resolution.template;
  const definition = definitionOf(resolution);
  const label = (text: string) => withDefinitionLabel(text, definition.kind);
  const selectable = candidates.filter((c) => c.current);
  return (
    <div className="space-y-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm" aria-label="Modelo institucional aplicado">
      <div>
        <p className="font-semibold text-foreground">Modelo institucional aplicado</p>
        <p className="text-foreground">{t.displayName}</p>
        <p className="text-xs text-muted-foreground">Revisão {t.revision} · {shortHash(t.semanticHash)}</p>
        <p className="text-xs text-muted-foreground">Escopo {scopeLabel(t.scope)}</p>
      </div>
      <fieldset id={TR_SELECTION_ANCHOR} tabIndex={-1} className="space-y-1 scroll-mt-20 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <legend className="text-xs font-medium text-foreground">{label("TR que serve de base (oficial exato ou minuta atual)")}</legend>
        {definition.state === "PENDING" ? <p role="status" data-testid="edital-definition-pending" className="text-xs text-amber-700 dark:text-amber-300">{DEFINITION_PENDING_MESSAGE}</p>
          : candidatesLoading ? <p className="text-xs text-muted-foreground">{label("Carregando TR…")}</p>
          : definition.state === "CHOSEN" && candidates.length === 0 && !draftCandidate ? <p role="status" data-testid="edital-definition-absent" className="text-xs text-amber-700 dark:text-amber-300">{label(DEFINITION_ABSENT_MESSAGE)}</p>
          : candidates.length === 0 && !draftCandidate ? <p role="alert" className="text-xs text-destructive" data-code="TR_OFICIAL_EXATO_NECESSARIO">{TR_REQUIRED_MESSAGE}</p>
          : (
            <ul className="space-y-1">
              {candidates.map((c) => (
                <li key={c.documentId}>
                  <label className="flex items-start gap-2 text-xs">
                    <input type="radio" name="edital-tr-pin" disabled={!c.current} checked={selectedTrId === c.documentId} onChange={() => onSelectTr(c.documentId)} />
                    <span>
                      <strong className="font-medium" data-reference="OFFICIAL">{label("TR oficial")}</strong> · {c.title} · v{c.version} · {shortHash(c.contentHash)} · {c.status} · {new Date(c.createdAt).toLocaleDateString("pt-BR")}
                      {!c.current && <em className="ml-1 text-muted-foreground">(obsoleta — existe versão mais recente)</em>}
                    </span>
                  </label>
                </li>
              ))}
              {draftCandidate && (
                <li key={trDraftSelectionId(draftCandidate)}>
                  <label className="flex items-start gap-2 text-xs">
                    <input type="radio" name="edital-tr-pin" disabled={draftCandidate.revision === null} checked={selectedTrId === trDraftSelectionId(draftCandidate)} onChange={() => onSelectTr(trDraftSelectionId(draftCandidate))} />
                    <span>
                      <strong className="font-medium" data-reference="PRELIMINARY">{label("Minuta preliminar do TR")}</strong> · {draftCandidate.title} ·{" "}
                      {draftCandidate.revision === null ? <em className="text-destructive">{label(trDraftUnverifiableReason(draftCandidate))}</em> : <>versão {draftCandidate.revision}</>}
                      {" "}· <span data-testid="edital-tr-draft-status" className={isReturnedTrDraft(draftCandidate) ? "font-medium text-destructive" : undefined}>{TR_DRAFT_STATUS_LABEL[draftCandidate.draftStatus] ?? draftCandidate.draftStatus}</span> · {shortHash(draftCandidate.contentHash)}
                      <em className="ml-1 text-muted-foreground">(ainda não emitida oficialmente)</em>
                    </span>
                  </label>
                </li>
              )}
            </ul>
          )}
        {soleSelection && <p role="status" data-testid="edital-tr-sole-selection" className="text-xs text-muted-foreground">{label(TR_SOLE_SELECTION_NOTICE)}</p>}
        {candidates.length > 0 && selectable.length === 0 && !draftCandidate && <p className="text-xs text-destructive">{label("Nenhuma versão vigente do TR oficial.")}</p>}
        {draftCandidate && selectedTrId === trDraftSelectionId(draftCandidate) && isReturnedTrDraft(draftCandidate) && (
          <div role="alert" data-testid="edital-tr-returned-warning" className="space-y-1 rounded border border-destructive/40 bg-destructive/5 px-2 py-1.5 text-xs">
            <p className="text-destructive">{label(TR_RETURNED_DRAFT_WARNING)}</p>
            <label className="flex items-start gap-2">
              <input type="checkbox" data-testid="edital-tr-returned-ack" checked={returnedDraftAcknowledged} onChange={(e) => onAcknowledgeReturnedDraft?.(e.target.checked)} />
              <span>{TR_RETURNED_DRAFT_ACK_LABEL}</span>
            </label>
          </div>
        )}
        {draftCandidate && selectedTrId === trDraftSelectionId(draftCandidate) && (
          <p role="status" data-testid="edital-tr-preliminary-notice" className="text-xs text-amber-700 dark:text-amber-300">{label(TR_PRELIMINARY_NOTICE)}</p>
        )}
      </fieldset>
      <p className="text-xs text-muted-foreground">O rascunho será composto pelo modelo institucional e continua editável; a revisão humana é obrigatória antes da emissão.</p>
    </div>
  );
}
