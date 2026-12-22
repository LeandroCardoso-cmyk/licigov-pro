/**
 * COGNITIVE-DOCUMENT-FIDELITY-01 (HF-R04-02) — autoridade das DECISÕES DE SELEÇÃO na autoria do TR.
 *
 * Na R04 o TR afirmou "Seleção do fornecedor com base no critério de menor preço por item" enquanto o critério de julgamento
 * e a forma de adjudicação seguiam PENDENTES no ETP e no Edital: a autoria do TR não recebia o estado dessas decisões (nem
 * confirmado, nem pendente) e nada conferia a prosa produzida. Módulo PURO (sem I/O):
 *  - estado estruturado de cada decisão (confirmada × pendente × em conflito), com a ORIGEM do valor confirmado;
 *  - linhas de prompt derivadas desse estado (confirmada ⇒ usar literalmente; pendente ⇒ não afirmar);
 *  - guarda determinística, por sentença, que MARCA (não substitui) afirmação de critério/forma não confirmados ou divergentes
 *    do valor confirmado — no mesmo padrão de `flagUnverifiedAmounts`. Recomendação/condição explícita não é afirmação.
 * Distingue critério de julgamento (art. 33 da Lei 14.133/2021) de forma de adjudicação (item × lote × global). A IA pode
 * recomendar; a definição é do ator competente — nada aqui decide ou confirma.
 */
import { createHash } from "crypto";

export type SelectionDecisionState =
  | { readonly status: "confirmed"; readonly value: string; readonly origin: string }
  | { readonly status: "pending"; readonly reason: string }
  | { readonly status: "conflict"; readonly reason: string };

export interface TrSelectionDecisions {
  readonly judgmentCriterion: SelectionDecisionState;
  readonly adjudication: SelectionDecisionState;
}

/** Padrão seguro: sem prova de confirmação, a decisão é PENDENTE (nunca presumida). */
export const PENDING_SELECTION_DECISIONS: TrSelectionDecisions = {
  judgmentCriterion: { status: "pending", reason: "critério de julgamento não confirmado no processo" },
  adjudication: { status: "pending", reason: "forma de adjudicação não confirmada no processo" },
};

const fold = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/_/g, " ").toLowerCase().replace(/\s+/g, " ").trim();

/** Critérios de julgamento (art. 33) — forma canônica sem acento. */
const CRITERIA = ["menor preco", "maior desconto", "melhor tecnica", "tecnica e preco", "maior lance", "maior retorno economico"] as const;
const CRITERION_RE = /\b(menor preco|maior desconto|melhor tecnica(?: ou conteudo artistico)?|tecnica e preco|maior lance|maior retorno economico)\b/g;
/** A sentença trata de SELEÇÃO/JULGAMENTO (evita confundir com "menor preço cotado" da pesquisa de preços). */
// Auditoria: "classificad/classificação" saiu (cotações classificadas, classificação CATMAT); entram contratação/disputa/proposta vencedora.
const SELECTION_CONTEXT_RE = /criterio|julgament|julgad|selecao d[oa]s? (?:fornecedor|proposta|licitante)|selecionad|vencedor|vencera|adjudica|disputa|sera contratad|contratada a proposta|proposta de (?:menor|maior)/;
const ADJUDICATION_VALUE_RE = /\b(por item|por itens|por lote|por lotes|por grupo|global)\b/g;
// "valor global … adjudicado" não é forma de adjudicação: o sentido reverso só vale para "por item/lote/grupo".
const ADJUDICATION_CLAIM_RE = /adjudica[^.;]{0,80}\b(?:por item|por itens|por lote|por lotes|por grupo|global)\b|\b(?:por item|por itens|por lote|por lotes|por grupo)\b[^.;]{0,40}adjudica|\b(?:menor preco|maior desconto)\s+(?:por item|por itens|por lote|por lotes|por grupo|global)\b/;
/** Recomendação/condição EXPLÍCITA (a IA pode recomendar, distinguindo da definição administrativa). */
// Auditoria P1: só marcadores que qualificam a PRÓPRIA decisão ("eventual empate", "no caso de empate" não desligam a guarda).
const CONDITIONAL_RE = /\b(?:a definir|a ser (?:definid|confirmad|decidid|avaliad)|a confirmar|(?:caso|se) (?:seja |for )?adotad|recomenda-se|recomendamos|sugere-se|sugerimos|podera ser adotad|poderao ser adotad|pendente de (?:decisao|definicao|confirmacao)|depende(?:ra)? de (?:decisao|definicao|confirmacao)|condicionad[oa] a (?:decisao|definicao|confirmacao)|nao confirmad)/;

export function canonicalCriterion(v: string): string | null {
  const f = fold(v);
  return CRITERIA.find((c) => f === c || f.startsWith(`${c} `)) ?? null;
}
export function canonicalAdjudication(v: string): "item" | "lote" | "global" | null {
  const f = fold(v);
  if (/^(por )?(item|itens)$/.test(f)) return "item";
  if (/^(por )?(lote|lotes|grupo)$/.test(f)) return "lote";
  if (/^global$|^menor preco global$/.test(f)) return "global";
  return null;
}

const describe = (label: string, d: SelectionDecisionState): string =>
  d.status === "confirmed" ? `- ${label}: ${d.value} — CONFIRMADO (${d.origin}). Use LITERALMENTE; não o altere nem o contradiga.`
    : d.status === "conflict" ? `- ${label}: registro em CONFLITO (${d.reason}). NÃO use valor; escreva '[REVISAR: decisão necessária — ${label.toLowerCase()}]'.`
      : `- ${label}: PENDENTE (${d.reason}). NÃO o apresente como decidido; onde for necessário, escreva '[REVISAR: decisão necessária — ${label.toLowerCase()}]'.`;

/** Linhas do prompt do TR (derivadas do estado estruturado — não de uma frase genérica). */
export function selectionDecisionsPrompt(d: TrSelectionDecisions): string[] {
  return [
    "",
    "=== DECISÕES DE SELEÇÃO DO FORNECEDOR (estado registrado no processo) ===",
    describe("Critério de julgamento", d.judgmentCriterion),
    describe("Forma de adjudicação", d.adjudication),
    "Critério de julgamento (menor preço, maior desconto…) e forma de adjudicação (por item, por lote, global) são decisões DISTINTAS e cabem à " +
      "autoridade competente. Você pode RECOMENDAR alternativas apenas de forma explicitamente condicional (ex.: 'recomenda-se avaliar…, a ser " +
      "definido pela autoridade competente'), nunca como decisão tomada.",
  ];
}

/** Só entra no payloadHash quando há decisão confirmada/em conflito (processos sem decisão mantêm o hash anterior). */
export function selectionDecisionsDigest(d: TrSelectionDecisions): string | null {
  if (d.judgmentCriterion.status === "pending" && d.adjudication.status === "pending") return null;
  const part = (s: SelectionDecisionState) => (s.status === "confirmed" ? `c:${fold(s.value)}` : s.status);
  return createHash("sha256").update(`sel:${part(d.judgmentCriterion)}|${part(d.adjudication)}`).digest("hex").slice(0, 32);
}

/** Mesma segmentação por sentença usada na conferência de citações ("art. 33" não quebra a sentença). */
const SENTENCE_SPLIT = /(?<=[;!?])\s+|(?<=[\p{L}\d)\]]\.)\s+(?=\p{Lu})|\n+/u;

/**
 * Guarda determinística: cada sentença que AFIRMA critério de julgamento ou forma de adjudicação é conferida com o estado
 * registrado. Pendente/conflito ⇒ marca [REVISAR] (o trecho não constitui decisão); confirmado e divergente ⇒ marca a
 * divergência. Sentença já marcada [REVISAR] ou explicitamente condicional/recomendação não é alterada. Nada é removido.
 */
export function guardSelectionDecisionClaims(prose: string, d: TrSelectionDecisions): { prose: string; flagged: number } {
  if (!prose.trim()) return { prose, flagged: 0 };
  let flagged = 0;
  const parts = prose.split(new RegExp(`(${SENTENCE_SPLIT.source})`, "u"));
  const out = parts.map((sentence, i) => {
    if (i % 2 === 1 || !sentence.trim()) return sentence; // separadores preservados
    if (sentence.includes("[REVISAR")) return sentence;
    const f = fold(sentence);
    if (CONDITIONAL_RE.test(f)) return sentence;
    const marks: string[] = [];
    const criteria = [...f.matchAll(CRITERION_RE)].map((m) => canonicalCriterion(m[1]!)).filter((c): c is string => !!c);
    if (criteria.length > 0 && SELECTION_CONTEXT_RE.test(f)) {
      const c = d.judgmentCriterion;
      if (c.status !== "confirmed") marks.push("critério de julgamento não confirmado neste processo; o trecho não constitui decisão administrativa");
      else {
        const confirmed = canonicalCriterion(c.value);
        if (!confirmed || criteria.some((x) => x !== confirmed)) marks.push(`diverge do critério de julgamento confirmado no processo (${c.value})`);
      }
    }
    if (ADJUDICATION_CLAIM_RE.test(f)) {
      const a = d.adjudication;
      const said = [...f.matchAll(ADJUDICATION_VALUE_RE)].map((m) => canonicalAdjudication(m[1]!)).filter((x): x is "item" | "lote" | "global" => !!x);
      if (a.status !== "confirmed") marks.push("forma de adjudicação não confirmada neste processo; o trecho não constitui decisão administrativa");
      else if (said.length > 0 && !said.includes(canonicalAdjudication(a.value) as "item" | "lote" | "global")) marks.push(`diverge da forma de adjudicação confirmada no processo (${a.value})`);
    }
    if (marks.length === 0) return sentence;
    flagged += marks.length;
    const trimmed = sentence.replace(/\s+$/, "");
    return `${trimmed} [REVISAR: decisão necessária — ${marks.join("; ")}]${sentence.slice(trimmed.length)}`;
  });
  return { prose: out.join(""), flagged };
}
