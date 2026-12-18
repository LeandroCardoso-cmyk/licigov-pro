/**
 * DOC-MODELS §5 — apresentação do plano de adoção (configuração assistida). Puro e testável: rótulos, seleção sugerida e mapeamento do
 * escopo declarado do pacote para a leitura de lacunas do Perfil de Licitações. A seleção é sempre da pessoa; nada é criado aqui.
 */
export type AdoptionState = "NOT_ADOPTED" | "ADOPTED_CURRENT" | "UPDATE_AVAILABLE";
export type AdoptionAction = "DERIVE" | "NONE" | "DERIVE_UPDATE_DRAFT" | "REVIEW_UPDATE";
export type RecommendationLevel = "RECOMMENDED" | "POSSIBLE" | "NO_SIGNAL";

export interface AdoptionPlanItemView {
  readonly package: { readonly modelKey: string; readonly displayName: string; readonly documentKind: string; readonly version: string; readonly declaredScope: Readonly<Record<string, string>>; readonly legalReviewStatus: string };
  readonly state: AdoptionState;
  readonly action: AdoptionAction;
  readonly adopted: readonly { readonly identityId: string; readonly slug: string; readonly adoptedVersion: string | null; readonly customization: string; readonly activelyBound: boolean }[];
  readonly notes: readonly string[];
  readonly recommendation?: { readonly level: RecommendationLevel; readonly evidence: string };
}

export const ADOPTION_STATE_LABEL: Record<AdoptionState, string> = {
  NOT_ADOPTED: "Não adotado",
  ADOPTED_CURRENT: "Adotado (versão vigente)",
  UPDATE_AVAILABLE: "Atualização disponível",
};
export const RECOMMENDATION_LABEL: Record<RecommendationLevel, string> = {
  RECOMMENDED: "Recomendado pelo uso do órgão",
  POSSIBLE: "Possivelmente útil",
  NO_SIGNAL: "Sem sinal de uso",
};

/** Ações executáveis EM LOTE: adoção nova e atualização sem customização. Atualização com customização pede a prévia individual. */
export const batchable = (i: AdoptionPlanItemView): boolean => i.action === "DERIVE" || i.action === "DERIVE_UPDATE_DRAFT";

/**
 * P1-MO-01 — seleção EFETIVA: só as chaves ainda elegíveis para o lote no plano ATUAL (ordem e escolhas manuais válidas preservadas).
 * Depois de uma adoção o plano muda e o item deixa de ser `batchable`; a chave residual não pode mais alimentar contagem nem ações.
 */
export function effectiveSelection(selected: readonly string[], items: readonly AdoptionPlanItemView[]): string[] {
  const eligible = new Set(items.filter(batchable).map((i) => i.package.modelKey));
  return selected.filter((k, idx) => eligible.has(k) && selected.indexOf(k) === idx);
}

/** Seleção SUGERIDA (a pessoa confirma): recomendados ainda não adotados e atualizações sem customização. */
export function suggestedSelection(items: readonly AdoptionPlanItemView[]): string[] {
  return items.filter((i) => (i.action === "DERIVE" && i.recommendation?.level === "RECOMMENDED") || i.action === "DERIVE_UPDATE_DRAFT").map((i) => i.package.modelKey);
}

const FORM: Record<string, "eletronico" | "presencial"> = { eletronica: "eletronico", eletronico: "eletronico", presencial: "presencial" };
const MODALITIES = ["pregao", "concorrencia", "leilao", "concurso", "chamada_publica", "credenciamento", "registro_de_precos"] as const;
const PLATFORMS = ["compras_gov", "bll", "licitanet", "portal_proprio", "outra"] as const;

/** Parâmetros da leitura de lacunas do Perfil de Licitações para o escopo do pacote (só Edital tem perfil; valor desconhecido ⇒ omitido). */
export function profileParamsFor(item: AdoptionPlanItemView): { modality?: (typeof MODALITIES)[number]; form?: "eletronico" | "presencial"; platform?: (typeof PLATFORMS)[number] } | null {
  if (item.package.documentKind !== "edital") return null;
  const s = item.package.declaredScope;
  const out: { modality?: (typeof MODALITIES)[number]; form?: "eletronico" | "presencial"; platform?: (typeof PLATFORMS)[number] } = {};
  if ((MODALITIES as readonly string[]).includes(s.modality)) out.modality = s.modality as (typeof MODALITIES)[number];
  if (FORM[s.form]) out.form = FORM[s.form];
  if ((PLATFORMS as readonly string[]).includes(s.platform)) out.platform = s.platform as (typeof PLATFORMS)[number];
  return out;
}

export type BatchOutcome = { readonly modelKey: string; readonly status: string; readonly message?: string; readonly code?: string };
export function batchOutcomeLabel(r: BatchOutcome): string {
  switch (r.status) {
    case "DERIVED": return "Rascunho criado";
    case "REPLAYED": return "Já preparado (nada duplicado)";
    case "UPDATE_PREPARED": return "Rascunho de atualização criado";
    case "UPDATE_REPLAYED": return "Atualização já preparada (nada duplicado)";
    case "ALREADY_CURRENT": return "Já na versão vigente";
    default: return r.code === "MERGE_CONFLICT_UNRESOLVED" ? `Conflitos a decidir: ${r.message ?? ""}` : `Não preparado: ${r.message ?? "falha"}`;
  }
}
