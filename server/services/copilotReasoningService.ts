/**
 * Sprint 4.9 — Copilot Reasoning Service · RC-4.1 (ativação cognitiva).
 *
 * Reasoning especializado de um copiloto. O copiloto é apenas ESPECIALISTA DE DOMÍNIO:
 * monta contexto (RAG + KG), seleciona grounding, indica documentos/legislação e prepara
 * o payload. Ele NÃO executa provider nem monta o prompt final — solicita uma Cognitive
 * Task ao AIExecutionEngine (única porta cognitiva), que usa o Prompt Builder tipado,
 * seleciona o provider (Mock nesta fase) e valida a CognitiveResponse.
 *
 * O ponto de injeção `invoke` permanece para testes/legado (allowlist). Governança:
 * nenhuma decisão; toda saída exige revisão humana.
 */

import { executeCognitiveTask } from "./aiExecutionEngine";
import type { CopilotType } from "../domain/institutionalCopilot";
import { getCopilotDefinition } from "../domain/institutionalCopilot";
import type { CognitiveTaskId } from "../domain/cognitiveTask";
import {
  createCopilotDecisionTrace,
  appendTraceStep,
  type CopilotDecisionTrace,
} from "../domain/copilotDecisionTrace";
import type { CopilotRecommendation } from "../domain/copilotRecommendation";
import { buildCopilotContext, renderContextBlock, type CopilotContext } from "./copilotContextEngineService";
import { buildRecommendation } from "./copilotRecommendationService";
import type { ContextPackage } from "../domain/institutionalIntegration/contextPackage";
import type { CognitiveCostBudget } from "./cognitiveCostBudget";

export interface ReasoningInput {
  organizationId: number;
  copilotType: CopilotType;
  sessionId: string;
  reasoningId: string;
  query: string;
  correlationId: string;
  /** Ponto de injeção do pipeline oficial (default: AIExecutionEngine). Facilita replay/testes. */
  invoke?: (prompt: string) => Promise<string>;
  /** IA-025 — ContextPackage institucional resolvido pelo Orchestrator; repassado ao engine (antes era descartado). */
  contextPackage?: ContextPackage;
  /** IA-025 — instruções/fatos da tarefa (vão ao engine com a consulta; não entram na recuperação). */
  instructions?: string;
  /** IA-024 — structured output: JSON Schema que o provider deve conformar (o chamador revalida com Zod). */
  responseSchema?: { name: string; schema: Record<string, unknown> };
  /** Teto de tokens de saída desta execução (custo/latência). */
  maxOutputTokens?: number;
  /** Ator humano que solicitou (proveniência da execução cognitiva); ausente ⇒ "system". */
  actorUserId?: number;
  /** AI-COST-ENFORCEMENT-01 — orçamento vinculante da operação (compartilhado entre copilotos paralelos). */
  costBudget?: CognitiveCostBudget;
}

/**
 * GOV-019 — resultado VERAZ da execução cognitiva do copiloto (antes a falha era engolida e o fallback determinístico
 * era apresentado como análise). `completed` só quando o provider devolveu conteúdo; `failed` = erro/indisponibilidade
 * (o código é técnico e vai para a proveniência, nunca para a tela); `empty` = provider respondeu sem conteúdo.
 */
export interface CopilotExecutionOutcome {
  readonly status: "completed" | "failed" | "empty";
  /** Texto efetivamente produzido pelo provider ("" quando não houve análise). */
  readonly responseText: string;
  readonly errorCode: string | null;
  readonly executionId: string | null;
  readonly provider: string | null;
  readonly model: string | null;
}

export interface ReasoningResult {
  readonly context: CopilotContext;
  readonly recommendation: CopilotRecommendation;
  readonly trace: CopilotDecisionTrace;
  readonly groundingOnly: boolean;
  readonly execution: CopilotExecutionOutcome;
}

/**
 * Constrói o prompt aterrado do copiloto. Sempre inclui: papel especializado,
 * contexto institucional recuperado, e aviso de revisão obrigatória. Nunca cru.
 */
export function buildGroundedPrompt(copilotType: CopilotType, context: CopilotContext): string {
  const def = getCopilotDefinition(copilotType);
  return [
    `Você é o ${def.name}, especialista institucional em ${def.domain} no âmbito da Lei 14.133/2021.`,
    `Sua função é APOIAR o servidor público: orientar, estruturar, sugerir, explicar e identificar riscos.`,
    `Você NÃO toma decisões, NÃO assina documentos e NÃO emite parecer/decisão definitiva.`,
    `Baseie-se EXCLUSIVAMENTE no contexto institucional abaixo. Se faltar fundamento, declare a limitação.`,
    "",
    renderContextBlock(context),
    "",
    `Produza uma orientação fundamentada, com sugestões, riscos e base legal. Toda saída será revisada por servidor competente.`,
  ].join("\n");
}

/**
 * Mapeia cada copiloto especialista → a Cognitive Task que o AIExecutionEngine executa.
 * O copiloto define O QUE precisa; a Task carrega policy/grounding/prompt builder.
 */
export const COPILOT_TASK: Readonly<Record<CopilotType, CognitiveTaskId>> = {
  agente_contratacao: "GENERATE_DOCUMENT",
  pregoeiro: "PROCUREMENT_REASONING",
  planejamento: "PROCUREMENT_REASONING",
  tr_intelligence: "ITEM_REASONING",
  juridico: "LEGAL_REASONING",
  pesquisa_precos: "PROCUREMENT_REASONING",
  contratos: "CONTRACT_REASONING",
  controle_interno: "COMPLIANCE_CHECK",
};

export async function runCopilotReasoning(input: ReasoningInput): Promise<ReasoningResult> {
  const { organizationId, copilotType, sessionId, reasoningId, query, correlationId } = input;

  let trace = createCopilotDecisionTrace({ organizationId, sessionId, reasoningId, correlationId });
  trace = appendTraceStep(trace, {
    type: "copilot_selection", summary: `Copiloto ${copilotType} selecionado.`,
    inputRef: query.slice(0, 40), outputRef: copilotType, evidenceCount: 0,
  });

  // Contexto (RAG + KG)
  const context = await buildCopilotContext({ organizationId, copilotType, query, correlationId });
  trace = appendTraceStep(trace, {
    type: "context_assembly", summary: `Contexto montado com ${context.evidences.length} evidência(s).`,
    inputRef: query.slice(0, 40), outputRef: context.id, evidenceCount: context.evidences.length,
  });
  trace = appendTraceStep(trace, {
    type: "knowledge_graph", summary: `${context.graphNodeIds.length} nó(s) do grafo.`,
    inputRef: query.slice(0, 40), outputRef: context.graphNodeIds.join(",").slice(0, 40), evidenceCount: context.graphNodeIds.length,
  });
  trace = appendTraceStep(trace, {
    type: "institutional_rag", summary: `${context.legalRefs.length} referência(s) legal(is).`,
    inputRef: query.slice(0, 40), outputRef: `refs:${context.legalRefs.length}`, evidenceCount: context.legalRefs.length,
  });

  // Reasoning: o copiloto prepara o contexto aterrado; o Engine faz a cognição.
  const prompt = input.instructions
    ? `${buildGroundedPrompt(copilotType, context)}\n\n${input.instructions}`
    : buildGroundedPrompt(copilotType, context);
  const cognitiveQuery = input.instructions ? `${query}\n\n${input.instructions}` : query;
  let reasoningText = "";
  let errorCode: string | null = null;
  let executionId: string | null = null;
  let provider: string | null = null;
  let model: string | null = null;
  try {
    if (input.invoke) {
      // Ponto de injeção (testes/legado allowlist): usa o prompt aterrado diretamente.
      reasoningText = await input.invoke(prompt);
    } else {
      // Ativação cognitiva (RC-4.1): default roteia pelo AIExecutionEngine (única porta cognitiva).
      const exec = await executeCognitiveTask({
        task: COPILOT_TASK[copilotType],
        tenantId: organizationId,
        userId: input.actorUserId !== undefined ? String(input.actorUserId) : "system",
        correlationId,
        query: cognitiveQuery,
        groundingBlock: renderContextBlock(context),
        documentRefs: context.evidences.map(e => e.id),
        lawRefs: context.legalRefs.map(r => r.citation),
        contextPackage: input.contextPackage,
        responseSchema: input.responseSchema,
        maxOutputTokens: input.maxOutputTokens,
        costBudget: input.costBudget,
      });
      reasoningText = exec.response.content ?? "";
      executionId = exec.context.id;
      provider = exec.context.outcome.provider;
      model = exec.context.outcome.model;
    }
  } catch (err) {
    // GOV-019 — a falha é REGISTRADA e propagada como estado (nunca convertida em "análise" silenciosa). A falha do
    // provider já é persistida pelo engine (recordCognitiveFailure); aqui só o código, sem conteúdo/PII.
    reasoningText = "";
    errorCode = (err as { name?: string })?.name || "AI_EXECUTION_ERROR";
    console.warn(`[copilot-reasoning] execução cognitiva falhou copilot=${copilotType} tenant=${organizationId} correlationId=${correlationId} code=${errorCode}`);
  }
  const execution: CopilotExecutionOutcome = {
    status: errorCode ? "failed" : reasoningText.trim().length > 0 ? "completed" : "empty",
    responseText: errorCode ? "" : reasoningText,
    errorCode, executionId, provider, model,
  };
  const groundingOnly = reasoningText.trim().length === 0;
  trace = appendTraceStep(trace, {
    type: "reasoning", summary: execution.status === "failed" ? `Execução da IA falhou (${execution.errorCode}); sem análise.` : groundingOnly ? "Provider sem conteúdo; sem análise." : "Reasoning via provider.",
    inputRef: context.id, outputRef: groundingOnly ? "grounding_only" : "provider", evidenceCount: context.evidences.length,
  });

  // Recomendação fundamentada
  const recommendation = buildRecommendation({
    organizationId, sessionId, copilotType, context,
    reasoningText, correlationId,
  });
  trace = appendTraceStep(trace, {
    type: "recommendation", summary: `Recomendação ${recommendation.kind} (confiança ${recommendation.confidence.toFixed(2)}).`,
    inputRef: context.id, outputRef: recommendation.id, evidenceCount: recommendation.evidenceIds.length,
  });
  trace = appendTraceStep(trace, {
    type: "explainability", summary: "Cadeia de reasoning registrada para auditabilidade.",
    inputRef: recommendation.id, outputRef: trace.id, evidenceCount: 0,
  });

  return { context, recommendation, trace, groundingOnly, execution };
}
