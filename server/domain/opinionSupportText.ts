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

/** Só marcação conhecida: `<nome do servidor>` e afins são texto do documento. */
const HTML_TAG = /<\/?(?:a|b|br|div|em|i|p|small|span|strong|sub|sup|table|tbody|td|th|thead|tr|u)(?:\s[^<>]{0,200})?\/?>/gi;
/** Anos ("2025-2026") não são telefone. */
const NOT_YEARS = "(?!(?:19|20)\\d{2}\\s?-\\s?(?:19|20)\\d{2}(?!\\d))";
/** Fixo ou celular COM DDD (11 a 99, sem zero final), com ou sem +55 e 0 inicial. */
const PHONE_WITH_AREA = new RegExp(
  `(?<![\\d./])(?:\\+?55[\\s-]?)?(?:\\(\\s?0?([1-9][1-9])\\s?\\)[\\s./-]{0,3}|0?([1-9][1-9])[\\s.-])${NOT_YEARS}(?:([2-5]\\d{3})\\s?-\\s?(\\d{4})|(9)[\\s.-]?(\\d{4})\\s?[-.]?\\s?(\\d{4}))(?![\\d]|/\\d|\\.\\d)`, "g");
/** Rótulo e número separados por marcação de tabela, ênfase ou qualificador. */
const LABELED = new RegExp(
  `(?<!\\p{L})(telefones?|fones?|tel|celular|cel|whatsapp|contatos?|fax)(?:[\\s|:.*/]{1,8}(?:fax|comercial|residencial|institucional|fixo|celular|whatsapp|n[ºo°])?){1,2}[\\s|:.*]{0,4}(?:\\(?\\s?0?[1-9][1-9]\\s?\\)?[\\s.-]{0,2})?${NOT_YEARS}(\\d{4,5})\\s?[-.\\s]?\\s?(\\d{4})(?!\\d)`, "giu");
const NEXT_PHONE = new RegExp(`(\\[contato\\]\\s*(?:ou|e|[/,;])\\s*)(?=${NOT_YEARS}\\d{4,5}[-.\\s]?\\d{4}(?!\\d))`, "g");
const LOCAL = "[\\p{L}\\p{N}._%+'\\\\-]";
const EMAIL_ANY = new RegExp(`(?<!${LOCAL})${LOCAL}{1,120}@[\\p{L}\\p{N}-]{1,63}(?:\\.[\\p{L}\\p{N}-]{1,63})+`, "gu");
const unifyEmails = (text: string): string => text.replace(EMAIL_ANY, "x@x.x");

/** Leva grafias usuais de editor, tabela e PDF às formas que `maskPersonalData` reconhece. Só reescreve; quem omite é a máscara. */
function normalizeForMask(text: string): string {
  const plain = text
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(HTML_TAG, " ").replace(/\*{2,3}/g, "")
    .replace(/\\([\\`*_{}[\]()#+.!@])/g, "$1").replace(/\\-(?=\d)/g, "-")
    // Travessão entre os blocos do próprio identificador (3333–4444, 333–44).
    .replace(/(?<=\d{3}\s?)(?:[\u2010-\u2015\u2212]|&(?:ndash|mdash|#45|#x2d);)(?=\s?\d{2}(?:\d{2})?(?!\d))/g, "-")
    // Hífen ou barra colados à borda do número ganham um espaço: a máscara recusa número colado a eles.
    .replace(/(?<=\d{4})([-/])(?![\d-])/g, " $1").replace(/(?<![\d-])([-/])(?=\(?\d[\d() .-]{7})|\/(?=\()/g, (sep) => `${sep} `)
    .replace(/(?<=[\p{L}\p{N}])\s{1,2}@\s{0,2}(?=[\p{L}\p{N}-]{1,63}\.\p{L})|(?<=[\p{L}\p{N}])@\s{1,2}(?=[\p{L}\p{N}-]{1,63}\.\p{L})/gu, "@");
  return unifyEmails(plain)
    .replace(/(?<!\d|R\$\s?)(\d{3})\s?[.-]?\s?(\d{3})\s?[.-]?\s?(\d{3})(?:\s?-\s?|[/.\s])?(\d{2})(?!\d)/g, "$1.$2.$3-$4")
    .replace(LABELED, "$1 tel: $2-$3")
    .replace(PHONE_WITH_AREA, (_m, p?: string, q?: string, a?: string, b?: string, nine?: string, c?: string, d?: string) => ` (${p ?? q}) ${a ? `${a}-${b}` : `${nine}${c}-${d}`} `);
}

/**
 * A máscara roda ANTES e DEPOIS da normalização: o que ela já omite no original nunca depende da reescrita (que poderia esconder um número ao
 * mudar o caractere vizinho). Antes da primeira passada só se unificam e-mails, para não sobrar parte do endereço.
 */
function maskForSupport(text: string): string {
  const visible = text.replace(/&nbsp;|&#160;/gi, " ").replace(/&#64;|&#x40;|&commat;/gi, "@").replace(/(?<=[\p{L}@.])[\u00AD\u200B-\u200D\u2060\uFEFF]+(?=[\p{L}@.])/gu, "");
  const once = maskPersonalData(normalizeForMask(maskPersonalData(unifyEmails(visible))));
  return maskPersonalData(once.replace(NEXT_PHONE, "$1tel: ")).replace(/ {2}(?=\[contato\])/g, " ").replace(/(?<=\[contato\]) {2}/g, " ");
}

function maskWindow(text: string, maxChars: number): string | null {
  try {
    const cut = text.length > SOURCE_WINDOW_CHARS;
    const masked = maskForSupport(cut ? text.slice(0, SOURCE_WINDOW_CHARS) : text);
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

/** EXP-V21 (E) — a mesma máscara para trechos de anexo/processo enviados ao Tira Dúvidas. `null` = trecho omitido (fail-closed). */
export const maskSupportExcerpt = (text: string, maxChars: number = OPINION_EXCERPT_MAX_CHARS): string | null => maskWindow(text, maxChars);
