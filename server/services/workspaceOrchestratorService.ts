/**
 * Sprint 5.0 — Workspace Orchestrator Service (Multi-Copilot Orchestrator)
 *
 * Coordena múltiplos copilotos dentro do Workspace. Os copilotos deixam de atuar
 * isoladamente: uma solicitação é classificada, os copilotos necessários são
 * selecionados, executados em paralelo, seus resultados têm conflitos resolvidos
 * e são consolidados em uma recomendação única entregue ao servidor.
 *
 * Fluxo: Solicitação → Classificação → Seleção → Execução paralela →
 *        Resolução de conflitos → Consolidação → Validação → Recomendação.
 */

import type { CognitiveCostBudget } from "./cognitiveCostBudget";
import type { CopilotType } from "../domain/institutionalCopilot";
import { rankCopilots } from "./copilotOrchestratorService";
import { runCopilotReasoning } from "./copilotReasoningService";
import { aggregateRiskLevel, type RecommendationRisk } from "../domain/copilotRecommendation";
// RC-5.0 — Institutional Knowledge Integration Layer (Orchestrator → Resolver → ContextPackage).
import { resolveInstitutionalContextPackage } from "./institutionalIntegration/institutionalKnowledgeIntegration";
import type { ContextPackage } from "../domain/institutionalIntegration/contextPackage";
import type { OfficialCorpusBuildResult } from "./officialCorpus/officialCorpusBuilder";
import type { CopilotExecutionOutcome } from "./copilotReasoningService";
import { deriveCopilotAnalysisState, type CopilotAnalysisSummary } from "@shared/copilotAnalysis";

export interface PerCopilotResult {
  readonly copilotType: CopilotType;
  /** Texto da análise da IA quando concluída; caso contrário, descrição do que foi recuperado (nunca "análise"). */
  readonly summary: string;
  /** GOV-018 — relevância textual média das evidências REAIS do copiloto (não é confiança). */
  readonly evidenceRelevance: number;
  readonly riskLevel: "nenhum" | "baixo" | "medio" | "alto" | "critico";
  readonly suggestions: readonly string[];
  readonly legalBasis: readonly string[];
  readonly risks: readonly RecommendationRisk[];
  readonly groundingOnly: boolean;
  /** GOV-019 — status real da execução cognitiva deste copiloto. */
  readonly execution: CopilotExecutionOutcome;
}

export interface ConsolidatedRecommendation {
  /**
   * IA-024 — síntese a partir das RESPOSTAS EFETIVAS da IA (por copiloto). Sem nenhuma análise concluída, declara a
   * indisponibilidade em vez de uma frase genérica que parece resultado.
   */
  readonly summary: string;
  /** Apontamentos para as evidências REAIS recuperadas ("Considere: …"); vazio sem evidência. */
  readonly suggestions: readonly string[];
  readonly risks: readonly RecommendationRisk[];
  readonly legalBasis: readonly string[];
  /** GOV-018/019 — estado veraz da análise + cobertura de evidências reais (substitui a "confiança" sintética). */
  readonly analysis: CopilotAnalysisSummary;
  /** Copilotos cuja análise da IA foi CONCLUÍDA (não apenas solicitados). */
  readonly participatingCopilots: readonly CopilotType[];
  readonly requiresHumanReview: boolean;
}

export interface MultiCopilotResult {
  readonly request: string;
  readonly selectedCopilots: readonly CopilotType[];
  readonly perCopilot: readonly PerCopilotResult[];
  readonly consolidated: ConsolidatedRecommendation;
  readonly conflicts: readonly string[];
  /** RC-5.0 — ContextPackage institucional resolvido (quando `institutional` é informado). */
  readonly contextPackage?: ContextPackage;
}

/** RC-5.0 — parâmetros de resolução do contexto institucional (opcional, aditivo). */
export interface InstitutionalOrchestrationInput {
  readonly corpus: OfficialCorpusBuildResult;
  readonly tenantId: number;
  readonly taskType: string;
  readonly businessDomain?: string | null;
  readonly query?: string;
  readonly userContext?: { state?: string | null; municipality?: string | null };
}

function uniq<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}

/**
 * Coordena múltiplos copilotos para uma solicitação e retorna uma recomendação
 * consolidada. Determinístico e replay-safe (ordena por tipo de copiloto).
 */
export async function orchestrateMultiCopilot(params: {
  organizationId: number;
  request: string;
  copilotTypes?: CopilotType[];
  correlationId: string;
  invoke?: (prompt: string) => Promise<string>;
  /** RC-5.0 — quando presente, o Orchestrator resolve o ContextPackage institucional (Resolver → Retrieval). */
  institutional?: InstitutionalOrchestrationInput;
  /**
   * IA-025 — instruções da tarefa + fatos do processo, enviadas ao engine junto da consulta. Separadas de `request`
   * (que é a consulta de RECUPERAÇÃO) para não poluir a busca lexical com o texto das instruções.
   */
  instructions?: string;
  /** IA-024 — structured output repassado a cada copiloto (o chamador revalida a resposta). */
  responseSchema?: { name: string; schema: Record<string, unknown> };
  maxOutputTokens?: number;
  /** Ator humano solicitante (proveniência da execução cognitiva). */
  actorUserId?: number;
  /** AI-COST-ENFORCEMENT-01 — orçamento vinculante da operação, compartilhado (reserva síncrona) entre os copilotos paralelos. */
  costBudget?: CognitiveCostBudget;
  /**
   * COGNITIVE-DOCUMENT-FIDELITY-01 — instruções/structured output PRÓPRIOS de um copiloto (ex.: o redator da minuta
   * responde no schema do documento enquanto os demais seguem analistas em texto livre). Mesma execução por copiloto:
   * não acrescenta chamadas; ausente ⇒ comportamento anterior.
   */
  copilotOverrides?: Partial<Record<CopilotType, { instructions?: string; responseSchema?: { name: string; schema: Record<string, unknown> } }>>;
}): Promise<MultiCopilotResult> {
  const { organizationId: orgId, request, correlationId } = params;

  // RC-5.0 — passo institucional do Orchestrator: solicita o ContextPackage ANTES da execução.
  // O Corpus é acessado SOMENTE pela Integration Layer (nunca pelos copilotos/engine).
  // Isolamento: o ContextPackage enviado ao prompt é SEMPRE do próprio órgão solicitante (fail-closed).
  if (params.institutional && params.institutional.tenantId !== orgId) {
    throw new Error("ContextPackage de outro órgão recusado: institutional.tenantId difere de organizationId");
  }
  const contextPackage: ContextPackage | undefined = params.institutional
    ? resolveInstitutionalContextPackage(params.institutional.corpus, {
        tenantId: params.institutional.tenantId, businessDomain: params.institutional.businessDomain,
        taskType: params.institutional.taskType, query: params.institutional.query ?? request,
        correlationId, userContext: params.institutional.userContext,
      })
    : undefined;

  // 1) Classificação + seleção dos copilotos necessários
  const selected = params.copilotTypes && params.copilotTypes.length > 0
    ? uniq(params.copilotTypes)
    : uniq(rankCopilots(request, 4).map(r => r.copilotType));

  // 2) Execução paralela
  const runs = await Promise.all(
    selected.map(copilotType =>
      runCopilotReasoning({
        organizationId: orgId,
        copilotType,
        sessionId: `mco:${copilotType}`,
        reasoningId: `mcor:${copilotType}`,
        query: request,
        correlationId,
        invoke: params.invoke,
        // IA-025 — o ContextPackage resolvido é efetivamente CONSUMIDO pelo engine (antes era calculado e descartado).
        contextPackage,
        instructions: params.copilotOverrides?.[copilotType]?.instructions ?? params.instructions,
        responseSchema: params.copilotOverrides?.[copilotType]?.responseSchema ?? params.responseSchema,
        maxOutputTokens: params.maxOutputTokens,
        actorUserId: params.actorUserId,
        costBudget: params.costBudget,
      }).then(r => ({ copilotType, r })),
    ),
  );

  // Ordena por tipo para determinismo
  runs.sort((a, b) => (a.copilotType < b.copilotType ? -1 : a.copilotType > b.copilotType ? 1 : 0));

  const perCopilot: PerCopilotResult[] = runs.map(({ copilotType, r }) => ({
    copilotType,
    summary: r.execution.status === "completed"
      ? r.recommendation.summary
      : `Sem análise da IA para ${copilotType} (${r.execution.status === "failed" ? "execução falhou" : "resposta vazia"}); ${r.context.evidences.length} evidência(s) recuperada(s).`,
    evidenceRelevance: r.recommendation.confidence,
    riskLevel: aggregateRiskLevel(r.recommendation),
    suggestions: r.recommendation.suggestions,
    legalBasis: r.recommendation.legalBasis,
    risks: r.recommendation.risks,
    groundingOnly: r.groundingOnly,
    execution: r.execution,
  }));

  // 3) Resolução de conflitos: divergência de nível de risco entre copilotos
  const conflicts: string[] = [];
  const riskRank: Record<string, number> = { nenhum: 0, baixo: 1, medio: 2, alto: 3, critico: 4 };
  for (let i = 0; i < perCopilot.length; i++) {
    for (let j = i + 1; j < perCopilot.length; j++) {
      const diff = Math.abs(riskRank[perCopilot[i].riskLevel] - riskRank[perCopilot[j].riskLevel]);
      if (diff >= 2) {
        conflicts.push(
          `Divergência de risco entre ${perCopilot[i].copilotType} (${perCopilot[i].riskLevel}) e ${perCopilot[j].copilotType} (${perCopilot[j].riskLevel}) — priorizar o maior risco.`,
        );
      }
    }
  }

  // 4) Consolidação (conservadora: mantém o maior risco, une sugestões/base legal)
  const allSuggestions = uniq(perCopilot.flatMap(p => [...p.suggestions]));
  const allLegal = uniq(perCopilot.flatMap(p => [...p.legalBasis]));
  const allRisks = perCopilot.flatMap(p => [...p.risks]);
  // GOV-018/019 — estado veraz: copilotos concluídos × falhos + cobertura de evidências REAIS (união por id).
  const completed = perCopilot.filter(p => p.execution.status === "completed");
  const failed = perCopilot.filter(p => p.execution.status !== "completed");
  const seenEvidence = new Map<string, string>();
  for (const { r } of runs) for (const e of r.context.evidences) seenEvidence.set(e.id, e.evidenceClass);
  const classes = [...seenEvidence.values()];
  const coverage = {
    normative: classes.filter(c => c === "norma_oficial").length,
    institutional: classes.filter(c => c === "conhecimento_institucional").length,
  };
  const analysis: CopilotAnalysisSummary = {
    state: deriveCopilotAnalysisState({ requested: perCopilot.length, completed: completed.length, evidence: coverage }),
    copilotsRequested: perCopilot.length,
    copilotsCompleted: completed.length,
    copilotsFailed: failed.length,
    evidence: coverage,
  };

  // IA-024 — síntese a partir das respostas EFETIVAS (uma por copiloto concluído); sem nenhuma, declara a ausência.
  const summary = completed.length > 0
    ? completed.map(p => (completed.length > 1 ? `[${p.copilotType}] ${p.summary.trim()}` : p.summary.trim())).join("\n\n")
    : `Nenhuma análise da IA foi concluída (${failed.length} copiloto(s) sem resposta). Exibindo somente as evidências recuperadas, para revisão.`;

  const consolidated: ConsolidatedRecommendation = {
    summary,
    suggestions: allSuggestions.slice(0, 8),
    risks: allRisks,
    legalBasis: allLegal,
    analysis,
    participatingCopilots: completed.map(p => p.copilotType),
    requiresHumanReview: true,
  };

  return { request, selectedCopilots: selected, perCopilot, consolidated, conflicts, contextPackage };
}
