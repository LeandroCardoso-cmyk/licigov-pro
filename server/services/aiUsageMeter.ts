/**
 * ADMIN-4 — medidor de uso de IA (append-only, `ai_usage_ledger`). Chamado pelos funis oficiais logo após a resposta
 * do provider: AIExecutionEngine (`executeAITask`, `executeCognitiveTask`) e `invokeLLM`.
 *
 * Regras:
 * - MELHOR ESFORÇO: nunca lança e nunca altera a resposta da IA — uma falha do medidor vira só um log de aviso (sem
 *   conteúdo). Sem banco (testes/dev sem DATABASE_URL) ⇒ nada é gravado.
 * - Tokens: só os REPORTADOS pelo provider (`usage`). Ausentes/invalidos ⇒ NULL e `usage_reported = 0`. A saída gravada
 *   é a FATURÁVEL: texto gerado + tokens de raciocínio, quando o provider os reporta à parte (`reasoningTokens`).
 * - Modelo: o ID CONCRETO que o provider chamou (`provider.modelId`), nunca a intenção da política.
 * - Custo: `estimateCostMicroUsd` com a tabela vigente (`AI_PRICE_TABLE_VERSION`), gravado NO REGISTRO.
 * - Nunca grava prompt, resposta, documento ou dado pessoal: só identificadores, contagens e o modelo.
 */
import { aiUsageLedgerTable } from "../../drizzle/schema";
import { getDb } from "../db/connection";
import { AI_PRICE_TABLE_VERSION, estimateCostMicroUsd } from "../domain/aiCostMethodology";
import { structuredLog } from "./observabilityService";

export const AI_USAGE_SOURCES = ["cognitive_task", "ai_task", "invoke_llm"] as const;
export type AiUsageSource = (typeof AI_USAGE_SOURCES)[number];

export interface AiUsageRecordInput {
  source: AiUsageSource;
  organizationId?: number | null;
  userId?: number | null;
  task?: string | null;
  provider?: string | null;
  model?: string | null;
  usage?: { inputTokens?: unknown; outputTokens?: unknown; reasoningTokens?: unknown } | null;
  correlationId?: string | null;
}

const tokenOrNull = (n: unknown): number | null =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 2_147_483_647 ? n : null;
const positiveIntOrNull = (n: unknown): number | null =>
  typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
const textOrNull = (s: unknown, max: number): string | null =>
  typeof s === "string" && s.trim() ? s.trim().slice(0, max) : null;

/** Linha do medidor (pura; exportada para teste). */
export function aiUsageRow(input: AiUsageRecordInput) {
  const inputTokens = tokenOrNull(input.usage?.inputTokens);
  const generatedTokens = tokenOrNull(input.usage?.outputTokens);
  const reasoningTokens = tokenOrNull(input.usage?.reasoningTokens) ?? 0;
  const outputTokens = generatedTokens === null ? null : tokenOrNull(generatedTokens + reasoningTokens);
  const reported = inputTokens !== null && outputTokens !== null;
  const model = textOrNull(input.model, 80);
  const cost = reported ? estimateCostMicroUsd(model, inputTokens, outputTokens) : null;
  return {
    organizationId: positiveIntOrNull(input.organizationId),
    userId: positiveIntOrNull(input.userId),
    source: input.source,
    task: textOrNull(input.task, 60),
    provider: textOrNull(input.provider, 40),
    model,
    usageReported: reported ? 1 : 0,
    inputTokens: reported ? inputTokens : null,
    outputTokens: reported ? outputTokens : null,
    costMicroUsd: cost,
    priceVersion: cost === null ? null : AI_PRICE_TABLE_VERSION,
    correlationId: textOrNull(input.correlationId, 64),
  };
}

export async function recordAiUsage(input: AiUsageRecordInput): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await db.insert(aiUsageLedgerTable).values(aiUsageRow(input));
  } catch (error) {
    structuredLog({
      level: "warn", service: "aiUsageMeter", operation: "ai_usage_record_failed",
      source: String(input.source).slice(0, 24), correlationId: input.correlationId ?? undefined,
      errorName: error instanceof Error ? error.name : "unknown",
    });
  }
}
