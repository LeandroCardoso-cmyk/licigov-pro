/**
 * SEC-PARECER-AI-PII-01 — minimização do texto de documentos referenciados que segue ao apoio de IA do parecer.
 *
 * Reutiliza `maskPersonalData` (a mesma máscara da IA do DFD): CPF, e-mail e telefone nas formas que ela reconhece. NÃO é anonimização: nomes,
 * endereços e outros dados permanecem. Vale só para a CÓPIA enviada à IA; documento, versão, hash e referências persistidas não mudam.
 * Puro e fail-closed: se a máscara falhar, o trecho é omitido (nunca o texto bruto).
 */
import { maskPersonalData } from "./dfdFieldProposalContract";

export const OPINION_EXCERPT_MAX_CHARS = 6000;
/** Janela lida do original: limita o custo da máscara e deixa folga para o trecho final. */
const SOURCE_WINDOW_CHARS = 2 * OPINION_EXCERPT_MAX_CHARS;
/** Cauda descartada quando a janela corta o original: um identificador partido no corte não seria reconhecido pela máscara. */
const CUT_TAIL_CHARS = 320;
const TITLE_MAX_CHARS = 500;
/** Id técnico (hash ou UUID): preservado. Qualquer outro formato pode ter sido digitado e passa pela máscara. */
const TECHNICAL_ID = /^(?:[0-9a-f]{16,64}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

/** Desfaz grafias do editor/PDF que esconderiam o identificador da máscara (escape de Markdown, entidades, hífens e espaços invisíveis). */
function normalizeForMask(text: string): string {
  return text
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&#64;|&commat;/gi, "@")
    .replace(/\\([\\`*_{}[\]()#+\-.!@])/g, "$1")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/(?<!\d)(\d{3})\s?\.\s?(\d{3})\s?\.\s?(\d{3})\s?[-/.]?\s?(\d{2})(?!\d)/g, "$1.$2.$3-$4");
}

function maskWindow(text: string, maxChars: number): string | null {
  try {
    const cut = text.length > SOURCE_WINDOW_CHARS;
    const masked = maskPersonalData(normalizeForMask(cut ? text.slice(0, SOURCE_WINDOW_CHARS) : text));
    return (cut ? masked.slice(0, -CUT_TAIL_CHARS) : masked).slice(0, maxChars).trim() || null;
  } catch {
    return null;
  }
}

export interface OpinionSupportReference {
  readonly documentId: string;
  readonly version: number;
  readonly snapshot: string;
  readonly title?: string;
  readonly excerpt: string | null;
}

/**
 * Referência pronta para o prompt. O trecho só entra quando o documento lido é a versão EXATA citada no pedido; versão divergente é tratada
 * como conteúdo indisponível (o apoio declara a limitação).
 */
export function opinionSupportReference(
  ref: { documentId: string; version: number; snapshot: string; title?: string | null },
  doc: { version: number; content?: string | null } | null,
): OpinionSupportReference {
  return {
    documentId: TECHNICAL_ID.test(ref.documentId) ? ref.documentId : maskWindow(ref.documentId, TITLE_MAX_CHARS) ?? "não informado",
    version: ref.version,
    snapshot: ref.snapshot,
    title: ref.title ? maskWindow(ref.title, TITLE_MAX_CHARS) ?? undefined : undefined,
    excerpt: doc?.content && doc.version === ref.version ? maskWindow(doc.content, OPINION_EXCERPT_MAX_CHARS) : null,
  };
}
