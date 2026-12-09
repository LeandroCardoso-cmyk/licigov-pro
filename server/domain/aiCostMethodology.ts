/**
 * ADMIN-4 / ADMIN-UX-03 — METODOLOGIA do custo de IA exibido no LiciGov Control Center (back-office do fornecedor).
 *
 * O que o número É: uma ESTIMATIVA do custo de inferência, calculada no MOMENTO de cada chamada a partir dos tokens que o
 * PRÓPRIO provedor reportou na resposta (`usage`), multiplicados pela tarifa VIGENTE NAQUELE INSTANTE (cronograma abaixo).
 * Fica gravada na linha do medidor (`ai_usage_ledger.cost_micro_usd` + `price_version`) — mudar o cronograma depois NÃO
 * reescreve o passado (nenhum UPDATE no medidor, que é append-only).
 *
 * ADMIN-UX-03 — tarifas com VIGÊNCIA:
 * - Cada entrada vale de `effectiveFrom` (inclusive) até o `effectiveFrom` da entrada seguinte do mesmo modelo (exclusive).
 *   `effectiveFrom: null` = início não publicado pela fonte (vale para todo consumo anterior à próxima vigência).
 * - Seleção DETERMINÍSTICA pelo instante do consumo, no relógio do SERVIDOR (UTC), nunca do navegador.
 * - Sobreposição/ambiguidade (duas vigências no mesmo instante, valores inválidos, vigência fora de hora cheia) ⇒ o modelo
 *   inteiro fica SEM preço (fail-closed: "não estimado"), nunca um preço escolhido ao acaso.
 * - Tarifa futura nunca se aplica a consumo anterior; lacuna nunca vira zero.
 * - Estimativa RETROSPECTIVA (chamadas gravadas sem preço, ex.: antes de o modelo entrar na tabela) é calculada só na
 *   LEITURA, exibida à parte e rotulada como tal — nunca somada ao custo registrado nem gravada.
 *
 * O que o número NÃO É: fatura do provedor (valor efetivamente cobrado — não integrado), custo de infraestrutura,
 * embeddings/RAG (remotos, ainda não medidos), nem valor em reais (sem conversão cambial: moeda do provedor, USD).
 */

export const AI_PRICE_TABLE_VERSION = "2026-12-09.v2";

/** Versões anteriores do cronograma (gravadas em linhas antigas do medidor), para exibição/rastreabilidade. */
export const AI_PRICE_TABLE_HISTORY: ReadonlyArray<{ version: string; note: string }> = [
  { version: "2026-12-07.v1", note: "Tabela sem vigência; só gemini-2.5-flash (camada paga, texto)." },
  { version: "2026-12-09.v2", note: "Tarifas com vigência; inclui gemini-3.8-flash (Standard, camada paga) com a mudança anunciada para 01/01/2027." },
];

export type AiPriceTier = "paid_standard";
export const AI_PRICE_TIER_LABELS: Record<AiPriceTier, string> = {
  paid_standard: "Gemini Developer API — camada paga (Paid Tier), modalidade Standard",
};

/**
 * Tarifa de UM modelo numa vigência. Preços em micro-USD inteiros por 1.000 tokens (= "USD por 1 milhão de tokens" × 1.000:
 * US$ 0,75/MTok = 750 µUSD/kTok) ⇒ cálculo inteiro exato.
 */
export interface AiPriceEntry {
  readonly provider: string;
  /** Id canônico do modelo, minúsculo. */
  readonly model: string;
  readonly tier: AiPriceTier;
  /** Início da vigência (ISO-8601 UTC, hora cheia) ou null = início não publicado pela fonte. */
  readonly effectiveFrom: string | null;
  readonly inputMicroUsdPerKTok: number;
  /** Saída INCLUINDO tokens de raciocínio ("thinking"), como a fonte oficial fatura. */
  readonly outputMicroUsdPerKTok: number;
  /** Entrada lida do cache de contexto; null = não verificado (tokens em cache cobrados como entrada cheia — limite superior). */
  readonly cachedInputMicroUsdPerKTok: number | null;
  readonly currency: "USD";
  readonly source: string;
  readonly sourceUrl: string | null;
  /** Data da consulta à fonte (AAAA-MM-DD). */
  readonly consultedOn: string | null;
}

/** Compatibilidade (ADMIN-4): formato antigo de preço por modelo. */
export type AiModelPrice = { inputMicroUsdPerKTok: number; outputMicroUsdPerKTok: number; source: string };

const GEMINI_PRICING_URL = "https://aistudio.google.com/docs/pricing";
const GEMINI_38_SOURCE =
  "Página oficial \"Gemini Developer API pricing\" (ai.google.dev/gemini-api/docs/pricing redireciona para aistudio.google.com/docs/pricing), " +
  "seção Gemini 3.8 Flash, aba Standard, coluna \"Paid Tier, per 1M tokens in USD\"; saída inclui tokens de raciocínio.";

/**
 * Cronograma de tarifas (append-only por convenção: nova tarifa = nova entrada; correção = nova versão do cronograma).
 * Só modelos efetivamente configuráveis no produto, com fonte pública registrada.
 */
export const AI_PRICE_SCHEDULE: ReadonlyArray<AiPriceEntry> = [
  {
    provider: "gemini", model: "gemini-2.5-flash", tier: "paid_standard", effectiveFrom: null,
    inputMicroUsdPerKTok: 300, outputMicroUsdPerKTok: 2_500, cachedInputMicroUsdPerKTok: null, currency: "USD",
    source: "Tabela ADMIN-4 (2026-12-07.v1): preço público de referência do Gemini 2.5 Flash (camada paga, texto). " +
      "O modelo não consta mais da página oficial consultada em 09/12/2026 — mantido só para o histórico.",
    sourceUrl: null, consultedOn: null,
  },
  {
    // "$0.75 through December 31, 2026" — a fonte não publica o início desta tarifa.
    provider: "gemini", model: "gemini-3.8-flash", tier: "paid_standard", effectiveFrom: null,
    inputMicroUsdPerKTok: 750, outputMicroUsdPerKTok: 3_750, cachedInputMicroUsdPerKTok: 75, currency: "USD",
    source: GEMINI_38_SOURCE, sourceUrl: GEMINI_PRICING_URL, consultedOn: "2026-12-09",
  },
  {
    // "$1.50 starting January 1, 2027" — a fonte não publica o fuso; adotado 00:00 UTC (interpretação registrada).
    provider: "gemini", model: "gemini-3.8-flash", tier: "paid_standard", effectiveFrom: "2027-01-01T00:00:00Z",
    inputMicroUsdPerKTok: 1_500, outputMicroUsdPerKTok: 7_500, cachedInputMicroUsdPerKTok: 150, currency: "USD",
    source: GEMINI_38_SOURCE, sourceUrl: GEMINI_PRICING_URL, consultedOn: "2026-12-09",
  },
];

/**
 * Aliases EXPLÍCITOS para o id canônico (nunca "preço parecido"): só a forma `models/<id>` usada pelas APIs do Google.
 * Aliases móveis (ex.: "*-latest") NÃO são mapeados — podem apontar para outro modelo ao longo do tempo.
 */
export const AI_MODEL_ALIASES: Readonly<Record<string, string>> = {
  "models/gemini-2.5-flash": "gemini-2.5-flash",
  "models/gemini-3.8-flash": "gemini-3.8-flash",
};

export const AI_COST_METHODOLOGY = [
  "Estimativa calculada no momento de cada chamada: tokens reportados pelo provedor × tarifa vigente naquele instante (relógio do servidor, UTC).",
  "Tarifas com vigência: uma tarifa futura nunca é aplicada a consumo anterior; uma mudança de tarifa não altera custos já registrados.",
  "Tokens de saída incluem os de raciocínio quando o provedor os reporta à parte (são faturados como saída).",
  "Tokens lidos do cache de contexto usam a tarifa de cache quando ela é conhecida; sem tarifa de cache (ou sem a contagem), são cobrados como entrada cheia (limite superior).",
  "O modelo registrado é o efetivamente chamado pelo provedor; sem tarifa vigente para ele, o custo fica 'não estimado' — nada é chutado.",
  "Chamadas antigas gravadas sem preço podem receber uma estimativa retrospectiva, exibida à parte e rotulada; ela nunca é somada ao custo registrado nem gravada.",
  "Não é fatura do provedor (o valor efetivamente cobrado não é integrado); se a conta estiver no nível gratuito, o valor cobrado pode ser zero. Não inclui infraestrutura, armazenamento de cache nem embeddings (busca semântica/RAG), que ainda não são medidos.",
  "Retentativas que falharam não são registradas (só a chamada concluída); o provedor pode tê-las cobrado.",
  "Valores em dólar (USD), a moeda do provedor; sem conversão cambial. Arredondamento para cima por chamada (no máximo US$ 0,000001 por chamada).",
  "Cobertura: chamadas feitas pelo AIExecutionEngine e por invokeLLM desde a ativação do medidor; não há histórico anterior.",
] as const;

// ─── Validação do cronograma (fail-closed) ───────────────────────────────────────

const ISO_HOUR_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/;
const isPrice = (n: unknown): boolean => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** Problemas do cronograma, por modelo canônico. Modelo com problema ⇒ sem preço (nunca ambíguo). */
export function validatePriceSchedule(schedule: ReadonlyArray<AiPriceEntry>): Map<string, string[]> {
  const issues = new Map<string, string[]>();
  const add = (model: string, msg: string) => issues.set(model, [...(issues.get(model) ?? []), msg]);
  const byModel = new Map<string, AiPriceEntry[]>();
  for (const e of schedule) {
    const model = e.model.trim().toLowerCase();
    if (model !== e.model) add(model, "id do modelo não canônico");
    if (!isPrice(e.inputMicroUsdPerKTok) || !isPrice(e.outputMicroUsdPerKTok)) add(model, "preço inválido");
    if (e.cachedInputMicroUsdPerKTok !== null && !isPrice(e.cachedInputMicroUsdPerKTok)) add(model, "preço de cache inválido");
    if (e.effectiveFrom !== null && (!ISO_HOUR_UTC.test(e.effectiveFrom) || Number.isNaN(Date.parse(e.effectiveFrom)))) {
      add(model, "vigência inválida (exige ISO-8601 UTC em hora cheia)");
    }
    byModel.set(model, [...(byModel.get(model) ?? []), e]);
  }
  for (const [model, entries] of Array.from(byModel)) {
    const providers = new Set(entries.map((e) => e.provider));
    if (providers.size > 1) add(model, "mais de um provedor para o mesmo modelo");
    const starts = entries.map((e) => e.effectiveFrom ?? "-∞");
    if (new Set(starts).size !== starts.length) add(model, "duas tarifas com a mesma vigência (sobreposição ambígua)");
  }
  return issues;
}

const SCHEDULE_ISSUES = validatePriceSchedule(AI_PRICE_SCHEDULE);

function sortedEntries(schedule: ReadonlyArray<AiPriceEntry>, model: string): AiPriceEntry[] {
  return schedule
    .filter((e) => e.model === model)
    .sort((a, b) => (a.effectiveFrom === null ? -Infinity : Date.parse(a.effectiveFrom)) - (b.effectiveFrom === null ? -Infinity : Date.parse(b.effectiveFrom)));
}

// ─── Seleção ─────────────────────────────────────────────────────────────────────

export function canonicalModel(model: string | null | undefined): string | null {
  if (typeof model !== "string") return null;
  const m = model.trim().toLowerCase();
  if (!m) return null;
  return AI_MODEL_ALIASES[m] ?? m;
}

function validInstant(at: Date): boolean {
  return at instanceof Date && !Number.isNaN(at.getTime());
}

export interface PriceLookupOptions {
  /** Provedor registrado na chamada; divergente do provedor da tarifa ⇒ sem preço. Ausente ⇒ não compara. */
  readonly provider?: string | null;
  /** Para testes: cronograma alternativo (validado do mesmo jeito). */
  readonly schedule?: ReadonlyArray<AiPriceEntry>;
}

function scheduleFor(opts: PriceLookupOptions | undefined) {
  if (!opts?.schedule) return { schedule: AI_PRICE_SCHEDULE, issues: SCHEDULE_ISSUES };
  return { schedule: opts.schedule, issues: validatePriceSchedule(opts.schedule) };
}

/** Tarifa vigente para o modelo no instante `at` (determinística); null = sem tarifa (desconhecido, ambíguo ou anterior). */
export function priceAt(model: string | null | undefined, at: Date, opts?: PriceLookupOptions): AiPriceEntry | null {
  const canon = canonicalModel(model);
  if (!canon || !validInstant(at)) return null;
  const { schedule, issues } = scheduleFor(opts);
  if (issues.has(canon)) return null;
  const entries = sortedEntries(schedule, canon);
  if (!entries.length) return null;
  const provider = typeof opts?.provider === "string" ? opts.provider.trim().toLowerCase() : "";
  if (provider && entries[0].provider !== provider) return null;
  const t = at.getTime();
  let chosen: AiPriceEntry | null = null;
  for (const e of entries) {
    if (e.effectiveFrom === null || Date.parse(e.effectiveFrom) <= t) chosen = e;
    else break;
  }
  return chosen;
}

/** Próxima tarifa ANUNCIADA (vigência posterior a `at`), se houver. */
export function nextPriceAfter(model: string | null | undefined, at: Date, opts?: PriceLookupOptions): AiPriceEntry | null {
  const canon = canonicalModel(model);
  if (!canon || !validInstant(at)) return null;
  const { schedule, issues } = scheduleFor(opts);
  if (issues.has(canon)) return null;
  const entries = sortedEntries(schedule, canon);
  const provider = typeof opts?.provider === "string" ? opts.provider.trim().toLowerCase() : "";
  if (!entries.length || (provider && entries[0].provider !== provider)) return null;
  return entries.find((e) => e.effectiveFrom !== null && Date.parse(e.effectiveFrom) > at.getTime()) ?? null;
}

/** Modelos com alguma tarifa válida no cronograma. */
export function pricedModels(): string[] {
  return Array.from(new Set(AI_PRICE_SCHEDULE.map((e) => e.model))).filter((m) => !SCHEDULE_ISSUES.has(m)).sort();
}

/** Compatibilidade (ADMIN-4): tarifa vigente AGORA (ou em `at`) no formato antigo. */
export function priceFor(model: string | null | undefined, at: Date = new Date()): AiModelPrice | null {
  const e = priceAt(model, at);
  return e ? { inputMicroUsdPerKTok: e.inputMicroUsdPerKTok, outputMicroUsdPerKTok: e.outputMicroUsdPerKTok, source: e.source } : null;
}

// ─── Cálculo ─────────────────────────────────────────────────────────────────────

function validTokens(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

export interface CostInput {
  readonly model: string | null | undefined;
  readonly at: Date;
  readonly inputTokens: unknown;
  /** Saída faturável (texto + raciocínio). */
  readonly outputTokens: unknown;
  /** Parte da entrada lida do cache (já contida em `inputTokens`); ausente = desconhecido (cobrado como entrada cheia). */
  readonly cachedInputTokens?: unknown;
}

/** Custo exato em micro-USD × 1.000 (sem arredondamento) — base comum do cálculo por chamada e da agregação. */
export function costMilliMicroUsd(input: CostInput, opts?: PriceLookupOptions): number | null {
  const price = priceAt(input.model, input.at, opts);
  if (!price || !validTokens(input.inputTokens) || !validTokens(input.outputTokens)) return null;
  let cached = 0;
  if (input.cachedInputTokens !== undefined && input.cachedInputTokens !== null) {
    if (!validTokens(input.cachedInputTokens) || input.cachedInputTokens > input.inputTokens) return null; // contagem incoerente
    cached = input.cachedInputTokens;
  }
  const cachedRate = price.cachedInputMicroUsdPerKTok ?? price.inputMicroUsdPerKTok;
  const scaled = (input.inputTokens - cached) * price.inputMicroUsdPerKTok + cached * cachedRate + input.outputTokens * price.outputMicroUsdPerKTok;
  return Number.isSafeInteger(scaled) ? scaled : null;
}

/** Custo em micro-USD inteiros (1 USD = 1.000.000), arredondado PARA CIMA (nunca subestima). Sem tarifa/tokens ⇒ null. */
export function estimateCostAt(input: CostInput, opts?: PriceLookupOptions): number | null {
  const scaled = costMilliMicroUsd(input, opts);
  return scaled === null ? null : Math.ceil(scaled / 1_000);
}

/** Compatibilidade (ADMIN-4): estimativa com a tarifa vigente em `at` (padrão: agora). */
export function estimateCostMicroUsd(model: string | null | undefined, inputTokens: unknown, outputTokens: unknown, at: Date = new Date()): number | null {
  return estimateCostAt({ model, at, inputTokens, outputTokens });
}

export function microUsdToUsd(micro: number): number {
  return micro / 1_000_000;
}

/** Visão pública (sem segredos) de uma tarifa, para o painel. */
export function priceEntryView(e: AiPriceEntry | null) {
  if (!e) return null;
  return {
    provider: e.provider, model: e.model, tier: e.tier, tierLabel: AI_PRICE_TIER_LABELS[e.tier], effectiveFrom: e.effectiveFrom,
    inputMicroUsdPerKTok: e.inputMicroUsdPerKTok, outputMicroUsdPerKTok: e.outputMicroUsdPerKTok,
    cachedInputMicroUsdPerKTok: e.cachedInputMicroUsdPerKTok, currency: e.currency,
    source: e.source, sourceUrl: e.sourceUrl, consultedOn: e.consultedOn,
  };
}

/** Cronograma completo com o fim (exclusivo) de cada vigência — para a metodologia do painel. */
export function priceScheduleView() {
  const models = Array.from(new Set(AI_PRICE_SCHEDULE.map((e) => e.model))).sort();
  return models.flatMap((m) => {
    const entries = sortedEntries(AI_PRICE_SCHEDULE, m);
    const invalid = SCHEDULE_ISSUES.get(m) ?? null;
    return entries.map((e, i) => ({ ...priceEntryView(e)!, effectiveUntil: entries[i + 1]?.effectiveFrom ?? null, invalid }));
  });
}
