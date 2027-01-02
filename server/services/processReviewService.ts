/**
 * MINUTA-REUSE-01 (E) — revisão consolidada por processo. Só leitura, sobre o motor documental comum: para cada documento, a minuta vigente (ou a
 * prévia, se ainda não houver) diz de que informação depende cada pendência; aqui elas são reunidas em uma linha por informação. Nada é gravado,
 * nenhuma IA é chamada e documento emitido não entra (não muda mais). Restrito ao órgão.
 */
import { TRPCError } from "@trpc/server";
import { getDb } from "../db/connection";
import { getLatestEmittedByOrigin } from "../db/officialDocuments";
import { getGeneratedDocumentByKind, getProcess, lockActiveProcessTx, recordProcessEvent } from "../db/procurement";
import { listContextFacts } from "../db/procurementContext";
import { resolveField, type ContextPath } from "../domain/canonicalProcurementContext";
import { fieldSuggestionKey } from "../domain/institutionalTemplates/assistedDraft";
import { isCatalogV2 } from "../domain/institutionalTemplates/astVersions";
import type { DraftMarkerKind } from "../domain/institutionalTemplates/draftMarkers";
import { authorityEntryOf } from "../domain/institutionalTemplates/editalAuthorityMatrix";
import { labelOfVariable } from "../domain/institutionalTemplates/progressiveDraft";
import { slotPolicy } from "../domain/institutionalTemplates/slotResolution";
import { formatValue2 } from "../domain/institutionalTemplates/valueTypes2";
import type { VariableDef2, VariableSource2 } from "../domain/institutionalTemplates/variableCatalog2";
import { buildProcessReview, type ReviewAction, type ProcessDocument, type ReviewDocumentInput, type ReviewRow } from "../domain/processReview";
import { trParamPath } from "../domain/trStructuredParams";
import { CNPJ_GUIDANCE, IDENTITY_SETTINGS_PLACE, WEBSITE_GUIDANCE } from "@shared/institutionalIdentityRules";
import { documentsInJourney } from "../domain/definitionDocument";
import { getDefinitionDocumentState } from "./definitionDocumentService";
import { supersededConferences } from "./authoring/proposalConferenceService";
import { recordContextAssertions } from "./canonicalContextService";
import { ENTRY_LABEL, PB_PARAMS_PLACE } from "./institutionalTemplates/governedBlockingFields";
import { readGovernedRecord } from "./institutionalTemplates/governedFieldsStore";
import { TemplateSourceUnavailableError, type TemplatePorts } from "./institutionalTemplates/ports";
import { inspectDocumentInformation, type DocumentInformation } from "./institutionalTemplates/templateCompositionService";
import { serviceLogger } from "./observabilityService";

const log = serviceLogger("ProcessReview");
const DOMAIN = "processo_licitatorio";

export const REVIEW_DOCUMENT_LABEL: Readonly<Record<ProcessDocument, string>> = { dfd: "DFD", etp: "ETP", pesquisa_precos: "Pesquisa de Preços", tr: "TR", projeto_basico: "Projeto Básico", edital: "Edital" };
const REFERENCE: Readonly<Record<string, { readonly label: string; readonly document?: ProcessDocument }>> = {
  DFD: { label: "DFD oficial", document: "dfd" }, ETP: { label: "ETP oficial", document: "etp" }, PESQUISA: { label: "Relatório oficial de Pesquisa de Preços", document: "pesquisa_precos" },
  TR: { label: "TR oficial", document: "tr" }, PROJETO_BASICO: { label: "Projeto Básico oficial", document: "projeto_basico" },
};
const SOURCE_LABEL: Partial<Record<VariableSource2, string>> = {
  IDENTITY: "Cadastro do órgão", POLICY: "Perfil de Licitações do órgão", PROCESS: "Registro do processo", TR: "Registro do processo", ITEMS: "Itens da contratação",
  CERTAME_CONFIG: "Configuração do certame", BUDGET: "Pesquisa de Preços e orçamento", PRICE_RESEARCH: "Pesquisa de Preços",
};
const MAX_VALUE = 280;
const short = (s: string): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > MAX_VALUE ? `${t.slice(0, MAX_VALUE - 1)}…` : t; };
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export type ReviewDocumentStatus = "MINUTA" | "PREVIA" | "EMITIDO" | "NAO_ELABORADO" | "INDISPONIVEL";
export interface ReviewDocumentView { readonly kind: ProcessDocument; readonly label: string; readonly status: ReviewDocumentStatus; readonly occurrences: number; readonly reason?: string }
export interface ProcessReviewView {
  readonly documents: readonly ReviewDocumentView[];
  readonly rows: readonly ReviewRow[];
  readonly summary: { readonly information: number; readonly occurrences: number; readonly recovered: number };
  /** Revisão do registro do processo que a tela viu (conferida ao manter um dado). */
  readonly processRecordRevision: number;
}

function informationInput(kind: ProcessDocument, info: DocumentInformation, revision: number, paramsDocument: "tr" | "projeto_basico"): ReviewDocumentInput {
  const vars = isCatalogV2(info.catalog) ? info.catalog.vars : [];
  const defs = new Map<string, VariableDef2>(vars.map((v) => [v.name, v]));
  const facts = new Map(info.draftFacts.map((f) => [f.variable, f]));
  const formatted = (def: VariableDef2 | undefined): string | null => {
    const v = def ? info.composed.values[def.name] : undefined;
    return !def || v === undefined || v === null || def.type === "table" || def.type === "document_ref" ? null : short(formatValue2(def, v)) || null;
  };
  const originOf = (def: VariableDef2): string => {
    const base = facts.get(def.name)?.origin ?? SOURCE_LABEL[def.source] ?? "Registro do processo";
    return base === "Registro do processo" && revision > 0 ? `${base} (revisão ${revision})` : base;
  };
  const describe: ReviewDocumentInput["describe"] = (key, kinds: ReadonlySet<DraftMarkerKind>) => {
    if (key.startsWith("doc:")) {
      const ref = REFERENCE[key.slice(4)] ?? { label: "Documento oficial citado" };
      return { label: ref.label, value: null, origin: null, action: { kind: "emitir_documento", where: `Emita o documento e selecione a versão em “Documentos citados”`, ...(ref.document ? { document: ref.document } : {}) } };
    }
    if (key.startsWith("texto:")) {
      const topic = key.slice(6);
      const slot = info.proposals.get(topic);
      const isSlot = kinds.has("TRECHO_IA") || !!slot;
      return { label: capital(isSlot ? slotPolicy(topic).label : topic === "trecho-do-modelo" ? "trecho do modelo a conferir" : topic), value: slot ? short(slot.text) : null, origin: slot ? "Sugestão da IA" : null,
        action: { kind: "conferir_texto", where: `No texto da minuta: ${REVIEW_DOCUMENT_LABEL[kind]}`, document: kind } };
    }
    const def = defs.get(key);
    const label = labelOfVariable(def, key);
    const entry = authorityEntryOf(key)?.entry;
    if (kinds.has("CADASTRO_INVALIDO")) {
      return { label, value: null, origin: "Cadastro do órgão", action: { kind: "corrigir_cadastro", where: `${def?.type === "url" ? WEBSITE_GUIDANCE : CNPJ_GUIDANCE} Corrija em ${IDENTITY_SETTINGS_PLACE}.` } };
    }
    if (kinds.has("PADRAO_DO_PERFIL")) {
      return { label, value: formatted(def), origin: "Perfil de Licitações do órgão", action: { kind: "confirmar_perfil", where: "Confirme na preparação do Edital, uma vez para todos os padrões", document: "edital" } };
    }
    const proposal = info.proposals.get(fieldSuggestionKey(key)) ?? info.proposals.get(key);
    // Linhas próprias da Pesquisa/Itens têm tela própria; o que não tem é registrado em “Complementar informações”, na etapa do documento.
    const action: ReviewAction = entry && ENTRY_LABEL[entry] && entry !== "REQUESTING_UNIT"
      ? { kind: proposal ? "conferir" : "registrar", where: entry === "TR_SECTION" && paramsDocument === "projeto_basico" ? PB_PARAMS_PLACE : ENTRY_LABEL[entry]!, ...(entry === "TR_SECTION" ? { document: paramsDocument } : entry === "CERTAME_CONFIG" ? { document: "edital" as const } : entry === "PRICE_RESEARCH" ? { document: "pesquisa_precos" as const } : {}) }
      : { kind: proposal ? "conferir" : "registrar", where: entry === "REQUESTING_UNIT" ? "Em “Unidade requisitante”" : `Em “Complementar informações”: ${REVIEW_DOCUMENT_LABEL[kind]}`, document: entry === "REQUESTING_UNIT" ? "dfd" : kind };
    return { label, value: proposal ? short(proposal.text) : formatted(def), origin: proposal ? (proposal.kind === "fato_extraido" ? "Documento importado" : "Sugestão da IA") : null, action };
  };
  const recovered = Object.keys(info.composed.values).flatMap((name) => {
    const def = defs.get(name);
    if (!def || !SOURCE_LABEL[def.source] || def.type === "boolean" || facts.has(name)) return [];
    const value = formatted(def);
    return value ? [{ key: name, label: labelOfVariable(def, name), value, origin: originOf(def) }] : [];
  });
  return { kind, markers: info.composed.draftMarkers ?? [], describe, recovered };
}

export async function getProcessReview(ports: TemplatePorts, p: { readonly organizationId: number; readonly processId: string; readonly actorUserId: number; readonly correlationId: string }): Promise<ProcessReviewView> {
  const process = await getProcess(p.processId, p.organizationId);
  if (!process) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
  const inputs: ReviewDocumentInput[] = [];
  const superseded = new Map<string, string>();
  let processRecordRevision = 0;
  const kinds = documentsInJourney(await getDefinitionDocumentState(p.organizationId, p.processId));
  const documents = await Promise.all(kinds.map(async (kind): Promise<ReviewDocumentView & { input?: ReviewDocumentInput }> => {
    const base = { kind, label: REVIEW_DOCUMENT_LABEL[kind], occurrences: 0 };
    const [draft, emitted] = await Promise.all([getGeneratedDocumentByKind(p.processId, p.organizationId, kind), getLatestEmittedByOrigin(p.organizationId, DOMAIN, p.processId, kind)]);
    if (emitted) return { ...base, status: "EMITIDO" };
    const hasDraft = !!draft && !!draft.content.trim();
    // O modelo do Edital depende das escolhas da preparação: sem minuta, não há o que rever.
    if (kind === "edital" && !hasDraft) return { ...base, status: "NAO_ELABORADO" };
    try {
      const info = await inspectDocumentInformation(ports, {
        organizationId: p.organizationId, processId: p.processId, draftId: hasDraft ? draft.id : null,
        preview: kind === "edital" ? null : {
          organizationId: p.organizationId, subjectId: p.processId, documentKind: kind, documentType: kind, scope: {}, title: `${REVIEW_DOCUMENT_LABEL[kind]} (revisão)`,
          actorUserId: p.actorUserId, correlationId: p.correlationId, officialPins: {}, subjectKind: "licitacao",
        },
      });
      if (!info || !isCatalogV2(info.catalog)) return { ...base, status: "INDISPONIVEL", reason: "Esta minuta não foi composta pelo modelo institucional ou tem impedimento na própria etapa." };
      const record = await readGovernedRecord(p.organizationId, "PROCESS", p.processId, info.catalog);
      if (record && record.revision >= processRecordRevision) processRecordRevision = record.revision;
      const used = new Set(Object.keys(info.composed.values));
      for (const c of await supersededConferences({ organizationId: p.organizationId, processId: p.processId, catalog: info.catalog })) {
        if (used.has(c.variable)) superseded.set(c.variable, info.catalog.version);
      }
      const input = informationInput(kind, info, record?.revision ?? 0, kind === "projeto_basico" || !kinds.includes("tr") ? "projeto_basico" : "tr");
      return { ...base, status: info.fromDraft ? "MINUTA" : "PREVIA", occurrences: input.markers.length, input };
    } catch (err) {
      if (err instanceof TRPCError && err.code === "INTERNAL_SERVER_ERROR") throw err;
      const governed = err instanceof TRPCError || err instanceof TemplateSourceUnavailableError;
      log.warn("process_review_document_unavailable", { organizationId: p.organizationId, processId: p.processId, kind, correlationId: p.correlationId, error: err instanceof Error ? err.message : "erro" });
      // A minuta usada como base mudou: não é erro de leitura, é minuta a atualizar (o alerta da etapa oferece a atualização).
      const baseChanged = err instanceof TemplateSourceUnavailableError && (err.source.startsWith("preliminary:") || err.reason.startsWith("TR_PRELIMINARY_"));
      if (baseChanged) return { ...base, status: "INDISPONIVEL", reason: "O documento usado como base mudou. Atualize a minuta para conferir as pendências dela." };
      return { ...base, status: "INDISPONIVEL", reason: governed ? (err as Error).message.replace(/^[A-Z][A-Z0-9_]+:\s*/, "") : "Leitura indisponível no momento." };
    }
  }));
  for (const d of documents) if (d.input) inputs.push(d.input);
  const review = buildProcessReview(inputs);
  const rows = review.rows.map((r): ReviewRow => {
    const catalogVersion = superseded.get(r.key);
    return catalogVersion ? { ...r, open: true, action: { kind: "conferir_fonte", catalogVersion, where: "O documento importado mudou e o trecho que sustentou este dado não consta mais dele. Confira: mantenha o valor ou registre o atual na origem." } } : r;
  });
  return {
    documents: documents.map(({ input: _input, ...d }) => d), rows: [...rows.filter((r) => r.open), ...rows.filter((r) => !r.open)],
    summary: { ...review.summary, information: rows.filter((r) => r.open).length, recovered: rows.filter((r) => !r.open).length }, processRecordRevision,
  };
}

/** Fato do processo mantido depois de conferido com o documento atual: mesma informação, novo registro da pessoa, sem o vínculo com a proposta antiga. */
export async function keepContextFactsAfterSourceChange(p: { readonly organizationId: number; readonly processId: string; readonly actorUserId: number; readonly correlationId: string; readonly names: readonly string[] }): Promise<number> {
  if (p.names.length === 0) return 0;
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível." });
  return db.transaction(async (tx) => {
    if (!(await lockActiveProcessTx(tx, p.organizationId, p.processId))) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
    const facts = await listContextFacts(p.organizationId, p.processId, tx);
    const kept = p.names.map((name) => {
      const path: ContextPath = authorityEntryOf(name)?.entry === "REQUESTING_UNIT" ? "demand.requestingUnit" : trParamPath(name);
      const field = resolveField(path, facts);
      if (field.value === null || !field.source) throw new TRPCError({ code: "CONFLICT", message: "O dado mudou; recarregue a revisão do processo." });
      const previous = facts.filter((f) => f.path === path).reduce((m, f) => Math.max(m, f.id), 0);
      return { path, value: field.value, sourceType: field.source.type, sourceId: field.source.id, sourceVersion: `rev:${previous}`, status: "confirmed" as const, actorUserId: p.actorUserId, basisValueHash: field.valueHash };
    });
    await recordContextAssertions({ organizationId: p.organizationId, processId: p.processId, correlationId: p.correlationId, executor: tx, facts: kept });
    await recordProcessEvent({ organizationId: p.organizationId, processId: p.processId, eventType: "decision", actor: String(p.actorUserId), correlationId: p.correlationId,
      summary: `Dados mantidos depois de conferidos com o documento importado atual (${p.names.length}).` }, tx);
    return kept.length;
  });
}
