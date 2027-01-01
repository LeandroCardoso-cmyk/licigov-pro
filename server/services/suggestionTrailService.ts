/** LICIGOV-FAST-DOC-JOURNEY-01 — confirmações de sugestões da IA na linha do tempo, derivadas do registro governado do processo. Só leitura, restrita ao órgão. */
import { and, asc, eq, like } from "drizzle-orm";
import { institutionalDecisionsTable } from "../../drizzle/schema";
import { getDb } from "../db/connection";
import { fromDbDatetime } from "../db/institutionalConsultations";
import { labelOfVariable } from "../domain/institutionalTemplates/progressiveDraft";
import { isCatalogV2 } from "../domain/institutionalTemplates/astVersions";
import { confirmedFieldsOf, suggestionSummary, type TimelineEntry } from "../domain/suggestionTrail";
import { VERIFIED_PROPOSAL_MARK } from "./authoring/dfdProposalAcceptance";
import { GOVERNED_SUBJECT_TYPE } from "./institutionalTemplates/governedFieldsStore";
import { getTemplateWorkflowPorts, templateWorkflowPortsConfigured } from "./institutionalTemplates/portsRegistry";

const t = institutionalDecisionsTable;

export async function listSuggestionTrail(organizationId: number, processId: string): Promise<TimelineEntry[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select({ id: t.id, reason: t.reason, evidence: t.evidence, by: t.recordedByUserId, at: t.recordedAt }).from(t)
    .where(and(eq(t.organizationId, organizationId), eq(t.subjectType, GOVERNED_SUBJECT_TYPE.PROCESS), eq(t.subjectId, processId), like(t.reason, `${VERIFIED_PROPOSAL_MARK}%`)))
    .orderBy(asc(t.revision));
  const catalogs = templateWorkflowPortsConfigured() ? getTemplateWorkflowPorts().catalog : null;
  return rows.flatMap((r) => {
    const fields = confirmedFieldsOf(r.reason);
    if (!fields) return [];
    const version = /"catalogVersion"\s*:\s*"([^"\\]+)/.exec((r.evidence ?? "").replace(/\\"/g, '"'))?.[1];
    const catalog: unknown = version ? catalogs?.byVersion(version) : null;
    const vars = isCatalogV2(catalog) ? catalog.vars : [];
    const labelOf = (name: string) => labelOfVariable(vars.find((v) => v.name === name), name);
    return [{ id: `sugestao-${r.id}`, order: 0, eventType: "decision", actor: String(r.by), summary: suggestionSummary(fields.names, fields.edited, labelOf), refId: r.id, createdAt: fromDbDatetime(r.at) ?? r.at }];
  });
}
