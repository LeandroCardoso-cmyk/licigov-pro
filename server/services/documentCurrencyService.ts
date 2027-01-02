/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — leitura da ATUALIDADE das cinco minutas da jornada. Reúne, sem detector paralelo:
 *  - minuta composta por modelo: `inspectTemplateReview` (a MESMA revalidação canônica da emissão, em modo de inspeção);
 *  - minuta do gerador anterior: digest de fontes (`getEditalSourceState` / `getAuthoringSourceState`).
 * Não grava, não recompõe, não chama IA e não altera a situação do documento. Restrito ao órgão.
 */
import { TRPCError } from "@trpc/server";
import { getDraftById, listDraftEditHashes, listDraftEditsWithContent } from "../db/draftRevisions";
import { getLatestEmittedByOrigin } from "../db/officialDocuments";
import { getGeneratedDocumentByKind, getProcess } from "../db/procurement";
import {
  changedExcerpts, changeLabel, CURRENCY_DOCUMENT_LABEL, distinctChanges, type CurrencyBase, type CurrencyChange, type DocumentCurrency,
} from "../domain/documentCurrency";
import { resolveDraftSnapshot } from "../domain/draftSnapshotPackage";
import { draftContentHash } from "../domain/generatedDocument";
import { assessDraftHistory } from "../domain/institutionalTemplates/preliminaryReference";
import { catalogNote, draftReadingNotes, type DraftReadingNote } from "../domain/draftReadingNotes";
import type { ProcessDocument } from "../domain/processReview";
import { documentsInJourney } from "../domain/definitionDocument";
import { getDefinitionDocumentState } from "./definitionDocumentService";
import { loadApprovedContextItems } from "./authoring/authoringContext";
import { describeAssistedDraft } from "./authoring/assistedDraftService";
import type { TemplatePorts } from "./institutionalTemplates/ports";
import { inspectTemplateReview, type TemplateReviewState } from "./institutionalTemplates/templateCompositionService";
import { serviceLogger } from "./observabilityService";
import { getAuthoringSourceState, getEditalSourceState } from "./procurementProcessService";

const log = serviceLogger("DocumentCurrency");
const humanEdited = (d: { readonly sources?: readonly string[] | null }): boolean => (d.sources ?? []).some((s) => s === "edicao_humana" || s === "edicao_manual");
/** Nasceu do modelo? A edição manual do DFD regrava as marcas de origem: nesse caso o registro de composição (M1) é quem responde. */
const fromTemplate = (kind: ProcessDocument, d: { readonly sources?: readonly string[] | null }): boolean =>
  (d.sources ?? []).includes("origem:template") || (kind === "dfd" && humanEdited(d));
const DOMAIN = "processo_licitatorio";
const BASE_DOCUMENT: Readonly<Record<string, ProcessDocument>> = { TR: "tr", ETP: "etp", DFD: "dfd", PESQUISA: "pesquisa_precos", PROJETO_BASICO: "projeto_basico" };
type Scope = { readonly organizationId: number; readonly processId: string; readonly correlationId: string };
type DraftRow = NonNullable<Awaited<ReturnType<typeof getGeneratedDocumentByKind>>>;

async function revisionOf(organizationId: number, draftId: string, content: string): Promise<number | null> {
  const d = await getDraftById(organizationId, draftId);
  if (!d || d.content !== content) return null;
  return assessDraftHistory(await listDraftEditHashes(organizationId, draftId), draftContentHash(content), { governedOrigin: d.authorUserId !== null }).revision;
}

/** Minuta usada como base: versão usada × vigente e os trechos novos, lidos do histórico preservado. */
async function baseOf(p: Scope, ref: NonNullable<TemplateReviewState["preliminaryReferences"]>[number], changed: boolean): Promise<CurrencyBase | null> {
  const document = BASE_DOCUMENT[ref.kind];
  if (!document) return null;
  const d = await getDraftById(p.organizationId, ref.documentId);
  if (!d || d.processId !== p.processId) return { document, label: CURRENCY_DOCUMENT_LABEL[document], usedRevision: ref.revision, currentRevision: null, stale: true, changedExcerpts: [] };
  const entries = await listDraftEditsWithContent(p.organizationId, d.id);
  const governedOrigin = d.authorUserId !== null;
  const currentRevision = assessDraftHistory(entries, draftContentHash(d.content), { governedOrigin }).revision;
  const stale = ref.stale || changed || (currentRevision !== null && currentRevision !== ref.revision);
  const used = stale ? resolveDraftSnapshot({ currentContent: d.content, entries, governedOrigin, revision: ref.revision }) : null;
  return { document, label: CURRENCY_DOCUMENT_LABEL[document], usedRevision: ref.revision, currentRevision, stale, changedExcerpts: used?.ok ? changedExcerpts(used.snapshot.content, d.content) : [] };
}

/** Registro de composição que não permite comparar: a situação é "não verificada", nunca "atual". */
const UNVERIFIABLE = new Set(["MANIFEST_INVALID", "MANIFEST_HASH_MISMATCH", "CROSS_TENANT_REFERENCE", "REFERENCE_NOT_PINNED"]);

function changesOf(state: TemplateReviewState): CurrencyChange[] {
  const out: CurrencyChange[] = (state.changedAuthorities ?? []).map(changeLabel);
  for (const r of state.preliminaryReferences ?? []) if (r.stale) out.push(changeLabel(`preliminary:${r.kind}`));
  for (const i of state.revalidation.issues) {
    if (i.code === "SOURCE_UNAVAILABLE" && !out.length) out.push(i.path.includes(":") ? changeLabel(i.path) : changeLabel(`official:${i.path}`));
    if (i.code === "SOURCE_CHANGED" && !out.length) out.push({ key: "source:process", label: "Dados registrados no processo" });
    if (i.code === "COMPOSITION_DRIFT") out.push({ key: "presentation", label: "Redação do modelo com os dados atuais" });
  }
  return distinctChanges(out);
}

async function templateCurrency(ports: TemplatePorts, p: Scope, kind: ProcessDocument, draft: DraftRow, object: string, base: DocumentCurrency): Promise<DocumentCurrency> {
  const state = await inspectTemplateReview(ports, { organizationId: p.organizationId, processId: p.processId, draftId: draft.id, content: draft.content });
  if (!state.composedByTemplate) return generatedCurrency(p, kind, draft, object, base);
  const found = changesOf(state);
  if (!found.length && state.revalidation.issues.some((i) => UNVERIFIABLE.has(i.code))) {
    return { ...base, composedByTemplate: true, humanEdited: humanEdited(draft), state: "NOT_VERIFIABLE", reason: "O registro de composição desta minuta não permite a comparação. Atualize a minuta antes de usar." };
  }
  // Registro novo no processo que não muda o texto desta minuta não é alarme: aparece só como informação.
  const quiet = state.sameComposedText === true && found.every((c) => c.key.startsWith("source:"));
  const changes = quiet ? [] : found;
  const ref = (state.preliminaryReferences ?? [])[0];
  const baseView = ref ? await baseOf(p, ref, changes.some((c) => c.key === `preliminary:${ref.kind}`)) : null;
  const assist = await describeAssistedDraft(ports, { organizationId: p.organizationId, processId: p.processId, documentKind: kind, aiNarratives: state.aiNarratives, available: false });
  return {
    ...base, composedByTemplate: true, changes, ...(quiet && found.length ? { unaffectedBy: found } : {}), base: baseView, state: changes.length || baseView?.stale ? "OUTDATED" : "CURRENT",
    humanEdited: humanEdited(draft), changedExcerpts: changes.length ? (state.changedExcerpts?.length ? state.changedExcerpts : baseView?.changedExcerpts ?? []) : [],
    suggestions: assist.executionId ? { executionId: assist.executionId, count: assist.suggestions, reusable: assist.current, reason: assist.changeReason ?? null } : null,
  };
}

async function generatedCurrency(p: Scope, kind: ProcessDocument, draft: DraftRow, object: string, base: DocumentCurrency): Promise<DocumentCurrency> {
  const unknown = (reason: string): DocumentCurrency => ({ ...base, state: "NOT_VERIFIABLE", reason });
  if ((draft.sources ?? []).includes("origem:import")) return unknown("Documento importado: compare com a origem ao revisar.");
  if (kind === "dfd" || kind === "pesquisa_precos" || kind === "projeto_basico") return unknown("Minuta sem modelo institucional: a comparação com os dados atuais é feita na leitura.");
  const s = kind === "edital"
    ? await getEditalSourceState({ organizationId: p.organizationId, processId: p.processId, object })
    : await getAuthoringSourceState({ organizationId: p.organizationId, processId: p.processId, kind, object });
  if (s.state === "source_changed") {
    const changes = s.changedSources.map((c) => ({ key: `source:${c.key}`, label: c.label }));
    return { ...base, state: "OUTDATED", changes: changes.length ? changes : [{ key: "source:process", label: "Documentos ou dados usados na elaboração" }] };
  }
  return s.state === "current" ? { ...base, state: "CURRENT" } : unknown("A origem desta minuta não permite a comparação automática.");
}

/** Observações de leitura: falha aqui não muda a situação da minuta. */
async function readingNotes(p: Scope, kind: ProcessDocument, content: string): Promise<DraftReadingNote[]> {
  try {
    const own = draftReadingNotes(kind, content, kind === "tr" ? { etp: (await getGeneratedDocumentByKind(p.processId, p.organizationId, "etp"))?.content ?? null } : {});
    if (kind !== "tr" && kind !== "projeto_basico" && kind !== "edital") return own;
    const { approvedItems } = await loadApprovedContextItems({ organizationId: p.organizationId, processId: p.processId });
    const open = approvedItems.filter((i) => !i.confirmedCatalogCode);
    const suggested = open.filter((i) => i.suggestedCatalogCode).length;
    return [...own, ...catalogNote({ total: approvedItems.length, confirmed: approvedItems.length - open.length, suggested, withoutSuggestion: open.length - suggested }, content)];
  } catch (err) {
    log.warn("draft_reading_notes_unavailable", { organizationId: p.organizationId, processId: p.processId, kind, correlationId: p.correlationId, error: err instanceof Error ? err.message : "erro" });
    return [];
  }
}

export async function getDocumentCurrency(ports: TemplatePorts | null, p: Scope & { readonly kind: ProcessDocument }, known?: { readonly object: string }): Promise<DocumentCurrency> {
  const object = known?.object ?? (await getProcess(p.processId, p.organizationId))?.object;
  if (object === undefined) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
  const draft = await getGeneratedDocumentByKind(p.processId, p.organizationId, p.kind);
  const empty: DocumentCurrency = {
    kind: p.kind, label: CURRENCY_DOCUMENT_LABEL[p.kind], state: "ABSENT", revision: null, contentHash: null, updatedAt: null, composedByTemplate: false, humanEdited: false,
    changes: [], changedExcerpts: [], base: null, suggestions: null, updateFirst: null, reason: null, notes: [],
  };
  if (!draft || !draft.content.trim()) return empty;
  const contentHash = draftContentHash(draft.content);
  let base: DocumentCurrency = { ...empty, contentHash, updatedAt: draft.updatedAt ? new Date(draft.updatedAt).toISOString() : null };
  try {
    base = { ...base, revision: await revisionOf(p.organizationId, draft.id, draft.content) };
    const emitted = await getLatestEmittedByOrigin(p.organizationId, DOMAIN, p.processId, p.kind);
    if (emitted && draftContentHash(emitted.content) === contentHash) return { ...base, state: "ISSUED" };
    base = { ...base, notes: await readingNotes(p, p.kind, draft.content) };
    if (!fromTemplate(p.kind, draft)) return await generatedCurrency(p, p.kind, draft, object, base);
    return ports ? await templateCurrency(ports, p, p.kind, draft, object, base) : { ...base, composedByTemplate: true, state: "NOT_VERIFIABLE", reason: "Os modelos institucionais não estão disponíveis neste ambiente." };
  } catch (err) {
    // Falha de leitura nunca vira "atual": a tela diz que a conferência não foi possível (o arquivo não traz aviso).
    log.warn("document_currency_unavailable", { organizationId: p.organizationId, processId: p.processId, kind: p.kind, correlationId: p.correlationId, error: err instanceof Error ? err.message : "erro" });
    return { ...base, composedByTemplate: fromTemplate(p.kind, draft), state: "NOT_VERIFIABLE", reason: "Não foi possível conferir agora se as fontes desta minuta mudaram." };
  }
}

/** As minutas da jornada que o processo adota (o Projeto Básico só quando pertinente), com a ordem de atualização: quem usa outra minuta como base só se atualiza depois dela. */
export async function getProcessCurrency(ports: TemplatePorts | null, p: Scope): Promise<DocumentCurrency[]> {
  const process = await getProcess(p.processId, p.organizationId);
  if (!process) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
  const kinds = documentsInJourney(await getDefinitionDocumentState(p.organizationId, p.processId));
  const all = await Promise.all(kinds.map((kind) => getDocumentCurrency(ports, { ...p, kind }, { object: process.object })));
  return all.map((c) => {
    const upstream = c.state === "OUTDATED" && c.base ? all.find((o) => o.kind === c.base!.document) : undefined;
    return upstream?.state === "OUTDATED" ? { ...c, updateFirst: upstream.kind } : c;
  });
}
