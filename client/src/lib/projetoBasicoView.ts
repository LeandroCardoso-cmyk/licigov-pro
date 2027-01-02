/**
 * PB-DOC-JOURNEY-01 — textos e regras de apresentação da etapa Projeto Básico (sem DOM). Permissão, integridade e situação vêm do servidor.
 */
export type DefinitionDecision = "TR" | "PROJETO_BASICO";
export interface DefinitionView {
  readonly decision: DefinitionDecision | null; readonly unreadable: boolean;
  readonly projetoBasico: { readonly draft: boolean; readonly official: boolean }; readonly termoReferencia: { readonly draft: boolean; readonly official: boolean };
}
export interface DefinitionNotice { readonly tone: "ok" | "warn"; readonly text: string; readonly openStage: "tr" | "projeto_basico" | null }

/** O que a pessoa lê na etapa aberta. Decisão ausente é pendência explícita no Projeto Básico e uma linha discreta no TR (o caminho de sempre). */
export function definitionNotice(d: DefinitionView, screen: DefinitionDecision): DefinitionNotice {
  if (d.unreadable) return { tone: "warn", text: "O registro do processo não pôde ser lido com segurança: não é possível saber se ele adota Termo de Referência ou Projeto Básico.", openStage: null };
  const hasPb = d.projetoBasico.draft || d.projetoBasico.official;
  if (d.decision === null) {
    return screen === "TR"
      ? { tone: hasPb ? "warn" : "ok", text: hasPb ? "O processo tem Projeto Básico, mas ainda não registra qual documento define o objeto." : "Obra ou serviço de engenharia? O processo ainda não registra se o objeto é definido por Termo de Referência ou Projeto Básico.", openStage: "projeto_basico" }
      : { tone: "warn", text: "Falta registrar que este processo adota Projeto Básico. Você já pode preparar o texto; o Edital só cita o documento depois da decisão.", openStage: null };
  }
  const name = d.decision === "TR" ? "Termo de Referência" : "Projeto Básico";
  if (d.decision !== screen) return { tone: "warn", text: `Este processo adota ${name}: é ele que o Edital cita no Anexo I, não o documento desta etapa.`, openStage: d.decision === "TR" ? "tr" : "projeto_basico" };
  return { tone: "ok", text: `Documento que define o objeto: ${name}, conforme registrado no processo.`, openStage: null };
}

export const PIECE_TYPES = [
  ["PROJETO_BASICO", "Projeto básico (documento técnico)"], ["MEMORIAL_DESCRITIVO", "Memorial descritivo"], ["ESPECIFICACOES", "Especificações técnicas"],
  ["PLANILHA_ORCAMENTARIA", "Planilha orçamentária"], ["COMPOSICAO_BDI", "Composição do BDI"], ["CRONOGRAMA", "Cronograma físico-financeiro"], ["DESENHOS", "Desenhos e plantas"],
  ["LEVANTAMENTOS", "Levantamentos e sondagens"], ["ART_RRT", "ART ou RRT"], ["OUTRA", "Outra peça técnica"],
] as const;
export type PieceType = (typeof PIECE_TYPES)[number][0];
export const pieceTypeLabel = (t: string): string => PIECE_TYPES.find(([k]) => k === t)?.[1] ?? "Peça técnica";

/** O envio vai codificado em texto dentro do limite de 10 MB por pedido do servidor: o arquivo cabe até 7 MB. */
export const MAX_PIECE_BYTES = 7 * 1024 * 1024;
/** Extensões correspondentes aos formatos aceitos pelo servidor. */
export const PIECE_ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.txt";
const MIME_BY_EXT: Readonly<Record<string, string>> = {
  pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", txt: "text/plain",
};
/** Tipo pelo nome quando o navegador não o informa; formato desconhecido segue como veio e o servidor recusa. */
export const pieceMime = (name: string, browserType: string): string => browserType || MIME_BY_EXT[name.split(".").pop()?.toLowerCase() ?? ""] || "application/octet-stream";

export interface PieceForm {
  readonly type: PieceType | ""; readonly title: string; readonly externalVersion: string; readonly situation: "PRELIMINAR" | "OFICIAL"; readonly origin: string;
  readonly documentDate: string; readonly technicalResponsible: string; readonly technicalRegistry: string; readonly artRrt: string;
}
export const EMPTY_PIECE: PieceForm = { type: "", title: "", externalVersion: "", situation: "PRELIMINAR", origin: "", documentDate: "", technicalResponsible: "", technicalRegistry: "", artRrt: "" };

/** O que falta para registrar, em linguagem da pessoa. Campos técnicos em branco são permitidos e continuam em branco (nada é inventado). */
export function pieceFormProblems(f: PieceForm, file: { readonly name: string; readonly size: number } | null, today: string): string[] {
  const out: string[] = [];
  if (!file) out.push("Escolha o arquivo.");
  else if (file.size > MAX_PIECE_BYTES) out.push("O arquivo passa de 7 MB. Divida-o em partes e registre cada uma.");
  else if (file.size === 0) out.push("O arquivo está vazio.");
  if (!f.type) out.push("Escolha o tipo da peça.");
  if (!f.title.trim()) out.push("Informe o título.");
  if (!f.externalVersion.trim()) out.push("Informe a versão que consta no documento.");
  if (!f.origin.trim()) out.push("Informe quem elaborou.");
  if (f.documentDate && f.documentDate > today) out.push("A data do documento não pode ser futura.");
  return out;
}
/** Só o que a pessoa preencheu. */
export function pieceDeclaration(f: PieceForm) {
  const opt = (v: string) => (v.trim() ? v.trim() : undefined);
  return {
    type: f.type as PieceType, title: f.title.trim(), externalVersion: f.externalVersion.trim(), situation: f.situation, origin: f.origin.trim(),
    documentDate: opt(f.documentDate), technicalResponsible: opt(f.technicalResponsible), technicalRegistry: opt(f.technicalRegistry), artRrt: opt(f.artRrt),
  };
}
/** Nova versão parte do que já foi declarado: só muda o que mudou no documento. */
export const pieceFormOf = (d: Partial<Record<keyof PieceForm, string | null | undefined>>): PieceForm => ({
  ...EMPTY_PIECE, ...Object.fromEntries(Object.entries(d).filter(([, v]) => typeof v === "string")), externalVersion: "", situation: "PRELIMINAR",
} as PieceForm);
export const fileSizeLabel = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);
