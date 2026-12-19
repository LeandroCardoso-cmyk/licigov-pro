import { createHash } from "node:crypto";
/**
 * ADMIN-2 — persistência da gestão comercial do Control Center: interações (CRM, append-only), propostas com valor
 * explícito, contratos comerciais do fornecedor e arquivos governados. Dados do FORNECEDOR, acessados só por procedures
 * de plataforma (nunca por `tenantProcedure`).
 *
 * Toda mutação: transação, travas explícitas (`FOR UPDATE`) do cliente/registro, CAS por `row_version` onde há edição,
 * idempotência por chave (mesma chave com pedido diferente ⇒ `IDEMPOTENCY_KEY_REUSED`), auditoria na mesma transação
 * (fail-closed) sem texto livre, valores em centavos inteiros. Nada é apagado: arquivo é arquivado logicamente.
 */
import { proposalGlobalCents } from "@shared/commercialTerms";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  commercialClientInteractionsTable,
  commercialClientsTable,
  commercialCommitmentsTable,
  commercialContractsTable,
  commercialFilesTable,
  commercialInvoicesTable,
  commercialProposalsTable,
  commercialReceiptsTable,
} from "../../drizzle/schema";
import {
  insertControlCenterAudit,
  isDuplicateKeyError,
  requireControlCenterDb,
  txBody,
  type ControlCenterActor,
  type DbExecutor,
} from "./controlCenterShared";
import {
  BILLING_PERIODS,
  canTransitionContract,
  canTransitionProposal,
  commercialRequestHash,
  contractActivationIssue,
  contractDisplayState,
  CONTRACT_TERM_ISSUE_MESSAGES,
  INTERACTION_KINDS,
  PROPOSAL_STATUSES_REQUIRING_REASON,
  proposalDisplayState,
  validateContractDates,
  type BillingPeriod,
  type CommercialContractStatus,
  type CommercialFileEntityType,
  type InteractionKind,
  type ProposalStatus,
} from "../domain/commercialRecords";
import { calendarDateInSaoPaulo, parseCalendarDate } from "../domain/licenseResolution";
import { ALL_BUSINESS_DOMAIN_CODES } from "../domain/businessDomain";
import { normalizeConditions, parseConditionsJson, parseIssuerSnapshot, type SupplierConditionKey } from "@shared/supplierCompanyProfile";
import { buildIssuerSnapshot, getDefaultConditions, getSupplierProfileRow } from "./supplierCompanyProfile";

export class CommercialRecordError extends Error {
  constructor(
    readonly code:
      | "NOT_FOUND"
      | "CLIENT_NOT_FOUND"
      | "INVALID"
      | "CONFLICT"
      | "VERSION_CONFLICT"
      | "INVALID_TRANSITION"
      | "IDEMPOTENCY_KEY_REUSED",
    message: string,
  ) {
    super(message);
    this.name = "CommercialRecordError";
  }
}

export type InteractionRow = typeof commercialClientInteractionsTable.$inferSelect;
export type ProposalRow = typeof commercialProposalsTable.$inferSelect;
export type ContractRow = typeof commercialContractsTable.$inferSelect;
export type CommercialFileRow = typeof commercialFilesTable.$inferSelect;

const today = () => calendarDateInSaoPaulo(new Date());
const nowSql = sql`CURRENT_TIMESTAMP(3)`;
const corr = (a: ControlCenterActor) => a.correlationId.slice(0, 64);

function optText(v: string | null | undefined, max: number): string | null {
  if (v === null || v === undefined) return null;
  const t = v.trim();
  return t === "" ? null : t.slice(0, max);
}

function requireDate(v: string | null | undefined, field: string, required: boolean): string | null {
  if (v === null || v === undefined || v === "") {
    if (required) throw new CommercialRecordError("INVALID", `Informe ${field}.`);
    return null;
  }
  const d = parseCalendarDate(v);
  if (!d) throw new CommercialRecordError("INVALID", `${field.charAt(0).toUpperCase()}${field.slice(1)}: data inválida (AAAA-MM-DD).`);
  return d;
}

async function lockClient(tx: DbExecutor, clientId: number) {
  const [client] = await tx.select({ id: commercialClientsTable.id }).from(commercialClientsTable)
    .where(eq(commercialClientsTable.id, clientId)).for("update");
  if (!client) throw new CommercialRecordError("CLIENT_NOT_FOUND", "Cliente não encontrado.");
  return client;
}

function rethrowDuplicate(err: unknown, message: string): never {
  if (isDuplicateKeyError(err)) throw new CommercialRecordError("CONFLICT", message);
  throw err;
}

// ─── Interações (CRM) ──────────────────────────────────────────────────────────

export interface InteractionInput {
  clientId: number;
  kind: InteractionKind;
  occurredOn: string;
  summary: string;
  nextStep?: string | null;
  nextStepOn?: string | null;
  idempotencyKey: string;
}

function cleanInteraction(i: InteractionInput) {
  if (!(INTERACTION_KINDS as readonly string[]).includes(i.kind)) throw new CommercialRecordError("INVALID", "Tipo de interação inválido.");
  const occurredOn = requireDate(i.occurredOn, "a data da interação", true)!;
  if (occurredOn > today()) throw new CommercialRecordError("INVALID", "A interação registra algo já ocorrido: a data não pode ser futura (use o próximo passo para agendar).");
  const summary = i.summary.trim();
  if (summary.length < 3) throw new CommercialRecordError("INVALID", "Descreva a interação (mínimo 3 caracteres).");
  const nextStep = optText(i.nextStep, 500);
  const nextStepOn = requireDate(i.nextStepOn, "a data do próximo passo", false);
  if (nextStepOn && !nextStep) throw new CommercialRecordError("INVALID", "Descreva o próximo passo agendado.");
  if (nextStepOn && nextStepOn < occurredOn) throw new CommercialRecordError("INVALID", "O próximo passo não pode ser anterior à interação.");
  return { kind: i.kind, occurredOn, summary: summary.slice(0, 5000), nextStep, nextStepOn };
}

export async function listClientInteractions(clientId: number): Promise<InteractionRow[]> {
  const db = await requireControlCenterDb();
  return db.select().from(commercialClientInteractionsTable)
    .where(eq(commercialClientInteractionsTable.clientId, clientId))
    .orderBy(desc(commercialClientInteractionsTable.occurredOn), desc(commercialClientInteractionsTable.id)).limit(200);
}

export async function createClientInteraction(input: InteractionInput & ControlCenterActor): Promise<{ interaction: InteractionRow; replayed: boolean }> {
  const fields = cleanInteraction(input);
  const db = await requireControlCenterDb();
  const replay = async (): Promise<{ interaction: InteractionRow; replayed: true } | null> => {
    const [ex] = await db.select().from(commercialClientInteractionsTable).where(eq(commercialClientInteractionsTable.idempotencyKey, input.idempotencyKey)).limit(1);
    if (!ex) return null;
    const same = ex.clientId === input.clientId && ex.kind === fields.kind && ex.occurredOn === fields.occurredOn && ex.summary === fields.summary
      && (ex.nextStep ?? null) === fields.nextStep && (ex.nextStepOn ?? null) === fields.nextStepOn;
    if (!same) throw new CommercialRecordError("IDEMPOTENCY_KEY_REUSED", "Esta chave de idempotência já foi usada por um registro diferente. Recarregue e tente novamente.");
    return { interaction: ex, replayed: true };
  };
  const pre = await replay();
  if (pre) return pre;
  try {
    const id = await db.transaction(async (tx) => {
      await lockClient(tx, input.clientId);
      const [ins] = await tx.insert(commercialClientInteractionsTable).values({
        clientId: input.clientId, ...fields, createdByUserId: input.actorUserId, idempotencyKey: input.idempotencyKey, correlationId: corr(input),
      }).$returningId();
      await insertControlCenterAudit(tx, input, {
        event: "commercial_interaction_recorded", clientId: input.clientId, interactionId: ins.id, kind: fields.kind,
        occurredOn: fields.occurredOn, hasNextStep: Boolean(fields.nextStep), nextStepOn: fields.nextStepOn,
      });
      return ins.id;
    });
    const [row] = await db.select().from(commercialClientInteractionsTable).where(eq(commercialClientInteractionsTable.id, id));
    return { interaction: row, replayed: false };
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      const again = await replay();
      if (again) return again;
    }
    throw err;
  }
}

// ─── Propostas ─────────────────────────────────────────────────────────────────

export interface ProposalFields {
  title: string;
  scope?: string | null;
  modules?: string[] | null;
  amountCents: number;
  billingPeriod: BillingPeriod;
  termMonths?: number | null;
  validUntil?: string | null;
  /**
   * ADMIN-UX-03 — condições comerciais DESTA proposta. Na criação, ausente (`undefined`) ⇒ copia os padrões vigentes do
   * fornecedor (sugestão, editável depois em rascunho); informado ⇒ usado como veio. Nunca sobrescrito pelos padrões.
   */
  conditions?: Partial<Record<SupplierConditionKey, string | null>> | null;
}

function cleanProposal(f: ProposalFields) {
  const title = f.title.trim();
  if (title.length < 3) throw new CommercialRecordError("INVALID", "Informe o título da proposta (mínimo 3 caracteres).");
  if (!Number.isSafeInteger(f.amountCents) || f.amountCents <= 0) throw new CommercialRecordError("INVALID", "O valor da proposta deve ser maior que zero.");
  if (!(BILLING_PERIODS as readonly string[]).includes(f.billingPeriod)) throw new CommercialRecordError("INVALID", "Periodicidade inválida.");
  const termMonths = f.termMonths ?? null;
  if (termMonths !== null && (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 120)) {
    throw new CommercialRecordError("INVALID", "A vigência proposta deve ter entre 1 e 120 meses.");
  }
  const modules = f.modules ? Array.from(new Set(f.modules)).sort() : [];
  for (const m of modules) {
    if (!(ALL_BUSINESS_DOMAIN_CODES as readonly string[]).includes(m)) throw new CommercialRecordError("INVALID", `Módulo desconhecido: ${m}.`);
  }
  return {
    title: title.slice(0, 255),
    scope: optText(f.scope, 20_000),
    modulesJson: modules.length ? JSON.stringify(modules) : null,
    amountCents: f.amountCents,
    billingPeriod: f.billingPeriod,
    termMonths,
    validUntil: requireDate(f.validUntil, "a validade da proposta", false),
  };
}

function proposalView(row: ProposalRow, todayStr: string) {
  // ADMIN-UX-03 — o snapshot bruto (com a chave do storage do logotipo) não vai para a tela; só a evidência de que existe.
  const { issuerSnapshotJson, conditionsJson, ...p } = row;
  const snapshot = parseIssuerSnapshot(issuerSnapshotJson);
  return {
    ...p,
    conditions: parseConditionsJson(conditionsJson),
    issuerSnapshot: snapshot
      ? { capturedAt: snapshot.capturedAt, registered: snapshot.profile !== null, sha256: row.issuerSnapshotSha256 }
      : null,
    modules: p.modulesJson ? (JSON.parse(p.modulesJson) as string[]) : [],
    displayState: proposalDisplayState(p, todayStr),
    // ADMIN-UX-02 (UX-10): valor global pela MESMA regra pura usada na prévia da tela; null = "não calculado".
    globalCents: proposalGlobalCents(p),
  };
}

function proposalAuditView(p: Pick<ProposalRow, "title" | "amountCents" | "billingPeriod" | "termMonths" | "validUntil" | "modulesJson" | "status" | "rowVersion">) {
  return {
    title: p.title, amountCents: p.amountCents, billingPeriod: p.billingPeriod, termMonths: p.termMonths ?? null,
    validUntil: p.validUntil ?? null, modules: p.modulesJson ?? null, status: p.status, rowVersion: p.rowVersion,
  };
}

export async function listClientProposals(clientId: number) {
  const db = await requireControlCenterDb();
  const rows = await db.select().from(commercialProposalsTable)
    .where(eq(commercialProposalsTable.clientId, clientId)).orderBy(desc(commercialProposalsTable.sequenceNo)).limit(200);
  const t = today();
  return rows.map((r) => proposalView(r, t));
}

export async function getProposalView(id: number) {
  const db = await requireControlCenterDb();
  const [row] = await db.select().from(commercialProposalsTable).where(eq(commercialProposalsTable.id, id)).limit(1);
  return row ? proposalView(row, today()) : null;
}

/** ADMIN-UX-03 — snapshot bruto da identidade do fornecedor (para o PDF; nunca enviado à tela). */
export async function getProposalIssuerSnapshot(id: number) {
  const db = await requireControlCenterDb();
  const [row] = await db.select({ json: commercialProposalsTable.issuerSnapshotJson, sha256: commercialProposalsTable.issuerSnapshotSha256 })
    .from(commercialProposalsTable).where(eq(commercialProposalsTable.id, id)).limit(1);
  if (!row?.json) return null;
  // ADMIN-UX-03 — a impressão digital é RECALCULADA: snapshot ilegível ou divergente é falha de integridade explícita,
  // nunca confundido com proposta anterior ao cadastro.
  const snapshot = parseIssuerSnapshot(row.json);
  const actual = createHash("sha256").update(row.json).digest("hex");
  if (!snapshot || !row.sha256 || actual !== row.sha256) return { integrity: false as const };
  return { integrity: true as const, snapshot, sha256: row.sha256 };
}

export async function createProposal(input: ProposalFields & ControlCenterActor & { clientId: number; idempotencyKey: string }) {
  const fields = cleanProposal(input);
  const explicitConditions = input.conditions === undefined || input.conditions === null ? null : normalizeConditions(input.conditions);
  const requestHash = commercialRequestHash(["proposal.create", input.clientId, fields, explicitConditions ?? "defaults"]);
  const db = await requireControlCenterDb();
  const replay = async () => {
    const [ex] = await db.select().from(commercialProposalsTable).where(eq(commercialProposalsTable.idempotencyKey, input.idempotencyKey)).limit(1);
    if (!ex) return null;
    if (ex.requestHash !== requestHash) throw new CommercialRecordError("IDEMPOTENCY_KEY_REUSED", "Esta chave de idempotência já foi usada por uma proposta diferente. Recarregue e tente novamente.");
    return { proposal: proposalView(ex, today()), replayed: true as const };
  };
  const pre = await replay();
  if (pre) return pre;
  try {
    const id = await db.transaction(async (tx) => {
      await lockClient(tx, input.clientId);
      const [mx] = await tx.select({ n: sql<number>`COALESCE(MAX(${commercialProposalsTable.sequenceNo}), 0)` })
        .from(commercialProposalsTable).where(eq(commercialProposalsTable.clientId, input.clientId));
      const sequenceNo = Number(mx?.n ?? 0) + 1;
      // ADMIN-UX-03 — padrões do fornecedor pré-preenchem a proposta nova (cópia: mudanças posteriores no cadastro não a alteram).
      const conditions = explicitConditions ?? (await getDefaultConditions(tx));
      const [ins] = await tx.insert(commercialProposalsTable).values({
        clientId: input.clientId, sequenceNo, ...fields, status: "draft",
        conditionsJson: conditions ? JSON.stringify(conditions) : null,
        createdByUserId: input.actorUserId, idempotencyKey: input.idempotencyKey, requestHash, correlationId: corr(input),
      }).$returningId();
      await insertControlCenterAudit(tx, input, {
        event: "commercial_proposal_created", clientId: input.clientId, proposalId: ins.id, sequenceNo,
        after: proposalAuditView({ ...fields, status: "draft", rowVersion: 0 }),
        conditionsSource: explicitConditions ? "explicit" : "supplier_defaults",
      });
      return ins.id;
    });
    return { proposal: (await getProposalView(id))!, replayed: false as const };
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      const again = await replay();
      if (again) return again;
      throw new CommercialRecordError("CONFLICT", "Outra proposta foi registrada ao mesmo tempo. Tente novamente.");
    }
    throw err;
  }
}

async function lockProposal(tx: DbExecutor, id: number, expectedRowVersion?: number) {
  const [p] = await tx.select().from(commercialProposalsTable).where(eq(commercialProposalsTable.id, id)).for("update");
  if (!p) throw new CommercialRecordError("NOT_FOUND", "Proposta não encontrada.");
  if (expectedRowVersion !== undefined && p.rowVersion !== expectedRowVersion) {
    throw new CommercialRecordError("VERSION_CONFLICT", "A proposta foi alterada por outra operação. Recarregue e tente novamente.");
  }
  return p;
}

export async function updateProposal(input: Partial<ProposalFields> & ControlCenterActor & { id: number; expectedRowVersion: number }) {
  const db = await requireControlCenterDb();
  await db.transaction(async (tx) => {
    const before = await lockProposal(tx, input.id, input.expectedRowVersion);
    if (before.status !== "draft") throw new CommercialRecordError("INVALID_TRANSITION", "Só propostas em rascunho podem ser editadas. Para mudar uma proposta enviada, retire-a e crie outra.");
    const merged = cleanProposal({
      title: input.title ?? before.title,
      scope: input.scope !== undefined ? input.scope : before.scope,
      modules: input.modules !== undefined ? input.modules : before.modulesJson ? (JSON.parse(before.modulesJson) as string[]) : [],
      amountCents: input.amountCents ?? before.amountCents,
      billingPeriod: input.billingPeriod ?? (before.billingPeriod as BillingPeriod),
      termMonths: input.termMonths !== undefined ? input.termMonths : before.termMonths,
      validUntil: input.validUntil !== undefined ? input.validUntil : before.validUntil,
    });
    const conditionsJson = input.conditions === undefined ? before.conditionsJson : JSON.stringify(normalizeConditions(input.conditions));
    await insertControlCenterAudit(tx, input, {
      event: "commercial_proposal_updated", clientId: before.clientId, proposalId: before.id,
      before: proposalAuditView(before), after: proposalAuditView({ ...merged, status: before.status, rowVersion: before.rowVersion + 1 }),
      scopeChanged: (merged.scope ?? null) !== (before.scope ?? null),
      conditionsChanged: (conditionsJson ?? null) !== (before.conditionsJson ?? null),
    });
    await tx.update(commercialProposalsTable).set({
      ...merged, conditionsJson, rowVersion: before.rowVersion + 1, updatedByUserId: input.actorUserId, updatedAt: nowSql,
    }).where(eq(commercialProposalsTable.id, before.id));
  });
  return getProposalView(input.id);
}

export async function transitionProposal(input: ControlCenterActor & { id: number; to: ProposalStatus; reason?: string | null; expectedRowVersion: number }) {
  const reason = optText(input.reason, 500);
  if (PROPOSAL_STATUSES_REQUIRING_REASON.includes(input.to) && !(reason && reason.length >= 5)) {
    throw new CommercialRecordError("INVALID", "Informe a justificativa (mínimo 5 caracteres) para recusar ou retirar a proposta.");
  }
  const db = await requireControlCenterDb();
  await db.transaction(async (tx) => {
    const before = await lockProposal(tx, input.id, input.expectedRowVersion);
    const from = before.status as ProposalStatus;
    if (!canTransitionProposal(from, input.to)) {
      throw new CommercialRecordError("INVALID_TRANSITION", `Transição não permitida: ${from} → ${input.to}.`);
    }
    const t = today();
    // ADMIN-UX-03 — no ENVIO, a identidade vigente do fornecedor é congelada na proposta (replay do PDF); depois disso,
    // editar o cadastro da empresa não altera propostas enviadas/aceitas.
    const issuer = input.to === "sent" ? buildIssuerSnapshot(await getSupplierProfileRow(tx)) : null;
    await insertControlCenterAudit(tx, input, {
      event: "commercial_proposal_status_changed", clientId: before.clientId, proposalId: before.id, from, to: input.to,
      reason, amountCents: before.amountCents, acceptedAfterValidity: input.to === "accepted" && proposalDisplayState(before, t) === "expired",
      ...(issuer ? { issuerSnapshotSha256: issuer.sha256 } : {}),
    });
    await tx.update(commercialProposalsTable).set({
      ...(issuer ? { issuerSnapshotJson: issuer.json, issuerSnapshotSha256: issuer.sha256 } : {}),
      status: input.to,
      statusReason: reason,
      ...(input.to === "sent" ? { sentAt: nowSql } : {}),
      ...(input.to === "accepted" || input.to === "rejected" || input.to === "withdrawn" ? { decidedAt: nowSql } : {}),
      rowVersion: before.rowVersion + 1, updatedByUserId: input.actorUserId, updatedAt: nowSql,
    }).where(eq(commercialProposalsTable.id, before.id));
  });
  return getProposalView(input.id);
}

// ─── Contratos comerciais ──────────────────────────────────────────────────────

export interface ContractFields {
  contractNumber: string;
  object: string;
  signedOn?: string | null;
  startsOn?: string | null;
  endsOn?: string | null;
  totalCents: number;
  monthlyCents?: number | null;
}

function cleanContract(f: ContractFields) {
  const contractNumber = f.contractNumber.trim();
  if (contractNumber.length < 1 || contractNumber.length > 64) throw new CommercialRecordError("INVALID", "Informe o número do contrato (até 64 caracteres).");
  const object = f.object.trim();
  if (object.length < 5) throw new CommercialRecordError("INVALID", "Descreva o objeto do contrato (mínimo 5 caracteres).");
  if (!Number.isSafeInteger(f.totalCents) || f.totalCents <= 0) throw new CommercialRecordError("INVALID", "O valor total do contrato deve ser maior que zero.");
  const monthlyCents = f.monthlyCents ?? null;
  if (monthlyCents !== null && (!Number.isSafeInteger(monthlyCents) || monthlyCents < 0)) throw new CommercialRecordError("INVALID", "Valor mensal inválido.");
  if (monthlyCents !== null && monthlyCents > f.totalCents) throw new CommercialRecordError("INVALID", "O valor mensal não pode superar o valor total do contrato.");
  const dates = { signedOn: f.signedOn || null, startsOn: f.startsOn || null, endsOn: f.endsOn || null };
  const issue = validateContractDates(dates);
  if (issue) throw new CommercialRecordError("INVALID", CONTRACT_TERM_ISSUE_MESSAGES[issue]);
  return {
    contractNumber, object: object.slice(0, 20_000), totalCents: f.totalCents, monthlyCents,
    signedOn: parseCalendarDate(dates.signedOn), startsOn: parseCalendarDate(dates.startsOn), endsOn: parseCalendarDate(dates.endsOn),
  };
}

function contractAuditView(c: Pick<ContractRow, "contractNumber" | "signedOn" | "startsOn" | "endsOn" | "totalCents" | "monthlyCents" | "status" | "rowVersion" | "proposalId">) {
  return {
    contractNumber: c.contractNumber, signedOn: c.signedOn ?? null, startsOn: c.startsOn ?? null, endsOn: c.endsOn ?? null,
    totalCents: c.totalCents, monthlyCents: c.monthlyCents ?? null, status: c.status, rowVersion: c.rowVersion, proposalId: c.proposalId ?? null,
  };
}

async function activeFilesFor(ex: DbExecutor, entityType: CommercialFileEntityType, entityIds: number[]) {
  if (entityIds.length === 0) return [] as CommercialFileRow[];
  return ex.select().from(commercialFilesTable)
    .where(and(eq(commercialFilesTable.entityType, entityType), inArray(commercialFilesTable.entityId, entityIds), isNull(commercialFilesTable.archivedAt)))
    .orderBy(asc(commercialFilesTable.id));
}

/** Visão pública de um arquivo: sem a chave interna do storage. */
export function fileView(f: CommercialFileRow) {
  return {
    id: f.id, entityType: f.entityType, entityId: f.entityId, fileName: f.fileName, mimeType: f.mimeType, fileSize: f.fileSize,
    fileSha256: f.fileSha256, uploadedByUserId: f.uploadedByUserId, createdAt: f.createdAt, archivedAt: f.archivedAt,
  };
}

export async function listClientContracts(clientId: number) {
  const db = await requireControlCenterDb();
  const rows = await db.select().from(commercialContractsTable)
    .where(eq(commercialContractsTable.clientId, clientId)).orderBy(desc(commercialContractsTable.id)).limit(200);
  const files = await activeFilesFor(db, "commercial_contract", rows.map((r) => r.id));
  const t = today();
  return rows.map((r) => ({
    ...r,
    displayState: contractDisplayState(r, t),
    files: files.filter((f) => f.entityId === r.id).map(fileView),
  }));
}

async function getContractView(id: number) {
  const db = await requireControlCenterDb();
  const [row] = await db.select().from(commercialContractsTable).where(eq(commercialContractsTable.id, id)).limit(1);
  if (!row) return null;
  const files = await activeFilesFor(db, "commercial_contract", [row.id]);
  return { ...row, displayState: contractDisplayState(row, today()), files: files.map(fileView) };
}

export async function createContract(input: ContractFields & ControlCenterActor & { clientId: number; proposalId?: number | null; idempotencyKey: string }) {
  const fields = cleanContract(input);
  const proposalId = input.proposalId ?? null;
  const requestHash = commercialRequestHash(["contract.create", input.clientId, proposalId, fields]);
  const db = await requireControlCenterDb();
  const replay = async () => {
    const [ex] = await db.select().from(commercialContractsTable).where(eq(commercialContractsTable.idempotencyKey, input.idempotencyKey)).limit(1);
    if (!ex) return null;
    if (ex.requestHash !== requestHash) throw new CommercialRecordError("IDEMPOTENCY_KEY_REUSED", "Esta chave de idempotência já foi usada por um contrato diferente. Recarregue e tente novamente.");
    return { contract: (await getContractView(ex.id))!, replayed: true as const };
  };
  const pre = await replay();
  if (pre) return pre;
  try {
    const id = await db.transaction(async (tx) => {
      await lockClient(tx, input.clientId);
      if (proposalId !== null) {
        const p = await lockProposal(tx, proposalId);
        if (p.clientId !== input.clientId) throw new CommercialRecordError("INVALID", "A proposta informada pertence a outro cliente.");
        if (p.status !== "accepted") throw new CommercialRecordError("INVALID_TRANSITION", "Só uma proposta ACEITA pode originar contrato.");
        const [dup] = await tx.select({ id: commercialContractsTable.id }).from(commercialContractsTable)
          .where(eq(commercialContractsTable.proposalId, proposalId)).for("update");
        if (dup) throw new CommercialRecordError("CONFLICT", `Esta proposta já originou o contrato #${dup.id}.`);
      }
      const [ins] = await tx.insert(commercialContractsTable).values({
        clientId: input.clientId, proposalId, ...fields, status: "draft",
        createdByUserId: input.actorUserId, idempotencyKey: input.idempotencyKey, requestHash, correlationId: corr(input),
      }).$returningId();
      await insertControlCenterAudit(tx, input, {
        event: "commercial_contract_created", clientId: input.clientId, contractId: ins.id,
        after: contractAuditView({ ...fields, proposalId, status: "draft", rowVersion: 0 }),
      });
      return ins.id;
    });
    return { contract: (await getContractView(id))!, replayed: false as const };
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      const again = await replay();
      if (again) return again;
      throw new CommercialRecordError("CONFLICT", "Já existe contrato com este número para o cliente (ou a proposta já originou contrato).");
    }
    throw err;
  }
}

export async function lockContract(tx: DbExecutor, id: number, expectedRowVersion?: number) {
  const [c] = await tx.select().from(commercialContractsTable).where(eq(commercialContractsTable.id, id)).for("update");
  if (!c) throw new CommercialRecordError("NOT_FOUND", "Contrato não encontrado.");
  if (expectedRowVersion !== undefined && c.rowVersion !== expectedRowVersion) {
    throw new CommercialRecordError("VERSION_CONFLICT", "O contrato foi alterado por outra operação. Recarregue e tente novamente.");
  }
  return c;
}

export async function updateContract(input: Partial<ContractFields> & ControlCenterActor & { id: number; expectedRowVersion: number }) {
  const db = await requireControlCenterDb();
  try {
    await db.transaction(async (tx) => {
      const before = await lockContract(tx, input.id, input.expectedRowVersion);
      if (before.status !== "draft") throw new CommercialRecordError("INVALID_TRANSITION", "Só contratos em rascunho podem ser editados.");
      const merged = cleanContract({
        contractNumber: input.contractNumber ?? before.contractNumber,
        object: input.object ?? before.object,
        signedOn: input.signedOn !== undefined ? input.signedOn : before.signedOn,
        startsOn: input.startsOn !== undefined ? input.startsOn : before.startsOn,
        endsOn: input.endsOn !== undefined ? input.endsOn : before.endsOn,
        totalCents: input.totalCents ?? before.totalCents,
        monthlyCents: input.monthlyCents !== undefined ? input.monthlyCents : before.monthlyCents,
      });
      await insertControlCenterAudit(tx, input, {
        event: "commercial_contract_updated", clientId: before.clientId, contractId: before.id,
        before: contractAuditView(before), after: contractAuditView({ ...merged, proposalId: before.proposalId, status: before.status, rowVersion: before.rowVersion + 1 }),
        objectChanged: merged.object !== before.object,
      });
      await tx.update(commercialContractsTable).set({
        ...merged, rowVersion: before.rowVersion + 1, updatedByUserId: input.actorUserId, updatedAt: nowSql,
      }).where(eq(commercialContractsTable.id, before.id));
    });
  } catch (err) {
    rethrowDuplicate(err, "Já existe contrato com este número para o cliente.");
  }
  return getContractView(input.id);
}

export async function transitionContract(input: ControlCenterActor & { id: number; to: CommercialContractStatus; reason?: string | null; expectedRowVersion: number }) {
  const reason = optText(input.reason, 500);
  if (input.to === "terminated" && !(reason && reason.length >= 5)) {
    throw new CommercialRecordError("INVALID", "Informe a justificativa (mínimo 5 caracteres) para encerrar o contrato.");
  }
  const db = await requireControlCenterDb();
  await db.transaction(async (tx) => {
    const before = await lockContract(tx, input.id, input.expectedRowVersion);
    const from = before.status as CommercialContractStatus;
    if (!canTransitionContract(from, input.to)) throw new CommercialRecordError("INVALID_TRANSITION", `Transição não permitida: ${from} → ${input.to}.`);
    let signedFiles = 0;
    if (input.to === "active") {
      // Trava os arquivos ativos do contrato: um arquivamento concorrente não pode esvaziar a evidência no meio da ativação.
      const files = await tx.select({ id: commercialFilesTable.id }).from(commercialFilesTable)
        .where(and(eq(commercialFilesTable.entityType, "commercial_contract"), eq(commercialFilesTable.entityId, before.id), isNull(commercialFilesTable.archivedAt)))
        .for("update");
      signedFiles = files.length;
      const issue = contractActivationIssue(before, signedFiles);
      if (issue) throw new CommercialRecordError("INVALID", CONTRACT_TERM_ISSUE_MESSAGES[issue]);
    }
    const terminatedOn = input.to === "terminated" ? today() : null;
    await insertControlCenterAudit(tx, input, {
      event: "commercial_contract_status_changed", clientId: before.clientId, contractId: before.id, from, to: input.to, reason,
      ...(input.to === "active" ? { signedFiles, signedOn: before.signedOn, startsOn: before.startsOn, endsOn: before.endsOn } : {}),
      ...(terminatedOn ? { terminatedOn } : {}),
      licenseEffect: "none — licenças são geridas por módulo no motor de licenciamento",
    });
    await tx.update(commercialContractsTable).set({
      status: input.to, statusReason: reason, rowVersion: before.rowVersion + 1, updatedByUserId: input.actorUserId, updatedAt: nowSql,
      ...(terminatedOn ? { terminatedOn } : {}),
    }).where(eq(commercialContractsTable.id, before.id));
  });
  return getContractView(input.id);
}

// ─── Arquivos governados ───────────────────────────────────────────────────────

/**
 * ADMIN-3 — registros financeiros que aceitam anexo (nota de empenho, nota fiscal, comprovante): o cliente vem SEMPRE do
 * registro no banco (nunca do pedido). Anexo de documento a registro já cancelado/estornado continua permitido (evidência).
 */
const FINANCE_FILE_OWNERS = {
  commercial_commitment: { table: commercialCommitmentsTable, label: "Empenho não encontrado." },
  commercial_invoice: { table: commercialInvoicesTable, label: "Nota fiscal não encontrada." },
  commercial_receipt: { table: commercialReceiptsTable, label: "Recebimento não encontrado." },
} as const;

async function financeFileOwner(ex: DbExecutor, entityType: keyof typeof FINANCE_FILE_OWNERS, entityId: number, lock: boolean): Promise<{ clientId: number }> {
  const { table, label } = FINANCE_FILE_OWNERS[entityType];
  const base = ex.select({ clientId: table.clientId }).from(table).where(eq(table.id, entityId));
  const [row] = lock ? await base.for("update") : await base.limit(1);
  if (!row) throw new CommercialRecordError("NOT_FOUND", label);
  return { clientId: row.clientId };
}

/** Resolve a entidade dona do arquivo (cliente + se aceita anexo agora). Dentro de transação, com trava. */
export async function lockFileOwner(tx: DbExecutor, entityType: CommercialFileEntityType, entityId: number): Promise<{ clientId: number }> {
  switch (entityType) {
    case "commercial_contract": {
      const c = await lockContract(tx, entityId);
      if (c.status === "terminated") throw new CommercialRecordError("INVALID_TRANSITION", "Contrato encerrado não recebe novos anexos.");
      return { clientId: c.clientId };
    }
    case "commercial_commitment":
    case "commercial_invoice":
    case "commercial_receipt":
      return financeFileOwner(tx, entityType, entityId, true);
  }
}

export async function resolveFileOwner(entityType: CommercialFileEntityType, entityId: number): Promise<{ clientId: number }> {
  const db = await requireControlCenterDb();
  switch (entityType) {
    case "commercial_contract": {
      const [c] = await db.select({ clientId: commercialContractsTable.clientId, status: commercialContractsTable.status })
        .from(commercialContractsTable).where(eq(commercialContractsTable.id, entityId)).limit(1);
      if (!c) throw new CommercialRecordError("NOT_FOUND", "Contrato não encontrado.");
      if (c.status === "terminated") throw new CommercialRecordError("INVALID_TRANSITION", "Contrato encerrado não recebe novos anexos.");
      return { clientId: c.clientId };
    }
    case "commercial_commitment":
    case "commercial_invoice":
    case "commercial_receipt":
      return financeFileOwner(db, entityType, entityId, false);
  }
}

export async function findCommercialFileByIdempotencyKey(key: string): Promise<CommercialFileRow | null> {
  const db = await requireControlCenterDb();
  const [row] = await db.select().from(commercialFilesTable).where(eq(commercialFilesTable.idempotencyKey, key)).limit(1);
  return row ?? null;
}

export async function getCommercialFile(id: number): Promise<CommercialFileRow | null> {
  const db = await requireControlCenterDb();
  const [row] = await db.select().from(commercialFilesTable).where(eq(commercialFilesTable.id, id)).limit(1);
  return row ?? null;
}

/**
 * Grava o registro do arquivo JÁ ENVIADO ao storage (trava a entidade, revalida o estado e audita na mesma transação).
 * Devolve SÓ o id confirmado: a releitura fica com o chamador, FORA do escopo da compensação do storage — uma falha depois do
 * commit nunca pode apagar o objeto de um registro já gravado.
 */
export async function insertCommercialFileRecord(input: ControlCenterActor & {
  entityType: CommercialFileEntityType; entityId: number; fileKey: string; fileName: string; mimeType: string; fileSize: number; fileSha256: string; idempotencyKey: string;
}): Promise<number> {
  const db = await requireControlCenterDb();
  return db.transaction((tx) => txBody(async () => {
    const { clientId } = await lockFileOwner(tx, input.entityType, input.entityId);
    const [ins] = await tx.insert(commercialFilesTable).values({
      entityType: input.entityType, entityId: input.entityId, clientId, fileKey: input.fileKey, fileName: input.fileName,
      mimeType: input.mimeType, fileSize: input.fileSize, fileSha256: input.fileSha256, uploadedByUserId: input.actorUserId,
      idempotencyKey: input.idempotencyKey, correlationId: corr(input),
    }).$returningId();
    await insertControlCenterAudit(tx, input, {
      event: "commercial_file_attached", clientId, entityType: input.entityType, entityId: input.entityId, fileId: ins.id,
      fileSha256: input.fileSha256, fileSize: input.fileSize, mimeType: input.mimeType,
    });
    return ins.id;
  }));
}

export async function archiveCommercialFile(input: ControlCenterActor & { id: number; reason: string }): Promise<{ changed: boolean; file: CommercialFileRow }> {
  const reason = input.reason.trim();
  if (reason.length < 5) throw new CommercialRecordError("INVALID", "Informe a justificativa (mínimo 5 caracteres) para arquivar o arquivo.");
  const db = await requireControlCenterDb();
  const changed = await db.transaction(async (tx) => {
    // Mesma ORDEM de travas da ativação (contrato → arquivos): sem deadlock entre arquivar e ativar ao mesmo tempo.
    const [owner] = await tx.select({ entityType: commercialFilesTable.entityType, entityId: commercialFilesTable.entityId })
      .from(commercialFilesTable).where(eq(commercialFilesTable.id, input.id)).limit(1);
    if (!owner) throw new CommercialRecordError("NOT_FOUND", "Arquivo não encontrado.");
    const contract = owner.entityType === "commercial_contract" ? await lockContract(tx, owner.entityId) : null;
    const [f] = await tx.select().from(commercialFilesTable).where(eq(commercialFilesTable.id, input.id)).for("update");
    if (!f) throw new CommercialRecordError("NOT_FOUND", "Arquivo não encontrado.");
    if (f.archivedAt) return false;
    if (contract) {
      const c = contract;
      if (c.status === "active") {
        const active = await tx.select({ id: commercialFilesTable.id }).from(commercialFilesTable)
          .where(and(eq(commercialFilesTable.entityType, "commercial_contract"), eq(commercialFilesTable.entityId, c.id), isNull(commercialFilesTable.archivedAt)))
          .for("update");
        if (active.length <= 1) {
          throw new CommercialRecordError("INVALID_TRANSITION", "Contrato vigente precisa manter o contrato assinado: anexe a versão correta antes de arquivar esta.");
        }
      }
    }
    await insertControlCenterAudit(tx, input, {
      event: "commercial_file_archived", clientId: f.clientId, entityType: f.entityType, entityId: f.entityId, fileId: f.id, fileSha256: f.fileSha256, reason,
    });
    await tx.update(commercialFilesTable).set({ archivedAt: nowSql, archivedByUserId: input.actorUserId, archiveReason: reason.slice(0, 500) })
      .where(eq(commercialFilesTable.id, f.id));
    return true;
  });
  return { changed, file: (await getCommercialFile(input.id))! };
}

/** Registra a emissão de link de download (rastreabilidade de acesso a documento comercial). */
export async function auditCommercialFileDownload(actor: ControlCenterActor, f: CommercialFileRow): Promise<void> {
  const db = await requireControlCenterDb();
  await insertControlCenterAudit(db, actor, {
    event: "commercial_file_download_issued", clientId: f.clientId, entityType: f.entityType, entityId: f.entityId, fileId: f.id,
  });
}

export async function listEntityFiles(entityType: CommercialFileEntityType, entityId: number, includeArchived: boolean) {
  const db = await requireControlCenterDb();
  const rows = await db.select().from(commercialFilesTable)
    .where(and(
      eq(commercialFilesTable.entityType, entityType), eq(commercialFilesTable.entityId, entityId),
      includeArchived ? undefined : isNull(commercialFilesTable.archivedAt),
    ))
    .orderBy(desc(commercialFilesTable.id));
  return rows.map(fileView);
}
