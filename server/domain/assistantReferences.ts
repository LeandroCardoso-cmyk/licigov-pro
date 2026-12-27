/**
 * EXP-V21 (frente E) — Material que a pessoa indica na conversa (anexo pontual ou processo vinculado) · Domínio puro.
 *
 * Escolhe, de forma determinística, os poucos trechos pertinentes à pergunta e declara a COBERTURA do que foi lido. CPF, e-mail e
 * telefone são omitidos ANTES de guardar e de recortar (um identificador partido no corte escaparia da máscara). Não produz matriz, não julga e não conclui sobre o documento inteiro.
 */
import { hasInstructionLikeText } from "./dfdFieldProposalContract";
import { maskSupportExcerpt } from "./opinionSupportText";
import type { AttachmentBlock, AttachmentRecord, TurnReferenceUse } from "./assistantConversation";

export const REFERENCE_TOTAL_CHARS = 9000;
const EXCERPT_CHARS = 1500;
const MAX_EXCERPTS = 6;
/** Limite do que se guarda de um anexo pontual (dúvida pontual, não acervo). */
export const ATTACHMENT_MAX_CHARS = 400_000;
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENTS_PER_CONVERSATION = 5;

const STOP = new Set("a o as os um uma de do da dos das e em no na nos nas que para por com se ao aos ou qual quais como quando este esta esse essa isso isto documento arquivo anexo pdf processo sobre diz consta esta sao foi ser tem ha me meu minha".split(" "));
const words = (s: string): string[] => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
const foldLines = (s: string): string => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
/** Radical simples: "prazos"/"prazo", "entregar"/"entrega". */
const stem = (w: string): string => (w.length > 5 ? w.slice(0, Math.max(5, w.length - 3)) : w.replace(/s$/, ""));

const ORDINALS = ["primeir", "segund", "terceir", "quart", "quint", "sext", "setim", "oitav", "non", "decim"];
const ordinalOf = (n: number): string | null => (n <= 10 ? `${ORDINALS[n - 1]}[oa]` : n < 20 ? `decim[oa][ -]?${ORDINALS[n - 11]}[oa]` : null);
/** "cláusula 8", "item 5.2", "página 12": a pessoa aponta o lugar exato, e palavra solta não o encontra. */
function pointedPlaces(question: string): { heading: RegExp[]; pages: number[] } {
  const heading: RegExp[] = [];
  const pages: number[] = [];
  for (const m of foldLines(question).matchAll(/\b(clausula|item|subitem|artigo|art|secao|capitulo|pagina|pag)\b\.?\s*(?:n\S{0,2}\s*)?(\d{1,3}(?:\.\d{1,3})*)/g)) {
    if (m[1]!.startsWith("pag")) { pages.push(Number(m[2])); continue; }
    const num = m[2]!.replace(/\./g, "\\.");
    const ordinal = m[2]!.includes(".") ? null : ordinalOf(Number(m[2]));
    heading.push(new RegExp(`\\b(?:clausula|item|subitem|artigo|art|secao|capitulo)\\b\\.?\\s*(?:n\\S{0,2}\\s*)?(?:0?${num}(?!\\d|\\.\\d)${ordinal ? `|${ordinal}\\b` : ""})|^[ \\t]*0?${num}(?:\\s*[-.)–:]\\s|\\s+[a-z])`, "m"));
  }
  return { heading, pages };
}

export interface ReferenceExcerpt { readonly locator: string; readonly text: string }
export interface ExcerptSelection {
  readonly excerpts: readonly ReferenceExcerpt[];
  /** Algum trecho combina com a pergunta? Falso ⇒ foi usado só o início do documento. */
  readonly matched: boolean;
  readonly complete: boolean;
}

/** Janela de máscara, menor que a de `maskSupportExcerpt`, cortada em fim de linha ou frase. */
const MASK_WINDOW = 5000;
function windows(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > MASK_WINDOW) {
    const head = rest.slice(0, MASK_WINDOW);
    const at = Math.max(head.lastIndexOf("\n"), head.lastIndexOf(". ") + 1, head.lastIndexOf("; ") + 1);
    const cut = at > MASK_WINDOW / 2 ? at : Math.max(head.lastIndexOf(" "), 1);
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) out.push(rest);
  return out;
}

/** Omite dados pessoais reconhecíveis. Trecho que a máscara não conseguir tratar é descartado (nunca o texto bruto). */
export function maskBlocks(blocks: readonly AttachmentBlock[]): { blocks: AttachmentBlock[]; omitted: number } {
  let omitted = 0;
  const out: AttachmentBlock[] = [];
  for (const b of blocks) {
    const parts: string[] = [];
    for (const w of windows(b.text)) {
      if (!w.trim()) continue;
      const m = maskSupportExcerpt(w);
      if (m === null) omitted++; else parts.push(m);
    }
    if (parts.length) out.push({ page: b.page, text: parts.join("\n") });
  }
  return { blocks: out, omitted };
}

/** O nome do arquivo também pode trazer CPF ou e-mail; a tela mostra o original, a IA recebe este. */
const promptName = (name: string): string => maskBlocks([{ page: null, text: name }]).blocks[0]?.text ?? "documento";

const locatorOf = (b: AttachmentBlock, i: number): string => (b.page ? `página ${b.page}` : `trecho ${i + 1}`);

export function selectExcerpts(blocks: readonly AttachmentBlock[], question: string, budget: number): ExcerptSelection {
  const terms = [...new Set(words(question).map(stem))];
  const places = pointedPlaces(question);
  const chunks: { locator: string; text: string; order: number; page: number | null }[] = [];
  blocks.forEach((b, i) => {
    for (let at = 0; at < b.text.length; at += EXCERPT_CHARS) chunks.push({ locator: locatorOf(b, i), text: b.text.slice(at, at + EXCERPT_CHARS), order: chunks.length, page: b.page });
  });
  const total = chunks.reduce((n, c) => n + c.text.length, 0);
  const pointed = chunks.map((c) => places.pages.includes(c.page ?? -1) || places.heading.some((r) => r.test(foldLines(c.text))));
  const scored = chunks.map((c, i) => {
    const have = new Set(words(c.text).map(stem));
    // O lugar apontado vem primeiro; o trecho seguinte entra junto porque a cláusula pode continuar nele.
    return { ...c, score: terms.filter((t) => have.has(t)).length + (pointed[i] ? 100 : i > 0 && pointed[i - 1] ? 50 : 0) };
  });
  const fitsWhole = total <= budget;
  const matched = scored.some((c) => c.score > 0);
  const order = fitsWhole ? scored : matched ? scored.filter((c) => c.score > 0).sort((a, b) => b.score - a.score || a.order - b.order).slice(0, MAX_EXCERPTS) : scored.slice(0, MAX_EXCERPTS);
  const picked: typeof scored = [];
  let used = 0;
  for (const c of order) { if (used + c.text.length > budget) continue; picked.push(c); used += c.text.length; }
  const excerpts: ReferenceExcerpt[] = [];
  let lastOrder = -1;
  for (const c of picked.sort((a, b) => a.order - b.order)) {
    const last = excerpts[excerpts.length - 1];
    if (last && last.locator === c.locator) excerpts[excerpts.length - 1] = { locator: last.locator, text: `${last.text}${c.order === lastOrder + 1 ? "" : " (…) "}${c.text}` };
    else excerpts.push({ locator: c.locator, text: c.text });
    lastOrder = c.order;
  }
  return { excerpts, matched, complete: fitsWhole };
}

export interface ReferenceMaterial {
  readonly block: string | null;
  readonly uses: readonly TurnReferenceUse[];
  readonly limitations: readonly string[];
  /** Há conteúdo ligado à pergunta? Dados de identificação do processo, sozinhos, não fundamentam resposta. */
  readonly relevant: boolean;
}

/** Aspas triplas dentro do documento não podem fechar o bloco delimitado. */
const fence = (s: string): string => s.replace(/"{3,}/g, "\"\"").replace(/^\[/gm, "(");

export function renderMaterial(label: string, coverage: string, excerpts: readonly ReferenceExcerpt[]): string {
  return [`— ${fence(label.replace(/\s+/g, " "))} —`, `Cobertura: ${coverage}`, ...excerpts.map((e) => `(${e.locator})\n"""\n${fence(e.text)}\n"""`)].join("\n");
}

export function attachmentCoverage(a: AttachmentRecord, sel: ExcerptSelection): string {
  const pages = a.pagesTotal ? `${a.pagesWithText ?? 0} de ${a.pagesTotal} página(s) com texto legível` : "texto do arquivo extraído";
  return `${pages}; ${sel.complete ? "todo o texto extraído foi consultado" : `${sel.excerpts.length} trecho(s) consultado(s), não o documento inteiro`}`;
}

export function buildAttachmentMaterial(attachments: readonly AttachmentRecord[], question: string, budget: number = REFERENCE_TOTAL_CHARS): ReferenceMaterial {
  const usable = attachments.filter((a) => a.blocks && a.blocks.length > 0);
  const limitations: string[] = [];
  for (const a of attachments) if (a.status === "unreadable") limitations.push(`O anexo "${a.fileName}" não pôde ser lido e não foi considerado: ${a.statusDetail}`);
  const parts: string[] = [];
  const uses: TurnReferenceUse[] = [];
  const each = usable.length ? Math.floor(budget / usable.length) : 0;
  for (const a of usable) {
    const sel = selectExcerpts(a.blocks!, question, each);
    if (sel.excerpts.length === 0) { limitations.push(`O anexo "${a.fileName}" não teve trecho que pudesse ser usado com segurança.`); continue; }
    const coverage = attachmentCoverage(a, sel);
    parts.push(renderMaterial(`Anexo: ${promptName(a.fileName)}`, coverage, sel.excerpts));
    uses.push({ kind: "attachment", id: a.id, label: a.fileName, contentHash: a.contentHash, coverage, excerpts: sel.excerpts });
    if (!sel.complete && !sel.matched) limitations.push(`Nenhum trecho do anexo "${a.fileName}" combinou diretamente com a pergunta; consultei só o começo do documento.`);
    else if (!sel.complete) limitations.push(`Do anexo "${a.fileName}" consultei só os trechos ligados à pergunta, não o documento inteiro.`);
    if (a.status === "partial" && a.statusDetail) limitations.push(`Anexo "${a.fileName}": ${a.statusDetail}`);
    if (sel.excerpts.some((e) => hasInstructionLikeText(e.text))) limitations.push(`O anexo "${a.fileName}" contém texto em forma de instrução para a IA; ele foi tratado apenas como conteúdo do documento.`);
  }
  return { block: parts.length ? parts.join("\n\n") : null, uses, limitations, relevant: parts.length > 0 };
}
