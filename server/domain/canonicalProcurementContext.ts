/**
 * Contexto Canônico da Contratação — FATOS + DECISÕES + ESTADO INSTITUCIONAL + PROVENIÊNCIA de um processo,
 * reutilizáveis entre documentos (DFD → ETP → Pesquisa/Itens → TR → Edital). NÃO é um documento: os
 * documentos continuam existindo e CONSOMEM o contexto (prefill determinístico + rascunho supervisionado).
 *
 * Puro e determinístico (sem I/O). Toda a política de AUTORIDADE vive aqui (nunca espalhada em
 * if/else pelo backend/frontend): quais fontes podem afirmar cada fato, como uma afirmação supera outra,
 * quando há CONFLITO (nunca escolhido silenciosamente) e como o contexto é versionado (digest).
 *
 * Fonte ≠ necessidade: a Pesquisa de Preços é EVIDÊNCIA de preço (e pode trazer a quantidade do
 * documento — `sourceQuantity`), nunca autoridade da quantidade a contratar (`plannedQuantity`).
 * Ver docs/architecture/CANONICAL_PROCUREMENT_CONTEXT.md.
 */
import { createHash } from "crypto";
import { canonicalDigest, type CanonicalValue } from "./canonicalJson";
import { canonicalUnit, normalizeDescription } from "./priceQuoteConsolidation";
import { multiplyQuantityCents, sumCents } from "./money";

export const CANONICAL_CONTEXT_VERSION = "canonical-context/1";

// ─── Fontes, estados e caminhos ────────────────────────────────────────────────────

/** Origem de um fato. `ai_draft` existe para rastrear texto sugerido — NUNCA é fonte de fato. */
export type ContextSourceType =
  | "process" | "organization" | "user" | "dfd" | "etp" | "tr"
  | "price_research" | "intelligent_item" | "approved_document" | "ai_draft";

/** Estado de uma AFIRMAÇÃO (persistida). `superseded` e `unknown` são derivados na resolução. */
export type AssertionStatus = "observed" | "draft" | "confirmed" | "approved";
export type FieldStatus = "unknown" | AssertionStatus | "conflict";

/** Autoridade por ESTADO (derivada do workflow real: aprovação > dado estruturado confirmado por humano >
 *  rascunho > evidência observada). A IA não tem posto: nunca afirma fato. */
export const STATUS_RANK: Readonly<Record<AssertionStatus, number>> = { observed: 1, draft: 2, confirmed: 3, approved: 4 };

export type ScalarPath =
  | "process.number" | "process.object"
  | "organization.name" | "organization.location"
  | "demand.requestingUnit" | "demand.responsibleParty"
  | "planning.pcaAlignment" | "planning.priority" | "planning.desiredDate";

export type ItemFieldName = "description" | "unit" | "plannedQuantity";
export type ItemPath = `items.${string}.${ItemFieldName}`;
/**
 * CONTEXT_REUSE 2.0 — PARÂMETROS ESTRUTURADOS DO TR: `tr.param.<nome da variável do catálogo>`. O valor é o JSON canônico do valor
 * TIPADO (duração, booleano, texto…) normalizado pelo catálogo; ver `trStructuredParams.ts`. Mesmo ledger, mesma proveniência.
 */
export type TrParamPath = `tr.param.${string}`;
/**
 * Escopo do Edital (modalidade/forma/plataforma) escolhido pela pessoa ANTES da 1ª geração (ver `editalScopeSelection.ts`).
 * É escolha do usuário, não fato da necessidade: fica fora do digest/versão do contexto de DFD.
 */
export type EditalScopePath = "edital.scope";
/**
 * MODEL-ENABLEMENT-FAST-01 (OWN-03) — forma de adjudicação CONFIRMADA por pessoa (ponto único reutilizado por ETP, TR e Edital; ver
 * `adjudicationFormSelection.ts`). Decisão do processo, não fato da necessidade: fora do digest/versão do contexto de DFD.
 */
export type AdjudicationFormPath = "selection.adjudicationForm";
export type ContextPath = ScalarPath | ItemPath | TrParamPath | EditalScopePath | AdjudicationFormPath;

/**
 * POLÍTICA DE AUTORIDADE — quais fontes podem AFIRMAR cada fato. Explícita, testável e documentada.
 *  - process.* e organization.*: só a própria fonte estruturada;
 *  - unidade demandante: Processo (quando INFORMADA na abertura), humano, DFD e documentos posteriores;
 *  - responsável pela demanda: SOMENTE humano, DFD e documentos posteriores — NUNCA o Processo. O
 *    `responsibleUser` do Processo é quem o criou/opera no LiciGov (operador), não a pessoa da unidade
 *    demandante responsável pela necessidade; projetá-lo aqui gerava divergência falsa no DFD;
 *  - plannedQuantity: SOMENTE humano/documentos da necessidade — NUNCA price_research/intelligent_item
 *    (a quantidade da cotação é `sourceQuantity`, evidência) e NUNCA ai_draft;
 *  - descrição/unidade do item: humano, DFD/ETP/TR e documento aprovado. R10 / SEM-038: `intelligent_item` NÃO é fonte
 *    permitida — não existe escritor governado dele para esses caminhos (autoridade morta/ambígua); o Item Inteligente é
 *    evidência/candidato (vínculo de fonte do Item da contratação), nunca afirmação de fato no ledger.
 */
/** Parâmetro estruturado do TR: SOMENTE o fluxo do TR (fonte `tr`, ator humano) afirma; IA/outras fontes nunca. */
const TR_PARAM_SOURCES: readonly ContextSourceType[] = ["tr"];

const NEED_SOURCES: readonly ContextSourceType[] = ["process", "user", "dfd", "etp", "tr", "approved_document"];
const HUMAN_NEED_SOURCES: readonly ContextSourceType[] = ["user", "dfd", "etp", "tr", "approved_document"];
export const AUTHORITY_POLICY: Readonly<Record<string, readonly ContextSourceType[]>> = {
  "process.number":          ["process"],
  "process.object":          ["process"],
  "organization.name":       ["organization"],
  "organization.location":   ["organization"],
  "demand.requestingUnit":   NEED_SOURCES,
  "demand.responsibleParty": HUMAN_NEED_SOURCES,
  "planning.pcaAlignment":   ["user", "dfd", "etp", "approved_document"],
  "planning.priority":       ["user", "dfd", "etp", "approved_document"],
  "planning.desiredDate":    ["user", "dfd", "etp", "approved_document"],
  "items.*.description":     ["user", "dfd", "etp", "tr", "approved_document"],
  "items.*.unit":            ["user", "dfd", "etp", "tr", "approved_document"],
  "items.*.plannedQuantity": ["user", "dfd", "etp", "tr", "approved_document"],
  "tr.param.*":              TR_PARAM_SOURCES,
  "edital.scope":            ["user"],
  // Só a confirmação HUMANA no ponto único (fonte `user`); IA, itens, TR, documentos e importações nunca afirmam a decisão.
  "selection.adjudicationForm": ["user"],
};

export function isTrParamPath(path: string): path is TrParamPath {
  return path.startsWith("tr.param.") && path.length > "tr.param.".length;
}

/** Caminhos com versionamento próprio (parâmetros do TR, escopo do Edital): fora da versão do contexto de DFD. */
function isOutsideDfdContextVersion(path: string): boolean {
  return isTrParamPath(path) || path === "edital.scope" || path === "selection.adjudicationForm";
}

function policyKey(path: string): string {
  if (isTrParamPath(path)) return "tr.param.*";
  const m = /^items\.[^.]+\.(description|unit|plannedQuantity)$/.exec(path);
  return m ? `items.*.${m[1]}` : path;
}

export function isSourceAllowed(path: string, source: ContextSourceType): boolean {
  return (AUTHORITY_POLICY[policyKey(path)] ?? []).includes(source);
}

// ─── Afirmações e campos resolvidos ─────────────────────────────────────────────────

export type FactValue = string | number | null;

export interface FactAssertion {
  /** Sequência do ledger (monotônica por processo). Projeções (Processo/Organização/Item) usam 0. */
  id: number;
  path: ContextPath;
  value: FactValue;
  valueHash: string;
  sourceType: ContextSourceType;
  sourceId: string;
  sourceVersion: string;
  status: AssertionStatus;
  actorUserId: number | null;
  /** Hash do valor que o autor VIU como vigente ao afirmar (base da superação consciente). */
  basisValueHash: string | null;
  createdAt: string;
}

export interface FieldSource { type: ContextSourceType; id: string; version: string }

export interface CanonicalField<T extends FactValue = FactValue> {
  value: T | null;
  status: FieldStatus;
  source: FieldSource | null;
  actorUserId: number | null;
  updatedAt: string | null;
  valueHash: string | null;
  /** Outras fontes vigentes que afirmam o MESMO valor (corroboração). */
  corroboratedBy: FieldSource[];
  /** Em CONFLITO: as afirmações divergentes de mesma autoridade (nenhuma é escolhida). */
  conflict: Array<{ value: FactValue; source: FieldSource; status: AssertionStatus; actorUserId: number | null }> | null;
}

/** Hash canônico de um valor de fato (texto normalizado; número em forma canônica). */
export function factValueHash(value: FactValue): string {
  const norm = value === null ? "∅" : typeof value === "number" ? `n:${canonicalNumber(value)}` : `s:${normalizeText(value)}`;
  return createHash("sha256").update(norm).digest("hex").slice(0, 16);
}

export function normalizeText(s: string): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

function canonicalNumber(n: number): string {
  return Number.isFinite(n) ? String(Math.round(n * 1000) / 1000) : "NaN";
}

const UNKNOWN: CanonicalField = {
  value: null, status: "unknown", source: null, actorUserId: null, updatedAt: null, valueHash: null, corroboratedBy: [], conflict: null,
};

/**
 * Resolve UM caminho a partir das afirmações:
 *  1. aplica a POLÍTICA (fonte não autorizada é ignorada — defesa em profundidade);
 *  2. considera a afirmação mais recente por fonte (sourceType + sourceId);
 *  3. SUPERAÇÃO CONSCIENTE: uma afirmação posterior, de autoridade ≥, feita VENDO o valor de outra
 *     (basisValueHash = hash daquele valor) supera-a — ex.: o humano alterou no DFD o valor pré-preenchido;
 *  4. entre as vigentes de MAIOR autoridade: valor único → resolvido; valores distintos → CONFLITO (sem
 *     valor escolhido). Afirmações de autoridade menor não geram conflito.
 */
export function resolveField(path: ContextPath, assertions: readonly FactAssertion[]): CanonicalField {
  const allowed = assertions.filter((a) => a.path === path && isSourceAllowed(path, a.sourceType));
  if (allowed.length === 0) return { ...UNKNOWN };

  // 2. vigente por fonte (maior id; projeções id 0 empatam por createdAt — são únicas por fonte).
  const bySource = new Map<string, FactAssertion>();
  for (const a of allowed) {
    const k = `${a.sourceType}:${a.sourceId}`;
    const cur = bySource.get(k);
    if (!cur || cmp(a, cur) > 0) bySource.set(k, a);
  }
  let current = [...bySource.values()];

  // 3. superação consciente.
  current = current.filter((c) => !current.some((d) =>
    d !== c && cmp(d, c) > 0 && d.basisValueHash === c.valueHash && STATUS_RANK[d.status] >= STATUS_RANK[c.status]));

  // 4. maior autoridade.
  const top = Math.max(...current.map((c) => STATUS_RANK[c.status]));
  const winners = current.filter((c) => STATUS_RANK[c.status] === top).sort((a, b) => cmp(b, a));
  const distinct = new Set(winners.map((w) => w.valueHash));
  const src = (a: FactAssertion): FieldSource => ({ type: a.sourceType, id: a.sourceId, version: a.sourceVersion });

  if (distinct.size > 1) {
    return {
      ...UNKNOWN, status: "conflict",
      conflict: winners.map((w) => ({ value: w.value, source: src(w), status: w.status, actorUserId: w.actorUserId })),
    };
  }
  const w = winners[0];
  if (w.value === null) return { ...UNKNOWN };
  return {
    value: w.value, status: w.status, source: src(w), actorUserId: w.actorUserId, updatedAt: w.createdAt,
    valueHash: w.valueHash, corroboratedBy: winners.slice(1).map(src), conflict: null,
  };
}

/** Ordem canônica: id do ledger (projeções = 0 vêm antes de qualquer afirmação), depois createdAt. */
function cmp(a: FactAssertion, b: FactAssertion): number {
  if (a.id !== b.id) return a.id - b.id;
  return (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0);
}

// ─── Fingerprint de item (necessidade ≠ cotação) ─────────────────────────────────────

/**
 * FINGERPRINT determinístico do item da contratação: descrição normalizada + unidade canônica — SEM
 * quantidade. NÃO é identidade: a identidade persistente é o `id` estável do Item Canônico
 * (`procurement_items`). O fingerprint só PROPÕE vínculo (igualdade exata normalizada, sem fuzzy, sem
 * LLM); colisão/ambiguidade exige decisão humana. Reusa as normalizações da chave do Item Inteligente.
 */
export function canonicalItemKey(description: string, unit: string | null | undefined): string {
  return createHash("sha256")
    .update(`need-item:v1:${normalizeDescription(description)}|${canonicalUnit(unit)}`)
    .digest("hex").slice(0, 16);
}

export function itemPath(key: string, field: ItemFieldName): ItemPath {
  return `items.${key}.${field}`;
}

// ─── Evidência de preço (formato-agnóstica) ───────────────────────────────────────────

/**
 * Contrato SEMÂNTICO de evidência de preço — o mesmo para PDF, XLSX, CSV, DOCX, colagem e entrada manual
 * (tudo converge para Itens Inteligentes/cotações). `sourceQuantity` é a quantidade VISTA no documento:
 * pode ser 1, a quantidade real, parcial ou ausente (null) — e NUNCA vira `plannedQuantity`.
 */
export interface PriceEvidence {
  itemKey: string;
  intelligentItemId: string;
  description: string;
  unit: string;
  sourceQuantity: number | null;
  unitAmountCents: number | null;
  quoteCount: number;
  approved: boolean;
  /** R9 / SEM-028 — fonte do Item Inteligente vigente (`sourceState === "current"`). */
  current: boolean;
  /**
   * M8 (política de 20/10/2026) — o preço deriva de cotação(ões) com proveniência `ficticia`: nunca fundamenta
   * referência institucional. `false` também quando a organização é uma homologação sintética AUTORIZADA no backend.
   */
  fictitious: boolean;
  /** M8 — tem cotação fictícia, aceita pela exceção de homologação sintética (valor demonstrativo). */
  demonstrative: boolean;
}

// ─── Entradas e contexto resolvido ─────────────────────────────────────────────────────

export interface ContextInputs {
  organizationId: number;
  processId: string;
  /** `responsibleUserId` = operador que criou o Processo — NUNCA projetado como "Responsável pela demanda". */
  process: { number: string; object: string; responsibleUserId: number; createdAt: string };
  organization: { name: string | null; municipio: string | null; uf: string | null } | null;
  /** Afirmações do ledger (JÁ filtradas por organizationId + processId pelo chamador). */
  assertions: readonly FactAssertion[];
  /** Itens Inteligentes (Pesquisa de Preços) — EVIDÊNCIA de preço/quantidade da fonte, nunca a necessidade. */
  intelligentItems: ReadonlyArray<{
    id: string; description: string; unit: string; quantity: number; status: string;
    averagePriceCents: number; quoteCount: number;
    /** R9 / SEM-028 — estado da FONTE do Item Inteligente (`current` | `source_changed` | `review_required` …). */
    sourceState?: string;
    /** M8 — cotações COM PREÇO de proveniência efetiva `ficticia` (ausente ⇒ 0). */
    fictitiousQuoteCount?: number;
  }>;
  /**
   * M8 — exceção de homologação sintética decidida SÓ no backend (`priceGovernanceService.demonstrativePricesAllowed`).
   * Ausente/false ⇒ cotação fictícia bloqueia a referência (fail-closed).
   */
  demonstrativePricesAllowed?: boolean;
  /** Itens Canônicos da Contratação (entidade persistente com id estável). */
  procurementItems?: ReadonlyArray<{
    id: string; description: string; unit: string; lotId: string | null; ordinal: number;
    status: string; revision: number; fingerprint: string;
    /** R10 / SEM-045 — proveniência persistida de descrição/unidade e quem criou o item (ausente ⇒ projeção legada). */
    provenance?: {
      description: { source: string; sourceId: string | null; overriddenBy: number | null; at: string | null };
      unit: { source: string; sourceId: string | null; overriddenBy: number | null; at: string | null };
    };
    createdBy?: number | null;
  }>;
  /** Lotes (opcionais). */
  lots?: ReadonlyArray<{ id: string; code: string; name: string; ordinal: number; status: string }>;
  /** Vínculos Item Canônico → Item Inteligente (evidência de preço), decididos por humano. */
  priceLinks?: ReadonlyArray<{ itemId: string; intelligentItemId: string }>;
}

/**
 * Motivo de bloqueio do preço de referência. `FICTITIOUS_SOURCE` (M8): a evidência vinculada contém cotação declarada
 * fictícia/demonstrativa — não constitui pesquisa de preços oficial (prevalece sobre os demais motivos).
 */
export type PriceBlockedReason = "FICTITIOUS_SOURCE" | "SOURCE_NOT_CURRENT" | "UNIT_MISMATCH";

/** R9 / SEM-031 — unidade da cotação compatível com a do item: mesma unidade CANÔNICA (sem fator de conversão). */
export function unitsCompatible(evidenceUnit: string, itemUnit: string | null | undefined): boolean {
  return canonicalUnit(evidenceUnit) === canonicalUnit(itemUnit);
}

export interface CanonicalItem {
  /** Id ESTÁVEL do Item Canônico (procurement_items.id) — identidade persistente. */
  key: string;
  /** Fingerprint (descrição+unidade) — só para proposta de vínculo, nunca identidade. */
  fingerprint: string;
  lotId: string | null;
  ordinal: number;
  description: CanonicalField<string>;
  unit: CanonicalField<string>;
  plannedQuantity: CanonicalField<number>;
  priceContext: {
    /**
     * Preço de referência unitário CONSUMIDO do domínio da Pesquisa de Preços: o `averagePriceCents` do
     * Item Inteligente APROVADO vinculado a ESTE item (média das cotações DESTE item, calculada lá). O
     * contexto não cria regra de preço: nunca faz média entre itens diferentes nem entre Itens Inteligentes.
     * Vários vinculados com preços distintos ⇒ null + `priceAmbiguous` (decisão humana).
     */
    unitReferencePriceCents: number | null;
    priceAmbiguous: boolean;
    /**
     * R9 / SEM-028, SEM-031 — por que um preço VINCULADO deixou de ser autoritativo (null = nenhum bloqueio):
     * `SOURCE_NOT_CURRENT` (a fonte do Item Inteligente mudou/exige revisão) · `UNIT_MISMATCH` (unidade da cotação ≠
     * unidade do item da contratação, sem conversão — nenhuma é inventada).
     */
    priceBlockedReason: PriceBlockedReason | null;
    evidenceCount: number;
    /** Quantidades vistas nos documentos da pesquisa (distintas; null = documento sem quantidade). */
    sourceQuantities: Array<number | null>;
    intelligentItemIds: string[];
    /**
     * M8 — a referência deriva de cotação fictícia aceita SÓ pela exceção de homologação sintética (backend): valor
     * DEMONSTRATIVO. Presente apenas nesse caso (entra no digest como `dem`); ausente ⇒ contexto byte-idêntico.
     */
    demonstrative?: true;
  };
  /** plannedQuantity × unitReferencePrice — só quando AMBOS estão institucionalmente definidos. */
  estimatedTotalCents: number | null;
}

export interface ProcurementCanonicalContext {
  contractVersion: typeof CANONICAL_CONTEXT_VERSION;
  organizationId: number;
  processId: string;
  process: { number: CanonicalField<string>; object: CanonicalField<string> };
  organization: { name: CanonicalField<string>; location: CanonicalField<string> };
  /** Lotes ativos, em ordem. Vazio = contratação sem lotes. */
  lots: Array<{ id: string; code: string; name: string; ordinal: number }>;
  demand: { requestingUnit: CanonicalField<string>; responsibleParty: CanonicalField<string> };
  planning: { pcaAlignment: CanonicalField<string>; priority: CanonicalField<string>; desiredDate: CanonicalField<string> };
  items: CanonicalItem[];
  priceContext: {
    estimatedTotalCents: number | null;
    complete: boolean;
    itemsMissingPlannedQuantity: number;
    itemsMissingReferencePrice: number;
  };
  stats: { knownFields: number; unknownFields: number; conflictCount: number };
  /** Sequência do ledger consumida (0 = só projeções). Monotônica por processo. */
  version: number;
  /** Digest determinístico dos FATOS resolvidos (valor + origem + estado). Muda ⇔ algum fato muda. */
  digest: string;
}

function projection(
  path: ContextPath, value: string | null | undefined, sourceType: ContextSourceType, sourceId: string,
  status: AssertionStatus, createdAt: string, actorUserId: number | null = null,
): FactAssertion | null {
  const v = value == null ? null : normalizeText(String(value));
  if (!v) return null;
  const valueHash = factValueHash(v);
  return { id: 0, path, value: v, valueHash, sourceType, sourceId, sourceVersion: valueHash, status, actorUserId, basisValueHash: null, createdAt };
}

/**
 * R10 / SEM-045 — PROVENIÊNCIA REAL de descrição/unidade do Item Canônico (antes: sempre `user/confirmed`, achatada).
 * Lida da proveniência persistida do item (origem do valor, quem o corrigiu, quem criou):
 *  - digitado/corrigido por humano (item manual, ou valor da fonte sobrescrito): fonte `user`, autor = quem corrigiu/criou;
 *  - aceito como veio do DFD: fonte `dfd` (autorizada para o caminho), id `pitem:<item>:dfd:<documento>`, autor = quem confirmou;
 *  - aceito como veio da Pesquisa de Preços: a Pesquisa é EVIDÊNCIA, não pode afirmar o fato (política) ⇒ a afirmação é da
 *    PESSOA que aceitou o candidato (`user`), com a origem preservada no id (`pitem:<item>:price_research:<fonte>`);
 *  - `confirmed` SÓ quando há pessoa que confirmou (autor conhecido); sem autor ⇒ `observed` (nunca inventa confirmação).
 */
function itemFieldProjection(
  path: ContextPath, value: string, it: NonNullable<ContextInputs["procurementItems"]>[number], field: "description" | "unit", fallbackAt: string,
): FactAssertion | null {
  const fp = it.provenance?.[field];
  const base = `pitem:${it.id}`;
  if (!fp) return projection(path, value, "user", base, "confirmed", fallbackAt); // item sem proveniência (legado/teste): comportamento anterior
  const human = fp.overriddenBy ?? null;
  const author = human ?? it.createdBy ?? null;
  const at = fp.at && Number.isFinite(Date.parse(fp.at)) ? fp.at : fallbackAt;
  const status: AssertionStatus = author !== null && author > 0 ? "confirmed" : "observed";
  const humanOrigin = human !== null || fp.source === "user" || fp.source === "manual";
  if (humanOrigin) return projection(path, value, "user", base, status, at, author);
  if (fp.source === "dfd") return projection(path, value, "dfd", `${base}:dfd:${fp.sourceId ?? ""}`, status, at, author);
  return projection(path, value, "user", `${base}:${fp.source}:${fp.sourceId ?? ""}`, status, at, author);
}

/** Resolve o contexto canônico completo. Mesmas entradas ⇒ mesmo contexto e mesmo digest. */
export function resolveCanonicalContext(input: ContextInputs): ProcurementCanonicalContext {
  const t0 = input.process.createdAt;
  const proj: FactAssertion[] = [
    projection("process.number", input.process.number, "process", input.processId, "confirmed", t0),
    projection("process.object", input.process.object, "process", input.processId, "confirmed", t0),
    projection("organization.name", input.organization?.name, "organization", String(input.organizationId), "confirmed", t0),
    projection("organization.location",
      [input.organization?.municipio, input.organization?.uf].filter(Boolean).join("/") || null,
      "organization", String(input.organizationId), "confirmed", t0),
  ].filter((x): x is FactAssertion => x !== null);

  // Itens Inteligentes (não rejeitados) → EVIDÊNCIA de preço e de quantidade da fonte (sourceQuantity).
  const evidence: PriceEvidence[] = input.intelligentItems
    .filter((i) => i.status !== "rejeitado")
    .map((i) => ({
      itemKey: canonicalItemKey(i.description, i.unit), intelligentItemId: i.id,
      description: normalizeText(i.description), unit: canonicalUnit(i.unit),
      sourceQuantity: Number.isFinite(i.quantity) && i.quantity > 0 ? i.quantity : null,
      unitAmountCents: i.averagePriceCents > 0 ? i.averagePriceCents : null,
      quoteCount: i.quoteCount, approved: i.status === "aprovado",
      current: (i.sourceState ?? "current") === "current",
      fictitious: (i.fictitiousQuoteCount ?? 0) > 0 && input.demonstrativePricesAllowed !== true,
      demonstrative: (i.fictitiousQuoteCount ?? 0) > 0 && input.demonstrativePricesAllowed === true,
    }));
  const evidenceById = new Map(evidence.map((e) => [e.intelligentItemId, e]));

  // Itens Canônicos ATIVOS → descrição/unidade projetadas da ENTIDADE (confirmadas por humano ao criar).
  const pItems = (input.procurementItems ?? []).filter((i) => i.status === "active");
  const lots = (input.lots ?? []).filter((l) => l.status === "active")
    .map((l) => ({ id: l.id, code: l.code, name: l.name, ordinal: l.ordinal }))
    .sort((a, b) => a.ordinal - b.ordinal || (a.id < b.id ? -1 : 1));
  const lotOrder = new Map(lots.map((l, i) => [l.id, i]));
  for (const it of pItems) {
    const d = itemFieldProjection(itemPath(it.id, "description"), it.description, it, "description", t0);
    const u = itemFieldProjection(itemPath(it.id, "unit"), it.unit, it, "unit", t0);
    if (d) proj.push(d);
    if (u) proj.push(u);
  }

  const all = [...proj, ...input.assertions];
  const f = (p: ContextPath) => resolveField(p, all);

  const items: CanonicalItem[] = pItems.map((it) => {
    const ev = (input.priceLinks ?? []).filter((l) => l.itemId === it.id)
      .map((l) => evidenceById.get(l.intelligentItemId)).filter((e): e is PriceEvidence => !!e);
    const candidates = ev.filter((e) => e.approved && e.unitAmountCents !== null && e.quoteCount > 0);
    // SEM-028: preço só de fonte VIGENTE; SEM-031: só de cotação na MESMA unidade canônica do item. Nada é convertido.
    // M8: cotação fictícia nunca forma referência institucional (fail-closed, mesmo se houver outras cotações).
    const fictitious = candidates.filter((e) => e.fictitious);
    const notCurrent = candidates.filter((e) => !e.current);
    const unitMismatch = candidates.filter((e) => e.current && !unitsCompatible(e.unit, it.unit));
    const priced = candidates.filter((e) => e.current && unitsCompatible(e.unit, it.unit));
    const distinct = [...new Set(priced.map((e) => e.unitAmountCents as number))];
    const blocked = fictitious.length > 0 || notCurrent.length > 0 || unitMismatch.length > 0;
    // Fail-closed: QUALQUER evidência vinculada bloqueada torna o preço não autoritativo (não se escolhe "a que sobrou").
    const unitReferencePriceCents = !blocked && distinct.length === 1 ? distinct[0] : null;
    const priceBlockedReason: PriceBlockedReason | null = fictitious.length > 0 ? "FICTITIOUS_SOURCE"
      : notCurrent.length > 0 ? "SOURCE_NOT_CURRENT" : unitMismatch.length > 0 ? "UNIT_MISMATCH" : null;
    const sourceQuantities = [...new Set(ev.map((e) => e.sourceQuantity))].sort((a, b) => (a ?? -1) - (b ?? -1));
    const plannedQuantity = asNumberField(f(itemPath(it.id, "plannedQuantity")));
    const pq = plannedQuantity.value;
    const lotId = it.lotId && lotOrder.has(it.lotId) ? it.lotId : null;
    return {
      key: it.id, fingerprint: it.fingerprint, lotId, ordinal: it.ordinal,
      description: f(itemPath(it.id, "description")) as CanonicalField<string>,
      unit: f(itemPath(it.id, "unit")) as CanonicalField<string>,
      plannedQuantity,
      priceContext: {
        unitReferencePriceCents, priceAmbiguous: !blocked && distinct.length > 1, priceBlockedReason,
        evidenceCount: ev.reduce((s, e) => s + e.quoteCount, 0),
        sourceQuantities, intelligentItemIds: ev.map((e) => e.intelligentItemId).sort(),
        ...(candidates.some((e) => e.demonstrative) ? { demonstrative: true as const } : {}),
      },
      estimatedTotalCents: pq !== null && pq > 0 && unitReferencePriceCents !== null
        ? multiplyQuantityCents(pq, unitReferencePriceCents) : null,
    };
  }).sort((a, b) => {
    // Ordem oficial: lotes (ordinal) → itens sem lote → ordinal do item → id (desempate estável).
    const la = a.lotId === null ? Number.MAX_SAFE_INTEGER : lotOrder.get(a.lotId)!;
    const lb = b.lotId === null ? Number.MAX_SAFE_INTEGER : lotOrder.get(b.lotId)!;
    return la - lb || a.ordinal - b.ordinal || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  });

  const ctx: Omit<ProcurementCanonicalContext, "stats" | "version" | "digest" | "priceContext"> = {
    contractVersion: CANONICAL_CONTEXT_VERSION,
    organizationId: input.organizationId,
    processId: input.processId,
    process: { number: f("process.number") as CanonicalField<string>, object: f("process.object") as CanonicalField<string> },
    organization: { name: f("organization.name") as CanonicalField<string>, location: f("organization.location") as CanonicalField<string> },
    lots,
    demand: {
      requestingUnit: f("demand.requestingUnit") as CanonicalField<string>,
      responsibleParty: f("demand.responsibleParty") as CanonicalField<string>,
    },
    planning: {
      pcaAlignment: f("planning.pcaAlignment") as CanonicalField<string>,
      priority: f("planning.priority") as CanonicalField<string>,
      desiredDate: f("planning.desiredDate") as CanonicalField<string>,
    },
    items,
  };

  const missingQty = items.filter((i) => i.plannedQuantity.value === null).length;
  const missingPrice = items.filter((i) => i.priceContext.unitReferencePriceCents === null).length;
  const complete = items.length > 0 && missingQty === 0 && missingPrice === 0;
  const priceContext = {
    estimatedTotalCents: complete ? sumCents(items.map((i) => i.estimatedTotalCents as number)) : null,
    complete, itemsMissingPlannedQuantity: missingQty, itemsMissingReferencePrice: missingPrice,
  };

  const fields = allFields(ctx);
  const stats = {
    knownFields: fields.filter((x) => x.value !== null).length,
    unknownFields: fields.filter((x) => x.value === null && x.status !== "conflict").length,
    conflictCount: fields.filter((x) => x.status === "conflict").length,
  };
  // Parâmetros do TR e escopo do Edital não fazem parte do digest/versão do contexto de DFD (versionamento próprio).
  const version = input.assertions.reduce((m, a) => (isOutsideDfdContextVersion(a.path) ? m : Math.max(m, a.id)), 0);
  const digest = canonicalDigest(digestSnapshot(ctx, priceContext));
  return { ...ctx, priceContext, stats, version, digest };
}

function asNumberField(f: CanonicalField): CanonicalField<number> {
  if (f.value === null || typeof f.value === "number") return f as CanonicalField<number>;
  const n = Number(f.value);
  return Number.isFinite(n) ? { ...f, value: n } : { ...f, value: null, status: "unknown" };
}

function allFields(ctx: Pick<ProcurementCanonicalContext, "process" | "organization" | "demand" | "planning" | "items">): CanonicalField[] {
  return [
    ctx.process.number, ctx.process.object, ctx.organization.name, ctx.organization.location,
    ctx.demand.requestingUnit, ctx.demand.responsibleParty,
    ctx.planning.pcaAlignment, ctx.planning.priority, ctx.planning.desiredDate,
    ...ctx.items.flatMap((i) => [i.description, i.unit, i.plannedQuantity]),
  ];
}

function fieldSnap(f: CanonicalField): CanonicalValue {
  return {
    v: f.value, s: f.status, src: f.source ? `${f.source.type}:${f.source.id}:${f.source.version}` : null,
    c: f.conflict ? f.conflict.map((c) => `${c.source.type}:${c.source.id}:${factValueHash(c.value)}`).sort() : null,
  };
}

/** Snapshot canônico do digest — FATOS (valor + origem + estado), sem timestamps/atores/ordem de leitura. */
function digestSnapshot(
  ctx: Pick<ProcurementCanonicalContext, "contractVersion" | "organizationId" | "processId" | "process" | "organization" | "lots" | "demand" | "planning" | "items">,
  price: ProcurementCanonicalContext["priceContext"],
): CanonicalValue {
  return {
    v: ctx.contractVersion, o: ctx.organizationId, p: ctx.processId,
    process: { number: fieldSnap(ctx.process.number), object: fieldSnap(ctx.process.object) },
    org: { name: fieldSnap(ctx.organization.name), loc: fieldSnap(ctx.organization.location) },
    demand: { unit: fieldSnap(ctx.demand.requestingUnit), resp: fieldSnap(ctx.demand.responsibleParty) },
    planning: { pca: fieldSnap(ctx.planning.pcaAlignment), prio: fieldSnap(ctx.planning.priority), date: fieldSnap(ctx.planning.desiredDate) },
    lots: ctx.lots.map((l) => ({ id: l.id, c: l.code, n: l.name })),
    items: ctx.items.map((i) => ({
      k: i.key, l: i.lotId, d: fieldSnap(i.description), u: fieldSnap(i.unit), q: fieldSnap(i.plannedQuantity),
      ref: i.priceContext.unitReferencePriceCents, amb: i.priceContext.priceAmbiguous,
      ...(i.priceContext.priceBlockedReason ? { blk: i.priceContext.priceBlockedReason } : {}),
      ...(i.priceContext.demonstrative ? { dem: 1 } : {}),
      sq: i.priceContext.sourceQuantities, n: i.priceContext.evidenceCount,
    })),
    total: price.estimatedTotalCents,
  };
}
