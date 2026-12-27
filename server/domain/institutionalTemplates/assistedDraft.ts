/**
 * LICIGOV-FAST MINUTA ASSISTIDA 01 — texto proposto pela IA DENTRO da minuta progressiva, sem virar dado do processo. Puro, sem I/O.
 *
 * A proposta (`dfdFieldProposalContract`) é gravada com a execução e entra na composição como narrativa da chave `campo:<variável>` ou do
 * próprio trecho de IA do modelo. O compositor só a usa onde a variável é LACUNA da minuta progressiva: dado registrado sempre prevalece e a
 * emissão (STRICT) nunca a lê: continua exigindo o dado na origem, mesmo que alguém apague o marcador do texto.
 */
import { inlineText, neutralizeNarrative } from "./composerShared";
import { formatScalar } from "./valueTypes2";
import type { VariableDef2 } from "./variableCatalog2";

export const FIELD_SUGGESTION_PREFIX = "campo:";
export const isFieldSuggestion = (slotKey: string): boolean => slotKey.startsWith(FIELD_SUGGESTION_PREFIX);
export const fieldSuggestionKey = (variable: string): string => `${FIELD_SUGGESTION_PREFIX}${variable}`;

/** `fato_extraido`: copiado do documento; `sugestao_redacao`: apoiada em trecho da fonte; `sugestao_tecnica`: sem apoio em documento. */
export const SUGGESTION_KINDS = ["fato_extraido", "sugestao_redacao", "sugestao_tecnica"] as const;
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];

/** Marcador que acompanha cada proposta: distingue a origem e mantém a emissão recusada (`UNRESOLVED_MARKERS`). */
export const SUGGESTION_MARK: Readonly<Record<SuggestionKind, string>> = {
  fato_extraido: "[REVISAR: extraído do documento importado; confira com o original]",
  sugestao_redacao: "[REVISAR: sugestão de redação feita com IA a partir da fonte; confira e ajuste]",
  sugestao_tecnica: "[REVISAR: sugestão técnica feita com IA, sem apoio em documento; confirme se se aplica]",
};

/** Tipos que a minuta pode mostrar como proposta. Dinheiro, sim/não e referência a documento oficial nunca. */
const SUGGESTIBLE_TYPES: ReadonlySet<string> = new Set(["string", "text", "date", "duration", "table", "enum"]);
export const isSuggestible = (def: Pick<VariableDef2, "type" | "renderable">): boolean => def.renderable && SUGGESTIBLE_TYPES.has(def.type);

/** Texto da proposta no lugar da lacuna, ou `null` (valor incompatível com o tipo ⇒ a lacuna permanece). */
export function suggestionText(def: VariableDef2, value: string, kind: SuggestionKind): string | null {
  if (!isSuggestible(def)) return null;
  const text = inlineText(neutralizeNarrative(value));
  if (!text) return null;
  if (def.type === "date") return /^\d{4}-\d{2}-\d{2}$/.test(text) ? formatScalar("date", text) : null;
  if (def.type === "enum") return (def.enumValues ?? []).includes(text) ? text : null;
  // Prazo e quadro de outra fonte (itens, preços) só aceitam o que foi copiado do documento: redação não ocupa lugar de prazo, item nem preço.
  if ((def.type === "duration" || (def.type === "table" && def.source !== "PROCESS")) && kind !== "fato_extraido") return null;
  return text;
}
