/**
 * PB-DOC-JOURNEY-01 — leitura do documento de definição do objeto do processo (decisão registrada + documentos existentes) e da entrada governada
 * para registrá-la na própria etapa. Só leitura, restrita ao órgão; a gravação é a rota comum `governed.recordProcessFields` (gestor, CAS, ledger).
 */
import { getCurrentDecision } from "../db/institutionalDecisions";
import { getLatestEmittedByOrigin } from "../db/officialDocuments";
import { getGeneratedDocumentByKind } from "../db/procurement";
import {
  DEFINITION_DOCUMENT_CATALOG, DEFINITION_DOCUMENT_PATH, DEFINITION_DOCUMENT_VARIABLE, definitionDecisionOf, type DefinitionDocumentState,
} from "../domain/definitionDocument";
import { isCatalogV2 } from "../domain/institutionalTemplates/astVersions";
import { GOVERNED_FIELDS_SCHEMA, decodeGovernedPayload } from "../domain/institutionalTemplates/governedSources";
import { computeGovernedCapture, type GovernedCaptureView } from "./institutionalTemplates/governedBlockingFields";
import { GOVERNED_SUBJECT_TYPE } from "./institutionalTemplates/governedFieldsStore";
import type { TemplatePorts } from "./institutionalTemplates/ports";

const DOMAIN = "processo_licitatorio";

async function decisionOf(organizationId: number, processId: string): Promise<Pick<DefinitionDocumentState, "decision" | "unreadable">> {
  const d = await getCurrentDecision(null, organizationId, GOVERNED_SUBJECT_TYPE.PROCESS, processId);
  if (!d) return { decision: null, unreadable: false };
  const decoded = decodeGovernedPayload(d.evidence, GOVERNED_FIELDS_SCHEMA);
  if (!decoded) return { decision: null, unreadable: true };
  const sections = (decoded.payload as { sections?: Record<string, Record<string, unknown>> }).sections;
  return { decision: definitionDecisionOf(sections?.PROCESS?.[DEFINITION_DOCUMENT_PATH]), unreadable: false };
}

export async function getDefinitionDocumentState(organizationId: number, processId: string): Promise<DefinitionDocumentState> {
  const presence = async (kind: "tr" | "projeto_basico") => {
    const [draft, official] = await Promise.all([getGeneratedDocumentByKind(processId, organizationId, kind), getLatestEmittedByOrigin(organizationId, DOMAIN, processId, kind)]);
    return { draft: !!draft?.content.trim(), official: official !== null };
  };
  const [decision, termoReferencia, projetoBasico] = await Promise.all([decisionOf(organizationId, processId), presence("tr"), presence("projeto_basico")]);
  return { ...decision, termoReferencia, projetoBasico };
}

/** Entrada da decisão, com o valor atual reaberto. `null` ⇒ modelos indisponíveis neste ambiente. */
export async function getDefinitionDocumentCapture(ports: TemplatePorts | null, organizationId: number, processId: string): Promise<GovernedCaptureView | null> {
  const catalog = ports?.catalog.byVersion(DEFINITION_DOCUMENT_CATALOG);
  if (!catalog || !isCatalogV2(catalog)) return null;
  const view = await computeGovernedCapture({ organizationId, processId, catalog, pendingPaths: [`vars.${DEFINITION_DOCUMENT_VARIABLE}`] });
  return {
    ...view,
    blockingFields: view.blockingFields.map((f) => {
      const current = view.currentBySource[f.source]?.[f.path];
      return { ...f, label: "Documento que define o objeto", ...(current !== undefined ? { currentValue: current } : {}) };
    }),
  };
}
