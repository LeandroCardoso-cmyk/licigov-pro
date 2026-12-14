/**
 * OPERATIONAL-CLOSURE-01 (Frente A) — leitura AUTORITATIVA da natureza do objeto do processo: o campo governado
 * `sections.PROCESS.naturezaObjeto` da decisão corrente `procurement.source_fields` (ledger institucional; íntegro por schema+hash).
 * Registro ilegível ⇒ falha fechada (nunca "ausente"). Sem registro ⇒ `undefined` (natureza não confirmada).
 */
import { getCurrentDecision } from "../../db/institutionalDecisions";
import { GOVERNED_FIELDS_SCHEMA, decodeGovernedPayload } from "../../domain/institutionalTemplates/governedSources";
import { GOVERNED_SUBJECT_TYPE } from "./governedFieldsStore";
import { TemplateSourceUnavailableError } from "./ports";

export async function readGovernedObjectNature(organizationId: number, processId: string): Promise<unknown> {
  const d = await getCurrentDecision(null, organizationId, GOVERNED_SUBJECT_TYPE.PROCESS, processId);
  if (!d) return undefined;
  const decoded = decodeGovernedPayload(d.evidence, GOVERNED_FIELDS_SCHEMA);
  if (!decoded) throw new TemplateSourceUnavailableError("GOVERNED_FIELDS", "EVIDENCE_CORRUPT", "o registro não passa na verificação de integridade (schema/hash)");
  const sections = (decoded.payload as { sections?: Record<string, Record<string, unknown>> }).sections;
  return sections?.PROCESS?.naturezaObjeto;
}
