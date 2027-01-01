import React from "react";
import { STATE_LABEL, type ReviewRowView } from "./ProcessReviewPanel";
import { SHORT_LABEL, STAGE_OF, markerRangesFor, otherDocumentsOf, type WorkbenchKind, type WorkbenchStage } from "@/lib/documentWorkbench";
import { minutaReading, showMinutaRange } from "./minutaLocator";

/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — pendências DESTA minuta ao lado do texto. Cada informação aparece uma vez (com origem, valor, estado e documentos afetados), leva
 * ao trecho e é resolvida na origem já existente: o campo governado abre aqui mesmo quando é deste documento; o resto leva à tela dona do dado.
 */
const STATES: readonly ReviewRowView["state"][] = ["PENDENCIA", "RECUPERADO", "SUGESTAO_IA", "TEXTO_DO_MODELO"];
export const GROUP_LABEL: Readonly<Record<ReviewRowView["state"], string>> = { PENDENCIA: "Pendentes", RECUPERADO: "Recuperadas", SUGESTAO_IA: "Sugestões da IA", TEXTO_DO_MODELO: "Texto do modelo" };
const PAGE = 6;
const LINK = "font-medium text-primary underline underline-offset-2 disabled:text-muted-foreground disabled:no-underline";

export interface PendingRailProps {
  readonly kind: WorkbenchKind;
  readonly rows: readonly ReviewRowView[];
  /** Editor governado do próprio dado, quando este documento o registra. `null` ⇒ o dado tem outra tela. */
  readonly editorFor?: (row: ReviewRowView) => React.ReactNode | null;
  readonly onOpenStage?: (s: WorkbenchStage) => void;
  /** Abre os dados e propostas desta minuta. */
  readonly onOpenDetails?: (row: ReviewRowView) => void;
  readonly canKeep?: boolean; readonly keeping?: boolean; readonly onKeep?: (row: ReviewRowView) => void;
}

function PendingRow({ row, kind, editorFor, onOpenStage, onOpenDetails, canKeep, keeping, onKeep }: PendingRailProps & { readonly row: ReviewRowView }) {
  const [editing, setEditing] = React.useState(false);
  const [missed, setMissed] = React.useState(false);
  const at = React.useRef(0);
  const a = row.action;
  const editor = editorFor?.(row) ?? null;
  const others = otherDocumentsOf(row, kind);
  const occurrences = row.documents.find((d) => d.kind === kind)?.occurrences ?? 0;
  const target = a?.document && a.document !== kind ? a.document : null;
  const show = () => {
    const root = minutaReading(kind);
    const spans = root ? markerRangesFor(root.textContent ?? "", row) : [];
    if (!root || spans.length === 0) { setMissed(true); return; }
    setMissed(!showMinutaRange(root, spans[at.current % spans.length]));
    at.current += 1;
  };
  return (
    <li data-information={row.key} data-state={row.state} className="space-y-1 border-t border-border py-2.5 first:border-t-0">
      <p className="text-sm font-medium leading-snug text-foreground">{row.label}</p>
      {row.value && <p className="line-clamp-4 text-xs text-foreground" title={row.value}>{row.value}</p>}
      <p className="text-xs text-muted-foreground">
        {STATE_LABEL[row.state]}{row.origin ? ` · Origem: ${row.origin}` : ""}{others.length ? ` · Também vale para ${others.join(", ")}` : ""}
      </p>
      {a && !editor && <p className="text-xs text-muted-foreground">{a.where}{/[.!?]$/.test(a.where) ? "" : "."}</p>}
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {occurrences > 0 && <button type="button" className={LINK} onClick={show}>{occurrences > 1 ? `Ver no texto (${occurrences} trechos)` : "Ver no texto"}</button>}
        {editor && <button type="button" aria-expanded={editing} className={LINK} onClick={() => setEditing((v) => !v)}>{editing ? "Fechar" : "Informar aqui"}</button>}
        {target && !editor && onOpenStage && <button type="button" className={LINK} onClick={() => onOpenStage(STAGE_OF[target])}>Abrir {SHORT_LABEL[target]}</button>}
        {!target && !editor && a && onOpenDetails && ["registrar", "conferir", "confirmar_perfil"].includes(a.kind) && <button type="button" className={LINK} onClick={() => onOpenDetails(row)}>{a.kind === "registrar" ? "Informar" : "Conferir"}</button>}
        {a?.kind === "corrigir_cadastro" && <a className={LINK} href="/configuracoes">Abrir cadastro do órgão</a>}
        {a?.kind === "conferir_fonte" && canKeep && <button type="button" disabled={keeping} className={LINK} onClick={() => onKeep?.(row)}>Conferi: manter o valor</button>}
      </p>
      {missed && <p role="status" className="text-xs text-muted-foreground">O trecho não foi localizado no texto exibido; ele pode ter sido alterado na edição.</p>}
      {editing && editor}
    </li>
  );
}

export default function DocumentPendingRail(props: PendingRailProps) {
  const { rows } = props;
  const [state, setState] = React.useState<ReviewRowView["state"] | null>(null);
  const [limit, setLimit] = React.useState(PAGE);
  const groups = STATES.map((s) => ({ state: s, count: rows.filter((r) => r.state === s).length })).filter((g) => g.count > 0);
  const active = state && groups.some((g) => g.state === state) ? state : null;
  const shown = active ? rows.filter((r) => r.state === active) : rows;
  if (rows.length === 0) return <p className="text-sm text-muted-foreground" data-testid="pending-rail-empty">Nenhuma pendência nesta minuta.</p>;
  return (
    <div data-testid="pending-rail">
      {groups.length > 1 && (
        <div role="group" aria-label="Filtrar pendências por situação" className="flex flex-wrap gap-1.5 pb-1">
          {groups.map((g) => (
            <button key={g.state} type="button" aria-pressed={active === g.state} onClick={() => { setState(active === g.state ? null : g.state); setLimit(PAGE); }}
              className={`rounded-full border px-2.5 py-1 text-xs font-medium ${active === g.state ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-accent"}`}>
              {GROUP_LABEL[g.state]} {g.count}
            </button>
          ))}
        </div>
      )}
      <ul>{shown.slice(0, limit).map((r) => <PendingRow key={r.key} {...props} row={r} />)}</ul>
      {shown.length > limit && <button type="button" className="mt-1 w-full rounded-md border border-input px-3 py-1.5 text-xs font-medium hover:bg-accent" onClick={() => setLimit((n) => n + PAGE * 2)}>Mostrar mais ({shown.length - limit})</button>}
    </div>
  );
}
