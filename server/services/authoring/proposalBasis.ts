/**
 * LICIGOV-FAST MINUTA ASSISTIDA 01 — a proposta continua apoiada no que o processo tem HOJE? Regra única para o registro governado e para a minuta
 * assistida: objeto, unidade e itens iguais, nenhum documento importado depois e o MESMO documento importado (id, revisão e hash).
 */
import { and, desc, eq, ne } from "drizzle-orm";
import { importDocumentStaging } from "../../../drizzle/schema";
import type { TemplatesReader } from "../../db/institutionalTemplates";
import type { ProposalImportKind } from "../../domain/documentFieldProposals";
import { canonicalDigest } from "../../domain/canonicalJson";
import { resolveProcurementContext } from "../canonicalContextService";
import { justificationFacts, type DFDJustificationFacts } from "./dfdJustificationAuthoring";

/** Dado do processo em que a proposta se apoiou: no registro e na minuta, o servidor confere se continua o mesmo. */
export interface ProposalBasis {
  /** Fatos canônicos (objeto, unidade, itens). */
  readonly contextDigest: string;
  /** Textos do registro do processo usados como evidência: caminho → hash do valor. */
  readonly texts: Readonly<Record<string, string>>;
  /** Documentos importados procurados antes do usado (ou todos, sem documento) e não encontrados: se um chegar, a proposta vence. */
  readonly absentImports: readonly ProposalImportKind[];
}
export interface ProposalSourceRef { readonly stagingId: number; readonly revision: number; readonly contentHash: string; readonly documentKind?: ProposalImportKind }

/** Só o que existe: linha sem dado não vira fato nem evidência. */
export const factLines = (f: DFDJustificationFacts): string[] => [
  ...(f.objeto ? [`Objeto: ${f.objeto}`] : []), ...(f.orgao ? [`Órgão: ${f.orgao}`] : []), ...(f.unidadeDemandante ? [`Unidade demandante: ${f.unidadeDemandante}`] : []),
  ...(f.itens.length ? [`Itens: ${f.itens.map((i) => `${i.descricao} (${i.unidade})`).join("; ")}`] : []),
];
/** Mesmo cálculo na proposta e na conferência: qualquer mudança no objeto, na unidade ou nos itens muda o digest. */
export const processFactsDigest = (ctx: Awaited<ReturnType<typeof resolveProcurementContext>>): string => canonicalDigest(factLines(justificationFacts(ctx)));
/** MINUTA-REUSE-01 — a unidade que FALTAVA quando a proposta foi feita e foi registrada depois não desfaz as demais propostas; trocar uma que já existia, sim. */
const unchangedFacts = (ctx: Awaited<ReturnType<typeof resolveProcurementContext>>, digest: string): boolean =>
  processFactsDigest(ctx) === digest || canonicalDigest(factLines({ ...justificationFacts(ctx), unidadeDemandante: null })) === digest;
export const registeredTextHash = (value: unknown): string => canonicalDigest(typeof value === "string" ? value : null);

export const basisTextsChanged = (basis: ProposalBasis, processSection: Readonly<Record<string, unknown>>): boolean =>
  Object.entries(basis.texts).some(([path, hash]) => registeredTextHash(processSection[path]) !== hash);

/** Motivo da mudança, ou `null`. Leitura com trava do MESMO documento que a tela usa (o mais recente não descartado): importação concorrente espera. */
export async function proposalBasisChange(tx: TemplatesReader, p: {
  readonly organizationId: number; readonly processId: string; readonly basis: ProposalBasis | null; readonly source: ProposalSourceRef | null;
  /** `false` só em consulta de tela (sem gravação a proteger). */
  readonly lock?: boolean;
}): Promise<string | null> {
  if (p.basis && !unchangedFacts(await resolveProcurementContext({ organizationId: p.organizationId, processId: p.processId }), p.basis.contextDigest)) {
    return "o objeto, a unidade ou os itens do processo mudaram depois da proposta";
  }
  const latest = async (kind: ProposalImportKind) => {
    const q = tx.select({
    id: importDocumentStaging.id, revision: importDocumentStaging.revision, contentHash: importDocumentStaging.contentHash,
    raw: importDocumentStaging.rawContent, reviewed: importDocumentStaging.reviewedContent,
  }).from(importDocumentStaging).where(and(
    eq(importDocumentStaging.organizationId, p.organizationId), eq(importDocumentStaging.procurementProcessId, p.processId),
    eq(importDocumentStaging.documentKind, kind), ne(importDocumentStaging.status, "rejected"),
  )).orderBy(desc(importDocumentStaging.id)).limit(1);
    return (await (p.lock === false ? q : q.for("update")))[0];
  };
  for (const kind of p.basis?.absentImports ?? []) {
    const arrived = await latest(kind);
    if (arrived && (arrived.reviewed ?? arrived.raw).trim()) return "um documento foi importado depois da proposta";
  }
  if (!p.source) return null;
  const now = await latest(p.source.documentKind ?? "dfd");
  return !now || now.id !== p.source.stagingId || now.revision !== p.source.revision || now.contentHash !== p.source.contentHash ? "o documento importado mudou depois da proposta" : null;
}
