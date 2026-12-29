/**
 * LICIGOV-FAST-DFD-AI-BRIDGE-01 — vínculo, conferido no SERVIDOR, entre a proposta da IA e o registro governado.
 *
 * O cliente informa só a chave da proposta e os campos aceitos. Execução, ofício, revisão, hash e "alterado pela pessoa" vêm do snapshot que o próprio
 * servidor gravou ao gerar a proposta (idempotência existente, por órgão + usuário). O ofício é reconferido com trava na MESMA transação da decisão:
 * substituição ou revisão concorrente recusa o registro. Nenhuma tabela, ledger ou caminho de gravação novo.
 */
import type { TemplatesTx } from "../../db/institutionalTemplates";
import { DOCUMENT_PROPOSAL_PROFILES } from "../../domain/documentFieldProposals";
import { isCatalogV2 } from "../../domain/institutionalTemplates/astVersions";
import { canonicalProjectedPaths } from "../../domain/institutionalTemplates/canonicalProjectionPolicy";
import { ALWAYS_DERIVED } from "../../domain/institutionalTemplates/certameAuthority";
import { declaredPaths, instrumentKindOfPath } from "../../domain/institutionalTemplates/governedSources";
import { labelOfVariable } from "../../domain/institutionalTemplates/progressiveDraft";
import { readStoredProposals } from "./assistedDraftService";
import { getCompletedIdempotencyResponse } from "../idempotencyService";
import { TemplateWorkflowError } from "../institutionalTemplates/errors";
import { readGovernedRecord } from "../institutionalTemplates/governedFieldsStore";
import type { VariableSource2 } from "../../domain/institutionalTemplates/variableCatalog2";
import type { VariableCatalogPort } from "../institutionalTemplates/ports";
import { GENERATE_OP, reviveIdempotent } from "../procurementProcessService";
import type { DfdFieldProposalView } from "./dfdFieldProposalService";
import type { ProposalConferenceLink } from "../../domain/proposalConference";
import { valueFingerprint } from "../../domain/institutionalTemplates/profileDefaults";
import { basisTextsChanged, proposalBasisChange } from "./proposalBasis";

/** Início reservado da observação montada pelo servidor: texto livre de pessoa não pode se apresentar como origem conferida. */
export const VERIFIED_PROPOSAL_MARK = "Proposta de IA com origem conferida pelo servidor";
export const PROPOSAL_SOURCE_CHANGED = "DFD_PROPOSAL_SOURCE_CHANGED";

const invalid = (message: string) => new TemplateWorkflowError("VALIDATION_FAILED", message);
const plain = (s: string): string => s.normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();

export function assertNoVerifiedProposalClaim(...texts: readonly (string | null | undefined)[]): void {
  if (texts.some((t) => t && plain(t).includes(plain(VERIFIED_PROPOSAL_MARK)))) {
    throw invalid("a observação não pode declarar origem conferida pelo servidor: registre pela tela de propostas");
  }
}

export interface DfdProposalAcceptance {
  readonly note: string; readonly beforeInsert: (tx: TemplatesTx) => Promise<void>;
  /** MINUTA-REUSE-01 (C) — vínculo de cada valor registrado com a execução que o sustentou. */
  readonly conference: Readonly<Record<string, ProposalConferenceLink>>;
}

export type VerifiedProposalSet = Pick<DfdFieldProposalView, "proposals" | "explanation"> & Partial<DfdFieldProposalView>;

/** Chave das propostas lidas da execução gravada (`storedProposalSet`): vale para qualquer pessoa com alçada no órgão, não só para quem as gerou. */
export const STORED_PROPOSAL_KEY = "execucao:";

async function storedSet(p: { readonly organizationId: number; readonly processId: string; readonly proposalKey: string }): Promise<Partial<DfdFieldProposalView> | null> {
  const stored = await readStoredProposals({ organizationId: p.organizationId, processId: p.processId, executionId: p.proposalKey.slice(STORED_PROPOSAL_KEY.length) });
  if (!stored) return null;
  return {
    processId: p.processId, proposalKey: p.proposalKey, assistedDraftId: stored.executionId, documentKind: stored.documentKind, catalogVersion: stored.catalogVersion, basis: stored.basis,
    source: stored.source ? { ...stored.source, fileName: stored.source.fileName ?? "documento importado", status: "", truncated: false } : null,
    proposals: stored.proposals.map((x) => ({ ...x, label: x.name })),
    explanation: {
      executionId: stored.lineage.executionId ?? stored.executionId, correlationId: stored.lineage.correlationId ?? "", promptVersion: stored.lineage.promptVersion ?? "", contractVersion: stored.lineage.contractVersion ?? "",
      provider: null, model: null, contextDigest: "", inputDigest: "", generatedAt: "",
    },
  };
}

/** MINUTA-REUSE-01 (C) — as propostas da minuta atual, para conferir e registrar sem repetir a leitura por IA. `null` ⇒ não há o que reapresentar. */
export async function storedProposalSet(p: { readonly organizationId: number; readonly processId: string; readonly executionId: string; readonly catalogs: VariableCatalogPort }): Promise<Partial<DfdFieldProposalView> | null> {
  const set = await storedSet({ ...p, proposalKey: `${STORED_PROPOSAL_KEY}${p.executionId}` });
  const catalog = set ? p.catalogs.byVersion(set.catalogVersion!) : null;
  if (!set || !catalog || !isCatalogV2(catalog)) return null;
  return { ...set, proposals: set.proposals!.map((x) => ({ ...x, label: labelOfVariable(catalog.vars.find((v) => v.name === x.name), x.name) })), gaps: [], divergences: [], registered: [], warnings: [] };
}

async function cachedSet(p: { readonly organizationId: number; readonly userId: number; readonly proposalKey: string }): Promise<Partial<DfdFieldProposalView> | null> {
  const raw = await getCompletedIdempotencyResponse(p.proposalKey, p.userId, p.organizationId, GENERATE_OP);
  return raw === null ? null : reviveIdempotent<Partial<DfdFieldProposalView> | null>(raw);
}

/** Conjunto de propostas gravado pelo servidor para ESTE usuário, órgão e processo; qualquer divergência é indistinguível de inexistente. */
export async function loadVerifiedProposalSet(p: {
  readonly organizationId: number; readonly userId: number; readonly processId: string; readonly proposalKey: string; readonly catalogVersion: string;
}): Promise<VerifiedProposalSet> {
  const set = p.proposalKey.startsWith(STORED_PROPOSAL_KEY) ? await storedSet(p) : await cachedSet(p);
  const profile = set && DOCUMENT_PROPOSAL_PROFILES[set.documentKind ?? "dfd"];
  if (!set || !profile || set.explanation?.contractVersion !== profile.contractVersion || (set.catalogVersion !== undefined && set.catalogVersion !== p.catalogVersion) || set.processId !== p.processId || !set.proposals) {
    throw invalid("proposta não encontrada ou vencida para este processo: gere as propostas de novo");
  }
  return set as VerifiedProposalSet;
}

export async function resolveDfdProposalAcceptance(p: {
  readonly organizationId: number; readonly userId: number; readonly processId: string; readonly catalogs: VariableCatalogPort;
  readonly proposalKey: string; readonly accepted: readonly string[];
  readonly catalogVersion: string; readonly source: string; readonly fields: Readonly<Record<string, unknown>>; readonly expectedRevision: number;
}): Promise<DfdProposalAcceptance> {
  const set = await loadVerifiedProposalSet(p);
  const catalog = p.catalogs.byVersion(p.catalogVersion);
  if (!catalog || !isCatalogV2(catalog)) throw invalid(`catálogo ${p.catalogVersion} indisponível`);

  const accepted = [...new Set(p.accepted)];
  const paths = new Set<string>();
  const edited: string[] = [];
  const conference: Record<string, ProposalConferenceLink> = {};
  for (const name of accepted) {
    const proposal = set.proposals.find((x) => x.name === name);
    const path = catalog.vars.find((v) => v.name === name && v.source === p.source)?.path;
    if (!proposal || !path || !Object.hasOwn(p.fields, path)) throw invalid(`o campo ${name} não faz parte desta proposta`);
    paths.add(path);
    if (p.fields[path] !== proposal.value) edited.push(name);
    if (set.assistedDraftId) conference[name] = { value: valueFingerprint(p.fields[path]), proposal: set.assistedDraftId };
  }
  // Nada além do que foi aceito pode entrar (ou sair) com a origem da proposta. Revisão já avançada ⇒ replay ou conflito, decididos pelo ledger.
  const current = await readGovernedRecord(p.organizationId, "PROCESS", p.processId, catalog);
  if ((current?.revision ?? 0) < p.expectedRevision) throw new TemplateWorkflowError("STALE_STATE", "a revisão informada ainda não existe; recarregue");
  if ((current?.revision ?? 0) === p.expectedRevision) {
    const before = (current?.payload.sections as Record<string, Record<string, unknown>> | undefined)?.[p.source] ?? {};
    const extra = Object.keys(p.fields).filter((path) => !paths.has(path) && JSON.stringify(p.fields[path]) !== JSON.stringify(before[path]));
    // Omitir um campo o apagaria (a seção é substituída). Os caminhos que o registro sempre preserva não contam.
    const kept = new Set([...canonicalProjectedPaths(catalog.vars, p.source as VariableSource2), ...catalog.vars.filter((v) => v.source === p.source && ALWAYS_DERIVED(v.name)).map((v) => v.path)]);
    const removed = [...declaredPaths(catalog, p.source as VariableSource2)].filter((path) => path in before && !(path in p.fields) && !kept.has(path) && !instrumentKindOfPath(path));
    const outside = [...extra, ...removed];
    if (outside.length) throw invalid(`campo alterado fora da proposta: ${outside.slice(0, 5).join(", ")}`);
  }

  // ETP/TR — a proposta se apoiou em textos do registro: a revisão conferida aqui é a MESMA do CAS da gravação (transação).
  const basis = set.basis ?? null;
  if (basis && (current?.revision ?? 0) === p.expectedRevision) {
    const now = current?.raw.sections?.PROCESS ?? {};
    if (basisTextsChanged(basis, now)) {
      throw new TemplateWorkflowError("STALE_STATE", `${PROPOSAL_SOURCE_CHANGED}: um dado do processo usado na proposta mudou; nada foi registrado`);
    }
  }

  const src = set.source ?? null;
  const technical = accepted.filter((name) => set.proposals!.find((x) => x.name === name)?.kind === "sugestao_tecnica");
  const origin = src ? `documento importado ${src.stagingId} rev. ${src.revision} (sha256 ${src.contentHash})` : "dados do processo, sem documento importado";
  return {
    conference,
    note: `${VERIFIED_PROPOSAL_MARK}. Execução ${set.explanation.executionId}, correlação ${set.explanation.correlationId}; ${origin}; campos: ${accepted.join(", ")}`
      + `${edited.length ? `; alterados antes do registro: ${edited.join(", ")}` : ""}${technical.length ? `; sugestão técnica, sem apoio em documento: ${technical.join(", ")}` : ""}.`,
    beforeInsert: async (tx) => {
      const change = await proposalBasisChange(tx, { organizationId: p.organizationId, processId: p.processId, basis, source: src });
      if (change) throw new TemplateWorkflowError("STALE_STATE", `${PROPOSAL_SOURCE_CHANGED}: ${change}; nada foi registrado`);
    },
  };
}
