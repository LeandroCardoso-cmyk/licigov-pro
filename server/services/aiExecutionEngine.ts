/**
 * RC-3.5 — AIExecutionEngine (componente PERMANENTE do Cognitive Kernel).
 *
 * Pipeline ÚNICO e oficial de toda inferência de IA do LiciGov Pro. Nenhum Business
 * Domain fala diretamente com um Provider: fala com o AIExecutionEngine, que resolve
 * a AI Execution Policy e delega ao Provider Adapter.
 *
 * Pipeline:
 *   Task → Policy → Prompt → Grounding → Knowledge Graph → RAG → Provider → LLM →
 *   Reasoning → Explainability → Result
 *
 * Determinístico e replay-safe (replayHash via sha256). Multi-tenant. O acesso ao
 * Kernel é gated por kernelAccessService (ai_orchestration) quando o domínio é informado.
 */

import { createHash } from "crypto";
import type { BusinessDomainCode } from "../domain/businessDomain";
import { assertKernelAccess } from "./kernelAccessService";
import { getExecutionPolicy, type AITaskId, type AIExecutionPolicy } from "../_core/ai/executionPolicy";
import { selectProvider, type ProviderResolution } from "../_core/ai/providerAdapter";
// PR D / AI-014 — timeout + retry controlado em volta da chamada ao provider (sem tocar na seleção).
import { resilientAiCall, buildAiRetryPolicy } from "../_core/ai/aiResilience";
// AI-COST-ENFORCEMENT-01 — teto conservador + orçamento vinculante por operação (controle PREVENTIVO).
import { computeExecutionCostCeiling, type CostCeilingResult } from "../domain/aiCostCeiling";
import { reserveExecution, settleExecution, type CognitiveCostBudget, type CognitiveReservation } from "./cognitiveCostBudget";
import { shouldDisableThinking } from "../_core/ai/gemini";
// RC-4.0 — fundação cognitiva
import {
  getCognitiveTask, isBusinessDomainAllowed, type CognitiveTaskId,
} from "../domain/cognitiveTask";
import {
  createExecutionContext, officialReplayHash,
  type AIExecutionContext, type CognitiveRequest, type CognitiveGroundingUsage,
} from "../domain/aiExecutionContext";
import {
  createCognitiveResponse, validateCognitiveResponse, InvalidCognitiveResponse,
  type CognitiveResponse, type CognitiveExplainability, type CognitiveResponseValidation, type CognitiveResponseType,
} from "../domain/cognitiveResponse";
import { getPromptBuilder, type ConversationPromptInput } from "./cognitive/promptBuilders";
import { recordCognitiveObservability, recordCognitiveFailure, type CognitiveObservability } from "./cognitive/cognitiveObservabilityService";
import { TRPCError } from "@trpc/server";
// V1 PRE-PILOT CLOSURE — Fase A1: proveniência cognitiva (captura obrigatória + replay no boundary real).
import {
  captureCognitiveProvenance, captureCognitiveFailure, recordReplayMarker,
  COGNITIVE_REPLAY_OP, type ReplayOriginalLineage,
} from "./cognitive/cognitiveProvenanceService";
import { checkIdempotency, saveIdempotencyResult, failIdempotencyKey } from "./idempotencyService";
import {
  computeInputFingerprint, computeOutputFingerprint, deriveExecutionState,
  type SemanticCognitiveInput, type EvidenceRef,
} from "../domain/cognitiveProvenance";
import { getRulesForTask } from "../domain/institutionalRules";
import { buildReasoningPlan, splitAlternatives, type InstitutionalReasoningPlan } from "../domain/institutionalReasoning";
// RC-5.0 — o engine apenas CONSOME o ContextPackage (tipo puro; nunca acessa o Corpus diretamente).
import type { ContextPackage } from "../domain/institutionalIntegration/contextPackage";

// ADMIN-4 — medidor de uso de IA (melhor esforço; nunca altera a resposta).
import { recordAiUsage, aiUsageRow } from "./aiUsageMeter";

export type PipelineStageName =
  | "task" | "policy" | "prompt" | "grounding" | "knowledge_graph"
  | "rag" | "institutional_rules" | "reasoning_plan" | "copilot" | "provider" | "llm" | "structured_output"
  | "reasoning" | "explainability" | "result";

export interface PipelineStageResult {
  readonly stage: PipelineStageName;
  readonly status: "applied" | "skipped";
  readonly detail: string;
}

export interface AIExecutionInput {
  readonly task: AITaskId;
  readonly organizationId: number;
  readonly prompt: string;
  readonly correlationId: string;
  /** Quando informado, o acesso é validado contra requiredKernelServices do domínio. */
  readonly businessDomain?: BusinessDomainCode;
  readonly systemPrompt?: string;
  readonly metadata?: Record<string, unknown>;
}

export interface AIExecutionExplainability {
  readonly provider: string;
  readonly model: string;
  readonly usedFallback: boolean;
  readonly requiresGrounding: boolean;
  readonly requiresKnowledgeGraph: boolean;
  readonly groundingApplied: boolean;
  readonly knowledgeGraphApplied: boolean;
  readonly reasoning: string;
}

export interface AIExecutionResult {
  readonly task: AITaskId;
  readonly organizationId: number;
  readonly provider: string;
  readonly model: string;
  readonly text: string;
  readonly policy: AIExecutionPolicy;
  readonly stages: PipelineStageResult[];
  readonly explainability: AIExecutionExplainability;
  readonly usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
  readonly correlationId: string;
  /** Hash determinístico dos insumos da execução (replay-safe). */
  readonly replayHash: string;
}

function replayHashOf(input: AIExecutionInput, policy: AIExecutionPolicy, selected: string): string {
  return createHash("sha256")
    .update(JSON.stringify({
      task: input.task, org: input.organizationId, prompt: input.prompt,
      system: input.systemPrompt ?? "", provider: selected, model: policy.model,
      grounding: policy.requiresGrounding, kg: policy.requiresKnowledgeGraph,
    }))
    .digest("hex").slice(0, 32);
}

/**
 * Executa uma tarefa de IA pelo pipeline oficial do Kernel. A decisão de provider
 * ocorre exclusivamente via AI Execution Policy + Provider Adapter — nunca no domínio.
 */
export async function executeAITask(input: AIExecutionInput): Promise<AIExecutionResult> {
  const stages: PipelineStageResult[] = [];

  // ── Kernel gate (quando o domínio é informado) ─────────────────────────────
  if (input.businessDomain) assertKernelAccess(input.businessDomain, "ai_orchestration");

  // Stage: Task
  stages.push({ stage: "task", status: "applied", detail: `Tarefa: ${input.task}` });

  // Stage: Policy
  const policy = getExecutionPolicy(input.task);
  stages.push({ stage: "policy", status: "applied", detail: `Política resolvida (modelo=${policy.model}, preferido=${policy.preferredProvider}).` });

  // Stage: Prompt
  const messages = [
    ...(input.systemPrompt ? [{ role: "system" as const, content: input.systemPrompt }] : []),
    { role: "user" as const, content: input.prompt },
  ];
  stages.push({ stage: "prompt", status: "applied", detail: `Prompt montado (${messages.length} mensagem(ns)).` });

  // Stage: Grounding (gated pela política)
  const groundingApplied = policy.requiresGrounding;
  stages.push({ stage: "grounding", status: groundingApplied ? "applied" : "skipped", detail: groundingApplied ? "Grounding exigido pela política." : "Grounding não exigido." });

  // Stage: Knowledge Graph (gated pela política)
  const kgApplied = policy.requiresKnowledgeGraph;
  stages.push({ stage: "knowledge_graph", status: kgApplied ? "applied" : "skipped", detail: kgApplied ? "Knowledge Graph exigido pela política." : "Knowledge Graph não exigido." });

  // Stage: RAG (segue o grounding)
  stages.push({ stage: "rag", status: groundingApplied ? "applied" : "skipped", detail: groundingApplied ? "RAG institucional acoplado ao grounding." : "RAG não exigido." });

  // Stage: Provider (decisão SOMENTE aqui, via Adapter)
  const resolution: ProviderResolution = selectProvider(policy.preferredProvider, policy.fallbackProvider);
  stages.push({ stage: "provider", status: "applied", detail: `Provider selecionado: ${resolution.selected}${resolution.usedFallback ? " (fallback)" : ""}.` });

  // Stage: LLM (com timeout + retry controlado — AI-014)
  const generated = await resilientAiCall(
    () => resolution.provider.generate({ messages, maxTokens: policy.maxContext }),
    {
      provider: resolution.provider.name,
      model: policy.model,
      operation: "executeAITask",
      correlationId: input.correlationId,
      task: input.task,
    },
  );
  stages.push({ stage: "llm", status: "applied", detail: `Inferência concluída (${resolution.provider.name}).` });
  await recordAiUsage({
    source: "ai_task", organizationId: input.organizationId, task: String(input.task),
    // ADMIN-4 — modelo EFETIVO do provider (a política é intenção; o adapter instancia com o modelo configurado).
    provider: resolution.provider.name, model: resolution.provider.modelId ?? null, usage: generated.usage, correlationId: input.correlationId,
  });

  // Stage: Reasoning
  const reasoning = `Tarefa "${input.task}" executada via ${resolution.selected} (modelo ${policy.model}); ` +
    `grounding=${groundingApplied}, knowledgeGraph=${kgApplied}, fallback=${resolution.usedFallback}.`;
  stages.push({ stage: "reasoning", status: "applied", detail: "Traço de raciocínio registrado." });

  // Stage: Explainability (gated pela política, mas sempre montado)
  const explainability: AIExecutionExplainability = {
    provider: resolution.provider.name, model: policy.model, usedFallback: resolution.usedFallback,
    requiresGrounding: policy.requiresGrounding, requiresKnowledgeGraph: policy.requiresKnowledgeGraph,
    groundingApplied, knowledgeGraphApplied: kgApplied, reasoning,
  };
  stages.push({ stage: "explainability", status: policy.requiresExplainability ? "applied" : "skipped", detail: policy.requiresExplainability ? "Explicabilidade exigida pela política." : "Explicabilidade opcional." });

  // Stage: Result
  const replayHash = replayHashOf(input, policy, resolution.selected);
  stages.push({ stage: "result", status: "applied", detail: `Resultado consolidado (replayHash=${replayHash.slice(0, 8)}…).` });

  return {
    task: input.task, organizationId: input.organizationId, provider: resolution.provider.name,
    model: policy.model, text: generated.text, policy, stages, explainability,
    usage: generated.usage, correlationId: input.correlationId, replayHash,
  };
}

// ─── RC-4.0 — Cognitive Pipeline (cérebro institucional) ──────────────────────
//
// Pipeline oficial da fase cognitiva. Business Domains NÃO conversam com componentes
// cognitivos: solicitam uma Cognitive Task. Cada passo é observável.
//
//   Task → Execution Policy → Grounding → Knowledge Graph → RAG → Copilot →
//   Provider Adapter → LLM → Structured Output → Reasoning → Explainability → Resultado

export interface CognitiveTaskInput {
  readonly task: CognitiveTaskId;
  readonly tenantId: number;
  readonly userId: string;
  readonly correlationId: string;
  readonly query: string;
  readonly businessDomain?: BusinessDomainCode;
  readonly workspaceId?: string;
  readonly processId?: string;
  readonly stage?: string;
  readonly groundingBlock?: string;
  readonly documentRefs?: readonly string[];
  readonly lawRefs?: readonly string[];
  /** Tipo de resposta esperado (o contrato não presume texto). Default "text". */
  readonly responseType?: CognitiveResponseType;
  /** Payload estruturado a carregar na resposta (opcional/nullable) — fase de ativação. */
  readonly structuredData?: unknown;
  /**
   * RC-5.0 — ContextPackage institucional resolvido pela Integration Layer (Orchestrator).
   * O engine apenas o CONSOME (documentos/citações/replay) — jamais resolve tenant/legislação/
   * hierarquia/corpus. Opcional: ausência preserva o comportamento anterior (zero regressões).
   */
  readonly contextPackage?: ContextPackage;
  /**
   * Teto RÍGIDO de tokens de saída do modelo (controle de custo/tamanho por chamada). Quando ausente,
   * usa `policy.maxContext` (comportamento anterior). O `maxContext` é a janela de contexto, não o
   * limite de saída — por isso a consulta define este teto explicitamente.
   */
  readonly maxOutputTokens?: number;
  /**
   * A1 — Idempotency-Key do PEDIDO (quando o fluxo já possui idempotência). Presente + `actorUserId` →
   * a execução é governada pelo contrato de replay no boundary real: replay não re-chama o provider;
   * mesma chave + payload diferente → CONFLICT. NUNCA é fabricada a partir de prompt/replayHash. Fluxos
   * sem chave (consultas sem side-effect) seguem sem replay de request, mas ainda persistem proveniência.
   */
  readonly idempotencyKey?: string;
  /** A1 — ator (id numérico) do pedido, componente da chave de idempotência (org, actor, key). */
  readonly actorUserId?: number;
  /**
   * A2 — evidências REAIS recuperadas (EvidenceRef[]) para alimentar a proveniência (evidenceFingerprint,
   * evidenceCount, grounding_state factual). Quando ausentes, a A1 mantém o comportamento honesto
   * (evidenceFingerprint NULL, ungrounded quando a task exige grounding). NÃO fabricar.
   */
  readonly evidences?: readonly EvidenceRef[];
  /** EXP-V21 (E) — contexto da conversa contínua, repassado ao builder tipado (não altera seleção nem política). */
  readonly conversation?: ConversationPromptInput;
  /** A2 — cobertura de evidência suficiente (regra determinística do authoring contract). */
  readonly evidenceComplete?: boolean;
  /**
   * A2 (fechamento) — JSON Schema que o provider DEVE conformar (structured output). Repassado ao
   * adapter/provider (`responseSchema`). O servidor permanece autoridade sobre keys/required/tamanho e
   * revalida o output; o provider apenas PREENCHE a estrutura permitida. Opcional (ausência = texto).
   */
  readonly responseSchema?: { name: string; schema: Record<string, unknown> };
  /**
   * AI-COST-ENFORCEMENT-01 — orçamento VINCULANTE da operação. Presente ⇒ antes de chamar o provedor o engine calcula o
   * teto conservador (modelo/tarifa efetivos, entrada delimitada, saída, todas as tentativas) e o reserva; não
   * demonstrável ou acima do saldo ⇒ `CognitiveBudgetRefusedError` SEM chamada ao provedor. Ausente ⇒ comportamento
   * anterior inalterado (o teto ainda é calculado e exposto em `CognitiveExecution.costGuard`, sem bloquear).
   */
  readonly costBudget?: CognitiveCostBudget;
}

export interface CognitiveExecution {
  readonly response: CognitiveResponse;
  readonly context: AIExecutionContext;
  readonly observability: CognitiveObservability;
  readonly validation: CognitiveResponseValidation;
  readonly reasoningPlan: InstitutionalReasoningPlan;
  readonly stages: PipelineStageResult[];
  /** RC-5.0 — referência (replayHash) do ContextPackage consumido, quando fornecido. */
  readonly institutionalContextRef?: string;
  /** A1 — true quando este resultado veio de um REPLAY (provider NÃO foi chamado nesta requisição). */
  readonly replayed?: boolean;
  /** AI-COST-ENFORCEMENT-01 — teto conservador calculado ANTES da chamada (µUSD) e a reserva liquidada, quando houve orçamento. */
  readonly costGuard?: CognitiveCostGuardOutcome;
}

/** AI-COST-ENFORCEMENT-01 — resultado do guarda de custo de UMA execução (sem conteúdo/PII). */
export interface CognitiveCostGuardOutcome {
  readonly ceiling: CostCeilingResult;
  readonly enforced: boolean;
  readonly attemptsStarted: number;
  readonly reservedMicroUsd: number | null;
  readonly consumedConservativeMicroUsd: number | null;
  readonly estimatedMicroUsd: number | null;
  /** Fatura do provedor: não integrada — sempre null. */
  readonly confirmedMicroUsd: null;
}

/** A1 — snapshot cacheado (idempotência) de uma execução cognitiva: resultado autoritativo + lineage. */
interface CachedCognitiveExecution {
  readonly execution: CognitiveExecution;
  readonly lineage: ReplayOriginalLineage;
}

/** Confidence determinística (fase de fundação — sem LLM real) derivada do replayHash. */
function deterministicConfidence(replayHash: string): number {
  const n = parseInt(replayHash.slice(0, 4), 16) % 46; // 0..45
  return Math.round((0.5 + n / 100) * 100) / 100;       // 0.50..0.95
}

/**
 * AI-COST-ENFORCEMENT-01 — piso conservador (só SAÍDA, todas as tentativas) de N execuções cognitivas planejadas, com o
 * provider/modelo EFETIVOS resolvidos pelo Provider Adapter (a decisão de provider continua só aqui). Permite que uma
 * operação com várias execuções (ex.: 3 copilotos) seja recusada ANTES da primeira chamada quando já for inviável.
 * `null` = não demonstrável (fail-closed no chamador).
 */
export function plannedOutputCostFloorMicroUsd(tasks: readonly CognitiveTaskId[], maxOutputTokens?: number): number | null {
  const retryPolicy = buildAiRetryPolicy();
  let total = 0;
  for (const t of tasks) {
    const policy = getCognitiveTask(t).policy;
    let resolution: ProviderResolution;
    try {
      resolution = selectProvider(policy.preferredProvider, policy.fallbackProvider);
    } catch {
      return null; // provedor indisponível (fail-closed AI-015) ⇒ teto não demonstrável ⇒ recusa governada no chamador
    }
    const c = computeExecutionCostCeiling({
      provider: resolution.provider.name, model: resolution.provider.modelId, at: new Date(), messages: [],
      maxOutputTokens: maxOutputTokens ?? policy.maxContext, maxAttempts: retryPolicy.maxAttempts,
      windowMs: retryPolicy.maxAttempts * retryPolicy.hardTimeoutMs + Math.max(0, retryPolicy.maxAttempts - 1) * retryPolicy.maxDelayMs,
      reasoning: "within_max_output",
    });
    if (!c.provable) return null;
    total += c.executionMicroUsd;
  }
  return total;
}

/**
 * A1 — ENTRYPOINT CANÔNICO da execução cognitiva. Governa o CONTRATO DE REPLAY no boundary REAL:
 * quando o pedido traz uma Idempotency-Key válida (+ ator), reutiliza o idempotencyService canônico —
 *   - completed + mesmo payload → REPLAY: NÃO chama o provider; devolve o resultado ORIGINAL
 *     autoritativo (replayed=true) e registra um marcador do PEDIDO ATUAL referenciando a original;
 *   - completed + payload diferente → CONFLICT (fail-closed, sem provider);
 *   - processing → CONFLICT;
 *   - new/failed → executa a cognição UMA vez (provider ≤ 1x) e cacheia o snapshot autoritativo.
 * NÃO fabrica chave a partir de prompt/replayHash. Sem chave (consultas sem side-effect) → segue direto
 * (sem replay de request), mas AINDA persiste proveniência. Não cria um segundo sistema de idempotência.
 */
export async function executeCognitiveTask(input: CognitiveTaskInput): Promise<CognitiveExecution> {
  const key = input.idempotencyKey;
  const actor = input.actorUserId;
  if (key && actor !== undefined && actor !== null) {
    return executeCognitiveWithReplay(input, key, actor);
  }
  return executeCognitiveCore(input);
}

/** Constrói o insumo semântico do pedido (base do input fingerprint / payloadHash do replay). */
function semanticInputOf(input: CognitiveTaskInput): SemanticCognitiveInput {
  return {
    tenantId: input.tenantId, task: String(input.task), businessDomain: input.businessDomain,
    processId: input.processId, workspaceId: input.workspaceId, stage: input.stage,
    query: input.query, documentRefs: input.documentRefs, lawRefs: input.lawRefs,
  };
}

/** Normaliza o snapshot cacheado (objeto no MySQL 8 / string no MariaDB). */
function reviveCachedExecution(raw: unknown): CachedCognitiveExecution {
  return (typeof raw === "string" ? JSON.parse(raw) : raw) as CachedCognitiveExecution;
}

/**
 * A1 — governança de replay no boundary real (reusa checkIdempotency/save/fail canônicos). O provider
 * é chamado SOMENTE na execução original; o replay devolve o resultado autoritativo original sem
 * re-chamar o provider e registra o marcador do PEDIDO ATUAL.
 */
async function executeCognitiveWithReplay(input: CognitiveTaskInput, key: string, actor: number): Promise<CognitiveExecution> {
  const payloadHash = computeInputFingerprint(semanticInputOf(input));
  const check = await checkIdempotency(key, actor, input.tenantId, COGNITIVE_REPLAY_OP, payloadHash);

  if (check.status === "completed") {
    if (check.payloadMismatch) {
      throw new TRPCError({ code: "CONFLICT", message: "Idempotency-Key cognitiva reutilizada com payload diferente — execução recusada." });
    }
    const cached = reviveCachedExecution(check.response);
    // Marcador do PEDIDO ATUAL (correlation/actor/task/context atuais) referenciando a ORIGINAL.
    await recordReplayMarker({
      organizationId: input.tenantId, idempotencyKey: key, inputFingerprint: payloadHash,
      current: {
        correlationId: input.correlationId, actorUserId: input.userId, task: String(input.task),
        businessDomain: input.businessDomain ?? null, processId: input.processId ?? null,
        workspaceId: input.workspaceId ?? null, stage: input.stage ?? null,
      },
      original: cached.lineage,
    });
    return { ...cached.execution, replayed: true };
  }
  if (check.status === "processing") {
    throw new TRPCError({ code: "CONFLICT", message: "Execução cognitiva idêntica já está em processamento para esta chave — aguarde a conclusão." });
  }

  // new/failed: executa a cognição UMA vez (provider ≤ 1x) e cacheia o snapshot autoritativo.
  try {
    const execution = await executeCognitiveCore(input);
    const derived = deriveExecutionState({
      finishReason: execution.context.outcome.finishReason,
      usesGrounding: execution.context.grounding.groundingApplied,
      usesRAG: execution.context.grounding.ragApplied,
      evidenceCount: input.evidences?.length ?? 0, evidenceComplete: input.evidenceComplete ?? false,
    });
    const lineage: ReplayOriginalLineage = {
      executionId: execution.context.id, replayHash: execution.context.replayHash,
      provider: execution.context.outcome.provider, model: execution.context.outcome.model,
      outputFingerprint: computeOutputFingerprint(execution.response.content ?? ""),
      groundingState: derived.groundingState, executionStatus: derived.status, executionMode: "cognitive",
    };
    const snapshot: CachedCognitiveExecution = { execution, lineage };
    await saveIdempotencyResult(key, actor, input.tenantId, snapshot as unknown as Record<string, unknown>);
    return execution;
  } catch (err) {
    await failIdempotencyKey(key, actor, input.tenantId);
    throw err;
  }
}

/**
 * Executa uma Cognitive Task pelo pipeline cognitivo oficial (núcleo). A decisão de provider
 * ocorre exclusivamente via política da tarefa + Provider Adapter. Retorna uma
 * CognitiveResponse estruturada (nunca texto solto), o contexto de execução e a
 * observabilidade. Determinístico e replay-safe.
 */
async function executeCognitiveCore(input: CognitiveTaskInput): Promise<CognitiveExecution> {
  const stages: PipelineStageResult[] = [];
  const push = (stage: PipelineStageName, status: "applied" | "skipped", detail: string) => stages.push({ stage, status, detail });

  // Stage: Task (+ autorização cognitiva do domínio)
  const task = getCognitiveTask(input.task);
  if (input.businessDomain && !isBusinessDomainAllowed(input.task, input.businessDomain)) {
    throw new Error(`Domínio "${input.businessDomain}" não autorizado para a tarefa cognitiva ${input.task}.`);
  }
  push("task", "applied", `Cognitive Task: ${task.id} (${task.name}), criticidade=${task.criticality}.`);

  // Stage: Execution Policy (única fonte das decisões cognitivas)
  const policy = task.policy;
  push("policy", "applied", `Política resolvida (modelo=${policy.model}, preferido=${policy.preferredProvider}).`);

  // Stage: Grounding / Knowledge Graph / RAG (declarados pela tarefa — nada implícito)
  const g = task.grounding;
  push("grounding", g.usesGrounding ? "applied" : "skipped", g.usesGrounding ? "Grounding declarado." : "Grounding não usado.");
  push("knowledge_graph", g.usesKnowledgeGraph ? "applied" : "skipped", g.usesKnowledgeGraph ? "Knowledge Graph declarado." : "KG não usado.");
  push("rag", g.usesRAG ? "applied" : "skipped", g.usesRAG ? "RAG declarado." : "RAG não usado.");

  // Stage: Institutional Rules (regras declarativas aplicáveis — nada implícito)
  const applicableRules = getRulesForTask(input.task, input.businessDomain);
  push("institutional_rules", applicableRules.length > 0 ? "applied" : "skipped", `${applicableRules.length} regra(s) institucional(is) aplicável(is).`);

  // Stage: Reasoning Plan (raciocínio institucional ANTES da resposta)
  const reasoningPlan = buildReasoningPlan({
    task: input.task, objective: `${task.name}: ${input.query}`.slice(0, 200), correlationId: input.correlationId,
    businessDomain: input.businessDomain, stage: input.stage,
    laws: input.lawRefs, documents: input.documentRefs, criticality: task.criticality,
  });
  push("reasoning_plan", "applied", `Plano de raciocínio com ${reasoningPlan.steps.length} etapas (plan=${reasoningPlan.id}).`);

  // Stage: Copilot
  const copilot = task.recommendedCopilot;
  push("copilot", "applied", `Copiloto recomendado: ${copilot}.`);

  // Stage: Prompt (builder tipado — nunca concatenação manual)
  // RC — o ContextPackage institucional é repassado ao builder para GROUNDING REAL: os trechos
  // verbatim recuperados são efetivamente inseridos no prompt enviado ao provider (não apenas
  // anexados à resposta). O engine continua sem acessar o Corpus — apenas consome o pacote pronto.
  const prompt = getPromptBuilder(input.task).build({
    query: input.query, groundingBlock: input.groundingBlock, documentRefs: input.documentRefs, lawRefs: input.lawRefs,
    contextPackage: input.contextPackage, hasResponseSchema: Boolean(input.responseSchema),
    conversation: input.conversation,
  });
  push("prompt", "applied", `Prompt montado via builder tipado (${prompt.sections.length} seção(ões)).`);

  // Stage: Provider Adapter (decisão SOMENTE aqui)
  const resolution = selectProvider(policy.preferredProvider, policy.fallbackProvider);
  push("provider", "applied", `Provider selecionado: ${resolution.selected}${resolution.usedFallback ? " (fallback)" : ""}.`);

  // A1 — identidade determinística da execução (executionId + replayHash) computada ANTES da chamada
  // ao provider, para que a proveniência da FALHA e do SUCESSO usem os MESMOS identificadores lógicos.
  const provenanceProvider = resolution.provider.name;
  const provenanceModel = policy.model;
  const provenanceRequest: CognitiveRequest = {
    tenantId: input.tenantId, userId: input.userId, businessDomain: input.businessDomain,
    workspaceId: input.workspaceId, processId: input.processId, stage: input.stage,
    task: input.task, prompt: prompt.user, correlationId: input.correlationId,
  };
  const provenanceReplayHash = officialReplayHash({
    request: provenanceRequest, provider: provenanceProvider, model: provenanceModel,
    grounding: { groundingApplied: g.usesGrounding, ragApplied: g.usesRAG, knowledgeGraphApplied: g.usesKnowledgeGraph },
  });
  const provenanceExecutionId = createHash("sha256")
    .update(`ctx:${input.tenantId}:${input.correlationId}:${provenanceReplayHash}`).digest("hex").slice(0, 20);
  const provenanceSemanticInput: SemanticCognitiveInput = {
    tenantId: input.tenantId, task: String(input.task), businessDomain: input.businessDomain,
    processId: input.processId, workspaceId: input.workspaceId, stage: input.stage,
    query: input.query, documentRefs: input.documentRefs, lawRefs: input.lawRefs,
  };

  // Cost Guard (AI-COST-ENFORCEMENT-01) — teto conservador ANTES de qualquer chamada paga (exposto em `costGuard`, sem
  // novo estágio: a ordem oficial das etapas do pipeline é preservada). Com orçamento
  // vinculante, a reserva é SÍNCRONA (sem await até o início da chamada) e a recusa acontece sem chamar o provedor.
  const providerMessages = [
    { role: "system" as const, content: prompt.system },
    { role: "user" as const, content: prompt.user },
  ];
  // Teto de SAÍDA (custo/tamanho). Default preserva o comportamento anterior (policy.maxContext).
  const maxOutputTokens = input.maxOutputTokens ?? policy.maxContext;
  const retryPolicy = buildAiRetryPolicy();
  const ceiling = computeExecutionCostCeiling({
    provider: resolution.provider.name, model: resolution.provider.modelId, at: new Date(),
    messages: providerMessages, responseSchema: input.responseSchema, maxOutputTokens,
    maxAttempts: retryPolicy.maxAttempts,
    windowMs: retryPolicy.maxAttempts * retryPolicy.hardTimeoutMs + Math.max(0, retryPolicy.maxAttempts - 1) * retryPolicy.maxDelayMs,
    reasoning: resolution.provider.name === "gemini" && resolution.provider.modelId && shouldDisableThinking(resolution.provider.modelId)
      ? "disabled" : "within_max_output",
  });
  let reservation: CognitiveReservation | null = null;
  if (input.costBudget) {
    reservation = reserveExecution(input.costBudget, { tenantId: input.tenantId, task: String(input.task), ceiling });
  }

  // Stage: LLM (com timeout + retry controlado — AI-014)
  const startedAt = Date.now();
  let attemptsStarted = 0;
  let generated: Awaited<ReturnType<typeof resolution.provider.generate>>;
  try {
    generated = await resilientAiCall(
      () => {
        // Toda tentativa INICIADA é potencialmente faturável (inclusive timeout/resposta perdida).
        attemptsStarted++;
        return resolution.provider.generate({
          messages: providerMessages,
          maxTokens: maxOutputTokens,
          // A2 (fechamento) — structured output: o provider conforma ao JSON Schema quando fornecido.
          responseSchema: input.responseSchema,
        });
      },
      {
        provider: resolution.provider.name,
        model: policy.model,
        operation: "executeCognitiveTask",
        correlationId: input.correlationId,
        task: String(input.task),
      },
    );
  } catch (err) {
    // AI-COST-ENFORCEMENT-01 — falha NÃO devolve saldo das tentativas iniciadas (cobrança não presumida ausente).
    if (input.costBudget && reservation) settleExecution(input.costBudget, reservation, { attemptsStarted });
    // PR C — Governança: persiste a FALHA de execução (status + erro estruturado) antes de
    // propagar. Fire-and-forget; não altera o erro nem o fluxo do caller.
    recordCognitiveFailure({
      tenantId: input.tenantId, actorUserId: input.userId, correlationId: input.correlationId,
      task: input.task, module: input.businessDomain, provider: resolution.provider.name, model: policy.model,
      processId: input.processId, governedInput: prompt.user, latencyMs: Math.max(0, Date.now() - startedAt),
      error: { code: (err as { name?: string })?.name || "AI_PROVIDER_ERROR", message: err instanceof Error ? err.message : String(err) },
    });
    // A1 — proveniência da FALHA (status `failed` + classe de falha governada + mensagem sanitizada).
    // grounding_state factual (usa o grounding declarado pela task). BEST-EFFORT: preserva a falha
    // original (não altera o erro nem o fluxo).
    await captureCognitiveFailure({
      organizationId: input.tenantId, executionId: provenanceExecutionId, correlationId: input.correlationId,
      task: String(input.task), provider: provenanceProvider, model: provenanceModel, replayHash: provenanceReplayHash,
      usesGrounding: g.usesGrounding, usesRAG: g.usesRAG, idempotencyKey: input.idempotencyKey ?? null,
      businessDomain: input.businessDomain, processId: input.processId, workspaceId: input.workspaceId, stage: input.stage,
      actorUserId: input.userId, semanticInput: provenanceSemanticInput, error: err,
    });
    throw err;
  }
  const latencyMs = Math.max(0, Date.now() - startedAt);
  push("llm", "applied", `Inferência concluída (${resolution.provider.name}).`);

  // Coerção do output do modelo. O provider/modelo vêm da política; o conteúdo do LLM.
  const provider = resolution.provider.name;
  const model = policy.model;
  const content = generated.text;
  // RC-5.0 — o engine CONSOME o ContextPackage institucional (documentos + citações), quando
  // presente, enriquecendo os insumos declarados. Nunca acessa o Corpus; apenas usa o pacote pronto.
  const pkg = input.contextPackage;
  const documentsUsed = [...new Set([...(input.documentRefs ?? []), ...(pkg?.documents.map(d => d.documentId) ?? [])])];
  const lawsUsed = [...new Set([...(input.lawRefs ?? []), ...(pkg?.citations.map(c => c.reference) ?? [])])];
  // AI-COST-ENFORCEMENT-01 — liquidação conservadora ANTES do medidor (falha/timeout do medidor não libera saldo).
  // Estimado = mesmo cálculo do medidor (tokens reportados × tarifa vigente); a premissa de teto é verificada aqui.
  const usageRow = aiUsageRow({ source: "cognitive_task", provider: resolution.provider.name, model: resolution.provider.modelId ?? null, usage: generated.usage });
  if (input.costBudget && reservation) {
    settleExecution(input.costBudget, reservation, {
      attemptsStarted, estimatedMicroUsd: usageRow.costMicroUsd,
      reportedBillableOutputTokens: usageRow.outputTokens, outputTokensBound: ceiling.provable ? ceiling.outputTokensBound : undefined,
    });
  }
  const costGuard: CognitiveCostGuardOutcome = {
    ceiling, enforced: Boolean(input.costBudget), attemptsStarted,
    reservedMicroUsd: reservation?.reservedMicroUsd ?? null, consumedConservativeMicroUsd: reservation?.consumedMicroUsd ?? null,
    estimatedMicroUsd: usageRow.costMicroUsd, confirmedMicroUsd: null,
  };
  await recordAiUsage({
    source: "cognitive_task", organizationId: input.tenantId, userId: Number(input.userId) || null, task: String(input.task),
    provider: resolution.provider.name, model: resolution.provider.modelId ?? null, usage: generated.usage, correlationId: input.correlationId,
    moduleCode: input.businessDomain, processRef: input.processId, latencyMs, attempts: attemptsStarted,
  });
  const tokens = generated.usage ?? { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  // RAG-QUALITY-002 — antes descartado: se o provider cortar a geração por limite de tokens
  // ("max_tokens"), a resposta pode estar incompleta e isso precisa ser auditável/tratável a jusante.
  const finishReason = generated.finishReason ?? "stop";

  // Recursos cognitivos efetivamente usados (para hash lógico + contexto + observabilidade).
  const groundingUsage: CognitiveGroundingUsage = {
    groundingApplied: g.usesGrounding, ragApplied: g.usesRAG, knowledgeGraphApplied: g.usesKnowledgeGraph,
    documentsUsed, lawsUsed, knowledgeGraphNodes: [], copilot,
  };

  const request: CognitiveRequest = {
    tenantId: input.tenantId, userId: input.userId, businessDomain: input.businessDomain,
    workspaceId: input.workspaceId, processId: input.processId, stage: input.stage,
    task: input.task, prompt: prompt.user, correlationId: input.correlationId,
  };

  // Replay Hash OFICIAL: só a execução lógica (task/context/grounding/policy/prompt/provider/
  // modelo). NUNCA conteúdo/tempo/tokens/saída do LLM. Estável independente da resposta.
  const replayHash = officialReplayHash({ request, provider, model, grounding: groundingUsage });
  const confidence = deterministicConfidence(replayHash);

  const reasoning = `Cognitive Task ${task.id} conduzida pelo copiloto ${copilot} via ${provider} (modelo ${model}); ` +
    `grounding=${g.usesGrounding}, kg=${g.usesKnowledgeGraph}, rag=${g.usesRAG}, fallback=${resolution.usedFallback}.`;
  const alt = splitAlternatives(reasoningPlan);
  const explainability: CognitiveExplainability = {
    whyAnswered: `Resposta produzida para a tarefa ${task.name} sob supervisão humana, seguindo o plano de raciocínio institucional (${reasoningPlan.id}) aterrado no contexto declarado.`,
    documentsUsed, lawsUsed, discardedRecommendations: [], confidence,
    limitations: ["Fase de fundação: sem inferência jurídica real; saída estrutural."],
    rulesApplied: reasoningPlan.rules,
    alternativesConsidered: reasoningPlan.alternatives,
    discardedAlternatives: alt.discarded,
  };
  const response = createCognitiveResponse({
    task: input.task, responseType: input.responseType ?? "text", content, structuredData: input.structuredData,
    reasoning, confidence, sources: documentsUsed, laws: lawsUsed, jurisprudence: [], documentsUsed,
    recommendations: [], alternatives: [], risks: [], limitations: explainability.limitations,
    explainability, tokens, latencyMs, provider, model, replayHash,
  });

  // Validação OBRIGATÓRIA: nenhuma resposta inválida sai do Engine (Part 3/4).
  const validation = validateCognitiveResponse(response);
  push("structured_output", validation.valid ? "applied" : "skipped", `Structured Output ${validation.valid ? "válido" : "inválido: " + validation.errors.join(", ")}.`);
  push("reasoning", "applied", "Traço de raciocínio registrado.");
  push("explainability", "applied", "Explicabilidade obrigatória montada.");
  // PR C — Governança: registra a falha de contrato (Structured Output inválido) no ledger
  // ANTES de propagar. A linha de invariante abaixo é preservada verbatim.
  if (!validation.valid) recordCognitiveFailure({
    tenantId: input.tenantId, actorUserId: input.userId, correlationId: input.correlationId,
    task: input.task, module: input.businessDomain, provider, model,
    processId: input.processId, governedInput: prompt.user, latencyMs, replayHash,
    error: { code: "STRUCTURED_OUTPUT_INVALID", message: validation.errors.join("; ") },
  });
  // A1 — proveniência da FALHA de contrato (Structured Output inválido) como `failed` (invalid_input).
  if (!validation.valid) await captureCognitiveFailure({
    organizationId: input.tenantId, executionId: provenanceExecutionId, correlationId: input.correlationId,
    task: String(input.task), provider: provenanceProvider, model: provenanceModel, replayHash: provenanceReplayHash,
    usesGrounding: g.usesGrounding, usesRAG: g.usesRAG, idempotencyKey: input.idempotencyKey ?? null,
    businessDomain: input.businessDomain, processId: input.processId, workspaceId: input.workspaceId, stage: input.stage,
    actorUserId: input.userId, semanticInput: provenanceSemanticInput,
    error: { name: "STRUCTURED_OUTPUT_INVALID", message: validation.errors.join("; ") },
  });
  // Invariante (preservado verbatim): nenhuma resposta inválida sai do Engine.
  if (!validation.valid) throw new InvalidCognitiveResponse(validation.errors);

  // Stage: Result (contexto + observabilidade)
  const context = createExecutionContext({ request, grounding: groundingUsage, outcome: { provider, model, latencyMs, tokens, confidence, reasoning, finishReason } });
  const observability = recordCognitiveObservability({ context, response, validation, reasoningPlan });
  // A1 — proveniência do SUCESSO/DEGRADADO (provider/model REAIS, fingerprints, grounding honesto, estado
  // degradado explícito). Aguardada para garantir persistência ANTES do linkage de artefato (mesma correlação).
  // A1 — sem evidência estruturada REAL nesta fase (A2 preenche via EvidenceRefs); `evidences` omitido →
  // evidenceFingerprint NULL e grounding_state honesto (ungrounded quando a task exige grounding/RAG).
  await captureCognitiveProvenance({
    context, response, query: input.query,
    documentRefs: input.documentRefs ?? [], lawRefs: input.lawRefs ?? [],
    usesGrounding: g.usesGrounding, usesRAG: g.usesRAG, finishReason,
    idempotencyKey: input.idempotencyKey ?? null, // lineage de idempotência na linha ORIGINAL (is_replay=0)
    // A2 — evidências REAIS (quando fornecidas) → evidenceFingerprint/evidenceCount/grounding factual.
    evidences: input.evidences, evidenceComplete: input.evidenceComplete,
  });
  push("result", "applied", `Resultado consolidado (ctx=${context.id}, replay=${replayHash.slice(0, 8)}).`);

  return { response, context, observability, validation, reasoningPlan, stages, institutionalContextRef: pkg?.replayHash, costGuard };
}
