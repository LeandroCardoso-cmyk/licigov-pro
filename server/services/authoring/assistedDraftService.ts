/**
 * LICIGOV-FAST MINUTA ASSISTIDA 01 — vínculo entre a execução da IA e a MINUTA, conferido no servidor.
 *
 * A execução fica em `ai_orchestrations` (tabela existente) com o processo, o documento, a fonte e a base que a sustentam. O cliente informa só o id;
 * execução de outro órgão, processo ou documento é indistinguível de inexistente. Antes de gravar a minuta, a base é reconferida com trava: se o
 * documento importado ou os dados mudaram, nada é gravado. Nenhum dado do processo é escrito aqui.
 */
import { and, eq, inArray } from "drizzle-orm";
import { aiOrchestrationsTable } from "../../../drizzle/schema";
import { getDb } from "../../db/connection";
import type { ProcurementExecutor } from "../../db/procurement";
import { TemplatePersistenceError, type TemplatesReader } from "../../db/institutionalTemplates";
import type { DfdFieldProposal, ProposalEvidence } from "../../domain/dfdFieldProposalContract";
import type { DocumentProposalKind } from "../../domain/documentFieldProposals";
import { FIELD_SUGGESTION_PREFIX, fieldSuggestionKey, SUGGESTION_KINDS, type SuggestionKind } from "../../domain/institutionalTemplates/assistedDraft";
import { isCatalogV2 } from "../../domain/institutionalTemplates/astVersions";
import type { AiNarrativeOutput } from "../../domain/institutionalTemplates/composer";
import { isFeatureEnabled } from "../featureFlagService";
import { CANONICAL_INGESTION_FLAG } from "../ingestionUploadService";
import { TemplateWorkflowError } from "../institutionalTemplates/errors";
import { readGovernedRecord } from "../institutionalTemplates/governedFieldsStore";
import type { TemplatePorts, TemplateTxExecutor } from "../institutionalTemplates/ports";
import { basisTextsChanged, proposalBasisChange, type ProposalBasis, type ProposalSourceRef } from "./proposalBasis";

export const ASSISTED_DRAFT_OP = "assisted_draft/1";
export const ASSISTED_SOURCE_CHANGED = "ASSISTED_DRAFT_SOURCE_CHANGED";

interface AssistedInputs {
  readonly op: typeof ASSISTED_DRAFT_OP; readonly processId: string; readonly documentKind: DocumentProposalKind; readonly catalogVersion: string;
  readonly source: ProposalSourceRef | null; readonly basis: ProposalBasis;
  /** MINUTA-REUSE-01 (C) — apoio de cada proposta: permite conferi-la depois, sem nova chamada de IA, e diz se a conferência continua valendo quando o documento muda. */
  readonly evidence?: Readonly<Record<string, ProposalEvidence>>;
  readonly fileName?: string | null;
}

/** Grava a execução na MESMA transação do snapshot idempotente. O pedido repetido é resolvido antes, pelo snapshot. */
export async function recordAssistedExecution(tx: ProcurementExecutor, p: Omit<AssistedInputs, "op"> & {
  readonly organizationId: number; readonly id: string; readonly provider: string | null; readonly model: string | null; readonly replayKey: string;
  readonly lineage: Readonly<Record<string, string>>; readonly proposals: readonly DfdFieldProposal[]; readonly aiSlots: ReadonlySet<string>;
}): Promise<void> {
  const now = new Date();
  const inputs: AssistedInputs = { op: ASSISTED_DRAFT_OP, processId: p.processId, documentKind: p.documentKind, catalogVersion: p.catalogVersion, source: p.source, basis: p.basis,
    fileName: p.fileName ?? null, evidence: Object.fromEntries(p.proposals.map((x) => [x.name, x.evidence])) };
  await tx.insert(aiOrchestrationsTable).values({
    id: p.id, organizationId: p.organizationId, sessionId: p.processId, provider: p.provider ?? "none", model: p.model ?? "none", status: "completed",
    lineage: p.lineage, inputs,
    outputs: { templateFields: p.proposals.map((x) => ({ slotKey: p.aiSlots.has(x.name) ? x.name : fieldSuggestionKey(x.name), text: x.value, kind: x.kind })) },
    history: [], replayKey: p.replayKey, startedAt: now, completedAt: now, updatedAt: now, createdAt: now,
  });
}

const parse = (v: unknown): Record<string, unknown> | null => {
  let x = v;
  if (typeof x === "string") { try { x = JSON.parse(x); } catch { return null; } }
  return typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : null;
};

type Scope = { readonly organizationId: number; readonly processId: string; readonly documentKind: string };

/** Execuções informadas: `assisted` traz a proposta deste documento; `others` são ids sem proposta assistida (narrativas de trecho, como antes). */
async function readExecutions(p: Scope, ids: readonly string[]): Promise<{ readonly assisted: Map<string, AssistedInputs>; readonly foreign: boolean }> {
  const db = await getDb();
  if (!db) throw new TemplatePersistenceError("DB_UNAVAILABLE", "banco indisponível");
  const rows = ids.length === 0 ? [] : await db.select({ id: aiOrchestrationsTable.id, inputs: aiOrchestrationsTable.inputs }).from(aiOrchestrationsTable)
    .where(and(eq(aiOrchestrationsTable.organizationId, p.organizationId), inArray(aiOrchestrationsTable.id, [...ids])));
  const assisted = new Map<string, AssistedInputs>();
  let foreign = false;
  for (const r of rows) {
    const inputs = parse(r.inputs);
    if (inputs?.op !== ASSISTED_DRAFT_OP) continue;
    if (inputs.processId !== p.processId || inputs.documentKind !== p.documentKind) foreign = true;
    else assisted.set(r.id, inputs as unknown as AssistedInputs);
  }
  return { assisted, foreign };
}

/** Fonte e trechos de apoio das execuções informadas, restritos ao órgão e ao processo. */
export async function readProposalSources(p: { readonly organizationId: number; readonly processId: string }, ids: readonly string[]): Promise<ReadonlyMap<string, Pick<AssistedInputs, "source" | "evidence">>> {
  const db = ids.length ? await getDb() : null;
  if (!db) return new Map();
  const rows = await db.select({ id: aiOrchestrationsTable.id, inputs: aiOrchestrationsTable.inputs }).from(aiOrchestrationsTable)
    .where(and(eq(aiOrchestrationsTable.organizationId, p.organizationId), inArray(aiOrchestrationsTable.id, [...ids])));
  return new Map(rows.flatMap((r) => {
    const inputs = parse(r.inputs) as unknown as AssistedInputs | null;
    return inputs?.op === ASSISTED_DRAFT_OP && inputs.processId === p.processId ? [[r.id, inputs] as const] : [];
  }));
}

export interface StoredProposals {
  readonly executionId: string; readonly documentKind: DocumentProposalKind; readonly catalogVersion: string;
  readonly source: (ProposalSourceRef & { readonly fileName: string | null }) | null; readonly basis: ProposalBasis;
  readonly lineage: Readonly<Record<string, string>>;
  readonly proposals: readonly { readonly name: string; readonly value: string; readonly kind: SuggestionKind; readonly evidence: ProposalEvidence }[];
}

/**
 * MINUTA-REUSE-01 (C) — as propostas de uma execução, como o servidor as gravou: servem para a pessoa com alçada conferir e registrar depois, mesmo que
 * outra tenha elaborado a minuta. Sem nova chamada de IA. Outro órgão ou processo, ou execução anterior sem os trechos de apoio ⇒ `null`.
 */
export async function readStoredProposals(p: { readonly organizationId: number; readonly processId: string; readonly executionId: string }): Promise<StoredProposals | null> {
  const db = await getDb();
  if (!db) throw new TemplatePersistenceError("DB_UNAVAILABLE", "banco indisponível");
  const [row] = await db.select({ inputs: aiOrchestrationsTable.inputs, outputs: aiOrchestrationsTable.outputs, lineage: aiOrchestrationsTable.lineage }).from(aiOrchestrationsTable)
    .where(and(eq(aiOrchestrationsTable.organizationId, p.organizationId), eq(aiOrchestrationsTable.id, p.executionId))).limit(1);
  const inputs = parse(row?.inputs) as unknown as AssistedInputs | null;
  if (inputs?.op !== ASSISTED_DRAFT_OP || inputs.processId !== p.processId || !inputs.evidence) return null;
  const { evidence } = inputs;
  const fields = (parse(row.outputs)?.templateFields ?? []) as readonly { readonly slotKey: string; readonly text: string; readonly kind?: SuggestionKind }[];
  return {
    executionId: p.executionId, documentKind: inputs.documentKind, catalogVersion: inputs.catalogVersion, basis: inputs.basis,
    source: inputs.source ? { ...inputs.source, fileName: inputs.fileName ?? null } : null, lineage: (parse(row.lineage) ?? {}) as Record<string, string>,
    proposals: fields.flatMap((f) => {
      const name = f.slotKey.startsWith(FIELD_SUGGESTION_PREFIX) ? f.slotKey.slice(FIELD_SUGGESTION_PREFIX.length) : f.slotKey;
      return evidence[name] && f.kind && SUGGESTION_KINDS.includes(f.kind) ? [{ name, value: f.text, kind: f.kind, evidence: evidence[name] }] : [];
    }),
  };
}

async function changeOf(tx: TemplatesReader, p: Scope, inputs: AssistedInputs, catalogs: TemplatePorts["catalog"], lock = true): Promise<string | null> {
  // Importação desligada no órgão: documento importado antes deixa de ser fonte, também na minuta.
  if (inputs.source && !(await isFeatureEnabled(CANONICAL_INGESTION_FLAG, p.organizationId))) return "a importação de documentos foi desligada no órgão";
  if (Object.keys(inputs.basis.texts).length > 0) {
    const catalog = catalogs.byVersion(inputs.catalogVersion);
    if (!catalog || !isCatalogV2(catalog)) return "o modelo do documento mudou depois da proposta";
    const record = await readGovernedRecord(p.organizationId, "PROCESS", p.processId, catalog);
    if (basisTextsChanged(inputs.basis, record?.raw.sections?.PROCESS ?? {})) return "um dado do processo usado na proposta mudou";
  }
  return proposalBasisChange(tx, { organizationId: p.organizationId, processId: p.processId, basis: inputs.basis, source: inputs.source, lock });
}

export interface AssistedNarratives {
  readonly aiNarratives: readonly AiNarrativeOutput[];
  /** Conferência da base na transação que grava a minuta; ausente ⇒ não há proposta assistida. */
  readonly beforeWrite?: (tx: TemplateTxExecutor) => Promise<void>;
}

/** Narrativas das execuções informadas para ESTE documento. Execução inexistente, alheia ou sem conteúdo utilizável ⇒ recusa. */
export async function loadAssistedNarratives(ports: Pick<TemplatePorts, "review" | "catalog">, p: Scope & { readonly executionIds: readonly string[] | undefined }): Promise<AssistedNarratives> {
  const ids = [...new Set(p.executionIds ?? [])];
  if (ids.length === 0) return { aiNarratives: [] };
  const [outputs, { assisted, foreign }] = await Promise.all([ports.review.loadAiOutputs(p.organizationId, ids), readExecutions(p, ids)]);
  if (foreign || ids.some((id) => !assisted.has(id) && !outputs.some((o) => o.executionId === id))) {
    throw new TemplateWorkflowError("VALIDATION_FAILED", "execução de IA inexistente ou sem narrativa de modelo nesta organização");
  }
  if (assisted.size > 1) throw new TemplateWorkflowError("VALIDATION_FAILED", "informe só a proposta mais recente: uma minuta usa uma proposta assistida por vez");
  const [inputs] = assisted.values();
  if (!inputs) return { aiNarratives: outputs };
  return {
    aiNarratives: outputs,
    beforeWrite: async (tx) => {
      const change = await changeOf(tx as unknown as TemplatesReader, p, inputs, ports.catalog);
      if (change) throw new TemplateWorkflowError("STALE_STATE", `${ASSISTED_SOURCE_CHANGED}: ${change}; a minuta não foi alterada. Gere a minuta assistida de novo.`);
    },
  };
}

export interface AssistedDraftView {
  /** Há campo pendente que admite proposta. */
  readonly available: boolean;
  /** Execução cujas propostas estão na minuta atual, ou `null`. */
  readonly executionId: string | null;
  /** Propostas presentes na minuta atual. */
  readonly suggestions: number;
  /** `false` ⇒ a fonte mudou: a próxima composição sai sem as propostas antigas. */
  readonly current: boolean;
  /** Por que as propostas não acompanham a próxima composição (`null` quando acompanham). */
  readonly changeReason?: string | null;
}

/** Situação das propostas da minuta atual, para a tela recompor sem perdê-las (e sem reaproveitar proposta vencida). */
export async function describeAssistedDraft(ports: Pick<TemplatePorts, "catalog">, p: Scope & {
  readonly available: boolean; readonly aiNarratives: readonly { readonly slotKey: string; readonly executionId: string }[];
}): Promise<AssistedDraftView> {
  const { assisted } = await readExecutions(p, [...new Set(p.aiNarratives.map((n) => n.executionId))]);
  const [entry] = assisted;
  if (!entry) return { available: p.available, executionId: null, suggestions: 0, current: false };
  const [executionId, inputs] = entry;
  const change = await changeOf((await getDb())!, p, inputs, ports.catalog, false);
  return { available: p.available, executionId, suggestions: p.aiNarratives.filter((n) => n.executionId === executionId).length, current: change === null, changeReason: change };
}
