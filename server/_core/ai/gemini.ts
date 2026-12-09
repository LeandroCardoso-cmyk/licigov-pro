import {
  GoogleGenerativeAI,
  FunctionCallingMode,
  HarmBlockThreshold,
  HarmCategory,
  type Content,
  type FunctionDeclaration,
  type FunctionDeclarationSchema,
  type GenerateContentResult,
  type Tool as GeminiTool,
  type ToolConfig,
} from "@google/generative-ai";
import type {
  AIGenerateOptions,
  AIGenerateResult,
  AIProvider,
  AIToolCall,
} from "./types";
import { AI_CONFIG } from "../../config/ai";
import { normalizeGeminiResponseSchema } from "./geminiSchema";

// AI-014 — timeout suportado pelo SDK (RequestOptions.timeout): aborta a chamada HTTP real ao
// Gemini quando excede o limite. Complementa o withTimeout externo (que rejeita a promise). O SDK
// legado @google/generative-ai não expõe AbortSignal, então este é o mecanismo de cancelamento
// efetivo do request de rede.
const REQUEST_OPTIONS = { timeout: AI_CONFIG.timeoutMs } as const;

const SAFETY_SETTINGS = [
  { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
];

/**
 * Modelos Gemini Flash 2.5 ativam "thinking" por padrão, que consome tokens de saída (trunca a
 * resposta) e é cobrado. Este helper decide quando desligá-lo (`thinkingConfig.thinkingBudget: 0`).
 *
 * RC-PR-B-001 — Só habilitado para IDs CONCRETOS explicitamente verificados como compatíveis.
 * Aliases móveis (ex.: `gemini-flash-latest`) são EXCLUÍDOS: podem resolver para um modelo que
 * rejeita `thinkingConfig` via o SDK legado `@google/generative-ai`, causando
 * `400 INVALID_ARGUMENT — Request contains an invalid argument` na chamada real. Para ativar um
 * modelo novo, adicione o ID concreto ao conjunto abaixo APÓS validação.
 */
export const THINKING_DISABLE_COMPATIBLE_MODELS: ReadonlySet<string> = new Set([
  "gemini-2.5-flash",
  "gemini-2.5-flash-preview-05-20",
]);

export function shouldDisableThinking(modelId: string): boolean {
  return THINKING_DISABLE_COMPATIBLE_MODELS.has(modelId.trim());
}

/**
 * SEC-AUD-2026-10 — `temperature`/`topP`/`topK` só para gerações Gemini 1.x/2.x (IDs concretos).
 * Aviso do Google AI Studio (07/10/2026): desde o Gemini 3.6 Flash esses parâmetros são ignorados e os
 * próximos modelos vão RECUSAR a requisição (400) quando vierem preenchidos — assim como `thinking_budget`.
 * No modelo canônico (gemini-3.8-flash) omiti-los não muda a saída; em aliases/modelos futuros evita o erro.
 */
const LEGACY_SAMPLING_MODEL_ID = /^gemini-[12]\.\d+-[a-z0-9.-]+$/;

export function supportsCustomSampling(modelId: string): boolean {
  const id = modelId.trim();
  return LEGACY_SAMPLING_MODEL_ID.test(id) && !id.endsWith("-latest");
}

export class GeminiProvider implements AIProvider {
  readonly name = "gemini";

  private readonly client: GoogleGenerativeAI;
  /** ADMIN-4 — público (somente leitura) para o medidor de uso de IA registrar o modelo efetivamente chamado. */
  readonly modelId: string;

  // A2 MODEL CONTRACT HARDENING — `modelId` é OBRIGATÓRIO (sem default de alias móvel). O único ponto
  // que instancia o provider é o Provider Adapter, que passa `AI_CONFIG.model` (versão pinada, validada
  // no boot). Assim não há como uma construção sem modelo cair silenciosamente em `*-latest`.
  constructor(apiKey: string, modelId: string) {
    if (!apiKey) throw new Error("GEMINI_API_KEY is not configured");
    if (!modelId || !modelId.trim()) throw new Error("GeminiProvider: modelId é obrigatório (versão pinada)");
    this.client = new GoogleGenerativeAI(apiKey);
    this.modelId = modelId.trim();
  }

  async generateText(prompt: string): Promise<string> {
    const model = this.client.getGenerativeModel({
      model: this.modelId,
      safetySettings: SAFETY_SETTINGS,
    }, REQUEST_OPTIONS);
    const result = await model.generateContent(prompt);
    return result.response.text();
  }

  async generate(options: AIGenerateOptions): Promise<AIGenerateResult> {
    const { messages, tools, toolChoice, maxTokens, responseSchema } = options;

    // Separate system instruction from conversation history
    const systemMessage = messages.find((m) => m.role === "system");
    const history = messages.filter((m) => m.role !== "system");

    // Build Gemini tools
    const geminiTools: GeminiTool[] | undefined =
      tools && tools.length > 0
        ? [
            {
              functionDeclarations: tools.map(
                (t): FunctionDeclaration => ({
                  name: t.name,
                  description: t.description ?? "",
                  parameters: t.parameters as unknown as FunctionDeclarationSchema,
                })
              ),
            },
          ]
        : undefined;

    // Build tool config
    let toolConfig: ToolConfig | undefined = undefined;
    if (toolChoice === "none") {
      toolConfig = { functionCallingConfig: { mode: FunctionCallingMode.NONE } };
    } else if (toolChoice && typeof toolChoice === "object" && "name" in toolChoice) {
      toolConfig = {
        functionCallingConfig: {
          mode: FunctionCallingMode.ANY,
          allowedFunctionNames: [toolChoice.name],
        },
      };
    } else if (tools && tools.length > 0) {
      toolConfig = { functionCallingConfig: { mode: FunctionCallingMode.AUTO } };
    }

    // Build response schema (JSON mode)
    const generationConfig: Record<string, unknown> = {};
    if (maxTokens) generationConfig.maxOutputTokens = maxTokens;
    if (responseSchema) {
      generationConfig.responseMimeType = "application/json";
      // Boundary do provider: o Gemini rejeita `additionalProperties` no response_schema (400).
      // Normaliza para o subset aceito sem alterar o contrato do domínio (Zod segue estrito).
      generationConfig.responseSchema = normalizeGeminiResponseSchema(responseSchema.schema);
    }
    // Gemini 2.5 Flash ativa "thinking" por padrão, que CONSOME tokens de saída (truncando a resposta
    // visível) e é cobrado. Este app é grounded/objetivo (o raciocínio vem do pipeline, não do modelo),
    // então desligamos o thinking nos modelos Flash — resposta completa + custo menor. `thinkingBudget: 0`
    // só é válido em Flash; para outros modelos (ex.: Pro) não é aplicado (evita erro da API).
    if (shouldDisableThinking(this.modelId)) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    const model = this.client.getGenerativeModel({
      model: this.modelId,
      safetySettings: SAFETY_SETTINGS,
      ...(systemMessage ? { systemInstruction: systemMessage.content } : {}),
      ...(geminiTools ? { tools: geminiTools } : {}),
      ...(toolConfig ? { toolConfig } : {}),
      generationConfig: Object.keys(generationConfig).length > 0 ? generationConfig : undefined,
    }, REQUEST_OPTIONS);

    // Convert messages to Gemini Content[]
    const contents: Content[] = history.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

    const result: GenerateContentResult = await model.generateContent({ contents });
    const response = result.response;

    // Extract tool calls
    const toolCalls: AIToolCall[] = [];
    const candidate = response.candidates?.[0];
    if (candidate?.content?.parts) {
      for (const part of candidate.content.parts) {
        if (part.functionCall) {
          toolCalls.push({
            id: `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            name: part.functionCall.name,
            arguments: JSON.stringify(part.functionCall.args ?? {}),
          });
        }
      }
    }

    const finishReason = mapFinishReason(candidate?.finishReason);

    return {
      text: response.text(),
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage: response.usageMetadata
        ? {
            inputTokens: response.usageMetadata.promptTokenCount ?? 0,
            outputTokens: response.usageMetadata.candidatesTokenCount ?? 0,
            totalTokens: response.usageMetadata.totalTokenCount ?? 0,
            // ADMIN-4 — modelos com raciocínio reportam `thoughtsTokenCount` à parte (o tipo do SDK legado não o declara).
            reasoningTokens: thoughtsTokenCount(response.usageMetadata),
            // ADMIN-UX-03 — parte da entrada lida do cache de contexto (já contida em `promptTokenCount`); faturada com tarifa própria.
            cachedInputTokens: cachedContentTokenCount(response.usageMetadata),
          }
        : undefined,
      finishReason,
    };
  }
}

function thoughtsTokenCount(usageMetadata: object): number | undefined {
  const value = (usageMetadata as { thoughtsTokenCount?: unknown }).thoughtsTokenCount;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function cachedContentTokenCount(usageMetadata: object): number | undefined {
  const value = (usageMetadata as { cachedContentTokenCount?: unknown }).cachedContentTokenCount;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function mapFinishReason(
  reason: string | undefined
): AIGenerateResult["finishReason"] {
  if (!reason) return "stop";
  if (reason === "STOP") return "stop";
  if (reason === "MAX_TOKENS") return "max_tokens";
  if (reason === "SAFETY" || reason === "RECITATION") return "other";
  return "stop";
}
