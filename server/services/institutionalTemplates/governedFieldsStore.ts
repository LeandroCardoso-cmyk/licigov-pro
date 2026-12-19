/**
 * Leitura dos campos GOVERNADOS (ledger institucional existente), com verificação de integridade e de contrato.
 * Compartilhada pelo serviço de registro e pelos adapters canônicos: UMA leitura, UMA validação.
 *  - escopo PROCESSO: decisão corrente `procurement.source_fields` (assunto = id do processo);
 *  - escopo ÓRGÃO:    decisão corrente `institutional.policy` (assunto = `GOVERNED_ORG_SUBJECT`).
 */
import { getCurrentDecision } from "../../db/institutionalDecisions";
import type { InstitutionalDecision } from "../../domain/institutionalDecision";
import type { VariableCatalog2 } from "../../domain/institutionalTemplates";
import {
  GOVERNED_FIELDS_SCHEMA, decodeGovernedPayload, validateGovernedPayload, type GovernedPayload, type GovernedScope,
} from "../../domain/institutionalTemplates/governedSources";
import { TemplateSourceUnavailableError } from "./ports";

export const GOVERNED_ORG_SUBJECT = "governed-fields";

export const GOVERNED_SUBJECT_TYPE = {
  PROCESS: "procurement.source_fields", ORG: "institutional.policy",
  // DOC-MODELS (Frente C) — sujeitos documentais próprios: assunto = id do Contract Workspace / do workspace do parecer.
  CONTRACT: "contract.subject_fields", LEGAL_OPINION: "legal_opinion.subject_fields",
  // CONTRACTUAL-READINESS-01 (Frente A) — fatos do INSTRUMENTO exato: assunto = `<contratoId>:addendum|apostille:<id>` (lock contrato → instrumento).
  INSTRUMENT: "contract.instrument_fields",
} as const;
export const GOVERNED_DECISION_TYPE = { PROCESS: "source_fields_declared", ORG: "institutional_policy", CONTRACT: "source_fields_declared", LEGAL_OPINION: "source_fields_declared", INSTRUMENT: "source_fields_declared" } as const;
export const GOVERNED_OUTCOME = { PROCESS: "declarado", ORG: "estabelecida", CONTRACT: "declarado", LEGAL_OPINION: "declarado", INSTRUMENT: "declarado" } as const;

export interface GovernedRecord { readonly payload: GovernedPayload; /** Payload decodificado COMPLETO (inclui campos de outros modelos; só para preservá-los ao regravar). */ readonly raw: { sections?: Record<string, Record<string, unknown>>; roles?: Record<string, unknown>; defaults?: Record<string, unknown>; platforms?: Record<string, unknown> }; readonly hash: string; readonly revision: number; readonly decision: InstitutionalDecision }

/** Registro corrente decodificado e REVALIDADO contra o catálogo informado; `null` = nenhuma decisão registrada. */
export async function readGovernedRecord(
  organizationId: number, scope: GovernedScope, subjectId: string, catalog: VariableCatalog2,
): Promise<GovernedRecord | null> {
  const d = await getCurrentDecision(null, organizationId, GOVERNED_SUBJECT_TYPE[scope], subjectId);
  if (!d) return null;
  const source = scope === "PROCESS" ? "GOVERNED_FIELDS" : scope === "ORG" ? "GOVERNED_FIELDS_ORG" : `GOVERNED_FIELDS_${scope}`;
  const decoded = decodeGovernedPayload(d.evidence, GOVERNED_FIELDS_SCHEMA);
  if (!decoded) throw new TemplateSourceUnavailableError(source, "EVIDENCE_CORRUPT", "o registro não passa na verificação de integridade (schema/hash)");
  const valid = validateGovernedPayload(catalog, scope, decoded.payload);
  if (!valid.ok) throw new TemplateSourceUnavailableError(source, "EVIDENCE_CONTRACT_INVALID", `o registro não obedece ao catálogo ${catalog.version}: ${valid.issues[0]?.path ?? ""}`);
  return { payload: valid.value, raw: decoded.payload as GovernedRecord["raw"], hash: decoded.hash, revision: d.revision, decision: d };
}
