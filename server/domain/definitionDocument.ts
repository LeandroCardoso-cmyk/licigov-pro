/**
 * PB-DOC-JOURNEY-01 — documento que define o objeto (Termo de Referência ou Projeto Básico): uma decisão do PROCESSO, registrada por pessoa com
 * competência no registro governado existente (`documentoDefinicaoObjeto`, o mesmo campo lido pelos Editais de Concorrência e pela Pesquisa de
 * Preços). Nunca é inferida do objeto: serviço comum de engenharia pode adotar TR, e o processo sem decisão mostra a pendência. Puro.
 */
import { PROCESS_DOCUMENTS, type ProcessDocument } from "./processReview";

export const DEFINITION_DOCUMENT_PATH = "documentoDefinicaoObjeto";
/** Variável que declara o campo no catálogo usado para registrar a decisão na própria etapa (mesmo caminho e mesmas opções dos Editais). */
export const DEFINITION_DOCUMENT_VARIABLE = "processo.documentoDefinicaoObjeto";
export const DEFINITION_DOCUMENT_CATALOG = "pesquisa-precos/1.0.0-draft.c3";

export type DefinitionDocumentDecision = "TR" | "PROJETO_BASICO";
const VALUES: Readonly<Record<string, DefinitionDocumentDecision>> = { "Termo de Referência": "TR", "Projeto Básico": "PROJETO_BASICO" };
export const definitionDecisionOf = (value: unknown): DefinitionDocumentDecision | null => (typeof value === "string" && Object.hasOwn(VALUES, value) ? VALUES[value] : null);

export interface DefinitionDocumentState {
  readonly decision: DefinitionDocumentDecision | null;
  /** O registro do processo não pôde ser lido com segurança: a decisão é desconhecida (nunca presumida). */
  readonly unreadable: boolean;
  readonly projetoBasico: { readonly draft: boolean; readonly official: boolean };
  readonly termoReferencia: { readonly draft: boolean; readonly official: boolean };
}

/** Projeto Básico na jornada: decisão registrada ou documento já existente (legado que entrou nesta etapa). */
export const adoptsProjetoBasico = (s: DefinitionDocumentState): boolean => s.decision === "PROJETO_BASICO" || s.projetoBasico.draft || s.projetoBasico.official;
/** O TR só sai da jornada quando o Projeto Básico foi escolhido e não existe TR elaborado (o que existe nunca é escondido). */
export const adoptsTermoReferencia = (s: DefinitionDocumentState): boolean => s.decision !== "PROJETO_BASICO" || s.termoReferencia.draft || s.termoReferencia.official;

export function documentsInJourney(s: DefinitionDocumentState): ProcessDocument[] {
  return PROCESS_DOCUMENTS.filter((k) => (k === "projeto_basico" ? adoptsProjetoBasico(s) : k === "tr" ? adoptsTermoReferencia(s) : true));
}
