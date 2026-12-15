/**
 * AI-COST-ENFORCEMENT-01 — TETO CONSERVADOR (limite superior) do custo de UMA execução cognitiva, calculado ANTES de
 * qualquer chamada ao provedor. Puro e determinístico (sem rede, sem banco).
 *
 * Reutiliza a metodologia de custo já existente (`aiCostMethodology`: cronograma versionado de tarifas com vigência,
 * seleção fail-closed) — não cria outra tabela de preços nem outro medidor.
 *
 * Componentes do teto (por tentativa):
 * - ENTRADA faturável ≤ bytes UTF-8 de TUDO o que é enviado (instrução de sistema + mensagens + JSON do responseSchema)
 *   + sobrecarga fixa por mensagem/requisição. Premissa declarada: o tokenizador emite no máximo 1 token por byte
 *   (tokenizadores de subpalavra com byte-fallback). Tokens de cache são cobrados como entrada CHEIA (limite superior).
 * - SAÍDA faturável ≤ `maxOutputTokens` enviado ao provedor. Para modelos com raciocínio ("thinking") ativo, a premissa
 *   declarada é que o raciocínio consome o MESMO orçamento de saída (evidência: RAG-QUALITY-003, truncamento medido em
 *   staging); a premissa é VERIFICADA após cada resposta (ver `cognitiveCostBudget.settle`) e sua violação bloqueia o
 *   envelope. Modelos com thinking desligado pelo adapter não têm componente de raciocínio.
 * - Tarifa: a MAIOR entre a vigente no instante da reserva e a vigente no FIM da janela máxima da execução (todas as
 *   tentativas, timeouts e backoffs) — uma mudança anunciada de tarifa (ex.: 01/01/2027) nunca é subestimada.
 *
 * TENTATIVAS: o teto da execução = teto por tentativa × nº MÁXIMO de tentativas do executor (`AI_MAX_ATTEMPTS`
 * efetivo). Toda tentativa iniciada é tratada como potencialmente faturável (inclusive timeout/resposta perdida).
 *
 * Fail-closed: qualquer componente não demonstrável (modelo ausente/instável, provedor desconhecido, tarifa ausente,
 * teto de saída inválido) ⇒ `provable: false` com o motivo. Nunca um teto inventado.
 */
import { canonicalModel, priceAt, type AiPriceEntry, type PriceLookupOptions } from "./aiCostMethodology";

/** Sobrecarga conservadora de tokens de controle por mensagem (papel/delimitadores) e por requisição. */
export const PER_MESSAGE_OVERHEAD_TOKENS = 32;
export const PER_REQUEST_OVERHEAD_TOKENS = 256;

/** Provedores sem cobrança (determinísticos/offline). Nunca usados em staging/produção (AI-015 fail-closed). */
const ZERO_COST_PROVIDERS: ReadonlySet<string> = new Set(["mock"]);

/** Padrões de modelo móvel/instável — o teto não é demonstrável (o modelo subjacente pode mudar). */
const UNSTABLE_MODEL = /(-latest$|-preview(?:$|-)|-exp(?:$|-)|-experimental(?:$|-))/i;

export type ReasoningAccounting =
  /** Adapter desliga o raciocínio (thinkingBudget: 0). */
  | "disabled"
  /** Premissa: raciocínio limitado pelo mesmo `maxOutputTokens` (verificada pós-resposta). */
  | "within_max_output";

export interface CostCeilingInput {
  readonly provider: string;
  /** Modelo EFETIVO que o provider chama (`provider.modelId`), nunca a intenção da política. */
  readonly model: string | null | undefined;
  readonly at: Date;
  /** Textos enviados ao provedor (system + mensagens). */
  readonly messages: ReadonlyArray<{ readonly content: string }>;
  /** responseSchema enviado (também é faturado como entrada). */
  readonly responseSchema?: { readonly name: string; readonly schema: Record<string, unknown> };
  readonly maxOutputTokens: number;
  readonly maxAttempts: number;
  /** Duração máxima da janela da execução (ms) — para considerar mudança anunciada de tarifa. */
  readonly windowMs: number;
  readonly reasoning: ReasoningAccounting;
  /** Testes: cronograma alternativo. */
  readonly priceOptions?: Omit<PriceLookupOptions, "provider">;
}

export interface CostCeilingBreakdown {
  readonly provider: string;
  readonly model: string;
  readonly priceVersionEntry: { readonly effectiveFrom: string | null; readonly inputMicroUsdPerKTok: number; readonly outputMicroUsdPerKTok: number } | null;
  readonly inputTokensBound: number;
  readonly outputTokensBound: number;
  readonly reasoning: ReasoningAccounting;
  readonly maxAttempts: number;
  /** Teto de UMA tentativa (µUSD, arredondado para cima). */
  readonly perAttemptMicroUsd: number;
  /** Teto da EXECUÇÃO (todas as tentativas). */
  readonly executionMicroUsd: number;
}

export type CostCeilingResult =
  | ({ readonly provable: true } & CostCeilingBreakdown)
  | { readonly provable: false; readonly reason: string };

const utf8Bytes = (s: string): number => Buffer.byteLength(s, "utf8");

/** Limite superior conservador dos tokens de ENTRADA faturáveis (premissa: ≤ 1 token por byte UTF-8). */
export function inputTokensUpperBound(
  messages: ReadonlyArray<{ readonly content: string }>,
  responseSchema?: { readonly name: string; readonly schema: Record<string, unknown> },
): number {
  let total = PER_REQUEST_OVERHEAD_TOKENS;
  for (const m of messages) total += utf8Bytes(m.content ?? "") + PER_MESSAGE_OVERHEAD_TOKENS;
  if (responseSchema) total += utf8Bytes(JSON.stringify(responseSchema.schema)) + utf8Bytes(responseSchema.name) + PER_MESSAGE_OVERHEAD_TOKENS;
  return total;
}

function maxRate(a: AiPriceEntry, b: AiPriceEntry | null): { input: number; output: number } {
  return {
    input: Math.max(a.inputMicroUsdPerKTok, b?.inputMicroUsdPerKTok ?? 0),
    output: Math.max(a.outputMicroUsdPerKTok, b?.outputMicroUsdPerKTok ?? 0),
  };
}

/** Teto conservador de uma execução cognitiva (todas as tentativas). Fail-closed quando não demonstrável. */
export function computeExecutionCostCeiling(input: CostCeilingInput): CostCeilingResult {
  const provider = (input.provider ?? "").trim().toLowerCase();
  if (!Number.isSafeInteger(input.maxAttempts) || input.maxAttempts < 1) {
    return { provable: false, reason: "número máximo de tentativas inválido" };
  }
  if (!Number.isSafeInteger(input.maxOutputTokens) || input.maxOutputTokens < 1) {
    return { provable: false, reason: "teto de saída (maxOutputTokens) ausente ou inválido" };
  }
  const inputTokensBound = inputTokensUpperBound(input.messages, input.responseSchema);
  if (ZERO_COST_PROVIDERS.has(provider)) {
    return {
      provable: true, provider, model: canonicalModel(input.model) ?? provider, priceVersionEntry: null,
      inputTokensBound, outputTokensBound: input.maxOutputTokens, reasoning: input.reasoning,
      maxAttempts: input.maxAttempts, perAttemptMicroUsd: 0, executionMicroUsd: 0,
    };
  }
  const model = canonicalModel(input.model);
  if (!model) return { provable: false, reason: "modelo efetivo do provedor desconhecido" };
  if (UNSTABLE_MODEL.test(model)) return { provable: false, reason: `modelo móvel/instável (${model})` };
  if (!(input.at instanceof Date) || Number.isNaN(input.at.getTime())) return { provable: false, reason: "instante inválido" };
  const opts: PriceLookupOptions = { ...(input.priceOptions ?? {}), provider };
  const now = priceAt(model, input.at, opts);
  if (!now) return { provable: false, reason: `sem tarifa vigente para ${provider}/${model}` };
  const windowEnd = new Date(input.at.getTime() + Math.max(0, input.windowMs));
  const end = priceAt(model, windowEnd, opts);
  const rate = maxRate(now, end);
  // Escala µUSD×1000 (inteiro exato), depois arredonda PARA CIMA.
  const scaled = inputTokensBound * rate.input + input.maxOutputTokens * rate.output;
  if (!Number.isSafeInteger(scaled)) return { provable: false, reason: "teto fora da faixa numérica segura" };
  const perAttemptMicroUsd = Math.ceil(scaled / 1_000);
  const executionMicroUsd = perAttemptMicroUsd * input.maxAttempts;
  if (!Number.isSafeInteger(executionMicroUsd)) return { provable: false, reason: "teto fora da faixa numérica segura" };
  const chosen = end && (end.inputMicroUsdPerKTok > now.inputMicroUsdPerKTok || end.outputMicroUsdPerKTok > now.outputMicroUsdPerKTok) ? end : now;
  return {
    provable: true, provider, model,
    priceVersionEntry: { effectiveFrom: chosen.effectiveFrom, inputMicroUsdPerKTok: rate.input, outputMicroUsdPerKTok: rate.output },
    inputTokensBound, outputTokensBound: input.maxOutputTokens, reasoning: input.reasoning,
    maxAttempts: input.maxAttempts, perAttemptMicroUsd, executionMicroUsd,
  };
}

/** Teto só de SAÍDA (entrada vazia) — piso conhecido antes de montar prompts, para recusar uma operação inviável cedo. */
export function outputOnlyCeilingMicroUsd(input: Omit<CostCeilingInput, "messages" | "responseSchema">): number | null {
  const r = computeExecutionCostCeiling({ ...input, messages: [] });
  return r.provable ? r.executionMicroUsd : null;
}

export const usdToMicroUsd = (usd: number): number => Math.round(usd * 1_000_000);
export const formatUsd = (micro: number): string => `US$ ${(micro / 1_000_000).toFixed(6)}`;
