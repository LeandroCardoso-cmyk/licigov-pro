import React from "react";
import PrepFieldControl from "./PrepFieldControl";
import { formatDisplay, parseField, toFormValue, type FormValue, type PendingItem } from "@/lib/editalPreparation";

/**
 * MINUTA-REUSE-01 (D) — padrões do Perfil de Licitações que preenchem a minuta como sugestão. UMA confirmação registra todos neste processo; antes dela a
 * pessoa pode ajustar ou recusar cada um. Sem a confirmação, a minuta segue elaborável e exportável e a emissão é recusada no servidor.
 */
export interface ProfileDefaultsDecision { readonly values: Record<string, unknown>; readonly rejected: string[] }

/** O que será registrado, ou os erros de preenchimento por campo. */
export function profileDefaultsDecision(items: readonly PendingItem[], edits: Readonly<Record<string, FormValue>>, rejected: Readonly<Record<string, boolean>>): ProfileDefaultsDecision & { readonly errors: Record<string, string> } {
  const values: Record<string, unknown> = {}, errors: Record<string, string> = {};
  const off: string[] = [];
  for (const { field } of items) {
    if (rejected[field.name]) { off.push(field.name); continue; }
    if (!(field.name in edits)) { values[field.name] = field.displayValue; continue; }
    const r = parseField(field, edits[field.name]);
    if (!r.ok) errors[field.name] = r.error; else if (r.value === undefined) errors[field.name] = "Informe o valor ou recuse o padrão neste processo."; else values[field.name] = r.value;
  }
  return { values, rejected: off, errors };
}

export default function ProfileDefaultsConfirmation({ items, canConfirm, busy, notice, onConfirm }: {
  items: readonly PendingItem[]; canConfirm: boolean; busy: boolean; notice: { readonly kind: "ok" | "error"; readonly text: string } | null; onConfirm: (d: ProfileDefaultsDecision) => void;
}) {
  const [edits, setEdits] = React.useState<Record<string, FormValue>>({});
  const [rejected, setRejected] = React.useState<Record<string, boolean>>({});
  const [adjusting, setAdjusting] = React.useState<Record<string, boolean>>({});
  // Lista ou valor diferente no Perfil: ajustes feitos sobre o valor anterior não valem para o novo.
  const seen = JSON.stringify(items.map(({ field }) => [field.name, field.displayValue]));
  React.useEffect(() => { setEdits({}); setRejected({}); setAdjusting({}); }, [seen]);
  if (items.length === 0) return notice ? <p role={notice.kind === "error" ? "alert" : "status"} className={`text-sm ${notice.kind === "error" ? "text-destructive" : "text-emerald-700 dark:text-emerald-300"}`}>{notice.text}</p> : null;
  const d = profileDefaultsDecision(items, edits, rejected);
  const kept = items.length - d.rejected.length;
  return (
    <section aria-label="Padrões do Perfil a confirmar" data-testid="profile-defaults" className="space-y-3 rounded-lg border border-amber-500/50 bg-amber-500/5 p-3">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Confirmar os padrões do órgão neste processo ({items.length})</h3>
        <p className="text-xs text-muted-foreground">Estes valores vêm do Perfil de Licitações e já aparecem na minuta como sugestão. Uma confirmação vale para todos. A emissão só é liberada depois dela.</p>
      </div>
      <ul className="space-y-2">
        {items.map(({ field }) => {
          const label = field.description || field.name;
          const off = !!rejected[field.name];
          return (
            <li key={field.name} data-default={field.name} className="space-y-1 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className={off ? "text-muted-foreground line-through" : "text-foreground"}>{label}: <strong>{formatDisplay(field.type, field.displayValue)}</strong></span>
                {canConfirm && !off && !adjusting[field.name] && <button type="button" disabled={busy} className="text-xs font-medium underline" onClick={() => setAdjusting((x) => ({ ...x, [field.name]: true }))} aria-label={`Ajustar ${label}`}>Ajustar</button>}
                {canConfirm && <label className="flex items-center gap-1 text-xs text-muted-foreground"><input type="checkbox" checked={off} disabled={busy} onChange={(e) => { const on = e.target.checked; setRejected((x) => ({ ...x, [field.name]: on })); }} aria-label={`Não usar neste processo: ${label}`} />Não usar neste processo</label>}
              </div>
              {adjusting[field.name] && !off && (
                <PrepFieldControl field={field} value={edits[field.name] ?? toFormValue(field, field.displayValue)} error={d.errors[field.name]} disabled={busy} onChange={(v) => setEdits((x) => ({ ...x, [field.name]: v }))} />
              )}
            </li>
          );
        })}
      </ul>
      {canConfirm ? (
        <button type="button" disabled={busy || Object.keys(d.errors).length > 0} onClick={() => onConfirm({ values: d.values, rejected: d.rejected })}
          className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground sm:w-auto">
          {busy ? "Registrando…" : kept === 0 ? "Registrar que nenhum padrão será usado" : `Confirmar ${kept === 1 ? "1 padrão" : `${kept} padrões`} neste processo`}
        </button>
      ) : <p className="text-xs text-muted-foreground">A confirmação cabe a gestor(a) do órgão.</p>}
      {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-destructive" : "text-emerald-700 dark:text-emerald-300"}`}>{notice.text}</p>}
    </section>
  );
}
