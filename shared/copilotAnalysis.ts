/**
 * GOV-018/GOV-019 (Prompt 12) — estado VERAZ de uma análise dos copilotos (servidor ⇄ cliente).
 *
 * Substitui o antigo percentual de "confiança" (média de relevâncias ponderadas sobre evidências fixas — não era
 * probabilidade de acerto, confiança calibrada nem conformidade jurídica). O que se informa agora é o que de fato
 * aconteceu: quantos copilotos tiveram a análise da IA concluída, quantos falharam, e quantas evidências REAIS
 * (norma oficial do corpus × conhecimento institucional do próprio órgão) fundamentaram o contexto.
 * Módulo PURO (sem I/O), compartilhado.
 */

export type CopilotAnalysisState =
  /** Todos os copilotos solicitados tiveram a análise da IA concluída. */
  | "completed"
  /** Parte dos copilotos concluiu; ao menos um falhou ou ficou indisponível. */
  | "partial"
  /** Nenhuma análise da IA concluída; o conteúdo exibido é só o das evidências recuperadas. */
  | "evidence_only"
  /** Nenhuma análise concluída e nenhuma evidência — nada utilizável. */
  | "failed";

export interface CopilotEvidenceCoverage {
  /** Trechos de texto normativo/orientativo oficial (corpus verificável). */
  readonly normative: number;
  /** Itens do conhecimento institucional do PRÓPRIO órgão (Knowledge Graph do tenant). */
  readonly institutional: number;
}

export interface CopilotAnalysisSummary {
  readonly state: CopilotAnalysisState;
  readonly copilotsRequested: number;
  readonly copilotsCompleted: number;
  readonly copilotsFailed: number;
  readonly evidence: CopilotEvidenceCoverage;
}

export function deriveCopilotAnalysisState(p: { requested: number; completed: number; evidence: CopilotEvidenceCoverage }): CopilotAnalysisState {
  if (p.requested > 0 && p.completed === p.requested) return "completed";
  if (p.completed > 0) return "partial";
  return p.evidence.normative + p.evidence.institutional > 0 ? "evidence_only" : "failed";
}

/** Rótulo curto para o servidor público (sem jargão técnico). */
export function copilotAnalysisLabel(a: CopilotAnalysisSummary): string {
  switch (a.state) {
    case "completed": return "Análise da IA concluída";
    case "partial": return `Análise parcial (${a.copilotsCompleted} de ${a.copilotsRequested})`;
    case "evidence_only": return "IA indisponível — só evidências";
    case "failed": return "Análise indisponível";
  }
}

/** Frase explicativa (o que fundamenta o conteúdo e o que faltou), sem percentual. */
export function copilotAnalysisNote(a: CopilotAnalysisSummary): string {
  const parts: string[] = [];
  if (a.state === "evidence_only" || a.state === "failed") {
    parts.push("A execução da IA falhou ou não está disponível; nenhuma análise foi produzida.");
  } else if (a.state === "partial") {
    parts.push(`${a.copilotsFailed} copiloto(s) não concluíram a análise.`);
  }
  parts.push(a.evidence.normative > 0
    ? `${a.evidence.normative} trecho(s) normativo(s) oficial(is) recuperado(s).`
    : "Nenhum trecho normativo oficial recuperado.");
  parts.push(a.evidence.institutional > 0
    ? `${a.evidence.institutional} evidência(s) do conhecimento institucional do órgão.`
    : "Nenhuma evidência institucional do órgão encontrada.");
  return parts.join(" ");
}
