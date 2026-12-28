/**
 * MINUTA-REUSE-01 (C) — quais registros feitos a partir de proposta perderam o apoio porque o documento importado mudou. Só leitura: o valor
 * registrado e os documentos emitidos não são tocados. A revisão do processo mostra a conferência a refazer e a emissão a exige.
 */
import { and, desc, eq, ne } from "drizzle-orm";
import { importDocumentStaging } from "../../../drizzle/schema";
import { getDb } from "../../db/connection";
import { listContextFacts } from "../../db/procurementContext";
import { maskPersonalData } from "../../domain/dfdFieldProposalContract";
import { resolveField, type ContextPath } from "../../domain/canonicalProcurementContext";
import { authorityEntryOf } from "../../domain/institutionalTemplates/editalAuthorityMatrix";
import { labelOfVariable } from "../../domain/institutionalTemplates/progressiveDraft";
import type { VariableCatalog2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { excerptStillPresent, linkHolds, proposalOfSourceVersion, readConferenceLinks } from "../../domain/proposalConference";
import { trParamPath } from "../../domain/trStructuredParams";
import { readGovernedRecord } from "../institutionalTemplates/governedFieldsStore";
import { readProposalSources } from "./assistedDraftService";

export interface SupersededConference { readonly variable: string; readonly label: string; readonly excerpt: string; /** Onde o valor está: registro governado ou fato do processo. */ readonly store: "governed" | "context" }

export async function supersededConferences(p: { readonly organizationId: number; readonly processId: string; readonly catalog: VariableCatalog2 }): Promise<readonly SupersededConference[]> {
  const [record, facts] = await Promise.all([readGovernedRecord(p.organizationId, "PROCESS", p.processId, p.catalog), listContextFacts(p.organizationId, p.processId)]);
  const section = record?.raw.sections?.PROCESS ?? {};
  const links = readConferenceLinks(section);
  const candidates: Array<{ variable: string; label: string; proposal: string; store: SupersededConference["store"] }> = [];
  for (const def of p.catalog.vars) {
    const label = labelOfVariable(def, def.name);
    const link = def.source === "PROCESS" ? links[def.name] : undefined;
    if (link && linkHolds(link, section[def.path])) candidates.push({ variable: def.name, label, proposal: link.proposal, store: "governed" });
    const entry = authorityEntryOf(def.name)?.entry;
    const path: ContextPath | null = entry === "REQUESTING_UNIT" ? "demand.requestingUnit" : entry === "TR_SECTION" ? trParamPath(def.name) : null;
    const proposal = path ? proposalOfSourceVersion(resolveField(path, facts).source?.version) : null;
    if (proposal) candidates.push({ variable: def.name, label, proposal, store: "context" });
  }
  if (candidates.length === 0) return [];
  const sources = await readProposalSources(p, [...new Set(candidates.map((c) => c.proposal))]);
  const db = await getDb();
  if (!db) return [];
  const documents = new Map<string, { id: number; revision: number; contentHash: string; text: string } | null>();
  for (const kind of new Set([...sources.values()].flatMap((s) => (s.source ? [s.source.documentKind ?? "dfd"] : [])))) {
    const [row] = await db.select({
      id: importDocumentStaging.id, revision: importDocumentStaging.revision, contentHash: importDocumentStaging.contentHash, raw: importDocumentStaging.rawContent, reviewed: importDocumentStaging.reviewedContent,
    }).from(importDocumentStaging).where(and(
      eq(importDocumentStaging.organizationId, p.organizationId), eq(importDocumentStaging.procurementProcessId, p.processId),
      eq(importDocumentStaging.documentKind, kind), ne(importDocumentStaging.status, "rejected"),
    )).orderBy(desc(importDocumentStaging.id)).limit(1);
    documents.set(kind, row ? { id: row.id, revision: row.revision, contentHash: row.contentHash, text: row.reviewed ?? row.raw } : null);
  }
  return candidates.flatMap((c) => {
    const { source, evidence } = sources.get(c.proposal) ?? {};
    const support = evidence?.[c.variable];
    const excerpt = support?.origin === "documento" ? support.excerpt : "";
    // Sugestão técnica ou redação apoiada só nos dados do processo não depende do documento importado.
    if (!source || !excerpt) return [];
    const now = documents.get(source.documentKind ?? "dfd") ?? null;
    if (now && now.id === source.stagingId && now.revision === source.revision && now.contentHash === source.contentHash) return [];
    // O trecho pode citar o texto com contato ou CPF omitido, como a IA o recebeu.
    return now && (excerptStillPresent(excerpt, now.text) || excerptStillPresent(excerpt, maskPersonalData(now.text))) ? [] : [{ variable: c.variable, label: c.label, excerpt, store: c.store }];
  });
}
