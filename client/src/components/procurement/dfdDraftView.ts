/**
 * LICIGOV-FAST-DFD-FRONTEND-01 — apresentação PURA da tela do DFD (sem React/rede). Não grava nada nem altera o texto persistido.
 */
import { pendingResolutionHint, variableLabel, type BlockingField } from "@/lib/directInstructionComposition";

/**
 * As ações por campo ("Atualizar no rascunho") e o aceite da justificativa sugerida por IA escrevem nas seções NUMERADAS do DFD assistido
 * (seção 2 = Justificativa). Em DFD com outra estrutura — modelo institucional (seção 2 = Objeto) ou importado — substituiriam a seção
 * errada: a tela não as oferece. Sem seção 2 identificada, nada muda.
 */
export function supportsAssistedSections(content: string): boolean {
  const s2 = /^##\s*2\.\s*(.*)$/m.exec(content);
  return !s2 || /justificativa/i.test(s2[1]);
}

/** Linha de texto corrido (fora de título, lista, tabela, citação ou bloco de código). */
const PLAIN_LINE = /^(?!#|[-*+>|]|\d+[.)]\s|```|\s)\S/;

/**
 * Leitura: o dado que o sistema só preenche na emissão aparece por extenso e linhas consecutivas ("Objeto: …" / "Setor: …") não se juntam em
 * um parágrafo. O texto persistido (e o editor) não muda.
 */
export function dfdReadingText(content: string): string {
  const lines = content.replace(/\[\[SYSTEM_LATE_BOUND:documento\.dataEmissao\]\]/g, "(data preenchida na emissão)").split("\n");
  return lines.map((l, i) => (PLAIN_LINE.test(l) && PLAIN_LINE.test(lines[i + 1] ?? "") ? `${l.trimEnd()}  ` : l)).join("\n");
}

/** Rótulo curto para o resumo (sem as observações entre parênteses do catálogo). */
export const shortFieldLabel = (label: string): string => label.replace(/\s*\([^)]*\)\s*/g, " ").trim() || label;

export interface DfdPending {
  /** Dados que a própria tela registra. */
  readonly fields: readonly string[];
  /** Pendências sem campo neste bloco, com o lugar onde se resolvem quando conhecido. */
  readonly elsewhere: readonly { readonly label: string; readonly where: string | null }[];
  readonly total: number;
}

/** Resumo das pendências do servidor: toda pendência devolvida é contada; nenhuma é escondida. */
export function dfdPendingSummary(
  fields: readonly Pick<BlockingField, "name" | "label">[],
  gaps: { readonly missingValues: readonly string[]; readonly pendingDecisions: readonly string[]; readonly missingTableCells: readonly string[]; readonly draftFacts?: readonly { readonly variable: string; readonly label: string }[] } | null,
  /** Rótulo e lugar informados pelo servidor para o que tem origem própria. */
  known: Readonly<Record<string, { readonly label: string; readonly where: string | null }>> = {},
): DfdPending {
  const captured = new Set(fields.map((f) => f.name));
  const cells = (gaps?.missingTableCells ?? []).map((c) => c.replace(/\.[^.]+$/, ""));
  // Sem lacunas da minuta (elaboração impedida), o que falta em outro lugar vem só do servidor.
  // Dado reaproveitado só na minuta também é pendência da emissão, mesmo quando esta tela não tem o campo para registrá-lo.
  const reused = new Map((gaps?.draftFacts ?? []).map((f) => [f.variable, f.label] as const));
  const others = [...new Set(gaps === null ? Object.keys(known) : [...gaps.pendingDecisions, ...gaps.missingValues, ...cells, ...reused.keys()])].filter((n) => !captured.has(n));
  const elsewhere = others.map((n) => ({ label: shortFieldLabel(known[n]?.label ?? reused.get(n) ?? variableLabel(n)), where: known[n]?.where ?? pendingResolutionHint(n) }));
  return { fields: fields.map((f) => shortFieldLabel(f.label)), elsewhere, total: fields.length + others.length };
}
