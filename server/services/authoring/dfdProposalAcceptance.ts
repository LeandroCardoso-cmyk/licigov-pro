/**
 * LICIGOV-FAST-DFD-AI-BRIDGE-01 — vínculo, conferido no SERVIDOR, entre a proposta da IA e o registro governado.
 *
 * O cliente informa só a chave da proposta e os campos aceitos. Execução, ofício, revisão, hash e "alterado pela pessoa" vêm do snapshot que o próprio
 * servidor gravou ao gerar a proposta (idempotência existente, por órgão + usuário). O ofício é reconferido com trava na MESMA transação da decisão:
 * substituição ou revisão concorrente recusa o registro. Nenhuma tabela, ledger ou caminho de gravação novo.
 */
import { and, desc, eq, ne } from "drizzle-orm";
import { importDocumentStaging } from "../../../drizzle/schema";
import type { TemplatesTx } from "../../db/institutionalTemplates";
import { DOCUMENT_PROPOSAL_PROFILES } from "../../domain/documentFieldProposals";
import { isCatalogV2 } from "../../domain/institutionalTemplates/astVersions";
import { canonicalProjectedPaths } from "../../domain/institutionalTemplates/canonicalProjectionPolicy";
import { ALWAYS_DERIVED } from "../../domain/institutionalTemplates/certameAuthority";
import { declaredPaths, instrumentKindOfPath } from "../../domain/institutionalTemplates/governedSources";
import { getCompletedIdempotencyResponse } from "../idempotencyService";
import { TemplateWorkflowError } from "../institutionalTemplates/errors";
import { readGovernedRecord } from "../institutionalTemplates/governedFieldsStore";
import type { VariableSource2 } from "../../domain/institutionalTemplates/variableCatalog2";
import type { VariableCatalogPort } from "../institutionalTemplates/ports";
import { GENERATE_OP, reviveIdempotent } from "../procurementProcessService";
import { resolveProcurementContext } from "../canonicalContextService";
import { processFactsDigest, registeredTextHash, type DfdFieldProposalView } from "./dfdFieldProposalService";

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

export interface DfdProposalAcceptance { readonly note: string; readonly beforeInsert: (tx: TemplatesTx) => Promise<void> }

export async function resolveDfdProposalAcceptance(p: {
  readonly organizationId: number; readonly userId: number; readonly processId: string; readonly catalogs: VariableCatalogPort;
  readonly proposalKey: string; readonly accepted: readonly string[];
  readonly catalogVersion: string; readonly source: string; readonly fields: Readonly<Record<string, unknown>>; readonly expectedRevision: number;
}): Promise<DfdProposalAcceptance> {
  const raw = await getCompletedIdempotencyResponse(p.proposalKey, p.userId, p.organizationId, GENERATE_OP);
  const set = raw === null ? null : reviveIdempotent<Partial<DfdFieldProposalView> | null>(raw);
  const profile = set && DOCUMENT_PROPOSAL_PROFILES[set.documentKind ?? "dfd"];
  // Outro usuário, órgão, processo ou operação: indistinguível de inexistente.
  if (!set || !profile || set.explanation?.contractVersion !== profile.contractVersion || (set.catalogVersion !== undefined && set.catalogVersion !== p.catalogVersion) || set.processId !== p.processId || !set.proposals) {
    throw invalid("proposta não encontrada ou vencida para este processo: gere as propostas de novo");
  }
  const catalog = p.catalogs.byVersion(p.catalogVersion);
  if (!catalog || !isCatalogV2(catalog)) throw invalid(`catálogo ${p.catalogVersion} indisponível`);

  const accepted = [...new Set(p.accepted)];
  const paths = new Set<string>();
  const edited: string[] = [];
  for (const name of accepted) {
    const proposal = set.proposals.find((x) => x.name === name);
    const path = catalog.vars.find((v) => v.name === name && v.source === p.source)?.path;
    if (!proposal || !path || !Object.hasOwn(p.fields, path)) throw invalid(`o campo ${name} não faz parte desta proposta`);
    paths.add(path);
    if (p.fields[path] !== proposal.value) edited.push(name);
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
    if (Object.entries(basis.texts).some(([path, hash]) => registeredTextHash(now[path]) !== hash)) {
      throw new TemplateWorkflowError("STALE_STATE", `${PROPOSAL_SOURCE_CHANGED}: um dado do processo usado na proposta mudou; nada foi registrado`);
    }
  }

  const src = set.source ?? null;
  const origin = src ? `documento importado ${src.stagingId} rev. ${src.revision} (sha256 ${src.contentHash})` : "dados do processo, sem documento importado";
  return {
    note: `${VERIFIED_PROPOSAL_MARK}. Execução ${set.explanation.executionId}, correlação ${set.explanation.correlationId}; ${origin}; campos: ${accepted.join(", ")}`
      + `${edited.length ? `; alterados antes do registro: ${edited.join(", ")}` : ""}.`,
    beforeInsert: async (tx) => {
      if (basis && processFactsDigest(await resolveProcurementContext({ organizationId: p.organizationId, processId: p.processId })) !== basis.contextDigest) {
        throw new TemplateWorkflowError("STALE_STATE", `${PROPOSAL_SOURCE_CHANGED}: o objeto, a unidade ou os itens do processo mudaram depois da proposta; nada foi registrado`);
      }
      for (const kind of basis?.absentImports ?? []) {
        const arrived = await tx.select({ raw: importDocumentStaging.rawContent, reviewed: importDocumentStaging.reviewedContent }).from(importDocumentStaging)
          .where(and(
            eq(importDocumentStaging.organizationId, p.organizationId), eq(importDocumentStaging.procurementProcessId, p.processId),
            eq(importDocumentStaging.documentKind, kind), ne(importDocumentStaging.status, "rejected"),
          )).orderBy(desc(importDocumentStaging.id)).limit(1).for("update");
        if (arrived[0] && (arrived[0].reviewed ?? arrived[0].raw).trim()) {
          throw new TemplateWorkflowError("STALE_STATE", `${PROPOSAL_SOURCE_CHANGED}: um documento foi importado depois da proposta; nada foi registrado`);
        }
      }
      if (!src) return;
      // Leitura com trava do MESMO documento que a tela usa (o mais recente não descartado): nova importação ou revisão espera esta transação.
      const [now] = await tx.select({ id: importDocumentStaging.id, revision: importDocumentStaging.revision, contentHash: importDocumentStaging.contentHash })
        .from(importDocumentStaging)
        .where(and(
          eq(importDocumentStaging.organizationId, p.organizationId), eq(importDocumentStaging.procurementProcessId, p.processId),
          eq(importDocumentStaging.documentKind, src.documentKind ?? "dfd"), ne(importDocumentStaging.status, "rejected"),
        ))
        .orderBy(desc(importDocumentStaging.id)).limit(1).for("update");
      if (!now || now.id !== src.stagingId || now.revision !== src.revision || now.contentHash !== src.contentHash) {
        throw new TemplateWorkflowError("STALE_STATE", `${PROPOSAL_SOURCE_CHANGED}: o documento importado mudou depois da proposta; nada foi registrado`);
      }
    },
  };
}
