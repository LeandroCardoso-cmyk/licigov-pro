import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";
import { blockingFieldWrites, rowToEditable, tableProblems, type BlockingField, type BlockingColumn, type EditableRow } from "@/lib/directInstructionComposition";

/**
 * Entrada governada dos dados obrigatórios do processo que a composição ainda não encontrou (ex.: número do DFD citado pela Pesquisa de
 * Preços). Reutiliza a rota existente `institutionalTemplates.governed.recordProcessFields` (RBAC gestor, CAS pelo registro, idempotência,
 * ledger) — nenhum caminho de escrita novo. Uma informação, um preenchimento: o valor fica no processo e é reutilizado por todos os modelos.
 */
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `gfc-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export interface GovernedCapture {
  readonly catalogVersion: string; readonly processRecordRevision: number | null;
  readonly blockingFields: readonly BlockingField[];
  readonly currentBySource: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** Pendências com origem própria: rótulo e onde se resolvem (só orientação). */
  readonly elsewhere?: Readonly<Record<string, { readonly label: string; readonly where: string | null }>>;
  /** Pendências que são fato do processo (unidade requisitante e parâmetros do TR): registradas uma vez, por rota própria. */
  readonly contextFields?: readonly ContextField[];
}
export interface ContextField { readonly name: string; readonly label: string; readonly type: string; readonly destination: "requesting_unit" | "tr_param" }

const DURATION_UNIT_OPTIONS: ReadonlyArray<readonly [string, string]> = [["day", "dias"], ["businessDay", "dias úteis"], ["month", "meses"], ["year", "anos"], ["hour", "horas"], ["minute", "minutos"]];
const cellClass = "w-full rounded-md border border-input bg-background px-1.5 py-1 text-xs";

/** Quadro do processo (ex.: fontes e parâmetros da Pesquisa de Preços): linhas editáveis; dado registrado é reaberto; sugestões só por clique. */
export function TableEditor({ field, value, onChange, disabled }: { field: BlockingField; value: string | undefined; onChange: (v: string) => void; disabled: boolean }) {
  const cols = field.columns ?? [];
  const initial = (): EditableRow[] => {
    const src = Array.isArray(field.currentValue) ? field.currentValue as Array<Record<string, unknown>> : field.suggestedRows && field.name.endsWith("quadroParametros") ? [...field.suggestedRows] : [];
    return src.length ? src.map((r) => rowToEditable(cols, r)) : [rowToEditable(cols, {})];
  };
  const rows: EditableRow[] = value !== undefined && value !== "" ? (() => { try { return JSON.parse(value) as EditableRow[]; } catch { return initial(); } })() : initial();
  const set = (next: EditableRow[]) => onChange(JSON.stringify(next));
  const update = (i: number, key: string, v: string) => set(rows.map((r, j) => (j === i ? { ...r, [key]: v } : r)));
  const fixedStructure = field.name.endsWith("quadroParametros");
  const problems = value !== undefined ? tableProblems(field, value) : [];
  const cell = (c: BlockingColumn, r: EditableRow, i: number) => {
    const readOnly = fixedStructure && (c.key === "inciso" || c.key === "parametro");
    if (c.type === "boolean") return (
      <select aria-label={`${c.label} (linha ${i + 1})`} value={r[c.key] ?? ""} disabled={disabled} onChange={(e) => update(i, c.key, e.target.value)} className={cellClass}>
        <option value="">—</option><option value="true">Sim</option><option value="false">Não</option>
      </select>
    );
    if (c.type === "text" && !readOnly) return <textarea aria-label={`${c.label} (linha ${i + 1})`} value={r[c.key] ?? ""} disabled={disabled} rows={2} onChange={(e) => update(i, c.key, e.target.value)} className={cellClass} />;
    return <input aria-label={`${c.label} (linha ${i + 1})`} type="text" inputMode={c.type === "money" || c.type === "integer" || c.type === "number" ? "decimal" : undefined} value={r[c.key] ?? ""} disabled={disabled || readOnly} readOnly={readOnly} onChange={(e) => update(i, c.key, e.target.value)} className={cellClass} />;
  };
  return (
    <div className="mt-1 space-y-2" data-field={field.name}>
      {field.suggestionNote && <p className="text-2xs text-muted-foreground">{field.suggestionNote}</p>}
      {!fixedStructure && !!field.suggestedRows?.length && (field.suggestionReplaces || !Array.isArray(field.currentValue)) && (
        <button type="button" disabled={disabled} data-testid="table-use-suggestion" onClick={() => set(field.suggestedRows!.map((r) => rowToEditable(cols, r)))}
          className="rounded-md border border-border px-2 py-1 text-xs">{field.suggestionAction ?? "Usar as cotações cadastradas"} ({field.suggestedRows.length})</button>
      )}
      {rows.map((r, i) => (
        <div key={i} className="space-y-1 rounded-md border border-input p-2" data-row={i + 1}>
          <div className="grid gap-1 sm:grid-cols-2">
            {cols.map((c) => (
              <label key={c.key} className="block text-xs"><span className="text-muted-foreground">{c.label}{c.required ? " *" : ""}</span>{cell(c, r, i)}</label>
            ))}
          </div>
          {!fixedStructure && rows.length > 1 && <button type="button" disabled={disabled} onClick={() => set(rows.filter((_, j) => j !== i))} className="text-xs text-red-700 underline">Remover linha</button>}
        </div>
      ))}
      {!fixedStructure && <button type="button" disabled={disabled} onClick={() => set([...rows, rowToEditable(cols, {})])} className="rounded-md border border-border px-2 py-1 text-xs">Adicionar linha</button>}
      {problems.length > 0 && <ul role="alert" className="list-disc pl-4 text-2xs text-amber-800 dark:text-amber-300" data-testid="table-problems">{problems.map((m) => <li key={m}>{m}</li>)}</ul>}
    </div>
  );
}

export default function GovernedFieldsCapture({ processId, governed, onRecorded, testId, disabled = false, note, legend, extinctionContractId, minuteContractId }: {
  processId: string; governed: GovernedCapture; onRecorded: () => void | Promise<unknown>; testId?: string; disabled?: boolean; note?: string; legend?: string;
  /** DIRECT-CONTRACT-EXTINCTION-DELTA-01 — fatos da extinção de contrato de origem Direta: gravados no registro do PRÓPRIO contrato (a instrução ratificada é protegida). */
  extinctionContractId?: string;
  /** DIRECT-CONTRACT-MODEL-ADOPTION-01 — fatos da minuta contratual de contrato de origem Direta: gravados no registro do PRÓPRIO contrato. */
  minuteContractId?: string;
}) {
  const { hasInstitutionalRole } = useOrgRole();
  const canRecord = hasInstitutionalRole("manager");
  const recordProcess = trpc.institutionalTemplates.governed.recordProcessFields.useMutation();
  const recordExtinction = trpc.institutionalTemplates.governed.recordContractExtinctionFields.useMutation();
  const recordMinute = trpc.institutionalTemplates.governed.recordContractMinuteFields.useMutation();
  const record = extinctionContractId ? recordExtinction : minuteContractId ? recordMinute : recordProcess;
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  const keys = React.useRef<Record<string, string>>({});
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  if (governed.blockingFields.length === 0) return null;
  const writes = blockingFieldWrites(governed.blockingFields, edits, governed.currentBySource);

  const submit = async () => {
    if (governed.processRecordRevision === null) return;
    setNotice(null);
    let rev = governed.processRecordRevision;
    try {
      for (const w of writes) {
        const idempotencyKey = (keys.current[w.source] ??= newKey());
        if (extinctionContractId) await recordExtinction.mutateAsync({ contractId: extinctionContractId, source: "PROCESS", catalogVersion: governed.catalogVersion, fields: w.fields, expectedRevision: rev, confirm: true, idempotencyKey });
        else if (minuteContractId) await recordMinute.mutateAsync({ contractId: minuteContractId, source: "PROCESS", catalogVersion: governed.catalogVersion, fields: w.fields, expectedRevision: rev, confirm: true, idempotencyKey });
        else await recordProcess.mutateAsync({ processId, source: w.source as "LIFECYCLE", catalogVersion: governed.catalogVersion, fields: w.fields, expectedRevision: rev, confirm: true, idempotencyKey });
        delete keys.current[w.source];
        rev += 1;
      }
      setEdits({});
      await onRecorded();
      setNotice({ kind: "ok", text: extinctionContractId ? "Dados da extinção registrados no contrato." : minuteContractId ? "Dados da minuta registrados no contrato." : "Dados do processo registrados." });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) keys.current = {};
      await onRecorded();
      setNotice({ kind: "error", text: err.data?.code === "CONFLICT" ? "Os dados do processo foram alterados em outra tela. Nada foi sobrescrito: confira e registre de novo." : plainMessage(err.message) ?? "Não foi possível registrar os dados." });
    }
  };

  return (
    <fieldset className="space-y-2 rounded-md border border-amber-300 p-2" data-testid={testId ?? "governed-fields-capture"}>
      <legend className="px-1 text-xs font-semibold text-foreground">{legend ?? (extinctionContractId ? "Dados da extinção ainda não registrados no contrato" : minuteContractId ? "Dados da minuta ainda não registrados no contrato" : "Dados obrigatórios ainda não registrados no processo")}</legend>
      <p className="text-2xs text-muted-foreground">{note ?? (extinctionContractId ? "Estes dados valem para a extinção deste contrato e ficam no registro do próprio contrato; a instrução da Contratação Direta ratificada não é alterada. Nada é preenchido automaticamente." : minuteContractId ? "Estes dados valem para a minuta deste contrato (designações, garantia, reajuste e origem) e ficam no registro do próprio contrato; a instrução da Contratação Direta ratificada não é alterada. Nada é preenchido automaticamente." : "Informe uma só vez: o valor fica no processo e é reutilizado pelos demais documentos. Nada é preenchido automaticamente.")}</p>
      {governed.blockingFields.map((f) => {
        const Wrap = (f.type === "table" ? "div" : "label") as React.ElementType;
        return (
        <div key={f.name} data-reuse={f.name}>
        <Wrap className="block text-xs text-foreground">
          <span className="font-medium">{f.label} *</span>
          {f.type === "table" ? (
            <TableEditor field={f} value={edits[f.name]} disabled={disabled || !canRecord || record.isPending} onChange={(v) => setEdits((x) => ({ ...x, [f.name]: v }))} />
          ) : f.type === "list" ? (
            <textarea rows={3} data-field={f.name} disabled={disabled || !canRecord || record.isPending} placeholder="Um item por linha"
              value={edits[f.name] ?? (Array.isArray(f.currentValue) ? (f.currentValue as unknown[]).join("\n") : "")}
              onChange={(e) => setEdits((x) => ({ ...x, [f.name]: e.target.value }))}
              className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm" />
          ) : f.type === "duration" ? (
            <span className="mt-1 flex gap-2" data-field={f.name}>
              <input type="number" min={1} aria-label={`${f.label} — quantidade`} disabled={disabled || !canRecord || record.isPending}
                value={(edits[f.name] ?? "").split("|")[0] ?? ""} onChange={(e) => setEdits((x) => ({ ...x, [f.name]: `${e.target.value}|${(x[f.name] ?? "").split("|")[1] || "day"}` }))}
                className="w-24 rounded-md border border-input bg-background px-2 py-1.5 text-sm" />
              <select aria-label={`${f.label} — unidade`} disabled={disabled || !canRecord || record.isPending}
                value={(edits[f.name] ?? "").split("|")[1] || "day"} onChange={(e) => setEdits((x) => ({ ...x, [f.name]: `${(x[f.name] ?? "").split("|")[0] ?? ""}|${e.target.value}` }))}
                className="rounded-md border border-input bg-background px-2 py-1.5 text-sm">
                {DURATION_UNIT_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </span>
          ) : f.type === "boolean" ? (
            <select value={edits[f.name] ?? ""} disabled={disabled || !canRecord || record.isPending} data-field={f.name}
              onChange={(e) => setEdits((x) => ({ ...x, [f.name]: e.target.value }))}
              className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm">
              <option value="">— selecione —</option>
              <option value="true">Sim</option>
              <option value="false">Não</option>
            </select>
          ) : f.type === "enum" && f.enumValues ? (
            <select value={edits[f.name] ?? (typeof f.currentValue === "string" ? f.currentValue : "")} disabled={disabled || !canRecord || record.isPending} data-field={f.name}
              onChange={(e) => setEdits((x) => ({ ...x, [f.name]: e.target.value }))}
              className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm">
              <option value="">— selecione —</option>
              {f.enumValues.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          ) : f.type === "text" ? (
            <textarea rows={3} value={edits[f.name] ?? (typeof f.currentValue === "string" ? f.currentValue : "")} disabled={disabled || !canRecord || record.isPending} data-field={f.name}
              onChange={(e) => setEdits((x) => ({ ...x, [f.name]: e.target.value }))}
              className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm" />
          ) : (
            <input
              type={f.type === "date" ? "date" : f.type === "integer" || f.type === "number" ? "number" : "text"}
              value={edits[f.name] ?? ""} disabled={disabled || !canRecord || record.isPending} data-field={f.name}
              onChange={(e) => setEdits((x) => ({ ...x, [f.name]: e.target.value }))}
              className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm"
            />
          )}
        </Wrap>
          {f.suggestedValue && edits[f.name] !== f.suggestedValue && (
            <div className="mt-1 rounded-md bg-muted/40 p-2 text-2xs text-muted-foreground" data-testid="registered-text" data-from={f.name}>
              Já registrado ({f.suggestedFrom}): “{f.suggestedValue}”{" "}
              {canRecord && <button type="button" disabled={disabled || record.isPending} onClick={(e) => { (e.currentTarget.closest("[data-reuse]")?.querySelector("[data-field]") as HTMLElement | null)?.focus(); setEdits((x) => ({ ...x, [f.name]: f.suggestedValue! })); }} className="font-medium text-primary underline">Usar este texto</button>}
            </div>
          )}
        </div>
        );
      })}
      {canRecord ? (
        <button type="button" disabled={disabled || record.isPending || writes.length === 0 || governed.processRecordRevision === null} onClick={() => void submit()}
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground">
          {record.isPending ? "Registrando…" : "Registrar dados"}
        </button>
      ) : (
        <p className="text-2xs text-muted-foreground">O registro destes dados cabe a gestor(a) do órgão.</p>
      )}
      {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-red-700 dark:text-red-300" : "text-green-700 dark:text-green-300"}`}>{notice.text}</p>}
    </fieldset>
  );
}
