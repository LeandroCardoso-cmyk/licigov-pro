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
 * DOC-QUAL-01 — rótulo de APRESENTAÇÃO do valor gravado no campo de regime: "por item/lote/global" é forma de adjudicação/disputa
 * e não é exibido como "regime". O valor gravado não muda (fato histórico preservado); só o rótulo corresponde ao que ele é.
 */
export function executionRegimeParameterLabel(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  if (!v) return null;
  return assessExecutionRegimeValue(v).kind === "adjudication_value"
    ? `adjudicação/disputa: ${v} (informada no campo de regime)`
    : `regime de execução: ${v}`;
}

/**
 * PROMPT 14 / 14.1 — natureza do objeto, só quando SUSTENTADA. Não há dado estruturado autoritativo da natureza no processo
 * (nem no workspace; a classificação confirmada dos itens guarda só o código), então a inferência é TEXTUAL e CONSERVADORA:
 *  1. considera só o NÚCLEO do objeto — a finalidade/destinatário ("para a Secretaria de Obras", "destinados à manutenção
 *     predial", "para servidores dos serviços urbanos") é descartada: a palavra "obra"/"serviço" ali não muda a natureza;
 *  2. "bens" exige núcleo iniciado por aquisição/compra/fornecimento SEM serviço associado ("com instalação", "e montagem");
 *  3. "servicos_obras" exige núcleo iniciado por serviço/obra (prestação de serviços, execução de obra, reforma, manutenção…);
 *  4. objeto misto (fornecimento com serviço associado) ou não reconhecido ⇒ "desconhecida" (nunca se presume).
 * Sem chamada de IA: a natureza jurídica é decisão humana; aqui só se evita afirmar o que o texto não sustenta.
 */
export type ObjectNature = "bens" | "servicos_obras" | "desconhecida";

const fold = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Núcleo do objeto: sem o prefixo "contratação de (empresa …) para" e sem a finalidade/destinatário. */
export function objectCore(object: string | null | undefined): string {
  let v = fold(object ?? "");
  // Registro de preços é procedimento, não objeto: "registro de preços para (a) futura e eventual aquisição de …".
  v = v.replace(/^(?:o\s+)?registro de precos\s+(?:(?:para|visando)\s+(?:a\s+)?)?(?:(?:futura|futuras|eventual|eventuais)\s+(?:e\s+)?){0,2}/, "");
  v = v.replace(/^(?:a\s+)?contratacao\s+de\s+(?:empresa|pessoa juridica|instituicao)(?:\s+especializada)?(?:\s+(?:para|em|na|no|visando)(?:\s+a)?)?\s+/, "");
  v = v.replace(/^(?:a\s+)?contratacao\s+de\s+/, "");
  const cut = /\s(?:para|destinad[oa]s?|a serem?|visando|com vistas|objetivando|em atendimento|atendendo|no ambito|que atendam?)\b/.exec(v);
  return (cut ? v.slice(0, cut.index) : v).replace(/[.;:,]+$/, "").trim();
}

const GOODS_HEAD = /^(?:aquisicao|aquisicoes|compra|compras|fornecimento)\b/;
const ASSOCIATED_SERVICE = /\b(?:com|e|incluindo|inclusive|mais)\s+(?:a\s+|o\s+|os\s+|as\s+)?(?:respectiv[oa]s?\s+)?(?:instalac(?:ao|oes)|montagem|prestacao|servicos?|manutencao|assistencia tecnica|implantacao|treinamento|capacitacao|mao de obra|suporte)\b/;
/**
 * PROMPT 14.1 (auditoria P1) — serviço associado expresso FORA do núcleo ("a serem instalados pela contratada", "com mão de
 * obra" depois da finalidade): procurado no texto INTEIRO. Errar aqui tem custo assimétrico — "bens" faz o Edital calar o
 * regime de execução —, então qualquer indício de execução pelo fornecedor torna o objeto "desconhecida".
 */
const PERFORMED_BY_SUPPLIER = /\b(?:instalad[oa]s?|montad[oa]s?|implantad[oa]s?|instalar|montar|implantar)\b/;
const SERVICE_HEAD = /^(?:prestacao de servicos?|servicos?\b|execucao de (?:obras?|servicos?)|obras?\b|reforma\b|construcao\b|ampliacao\b|pavimentacao\b|recuperacao\b|manutencao\b|capacitacao\b|treinamento\b|consultoria\b|assessoria\b|elaboracao de projetos?\b)/;

export function classifyObjectNature(object: string | null | undefined): ObjectNature {
  const core = objectCore(object);
  if (!core) return "desconhecida";
  if (GOODS_HEAD.test(core)) {
    const full = fold(object ?? "");
    return ASSOCIATED_SERVICE.test(full) || PERFORMED_BY_SUPPLIER.test(full) ? "desconhecida" : "bens";
  }
  if (SERVICE_HEAD.test(core)) return "servicos_obras";
  return "desconhecida";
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
 * PROMPT 14 / 14.1 — critérios de julgamento (art. 33, Lei 14.133/2021) por modalidade. Opções controladas; nenhuma é
 * pré-selecionada (a escolha é humana; a IA não presume critério). Pregão: menor preço ou maior desconto (art. 6º, XLI);
 * Concorrência: art. 6º, XXXVIII; Concurso: melhor técnica ou conteúdo artístico (art. 6º, XXXIX); Leilão: maior lance
 * (art. 6º, XL); Registro de preços: menor preço ou maior desconto (art. 82, V). Modalidade/procedimento SEM mapeamento
 * (chamada pública, credenciamento, modalidade não definida) ⇒ NENHUM critério é oferecido nem aceito como novo valor.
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
  registro_de_precos: ["menor preço", "maior desconto"],
};

/** Critérios admitidos para a modalidade; vazio quando a modalidade não tem critério mapeado (nunca "todos"). */
export function judgmentCriteriaForModality(modality: string | null | undefined): readonly JudgmentCriterion[] {
  return (modality && CRITERIA_BY_MODALITY[modality]) || [];
}

/** Normalização SEGURA para comparação (acentos, caixa, espaços, pontuação final) ⇒ critério canônico, ou null. Não reescreve o valor gravado. */
export function normalizeJudgmentCriterion(value: string | null | undefined): JudgmentCriterion | null {
  const v = fold(value ?? "").replace(/[.;:]+$/, "").trim();
  if (!v) return null;
  return JUDGMENT_CRITERIA.find((c) => fold(c) === v) ?? null;
}

export type JudgmentCriterionAssessment =
  | { readonly kind: "empty" }
  | { readonly kind: "valid"; readonly canonical: JudgmentCriterion }
  | { readonly kind: "incompatible"; readonly canonical: JudgmentCriterion }
  | { readonly kind: "unknown_value" }
  | { readonly kind: "modality_unmapped" };

/** Semântica ÚNICA (UI e servidor) do critério × modalidade. */
export function assessJudgmentCriterion(modality: string | null | undefined, value: string | null | undefined): JudgmentCriterionAssessment {
  if (!(value ?? "").trim()) return { kind: "empty" };
  const allowed = judgmentCriteriaForModality(modality);
  if (allowed.length === 0) return { kind: "modality_unmapped" };
  const canonical = normalizeJudgmentCriterion(value);
  if (!canonical) return { kind: "unknown_value" };
  return allowed.includes(canonical) ? { kind: "valid", canonical } : { kind: "incompatible", canonical };
}

/** Critério informado NÃO é válido para a modalidade (incompatível, desconhecido ou modalidade sem mapeamento)? */
export function isJudgmentCriterionIncompatible(modality: string | null | undefined, value: string | null | undefined): boolean {
  const a = assessJudgmentCriterion(modality, value);
  return a.kind !== "empty" && a.kind !== "valid";
}

export function judgmentCriterionRefusalMessage(modality: string | null | undefined, value: string, a: JudgmentCriterionAssessment): string {
  const allowed = judgmentCriteriaForModality(modality);
  const list = allowed.length ? ` Admitidos: ${allowed.join(", ")}.` : "";
  if (a.kind === "modality_unmapped") return `A modalidade "${modality ?? "não definida"}" não tem critério de julgamento mapeado; o critério "${value}" não pode ser registrado. Defina a modalidade adequada (Lei nº 14.133/2021, arts. 28 e 33).`;
  if (a.kind === "unknown_value") return `O critério de julgamento "${value}" não é um critério do art. 33 da Lei nº 14.133/2021.${list} A forma de adjudicação (por item, lote ou global) não é critério de julgamento.`;
  return `O critério de julgamento "${value}" não é compatível com a modalidade "${modality}" (Lei nº 14.133/2021, art. 6º, XXXVIII a XLI, e art. 33).${list}`;
}

/**
 * Houve NOVA submissão do critério? (valor novo, ou mesma grafia combinada com nova modalidade). Valor gravado e não
 * alterado é LEGADO: preservado e consultável — nunca recusado nem reescrito automaticamente.
 */
export function isNewJudgmentCriterionSubmission(p: {
  persisted: { modality: string | null; judgmentCriterion: string | null } | null;
  effective: { modality: string | null; judgmentCriterion: string | null };
}): boolean {
  const eff = (p.effective.judgmentCriterion ?? "").trim();
  if (!eff) return false;
  if (!p.persisted) return true;
  const sameValue = fold(p.persisted.judgmentCriterion ?? "") === fold(eff);
  return !sameValue || p.persisted.modality !== p.effective.modality;
}

/**
 * Opções do seletor: critérios da modalidade; o valor PERSISTIDO é preservado tal como gravado (sem trocar a grafia, o que
 * pareceria troca de parâmetro) — substitui a opção equivalente, ou é acrescentado (marcado como registrado) se for legado.
 */
export function judgmentCriterionOptions(modality: string | null | undefined, current: string | null | undefined): string[] {
  const cur = (current ?? "").trim();
  const base: string[] = [...judgmentCriteriaForModality(modality)];
  if (!cur) return base;
  const canonical = normalizeJudgmentCriterion(cur);
  const i = canonical ? base.findIndex((c) => c === canonical) : -1;
  if (i >= 0) { base[i] = current as string; return base; }
  return [...base, current as string];
}

/**
 * DOC-QUAL-01 — restrição LEGAL do modo de disputa conforme o critério de julgamento (Lei 14.133/2021, art. 56, §§ 1º e 2º).
 * Menor preço / maior desconto: vedado o modo FECHADO isolado. Técnica e preço: vedado o modo ABERTO. Demais: sem restrição aqui.
 * (O modelo institucional BLL já aplica a mesma vedação no enum `julgamento.modoDisputa`; isto cobre o caminho resumido.)
 */
export function disputeModeRestriction(criterion: JudgmentCriterion | null | undefined): string | null {
  if (criterion === "menor preço" || criterion === "maior desconto") {
    return "com critério de " + criterion + ", é vedada a utilização ISOLADA do modo fechado (art. 56, § 1º) — admitem-se o modo aberto ou a combinação aberto/fechado; não apresente o modo fechado isolado como alternativa.";
  }
  if (criterion === "técnica e preço") return "com critério de técnica e preço, é vedado o modo de disputa aberto (art. 56, § 2º).";
  return null;
}
