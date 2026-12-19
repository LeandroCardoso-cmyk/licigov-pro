/**
 * MODEL-ENABLEMENT-FAST-01 (OWN-03 · HF-VIS-01) — FORMA DE ADJUDICAÇÃO como decisão humana ÚNICA do processo. Puro (sem I/O).
 *
 * Autoridade (deliberação OWN-03 do Owner):
 *  - a estrutura dos Itens/lotes é FATO e pode fundamentar uma SUGESTÃO (`suggestAdjudicationForm`), nunca a decisão;
 *  - a decisão vive num ponto único: o fato `selection.adjudicationForm` do Contexto Canônico (fonte `user`, ator humano, append-only,
 *    CAS por hash do valor visto) — o MESMO ledger já lido por TR e Edital, independente do catálogo do modelo vinculado (funciona com a
 *    BLL 1.0.1, que não tem parâmetro de adjudicação);
 *  - ETP, TR e Edital REUTILIZAM essa decisão; o critério de julgamento (`julgamento.criterioJulgamento`, configuração do certame) é
 *    decisão DISTINTA e não é tocado aqui;
 *  - sem confirmação ⇒ pendente (minuta progressiva com lacuna; emissão recusada); cadastro de itens, registro legado ou texto da IA
 *    nunca viram confirmação.
 */
import { resolveField, type FactAssertion } from "./canonicalProcurementContext";
import { deriveFormaJulgamento, type ItemStructure } from "./institutionalTemplates/certameAuthority";
import { canonicalAdjudication, type TrSelectionDecisions } from "./authoring/selectionDecisions";

export const ADJUDICATION_FORM_PATH = "selection.adjudicationForm" as const;
export const ADJUDICATION_FORMS = ["item", "lote", "global"] as const;
export type AdjudicationForm = (typeof ADJUDICATION_FORMS)[number];

export const ADJUDICATION_FORM_LABEL: Readonly<Record<AdjudicationForm, string>> = Object.freeze({ item: "por item", lote: "por lote (grupo)", global: "global (menor preço global)" });

export function isAdjudicationForm(v: unknown): v is AdjudicationForm {
  return typeof v === "string" && (ADJUDICATION_FORMS as readonly string[]).includes(v);
}

export interface AdjudicationFormSelection {
  /** Forma CONFIRMADA por pessoa; `null` ⇒ pendente (ou registro fora do contrato — nunca presumido). */
  readonly form: AdjudicationForm | null;
  /** Hash do valor vigente (CAS); `null` quando nada foi registrado. */
  readonly valueHash: string | null;
  readonly actorUserId: number | null;
  readonly updatedAt: string | null;
  /** Afirmações divergentes de mesma autoridade: nada é escolhido. */
  readonly conflict: boolean;
}

export function adjudicationFormSelection(facts: readonly FactAssertion[]): AdjudicationFormSelection {
  const f = resolveField(ADJUDICATION_FORM_PATH, facts);
  if (f.status === "conflict") return { form: null, valueHash: null, actorUserId: null, updatedAt: null, conflict: true };
  // Só uma afirmação CONFIRMADA por ator humano conta (registro sem ator — legado/sistema — não é confirmação retroativa).
  const confirmed = f.status === "confirmed" && isAdjudicationForm(f.value) && typeof f.actorUserId === "number" && f.actorUserId > 0;
  return { form: confirmed ? (f.value as AdjudicationForm) : null, valueHash: f.valueHash ?? null, actorUserId: f.actorUserId ?? null, updatedAt: f.updatedAt ?? null, conflict: false };
}

/** Sugestão FACTUAL a partir da estrutura dos Itens (nunca gravada como decisão). */
export function suggestAdjudicationForm(items: readonly ItemStructure[] | null): { readonly form: "item" | "lote" | null; readonly reason: string } {
  if (!items) return { form: null, reason: "estrutura dos Itens indisponível" };
  const d = deriveFormaJulgamento(items);
  if (d.state === "OK") return { form: d.value, reason: d.value === "lote" ? "todos os itens estão agrupados em lotes" : "nenhum item está agrupado em lote" };
  return { form: null, reason: d.state === "EMPTY" ? "o processo ainda não tem Itens da contratação" : d.reason };
}

export type AdjudicationEditalResolution =
  | { readonly state: "CONFIRMED"; readonly value: "item" | "lote" }
  | { readonly state: "PENDING"; readonly reason: string }
  | { readonly state: "UNSUPPORTED"; readonly reason: string }
  | { readonly state: "CONFLICT"; readonly reason: string };

/**
 * O que o Edital (ramo item × lote) pode usar: a decisão CONFIRMADA, coerente com a estrutura dos Itens. Divergência entre decisão e
 * estrutura (ex.: "por lote" com itens sem lote) ⇒ CONFLICT explícito (nada escolhido); "global" não tem ramo nos modelos atuais ⇒
 * UNSUPPORTED (pendência, nunca encaixada em item/lote).
 */
export function resolveAdjudicationForEdital(sel: AdjudicationFormSelection, items: readonly ItemStructure[] | null): AdjudicationEditalResolution {
  const hint = (): string => { const s = suggestAdjudicationForm(items); return s.form ? ` Sugestão pela estrutura atual dos Itens: ${ADJUDICATION_FORM_LABEL[s.form]} (${s.reason}) — a sugestão não é decisão.` : ""; };
  if (sel.conflict) return { state: "CONFLICT", reason: "registros divergentes da forma de adjudicação; confirme novamente em Itens da contratação" };
  if (!sel.form) return { state: "PENDING", reason: `forma de adjudicação ainda não confirmada por pessoa (Itens da contratação).${hint()}` };
  if (sel.form === "global") return { state: "UNSUPPORTED", reason: "forma de adjudicação confirmada como GLOBAL: o modelo deste Edital só tem redação por item ou por lote (o texto não é adaptado por presunção)" };
  const d = items ? deriveFormaJulgamento(items) : null;
  if (!d || d.state !== "OK") return { state: "CONFLICT", reason: `forma de adjudicação confirmada (${ADJUDICATION_FORM_LABEL[sel.form]}), mas a estrutura dos Itens ${!d ? "está indisponível" : d.state === "EMPTY" ? "está vazia" : "é mista"}; ajuste os Itens` };
  if (d.value !== sel.form) return { state: "CONFLICT", reason: `forma de adjudicação confirmada ${ADJUDICATION_FORM_LABEL[sel.form]}, mas os Itens estão estruturados ${d.value === "lote" ? "em lotes" : "sem lotes"}; ajuste os Itens ou a decisão` };
  return { state: "CONFIRMED", value: sel.form };
}

/** Rótulo da decisão de seleção usada na autoria (TR/ETP): o mesmo vocabulário do catálogo do TR. */
export const ADJUDICATION_DECISION_TEXT: Readonly<Record<AdjudicationForm, string>> = Object.freeze({ item: "por item", lote: "por lote", global: "global" });


/**
 * Decisões de seleção da AUTORIA (TR/ETP) com a forma de adjudicação vinda do ponto único. Compatibilidade: o parâmetro `tr.formaAdjudicacao`
 * (só nos catálogos que o têm) continua valendo quando não há decisão do processo; se ambos existirem e divergirem ⇒ CONFLITO (nada escolhido).
 * O critério de julgamento não é tocado.
 */
export function applyProcessAdjudication(d: TrSelectionDecisions, sel: AdjudicationFormSelection): TrSelectionDecisions {
  if (sel.conflict) return { ...d, adjudication: { status: "conflict", reason: "registros divergentes da forma de adjudicação do processo" } };
  if (!sel.form) return d;
  if (d.adjudication.status === "confirmed" && canonicalAdjudication(d.adjudication.value) !== sel.form) {
    return { ...d, adjudication: { status: "conflict", reason: `a decisão do processo (${ADJUDICATION_DECISION_TEXT[sel.form]}) diverge do parâmetro do TR (${d.adjudication.value})` } };
  }
  return { ...d, adjudication: { status: "confirmed", value: ADJUDICATION_DECISION_TEXT[sel.form], origin: "decisão do processo — forma de adjudicação confirmada por pessoa" } };
}
