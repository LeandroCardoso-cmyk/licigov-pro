/**
 * IA-024 / GOV-017 / GOV-020 (Prompt 12) — contrato da SUGESTÃO de justificativa da Contratação Direta produzida
 * pela IA. Módulo PURO (sem I/O): JSON Schema do structured output, validação Zod, instruções da tarefa e guardas
 * determinísticas contra fatos não verificáveis.
 *
 * Autoridade do servidor:
 *  - os campos são exatamente os do formulário (necessidade, interesse público, motivação, fundamento, benefícios,
 *    alternativas) + `rationale` (síntese) + `pendingFacts` (o que falta informar);
 *  - output fora do contrato ⇒ FAIL-CLOSED (nenhuma sugestão vai ao formulário);
 *  - citações normativas inexistentes no corpus são removidas; números de processo e valores em R$ que não constam
 *    dos dados declarados do processo recebem marcador [REVISAR] (a IA não introduz fato administrativo).
 * Nada aqui decide: é sugestão para revisão e aceite humano explícito (`acceptContractJustification`).
 */
import { z } from "zod";

export const JUSTIFICATION_FIELD_KEYS = ["need", "publicInterest", "motivation", "legalFoundation", "benefits", "alternatives"] as const;
export type JustificationFieldKey = (typeof JUSTIFICATION_FIELD_KEYS)[number];

const FIELD_MAX = 6000;

export const JustificationSuggestionOutputSchema = z.object({
  need: z.string().max(FIELD_MAX),
  publicInterest: z.string().max(FIELD_MAX),
  motivation: z.string().max(FIELD_MAX),
  legalFoundation: z.string().max(FIELD_MAX),
  benefits: z.string().max(FIELD_MAX),
  alternatives: z.string().max(FIELD_MAX),
  rationale: z.string().max(2000),
  pendingFacts: z.array(z.string().max(500)).max(30),
}).strict().refine((o) => [o.need, o.motivation, o.legalFoundation].every((v) => v.trim().length > 0), {
  message: "need, motivation e legalFoundation não podem vir vazios",
});
export type JustificationSuggestionOutput = z.infer<typeof JustificationSuggestionOutputSchema>;

/** JSON Schema repassado ao provider (structured output). O servidor revalida com Zod. */
export const JUSTIFICATION_RESPONSE_SCHEMA: { name: string; schema: Record<string, unknown> } = {
  name: "direct_procurement_justification_suggestion",
  schema: {
    type: "object",
    properties: {
      need: { type: "string" },
      publicInterest: { type: "string" },
      motivation: { type: "string" },
      legalFoundation: { type: "string" },
      benefits: { type: "string" },
      alternatives: { type: "string" },
      rationale: { type: "string" },
      pendingFacts: { type: "array", items: { type: "string" } },
    },
    required: [...JUSTIFICATION_FIELD_KEYS, "rationale", "pendingFacts"],
  },
};

export class JustificationSuggestionContractError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`Resposta da IA fora do formato esperado: ${issues.slice(0, 3).join("; ")}`);
    this.name = "JustificationSuggestionContractError";
  }
}

/** Parse governado (JSON + Zod). Tolera apenas a cerca ```json…``` em volta do JSON; nada mais é "consertado". */
export function parseJustificationSuggestionOutput(rawText: string): JustificationSuggestionOutput {
  const trimmed = rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let json: unknown;
  try {
    json = JSON.parse(trimmed);
  } catch {
    throw new JustificationSuggestionContractError(["output não é JSON válido"]);
  }
  const parsed = JustificationSuggestionOutputSchema.safeParse(json);
  if (!parsed.success) {
    throw new JustificationSuggestionContractError(parsed.error.issues.map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`));
  }
  return parsed.data;
}

/** Fatos DECLARADOS do processo — a única fonte de fatos administrativos que a IA pode usar. */
export interface JustificationProcessFacts {
  readonly processNumber: string;
  readonly object: string;
  readonly procurementType: string;
  readonly procedureType: string;
  readonly legalBasis: string;
  /** Valor de referência REGISTRADO (R$), quando houver justificativa de preço persistida. */
  readonly referenceValue: number | null;
  readonly referenceValueOrigin: string | null;
  readonly proposalCount: number;
}

const TYPE_LABEL: Record<string, string> = { dispensa: "dispensa de licitação", inexigibilidade: "inexigibilidade de licitação" };
const PROCEDURE_LABEL: Record<string, string> = { eletronico: "eletrônico", presencial: "presencial", indefinido: "não definido" };

export function formatReais(v: number): string {
  return `R$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Consulta CURTA de recuperação (termos do domínio + dados do processo) — sem instruções, que poluem a busca. */
export function justificationRetrievalQuery(f: JustificationProcessFacts): string {
  const tipo = TYPE_LABEL[f.procurementType] ?? f.procurementType;
  return `Justificativa de contratação direta por ${tipo} para ${f.object}. Fundamento informado: ${f.legalBasis.trim() || "não informado"}. Lei 14.133/2021.`;
}

/** Instruções da tarefa + fatos declarados (vão ao engine junto do contexto recuperado). */
export function justificationTaskInstructions(f: JustificationProcessFacts): string {
  const facts = [
    `- Processo nº ${f.processNumber}`,
    `- Tipo de contratação: ${TYPE_LABEL[f.procurementType] ?? f.procurementType}`,
    `- Forma do procedimento: ${PROCEDURE_LABEL[f.procedureType] ?? f.procedureType}`,
    `- Objeto: ${f.object}`,
    `- Fundamento legal informado pelo servidor: ${f.legalBasis.trim() || "NÃO INFORMADO"}`,
    `- Valor de referência registrado: ${f.referenceValue !== null && f.referenceValue > 0 ? `${formatReais(f.referenceValue)}${f.referenceValueOrigin ? ` (${f.referenceValueOrigin})` : ""}` : "NÃO REGISTRADO"}`,
    `- Propostas registradas no processo: ${f.proposalCount}`,
  ];
  return [
    "TAREFA: redigir uma SUGESTÃO de justificativa da contratação direta, para revisão e eventual aceite por servidor competente. Não é decisão, ratificação nem parecer.",
    "FATOS DECLARADOS DO PROCESSO (únicos fatos administrativos disponíveis):",
    ...facts,
    "REGRAS:",
    "1. Preencha need, publicInterest, motivation, legalFoundation, benefits e alternatives com texto específico ao objeto e ao tipo de contratação acima.",
    "2. Use SOMENTE os fatos declarados e os trechos normativos do contexto. NÃO invente processos anteriores, números, valores, datas, quantidades, fornecedores, documentos ou históricos do órgão.",
    "3. Quando um fato necessário não estiver informado, escreva [REVISAR: o que falta] no ponto do texto e liste o item em pendingFacts.",
    "4. legalFoundation: cite apenas dispositivos que constem dos trechos normativos do contexto, com o diploma (ex.: \"art. 75, II, da Lei nº 14.133/2021\"). Se o fundamento informado não puder ser conferido no contexto, sinalize [REVISAR].",
    "5. Não afirme aprovação, ratificação, parecer jurídico, disponibilidade orçamentária ou escolha de fornecedor.",
    "6. rationale: 1 a 3 frases explicando como a sugestão foi construída e o que depende de conferência.",
    "Responda SOMENTE com o JSON do schema.",
  ].join("\n");
}

const PROCESS_NUMBER_RE = /\b(?:\d{1,5}\/\d{4}|\d{4}\/\d{1,5})\b/g;
// Valor completo ("R$ 1.234,56" | "R$ 10000,00"): o lookahead impede casar só o prefixo de um número maior.
const MONEY_RE = /R\$\s?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{2})?(?![\d.,]*\d)/g;

/**
 * GOV-017 — guarda determinística: números de processo e valores em R$ que NÃO constam dos fatos declarados recebem
 * [REVISAR] (não são removidos: o servidor vê e decide). Retorna o texto marcado e quantas marcações fez.
 */
export function flagUndeclaredFacts(text: string, f: JustificationProcessFacts): { text: string; flagged: number } {
  let flagged = 0;
  const declaredNumbers = new Set<string>([...(f.processNumber.match(PROCESS_NUMBER_RE) ?? []), f.processNumber.trim()]);
  const declaredCents = f.referenceValue !== null && f.referenceValue > 0 ? Math.round(f.referenceValue * 100) : null;
  let out = text.replace(PROCESS_NUMBER_RE, (m, offset: number, whole: string) => {
    // Normas (ex.: "14.133/2021", "LC nº 123/2006", "Acórdão 1.234/2020") e datas não são números de processo.
    const prev = whole[offset - 1] ?? "";
    if (/[\d.]/.test(prev)) return m; // parte de número maior (14.133/2021) ou de data (dd/mm/aaaa)
    const before = whole.slice(Math.max(0, offset - 30), offset).toLowerCase();
    if (/(lei|decreto|instru[çc][ãa]o normativa|\bin|\blc|complementar|resolu[çc][ãa]o|portaria|ac[óo]rd[ãa]o|s[úu]mula|prejulgado)\s*(n[ºo°.]*\s*)?$/.test(before)) return m;
    if (/\d{1,2}\/$/.test(whole.slice(Math.max(0, offset - 3), offset))) return m; // dd/mm/aaaa
    if (declaredNumbers.has(m)) return m;
    flagged++;
    return `${m} [REVISAR: número não consta do processo]`;
  });
  out = out.replace(MONEY_RE, (m) => {
    // Comparação NUMÉRICA (aceita "R$ 10.000,00" e "R$ 10000,00" para o mesmo valor declarado).
    const cents = Math.round(Number(m.replace(/R\$\s?/, "").replace(/\./g, "").replace(",", ".")) * 100);
    if (declaredCents !== null && cents === declaredCents) return m;
    flagged++;
    return `${m} [REVISAR: valor não consta do processo]`;
  });
  return { text: out, flagged };
}

/**
 * Forma canônica de uma sentença usada SOMENTE para conferir citações contra o corpus (o texto exibido não muda):
 * "Lei Federal nº X" → "Lei nº X"; "Lei nº 14.133, de 1º de abril de 2021" → "Lei nº 14.133/2021"; e "Lei nº 14.133"
 * sem ano → ano do único diploma com esse número no corpus (`diplomaIds`). Sem resolução inequívoca, fica como está.
 */
export function canonicalizeCitationsForValidation(sentence: string, diplomaIds: Iterable<string>): string {
  const ids = [...diplomaIds];
  let out = sentence.replace(/\b(lei(?:\s+complementar)?)\s+federal\b/gi, "$1");
  out = out.replace(/\b(lei(?:\s+complementar)?|decreto)(\s+n?[º°.]?\s*)([\d.]+\d)(?!\s*\/|[\d.]*\d)(?:,\s*de\s+[^,;]{0,25}?\s+de\s+(\d{4}))?/gi,
    (m, kind: string, sep: string, num: string, year: string | undefined) => {
      if (year) return `${kind}${sep}${num}/${year}`;
      const prefix = `${/complementar/i.test(kind) ? "lc" : kind.toLowerCase().startsWith("lei") ? "lei" : "decreto"}-${num.replace(/\./g, "")}-`;
      const hits = ids.filter((id) => id.startsWith(prefix));
      return hits.length === 1 ? `${kind}${sep}${num}/${hits[0].slice(prefix.length)}` : m;
    });
  return out;
}

/**
 * Remove do texto SOMENTE o localizador (artigo + §/inciso/alínea) das citações rejeitadas pela conferência do corpus.
 * O resto da frase é preservado; o diploma citado permanece visível para a revisão humana.
 */
export function removeRejectedReferences(text: string, rejected: readonly { raw: string }[]): string {
  let out = text;
  const articles = new Set<string>();
  for (const r of rejected) {
    const m = r.raw.match(/(?:art\.?|artigo)\s*(\d+(?:-[A-Za-z])?)/i);
    if (m) articles.add(m[1]);
  }
  for (const art of articles) {
    const re = new RegExp(`\\b(?:art\\.?|artigo)\\s*${art.replace(/-/g, "\\-")}(?![\\d-])(?:\\s?[º°])?(?:\\s*,?\\s*(?:§\\s*\\d+\\s*[º°]?|par[áa]grafo\\s+[úu]nico|inciso\\s+[IVXLCDM]+\\b|al[íi]nea\\s+["“']?[a-z]["”']?))*`, "gi");
    out = out.replace(re, "[referência não verificada removida]");
  }
  return out;
}
