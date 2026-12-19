/**
 * ADMIN-3 — persistência do financeiro do FORNECEDOR no Control Center: empenhos (livro append-only com original, reforço e
 * anulação), faturamento por competência (nota emitida fora do sistema) e recebimentos. Acesso só por procedures de
 * plataforma com `finance.manage` (nunca por `tenantProcedure`). Nada é apagado: nota é cancelada e recebimento estornado
 * logicamente, com justificativa.
 *
 * Integridade:
 *  - transação + travas explícitas sempre na MESMA ordem: contrato → empenho → notas do empenho; nota → recebimentos;
 *  - saldos lidos com leitura TRAVANTE dentro da transação (sem depender do snapshot);
 *  - idempotência por chave + hash do pedido (mesma chave com pedido diferente ⇒ `IDEMPOTENCY_KEY_REUSED`);
 *  - CAS por `row_version` no cancelamento de nota; auditoria na mesma transação (fail-closed); centavos inteiros.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import {
  commercialClientsTable,
  commercialCommitmentMovementsTable,
  commercialCommitmentsTable,
  commercialContractsTable,
  commercialFilesTable,
  commercialInvoicesTable,
  commercialReceiptsTable,
} from "../../drizzle/schema";
import {
  insertControlCenterAudit,
  isDuplicateKeyError,
  requireControlCenterDb,
  type ControlCenterActor,
  type DbExecutor,
} from "./controlCenterShared";
import { CommercialRecordError, fileView, lockContract, type CommercialFileRow } from "./commercialRecords";
import { commercialRequestHash, contractDisplayState, type CommercialFileEntityType } from "../domain/commercialRecords";
import {
  commitmentBalance,
  competenceIssue,
  competenceOf,
  COMPETENCE_ISSUE_MESSAGES,
  invoiceNumberKey,
  FINANCE_REASON_MIN,
  INVOICE_WITHHOLDING_FIELDS,
  invoiceActiveCompetenceKey,
  invoiceNetCents,
  invoicePaymentState,
  parseCompetence,
  type CommitmentAdjustmentKind,
  type InvoiceWithholdings,
} from "../domain/commercialFinance";
import { calendarDateInSaoPaulo, parseCalendarDate } from "../domain/licenseResolution";

export type CommitmentRow = typeof commercialCommitmentsTable.$inferSelect;
export type CommitmentMovementRow = typeof commercialCommitmentMovementsTable.$inferSelect;
export type InvoiceRow = typeof commercialInvoicesTable.$inferSelect;
export type ReceiptRow = typeof commercialReceiptsTable.$inferSelect;

const today = () => calendarDateInSaoPaulo(new Date());
const nowSql = sql`CURRENT_TIMESTAMP(3)`;
const corr = (a: ControlCenterActor) => a.correlationId.slice(0, 64);
const REUSED = "Esta chave de idempotência já foi usada por um registro diferente. Recarregue e tente novamente.";

function optText(v: string | null | undefined, max: number): string | null {
  if (v === null || v === undefined) return null;
  const t = v.trim();
  return t === "" ? null : t.slice(0, max);
}

function requiredText(v: string, field: string, max: number): string {
  const t = v.trim();
  if (!t) throw new CommercialRecordError("INVALID", `Informe ${field}.`);
  if (t.length > max) throw new CommercialRecordError("INVALID", `${field}: máximo de ${max} caracteres.`);
  return t;
}

function reasonOf(v: string | null | undefined, action: string): string {
  const r = optText(v, 500);
  if (!r || r.length < FINANCE_REASON_MIN) throw new CommercialRecordError("INVALID", `Informe a justificativa (mínimo ${FINANCE_REASON_MIN} caracteres) para ${action}.`);
  return r;
}

/** Data de calendário obrigatória, não futura (o financeiro registra fatos já ocorridos). */
function pastDate(v: string, field: string): string {
  const d = parseCalendarDate(v);
  if (!d) throw new CommercialRecordError("INVALID", `${field}: data inválida (AAAA-MM-DD).`);
  if (d > today()) throw new CommercialRecordError("INVALID", `${field}: não pode ser uma data futura.`);
  return d;
}

function positiveCents(v: number, field: string): number {
  if (!Number.isSafeInteger(v) || v <= 0) throw new CommercialRecordError("INVALID", `${field}: valor deve ser maior que zero.`);
  return v;
}

/** Executa a criação idempotente: replay antes; corrida pela UNIQUE da chave ⇒ replay do vencedor (ou conflito). */
async function idempotent<R, T>(replay: () => Promise<R | null>, run: () => Promise<T>, conflictMessage: string): Promise<R | T> {
  const pre = await replay();
  if (pre) return pre;
  try {
    return await run();
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      const again = await replay();
      if (again) return again;
      throw new CommercialRecordError("CONFLICT", conflictMessage);
    }
    throw err;
  }
}

// ─── Leituras travantes de saldo ───────────────────────────────────────────────

async function lockCommitment(tx: DbExecutor, id: number): Promise<CommitmentRow> {
  const [c] = await tx.select().from(commercialCommitmentsTable).where(eq(commercialCommitmentsTable.id, id)).for("update");
  if (!c) throw new CommercialRecordError("NOT_FOUND", "Empenho não encontrado.");
  return c;
}

/** Saldo do empenho com leitura TRAVANTE (movimentos e notas ativas): chamar com o empenho já travado. */
async function lockedCommitmentBalance(tx: DbExecutor, commitmentId: number) {
  const movements = await tx.select({ kind: commercialCommitmentMovementsTable.kind, amountCents: commercialCommitmentMovementsTable.amountCents })
    .from(commercialCommitmentMovementsTable).where(eq(commercialCommitmentMovementsTable.commitmentId, commitmentId)).for("update");
  const invoices = await tx.select({ grossCents: commercialInvoicesTable.grossCents }).from(commercialInvoicesTable)
    .where(and(eq(commercialInvoicesTable.commitmentId, commitmentId), eq(commercialInvoicesTable.status, "issued"))).for("update");
  return commitmentBalance(movements, invoices.reduce((s, i) => s + i.grossCents, 0));
}

// ─── Empenhos ──────────────────────────────────────────────────────────────────

export async function createCommitment(input: ControlCenterActor & {
  contractId: number; commitmentNumber: string; issuedOn: string; originalCents: number; notes?: string | null; idempotencyKey: string;
}) {
  const fields = {
    commitmentNumber: requiredText(input.commitmentNumber, "o número do empenho", 64),
    issuedOn: pastDate(input.issuedOn, "Data de emissão do empenho"),
    originalCents: positiveCents(input.originalCents, "Valor do empenho"),
    notes: optText(input.notes, 500),
  };
  const requestHash = commercialRequestHash(["commitment.create", input.contractId, fields]);
  const db = await requireControlCenterDb();
  const replay = async () => {
    const [ex] = await db.select().from(commercialCommitmentsTable).where(eq(commercialCommitmentsTable.idempotencyKey, input.idempotencyKey)).limit(1);
    if (!ex) return null;
    if (ex.requestHash !== requestHash) throw new CommercialRecordError("IDEMPOTENCY_KEY_REUSED", REUSED);
    return { commitmentId: ex.id, replayed: true as const };
  };
  return idempotent(replay, async () => {
    const id = await db.transaction(async (tx) => {
      const contract = await lockContract(tx, input.contractId);
      if (contract.status === "draft") throw new CommercialRecordError("INVALID_TRANSITION", "Ative o contrato (com o contrato assinado anexado) antes de registrar empenhos.");
      if (contract.status === "terminated") throw new CommercialRecordError("INVALID_TRANSITION", "Contrato encerrado não recebe novos empenhos.");
      const [ins] = await tx.insert(commercialCommitmentsTable).values({
        clientId: contract.clientId, contractId: contract.id, ...fields,
        createdByUserId: input.actorUserId, idempotencyKey: input.idempotencyKey, requestHash, correlationId: corr(input),
      }).$returningId();
      await tx.insert(commercialCommitmentMovementsTable).values({
        commitmentId: ins.id, clientId: contract.clientId, kind: "original", amountCents: fields.originalCents, occurredOn: fields.issuedOn,
        createdByUserId: input.actorUserId, idempotencyKey: `orig#${ins.id}` /* '#' nunca é aceito na chave do cliente (zod) ⇒ sem colisão */, requestHash, correlationId: corr(input),
      });
      await insertControlCenterAudit(tx, input, {
        event: "commercial_commitment_registered", clientId: contract.clientId, contractId: contract.id, commitmentId: ins.id,
        commitmentNumber: fields.commitmentNumber, issuedOn: fields.issuedOn, originalCents: fields.originalCents,
      });
      return ins.id;
    });
    return { commitmentId: id, replayed: false as const };
  }, "Já existe empenho com este número neste contrato.");
}

export async function adjustCommitment(input: ControlCenterActor & {
  commitmentId: number; kind: CommitmentAdjustmentKind; amountCents: number; occurredOn: string; reason?: string | null; idempotencyKey: string;
}) {
  const label = input.kind === "annulment" ? "Valor da anulação" : "Valor do reforço";
  const fields = {
    kind: input.kind,
    amountCents: positiveCents(input.amountCents, label),
    occurredOn: pastDate(input.occurredOn, "Data do lançamento"),
    reason: input.kind === "annulment" ? reasonOf(input.reason, "anular parte do empenho") : optText(input.reason, 500),
  };
  const requestHash = commercialRequestHash(["commitment.adjust", input.commitmentId, fields]);
  const db = await requireControlCenterDb();
  const replay = async () => {
    const [ex] = await db.select().from(commercialCommitmentMovementsTable).where(eq(commercialCommitmentMovementsTable.idempotencyKey, input.idempotencyKey)).limit(1);
    if (!ex) return null;
    if (ex.requestHash !== requestHash) throw new CommercialRecordError("IDEMPOTENCY_KEY_REUSED", REUSED);
    return { movementId: ex.id, replayed: true as const };
  };
  return idempotent(replay, async () => {
    const id = await db.transaction(async (tx) => {
      // ADMIN-6 — ordem de travas contrato → empenho (a mesma da nota): reforço em contrato ENCERRADO é recusado; a
      // anulação continua permitida (devolve saldo, não cria obrigação nova).
      const [peek] = await tx.select({ contractId: commercialCommitmentsTable.contractId }).from(commercialCommitmentsTable)
        .where(eq(commercialCommitmentsTable.id, input.commitmentId)).limit(1);
      if (!peek) throw new CommercialRecordError("NOT_FOUND", "Empenho não encontrado.");
      const contract = await lockContract(tx, peek.contractId);
      if (fields.kind === "reinforcement" && contract.status === "terminated") {
        throw new CommercialRecordError("INVALID_TRANSITION", "Contrato encerrado não recebe reforço de empenho. A anulação de saldo continua permitida.");
      }
      const c = await lockCommitment(tx, input.commitmentId);
      if (fields.occurredOn < c.issuedOn) throw new CommercialRecordError("INVALID", "O lançamento não pode ser anterior à emissão do empenho.");
      const before = await lockedCommitmentBalance(tx, c.id);
      if (fields.kind === "annulment" && fields.amountCents > before.availableCents) {
        throw new CommercialRecordError("INVALID", "A anulação supera o saldo disponível do empenho (valor empenhado menos o já faturado).");
      }
      const [ins] = await tx.insert(commercialCommitmentMovementsTable).values({
        commitmentId: c.id, clientId: c.clientId, ...fields,
        createdByUserId: input.actorUserId, idempotencyKey: input.idempotencyKey, requestHash, correlationId: corr(input),
      }).$returningId();
      await tx.update(commercialCommitmentsTable).set({ rowVersion: c.rowVersion + 1 }).where(eq(commercialCommitmentsTable.id, c.id));
      const delta = fields.kind === "annulment" ? -fields.amountCents : fields.amountCents;
      await insertControlCenterAudit(tx, input, {
        event: "commercial_commitment_adjusted", clientId: c.clientId, contractId: c.contractId, commitmentId: c.id, movementId: ins.id,
        kind: fields.kind, amountCents: fields.amountCents, occurredOn: fields.occurredOn, reason: fields.reason,
        committedBeforeCents: before.committedCents, committedAfterCents: before.committedCents + delta,
      });
      return ins.id;
    });
    return { movementId: id, replayed: false as const };
  }, "Outro lançamento foi registrado ao mesmo tempo. Tente novamente.");
}

// ─── Notas fiscais ─────────────────────────────────────────────────────────────

export interface InvoiceInput {
  commitmentId: number;
  competence: string;
  invoiceNumber: string;
  issuedOn: string;
  dueOn?: string | null;
  grossCents: number;
  withholdings: InvoiceWithholdings;
}

export async function createInvoice(input: InvoiceInput & ControlCenterActor & { idempotencyKey: string }) {
  const competence = parseCompetence(input.competence);
  if (!competence) throw new CommercialRecordError("INVALID", COMPETENCE_ISSUE_MESSAGES.invalid);
  const issuedOn = pastDate(input.issuedOn, "Data de emissão da nota");
  let dueOn: string | null = null;
  if (input.dueOn) {
    dueOn = parseCalendarDate(input.dueOn);
    if (!dueOn) throw new CommercialRecordError("INVALID", "Vencimento: data inválida (AAAA-MM-DD).");
    if (dueOn < issuedOn) throw new CommercialRecordError("INVALID", "O vencimento não pode ser anterior à emissão da nota.");
  }
  const grossCents = positiveCents(input.grossCents, "Valor bruto da nota");
  const net = invoiceNetCents(grossCents, input.withholdings);
  if (!net.ok) throw new CommercialRecordError("INVALID", net.message);
  const withholdings = Object.fromEntries(INVOICE_WITHHOLDING_FIELDS.map((f) => [f, input.withholdings[f]])) as InvoiceWithholdings;
  const fields = {
    competence, invoiceNumber: requiredText(input.invoiceNumber, "o número da nota fiscal", 64), issuedOn, dueOn, grossCents, ...withholdings,
    netCents: net.netCents,
  };
  const requestHash = commercialRequestHash(["invoice.create", input.commitmentId, fields]);
  const db = await requireControlCenterDb();
  const replay = async () => {
    const [ex] = await db.select().from(commercialInvoicesTable).where(eq(commercialInvoicesTable.idempotencyKey, input.idempotencyKey)).limit(1);
    if (!ex) return null;
    if (ex.requestHash !== requestHash) throw new CommercialRecordError("IDEMPOTENCY_KEY_REUSED", REUSED);
    return { invoiceId: ex.id, replayed: true as const };
  };
  return idempotent(replay, async () => {
    const id = await db.transaction(async (tx) => {
      // Ordem de travas: contrato → empenho → notas do empenho.
      const [peek] = await tx.select({ contractId: commercialCommitmentsTable.contractId }).from(commercialCommitmentsTable)
        .where(eq(commercialCommitmentsTable.id, input.commitmentId)).limit(1);
      if (!peek) throw new CommercialRecordError("NOT_FOUND", "Empenho não encontrado.");
      const contract = await lockContract(tx, peek.contractId);
      // Retry concorrente com a MESMA chave: a trava do contrato serializa; leitura TRAVANTE vê o pedido já gravado.
      const [prior] = await tx.select({ id: commercialInvoicesTable.id, requestHash: commercialInvoicesTable.requestHash }).from(commercialInvoicesTable)
        .where(eq(commercialInvoicesTable.idempotencyKey, input.idempotencyKey)).for("update");
      if (prior) {
        if (prior.requestHash !== requestHash) throw new CommercialRecordError("IDEMPOTENCY_KEY_REUSED", REUSED);
        return { id: prior.id, replayed: true as const };
      }
      if (contract.status === "draft") throw new CommercialRecordError("INVALID_TRANSITION", "Contrato em rascunho não é faturado.");
      const issue = competenceIssue(competence, contract, today());
      if (issue) throw new CommercialRecordError("INVALID", COMPETENCE_ISSUE_MESSAGES[issue]);
      // ADMIN-6 — contrato encerrado: só competências até o mês do encerramento (serviço prestado antes dele). Encerramentos
      // anteriores ao ADMIN-6 não têm data própria: vale a data da última alteração do contrato (a do encerramento).
      if (contract.status === "terminated") {
        const endedOn = contract.terminatedOn ?? (contract.updatedAt ? contract.updatedAt.slice(0, 10) : null);
        if (!endedOn || competence > competenceOf(endedOn)) {
          throw new CommercialRecordError("INVALID", endedOn
            ? `Contrato encerrado em ${endedOn}: só competências até ${competenceOf(endedOn)} podem ser faturadas.`
            : "Contrato encerrado sem data de encerramento registrada: novas notas não são aceitas.");
        }
      }
      const c = await lockCommitment(tx, input.commitmentId);
      if (issuedOn < c.issuedOn) throw new CommercialRecordError("INVALID", "A nota não pode ter emissão anterior à do empenho.");
      const balance = await lockedCommitmentBalance(tx, c.id);
      if (grossCents > balance.availableCents) {
        throw new CommercialRecordError("INVALID", "O valor bruto da nota supera o saldo disponível do empenho. Registre reforço ou outro empenho.");
      }
      const activeKey = invoiceActiveCompetenceKey(contract.id, competence);
      const [dup] = await tx.select({ id: commercialInvoicesTable.id, invoiceNumber: commercialInvoicesTable.invoiceNumber }).from(commercialInvoicesTable)
        .where(eq(commercialInvoicesTable.activeCompetenceKey, activeKey)).for("update");
      if (dup) throw new CommercialRecordError("CONFLICT", `A competência ${competence} já foi faturada neste contrato (nota ${dup.invoiceNumber}). Cancele-a antes de refaturar.`);
      // Número da NF: único entre as notas ATIVAS (cancelar o registro libera o número para registrá-lo corretamente).
      // ADMIN-6 — comparação pela forma normalizada (sem espaços, maiúsculas): " nf 100 " e "NF100" são o mesmo número.
      // Registros anteriores guardavam o número digitado: as duas formas são consultadas.
      const numberKey = invoiceNumberKey(fields.invoiceNumber);
      const [sameNumber] = await tx.select({ id: commercialInvoicesTable.id }).from(commercialInvoicesTable)
        .where(inArray(commercialInvoicesTable.activeInvoiceNumberKey, Array.from(new Set([numberKey, fields.invoiceNumber])))).for("update");
      // Legado (auditoria ADMIN-6): nota ativa antiga gravada com espaços/caixa ("NF 100") contra a nova "NF100" — mesma
      // normalização de `invoiceNumberKey` no SQL. Leitura sem trava: linhas legadas não são mais criadas (as novas já
      // nascem normalizadas e o UNIQUE protege a corrida entre elas).
      const [sameLegacyNumber] = sameNumber ? [] : await tx.select({ id: commercialInvoicesTable.id }).from(commercialInvoicesTable)
        .where(and(isNotNull(commercialInvoicesTable.activeInvoiceNumberKey),
          sql`UPPER(REGEXP_REPLACE(${commercialInvoicesTable.activeInvoiceNumberKey}, '[[:space:]]+', '')) = ${numberKey}`))
        .limit(1);
      if (sameNumber || sameLegacyNumber) throw new CommercialRecordError("CONFLICT", `A nota fiscal ${fields.invoiceNumber} já está registrada. Para corrigir, cancele o registro anterior com justificativa.`);
      // Reuso de número de nota CANCELADA (correção de lançamento ou reuso indevido): permitido, mas rastreado na auditoria
      // e sinalizado na resposta para a tela avisar.
      const [reused] = await tx.select({ id: commercialInvoicesTable.id }).from(commercialInvoicesTable)
        .where(and(eq(commercialInvoicesTable.status, "cancelled"),
          sql`UPPER(REGEXP_REPLACE(${commercialInvoicesTable.invoiceNumber}, '[[:space:]]+', '')) = ${numberKey}`))
        .orderBy(desc(commercialInvoicesTable.id)).limit(1);
      const [ins] = await tx.insert(commercialInvoicesTable).values({
        clientId: contract.clientId, contractId: contract.id, commitmentId: c.id, ...fields, status: "issued", activeCompetenceKey: activeKey,
        activeInvoiceNumberKey: numberKey,
        createdByUserId: input.actorUserId, idempotencyKey: input.idempotencyKey, requestHash, correlationId: corr(input),
      }).$returningId();
      await insertControlCenterAudit(tx, input, {
        event: "commercial_invoice_registered", clientId: contract.clientId, contractId: contract.id, commitmentId: c.id, invoiceId: ins.id,
        competence, invoiceNumber: fields.invoiceNumber, issuedOn, dueOn, grossCents, withheldCents: net.withheldCents, netCents: net.netCents,
        commitmentAvailableBeforeCents: balance.availableCents,
        ...(reused ? { reusesNumberOfCancelledInvoiceId: reused.id } : {}),
      });
      return { id: ins.id, replayed: false as const, reusedCancelledInvoiceId: reused?.id ?? null };
    });
    return { invoiceId: id.id, replayed: id.replayed, reusedCancelledInvoiceId: "reusedCancelledInvoiceId" in id ? id.reusedCancelledInvoiceId : null };
  }, "Nota fiscal já registrada (número repetido) ou competência faturada ao mesmo tempo.");
}

export async function cancelInvoice(input: ControlCenterActor & { id: number; reason: string; expectedRowVersion: number }) {
  const reason = reasonOf(input.reason, "cancelar a nota");
  const db = await requireControlCenterDb();
  await db.transaction(async (tx) => {
    const [inv] = await tx.select().from(commercialInvoicesTable).where(eq(commercialInvoicesTable.id, input.id)).for("update");
    if (!inv) throw new CommercialRecordError("NOT_FOUND", "Nota fiscal não encontrada.");
    if (inv.rowVersion !== input.expectedRowVersion) throw new CommercialRecordError("VERSION_CONFLICT", "A nota foi alterada por outra operação. Recarregue e tente novamente.");
    if (inv.status === "cancelled") throw new CommercialRecordError("INVALID_TRANSITION", "A nota já está cancelada.");
    const confirmed = await tx.select({ id: commercialReceiptsTable.id }).from(commercialReceiptsTable)
      .where(and(eq(commercialReceiptsTable.invoiceId, inv.id), eq(commercialReceiptsTable.status, "confirmed"))).for("update");
    if (confirmed.length > 0) throw new CommercialRecordError("INVALID_TRANSITION", "A nota tem recebimento confirmado: estorne o recebimento antes de cancelar a nota.");
    await insertControlCenterAudit(tx, input, {
      event: "commercial_invoice_cancelled", clientId: inv.clientId, contractId: inv.contractId, commitmentId: inv.commitmentId, invoiceId: inv.id,
      competence: inv.competence, invoiceNumber: inv.invoiceNumber, grossCents: inv.grossCents, reason,
    });
    await tx.update(commercialInvoicesTable).set({
      status: "cancelled", statusReason: reason, activeCompetenceKey: null, activeInvoiceNumberKey: null, rowVersion: inv.rowVersion + 1, updatedByUserId: input.actorUserId, updatedAt: nowSql,
    }).where(eq(commercialInvoicesTable.id, inv.id));
  });
}

// ─── Recebimentos ──────────────────────────────────────────────────────────────

export async function registerReceipt(input: ControlCenterActor & {
  invoiceId: number; receivedOn: string; amountCents: number; reference?: string | null; idempotencyKey: string;
}) {
  const fields = {
    receivedOn: pastDate(input.receivedOn, "Data do recebimento"),
    amountCents: positiveCents(input.amountCents, "Valor recebido"),
    reference: optText(input.reference, 100),
  };
  const requestHash = commercialRequestHash(["receipt.create", input.invoiceId, fields]);
  const db = await requireControlCenterDb();
  const replay = async () => {
    const [ex] = await db.select().from(commercialReceiptsTable).where(eq(commercialReceiptsTable.idempotencyKey, input.idempotencyKey)).limit(1);
    if (!ex) return null;
    if (ex.requestHash !== requestHash) throw new CommercialRecordError("IDEMPOTENCY_KEY_REUSED", REUSED);
    return { receiptId: ex.id, replayed: true as const };
  };
  return idempotent(replay, async () => {
    const id = await db.transaction(async (tx) => {
      const [inv] = await tx.select().from(commercialInvoicesTable).where(eq(commercialInvoicesTable.id, input.invoiceId)).for("update");
      if (!inv) throw new CommercialRecordError("NOT_FOUND", "Nota fiscal não encontrada.");
      const [prior] = await tx.select({ id: commercialReceiptsTable.id, requestHash: commercialReceiptsTable.requestHash }).from(commercialReceiptsTable)
        .where(eq(commercialReceiptsTable.idempotencyKey, input.idempotencyKey)).for("update");
      if (prior) {
        if (prior.requestHash !== requestHash) throw new CommercialRecordError("IDEMPOTENCY_KEY_REUSED", REUSED);
        return { id: prior.id, replayed: true as const };
      }
      if (inv.status !== "issued") throw new CommercialRecordError("INVALID_TRANSITION", "Nota cancelada não recebe pagamentos.");
      if (fields.receivedOn < inv.issuedOn) throw new CommercialRecordError("INVALID", "O recebimento não pode ser anterior à emissão da nota.");
      const confirmed = await tx.select({ amountCents: commercialReceiptsTable.amountCents }).from(commercialReceiptsTable)
        .where(and(eq(commercialReceiptsTable.invoiceId, inv.id), eq(commercialReceiptsTable.status, "confirmed"))).for("update");
      const receivedBefore = confirmed.reduce((s, r) => s + r.amountCents, 0);
      if (receivedBefore + fields.amountCents > inv.netCents) {
        throw new CommercialRecordError("INVALID", "O valor recebido supera o saldo a receber da nota (líquido menos o já recebido).");
      }
      const [ins] = await tx.insert(commercialReceiptsTable).values({
        invoiceId: inv.id, clientId: inv.clientId, ...fields, status: "confirmed",
        createdByUserId: input.actorUserId, idempotencyKey: input.idempotencyKey, requestHash, correlationId: corr(input),
      }).$returningId();
      await insertControlCenterAudit(tx, input, {
        event: "commercial_receipt_registered", clientId: inv.clientId, contractId: inv.contractId, invoiceId: inv.id, receiptId: ins.id,
        receivedOn: fields.receivedOn, amountCents: fields.amountCents, receivedBeforeCents: receivedBefore, netCents: inv.netCents,
      });
      return { id: ins.id, replayed: false as const };
    });
    return { receiptId: id.id, replayed: id.replayed };
  }, "Outro recebimento foi registrado ao mesmo tempo. Tente novamente.");
}

export async function reverseReceipt(input: ControlCenterActor & { id: number; reason: string }) {
  const reason = reasonOf(input.reason, "estornar o recebimento");
  const db = await requireControlCenterDb();
  await db.transaction(async (tx) => {
    // Ordem de travas: nota → recebimentos (a mesma do registro e do cancelamento).
    const [peek] = await tx.select({ invoiceId: commercialReceiptsTable.invoiceId }).from(commercialReceiptsTable)
      .where(eq(commercialReceiptsTable.id, input.id)).limit(1);
    if (!peek) throw new CommercialRecordError("NOT_FOUND", "Recebimento não encontrado.");
    await tx.select({ id: commercialInvoicesTable.id }).from(commercialInvoicesTable).where(eq(commercialInvoicesTable.id, peek.invoiceId)).for("update");
    const [r] = await tx.select().from(commercialReceiptsTable).where(eq(commercialReceiptsTable.id, input.id)).for("update");
    if (!r) throw new CommercialRecordError("NOT_FOUND", "Recebimento não encontrado.");
    if (r.status === "reversed") throw new CommercialRecordError("INVALID_TRANSITION", "O recebimento já foi estornado.");
    await insertControlCenterAudit(tx, input, {
      event: "commercial_receipt_reversed", clientId: r.clientId, invoiceId: r.invoiceId, receiptId: r.id, amountCents: r.amountCents, reason,
    });
    await tx.update(commercialReceiptsTable).set({ status: "reversed", statusReason: reason, updatedByUserId: input.actorUserId, updatedAt: nowSql })
      .where(eq(commercialReceiptsTable.id, r.id));
  });
}

// ─── Leituras ──────────────────────────────────────────────────────────────────

async function activeFiles(ex: DbExecutor, entityType: CommercialFileEntityType, ids: number[]): Promise<CommercialFileRow[]> {
  if (ids.length === 0) return [];
  return ex.select().from(commercialFilesTable)
    .where(and(eq(commercialFilesTable.entityType, entityType), inArray(commercialFilesTable.entityId, ids), isNull(commercialFilesTable.archivedAt)))
    .orderBy(asc(commercialFilesTable.id));
}

/** Painel financeiro de UM contrato: empenhos (livro + saldo), notas (retenções, recebimentos, situação) e anexos. */
export async function getContractFinance(contractId: number) {
  const db = await requireControlCenterDb();
  const [contract] = await db.select().from(commercialContractsTable).where(eq(commercialContractsTable.id, contractId)).limit(1);
  if (!contract) return null;
  const [client] = await db.select({ id: commercialClientsTable.id, legalName: commercialClientsTable.legalName })
    .from(commercialClientsTable).where(eq(commercialClientsTable.id, contract.clientId)).limit(1);
  const commitments = await db.select().from(commercialCommitmentsTable)
    .where(eq(commercialCommitmentsTable.contractId, contractId)).orderBy(asc(commercialCommitmentsTable.id));
  const cIds = commitments.map((c) => c.id);
  const movements = cIds.length ? await db.select().from(commercialCommitmentMovementsTable)
    .where(inArray(commercialCommitmentMovementsTable.commitmentId, cIds)).orderBy(asc(commercialCommitmentMovementsTable.id)) : [];
  const invoices = await db.select().from(commercialInvoicesTable)
    .where(eq(commercialInvoicesTable.contractId, contractId)).orderBy(desc(commercialInvoicesTable.competence), desc(commercialInvoicesTable.id));
  const iIds = invoices.map((i) => i.id);
  const receipts = iIds.length ? await db.select().from(commercialReceiptsTable)
    .where(inArray(commercialReceiptsTable.invoiceId, iIds)).orderBy(asc(commercialReceiptsTable.id)) : [];
  const [cFiles, iFiles, rFiles] = await Promise.all([
    activeFiles(db, "commercial_commitment", cIds), activeFiles(db, "commercial_invoice", iIds), activeFiles(db, "commercial_receipt", receipts.map((r) => r.id)),
  ]);
  const t = today();
  const commitmentViews = commitments.map((c) => {
    const mv = movements.filter((m) => m.commitmentId === c.id);
    const billed = invoices.filter((i) => i.commitmentId === c.id && i.status === "issued").reduce((s, i) => s + i.grossCents, 0);
    return {
      id: c.id, commitmentNumber: c.commitmentNumber, issuedOn: c.issuedOn, originalCents: c.originalCents, notes: c.notes, rowVersion: c.rowVersion,
      balance: commitmentBalance(mv, billed),
      movements: mv.map((m) => ({ id: m.id, kind: m.kind, amountCents: m.amountCents, occurredOn: m.occurredOn, reason: m.reason, createdAt: m.createdAt })),
      files: cFiles.filter((f) => f.entityId === c.id).map(fileView),
    };
  });
  const invoiceViews = invoices.map((i) => {
    const rs = receipts.filter((r) => r.invoiceId === i.id);
    const received = rs.filter((r) => r.status === "confirmed").reduce((s, r) => s + r.amountCents, 0);
    return {
      id: i.id, commitmentId: i.commitmentId, competence: i.competence, invoiceNumber: i.invoiceNumber, issuedOn: i.issuedOn, dueOn: i.dueOn,
      grossCents: i.grossCents, issCents: i.issCents, irrfCents: i.irrfCents, inssCents: i.inssCents, csrfCents: i.csrfCents,
      otherWithholdingCents: i.otherWithholdingCents, netCents: i.netCents, status: i.status, statusReason: i.statusReason, rowVersion: i.rowVersion,
      receivedCents: received, outstandingCents: i.status === "issued" ? i.netCents - received : 0,
      paymentState: invoicePaymentState(i, received, t),
      receipts: rs.map((r) => ({
        id: r.id, receivedOn: r.receivedOn, amountCents: r.amountCents, reference: r.reference, status: r.status, statusReason: r.statusReason,
        files: rFiles.filter((f) => f.entityId === r.id).map(fileView),
      })),
      files: iFiles.filter((f) => f.entityId === i.id).map(fileView),
    };
  });
  const active = invoiceViews.filter((i) => i.status === "issued");
  return {
    contract: {
      id: contract.id, clientId: contract.clientId, clientName: client?.legalName ?? null, contractNumber: contract.contractNumber,
      object: contract.object, startsOn: contract.startsOn, endsOn: contract.endsOn, totalCents: contract.totalCents,
      monthlyCents: contract.monthlyCents, status: contract.status, displayState: contractDisplayState(contract, t),
    },
    totals: {
      committedCents: commitmentViews.reduce((s, c) => s + c.balance.committedCents, 0),
      availableCents: commitmentViews.reduce((s, c) => s + c.balance.availableCents, 0),
      billedGrossCents: active.reduce((s, i) => s + i.grossCents, 0),
      // ADMIN-UX-02 (UX-20): retenções = bruto − líquido das notas ATIVAS (o líquido é o gravado pelo servidor).
      billedWithheldCents: active.reduce((s, i) => s + (i.grossCents - i.netCents), 0),
      billedNetCents: active.reduce((s, i) => s + i.netCents, 0),
      receivedCents: active.reduce((s, i) => s + i.receivedCents, 0),
      outstandingCents: active.reduce((s, i) => s + i.outstandingCents, 0),
      overdueCents: active.filter((i) => i.paymentState === "overdue").reduce((s, i) => s + i.outstandingCents, 0),
    },
    commitments: commitmentViews,
    invoices: invoiceViews,
  };
}

/** Carteira financeira: contratos não-rascunho com totais agregados (empenhado, faturado, recebido, a receber). */
export async function listFinanceContracts() {
  const db = await requireControlCenterDb();
  const contracts = await db.select({
    id: commercialContractsTable.id, clientId: commercialContractsTable.clientId, contractNumber: commercialContractsTable.contractNumber,
    startsOn: commercialContractsTable.startsOn, endsOn: commercialContractsTable.endsOn, signedOn: commercialContractsTable.signedOn,
    totalCents: commercialContractsTable.totalCents, status: commercialContractsTable.status, clientName: commercialClientsTable.legalName,
  }).from(commercialContractsTable)
    .innerJoin(commercialClientsTable, eq(commercialClientsTable.id, commercialContractsTable.clientId))
    .where(ne(commercialContractsTable.status, "draft"))
    .orderBy(desc(commercialContractsTable.id)).limit(500);
  const ids = contracts.map((c) => c.id);
  if (ids.length === 0) return [];
  const committed = await db.select({
    contractId: commercialCommitmentsTable.contractId,
    n: sql<string>`COALESCE(SUM(CASE WHEN ${commercialCommitmentMovementsTable.kind} = 'annulment' THEN -${commercialCommitmentMovementsTable.amountCents} ELSE ${commercialCommitmentMovementsTable.amountCents} END), 0)`,
  }).from(commercialCommitmentMovementsTable)
    .innerJoin(commercialCommitmentsTable, eq(commercialCommitmentsTable.id, commercialCommitmentMovementsTable.commitmentId))
    .where(inArray(commercialCommitmentsTable.contractId, ids)).groupBy(commercialCommitmentsTable.contractId);
  const billed = await db.select({
    contractId: commercialInvoicesTable.contractId,
    gross: sql<string>`COALESCE(SUM(${commercialInvoicesTable.grossCents}), 0)`,
    net: sql<string>`COALESCE(SUM(${commercialInvoicesTable.netCents}), 0)`,
  }).from(commercialInvoicesTable)
    .where(and(inArray(commercialInvoicesTable.contractId, ids), eq(commercialInvoicesTable.status, "issued"))).groupBy(commercialInvoicesTable.contractId);
  const received = await db.select({
    contractId: commercialInvoicesTable.contractId,
    n: sql<string>`COALESCE(SUM(${commercialReceiptsTable.amountCents}), 0)`,
  }).from(commercialReceiptsTable)
    .innerJoin(commercialInvoicesTable, eq(commercialInvoicesTable.id, commercialReceiptsTable.invoiceId))
    .where(and(inArray(commercialInvoicesTable.contractId, ids), eq(commercialInvoicesTable.status, "issued"), eq(commercialReceiptsTable.status, "confirmed")))
    .groupBy(commercialInvoicesTable.contractId);
  const num = (v: unknown) => Number(v ?? 0);
  const t = today();
  // ADMIN-UX-02 (UX-20): vencido por contrato pela MESMA regra da página do contrato (`invoicePaymentState`):
  // notas ativas com vencimento passado, pelo saldo líquido ainda não recebido.
  const dueInvoices = await db.select({
    id: commercialInvoicesTable.id, contractId: commercialInvoicesTable.contractId, netCents: commercialInvoicesTable.netCents,
    dueOn: commercialInvoicesTable.dueOn, status: commercialInvoicesTable.status,
  }).from(commercialInvoicesTable)
    .where(and(inArray(commercialInvoicesTable.contractId, ids), eq(commercialInvoicesTable.status, "issued"), isNotNull(commercialInvoicesTable.dueOn)));
  const dueIds = dueInvoices.map((i) => i.id);
  const receivedByInvoice = dueIds.length ? await db.select({
    invoiceId: commercialReceiptsTable.invoiceId, n: sql<string>`COALESCE(SUM(${commercialReceiptsTable.amountCents}), 0)`,
  }).from(commercialReceiptsTable)
    .where(and(inArray(commercialReceiptsTable.invoiceId, dueIds), eq(commercialReceiptsTable.status, "confirmed")))
    .groupBy(commercialReceiptsTable.invoiceId) : [];
  const rcvMap = new Map(receivedByInvoice.map((r) => [r.invoiceId, num(r.n)]));
  const overdueByContract = new Map<number, number>();
  for (const i of dueInvoices) {
    const rcv = rcvMap.get(i.id) ?? 0;
    if (invoicePaymentState(i, rcv, t) !== "overdue") continue;
    overdueByContract.set(i.contractId, (overdueByContract.get(i.contractId) ?? 0) + (i.netCents - rcv));
  }
  return contracts.map((c) => {
    const b = billed.find((x) => x.contractId === c.id);
    const r = num(received.find((x) => x.contractId === c.id)?.n);
    const committedCents = num(committed.find((x) => x.contractId === c.id)?.n);
    return {
      ...c,
      displayState: contractDisplayState({ ...c, status: c.status }, t),
      committedCents,
      availableCents: committedCents - num(b?.gross),
      billedGrossCents: num(b?.gross),
      billedWithheldCents: num(b?.gross) - num(b?.net),
      billedNetCents: num(b?.net),
      receivedCents: r,
      outstandingCents: num(b?.net) - r,
      overdueCents: overdueByContract.get(c.id) ?? 0,
    };
  });
}
