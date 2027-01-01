/**
 * Configuração de IA — provider e modelo primários, dirigidos por variáveis de ambiente.
 *
 * Preparado para MULTI-PROVIDER (Gemini | Claude | OpenAI): trocar de provider/modelo no futuro é
 * uma mudança de ENV, não de código. Hoje apenas Gemini está implementado; Claude/OpenAI têm o
 * contrato preparado (Provider Adapter) e passam a funcionar quando seus adaptadores forem ativados.
 *
 * ENV:
 *   AI_PROVIDER = gemini | claude | openai   (default: gemini)
 *   AI_MODEL    = id do modelo               (default: o modelo padrão do provider ativo)
 *   GEMINI_API_KEY / ANTHROPIC_API_KEY / OPENAI_API_KEY
 */

export type AIProviderName = "gemini" | "claude" | "openai";

/**
 * A2 MODEL CONTRACT HARDENING — versão ESPECÍFICA e auditável do Gemini Flash (NUNCA um alias móvel
 * `*-latest`). O alias `gemini-flash-latest` foi removido do contrato institucional porque pode mudar
 * o modelo subjacente sem alteração de código/config, quebrando determinismo/replay-safety (o modelo
 * entra no replayHash cognitivo). Fonte ÚNICA da verdade do modelo default do Gemini — referenciada
 * também pela AI Execution Policy. Ao descontinuar, atualize este valor por uma nova versão pinada
 * (use `pnpm ai:models` para listar os disponíveis) e registre o antigo em KNOWN_DEAD_MODEL_IDS se preciso.
 */
export const CANONICAL_GEMINI_MODEL = "gemini-3.8-flash";

/** Modelo padrão de cada provider (custo-benefício atual; sobrescrevível por AI_MODEL — mas ver fail-closed). */
export const DEFAULT_MODEL_BY_PROVIDER: Record<AIProviderName, string> = {
  gemini: CANONICAL_GEMINI_MODEL, // versão pinada; sem alias móvel (determinismo/replay)
  claude: "claude-sonnet-4-5",
  openai: "gpt-4o-mini",
};

/**
 * ISSUE #159 — Contrato de credencial por provider ATIVO. O boot exige a credencial do
 * provider realmente selecionado (não uma chave hardcoded). Provider não ativo → sua chave
 * não bloqueia o boot. Hoje só Gemini é operacional; Claude/OpenAI têm a chave mapeada para
 * quando seus adaptadores forem ativados (não fingimos suporte — apenas declaramos a chave certa).
 */
export const CREDENTIAL_ENV_BY_PROVIDER: Record<AIProviderName, string> = {
  gemini: "GEMINI_API_KEY",
  claude: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
};

/** Nome da variável de ambiente com a credencial exigida pelo provider informado. Puro/testável. */
export function requiredCredentialEnvForProvider(provider: AIProviderName): string {
  return CREDENTIAL_ENV_BY_PROVIDER[provider];
}

/**
 * Providers com adapter REALMENTE operacional hoje. Só Gemini possui adapter implementado
 * (ver server/_core/ai/). Claude/OpenAI têm tipos, catálogo e credential mapping preparados,
 * mas NÃO são operacionais — quando os adapters existirem, basta adicioná-los a este conjunto.
 */
export const OPERATIONAL_AI_PROVIDERS: ReadonlySet<AIProviderName> = new Set<AIProviderName>(["gemini"]);

/** Todos os providers CONHECIDOS (com contrato preparado), operacionais ou não. */
const KNOWN_AI_PROVIDERS: readonly string[] = ["gemini", "claude", "openai"];

/**
 * ISSUE #159 (fail-closed) — valida a configuração do provider cognitivo no boot. NÃO finge
 * suporte a providers inexistentes:
 *   - AI_PROVIDER ausente → gemini;
 *   - valor DESCONHECIDO → fail-closed;
 *   - provider conhecido mas SEM adapter operacional (claude/openai hoje) → fail-closed
 *     (ter apenas a credencial NÃO habilita o provider);
 *   - provider operacional SEM a sua credencial → fail-closed;
 *   - credencial de provider inativo NÃO interfere no provider operacional.
 * Pura e testável. Lança Error com mensagem objetiva. Retorna o provider operacional validado.
 */
export function validateAiProviderConfig(env: Record<string, string | undefined>): AIProviderName {
  const raw = (env.AI_PROVIDER ?? "gemini").trim().toLowerCase();
  if (!KNOWN_AI_PROVIDERS.includes(raw)) {
    throw new Error(
      `[BOOT] AI_PROVIDER="${raw}" é um provider desconhecido. Válidos: ${KNOWN_AI_PROVIDERS.join(" | ")}.`,
    );
  }
  const provider = raw as AIProviderName;
  if (!OPERATIONAL_AI_PROVIDERS.has(provider)) {
    throw new Error(
      `[BOOT] AI_PROVIDER="${provider}" ainda NÃO é operacional (adapter não implementado). ` +
        `Providers operacionais hoje: ${[...OPERATIONAL_AI_PROVIDERS].join(", ")}. ` +
        `Ter apenas a credencial (ex.: ANTHROPIC_API_KEY/OPENAI_API_KEY) não habilita o provider.`,
    );
  }
  const credKey = requiredCredentialEnvForProvider(provider);
  const credVal = env[credKey];
  if (!credVal || !credVal.trim()) {
    throw new Error(
      `[BOOT] ${credKey} é obrigatória para o provider de IA ativo (${provider}).`,
    );
  }
  return provider;
}

/** Resolve provider + modelo primários a partir do ambiente. Puro e determinístico (testável). */
export function resolveAiRuntime(env: { AI_PROVIDER?: string; AI_MODEL?: string }): {
  provider: AIProviderName;
  model: string;
} {
  const raw = (env.AI_PROVIDER ?? "gemini").trim().toLowerCase();
  const provider: AIProviderName = raw === "claude" || raw === "openai" ? raw : "gemini";
  const model = env.AI_MODEL && env.AI_MODEL.trim().length > 0 ? env.AI_MODEL.trim() : DEFAULT_MODEL_BY_PROVIDER[provider];
  return { provider, model };
}

/**
 * IDs de modelo CONFIRMADAMENTE descontinuados — cresce só com entradas confirmadas,
 * nunca precisa ser atualizada quando um modelo NOVO é lançado (não é allowlist).
 * O incidente que originou este arquivo: "gemini-2.0-flash-exp" (experimental,
 * descontinuado) ficou hardcoded em 2 serviços e todas as gerações falhavam.
 */
export const KNOWN_DEAD_MODEL_IDS: ReadonlySet<string> = new Set(["gemini-2.0-flash-exp"]);

/** Prefixo minimamente esperado do id do modelo, por provider (checagem leve de formato). */
const MODEL_ID_PREFIX_BY_PROVIDER: Record<AIProviderName, RegExp> = {
  gemini: /^gemini-/,
  claude: /^claude-/,
  openai: /^(gpt-|o1-|o3-|o4-)/,
};

/**
 * A2 MODEL CONTRACT HARDENING — padrões de id de modelo MÓVEL/INSTÁVEL: alias auto-atualizável
 * (`*-latest`), preview e experimental. Não são determinísticos/auditáveis: o modelo subjacente
 * pode mudar sem alteração de código/config, quebrando replay-safety (o modelo entra no replayHash).
 * NÃO é allowlist: cresce só com formas de instabilidade conhecidas; qualquer versão pinada específica
 * (ex.: gemini-3.8-flash) NÃO casa. Pura/testável.
 */
const UNSTABLE_MODEL_ID_PATTERNS: readonly RegExp[] = [
  /-latest$/i,          // alias móvel (gemini-flash-latest, gemini-pro-latest…)
  /-preview(?:$|-)/i,   // preview (gemini-2.5-flash-preview-05-20…)
  /-exp(?:$|-)/i,       // experimental (gemini-2.0-flash-exp…)
  /-experimental(?:$|-)/i,
];
export function isUnstableModelId(model: string): boolean {
  const m = model.trim().toLowerCase();
  return UNSTABLE_MODEL_ID_PATTERNS.some((re) => re.test(m));
}

/**
 * Valida o runtime de IA resolvido — chamada no boot (server/bootstrap.ts), NÃO em
 * cada request. Pura e testável. NÃO é allowlist rígida (não valida contra uma lista
 * de modelos "permitidos", que ficaria obsoleta a cada lançamento) — apenas: (1) modelo
 * não vazio, (2) formato minimamente plausível para o provider, (3) não está na
 * denylist de modelos confirmadamente mortos. Lança erro descritivo no boot em vez de
 * deixar a primeira geração de documento falhar silenciosamente em produção.
 */
export function validateAiRuntime(
  runtime: { provider: AIProviderName; model: string },
  opts: { requirePinnedModel?: boolean } = {},
): void {
  const model = runtime.model.trim();
  if (!model) {
    throw new Error(
      `[BOOT] AI_MODEL resolvido para o provider "${runtime.provider}" está vazio. Defina AI_MODEL ou verifique DEFAULT_MODEL_BY_PROVIDER.`
    );
  }
  if (KNOWN_DEAD_MODEL_IDS.has(model)) {
    throw new Error(
      `[BOOT] AI_MODEL="${model}" é um modelo CONHECIDAMENTE DESCONTINUADO. Defina AI_MODEL com um modelo ativo ` +
      `(ex.: "${DEFAULT_MODEL_BY_PROVIDER[runtime.provider]}") — use \`pnpm ai:models\` para listar os disponíveis.`
    );
  }
  const expectedPrefix = MODEL_ID_PREFIX_BY_PROVIDER[runtime.provider];
  if (!expectedPrefix.test(model)) {
    throw new Error(
      `[BOOT] AI_MODEL="${model}" não tem o formato esperado para o provider "${runtime.provider}" ` +
      `(esperado prefixo ${expectedPrefix}). Verifique a variável AI_MODEL.`
    );
  }
  // A2 MODEL CONTRACT HARDENING (fail-closed) — em staging/produção o modelo deve ser PINADO (versão
  // específica e auditável). Aliases móveis (`*-latest`), preview e experimental NÃO são aceitos: o
  // runtime falha explicitamente no boot em vez de servir tráfego com um modelo não determinístico
  // (o modelo entra no replayHash cognitivo). Em desenvolvimento/teste é permitido (fixtures/mocks).
  // NUNCA há troca automática de modelo — a falha é controlada, sem fallback silencioso.
  if (opts.requirePinnedModel && isUnstableModelId(model)) {
    throw new Error(
      `[BOOT] AI_MODEL="${model}" é um alias MÓVEL/instável (…-latest, preview ou experimental) e NÃO é permitido ` +
      `em staging/produção — o contrato institucional exige uma versão ESPECÍFICA e auditável (determinismo/replay). ` +
      `Defina AI_MODEL com uma versão pinada (ex.: "${DEFAULT_MODEL_BY_PROVIDER[runtime.provider]}").`
    );
  }
}

/**
 * RAG-QUALITY-003 — Orçamento de tokens de SAÍDA para a tarefa cognitiva LEGAL_ANALYSIS (usada pelo
 * "Tirar Dúvidas"). Medido em staging: respostas com evidência de múltiplos artigos vinham cortadas
 * no meio da frase/lista com o teto anterior (1500) — o modelo consome parte do orçamento em
 * raciocínio interno antes do texto visível, e evidência mais rica tende a gerar respostas mais
 * longas mesmo com a instrução de objetividade. Configurável (custo por chamada) via
 * LEGAL_ANALYSIS_MAX_OUTPUT_TOKENS; default aumentado com folga para cobrir esse caso sem exigir
 * ajuste manual em produção.
 */
const DEFAULT_LEGAL_ANALYSIS_MAX_OUTPUT_TOKENS = 3000;
export function resolveLegalAnalysisMaxOutputTokens(env: { LEGAL_ANALYSIS_MAX_OUTPUT_TOKENS?: string }): number {
  const raw = env.LEGAL_ANALYSIS_MAX_OUTPUT_TOKENS?.trim();
  if (!raw) return DEFAULT_LEGAL_ANALYSIS_MAX_OUTPUT_TOKENS;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_LEGAL_ANALYSIS_MAX_OUTPUT_TOKENS;
}
export const LEGAL_ANALYSIS_MAX_OUTPUT_TOKENS = resolveLegalAnalysisMaxOutputTokens({ LEGAL_ANALYSIS_MAX_OUTPUT_TOKENS: process.env.LEGAL_ANALYSIS_MAX_OUTPUT_TOKENS });

/**
 * AI-015 — Política de fallback para o MockAIProvider. O mock JAMAIS pode ser servido como resposta
 * oficial em staging/production (era o defeito AI-015: quando a chave Gemini falhava, `selectProvider`
 * caía silenciosamente no mock e a resposta mock era apresentada como oficial/"Fundamentada").
 *
 * Regra: o fallback automático para mock é permitido SOMENTE em desenvolvimento/teste E mediante a
 * flag explícita `AI_ALLOW_MOCK_FALLBACK=true` (default FALSE). Em staging/production não há flag que
 * o autorize — a ausência de provider real é uma falha controlada (fail-closed). Neste projeto os
 * testes rodam com `APP_ENV=development` (vitest), portanto "development/test" ⇒ `isDevelopment`.
 */
export function resolveAllowMockFallback(env: { AI_ALLOW_MOCK_FALLBACK?: string }): boolean {
  return (env.AI_ALLOW_MOCK_FALLBACK ?? "").trim().toLowerCase() === "true";
}
export const AI_ALLOW_MOCK_FALLBACK = resolveAllowMockFallback({ AI_ALLOW_MOCK_FALLBACK: process.env.AI_ALLOW_MOCK_FALLBACK });

/** Decide se o fallback automático para mock é permitido. Puro/testável. Default fail-closed. */
export function mockFallbackAllowed(opts: { isDevelopment: boolean; allowMockFlag: boolean }): boolean {
  return opts.isDevelopment === true && opts.allowMockFlag === true;
}

/**
 * PR D / AI-014 — Timeout e re-tentativas para chamadas de IA. Antes NÃO existia qualquer limite:
 * uma chamada ao provider podia pendurar indefinidamente e falhas transitórias derrubavam a operação
 * inteira. Configurável por ENV; defaults conservadores. O retry só ocorre para erros TRANSITÓRIOS
 * (ver `_core/ai/aiResilience.ts`) — nunca para erros determinísticos (entrada/auth/política).
 */
const DEFAULT_AI_TIMEOUT_MS = 30_000;
const DEFAULT_AI_MAX_ATTEMPTS = 2; // 1 tentativa + 1 re-tentativa

export function resolveAiTimeoutMs(env: { AI_TIMEOUT_MS?: string }): number {
  const n = parseInt((env.AI_TIMEOUT_MS ?? "").trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_AI_TIMEOUT_MS;
}
export function resolveAiMaxAttempts(env: { AI_MAX_ATTEMPTS?: string }): number {
  const n = parseInt((env.AI_MAX_ATTEMPTS ?? "").trim(), 10);
  // Limite defensivo: no mínimo 1 tentativa, no máximo 5 (evita loop de retry custoso).
  if (!Number.isFinite(n) || n < 1) return DEFAULT_AI_MAX_ATTEMPTS;
  return Math.min(n, 5);
}
export const AI_TIMEOUT_MS = resolveAiTimeoutMs({ AI_TIMEOUT_MS: process.env.AI_TIMEOUT_MS });
export const AI_MAX_ATTEMPTS = resolveAiMaxAttempts({ AI_MAX_ATTEMPTS: process.env.AI_MAX_ATTEMPTS });

const runtime = resolveAiRuntime({ AI_PROVIDER: process.env.AI_PROVIDER, AI_MODEL: process.env.AI_MODEL });

export const AI_CONFIG = {
  // Chaves por provider (prontas para o futuro; só Gemini implementado hoje).
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? "",
  openaiApiKey: process.env.OPENAI_API_KEY ?? "",

  /**
   * True quando o provider ATIVO é operacional E possui a sua credencial. Não contradiz o
   * provider realmente operacional (#159): um AI_PROVIDER não-operacional NUNCA reporta "✓"
   * só por ter a credencial mapeada.
   */
  isConfigured:
    OPERATIONAL_AI_PROVIDERS.has(runtime.provider) &&
    !!process.env[requiredCredentialEnvForProvider(runtime.provider)]?.trim(),

  /** Provider primário ativo (gemini | claude | openai). Default: gemini. */
  provider: runtime.provider,
  /** Modelo padrão do provider primário (AI_MODEL sobrescreve; senão o default do provider). */
  model: runtime.model,
  /** Catálogo de modelos padrão por provider — útil para uma futura UI de seleção. */
  defaultModels: DEFAULT_MODEL_BY_PROVIDER,

  /** AI-014 — timeout (ms) por chamada ao provider e nº máximo de tentativas (incl. a 1ª). */
  timeoutMs: AI_TIMEOUT_MS,
  maxAttempts: AI_MAX_ATTEMPTS,
};

/**
 * AI-COST-ENFORCEMENT-01 — ORÇAMENTO VINCULANTE (USD) de cada operação cognitiva governada (todas as execuções e
 * tentativas da operação). Defaults decididos pelo Owner em 01/01/2027, quando a tarifa do gemini-3.8-flash dobrou: US$ 1,00
 * por documento e US$ 2,00 por minuta contratual (antes, HOM-FAST-01: 0,50 e 1,00, que passaram a recusar toda geração).
 * É teto de reserva por operação, não previsão de gasto nem autorização de uso: mais tentativas, entrada maior ou tarifa
 * maior que não caibam continuam RECUSADAS antes da IA. Sobrescrevíveis por ENV.
 * Valor inválido/ausente ⇒ default; teto defensivo de US$ 10 por operação.
 */
/**
 * OPERATIONAL-READINESS-02 (Frente B) — `direct_justification_suggestion`: envelope PREVENTIVO da sugestão de justificativa da
 * contratação direta (1 execução lógica GENERATE_DOCUMENT, saída ≤ 4.096 tokens, todas as tentativas). Parâmetro de controle da
 * operação — não autoriza chamada paga, não é previsão de fatura e não altera modelo, política ou limite de saída.
 */
export const DEFAULT_COGNITIVE_OPERATION_BUDGETS_USD = { document_authoring: 1.0, contract_document_generation: 2.0, direct_justification_suggestion: 0.5 } as const;
const MAX_COGNITIVE_OPERATION_BUDGET_USD = 10;
function budgetOrDefault(raw: string | undefined, fallback: number): number {
  const t = (raw ?? "").trim();
  if (!/^\d+(\.\d{1,6})?$/.test(t)) return fallback;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 && n <= MAX_COGNITIVE_OPERATION_BUDGET_USD ? n : fallback;
}
export function resolveCognitiveOperationBudgetsUsd(env: { AI_BUDGET_DOCUMENT_AUTHORING_USD?: string; AI_BUDGET_CONTRACT_GENERATION_USD?: string; AI_BUDGET_DIRECT_JUSTIFICATION_USD?: string }): {
  document_authoring: number; contract_document_generation: number; direct_justification_suggestion: number;
} {
  return {
    document_authoring: budgetOrDefault(env.AI_BUDGET_DOCUMENT_AUTHORING_USD, DEFAULT_COGNITIVE_OPERATION_BUDGETS_USD.document_authoring),
    contract_document_generation: budgetOrDefault(env.AI_BUDGET_CONTRACT_GENERATION_USD, DEFAULT_COGNITIVE_OPERATION_BUDGETS_USD.contract_document_generation),
    direct_justification_suggestion: budgetOrDefault(env.AI_BUDGET_DIRECT_JUSTIFICATION_USD, DEFAULT_COGNITIVE_OPERATION_BUDGETS_USD.direct_justification_suggestion),
  };
}
export const COGNITIVE_OPERATION_BUDGETS_USD = resolveCognitiveOperationBudgetsUsd({
  AI_BUDGET_DOCUMENT_AUTHORING_USD: process.env.AI_BUDGET_DOCUMENT_AUTHORING_USD,
  AI_BUDGET_CONTRACT_GENERATION_USD: process.env.AI_BUDGET_CONTRACT_GENERATION_USD,
  AI_BUDGET_DIRECT_JUSTIFICATION_USD: process.env.AI_BUDGET_DIRECT_JUSTIFICATION_USD,
});

/**
 * TIRA-DUVIDAS-COST-GUARD-01 — limites do Tira-Dúvidas (USD, débito conservador): `message` cobre todas as chamadas e tentativas de
 * uma mensagem; `orgWindow` é o acumulado do órgão em 24 horas corridas, somando conversas e rotas. Os defaults são proteção técnica,
 * não política comercial. Ausente ⇒ default. Valor malformado ou fora da faixa ⇒ 0, que BLOQUEIA: um teto digitado errado ("0,50")
 * não pode virar um teto maior em silêncio.
 */
export const DEFAULT_CONSULTATION_COST_LIMITS_USD = { message: 0.5, orgWindow: 10 } as const;
function strictLimit(raw: string | undefined, fallback: number, max: number): number {
  const t = (raw ?? "").trim();
  if (!t) return fallback;
  const n = /^\d+(\.\d{1,6})?$/.test(t) ? Number(t) : 0;
  return n <= max ? n : 0;
}
export function resolveConsultationCostLimitsUsd(env: { AI_BUDGET_CONSULTATION_MESSAGE_USD?: string; AI_BUDGET_CONSULTATION_ORG_24H_USD?: string }): { message: number; orgWindow: number } {
  return {
    message: strictLimit(env.AI_BUDGET_CONSULTATION_MESSAGE_USD, DEFAULT_CONSULTATION_COST_LIMITS_USD.message, MAX_COGNITIVE_OPERATION_BUDGET_USD),
    orgWindow: strictLimit(env.AI_BUDGET_CONSULTATION_ORG_24H_USD, DEFAULT_CONSULTATION_COST_LIMITS_USD.orgWindow, 1000),
  };
}
export const CONSULTATION_COST_LIMITS_USD = resolveConsultationCostLimitsUsd({
  AI_BUDGET_CONSULTATION_MESSAGE_USD: process.env.AI_BUDGET_CONSULTATION_MESSAGE_USD,
  AI_BUDGET_CONSULTATION_ORG_24H_USD: process.env.AI_BUDGET_CONSULTATION_ORG_24H_USD,
});
