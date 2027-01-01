/**
 * PORT-04 — documento que DEFINE o objeto no Edital (Anexo I): Termo de Referência ou, nas obras e nos serviços de engenharia que o exigem,
 * Projeto Básico (Lei 14.133/2021, art. 6º, XXIII e XXV). Os dois consomem os mesmos parâmetros confirmados no processo; por isso a projeção do
 * objeto e a conferência da linhagem dos parâmetros seguem o documento efetivamente referenciado. Módulo-folha (sem I/O).
 */
import type { DocRefKind2 } from "./ast2";

export type DefinitionDocumentKind = Extract<DocRefKind2, "TR" | "PROJETO_BASICO">;
export const DEFINITION_DOCUMENT_KINDS: readonly DefinitionDocumentKind[] = ["TR", "PROJETO_BASICO"];

export const DEFINITION_DOCUMENT: Readonly<Record<DefinitionDocumentKind, { readonly type: "tr" | "projeto_basico"; readonly label: string; readonly short: string }>> = {
  TR: { type: "tr", label: "Termo de Referência", short: "TR" },
  PROJETO_BASICO: { type: "projeto_basico", label: "Projeto Básico", short: "Projeto Básico" },
};

/** O documento de definição presente entre os informados (TR primeiro: modelo com TR incondicional nunca troca de autoridade). */
export function definitionKindIn(pins: Partial<Record<DocRefKind2, unknown>> | undefined): DefinitionDocumentKind | null {
  return DEFINITION_DOCUMENT_KINDS.find((k) => pins?.[k] !== undefined) ?? null;
}
