import React from "react";
import PrepFieldControl from "../procurement/PrepFieldControl";
import { toFormValue } from "@/lib/editalPreparation";
import {
  hasChanges, missingNow, suggestionFormValue, usableSuggestions, visibility, type FormValue, type InstrumentField, type InstrumentSection, type SectionEdits,
} from "./instrumentFields";

/**
 * Editor de UMA seção de dados governados (termo ou contrato): campos do modelo, o que falta e — quando o mesmo dado já existe no sistema — a
 * sugestão com a origem ao lado do campo. Usar a sugestão só preenche o formulário; a gravação continua no botão de registrar, pela pessoa.
 */
export default function FieldSectionEditor({ testKey, title, note, section, edits, known, facts, canRecord, busy, saveLabel, onEdit, onSave }: {
  testKey: string; title: string; note: string; section: InstrumentSection; edits: SectionEdits; known: ReadonlySet<string>; facts: Readonly<Record<string, unknown>>;
  canRecord: boolean; busy: boolean; saveLabel: string; onEdit: (f: InstrumentField, v: FormValue) => void; onSave: () => void;
}) {
  if (section.fields.length === 0) return null;
  const shown = [...section.fields].sort((a, b) => Number(b.clauseSwitch) - Number(a.clauseSwitch)).filter((f) => visibility(f, known, facts) === "SHOWN");
  const missing = missingNow(section, edits, known, facts);
  const usable = canRecord ? usableSuggestions(shown, edits) : [];
  const edited = (f: InstrumentField) => Object.prototype.hasOwnProperty.call(edits, f.path);
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-2" data-testid={`instrument-section-${testKey}`}>
      <legend className="px-1 text-[11px] font-semibold text-foreground">{title}</legend>
      <p className="text-[11px] text-muted-foreground">{note}</p>
      {missing.length > 0 && <p className="text-[11px] text-amber-700 dark:text-amber-300" data-testid={`instrument-missing-${testKey}`}>Falta(m) {missing.length}: {missing.slice(0, 4).map((f) => f.label).join("; ")}{missing.length > 4 ? "…" : ""}</p>}
      {usable.length > 0 && (
        <button type="button" disabled={busy} data-testid={`use-registered-${testKey}`} onClick={() => usable.forEach((f) => onEdit(f, suggestionFormValue(f)))}
          className="w-full rounded-md border border-indigo-400 px-3 py-1.5 text-[11px] font-medium text-indigo-800 hover:bg-indigo-50 disabled:pointer-events-none dark:text-indigo-200 dark:hover:bg-indigo-950">
          Preencher {usable.length === 1 ? "1 campo" : `${usable.length} campos`} com o que já está registrado
        </button>
      )}
      {shown.map((f) => (
        <div key={f.path} className="text-[11px] text-foreground">
          <label className="block">
            <span className="font-medium">{f.label}{f.required ? " *" : ""}</span>
            {f.hint && <span className="block text-muted-foreground">Exigido quando: {f.hint}</span>}
            <PrepFieldControl field={f} value={edited(f) ? edits[f.path] : toFormValue(f, f.currentValue)} disabled={!canRecord || busy} onChange={(v) => onEdit(f, v)} />
          </label>
          {f.suggestion && (
            <p data-testid={`suggestion-${f.path}`} className={f.suggestion.status === "DIVERGENTE" ? "mt-0.5 text-amber-700 dark:text-amber-300" : "mt-0.5 text-muted-foreground"}>
              {f.suggestion.status === "DIVERGENTE" ? "Diverge do já registrado: " : f.suggestion.nature === "CALCULADO" ? "Calculado: " : "Já registrado: "}
              <span className="font-medium text-foreground">{f.suggestion.display}</span> — {f.suggestion.origin}{f.suggestion.note ? `. ${f.suggestion.note}` : ""}
              {canRecord && (
                <button type="button" disabled={busy} aria-label={`Usar em ${f.label}`} onClick={() => onEdit(f, suggestionFormValue(f))} className="ml-1 font-medium text-indigo-700 underline dark:text-indigo-300">Usar</button>
              )}
            </p>
          )}
        </div>
      ))}
      {canRecord ? (
        <button type="button" disabled={busy || !hasChanges(section, edits)} onClick={onSave}
          className="w-full rounded-md bg-indigo-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-indigo-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
          {busy ? "Registrando…" : saveLabel}
        </button>
      ) : <p className="text-[11px] text-muted-foreground">O registro destes dados é feito por gestor(a) do órgão.</p>}
    </fieldset>
  );
}
