/**
 * OPERATIONAL-READINESS-02 (Frente A · HF-VIS-01) — coerência das DECISÕES DE SELEÇÃO entre o TR e o Edital composto por modelo.
 *
 * Origem demonstrada do achado: nos editais institucionais (BLL 1.0.1 e demais), os itens 1.4 e 20.2 são TEXTO FIXO dentro de um
 * `choice` sobre `decisao.formaJulgamento`. Essa variável é DERIVADA da estrutura canônica dos Itens (`certameAuthority.deriveFormaJulgamento`
 * — nenhum item em lote ⇒ "item"), enquanto o TR (COGNITIVE-DOCUMENT-FIDELITY-01) trata a mesma derivação como NÃO confirmação humana e
 * mantém a forma de adjudicação pendente. Ausência de lotes é estado padrão do cadastro, não decisão administrativa.
 *
 * Módulo PURO, no mesmo padrão de `budgetItemsCoherence` (verificação sobre os valores da recomposição, sem tocar no texto, na AST, no
 * hash semântico da revisão histórica nem no hash de composição):
 *  - `CONFLICT`: há forma de adjudicação CONFIRMADA (parâmetro do TR no catálogo do modelo) diferente da que o Edital renderiza — pendência
 *    vinculante (revisão + hook de emissão recusam). LATENTE hoje: nenhum catálogo de Edital declara `*.formaAdjudicacao`; passa a ser
 *    alcançável quando um ponto de confirmação existir (OWN-03/JUR-06 na matriz OPERATIONAL-READINESS-02) — coberto por teste;
 *  - `PRESUMED`: o Edital renderiza item/lote só pela estrutura dos Itens e o modelo não oferece ponto de confirmação — AVISO visível na
 *    revisão (não bloqueia: bloquear sem ponto de entrada tornaria a emissão impossível; a decisão sobre a autoridade é do Owner/jurídico);
 *  - `COHERENT` / `NOT_APPLICABLE`: nada a sinalizar.
 * Nada aqui decide, confirma ou reescreve decisão administrativa.
 */

export const FORMA_JULGAMENTO_VARIABLE = "decisao.formaJulgamento";
export const CRITERIO_JULGAMENTO_VARIABLE = "julgamento.criterioJulgamento";
/** Parâmetro do TR que confirma a forma de adjudicação (presente só nos catálogos que o oferecem, ex.: `tr-bens-servicos`). */
export const ADJUDICATION_PARAM_RE = /(^|\.)formaAdjudicacao$/;

export const SELECTION_ADJUDICATION_CONFLICT = "SELECTION_ADJUDICATION_CONFLICT";
export const SELECTION_ADJUDICATION_PRESUMED = "SELECTION_ADJUDICATION_PRESUMED";

export type EditalAdjudicationForm = "item" | "lote";

export type AdjudicationCoherence =
  | { readonly status: "NOT_APPLICABLE" }
  | { readonly status: "COHERENT"; readonly form: EditalAdjudicationForm }
  | { readonly status: "PRESUMED"; readonly form: EditalAdjudicationForm; readonly criterionConfirmed: boolean }
  | { readonly status: "CONFLICT"; readonly form: EditalAdjudicationForm; readonly confirmed: string };

/** "por item"/"item" ⇒ item; "por lote"/"lote"/"grupo" ⇒ lote; "global" (ou outro) ⇒ sem ramo correspondente no Edital (null). */
export function normalizeAdjudication(raw: unknown): EditalAdjudicationForm | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase().replace(/^por\s+/, "");
  if (s === "item" || s === "itens") return "item";
  if (s === "lote" || s === "lotes" || s === "grupo" || s === "grupos") return "lote";
  return null;
}

const isFilled = (v: unknown): boolean => (typeof v === "string" ? v.trim() !== "" : v !== undefined && v !== null);

export function assessAdjudicationCoherence(values: Readonly<Record<string, unknown>>, opts: { readonly presumed?: boolean } = {}): AdjudicationCoherence {
  const rendered = values[FORMA_JULGAMENTO_VARIABLE];
  if (rendered !== "item" && rendered !== "lote") return { status: "NOT_APPLICABLE" };
  const adjKey = Object.keys(values).find((k) => ADJUDICATION_PARAM_RE.test(k));
  const confirmedRaw = adjKey !== undefined ? values[adjKey] : undefined;
  if (isFilled(confirmedRaw)) {
    const confirmed = normalizeAdjudication(confirmedRaw);
    return confirmed === rendered
      ? { status: "COHERENT", form: rendered }
      : { status: "CONFLICT", form: rendered, confirmed: String(confirmedRaw).slice(0, 40) };
  }
  // MODEL-ENABLEMENT-FAST-01 (OWN-03): `decisao.formaJulgamento` só chega à composição quando a forma de adjudicação foi CONFIRMADA no ponto
  // único do processo e é coerente com os Itens (`editalContextReuse`, ALWAYS_DERIVED impede outro escritor). Sem confirmação, a variável fica
  // AUSENTE ⇒ lacuna da minuta progressiva e recusa na emissão (DRAFT_GAP_PENDING_DECISION / MISSING_REQUIRED) — mais forte que o aviso.
  // `PRESUMED` só é produzido quando o chamador declara explicitamente a origem como presumida (compatibilidade; não ocorre no fluxo atual).
  return opts.presumed
    ? { status: "PRESUMED", form: rendered, criterionConfirmed: isFilled(values[CRITERIO_JULGAMENTO_VARIABLE]) }
    : { status: "COHERENT", form: rendered };
}

/** Pendência/aviso SEM valores sensíveis (só a forma renderizada e a confirmada). */
export function adjudicationCoherenceIssue(c: AdjudicationCoherence): { code: string; path: string; message: string } | null {
  if (c.status === "CONFLICT") {
    return {
      code: SELECTION_ADJUDICATION_CONFLICT, path: FORMA_JULGAMENTO_VARIABLE,
      message: `O Edital adota disputa/adjudicação por ${c.form} (estrutura dos Itens), mas a forma de adjudicação confirmada no TR é "${c.confirmed}". Ajuste a estrutura dos Itens ou a decisão do TR e recomponha antes de emitir.`,
    };
  }
  if (c.status === "PRESUMED") {
    return {
      code: SELECTION_ADJUDICATION_PRESUMED, path: FORMA_JULGAMENTO_VARIABLE,
      message: `O texto do modelo afirma disputa, julgamento e adjudicação por ${c.form} apenas a partir da estrutura dos Itens cadastrados${c.form === "item" ? " (nenhum item agrupado em lote)" : ""}; a forma de adjudicação não consta como decisão confirmada nas fontes deste modelo (o TR a trata como decisão pendente)${c.criterionConfirmed ? "" : ", assim como o critério de julgamento"}. Confira a estrutura dos Itens com a decisão da Administração antes de emitir.`,
    };
  }
  return null;
}
