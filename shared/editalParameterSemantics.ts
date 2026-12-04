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
