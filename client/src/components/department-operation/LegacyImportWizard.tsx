import React from "react";
import { trpc } from "../../lib/trpc";
import { RECORD_TYPE_LABELS } from "./labels";
import { LEGACY_IMPORT_BUTTON, LEGACY_IMPORT_NOTE, LEGACY_IMPORT_PENDING, legacyImportResultTitle } from "./legacyImportCopy";

/**
 * LegacyImportWizard — REAL (tRPC).
 *
 * Importação Assistida de processo/contrato legado: PDF/DOCX (convertido em texto)
 * → extração determinística assistida → REGISTRADO DIRETAMENTE como Origem Externa
 * (sem etapa de confirmação dos campos antes de gravar — SEM-060). O sistema nunca
 * transmite ideia de reconstrução perfeita.
 */

export interface LegacyImportWizardProps { onImported?: (recordId: string) => void }

const TYPES = ["processo_licitatorio_legado", "contratacao_direta_legada", "contrato_externo", "aditivo_externo", "ata_externa", "parecer_externo"] as const;

export default function LegacyImportWizard({ onImported }: LegacyImportWizardProps) {
  const utils = trpc.useUtils();
  const [recordType, setRecordType] = React.useState<(typeof TYPES)[number]>("processo_licitatorio_legado");
  const [rawText, setRawText] = React.useState("");

  const importLegacy = trpc.operationRecord.importLegacy.useMutation({
    onSuccess: (res) => {
      void utils.operationRecord.listRecords.invalidate();
      void utils.departmentOperation.timeline.invalidate();
      void utils.departmentOperation.dashboard.invalidate();
      void utils.departmentOperation.indicators.invalidate();
      void utils.departmentOperation.monitoringPanel.invalidate();
      void utils.departmentOperation.monitoringPage.invalidate();
      void utils.departmentOperation.agenda.invalidate();
      onImported?.(res.record.id);
    },
  });

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (rawText.trim()) importLegacy.mutate({ recordType, rawText }); }}
      className="space-y-3 rounded-xl border border-border bg-card p-5">
      <h2 className="text-base font-semibold text-foreground">Importação Assistida</h2>
      <p className="text-xs text-muted-foreground">{LEGACY_IMPORT_NOTE}</p>

      <label className="block text-xs font-medium text-foreground">Tipo
        <select value={recordType} onChange={(e) => setRecordType(e.target.value as typeof recordType)} className="mt-1 w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
          {TYPES.map((t) => <option key={t} value={t}>{RECORD_TYPE_LABELS[t]}</option>)}
        </select>
      </label>
      <textarea value={rawText} onChange={(e) => setRawText(e.target.value)} rows={5} placeholder="Cole aqui o texto do documento legado…" className="w-full resize-y rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />

      {importLegacy.data && (
        <div className="rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          <p className="font-medium">{legacyImportResultTitle(importLegacy.data.confidence)}</p>
          <p className="mt-0.5">{importLegacy.data.disclaimer}</p>
        </div>
      )}
      <button type="submit" disabled={importLegacy.isPending || !rawText.trim()} className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
        {importLegacy.isPending ? LEGACY_IMPORT_PENDING : LEGACY_IMPORT_BUTTON}
      </button>
    </form>
  );
}
