/**
 * Minutas da sessão: versão completa e versão curta que cabe no campo de mensagem da plataforma.
 *
 * O limite é do órgão e da plataforma (nada de número fixo no código). A versão curta nunca corta texto no meio nem esconde
 * pendência: comprime por etapas e, se ainda não couber, divide em partes numeradas. São sugestões de redação: não habilitam,
 * não desclassificam e não são ato; o que depende da autoridade fica marcado com [REVISAR].
 */
import type { EngineeringAnalysis } from "./engineering";
import type { ProposalComparison } from "./proposal";
import { contentLength, formatCnpj } from "./textTools";
import { DRAFT_LABEL, type Bidder, type DraftKind, type JudgmentSettings, type Pending } from "./types";

export const REVIEW_NOTICE = "Minuta de apoio, sem valor de decisão. Depende de revisão e de ato da autoridade competente.";
/** Texto que veio de arquivo ou de terceiro não formata o documento gerado. */
export const plain = (s: string): string => s.replace(/[*`]/g, "").replace(/_{2,}/g, "_").replace(/\s+/g, " ").trim();

/** Ponto a tratar, venha da habilitação, da proposta ou da planilha. */
export interface DraftPoint { readonly code: string; readonly ref: string; readonly title: string; readonly problem: string; readonly request: string; readonly where: string }
export const pointOfPending = (p: Pending): DraftPoint => ({
  code: p.code, ref: p.clause ? `item ${p.clause}` : p.page ? `página ${p.page}` : "instrumento", title: plain(p.requirementTitle), problem: plain(p.problem), request: plain(p.request),
  where: p.evidences.slice(0, 2).map((e) => `${plain(e.fileName)}, página ${e.page}`).join("; "),
});
const RELEVANT = ["divergencia", "risco", "conferir"];
export const pointsOfProposal = (c: ProposalComparison | null, e: EngineeringAnalysis | null): DraftPoint[] => [
  ...(c?.points ?? []).filter((p) => RELEVANT.includes(p.severity)).map((p) => ({ code: p.code, ref: plain(p.item), title: p.field, problem: plain(p.message), request: `Esclarecer ou corrigir: ${p.field.toLowerCase()}.`, where: "" })),
  ...(e?.points ?? []).filter((p) => RELEVANT.includes(p.severity)).map((p) => ({ code: p.code, ref: "planilha", title: p.area, problem: plain(p.message), request: "Demonstrar a composição ou corrigir a planilha.", where: "" })),
];
export const isProposalDraft = (k: DraftKind): boolean => k === "aceitacao" || k === "desclassificacao";

export interface DraftInput {
  readonly kind: DraftKind; readonly bidder: Bidder; readonly settings: JudgmentSettings; readonly points: readonly DraftPoint[];
  /** O que falta verificar. Com qualquer lacuna, o texto nunca diz que não há pontos abertos. */
  readonly gaps: readonly string[];
  /** Orientação de apoio que só cabe na minuta completa, fora da mensagem para a plataforma. */
  readonly note?: string;
}

const who = (b: Bidder): string => `${plain(b.name)}, CNPJ ${formatCnpj(b.cnpj)}`;
const notice = (s: JudgmentSettings): string => (s.noticeNumber ? plain(s.noticeNumber) : "[REVISAR: número do certame]");
const asks = (k: DraftKind): boolean => k === "diligencia" || k === "esclarecimento";

export function fullDraft(i: DraftInput): string {
  const head = [`# ${DRAFT_LABEL[i.kind]}`, "", `Certame: ${notice(i.settings)}`, "", `Licitante: ${who(i.bidder)}`, ""];
  const gaps = i.gaps.length && !asks(i.kind) ? ["**A verificação não está concluída.** Resolva antes de usar esta minuta:", "", ...i.gaps.map((g) => `- ${g}`), "", ...(i.note ? [i.note, ""] : [])] : [];
  const list = i.points.flatMap((p) => [`## ${p.code}. ${p.title} (${p.ref})`, "", p.problem, ...(p.where ? ["", `Onde foi visto: ${p.where}.`] : []), ...(asks(i.kind) ? ["", `Pedido: ${p.request}`] : []), ""]);
  const none = (open: string, closed: string) => (i.points.length ? open : i.gaps.length ? "" : closed);
  const body: Record<DraftKind, string[]> = {
    diligencia: ["Na verificação dos documentos foram identificados os pontos abaixo. Pede-se a manifestação do licitante.", "", ...list, "Prazo para resposta: [REVISAR: prazo e forma de envio]", "", "Fundamento: art. 64 da Lei nº 14.133/2021 e [REVISAR: item do instrumento]."],
    esclarecimento: ["Para concluir a verificação, pede-se esclarecimento sobre os pontos abaixo.", "", ...list, "Prazo para resposta: [REVISAR: prazo e forma de envio]"],
    habilitacao: [none("Há pendências abertas. Resolva-as antes de usar esta minuta.", "Nenhuma pendência está aberta na verificação registrada."), "", ...list, "Ressalvas, se houver: [REVISAR: descrever ou retirar]", "", "Decisão: [REVISAR: decisão, motivação e autoridade competente]"],
    inabilitacao: ["Pontos levantados na verificação, para a motivação da autoridade.", "", ...list, "Diligência realizada: [REVISAR: descrever ou justificar por que não cabe]", "", "Decisão: [REVISAR: decisão, motivação e autoridade competente]"],
    aceitacao: [none("Há pontos abertos na proposta. Resolva-os antes de usar esta minuta.", "Nenhum ponto está aberto na comparação registrada."), "", ...list, "Aceitabilidade do preço e exequibilidade: [REVISAR: avaliação da autoridade]", "", "Ressalvas, se houver: [REVISAR: descrever ou retirar]", "", "Decisão: [REVISAR: decisão, motivação e autoridade competente]"],
    desclassificacao: ["Pontos levantados na proposta, para a motivação da autoridade.", "", ...list, "Oportunidade de correção ou demonstração de exequibilidade: [REVISAR: descrever]", "", "Decisão: [REVISAR: decisão, motivação e autoridade competente]"],
    suspensao: ["A sessão é suspensa para tratar dos pontos abaixo.", "", ...list, "Motivo da suspensão: [REVISAR: completar]", "", "Retomada: [REVISAR: data, horário e canal]"],
    convocacao: ["Convoca-se o licitante para a providência abaixo.", "", ...list, "Providência: [REVISAR: documento, proposta ajustada ou assinatura]", "", "Prazo e canal: [REVISAR: conforme o instrumento]"],
  };
  return [...head, ...gaps, ...body[i.kind], "", REVIEW_NOTICE].join("\n").replace(/\n{3,}/g, "\n\n");
}

const ABBREVIATION = /(?:^|[\s(])(?:arts?|inc|incs|n|n[ºo]|al|par|fls?|p[áa]gs?|p|ex|cf|sr|sra|dr|dra|ltda|cia|obs|ref|s\.a|s\/a|\d)\.$/i;
/** Primeira frase completa: não corta em abreviatura nem deixa parêntese aberto. */
export function firstSentence(s: string): string {
  const t = s.trim();
  for (const m of t.matchAll(/[.!?](?=\s+["“(]?[\p{Lu}\d]|$)/gu)) {
    const part = t.slice(0, m.index + 1); if (m[0] === "." && ABBREVIATION.test(part) && part.length < t.length) continue;
    if ((part.match(/\(/g) ?? []).length === (part.match(/\)/g) ?? []).length) return part;
  }
  return t;
}

/** Do texto inteiro ao mínimo: código, referência e assunto nunca saem; o que sai é listado para quem usa. */
const LEVELS: readonly { readonly line: (p: DraftPoint, ask: boolean) => string; readonly lost: string }[] = [
  { line: (p, ask) => `${p.code} (${p.ref}): ${p.title}. ${p.problem}${ask ? ` ${p.request}` : ""}`, lost: "" },
  { line: (p) => `${p.code} (${p.ref}): ${p.title}. ${p.problem}`, lost: "o pedido específico" },
  { line: (p) => `${p.code} (${p.ref}): ${p.title}. ${firstSentence(p.problem)}`, lost: "o pedido específico e parte da explicação" },
  { line: (p) => `${p.code} (${p.ref}): ${p.title}.`, lost: "o pedido e a explicação" },
];

export interface ShortDraft { readonly parts: readonly string[]; readonly fits: boolean; readonly omitted: readonly string[] }
/** Divide em partes numeradas antes de encurtar. Só encurta o ponto que, sozinho, não cabe em uma mensagem. */
export function shortDraft(i: DraftInput): ShortDraft {
  const limit = i.settings.messageLimit, ask = asks(i.kind);
  const intro = ask ? `${plain(i.bidder.name)}: pede-se manifestação sobre:` : `${DRAFT_LABEL[i.kind]}, ${plain(i.bidder.name)}:`, end = ask ? "Prazo: [REVISAR]." : i.kind === "suspensao" ? "Retomada: [REVISAR]." : i.kind === "convocacao" ? "Prazo e canal: [REVISAR]." : "Decisão: [REVISAR].";
  const compose = (lines: readonly string[], tag = "") => [`${tag}${intro}`, ...lines, end].join("\n"), size = (lines: readonly string[], tag = "") => contentLength(compose(lines, tag));
  const gapLine = i.gaps.length && !ask ? [`Verificação não concluída: ${i.gaps.join("; ")}.`] : [], fits = (n: number) => limit === null || n <= limit;
  if (!i.points.length) { const lines = gapLine.length ? gapLine : ["Sem pontos abertos na verificação registrada."]; return { parts: [compose(lines)], fits: fits(size(lines)), omitted: [] }; }
  const whole = [...gapLine, ...i.points.map((p) => LEVELS[0].line(p, ask))]; if (fits(size(whole))) return { parts: [compose(whole)], fits: true, omitted: [] };
  const room = "(00/00) ", omitted: string[] = []; let fit = true;
  const lines = [...gapLine, ...i.points.map((p) => {
    const n = LEVELS.findIndex((l) => fits(size([l.line(p, ask)], room))); if (n < 0) fit = false;
    const level = LEVELS[n < 0 ? 3 : n]; if (level.lost) omitted.push(`${p.code}: ficou fora ${level.lost}.`); return level.line(p, ask);
  })];
  const groups: string[][] = [[]];
  for (const line of lines) { const g = groups[groups.length - 1]; if (!g.length || fits(size([...g, line], room))) g.push(line); else groups.push([line]); }
  const parts = groups.length === 1 ? [compose(groups[0])] : groups.map((g, k) => compose(g, `(${k + 1}/${groups.length}) `));
  return { parts, fits: fit && groups.length <= 99 && parts.every((t) => fits(contentLength(t))), omitted };
}

export const PART_SEPARATOR = "\n\n---\n\n";
export interface LengthCheck { readonly length: number; readonly limit: number | null; readonly exceeds: boolean }
/** Cada parte é uma mensagem; a contagem é por caractere visível, e quebra de linha conta um. */
export function checkLength(short: string, limit: number | null): LengthCheck[] {
  return short.replace(/\r\n/g, "\n").split(PART_SEPARATOR).map((t) => { const length = contentLength(t); return { length, limit, exceeds: limit !== null && length > limit }; });
}
