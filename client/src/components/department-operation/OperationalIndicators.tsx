import React from "react";
import { trpc } from "../../lib/trpc";

/**
 * OperationalIndicators — REAL (tRPC).
 *
 * Indicadores operacionais consolidados dos Business Domains. NUNCA financeiros.
 */

export interface OperationalIndicatorsProps { compact?: boolean }

// V1 Visual Refinement (passagem 2): KPI institucional — número forte e NEUTRO
// (escaneável, não "dashboard financeiro colorido"); um accent semântico discreto
// (barra lateral) marca só os indicadores que pedem atenção. `alert` = vermelho.
const CARDS: Array<{ key: string; label: string; alert?: boolean }> = [
  { key: "trackedRecords", label: "Registros acompanhados" },
  { key: "finalizedRecords", label: "Registros finalizados" },
  { key: "completedRecords", label: "Registros concluídos" },
  { key: "activeProcesses", label: "Processos ativos" },
  { key: "concludedProcesses", label: "Concluídos" },
  { key: "legalOpinionsAwaiting", label: "Pareceres aguardando" },
  { key: "activeContracts", label: "Contratos em andamento" },
  { key: "contractsExpiring", label: "Contratos vencendo", alert: true },
  { key: "addenda", label: "Aditivos" },
  { key: "pendingTasks", label: "Tarefas pendentes" },
  { key: "pendingRequests", label: "Solicitações pendentes" },
];

export default function OperationalIndicators({ compact = false }: OperationalIndicatorsProps) {
  const { data, isError } = trpc.departmentOperation.indicators.useQuery({});
  const ind = (data?.indicators ?? null) as Record<string, number> | null;

  return (
    <div className={compact ? "grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6" : "grid grid-cols-2 gap-3 sm:grid-cols-4"}>
      {CARDS.map((c) => {
        // Sem resposta do servidor não há número: zero afirmaria algo que não foi lido.
        const value = ind?.[c.key] ?? null;
        const flagged = Boolean(c.alert) && (value ?? 0) > 0;
        return (
          <div
            key={c.key}
            className={`relative overflow-hidden rounded-lg border border-border bg-card ${compact ? "flex items-center gap-2 px-3 py-1.5" : "p-4"} ${flagged ? "border-l-2 border-l-red-500 dark:border-l-red-400" : ""}`}
          >
            <p className={`${compact ? "text-xl" : "text-3xl"} font-bold tabular-nums leading-none text-foreground`}>{value ?? "—"}</p>
            <p className={`${compact ? "leading-tight" : "mt-1.5"} text-xs text-muted-foreground`}>{c.label}</p>
          </div>
        );
      })}
      {isError && <p role="alert" className="col-span-full text-xs text-destructive">Não foi possível atualizar os indicadores.</p>}
    </div>
  );
}
