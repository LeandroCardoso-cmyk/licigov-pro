/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — lógica pura da mesa de trabalho da minuta (sem DOM): atualidade em linguagem do servidor, pendências da minuta aberta e
 * localização do trecho. Estado, valor e origem vêm sempre do servidor; aqui só se organiza a leitura.
 */
import type { ProcessReviewData, ReviewRowView } from "@/components/procurement/ProcessReviewPanel";

export type WorkbenchKind = "dfd" | "etp" | "pesquisa_precos" | "tr" | "projeto_basico" | "edital";
export interface CurrencyChangeView { readonly key: string; readonly label: string }
export interface DocumentCurrencyView {
  readonly kind: WorkbenchKind; readonly label: string;
  readonly state: "ABSENT" | "CURRENT" | "OUTDATED" | "ISSUED" | "NOT_VERIFIABLE";
  readonly revision: number | null; readonly contentHash: string | null; readonly updatedAt: string | null;
  readonly composedByTemplate: boolean; readonly humanEdited: boolean;
  readonly changes: readonly CurrencyChangeView[]; readonly unaffectedBy?: readonly CurrencyChangeView[]; readonly changedExcerpts: readonly string[];
  readonly base: { readonly document: WorkbenchKind; readonly label: string; readonly usedRevision: number; readonly currentRevision: number | null; readonly stale: boolean; readonly changedExcerpts: readonly string[] } | null;
  readonly suggestions: { readonly executionId: string; readonly count: number; readonly reusable: boolean; readonly reason: string | null } | null;
  readonly updateFirst: WorkbenchKind | null; readonly reason: string | null;
  readonly notes?: ReadonlyArray<{ readonly code: string; readonly text: string; readonly excerpt: string | null; readonly document: WorkbenchKind | null }>;
}

export const SHORT_LABEL: Readonly<Record<WorkbenchKind, string>> = { dfd: "DFD", etp: "ETP", pesquisa_precos: "Pesquisa de Preços", tr: "TR", projeto_basico: "Projeto Básico", edital: "Edital" };
export type WorkbenchStage = "dfd" | "etp" | "price" | "tr" | "projeto_basico" | "edital";
export const STAGE_OF: Readonly<Record<WorkbenchKind, WorkbenchStage>> = { dfd: "dfd", etp: "etp", pesquisa_precos: "price", tr: "tr", projeto_basico: "projeto_basico", edital: "edital" };

/** Situação do rascunho em linguagem do servidor; minuta nunca é apresentada como documento emitido. */
export const DRAFT_STATUS_LABEL: Readonly<Record<string, string>> = { rascunho: "Minuta", em_revisao: "Minuta em revisão", aprovado: "Minuta revisada", rejeitado: "Minuta devolvida" };

const join = (items: readonly string[]): string => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} e ${items[items.length - 1]}`;

/** Selo curto ao lado do título. Falha de leitura nunca vira "atual". */
export function currencyChip(c: DocumentCurrencyView | null | undefined): { readonly label: string; readonly tone: "ok" | "warn" | "neutral" } | null {
  if (!c || c.state === "ABSENT") return null;
  if (c.state === "CURRENT") return c.unaffectedBy?.length ? { label: "Texto atual, com registro novo no processo", tone: "neutral" } : { label: "Atual com as fontes", tone: "ok" };
  if (c.state === "OUTDATED") return { label: "Desatualizada", tone: "warn" };
  if (c.state === "ISSUED") return { label: "Igual à versão emitida", tone: "ok" };
  return { label: "Atualidade não verificada", tone: "neutral" };
}

export function outdatedSummary(c: DocumentCurrencyView): string {
  const base = c.base?.stale
    ? `Esta minuta usa a versão ${c.base.usedRevision} do documento ${c.base.label}${c.base.currentRevision && c.base.currentRevision !== c.base.usedRevision ? `; a atual é a ${c.base.currentRevision}` : ", que mudou"}.` : "";
  // A base já explicada acima não se repete na lista do que mudou.
  const others = c.changes.filter((x) => !(c.base?.stale && x.key.startsWith("preliminary:"))).map((x) => x.label);
  return [base, others.length ? `Mudou depois da elaboração: ${join(others)}.` : ""].filter(Boolean).join(" ");
}

/** O que a pessoa precisa saber ANTES de atualizar. Vazio ⇒ a atualização não retira nada. */
export function updateConsequences(c: DocumentCurrencyView): string[] {
  const out: string[] = [];
  if (c.suggestions && !c.suggestions.reusable && c.suggestions.count > 0) {
    const n = c.suggestions.count;
    out.push(`${n === 1 ? "1 sugestão da IA ainda não conferida sai" : `${n} sugestões da IA ainda não conferidas saem`} do texto${c.suggestions.reason ? `, porque ${c.suggestions.reason}` : ""}. O que já foi registrado no processo permanece.`);
  }
  if (c.humanEdited) out.push("Há alterações feitas por pessoa nesta minuta: a atualização pede a sua confirmação antes de substituí-las.");
  return out;
}

/** Aviso mostrado junto das ações de baixar. `null` ⇒ nada a avisar. */
export function exportCurrencyNote(c: DocumentCurrencyView | null | undefined): string | null {
  if (!c || c.state === "ABSENT" || c.state === "CURRENT" || c.state === "ISSUED") return null;
  return c.state === "OUTDATED"
    ? "Minuta desatualizada: o arquivo sai com esse aviso na primeira página."
    : "Não foi possível confirmar se esta minuta corresponde às fontes atuais.";
}

/** Aviso antes de exportar uma revisão exata: versão anterior, ou a vigente desatualizada. */
export function snapshotExportNote(revision: number, currentRevision: number, c: DocumentCurrencyView | null | undefined): string | null {
  return revision < currentRevision ? `Você escolheu a versão ${revision}, anterior à vigente (${currentRevision}). O arquivo sai com esse aviso na primeira página.` : exportCurrencyNote(c);
}

// ── Pendências da minuta aberta ──────────────────────────────────────────────

export const openRowsOf = (data: Pick<ProcessReviewData, "rows"> | null | undefined, kind: WorkbenchKind): ReviewRowView[] =>
  (data?.rows ?? []).filter((r) => r.open && r.documents.some((d) => d.kind === kind));

export const otherDocumentsOf = (row: ReviewRowView, kind: WorkbenchKind): string[] => row.documents.filter((d) => d.kind !== kind).map((d) => SHORT_LABEL[d.kind]);

const MARK = /\[REVISAR:[^\]]*\]/g;
const norm = (s: string): string => s.replace(/\s+/g, " ").trim().toLocaleLowerCase("pt-BR");
/** Citação de documento oficial: o marcador traz o nome por extenso. */
const REFERENCE_TEXT: Readonly<Record<string, string>> = {
  "doc:DFD": "documento de formalização", "doc:ETP": "estudo técnico preliminar", "doc:TR": "termo de referência", "doc:PESQUISA": "pesquisa de preços", "doc:PROJETO_BASICO": "projeto básico",
};

/** Posições, no texto exibido, dos marcadores desta informação. Casa pelo nome da informação; sem correspondência ⇒ vazio (nada é adivinhado). */
export function markerRangesFor(text: string, row: Pick<ReviewRowView, "key" | "label" | "value">): { readonly start: number; readonly end: number }[] {
  const wanted = [REFERENCE_TEXT[row.key] ?? norm(row.label), row.value ? norm(row.value).slice(0, 60) : ""].filter((s) => s.length >= 3);
  const out: { start: number; end: number }[] = [];
  for (const m of text.matchAll(MARK)) {
    const body = norm(m[0]);
    // Nome de uma palavra só ("Prazo") não casa com informação mais específica ("prazo de entrega").
    if (wanted.some((w) => { const at = body.indexOf(w); return at >= 0 && (w.includes(" ") || !/^ d(?:e|a|o|as|os) /.test(body.slice(at + w.length))); })) out.push({ start: m.index, end: m.index + m[0].length });
  }
  return out;
}
