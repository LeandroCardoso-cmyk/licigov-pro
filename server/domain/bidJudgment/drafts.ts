/**
 * Minutas da sessão: versão completa e versão curta que cabe no campo de mensagem da plataforma.
 *
 * O limite é do órgão e da plataforma (nada de número fixo no código). A versão curta nunca corta texto no meio nem esconde
 * pendência: comprime por etapas e, se ainda não couber, divide em partes numeradas. São sugestões de redação: não habilitam,
 * não desclassificam e não são ato; o que depende da autoridade fica marcado com [REVISAR].
 */
import { contentLength, formatCnpj } from "./textTools";
import { DRAFT_LABEL, type Bidder, type DraftKind, type JudgmentSettings, type Pending } from "./types";

export const REVIEW_NOTICE = "Minuta de apoio, sem valor de decisão. Depende de revisão e de ato da autoridade competente.";

export interface DraftInput { readonly kind: DraftKind; readonly bidder: Bidder; readonly settings: JudgmentSettings; readonly pendings: readonly Pending[] }

const ref = (p: Pending): string => (p.clause ? `item ${p.clause}` : p.page ? `página ${p.page}` : "instrumento");
const who = (b: Bidder): string => `${b.name}, CNPJ ${formatCnpj(b.cnpj)}`;
const notice = (s: JudgmentSettings): string => (s.noticeNumber ? s.noticeNumber : "[REVISAR: número do certame]");
const evidenceLine = (p: Pending): string => p.evidences.slice(0, 2).map((e) => `${e.fileName}, página ${e.page}`).join("; ");

export function fullDraft(i: DraftInput): string {
  const head = [`# ${DRAFT_LABEL[i.kind]}`, "", `Certame: ${notice(i.settings)}`, `Licitante: ${who(i.bidder)}`, ""];
  const list = i.pendings.flatMap((p) => [
    `## ${p.code}. ${p.requirementTitle} (${ref(p)})`, "", p.problem, ...(evidenceLine(p) ? ["", `Onde foi visto: ${evidenceLine(p)}.`] : []),
    ...(i.kind === "diligencia" || i.kind === "esclarecimento" ? ["", `Pedido: ${p.request}`] : []), "",
  ]);
  const body: Record<DraftKind, string[]> = {
    diligencia: ["Na verificação dos documentos foram identificados os pontos abaixo. Pede-se a manifestação do licitante.", "", ...list, "Prazo para resposta: [REVISAR: prazo e forma de envio]", "Fundamento: art. 64 da Lei nº 14.133/2021 e [REVISAR: item do instrumento]."],
    esclarecimento: ["Para concluir a verificação, pede-se esclarecimento sobre os pontos abaixo.", "", ...list, "Prazo para resposta: [REVISAR: prazo e forma de envio]"],
    habilitacao: [i.pendings.length ? "Há pendências abertas. Resolva-as antes de usar esta minuta." : "Nenhuma pendência está aberta na verificação registrada.", "", ...list, "Decisão: [REVISAR: decisão, motivação e autoridade competente]"],
    inabilitacao: ["Pontos levantados na verificação, para a motivação da autoridade.", "", ...list, "Diligência realizada: [REVISAR: descrever ou justificar por que não cabe]", "Decisão: [REVISAR: decisão, motivação e autoridade competente]"],
    aceitacao: [i.pendings.length ? "Há pontos abertos na proposta. Resolva-os antes de usar esta minuta." : "Nenhum ponto está aberto na comparação registrada.", "", ...list, "Aceitabilidade do preço e exequibilidade: [REVISAR: avaliação da autoridade]", "Decisão: [REVISAR: decisão, motivação e autoridade competente]"],
    desclassificacao: ["Pontos levantados na proposta, para a motivação da autoridade.", "", ...list, "Oportunidade de correção ou demonstração de exequibilidade: [REVISAR: descrever]", "Decisão: [REVISAR: decisão, motivação e autoridade competente]"],
  };
  return [...head, ...body[i.kind], "", REVIEW_NOTICE].join("\n").replace(/\n{3,}/g, "\n\n");
}

const firstSentence = (s: string): string => { const m = /^.*?[.!?](?=\s|$)/s.exec(s.trim()); return (m ? m[0] : s).trim(); };
const asks = (k: DraftKind): boolean => k === "diligencia" || k === "esclarecimento";

/** Do mais explicativo ao mínimo: código, exigência e cláusula nunca saem. */
const LEVELS: readonly ((p: Pending) => string)[] = [
  (p) => `${p.code} (${ref(p)}): ${p.requirementTitle}. ${p.problem} ${p.request}`,
  (p) => `${p.code} (${ref(p)}): ${p.requirementTitle}. ${p.problem}`,
  (p) => `${p.code} (${ref(p)}): ${p.requirementTitle}. ${firstSentence(p.problem)}`,
  (p) => `${p.code} (${ref(p)}): ${p.requirementTitle}.`,
];

export interface ShortDraft { readonly parts: readonly string[]; readonly level: number; readonly fits: boolean }

export function shortDraft(i: DraftInput): ShortDraft {
  const limit = i.settings.messageLimit;
  const intro = asks(i.kind) ? `${i.bidder.name}: pede-se manifestação sobre:` : `${DRAFT_LABEL[i.kind]}, ${i.bidder.name}:`;
  const end = asks(i.kind) ? "Prazo: [REVISAR]." : "Decisão: [REVISAR].";
  const compose = (lines: readonly string[], tag = "") => [`${tag}${intro}`, ...lines, end].join("\n");
  if (i.pendings.length === 0) { const t = compose(["Sem pontos abertos na verificação registrada."]); return { parts: [t], level: 0, fits: limit === null || contentLength(t) <= limit }; }
  for (const [n, f] of LEVELS.entries()) {
    const t = compose(i.pendings.map(f)); if (limit === null || contentLength(t) <= limit) return { parts: [t], level: n, fits: true };
  }
  // Não coube nem no mínimo: divide sem partir pendência, no nível mais explicativo que caiba em cada parte.
  for (const n of [2, 3]) {
    const groups: string[][] = [[]]; const room = "(00/00) ";
    let possible = true;
    for (const line of i.pendings.map(LEVELS[n])) {
      const g = groups[groups.length - 1];
      if (contentLength(compose([...g, line], room)) <= limit!) { g.push(line); continue; }
      if (contentLength(compose([line], room)) > limit!) { possible = false; break; }
      if (g.length === 0) g.push(line); else groups.push([line]);
    }
    if (possible && groups.length <= 99) return { parts: groups.map((g, k) => compose(g, `(${k + 1}/${groups.length}) `)), level: n, fits: true };
  }
  return { parts: [compose(i.pendings.map(LEVELS[3]))], level: 3, fits: false };
}

export const PART_SEPARATOR = "\n\n---\n\n";
export interface LengthCheck { readonly length: number; readonly limit: number | null; readonly exceeds: boolean }
/** Cada parte é uma mensagem; a contagem é por caractere visível, e quebra de linha conta um. */
export function checkLength(short: string, limit: number | null): LengthCheck[] {
  return short.replace(/\r\n/g, "\n").split(PART_SEPARATOR).map((t) => { const length = contentLength(t); return { length, limit, exceeds: limit !== null && length > limit }; });
}
