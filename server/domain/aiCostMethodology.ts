/**
 * ADMIN-4 — METODOLOGIA do custo de IA exibido no LiciGov Control Center (back-office do fornecedor).
 *
 * O que o número É: uma ESTIMATA do custo de inferência, calculada no MOMENTO de cada chamada a partir dos tokens que o
 * PRÓPRIO provedor reportou na resposta (`usage`), multiplicados pelo preço de tabela da versão abaixo. Fica gravado na
 * linha do medidor (`ai_usage_ledger.cost_micro_usd` + `price_version`) — mudar a tabela depois NÃO reescreve o passado.
 *
 * O que o número NÃO É: fatura do provedor, custo de infraestrutura, embeddings/RAG (remotos, ainda não medidos), nem valor em reais.
 * - Chamada sem `usage` reportado ⇒ tokens NULL e custo NULL ("sem medição") — nunca estimamos tokens por caracteres.
 * - Modelo fora da tabela ⇒ custo NULL ("não estimado") — nunca usamos preço de outro modelo.
 * - Moeda: USD (micro-dólares inteiros). Conversão para BRL depende de câmbio definido pelo Owner (decisão pendente).
 * - Cobertura: só chamadas que passam pelos funis oficiais (AIExecutionEngine e invokeLLM) a partir da ativação do
 *   medidor; o histórico anterior não existe e não é reconstruído.
 */

export const AI_PRICE_TABLE_VERSION = "2026-12-07.v1";

/**
 * Preço em micro-USD por 1.000 tokens (inteiro ⇒ cálculo exato). Equivale a "USD por 1 milhão de tokens" × 1.000:
 * US$ 0,30/MTok = 300 µUSD/kTok.
 */
export type AiModelPrice = { inputMicroUsdPerKTok: number; outputMicroUsdPerKTok: number; source: string };

/**
 * Tabela de referência. Só modelos efetivamente configuráveis no produto e com preço público conhecido; conferir com a
 * página de preços do provedor antes de qualquer uso comercial (decisão do Owner). Chave = id do modelo, minúsculo.
 */
export const AI_PRICE_TABLE: Readonly<Record<string, AiModelPrice>> = {
  "gemini-2.5-flash": {
    inputMicroUsdPerKTok: 300, // US$ 0,30 por 1M tokens de entrada
    outputMicroUsdPerKTok: 2_500, // US$ 2,50 por 1M tokens de saída
    source: "Preço público de referência do Gemini 2.5 Flash (camada paga, texto; saída inclui raciocínio).",
  },
};

export const AI_COST_METHODOLOGY = [
  "Estimativa calculada no momento de cada chamada: tokens reportados pelo provedor × preço de tabela da versão vigente.",
  "Tokens de saída incluem os de raciocínio quando o provedor os reporta à parte (são faturados como saída).",
  "O modelo registrado é o efetivamente chamado pelo provedor; sem preço de tabela para ele, o custo fica 'não estimado'.",
  "Não é fatura do provedor; não inclui infraestrutura, armazenamento nem as chamadas de embeddings (busca semântica/RAG), que são remotas e ainda não são medidas.",
  "Retentativas que falharam não são registradas (só a chamada concluída); o provedor pode tê-las cobrado.",
  "Chamadas sem tokens reportados aparecem como 'sem medição'; modelos fora da tabela como 'não estimado' — nada é chutado.",
  "Valores em dólar (USD). A conversão para reais depende de câmbio definido pelo Owner.",
  "Cobertura: chamadas feitas pelo AIExecutionEngine e por invokeLLM desde a ativação do medidor; não há histórico anterior.",
] as const;

export function priceFor(model: string | null | undefined): AiModelPrice | null {
  if (!model) return null;
  return AI_PRICE_TABLE[model.trim().toLowerCase()] ?? null;
}

function validTokens(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

/**
 * Custo em micro-USD inteiros (1 USD = 1.000.000), arredondado PARA CIMA (nunca subestima). Tokens ausentes/inválidos
 * ou modelo desconhecido ⇒ null.
 */
export function estimateCostMicroUsd(model: string | null | undefined, inputTokens: unknown, outputTokens: unknown): number | null {
  const price = priceFor(model);
  if (!price || !validTokens(inputTokens) || !validTokens(outputTokens)) return null;
  const scaled = inputTokens * price.inputMicroUsdPerKTok + outputTokens * price.outputMicroUsdPerKTok;
  if (!Number.isSafeInteger(scaled)) return null;
  return Math.ceil(scaled / 1_000);
}

export function microUsdToUsd(micro: number): number {
  return micro / 1_000_000;
}
