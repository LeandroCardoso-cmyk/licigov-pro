/**
 * OPERATIONAL-CLOSURE-01 (Frente A) — NATUREZA DO OBJETO como dimensão de escopo do binding (coexistência dos modelos de contrato).
 *
 * Fonte AUTORITATIVA: o campo governado `processo.naturezaObjeto` (decisão humana registrada no ledger do processo; enum de 8 valores
 * do catálogo). Este módulo só TRADUZ esse valor para a dimensão de escopo — nunca infere natureza do objeto, do texto ou da IA.
 * Sem valor confirmado (ausente, fora do enum) ⇒ `undefined` ⇒ a geração falha fechada (nenhuma escolha arbitrária de modelo).
 *
 * Agrupamento (o mesmo dos 3 modelos de contrato do acervo):
 *  - bens               ← bem comum, bem especial
 *  - servicos           ← serviço comum, serviço comum de natureza continuada, serviço especial
 *  - obras-engenharia   ← serviço comum de engenharia, serviço especial de engenharia, obra
 */
export const OBJECT_NATURE_SCOPES = ["bens", "servicos", "obras-engenharia"] as const;
export type ObjectNatureScope = (typeof OBJECT_NATURE_SCOPES)[number];

/** Valores do enum governado `processo.naturezaObjeto` (catálogos v2) → dimensão `nature` do escopo. */
export const NATUREZA_OBJETO_TO_SCOPE: Readonly<Record<string, ObjectNatureScope>> = Object.freeze({
  "bem comum": "bens",
  "bem especial": "bens",
  "serviço comum": "servicos",
  "serviço comum de natureza continuada": "servicos",
  "serviço especial": "servicos",
  "serviço comum de engenharia": "obras-engenharia",
  "serviço especial de engenharia": "obras-engenharia",
  "obra": "obras-engenharia",
});

/** Tradução EXATA (sem normalização aproximada): valor fora do enum ⇒ `undefined` (não confirmado). */
export function natureScopeOf(naturezaObjeto: unknown): ObjectNatureScope | undefined {
  return typeof naturezaObjeto === "string" && Object.prototype.hasOwnProperty.call(NATUREZA_OBJETO_TO_SCOPE, naturezaObjeto)
    ? NATUREZA_OBJETO_TO_SCOPE[naturezaObjeto]
    : undefined;
}

export const OBJECT_NATURE_NOT_CONFIRMED = "OBJECT_NATURE_NOT_CONFIRMED";
export const OBJECT_NATURE_MISMATCH = "OBJECT_NATURE_MISMATCH";

export type NatureScopeDecision =
  | { readonly status: "NOT_APPLICABLE" }                                   // nenhum vínculo do tipo usa a dimensão: escopo inalterado
  | { readonly status: "DERIVED"; readonly nature: ObjectNatureScope }
  | { readonly status: "NOT_CONFIRMED" }                                    // vínculos por natureza existem e o processo não a tem confirmada
  | { readonly status: "MISMATCH"; readonly requested: string; readonly derived: ObjectNatureScope };

/**
 * Decide a natureza do escopo de GERAÇÃO. Pura.
 *  - Se nenhum vínculo ativo do tipo declara natureza, a dimensão não se aplica (comportamento anterior preservado — legado intacto).
 *  - Caso contrário, a natureza vem SÓ do campo governado; a informada pelo cliente, se houver, tem de coincidir (nunca prevalece).
 */
export function decideNatureScope(bindingsUseNature: boolean, governedNaturezaObjeto: unknown, requested: string | undefined): NatureScopeDecision {
  if (!bindingsUseNature) return { status: "NOT_APPLICABLE" };
  const derived = natureScopeOf(governedNaturezaObjeto);
  if (!derived) return { status: "NOT_CONFIRMED" };
  if (requested !== undefined && requested !== derived) return { status: "MISMATCH", requested, derived };
  return { status: "DERIVED", nature: derived };
}
