import { READINESS_ANCHOR, type GenerationCta } from "@/lib/editalReadiness";

export interface EditalGenerateCtaProps {
  /** Prontidão da preparação (`null` ⇒ ainda sem estado: o botão segue só as demais regras). */
  cta: GenerationCta | null;
  /** Soma das regras existentes do botão (processo, parâmetros, ponte do TR, preflight, regeneração…). O backend segue fail closed. */
  disabled: boolean;
  pending: boolean;
  bound: boolean;
  /** Motivo visível quando a geração está desabilitada. */
  reason?: string;
  onGenerate: () => void;
  /** MINUTA ASSISTIDA — com modelo institucional, a ação principal é a assistida; a composição sem IA continua ao lado. */
  assist?: { readonly pending: boolean; readonly hasSuggestions: boolean; readonly onAssist: () => void; readonly onRemove: () => void } | null;
}

/**
 * CTA ciente de prontidão. Com pendências: o protagonismo é "Resolver pendências" (navegação para a prontidão — nenhuma escrita) e o botão
 * de geração continua existindo, DESABILITADO, com o motivo visível e associado por `aria-describedby`. Com prontidão completa a geração
 * assume o protagonismo. Presentacional: não decide autoridade.
 */
export default function EditalGenerateCta({ cta, disabled, pending, bound, reason, onGenerate, assist = null }: EditalGenerateCtaProps) {
  const resolving = cta?.primary === "RESOLVE_PENDING";
  const assisting = !resolving && !!assist;
  return (
    <>
      {resolving && (
        <a href={`#${READINESS_ANCHOR}`} className="inline-block w-full rounded-lg bg-primary px-4 py-2 text-center text-sm font-medium text-primary-foreground hover:bg-primary/90 sm:w-auto">{cta.primaryLabel}</a>
      )}
      {assisting && (
        <button type="button" onClick={assist.onAssist} disabled={disabled} aria-describedby={reason ? "edital-generate-reason" : undefined} data-testid="edital-assisted-draft"
          className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground sm:mr-2 sm:w-auto">
          {assist.pending ? "Elaborando com IA..." : assist.hasSuggestions ? "Refazer minuta assistida" : "Elaborar minuta assistida"}
        </button>
      )}
      <button
        type="button"
        onClick={onGenerate}
        aria-describedby={reason ? "edital-generate-reason" : undefined}
        disabled={disabled || resolving}
        className={`w-full rounded-lg px-4 py-2 text-sm font-medium disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground sm:w-auto ${resolving ? "border border-input bg-transparent text-muted-foreground" : assisting ? "border border-input bg-transparent text-foreground hover:bg-accent" : "bg-primary text-primary-foreground hover:bg-primary/90"}`}
      >
        {pending && !assist?.pending ? "Gerando..." : bound ? (cta?.primary === "GENERATE" && cta.primaryLabel ? cta.primaryLabel : "Gerar edital com modelo institucional") : "Gerar edital"}
      </button>
      {assisting && assist.hasSuggestions && (
        <button type="button" onClick={assist.onRemove} disabled={disabled} className="block text-xs font-medium underline disabled:text-muted-foreground">Retirar sugestões da IA</button>
      )}
      {assisting && <p className="text-xs text-muted-foreground">A minuta assistida faz uma chamada de IA: lê o documento importado e os dados do processo e marca cada sugestão para conferência. Nada é registrado nem emitido.</p>}
      {reason && <p id="edital-generate-reason" className="text-xs text-amber-600 dark:text-amber-400">{reason}</p>}
      {!reason && cta?.draftNotice && <p className="text-xs text-muted-foreground">{cta.draftNotice}</p>}
    </>
  );
}
