/**
 * PROMPT 11 / GOV-006 — semântica compartilhada (cliente e servidor) dos parâmetros do Edital.
 */
/**
 * Semântica dos parâmetros do Edital: "regime de execução" (art. 46) aplica-se a obras e serviços; para fornecimento de
 * bens o campo NÃO se aplica. Valores que descrevem adjudicação ("por item", "por lote", "global") não são regime de execução.
 */
export type ExecutionRegimeAssessment =
  | { kind: "empty" }
  | { kind: "adjudication_value"; message: string }
  | { kind: "ok" };

export function assessExecutionRegimeValue(value: string | null | undefined): ExecutionRegimeAssessment {
  const v = (value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!v) return { kind: "empty" };
  if (/^(?:por )?(?:item|itens|lote|lotes|global|grupo|preco global por lote)$/.test(v) || /\bpor (?:item|lote)\b/.test(v) && !/empreitada|tarefa|contratacao integrada|semi-integrada|fornecimento e prestacao/.test(v)) {
    return {
      kind: "adjudication_value",
      message: "\"Por item/lote/global\" é forma de adjudicação/disputa, não regime de execução (art. 46 — empreitada por preço unitário/global, " +
        "empreitada integral, tarefa, contratação integrada/semi-integrada, fornecimento e prestação de serviço associado). Para fornecimento de bens, o regime de execução normalmente não se aplica.",
    };
  }
  return { kind: "ok" };
}

/**
 * PROMPT 14 / EDT (regime de execução) — natureza do objeto, só quando SUSTENTADA pelo texto. "bens" exige termo de
 * aquisição/fornecimento de bens SEM menção a serviço/obra; "servicos_obras" exige menção a serviço/obra; o resto é
 * "desconhecida" (nunca se presume).
 */
export type ObjectNature = "bens" | "servicos_obras" | "desconhecida";

export function classifyObjectNature(object: string | null | undefined): ObjectNature {
  const v = (object ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (!v.trim()) return "desconhecida";
  const service = /\bservicos?\b|\bprestacao\b|\bobras?\b|\breforma\b|\bmanutencao\b|\bconstrucao\b|\bengenharia\b|\bcapacitacao\b|\btreinamento\b|\bconsultoria\b|\blocacao\b|\binstalacao\b/.test(v);
  const goods = /\baquisicao\b|\bfornecimento\b|\bcompra\b|\bmateria(?:l|is)\b|\bequipamentos?\b|\bgeneros?\b|\bmobiliario\b/.test(v);
  if (service) return "servicos_obras";
  return goods ? "bens" : "desconhecida";
}

/**
 * Estado do regime de execução (art. 46): definido · aplicável e pendente · não aplicável (fornecimento de bens, pela
 * natureza do objeto) · aplicabilidade desconhecida. Só "pending" é pendência; "not_applicable" nunca vira [REVISAR].
 */
export type ExecutionRegimeState = "defined" | "pending" | "not_applicable" | "unknown";

export function executionRegimeState(p: { value: string | null | undefined; object: string | null | undefined }): ExecutionRegimeState {
  if (assessExecutionRegimeValue(p.value).kind === "ok") return "defined";
  const nature = classifyObjectNature(p.object);
  return nature === "bens" ? "not_applicable" : nature === "servicos_obras" ? "pending" : "unknown";
}

/**
 * PROMPT 14 / EDT — critérios de julgamento (art. 33, Lei 14.133/2021) COMPATÍVEIS com a modalidade. Opções
 * controladas: nenhuma é pré-selecionada (a escolha é humana). Pregão: menor preço ou maior desconto (art. 6º, XLI);
 * Concorrência: art. 6º, XXXVIII; Concurso: melhor técnica ou conteúdo artístico (art. 6º, XXXIX); Leilão: maior lance
 * (art. 6º, XL). Modalidade sem lista própria (ex.: SRP como procedimento auxiliar) ⇒ todos os critérios do art. 33.
 */
export const JUDGMENT_CRITERIA = [
  "menor preço", "maior desconto", "melhor técnica ou conteúdo artístico", "técnica e preço", "maior lance", "maior retorno econômico",
] as const;
export type JudgmentCriterion = (typeof JUDGMENT_CRITERIA)[number];

const CRITERIA_BY_MODALITY: Readonly<Record<string, readonly JudgmentCriterion[]>> = {
  pregao: ["menor preço", "maior desconto"],
  concorrencia: ["menor preço", "maior desconto", "melhor técnica ou conteúdo artístico", "técnica e preço", "maior retorno econômico"],
  concurso: ["melhor técnica ou conteúdo artístico"],
  leilao: ["maior lance"],
};

export function judgmentCriteriaForModality(modality: string | null | undefined): readonly JudgmentCriterion[] {
  return (modality && CRITERIA_BY_MODALITY[modality]) || JUDGMENT_CRITERIA;
}

/** Critério informado é incompatível com a modalidade? (valor livre legado fora da lista não é "incompatível"). */
export function isJudgmentCriterionIncompatible(modality: string | null | undefined, value: string | null | undefined): boolean {
  const v = (value ?? "").trim().toLowerCase();
  if (!v) return false;
  const known = (JUDGMENT_CRITERIA as readonly string[]).includes(v);
  return known && !(judgmentCriteriaForModality(modality) as readonly string[]).includes(v);
}

/**
 * Opções do seletor: critérios da modalidade; o valor PERSISTIDO é preservado tal como gravado (sem trocar a grafia, o que
 * pareceria troca de parâmetro) — substitui a opção equivalente sem diferenciar maiúsculas, ou é acrescentado se for livre.
 */
export function judgmentCriterionOptions(modality: string | null | undefined, current: string | null | undefined): string[] {
  const cur = (current ?? "").trim();
  const base: string[] = [...judgmentCriteriaForModality(modality)];
  if (!cur) return base;
  const i = base.findIndex((c) => c === cur.toLowerCase());
  if (i >= 0) { base[i] = current as string; return base; }
  return [...base, current as string];
}
