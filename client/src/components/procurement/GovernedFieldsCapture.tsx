import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";
import { blockingFieldWrites, type BlockingField } from "@/lib/directInstructionComposition";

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
}

export default function GovernedFieldsCapture({ processId, governed, onRecorded, testId, disabled = false, note }: { processId: string; governed: GovernedCapture; onRecorded: () => void | Promise<unknown>; testId?: string; disabled?: boolean; note?: string }) {
  const { hasInstitutionalRole } = useOrgRole();
  const canRecord = hasInstitutionalRole("manager");
  const record = trpc.institutionalTemplates.governed.recordProcessFields.useMutation();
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
        await record.mutateAsync({ processId, source: w.source as "LIFECYCLE", catalogVersion: governed.catalogVersion, fields: w.fields, expectedRevision: rev, confirm: true, idempotencyKey });
        delete keys.current[w.source];
        rev += 1;
      }
      setEdits({});
      await onRecorded();
      setNotice({ kind: "ok", text: "Dados do processo registrados." });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) keys.current = {};
      await onRecorded();
      setNotice({ kind: "error", text: err.data?.code === "CONFLICT" ? "Os dados do processo foram alterados em outra tela. Nada foi sobrescrito: confira e registre de novo." : plainMessage(err.message) ?? "Não foi possível registrar os dados." });
    }
  };

  return (
    <fieldset className="space-y-2 rounded-md border border-amber-300 p-2" data-testid={testId ?? "governed-fields-capture"}>
      <legend className="px-1 text-xs font-semibold text-foreground">Dados obrigatórios ainda não registrados no processo</legend>
      <p className="text-[11px] text-muted-foreground">{note ?? "Informe uma só vez: o valor fica no processo e é reutilizado pelos demais documentos. Nada é preenchido automaticamente."}</p>
      {governed.blockingFields.map((f) => (
        <label key={f.name} className="block text-xs text-foreground">
          <span className="font-medium">{f.label} *</span>
          {f.type === "boolean" ? (
            <select value={edits[f.name] ?? ""} disabled={disabled || !canRecord || record.isPending} data-field={f.name}
              onChange={(e) => setEdits((x) => ({ ...x, [f.name]: e.target.value }))}
              className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1 text-xs">
              <option value="">— selecione —</option>
              <option value="true">Sim</option>
              <option value="false">Não</option>
            </select>
          ) : f.type === "enum" && f.enumValues ? (
            <select value={edits[f.name] ?? ""} disabled={disabled || !canRecord || record.isPending} data-field={f.name}
              onChange={(e) => setEdits((x) => ({ ...x, [f.name]: e.target.value }))}
              className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1 text-xs">
              <option value="">— selecione —</option>
              {f.enumValues.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          ) : (
            <input
              type={f.type === "date" ? "date" : f.type === "integer" || f.type === "number" ? "number" : "text"}
              value={edits[f.name] ?? ""} disabled={disabled || !canRecord || record.isPending} data-field={f.name}
              onChange={(e) => setEdits((x) => ({ ...x, [f.name]: e.target.value }))}
              className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1 text-xs"
            />
          )}
        </label>
      ))}
      {canRecord ? (
        <button type="button" disabled={disabled || record.isPending || writes.length === 0 || governed.processRecordRevision === null} onClick={() => void submit()}
          className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:bg-muted disabled:text-muted-foreground">
          {record.isPending ? "Registrando…" : "Registrar dados"}
        </button>
      ) : (
        <p className="text-[11px] text-muted-foreground">O registro destes dados cabe a gestor(a) do órgão.</p>
      )}
      {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-red-700 dark:text-red-300" : "text-green-700 dark:text-green-300"}`}>{notice.text}</p>}
    </fieldset>
  );
}
