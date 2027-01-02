/**
 * R4 / PR-07 — repositório do ledger APPEND-ONLY `institutional_decisions` (migration 0312).
 *
 * Só INSERT e SELECT: não existe caminho de UPDATE/DELETE nesta tabela (guarda estática em
 * `institutional-decision-ledger.test.ts`). Toda leitura é tenant-scoped (organization_id do contexto).
 * A transação, o lock do assunto e a decisão (replay/CAS/insert) ficam no serviço
 * `institutionalDecisionService`; aqui só há primitivas que recebem o executor.
 */
import { and, asc, desc, eq, like } from "drizzle-orm";
import { getDb } from "./connection";
import {
  institutionalDecisionsTable, directProcurementWorkspacesTable, institutionalTemplateRevisionsTable, documentCompositionManifestsTable,
  procurementProcessesTable, organizations, contractWorkspacesTable, contractAddendaTable, legalOpinionWorkspacesTable, contractWsApostillesTable,
} from "../../drizzle/schema";
import { isDuplicateKeyError, type ProcurementExecutor } from "./procurement";
import type { DecisionSubjectType, InstitutionalDecision, InstitutionalDecisionType, AuthorityValidation } from "../domain/institutionalDecision";

/** Outra gravação da MESMA revisão (ou da mesma chave) venceu a corrida — o serviço converte em CONFLICT. */
export class DecisionWriteRaceError extends Error {
  constructor() { super("institutional_decision_write_race"); this.name = "DecisionWriteRaceError"; }
}

type Row = typeof institutionalDecisionsTable.$inferSelect;

function parseEvidence(raw: string | null): string[] {
  if (!raw) return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
}

function fromRow(r: Row): InstitutionalDecision {
  return {
    id: r.id, organizationId: r.organizationId, subjectType: r.subjectType as DecisionSubjectType, subjectId: r.subjectId,
    decisionType: r.decisionType as InstitutionalDecisionType, outcome: r.outcome, revision: r.revision,
    supersedesDecisionId: r.supersedesDecisionId ?? null, decidedByName: r.decidedByName, decidedByRole: r.decidedByRole,
    decidedByUserId: r.decidedByUserId ?? null, decidedAt: r.decidedAt, basisReference: r.basisReference, reason: r.reason,
    evidence: parseEvidence(r.evidence), recordedByUserId: r.recordedByUserId,
    authorityValidation: r.authorityValidation as AuthorityValidation, correlationId: r.correlationId,
    idempotencyKey: r.idempotencyKey, requestHash: r.requestHash,
  };
}

/**
 * Lock do ASSUNTO (linha-pai) para serializar decisões concorrentes sobre ele. Devolve false se o assunto não
 * existe no órgão (anti-enumeração: o serviço responde NOT_FOUND neutro).
 */
export async function lockDecisionSubject(
  tx: ProcurementExecutor, organizationId: number, subjectType: DecisionSubjectType, subjectId: string,
): Promise<boolean> {
  if (subjectType === "direct_procurement.ratification" || subjectType === "direct_procurement.instruction_reopening"
    || subjectType === "direct_procurement.legal_opinion" || subjectType === "direct_procurement.publicity") {
    const rows = await tx.select({ id: directProcurementWorkspacesTable.id }).from(directProcurementWorkspacesTable)
      .where(and(eq(directProcurementWorkspacesTable.id, subjectId), eq(directProcurementWorkspacesTable.organizationId, organizationId)))
      .for("update");
    return rows.length === 1;
  }
  // PROMPT 16 — registro de parecer externo do ADITIVO: assunto `<contractId>:<addendumId>`. Primeira trava = linha do contrato (mesma
  // ordem da formalização: contrato → aditivo); aditivo de outro contrato/órgão é indistinguível de inexistente (fail-closed).
  if (subjectType === "contract_addendum.legal_opinion") {
    const [contractId, addendumId, extra] = subjectId.split(":");
    if (!contractId || !addendumId || extra !== undefined) return false;
    const ws = await tx.select({ id: contractWorkspacesTable.id }).from(contractWorkspacesTable)
      .where(and(eq(contractWorkspacesTable.id, contractId), eq(contractWorkspacesTable.organizationId, organizationId)))
      .for("update");
    if (ws.length !== 1) return false;
    const ad = await tx.select({ id: contractAddendaTable.id }).from(contractAddendaTable)
      .where(and(eq(contractAddendaTable.id, addendumId), eq(contractAddendaTable.contractId, contractId), eq(contractAddendaTable.organizationId, organizationId)))
      .for("update");
    return ad.length === 1;
  }
  // D2 — recuperação excepcional de acesso: serializa TODA a cadeia (pedido, confirmação, revogação, convite e aceite) na linha do ÓRGÃO.
  if (subjectType === "platform.access_recovery") {
    const rows = await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, organizationId)).for("update");
    return rows.length === 1;
  }
  // DOC-MODELS (Frente C) — campos governados do sujeito documental: lock da linha do PRÓPRIO sujeito (contrato / parecer), tenant-scoped.
  if (subjectType === "contract.subject_fields") {
    const rows = await tx.select({ id: contractWorkspacesTable.id }).from(contractWorkspacesTable)
      .where(and(eq(contractWorkspacesTable.id, subjectId), eq(contractWorkspacesTable.organizationId, organizationId)))
      .for("update");
    return rows.length === 1;
  }
  // CONTRACTUAL-READINESS-01 (Frente A) — fatos do INSTRUMENTO: `<contractId>:addendum:<id>` | `<contractId>:apostille:<id>`. Primeira trava = linha
  // do CONTRATO, depois a do instrumento (ordem da formalização/adoção); instrumento de outro contrato/órgão é indistinguível de inexistente.
  if (subjectType === "contract.instrument_fields") {
    // DIRECT-CONTRACT-EXTINCTION-DELTA-01 — fatos da EXTINÇÃO do contrato (`<contractId>:extinction`): sem linha própria; trava só o contrato.
    const parts = subjectId.split(":");
    // DIRECT-CONTRACT-MODEL-ADOPTION-01 — fatos da MINUTA contratual (`<contractId>:contract`): mesma trava (só o contrato).
    if (parts.length === 2 && (parts[1] === "extinction" || parts[1] === "contract")) {
      const rows = await tx.select({ id: contractWorkspacesTable.id }).from(contractWorkspacesTable)
        .where(and(eq(contractWorkspacesTable.id, parts[0]), eq(contractWorkspacesTable.organizationId, organizationId)))
        .for("update");
      return parts[0].length > 0 && rows.length === 1;
    }
    const [contractId, tag, instrumentId, extra] = subjectId.split(":");
    if (!contractId || !instrumentId || extra !== undefined || (tag !== "addendum" && tag !== "apostille")) return false;
    const ws = await tx.select({ id: contractWorkspacesTable.id }).from(contractWorkspacesTable)
      .where(and(eq(contractWorkspacesTable.id, contractId), eq(contractWorkspacesTable.organizationId, organizationId)))
      .for("update");
    if (ws.length !== 1) return false;
    const t = tag === "addendum" ? contractAddendaTable : contractWsApostillesTable;
    const rows = await tx.select({ id: t.id }).from(t)
      .where(and(eq(t.id, instrumentId), eq(t.contractId, contractId), eq(t.organizationId, organizationId)))
      .for("update");
    return rows.length === 1;
  }
  // CONTRACTUAL-OPERATIONAL-FINAL-01 — atos do ciclo de vida do CONTRATO: lock da linha do contrato (mesma primeira trava dos instrumentos).
  if (subjectType === "contract.legal_opinion" || subjectType === "contract.activation" || subjectType === "contract.publication"
    || subjectType === "contract.extinction") {
    const rows = await tx.select({ id: contractWorkspacesTable.id }).from(contractWorkspacesTable)
      .where(and(eq(contractWorkspacesTable.id, subjectId), eq(contractWorkspacesTable.organizationId, organizationId)))
      .for("update");
    return rows.length === 1;
  }
  if (subjectType === "contract_apostille.formalization") {
    const [contractId, apostilleId, extra] = subjectId.split(":");
    if (!contractId || !apostilleId || extra !== undefined) return false;
    const ws = await tx.select({ id: contractWorkspacesTable.id }).from(contractWorkspacesTable)
      .where(and(eq(contractWorkspacesTable.id, contractId), eq(contractWorkspacesTable.organizationId, organizationId))).for("update");
    if (ws.length !== 1) return false;
    const ap = await tx.select({ id: contractWsApostillesTable.id }).from(contractWsApostillesTable)
      .where(and(eq(contractWsApostillesTable.id, apostilleId), eq(contractWsApostillesTable.contractId, contractId), eq(contractWsApostillesTable.organizationId, organizationId)))
      .for("update");
    return ap.length === 1;
  }
  if (subjectType === "legal_opinion.subject_fields") {
    const rows = await tx.select({ id: legalOpinionWorkspacesTable.id }).from(legalOpinionWorkspacesTable)
      .where(and(eq(legalOpinionWorkspacesTable.id, subjectId), eq(legalOpinionWorkspacesTable.organizationId, organizationId)))
      .for("update");
    return rows.length === 1;
  }
  // Modelos Institucionais — o assunto é a REVISÃO EXATA (aprovação/publicação/depreciação). Lock da linha-pai da revisão,
  // tenant-scoped; revisão de outro tenant é indistinguível de inexistente (anti-enumeração, fail-closed).
  if (subjectType === "institutional_template.approval" || subjectType === "institutional_template.publication"
    || subjectType === "institutional_template.deprecation" || subjectType === "institutional_template.import_provenance"
    || subjectType === "institutional_template.legal_evidence") {
    const rows = await tx.select({ id: institutionalTemplateRevisionsTable.id }).from(institutionalTemplateRevisionsTable)
      .where(and(eq(institutionalTemplateRevisionsTable.id, subjectId), eq(institutionalTemplateRevisionsTable.organizationId, organizationId)))
      .for("update");
    return rows.length === 1;
  }
  // Institutional Templates (multi-modelo) — fontes governadas por decisão. Cada lock é
  // tenant-scoped; recurso de outro tenant é indistinguível de inexistente (fail-closed).
  if (subjectType === "procurement.source_fields" || subjectType === "procurement.budget_disclosure") {
    const rows = await tx.select({ id: procurementProcessesTable.id }).from(procurementProcessesTable)
      .where(and(eq(procurementProcessesTable.id, subjectId), eq(procurementProcessesTable.organizationId, organizationId)))
      .for("update");
    if (rows.length === 1) return true;
    // Frente C — o sujeito de contratação pode ser o workspace da Contratação Direta (ids globalmente únicos por
    // `contracting_subjects`): mesma trava tenant-scoped da linha-pai; outro órgão ⇒ inexistente.
    const direct = await tx.select({ id: directProcurementWorkspacesTable.id }).from(directProcurementWorkspacesTable)
      .where(and(eq(directProcurementWorkspacesTable.id, subjectId), eq(directProcurementWorkspacesTable.organizationId, organizationId)))
      .for("update");
    return direct.length === 1;
  }
  // PB-DOC-JOURNEY-01 — peça técnica: trava a linha do PROCESSO licitatório (todas as peças do processo serializam entre si).
  if (subjectType === "procurement.technical_piece") {
    const [processId, pieceId, extra] = subjectId.split(":");
    if (!processId || !pieceId || extra !== undefined) return false;
    const rows = await tx.select({ id: procurementProcessesTable.id }).from(procurementProcessesTable)
      .where(and(eq(procurementProcessesTable.id, processId), eq(procurementProcessesTable.organizationId, organizationId)))
      .for("update");
    return rows.length === 1;
  }
  if (subjectType === "institutional.policy") {
    // A política é do ÓRGÃO: serializa as decisões do órgão pelo lock da linha da própria organização.
    const rows = await tx.select({ id: organizations.id }).from(organizations)
      .where(eq(organizations.id, organizationId)).for("update");
    return rows.length === 1;
  }
  // Revisão humana de um documento composto — o assunto é `<manifestId>:<chave>`; o lock é do M1 (INSERT-only; o lock
  // serializa apenas as decisões sobre ele, nunca o altera).
  if (subjectType === "institutional_template.ai_acceptance" || subjectType === "institutional_template.deviation_acknowledgment"
      || subjectType === "institutional_template.slot_resolution") {
    const manifestId = subjectId.split(":")[0] ?? "";
    if (!manifestId) return false;
    const rows = await tx.select({ id: documentCompositionManifestsTable.id }).from(documentCompositionManifestsTable)
      .where(and(
        eq(documentCompositionManifestsTable.id, manifestId), eq(documentCompositionManifestsTable.organizationId, organizationId),
        eq(documentCompositionManifestsTable.stage, "GENERATION")))
      .for("update");
    return rows.length === 1;
  }
  return false;
}

export async function getDecisionByIdempotencyKey(
  exec: ProcurementExecutor, organizationId: number, idempotencyKey: string,
): Promise<InstitutionalDecision | null> {
  const rows = await exec.select().from(institutionalDecisionsTable)
    .where(and(eq(institutionalDecisionsTable.organizationId, organizationId), eq(institutionalDecisionsTable.idempotencyKey, idempotencyKey)))
    .limit(1);
  return rows.length ? fromRow(rows[0]) : null;
}

/** Decisão CORRENTE do assunto = a de maior revisão (as anteriores ficam como histórico superado). */
export async function getCurrentDecision(
  exec: ProcurementExecutor | null, organizationId: number, subjectType: DecisionSubjectType, subjectId: string,
  /** PROMPT 16 — leitura TRAVANTE (FOR SHARE: último commit, independente do snapshot) para revalidar sob a trava do assunto. */
  opts: { locking?: boolean } = {},
): Promise<InstitutionalDecision | null> {
  const db = exec ?? await getDb();
  if (!db) return null;
  const q = db.select().from(institutionalDecisionsTable)
    .where(and(
      eq(institutionalDecisionsTable.organizationId, organizationId),
      eq(institutionalDecisionsTable.subjectType, subjectType),
      eq(institutionalDecisionsTable.subjectId, subjectId),
    ))
    .orderBy(desc(institutionalDecisionsTable.revision)).limit(1);
  const rows = opts.locking ? await q.for("share") : await q;
  return rows.length ? fromRow(rows[0]) : null;
}

/** Histórico completo do assunto, da 1ª revisão à corrente. */
export async function listDecisions(
  organizationId: number, subjectType: DecisionSubjectType, subjectId: string,
): Promise<InstitutionalDecision[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(institutionalDecisionsTable)
    .where(and(
      eq(institutionalDecisionsTable.organizationId, organizationId),
      eq(institutionalDecisionsTable.subjectType, subjectType),
      eq(institutionalDecisionsTable.subjectId, subjectId),
    ))
    .orderBy(asc(institutionalDecisionsTable.revision));
  return rows.map(fromRow);
}

/** INSERT puro. Colisão de PK/UNIQUE (revisão ou chave já gravadas por outra transação) ⇒ DecisionWriteRaceError. */
export async function insertDecision(tx: ProcurementExecutor, d: InstitutionalDecision): Promise<void> {
  try {
    await tx.insert(institutionalDecisionsTable).values({
      id: d.id, organizationId: d.organizationId, subjectType: d.subjectType, subjectId: d.subjectId,
      decisionType: d.decisionType, outcome: d.outcome, revision: d.revision, supersedesDecisionId: d.supersedesDecisionId,
      decidedByName: d.decidedByName, decidedByRole: d.decidedByRole, decidedByUserId: d.decidedByUserId,
      decidedAt: d.decidedAt, basisReference: d.basisReference, reason: d.reason, evidence: JSON.stringify(d.evidence),
      recordedByUserId: d.recordedByUserId, authorityValidation: d.authorityValidation, correlationId: d.correlationId,
      idempotencyKey: d.idempotencyKey, requestHash: d.requestHash,
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) throw new DecisionWriteRaceError();
    throw err;
  }
}

/**
 * Decisões do tipo cujo assunto começa por `<prefixo>` (ex.: `<manifestId>:`) — tenant-scoped, ordem estável. O prefixo é
 * escapado: só casa assuntos que realmente o iniciam (sem curinga vindo do chamador).
 */
export async function listDecisionsBySubjectPrefix(
  organizationId: number, subjectType: DecisionSubjectType, prefix: string, exec?: ProcurementExecutor,
  /** Último commit, e não o retrato da transação (para reconferir sob a trava do assunto). */
  opts: { locking?: boolean } = {},
): Promise<InstitutionalDecision[]> {
  const db = exec ?? await getDb();
  if (!db) return [];
  const escaped = prefix.replace(/[\\%_]/g, (c) => `\\${c}`);
  const q = db.select().from(institutionalDecisionsTable)
    .where(and(
      eq(institutionalDecisionsTable.organizationId, organizationId),
      eq(institutionalDecisionsTable.subjectType, subjectType),
      like(institutionalDecisionsTable.subjectId, `${escaped}%`),
    ))
    .orderBy(asc(institutionalDecisionsTable.subjectId), asc(institutionalDecisionsTable.revision));
  const rows = opts.locking ? await q.for("share") : await q;
  return rows.map(fromRow).filter((d) => d.subjectId.startsWith(prefix));
}

/** Decisão CORRENTE (maior revisão) de CADA assunto do tipo, tenant-scoped, em ordem estável de assunto. */
export async function listCurrentDecisionsBySubjectType(
  organizationId: number, subjectType: DecisionSubjectType, exec?: ProcurementExecutor,
): Promise<InstitutionalDecision[]> {
  const db = exec ?? await getDb();
  if (!db) return [];
  const rows = await db.select().from(institutionalDecisionsTable)
    .where(and(eq(institutionalDecisionsTable.organizationId, organizationId), eq(institutionalDecisionsTable.subjectType, subjectType)))
    .orderBy(asc(institutionalDecisionsTable.subjectId), desc(institutionalDecisionsTable.revision));
  const out: InstitutionalDecision[] = [];
  let last: string | null = null;
  for (const r of rows) {
    if (r.subjectId === last) continue; // já pegou a maior revisão deste assunto
    last = r.subjectId;
    out.push(fromRow(r));
  }
  return out;
}
