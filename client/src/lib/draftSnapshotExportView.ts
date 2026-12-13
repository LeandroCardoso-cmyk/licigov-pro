/**
 * DOC-EXCELLENCE-01 (Frente A) — apresentação da exportação EXATA de minuta (lógica pura, sem React).
 * A tela envia de volta exatamente o pin (documento, revisão, hash) recebido de `draftExportTargets`: nunca "a última".
 */

export type SnapshotMode = "INDIVIDUAL" | "CONSOLIDATED" | "ZIP";
export type SnapshotFormat = "pdf" | "docx";

export interface ExportRevisionView {
  readonly revision: number;
  readonly contentHash: string;
  readonly isCurrent: boolean;
  readonly contentAvailable: boolean;
  readonly referenceCount: number;
  readonly changedAfterComposition: boolean;
}

export const MODE_LABEL: Readonly<Record<SnapshotMode, string>> = {
  INDIVIDUAL: "Minuta individual",
  CONSOLIDATED: "Documento consolidado com anexos",
  ZIP: "Pacote ZIP (arquivos separados + manifesto)",
};

export function revisionLabel(r: Pick<ExportRevisionView, "revision" | "isCurrent">): string {
  return r.isCurrent ? `Revisão ${r.revision} (atual)` : `Revisão ${r.revision} — histórica`;
}

/** Hash abreviado para conferência visual (o hash completo vai no manifesto e no arquivo). */
export function shortHash(h: string): string {
  return h.length > 16 ? `${h.slice(0, 8)}…${h.slice(-8)}` : h;
}

/** Modos oferecidos para a revisão escolhida (o consolidado só existe quando a composição referencia outras peças). */
export function availableModes(r: ExportRevisionView | undefined): SnapshotMode[] {
  if (!r || !r.contentAvailable) return [];
  return r.referenceCount > 0 ? ["INDIVIDUAL", "CONSOLIDATED", "ZIP"] : ["INDIVIDUAL", "ZIP"];
}

/** Formatos enviados ao servidor: ZIP leva os dois; os demais, o escolhido. */
export function formatsFor(mode: SnapshotMode, format: SnapshotFormat): SnapshotFormat[] {
  return mode === "ZIP" ? ["pdf", "docx"] : [format];
}

/** Mensagem ao servidor público a partir do motivo estável devolvido pelo backend (`MOTIVO: detalhe`). */
export function exportErrorMessage(raw: string): string {
  const reason = raw.split(":")[0]?.trim() ?? "";
  switch (reason) {
    case "SNAPSHOT_PIN_MISMATCH":
      return "A minuta mudou desde que esta tela foi aberta. Atualize a lista de revisões e escolha novamente — nada foi exportado.";
    case "SNAPSHOT_REVISION_NOT_FOUND":
    case "DRAFT_NOT_FOUND":
      return "Esta revisão não existe mais neste processo. Atualize a lista de revisões.";
    case "DRAFT_HISTORY_NOT_VERIFIABLE":
      return "O histórico desta minuta não é verificável; nenhuma revisão é atribuída por presunção. Exporte pela opção de documento atual.";
    case "SNAPSHOT_CONTENT_UNAVAILABLE":
      return "O conteúdo desta revisão não está preservado no histórico.";
    case "SNAPSHOT_INTEGRITY_FAILURE":
      return "O conteúdo preservado desta revisão não confere com o registro de integridade. A exportação foi recusada.";
    case "PACKAGE_INCOMPLETE":
      return "Há peça referenciada indisponível: o documento consolidado não pode ser gerado. Baixe o pacote ZIP para ver o que falta.";
    case "NO_REFERENCES":
      return "Esta revisão não referencia outros documentos: use a minuta individual.";
    case "PACKAGE_TOO_LARGE":
      return "O pacote excede o limite permitido.";
    default:
      return raw;
  }
}

/** Texto de pendência de anexo para o servidor público (a partir do resumo do servidor). */
export function pendingSummary(completeness: string, pending: readonly string[]): string | null {
  if (completeness === "COMPLETE" || pending.length === 0) return null;
  return `Pacote INCOMPLETO — ${pending.length} peça(s) indisponível(is): ${pending.join("; ")}. Nada foi substituído pela versão vigente.`;
}
