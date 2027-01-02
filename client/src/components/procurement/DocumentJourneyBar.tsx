import { ArrowRight, Check, ChevronRight, Download, Eye, Printer } from "lucide-react";
import {
  exportNote, JOURNEY_LABELS, nextActionLabel, nextJourneyKind, UNSAVED_EXPORT_NOTE,
  type JourneyDocPhase, type JourneyDocState, type JourneyExportAction, type JourneyKind,
} from "@/lib/documentJourney";

/**
 * LICIGOV-FAST PR-1 — barra de jornada DFD → ETP → TR → Edital (presentacional, sem rede).
 *
 * Mostra o estado REAL de cada documento (derivado de `loadProcess`), destaca a etapa aberta, navega entre as
 * etapas sem bloqueio (processo legado pode começar em qualquer uma) e oferece, para o documento aberto,
 * Visualizar / Baixar DOCX / Baixar PDF / Imprimir pelo exportador canônico. Não emite, não aprova, não gera
 * e não altera a etapa registrada do processo.
 */

const PHASE_CLASSES: Record<JourneyDocPhase, string> = {
  absent: "bg-muted text-muted-foreground",
  draft: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  review: "bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300",
  official: "bg-green-100 dark:bg-green-900 text-green-700 dark:text-green-300",
};

const NO_DRAFT_NOTE = "Ainda não há minuta deste documento para visualizar ou exportar.";

const ACTIONS: { action: JourneyExportAction; label: string; icon: typeof Eye; title: string }[] = [
  { action: "view", label: "Visualizar", icon: Eye, title: "Abre o PDF deste documento numa nova aba." },
  { action: "docx", label: "Baixar DOCX", icon: Download, title: "Baixa o arquivo DOCX deste documento." },
  { action: "pdf", label: "Baixar PDF", icon: Download, title: "Baixa o arquivo PDF deste documento." },
  { action: "print", label: "Imprimir", icon: Printer, title: "Abre só o PDF deste documento numa nova aba para imprimir." },
];

export type DocumentJourneyBarProps = {
  current: JourneyKind;
  states: JourneyDocState[];
  onNavigate: (kind: JourneyKind) => void;
  onExport: (action: JourneyExportAction) => void;
  /** Ação de exportação em andamento para o documento aberto (null = nenhuma). */
  pendingAction?: JourneyExportAction | null;
  /** Alguma exportação em andamento (inclusive de outra etapa): as ações ficam indisponíveis até terminar. */
  exportBusy?: boolean;
  /** Há edição não salva na etapa aberta (o arquivo usa o último conteúdo salvo). */
  hasUnsavedEdits?: boolean;
  loading?: boolean;
  /** LICIGOV-FAST-DOC-JOURNEY-01 — minutas cujas fontes mudaram depois da elaboração. */
  outdatedKinds?: readonly string[];
  /** Aviso de atualidade do arquivo que será baixado (ao lado das ações). */
  currencyNote?: string | null;
};

export default function DocumentJourneyBar({
  current, states, onNavigate, onExport, pendingAction = null, exportBusy = false, hasUnsavedEdits = false, loading = false, outdatedKinds = [], currencyNote = null,
}: DocumentJourneyBarProps) {
  const currentState = states.find((s) => s.kind === current);
  const nextKind = nextJourneyKind(current, states.map((s) => s.kind));
  const nextState = nextKind ? states.find((s) => s.kind === nextKind) : undefined;
  const canExport = !loading && !!currentState?.exportable;

  return (
    <section aria-label="Jornada documental" data-testid="document-journey" className="border-b border-border bg-card px-4 py-2 sm:px-6">
      <ol className="flex flex-wrap items-center gap-1.5 text-sm" aria-label="Documentos do processo">
        {states.map((s, i) => {
          const active = s.kind === current;
          return (
            <li key={s.kind} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onNavigate(s.kind)}
                aria-current={active ? "step" : undefined}
                title={`${JOURNEY_LABELS[s.kind].long} — ${s.label}${outdatedKinds.includes(s.kind) ? " — desatualizada" : ""}`}
                className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  active ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border text-foreground hover:bg-accent"
                }`}
              >
                {s.phase === "official" && <Check className="size-4" aria-hidden="true" />}
                <span>{JOURNEY_LABELS[s.kind].short}</span>
                <span className={`rounded-full px-2 py-0.5 text-2xs font-medium ${outdatedKinds.includes(s.kind) ? "bg-amber-500/25 font-semibold text-amber-800 dark:text-amber-200" : PHASE_CLASSES[s.phase]}`}>
                  {loading ? "…" : outdatedKinds.includes(s.kind) ? (s.phase === "official" ? `${s.label} · minuta desatualizada` : "Minuta desatualizada") : s.label}
                </span>
              </button>
              {i < states.length - 1 && <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground/60 sm:block" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>

      <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <JourneyExportButtons kind={current} canExport={canExport} onExport={onExport} pendingAction={pendingAction} exportBusy={exportBusy} />
        {canExport && (currencyNote || hasUnsavedEdits) && (
          <p role="note" data-testid="export-currency-note" className="max-w-xl text-xs font-medium text-amber-800 dark:text-amber-200">{[currencyNote, hasUnsavedEdits ? UNSAVED_EXPORT_NOTE : null].filter(Boolean).join(" ")}</p>
        )}
        {!loading && currentState && (currentState.exportable
          ? <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Como sai o arquivo</summary><JourneyExportNote state={currentState} /></details>
          : <JourneyExportNote state={currentState} />)}
        {nextState && (
          <button
            type="button"
            onClick={() => onNavigate(nextState.kind)}
            className="inline-flex items-center justify-center gap-1.5 self-start rounded-lg bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:ml-auto sm:self-auto"
          >
            {nextActionLabel(nextState)}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

    </section>
  );
}

const EXPORT_BTN =
  "inline-flex items-center gap-1.5 rounded-md border border-input bg-card px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground";

/**
 * PROMPT 15.1 / Frente K — ações de exportação do documento aberto (Visualizar / DOCX / PDF / Imprimir), reutilizadas pela barra
 * da Licitação e pelos Documentos preparatórios da Contratação Direta (mesmo exportador canônico; sem Edital na Direta).
 */
export function JourneyExportButtons({ kind, canExport, onExport, pendingAction = null, exportBusy = false }: {
  kind: JourneyKind; canExport: boolean; onExport: (action: JourneyExportAction) => void;
  pendingAction?: JourneyExportAction | null; exportBusy?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Ações do ${JOURNEY_LABELS[kind].short}`}>
      {ACTIONS.map(({ action, label, icon: Icon, title }) => (
        <button
          key={action}
          type="button"
          onClick={() => onExport(action)}
          disabled={!canExport || pendingAction !== null || exportBusy}
          title={canExport ? title : NO_DRAFT_NOTE}
          className={EXPORT_BTN}
        >
          <Icon className="size-4" aria-hidden="true" />
          {pendingAction === action ? "Preparando…" : label}
        </button>
      ))}
    </div>
  );
}

/** Nota exata sobre o arquivo exportado (minuta identificada × versão emitida). */
export function JourneyExportNote({ state, hasUnsavedEdits = false }: { state: JourneyDocState; hasUnsavedEdits?: boolean }) {
  return (
    <p className="mt-2 text-xs text-muted-foreground" role="note">
      {exportNote(state)}
      {hasUnsavedEdits && state.exportable && <span className="ml-1 font-medium text-amber-700 dark:text-amber-300">{UNSAVED_EXPORT_NOTE}</span>}
    </p>
  );
}
