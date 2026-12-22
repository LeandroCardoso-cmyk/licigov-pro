/**
 * ADMIN-1 — Persistência dos clientes comerciais (Control Center). Dados do FORNECEDOR, acessados só por procedures
 * de plataforma; nunca por `tenantProcedure`.
 *
 * Toda mutação: transação, travas explícitas (`FOR UPDATE`), CAS opcional (`expectedRowVersion`), auditoria na
 * mesma transação (fail-closed) e idempotência (chave de criação UNIQUE; conversão de solicitação idempotente pelo
 * vínculo `proposal_requests.commercial_client_id`).
 */

import { and, asc, desc, eq, like, or, sql, type SQL } from "drizzle-orm";
import { auditLogs, commercialClientsTable, organizations, proposalRequests } from "../../drizzle/schema";
import {
  assertActorAuthorityInTx, isDuplicateKeyError, requireControlCenterDb, type DbExecutor, type RequiredPlatformAuthority,
} from "./controlCenterShared";
import {
  normalizeClientCnpj,
  sameCnpj,
  STATUSES_REQUIRING_REASON,
  type CommercialClientStatus,
} from "../domain/commercialClient";

export class CommercialClientError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "ORG_NOT_FOUND" | "CONFLICT" | "VERSION_CONFLICT" | "INVALID" | "REQUEST_NOT_FOUND",
    message: string,
    readonly existingClientId?: number,
  ) {
    super(message);
    this.name = "CommercialClientError";
  }
}

export type CommercialClientRow = typeof commercialClientsTable.$inferSelect;

export interface ClientFields {
  legalName: string;
  cnpj?: string | null;
  esfera?: string;
  uf?: string | null;
  municipio?: string | null;
  contactName?: string | null;
  contactRole?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  notes?: string | null;
}

interface ActorCtx {
  actorUserId: number;
  correlationId: string;
  ipAddress?: string;
  /** ADMIN-6 — revalidada na transação (ver `assertActorAuthorityInTx`). */
  requiredAuthorities?: readonly RequiredPlatformAuthority[];
}

async function audit(tx: DbExecutor, actor: ActorCtx, details: Record<string, unknown>) {
  await assertActorAuthorityInTx(tx, actor.actorUserId, actor.requiredAuthorities);
  await tx.insert(auditLogs).values({
    adminId: actor.actorUserId,
    targetUserId: null,
    action: "other",
    ipAddress: actor.ipAddress,
    details: JSON.stringify({ ...details, correlationId: actor.correlationId }),
  });
}

/** Campos auditados: sem notas livres (podem conter dados pessoais); contato apenas presença. */
function auditView(c: Partial<CommercialClientRow> | null) {
  if (!c) return null;
  return {
    legalName: c.legalName, cnpj: c.cnpj ?? null, esfera: c.esfera, uf: c.uf ?? null, municipio: c.municipio ?? null,
    commercialStatus: c.commercialStatus, organizationId: c.organizationId ?? null, rowVersion: c.rowVersion,
    hasContact: Boolean(c.contactName || c.contactEmail || c.contactPhone),
  };
}

function cleanFields(f: ClientFields) {
  const cnpj = normalizeClientCnpj(f.cnpj);
  if (!cnpj.ok) throw new CommercialClientError("INVALID", cnpj.message);
  const legalName = f.legalName.trim();
  if (legalName.length < 3) throw new CommercialClientError("INVALID", "Informe a razão social / nome do órgão (mínimo 3 caracteres).");
  const opt = (v: string | null | undefined) => (v === undefined ? undefined : v === null || v.trim() === "" ? null : v.trim());
  return {
    legalName,
    cnpj: cnpj.cnpj,
    esfera: f.esfera ?? "municipal",
    uf: f.uf === undefined ? undefined : f.uf ? f.uf.trim().toUpperCase() : null,
    municipio: opt(f.municipio),
    contactName: opt(f.contactName),
    contactRole: opt(f.contactRole),
    contactEmail: f.contactEmail === undefined ? undefined : f.contactEmail ? f.contactEmail.trim().toLowerCase() : null,
    contactPhone: opt(f.contactPhone),
    notes: opt(f.notes),
  };
}

async function findClientByCnpj(ex: DbExecutor, cnpj: string | null, lock: boolean) {
  if (!cnpj) return null;
  const q = ex.select().from(commercialClientsTable).where(eq(commercialClientsTable.cnpj, cnpj)).limit(1);
  const [row] = lock ? await q.for("update") : await q;
  return row ?? null;
}

async function assertOrganizationLinkable(tx: DbExecutor, organizationId: number, clientId: number | null, clientCnpj: string | null) {
  const [org] = await tx.select({ id: organizations.id, cnpj: organizations.cnpj }).from(organizations)
    .where(eq(organizations.id, organizationId)).for("update");
  if (!org) throw new CommercialClientError("ORG_NOT_FOUND", "Organização não encontrada.");
  const [other] = await tx.select({ id: commercialClientsTable.id }).from(commercialClientsTable)
    .where(eq(commercialClientsTable.organizationId, organizationId)).for("update");
  if (other && other.id !== clientId) {
    throw new CommercialClientError("CONFLICT", "Esta organização já está vinculada a outro cliente comercial.", other.id);
  }
  if (clientCnpj && org.cnpj && !sameCnpj(clientCnpj, org.cnpj)) {
    throw new CommercialClientError("CONFLICT", "O CNPJ do cliente difere do CNPJ cadastrado na organização: confira antes de vincular.");
  }
}

export async function listCommercialClients(filter: { search?: string; status?: CommercialClientStatus }) {
  const db = await requireControlCenterDb();
  const conds: SQL[] = [];
  if (filter.status) conds.push(eq(commercialClientsTable.commercialStatus, filter.status));
  const term = filter.search?.trim();
  if (term) {
    const pattern = `%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const digits = term.replace(/\D/g, "");
    const orConds = [like(commercialClientsTable.legalName, pattern), like(commercialClientsTable.municipio, pattern)];
    if (digits.length >= 4) orConds.push(like(commercialClientsTable.cnpj, `%${digits}%`));
    conds.push(or(...orConds)!);
  }
  return db.select().from(commercialClientsTable)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(commercialClientsTable.legalName)).limit(500);
}

export async function getCommercialClient(id: number) {
  const db = await requireControlCenterDb();
  const [client] = await db.select().from(commercialClientsTable).where(eq(commercialClientsTable.id, id)).limit(1);
  if (!client) return null;
  const org = client.organizationId
    ? (await db.select({ id: organizations.id, nome: organizations.nome, slug: organizations.slug, cnpj: organizations.cnpj, ativo: organizations.ativo })
      .from(organizations).where(eq(organizations.id, client.organizationId)).limit(1))[0] ?? null
    : null;
  const requests = await db.select({
    id: proposalRequests.id, orgaoNome: proposalRequests.orgaoNome, status: proposalRequests.status, createdAt: proposalRequests.createdAt,
  }).from(proposalRequests).where(eq(proposalRequests.commercialClientId, id)).orderBy(desc(proposalRequests.createdAt)).limit(50);
  return { client, organization: org, requests };
}

export async function createCommercialClient(input: ClientFields & ActorCtx & { organizationId?: number | null; idempotencyKey: string }) {
  const db = await requireControlCenterDb();
  const fields = cleanFields(input);
  const [replay] = await db.select().from(commercialClientsTable).where(eq(commercialClientsTable.creationIdempotencyKey, input.idempotencyKey)).limit(1);
  if (replay) return { client: replay, replayed: true };
  try {
    const id = await db.transaction(async (tx) => {
      const dup = await findClientByCnpj(tx, fields.cnpj, true);
      if (dup) throw new CommercialClientError("CONFLICT", "Já existe cliente comercial com este CNPJ.", dup.id);
      if (input.organizationId) await assertOrganizationLinkable(tx, input.organizationId, null, fields.cnpj);
      const [ins] = await tx.insert(commercialClientsTable).values({
        ...fields,
        organizationId: input.organizationId ?? null,
        commercialStatus: input.organizationId ? "active" : "prospect",
        creationIdempotencyKey: input.idempotencyKey,
        createdByUserId: input.actorUserId,
        correlationId: input.correlationId.slice(0, 64),
      }).$returningId();
      await audit(tx, input, { event: "commercial_client_created", clientId: ins.id, after: auditView({ ...fields, organizationId: input.organizationId ?? null, rowVersion: 0 }) });
      return ins.id;
    });
    const [client] = await db.select().from(commercialClientsTable).where(eq(commercialClientsTable.id, id));
    return { client, replayed: false };
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      const [again] = await db.select().from(commercialClientsTable).where(eq(commercialClientsTable.creationIdempotencyKey, input.idempotencyKey)).limit(1);
      if (again) return { client: again, replayed: true };
      throw new CommercialClientError("CONFLICT", "Cliente já cadastrado (CNPJ ou organização em uso).");
    }
    throw err;
  }
}

async function lockClient(tx: DbExecutor, id: number, expectedRowVersion?: number) {
  const [client] = await tx.select().from(commercialClientsTable).where(eq(commercialClientsTable.id, id)).for("update");
  if (!client) throw new CommercialClientError("NOT_FOUND", "Cliente não encontrado.");
  if (expectedRowVersion !== undefined && client.rowVersion !== expectedRowVersion) {
    throw new CommercialClientError("VERSION_CONFLICT", "O cliente foi alterado por outra operação. Recarregue e tente novamente.");
  }
  return client;
}

export async function updateCommercialClient(input: Partial<ClientFields> & ActorCtx & { id: number; expectedRowVersion: number }) {
  const db = await requireControlCenterDb();
  try {
    await db.transaction(async (tx) => {
      const before = await lockClient(tx, input.id, input.expectedRowVersion);
      const merged = cleanFields({ ...before, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) } as ClientFields);
      if (merged.cnpj !== before.cnpj) {
        const dup = await findClientByCnpj(tx, merged.cnpj, true);
        if (dup && dup.id !== before.id) throw new CommercialClientError("CONFLICT", "Já existe cliente comercial com este CNPJ.", dup.id);
        if (before.organizationId) await assertOrganizationLinkable(tx, before.organizationId, before.id, merged.cnpj);
      }
      await audit(tx, input, { event: "commercial_client_updated", clientId: before.id, before: auditView(before), after: auditView({ ...before, ...merged, rowVersion: before.rowVersion + 1 }) });
      await tx.update(commercialClientsTable).set({
        ...merged, rowVersion: before.rowVersion + 1, updatedByUserId: input.actorUserId, updatedAt: sql`CURRENT_TIMESTAMP(3)`,
      }).where(eq(commercialClientsTable.id, before.id));
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) throw new CommercialClientError("CONFLICT", "CNPJ já utilizado por outro cliente.");
    throw err;
  }
  return getCommercialClient(input.id);
}

export async function setCommercialClientStatus(input: ActorCtx & { id: number; status: CommercialClientStatus; reason?: string | null; expectedRowVersion: number }) {
  if (STATUSES_REQUIRING_REASON.includes(input.status) && !(input.reason && input.reason.trim().length >= 5)) {
    throw new CommercialClientError("INVALID", "Informe a justificativa (mínimo 5 caracteres) para suspender ou encerrar o cliente.");
  }
  const db = await requireControlCenterDb();
  await db.transaction(async (tx) => {
    const before = await lockClient(tx, input.id, input.expectedRowVersion);
    if (before.commercialStatus === input.status) return;
    await audit(tx, input, {
      event: "commercial_client_status_changed", clientId: before.id, from: before.commercialStatus, to: input.status,
      reason: input.reason ?? null, licenseEffect: "none — licenças são geridas por módulo no motor de licenciamento",
    });
    await tx.update(commercialClientsTable).set({
      commercialStatus: input.status, rowVersion: before.rowVersion + 1, updatedByUserId: input.actorUserId, updatedAt: sql`CURRENT_TIMESTAMP(3)`,
    }).where(eq(commercialClientsTable.id, before.id));
  });
  return getCommercialClient(input.id);
}

export async function linkClientOrganization(input: ActorCtx & { id: number; organizationId: number; expectedRowVersion?: number }) {
  const db = await requireControlCenterDb();
  try {
    await db.transaction(async (tx) => {
      const before = await lockClient(tx, input.id, input.expectedRowVersion);
      if (before.organizationId === input.organizationId) return;
      if (before.organizationId && before.organizationId !== input.organizationId) {
        throw new CommercialClientError("CONFLICT", "O cliente já está vinculado a outra organização.");
      }
      await assertOrganizationLinkable(tx, input.organizationId, before.id, before.cnpj);
      await audit(tx, input, { event: "commercial_client_organization_linked", clientId: before.id, organizationId: input.organizationId });
      await tx.update(commercialClientsTable).set({
        organizationId: input.organizationId,
        commercialStatus: before.commercialStatus === "prospect" ? "onboarding" : before.commercialStatus,
        rowVersion: before.rowVersion + 1, updatedByUserId: input.actorUserId, updatedAt: sql`CURRENT_TIMESTAMP(3)`,
      }).where(eq(commercialClientsTable.id, before.id));
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) throw new CommercialClientError("CONFLICT", "Esta organização já está vinculada a outro cliente comercial.");
    throw err;
  }
  return getCommercialClient(input.id);
}

/**
 * Converte uma SOLICITAÇÃO pública em cliente, sem redigitação: pré-preenche com os dados já informados pelo órgão.
 * Idempotente (solicitação já vinculada ⇒ devolve o cliente). Mesmo CNPJ de cliente existente ⇒ VINCULA a solicitação
 * a ele (não duplica). Não altera o status nem os demais dados da solicitação.
 */
export async function convertProposalRequestToClient(input: ActorCtx & { proposalRequestId: number }) {
  const db = await requireControlCenterDb();
  const result = await db.transaction(async (tx) => {
    const [req] = await tx.select().from(proposalRequests).where(eq(proposalRequests.id, input.proposalRequestId)).for("update");
    if (!req) throw new CommercialClientError("REQUEST_NOT_FOUND", "Solicitação não encontrada.");
    if (req.commercialClientId) return { clientId: req.commercialClientId, outcome: "already_linked" as const };
    const cnpj = normalizeClientCnpj(req.orgaoCnpj);
    const cnpjDigits = cnpj.ok ? cnpj.cnpj : null;
    const existing = await findClientByCnpj(tx, cnpjDigits, true);
    let clientId: number;
    let outcome: "created" | "linked_existing";
    if (existing) {
      clientId = existing.id;
      outcome = "linked_existing";
    } else {
      const [ins] = await tx.insert(commercialClientsTable).values({
        legalName: req.orgaoNome.trim(),
        cnpj: cnpjDigits,
        uf: req.orgaoEstado ? req.orgaoEstado.trim().toUpperCase().slice(0, 2) : null,
        municipio: req.orgaoCidade?.trim() || null,
        contactName: req.responsavelNome?.trim() || null,
        contactRole: req.responsavelCargo?.trim() || null,
        contactEmail: req.responsavelEmail?.trim().toLowerCase() || null,
        contactPhone: req.responsavelTelefone?.trim() || null,
        commercialStatus: "prospect",
        creationIdempotencyKey: `proposal-request:${req.id}`,
        createdByUserId: input.actorUserId,
        correlationId: input.correlationId.slice(0, 64),
      }).$returningId();
      clientId = ins.id;
      outcome = "created";
    }
    await audit(tx, input, {
      event: "commercial_client_from_proposal_request", proposalRequestId: req.id, clientId, outcome,
      cnpjValid: cnpj.ok && cnpjDigits !== null,
    });
    await tx.update(proposalRequests).set({ commercialClientId: clientId }).where(eq(proposalRequests.id, req.id));
    return { clientId, outcome };
  });
  return { ...result, detail: await getCommercialClient(result.clientId) };
}

/** Organizações ainda sem cliente comercial (para vincular clientes já existentes). */
export async function listOrganizationsWithoutClient() {
  const db = await requireControlCenterDb();
  return db.select({ id: organizations.id, nome: organizations.nome, cnpj: organizations.cnpj, slug: organizations.slug, ativo: organizations.ativo })
    .from(organizations)
    .leftJoin(commercialClientsTable, eq(commercialClientsTable.organizationId, organizations.id))
    .where(sql`${commercialClientsTable.id} IS NULL`)
    .orderBy(asc(organizations.nome)).limit(500);
}

export async function countClientsByStatus(): Promise<Record<string, number>> {
  const db = await requireControlCenterDb();
  const rows = await db.select({ status: commercialClientsTable.commercialStatus, n: sql<number>`COUNT(*)` })
    .from(commercialClientsTable).groupBy(commercialClientsTable.commercialStatus);
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
}

export async function countUnconvertedProposalRequests(): Promise<number> {
  const db = await requireControlCenterDb();
  const [r] = await db.select({ n: sql<number>`COUNT(*)` }).from(proposalRequests)
    .where(and(sql`${proposalRequests.commercialClientId} IS NULL`, sql`${proposalRequests.status} <> 'cancelled'`));
  return Number(r?.n ?? 0);
}

/**
 * Bloqueio de SEGURANÇA institucional (`organizations.ativo`): órgão inativo fica somente leitura
 * (`assertOrganizationWritable`). Distinto da suspensão comercial. Exige justificativa; auditado na mesma transação.
 */
export async function setOrganizationActiveAudited(input: ActorCtx & { organizationId: number; active: boolean; reason: string }) {
  if (input.reason.trim().length < 5) throw new CommercialClientError("INVALID", "Informe a justificativa (mínimo 5 caracteres).");
  const db = await requireControlCenterDb();
  return db.transaction(async (tx) => {
    const [org] = await tx.select({ id: organizations.id, ativo: organizations.ativo }).from(organizations)
      .where(eq(organizations.id, input.organizationId)).for("update");
    if (!org) throw new CommercialClientError("ORG_NOT_FOUND", "Organização não encontrada.");
    if (org.ativo === input.active) return { changed: false };
    await audit(tx, input, {
      event: input.active ? "organization_reactivated" : "organization_deactivated",
      organizationId: org.id, reason: input.reason.trim(), kind: "institutional_security_block",
    });
    await tx.update(organizations).set({ ativo: input.active }).where(eq(organizations.id, org.id));
    return { changed: true };
  });
}
