/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — observações de LEITURA da minuta: o que o texto do modelo já diz, mas ainda não aconteceu ou não está demonstrado.
 * Deriva só do texto vigente; não altera conteúdo, hash, modelo ou regra de emissão. Puro.
 */
import type { ProcessDocument } from "./processReview";

export interface DraftReadingNote {
  readonly code: "ATO_NAO_PRATICADO" | "REMISSAO_PENDENTE" | "MAPA_RISCOS_VAZIO" | "CATALOGO_SEM_CODIGO";
  readonly text: string;
  /** Trecho do texto a que a observação se refere. */
  readonly excerpt: string | null;
  /** Documento em que se resolve. */
  readonly document: ProcessDocument | null;
}

const plain = (line: string): string => line.replace(/[*_`#]+/g, "").replace(/\s+/g, " ").trim();
/** Ato em primeira pessoa da autoridade e declaração de responsabilidade: só existem depois de praticados por quem assina. */
const ACTS: ReadonlyArray<{ readonly re: RegExp; readonly text: string }> = [
  { re: /(?<!n[ãa]o\s)\b(?:aprovo|autorizo|homologo|ratifico)\s+(?:o|a|os|as|este|esta|o presente|a presente)\b/i, text: "A aprovação escrita no modelo ainda não foi dada: nesta minuta é só o texto que a autoridade assinará." },
  { re: /\bdeclara(?:mos)? que as informações deste documento são verdadeiras\b/i, text: "A declaração de responsabilidade ainda não foi feita: nesta minuta é só o texto que a unidade requisitante assinará." },
];

export function unpracticedActs(content: string): DraftReadingNote[] {
  const lines = content.split("\n").map(plain).filter((l) => l && !l.startsWith("|"));
  return ACTS.flatMap(({ re, text }) => {
    const excerpt = lines.find((l) => re.test(l));
    return excerpt ? [{ code: "ATO_NAO_PRATICADO" as const, text, excerpt: excerpt.slice(0, 200), document: null }] : [];
  });
}

/** Aviso único do arquivo de trabalho, quando o texto traz ato ainda não praticado. */
export const ACTS_FILE_NOTICE = "ATOS AINDA NÃO PRATICADOS: aprovações e declarações escritas nesta minuta só valem depois da emissão e da assinatura por quem de direito.";

const DEPENDS_ON_PARCELAMENTO = /justificativa de parcelamento do estudo técnico preliminar/i;
const PENDING_PARCELAMENTO = /\[REVISAR:[^\]]*parcelamento[^\]]*\]/i;
const RISKS_IN_ANNEX = /riscos[^\n]*est[ãa]o identificados no anexo/i;

function emptyRiskMap(content: string): boolean {
  const lines = content.split("\n").map((l) => l.trim());
  const at = lines.findIndex((l) => /^#+\s.*mapa de riscos/i.test(l));
  if (at < 0) return false;
  const next = lines.findIndex((l, i) => i > at && /^#+\s/.test(l));
  const rows = lines.slice(at + 1, next < 0 ? undefined : next).filter((l) => l.startsWith("|"));
  return rows.length > 0 && rows.length <= 2;
}

export function draftReadingNotes(kind: ProcessDocument, content: string, other: { readonly etp?: string | null } = {}): DraftReadingNote[] {
  const notes = unpracticedActs(content);
  const line = (re: RegExp) => content.split("\n").map(plain).find((l) => re.test(l))?.slice(0, 200) ?? null;
  if (kind === "tr" && DEPENDS_ON_PARCELAMENTO.test(content) && other.etp && PENDING_PARCELAMENTO.test(other.etp)) {
    notes.push({ code: "REMISSAO_PENDENTE", text: "O texto remete à justificativa de parcelamento do ETP, que ainda está pendente lá.", excerpt: line(DEPENDS_ON_PARCELAMENTO), document: "etp" });
  }
  if (kind === "etp" && RISKS_IN_ANNEX.test(plain(content)) && emptyRiskMap(content)) {
    notes.push({ code: "MAPA_RISCOS_VAZIO", text: "O texto afirma que os riscos estão no Mapa de Riscos, mas o quadro do anexo ainda não tem nenhum risco registrado.", excerpt: line(RISKS_IN_ANNEX), document: null });
  }
  return notes;
}

export interface CatalogStatus { readonly total: number; readonly confirmed: number; readonly suggested: number; readonly withoutSuggestion: number }
/** Coluna "Código de catalogação" em branco: por que está em branco. Não é pendência da emissão. */
export function catalogNote(s: CatalogStatus | null, content: string): DraftReadingNote[] {
  if (!s || s.total === 0 || s.confirmed === s.total || !/c[óo]digo de cataloga[çc][ãa]o/i.test(content)) return [];
  const open = [
    ...(s.suggested ? [`${s.suggested} com código sugerido, aguardando confirmação`] : []),
    ...(s.withoutSuggestion ? [`${s.withoutSuggestion} sem classificação pesquisada`] : []),
  ].join(" e ");
  return [{ code: "CATALOGO_SEM_CODIGO", text: `Código de catalogação em branco em ${s.total - s.confirmed} de ${s.total} itens: ${open}. A coluna só traz código confirmado por uma pessoa e não impede a minuta.`, excerpt: null, document: null }];
}
