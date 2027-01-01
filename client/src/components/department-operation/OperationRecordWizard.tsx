import React from "react";
import { trpc } from "../../lib/trpc";
import { RECORD_TYPE_LABELS } from "./labels";
import { expirationKindFor } from "@shared/operationRecordExpiration";

/**
 * OperationRecordWizard — REAL (tRPC).
 *
 * Cadastro Rápido de um registro operacional legado/manual — processo completo OU
 * apenas uma parte (só um contrato, só uma reunião…). Nunca obriga reconstrução
 * completa. Origem interna ou externa.
 */

export interface OperationRecordWizardProps { onCreated?: (recordId: string) => void }

const TYPES = ["processo_licitatorio_legado", "contratacao_direta_legada", "contrato_externo", "aditivo_externo", "ata_externa", "parecer_externo", "reuniao", "evento", "tarefa", "outro"] as const;

export default function OperationRecordWizard({ onCreated }: OperationRecordWizardProps) {
  const utils = trpc.useUtils();
  const [recordType, setRecordType] = React.useState<(typeof TYPES)[number]>("contrato_externo");
  const [origin, setOrigin] = React.useState<"interna" | "externa">("externa");
  const [number, setNumber] = React.useState("");
  const [object, setObject] = React.useState("");
  const [modality, setModality] = React.useState("");
  const [currentStage, setCurrentStage] = React.useState("");
  const [eventDate, setEventDate] = React.useState("");
  const [eventEndDate, setEventEndDate] = React.useState("");
  const [eventTime, setEventTime] = React.useState("");
  const [expirationDate, setExpirationDate] = React.useState("");
  const hasTerm = expirationKindFor(recordType) !== null;

  const create = trpc.operationRecord.createRecord.useMutation({
    onSuccess: (res) => {
      void utils.operationRecord.listRecords.invalidate();
      void utils.departmentOperation.timeline.invalidate();
      void utils.departmentOperation.dashboard.invalidate();
      void utils.departmentOperation.indicators.invalidate();
      void utils.departmentOperation.monitoringPanel.invalidate();
      void utils.departmentOperation.monitoringPage.invalidate();
      void utils.departmentOperation.agenda.invalidate();
      void utils.departmentOperation.calendar.invalidate();
      onCreated?.(res.record.id);
      setNumber(""); setObject(""); setModality(""); setCurrentStage("");
      setEventDate(""); setEventEndDate(""); setEventTime(""); setExpirationDate("");
    },
  });

  return (
    <form onSubmit={(e) => { e.preventDefault(); create.mutate({ recordType, origin, number: number || undefined, object: object || undefined, modality: modality || undefined, currentStage: currentStage || undefined, eventDate: eventDate || undefined, eventEndDate: eventEndDate || undefined, eventTime: eventTime || undefined, expirationDate: hasTerm && expirationDate ? expirationDate : undefined }); }}
      className="space-y-3 rounded-xl border border-border bg-card p-5">
      <h2 className="text-base font-semibold text-foreground">Cadastro Rápido</h2>
      <p className="text-xs text-muted-foreground">Registre um item legado/externo — processo completo ou apenas uma parte.</p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-foreground">Tipo
          <select value={recordType} onChange={(e) => setRecordType(e.target.value as typeof recordType)} className="mt-1 w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
            {TYPES.map((t) => <option key={t} value={t}>{RECORD_TYPE_LABELS[t]}</option>)}
          </select>
        </label>
        <label className="block text-xs font-medium text-foreground">Origem
          <select value={origin} onChange={(e) => setOrigin(e.target.value as "interna" | "externa")} className="mt-1 w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
            <option value="externa">Externa</option>
            <option value="interna">Interna</option>
          </select>
        </label>
        <input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Número" className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        <input value={modality} onChange={(e) => setModality(e.target.value)} placeholder="Modalidade" className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
      </div>
      <input value={object} onChange={(e) => setObject(e.target.value)} placeholder="Objeto" className="w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
      <input value={currentStage} onChange={(e) => setCurrentStage(e.target.value)} placeholder="Etapa atual (opcional)" className="w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="block text-xs font-medium text-foreground">Data do evento (opcional)
          <input type="date" value={eventDate} onChange={(e) => { setEventDate(e.target.value); if (!e.target.value) { setEventEndDate(""); setEventTime(""); } }} className="mt-1 w-full rounded-md border border-input px-2 py-1.5 text-sm" />
        </label>
        <label className="block text-xs font-medium text-foreground">Data final (opcional)
          <input type="date" value={eventEndDate} min={eventDate || undefined} disabled={!eventDate} onChange={(e) => setEventEndDate(e.target.value)} className="mt-1 w-full rounded-md border border-input px-2 py-1.5 text-sm disabled:bg-muted disabled:text-muted-foreground" />
        </label>
        <label className="block text-xs font-medium text-foreground">Horário (opcional)
          <input type="time" value={eventTime} disabled={!eventDate} onChange={(e) => setEventTime(e.target.value)} className="mt-1 w-full rounded-md border border-input px-2 py-1.5 text-sm disabled:bg-muted disabled:text-muted-foreground" />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">Sem horário, o evento aparece como dia inteiro no calendário.</p>

      {hasTerm && (
        <label className="block text-xs font-medium text-foreground">Término da vigência (opcional)
          <input type="date" aria-label="Término da vigência" value={expirationDate} onChange={(e) => setExpirationDate(e.target.value)} className="mt-1 w-full rounded-md border border-input px-2 py-1.5 text-sm sm:w-1/3" />
          <span className="mt-1 block font-normal text-muted-foreground">Informado o término, o vencimento e os alertas de 90, 60, 30, 15 e 7 dias entram no calendário automaticamente.</span>
        </label>
      )}

      {create.isSuccess && <p className="text-xs text-green-700 dark:text-green-300">Registro criado.</p>}
      {create.isError && <p role="alert" className="text-xs text-destructive">Não foi possível criar o registro: {create.error.message}</p>}
      <button type="submit" disabled={create.isPending} className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
        {create.isPending ? "Salvando…" : "Criar registro"}
      </button>
    </form>
  );
}
