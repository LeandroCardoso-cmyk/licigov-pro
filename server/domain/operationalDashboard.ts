/**
 * FASE 5 — Centro de Operações: Dashboard e Painel de Acompanhamento (lógica pura)
 *
 * Funções puras que CONSOLIDAM (sem duplicar) dados vindos dos Business Domains —
 * processos, contratações diretas, contratos, pareceres, solicitações. Calculam os
 * indicadores operacionais (NUNCA financeiros) e a "Situação Geral" por cor.
 * Determinístico, replay-safe.
 */

/** Cores da Situação Geral do painel (substitui a planilha). */
export type SituationColor = "verde" | "amarelo" | "azul" | "vermelho" | "cinza";

export const SITUATION_MEANING: Record<SituationColor, string> = {
  verde: "Concluído",
  amarelo: "Em andamento",
  azul: "Evento futuro",
  vermelho: "Atrasado",
  cinza: "Não iniciado",
};

export interface ConsolidatedInput {
  readonly processes: ReadonlyArray<{ status: string; currentStage: string }>;
  readonly directProcurements: ReadonlyArray<{ status: string; currentStage: string }>;
  readonly contracts: ReadonlyArray<{ status: string }>;
  readonly legalOpinionsPending: number;
  readonly institutionalRequestsPending: number;
  readonly addendaCount: number;
  readonly contractsExpiringSoon: number;
  readonly pendingTasks: number;
  /** Registros operacionais ATIVOS (concluídos no ciclo de vida ficam fora das superfícies ativas). */
  readonly operationalRecords?: ReadonlyArray<{ currentStage: string }>;
  /** Registros concluídos no ciclo de vida operacional (histórico; métrica separada). */
  readonly completedOperationalRecords?: number;
}

export interface OperationalIndicators {
  readonly activeProcesses: number;
  readonly concludedProcesses: number;
  readonly legalOpinionsAwaiting: number;
  readonly activeContracts: number;
  readonly contractsExpiring: number;
  readonly addenda: number;
  readonly pendingTasks: number;
  readonly pendingRequests: number;
  /** Registros legados/manuais, separados das métricas canônicas para não contar duas vezes. */
  readonly trackedRecords: number;
  readonly finalizedRecords: number;
  readonly completedRecords: number;
}

import { isFinalizedOperationRecord } from "./operationRecordSchedule";

const CONCLUDED_PROCESS = new Set(["emitido", "arquivado", "concluido", "publicado"]);
const CONCLUDED_CONTRACT = new Set(["encerrado", "arquivado", "rescindido"]);

/** Indicadores operacionais consolidados. NUNCA inclui valores financeiros. */
export function computeIndicators(input: ConsolidatedInput): OperationalIndicators {
  const allProcesses = [...input.processes, ...input.directProcurements];
  const activeProcesses = allProcesses.filter(p => !CONCLUDED_PROCESS.has(p.status)).length;
  const concludedProcesses = allProcesses.filter(p => CONCLUDED_PROCESS.has(p.status)).length;
  const activeContracts = input.contracts.filter(c => !CONCLUDED_CONTRACT.has(c.status)).length;
  return {
    activeProcesses,
    concludedProcesses,
    legalOpinionsAwaiting: input.legalOpinionsPending,
    activeContracts,
    contractsExpiring: input.contractsExpiringSoon,
    addenda: input.addendaCount,
    pendingTasks: input.pendingTasks,
    pendingRequests: input.institutionalRequestsPending,
    trackedRecords: input.operationalRecords?.length ?? 0,
    finalizedRecords: input.operationalRecords?.filter(r => isFinalizedOperationRecord(r.currentStage)).length ?? 0,
    completedRecords: input.completedOperationalRecords ?? 0,
  };
}

/** Marco do painel: status + data (ex.: parecer inicial enviado/recebido, publicação). */
export interface PanelMarker {
  readonly done: boolean;
  readonly date: string;
}

/**
 * Situação Geral de uma contratação (cor) a partir do estado consolidado. Regras:
 * atrasado > concluído > evento futuro > em andamento > não iniciado.
 */
export function situationColor(params: {
  overdue: boolean;
  concluded: boolean;
  hasFutureEvent: boolean;
  started: boolean;
}): SituationColor {
  if (params.overdue) return "vermelho";
  if (params.concluded) return "verde";
  if (params.hasFutureEvent) return "azul";
  if (params.started) return "amarelo";
  return "cinza";
}

/** Linha do Painel de Acompanhamento (versão inteligente da planilha). */
export interface MonitoringRow {
  readonly processId: string;
  readonly processNumber: string;
  readonly object: string;
  readonly modality: string;
  readonly currentStage: string;
  readonly origin: string;
  readonly situation: SituationColor;
  readonly eventDate?: string;
  readonly eventEndDate?: string;
  readonly eventTime?: string;
  /**
   * OPERATIONAL-READINESS-02 (C3) — progresso de ELABORAÇÃO documental (minutas com conteúdo × tipos com versão oficial emitida),
   * distinto do marco formal (`currentStage`/`situation`). Só processos licitatórios; ausente nas demais origens.
   */
  readonly documentProgress?: { readonly drafted: number; readonly emitted: number };
}
