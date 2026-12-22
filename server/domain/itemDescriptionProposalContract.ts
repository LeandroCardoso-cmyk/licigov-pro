/**
 * PROMPT 14 — Frente D — CONTRATO DE SAÍDA da "Proposta de descrição aprimorada (IA)" dos Itens Inteligentes.
 *
 * Defeito de homologação: a tela exibia como "proposta" respostas cruas e TRUNCADAS do provider
 * ("```json { \"conteúdo\": \"Notebook (computador portátil), equipado com process", "### CONTEÚDO Monitor …").
 * Causa comprovada no código: (1) o builder estrutural pedia "SAÍDA ESTRUTURADA (conteúdo, reasoning, …)" enquanto o
 * serviço pedia texto puro; (2) teto de 512 tokens; (3) `finishReason` ignorado; (4) o parse apenas aparava aspas.
 *
 * Correção ESTRUTURAL — não "limpar prefixos": a IA responde num JSON Schema mínimo (`descricao` + `pendencias`), e o
 * SERVIDOR decide se a saída é íntegra ANTES de qualquer apresentação. Uma resposta truncada NÃO se torna válida por
 * ter sido limpa: corte por limite de tokens, JSON que não fecha, texto com rótulos de geração, cabeçalho markdown,
 * fragmento sem fechamento de frase ou descrição desproporcionalmente curta → REJEITADA, com motivo legível. A
 * descrição original é preservada (nada é gravado aqui; a aplicação continua sendo edição governada pela pessoa).
 *
 * Puro e determinístico (mesma entrada ⇒ mesmo resultado ⇒ replay seguro).
 */

export const ITEM_DESCRIPTION_CONTRACT_VERSION = "item-descricao-contrato/1";

/** JSON Schema que o provider DEVE preencher (structured output); o servidor revalida tudo. */
export const ITEM_DESCRIPTION_RESPONSE_SCHEMA = {
  name: "item_descricao",
  schema: {
    type: "object",
    properties: {
      descricao: {
        type: "string",
        description: "A descrição técnica reescrita do item, em UM parágrafo completo, terminado em ponto final. Sem títulos, rótulos, comentários ou markdown.",
      },
      pendencias: {
        type: "array", items: { type: "string" },
        description: "Atributos essenciais que a Administração ainda precisa definir (também marcados no texto como [definir: …]).",
      },
    },
    required: ["descricao"],
  },
} as const;

/** Motivos de rejeição — exibidos ao servidor em linguagem simples. */
export type ItemDescriptionRejection =
  | "truncated"        // provider cortou a geração (limite de tokens) — resposta incompleta
  | "empty"            // nada aproveitável
  | "malformed"        // JSON que não fecha/não parseia, ou estrutura diferente do contrato
  | "generation_labels" // rótulos/metadados de geração no texto ("conteúdo:", "reasoning", "### CONTEÚDO")
  | "incomplete_sentence" // não termina como frase completa (fragmento)
  | "too_short";       // muito menor que a descrição original (perda silenciosa de conteúdo)

export type ItemDescriptionInterpretation =
  | { readonly ok: true; readonly description: string; readonly pending: readonly string[]; readonly contractVersion: string }
  | { readonly ok: false; readonly reason: ItemDescriptionRejection; readonly message: string; readonly contractVersion: string };

export const REJECTION_MESSAGES: Readonly<Record<ItemDescriptionRejection, string>> = {
  truncated: "A resposta da IA veio incompleta (interrompida antes do fim). Nenhuma alteração foi feita — a descrição original foi preservada. Tente novamente.",
  empty: "A IA não devolveu uma descrição aproveitável. A descrição original foi preservada. Tente novamente.",
  malformed: "A resposta da IA veio em formato inválido. A descrição original foi preservada. Tente novamente.",
  generation_labels: "A resposta da IA trouxe rótulos técnicos de geração em vez de uma descrição. A descrição original foi preservada. Tente novamente.",
  incomplete_sentence: "A descrição proposta parece incompleta (termina no meio de uma frase). A descrição original foi preservada. Tente novamente.",
  too_short: "A descrição proposta ficou muito menor que a original e poderia eliminar características já definidas. A descrição original foi preservada.",
};

const MAX_DESCRIPTION = 1200;
const MAX_PENDING = 10;

/** Rótulos/metadados de geração que NUNCA são descrição de item. */
const GENERATION_LABEL = /(^|\s)(?:#{1,6}\s*\S|```|\b(?:conte[uú]do|reasoning|confidence|confian[cç]a|fontes|recomenda[cç][oõ]es|riscos|limita[cç][oõ]es|sa[ií]da estruturada)\s*["']?\s*:)/i;

function reject(reason: ItemDescriptionRejection): ItemDescriptionInterpretation {
  return { ok: false, reason, message: REJECTION_MESSAGES[reason], contractVersion: ITEM_DESCRIPTION_CONTRACT_VERSION };
}

/** Frase completa: termina em ponto final, ou em fechamento de marcador "[definir: …]" / parêntese seguido de ponto opcional. */
export function endsAsCompleteSentence(s: string): boolean {
  const t = s.trim();
  return /[.!?]["')\]]?$/.test(t) || /\[(?:definir|informar)[^\]]*\]\.?$/i.test(t);
}

function balanced(s: string): boolean {
  let paren = 0; let bracket = 0;
  for (const ch of s) {
    if (ch === "(") paren++; else if (ch === ")") paren--;
    else if (ch === "[") bracket++; else if (ch === "]") bracket--;
    if (paren < 0 || bracket < 0) return false;
  }
  return paren === 0 && bracket === 0;
}

/**
 * Interpreta a saída do provider. `finishReason` é autoritativo: corte por limite de tokens ⇒ rejeição, mesmo que o
 * texto "pareça" completo. Só JSON conforme ao contrato é aceito como estrutura; texto livre só é aceito se for UM
 * parágrafo completo e sem rótulos de geração (providers sem structured output).
 */
export function interpretItemDescriptionOutput(p: {
  raw: string | null | undefined; finishReason?: string | null; originalDescription: string;
}): ItemDescriptionInterpretation {
  if (p.finishReason === "max_tokens" || p.finishReason === "length") return reject("truncated");
  const raw = (p.raw ?? "").trim();
  if (!raw) return reject("empty");

  let description: string;
  let pending: string[] = [];
  const looksJson = raw.startsWith("{") || raw.startsWith("```");
  if (looksJson) {
    // Cerca ```json só é tolerada se o JSON interno for COMPLETO e conforme — nunca para "salvar" um fragmento.
    const inner = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    let parsed: unknown;
    try { parsed = JSON.parse(inner); } catch { return reject(raw.startsWith("{") && !raw.trimEnd().endsWith("}") ? "truncated" : "malformed"); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return reject("malformed");
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.descricao !== "string") return reject("malformed");
    description = obj.descricao;
    if (Array.isArray(obj.pendencias)) pending = obj.pendencias.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim().slice(0, 200));
  } else {
    description = raw;
  }

  description = description.replace(/^["'\s]+|["'\s]+$/g, "").replace(/\s+/g, " ").trim();
  if (!description) return reject("empty");
  if (GENERATION_LABEL.test(description) || /^\s*[{[]/.test(description)) return reject("generation_labels");
  if (description.length > MAX_DESCRIPTION) return reject("malformed");
  if (!balanced(description) || !endsAsCompleteSentence(description)) return reject("incomplete_sentence");
  const original = (p.originalDescription ?? "").replace(/\s+/g, " ").trim();
  // Uma proposta "aprimorada" que encolhe drasticamente a descrição pode eliminar conteúdo essencial em silêncio.
  if (original.length >= 40 && description.length < Math.floor(original.length * 0.6)) return reject("too_short");
  return { ok: true, description, pending: [...new Set(pending)].slice(0, MAX_PENDING), contractVersion: ITEM_DESCRIPTION_CONTRACT_VERSION };
}
