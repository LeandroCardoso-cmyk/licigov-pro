import { and, desc, eq, gte, inArray } from "drizzle-orm";
import {
  proposalRequests, companyDocuments, auditLogs,
  InsertProposalRequest, InsertCompanyDocument,
} from "../../drizzle/schema";
import { getDb } from "./connection";

export async function createProposalRequest(data: InsertProposalRequest) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(proposalRequests).values(data);
  return result[0].insertId;
}

/**
 * COM-01 (LICIGOV-LAUNCH-READY) — deduplicação proporcional da manifestação de interesse: mesma solicitação
 * (CNPJ em qualquer das grafias aceitas + e-mail do responsável) ainda pendente e recente ⇒ reaproveita a existente
 * em vez de criar outra linha (reenvio, duplo clique, retry de rede). Consulta parametrizada.
 */
export async function findRecentPendingProposalRequest(params: {
  cnpjVariants: string[];
  responsavelEmail: string;
  since: Date;
}): Promise<number | null> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (params.cnpjVariants.length === 0) return null;
  const rows = await db
    .select({ id: proposalRequests.id })
    .from(proposalRequests)
    .where(and(
      inArray(proposalRequests.orgaoCnpj, params.cnpjVariants),
      eq(proposalRequests.responsavelEmail, params.responsavelEmail),
      eq(proposalRequests.status, "pending"),
      gte(proposalRequests.createdAt, params.since),
    ))
    .orderBy(desc(proposalRequests.id))
    .limit(1);
  return rows[0]?.id ?? null;
}

/** COM-01 — reenvio de solicitação pendente: só ACRESCENTA observações novas (nunca sobrescreve dados registrados). */
export async function appendPendingProposalNotes(id: number, notes: string | null | undefined) {
  const extra = (notes ?? "").trim();
  if (!extra) return;
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const rows = await db.select({ observacoes: proposalRequests.observacoes, status: proposalRequests.status })
    .from(proposalRequests).where(eq(proposalRequests.id, id)).limit(1);
  const current = rows[0];
  if (!current || current.status !== "pending") return;
  const prev = (current.observacoes ?? "").trim();
  if (prev.includes(extra)) return;
  const merged = (prev ? `${prev}\n\n[Complemento] ${extra}` : extra).slice(0, 8000);
  await db.update(proposalRequests)
    .set({ observacoes: merged, updatedAt: new Date() })
    .where(and(eq(proposalRequests.id, id), eq(proposalRequests.status, "pending")));
}

export async function getProposalRequestById(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.select().from(proposalRequests).where(eq(proposalRequests.id, id)).limit(1);
  return result[0];
}

export async function getAllProposalRequests() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db.select().from(proposalRequests).orderBy(desc(proposalRequests.createdAt));
}

export async function updateProposalRequestStatus(
  id: number,
  status: "pending" | "documents_sent" | "empenho_received" | "activated" | "cancelled"
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(proposalRequests).set({ status, updatedAt: new Date() }).where(eq(proposalRequests.id, id));
}

/** Status em que o registro (ou a correção) de empenho é aceito. Concluída/cancelada não são reabertas por aqui. */
export const EMPENHO_REGISTRABLE_STATUSES = ["pending", "documents_sent", "empenho_received"] as const;

export type RegisterEmpenhoOutcome =
  | { kind: "ok"; corrected: boolean }
  | { kind: "not_found" }
  | { kind: "invalid_status"; status: string };

/**
 * ADMIN-0.1 — registro de empenho ATÔMICO e AUDITADO (falha fechada).
 *
 * Na MESMA transação: trava a proposta (`SELECT … FOR UPDATE`), grava o registro em `audit_logs` (com os valores
 * anteriores, quando for correção) e atualiza a proposta. Se a auditoria falhar, nada muda (rollback).
 * `valorEmpenhoCents` já chega em CENTAVOS inteiros (conversão no servidor — `domain/commercialCommitmentAmount.ts`).
 *
 * Observações do empenho: sem coluna própria no schema atual (e sem migration nesta missão), são ACRESCENTADAS a
 * `observacoes` num bloco identificado — o texto original do solicitante é preservado, nunca sobrescrito.
 */
export async function registerProposalEmpenhoAudited(params: {
  proposalId: number;
  numeroEmpenho: string;
  dataEmpenho: Date;
  valorEmpenhoCents: number;
  observacoesEmpenho?: string | null;
  adminId: number;
  ipAddress?: string;
  correlationId?: string;
}): Promise<RegisterEmpenhoOutcome> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        id: proposalRequests.id, status: proposalRequests.status, observacoes: proposalRequests.observacoes,
        numeroEmpenho: proposalRequests.numeroEmpenho, dataEmpenho: proposalRequests.dataEmpenho,
        valorEmpenho: proposalRequests.valorEmpenho,
      })
      .from(proposalRequests)
      .where(eq(proposalRequests.id, params.proposalId))
      .for("update");
    if (!current) return { kind: "not_found" } as const;
    if (!(EMPENHO_REGISTRABLE_STATUSES as readonly string[]).includes(current.status)) {
      return { kind: "invalid_status", status: current.status } as const;
    }
    const corrected = current.numeroEmpenho !== null && current.numeroEmpenho !== undefined && current.numeroEmpenho !== "";
    const note = params.observacoesEmpenho?.trim() ?? "";
    const dateLabel = params.dataEmpenho.toISOString().slice(0, 10);
    const observacoes = note
      ? `${current.observacoes ? `${current.observacoes}\n\n` : ""}[Empenho ${params.numeroEmpenho} — ${dateLabel}] ${note}`
      : current.observacoes;

    await tx.insert(auditLogs).values({
      adminId: params.adminId,
      targetUserId: null,
      action: "other",
      ipAddress: params.ipAddress,
      details: JSON.stringify({
        event: corrected ? "commercial_empenho_corrected" : "commercial_empenho_registered",
        proposalId: params.proposalId,
        numeroEmpenho: params.numeroEmpenho,
        dataEmpenho: dateLabel,
        valorEmpenhoCents: params.valorEmpenhoCents,
        observacoesAppended: note.length > 0,
        previous: corrected
          ? {
              numeroEmpenho: current.numeroEmpenho,
              dataEmpenho: current.dataEmpenho ? new Date(current.dataEmpenho).toISOString().slice(0, 10) : null,
              valorEmpenho: current.valorEmpenho, // como estava persistido (sem reinterpretar a escala histórica)
              status: current.status,
            }
          : null,
        correlationId: params.correlationId,
      }),
    });

    await tx
      .update(proposalRequests)
      .set({
        numeroEmpenho: params.numeroEmpenho,
        dataEmpenho: params.dataEmpenho,
        valorEmpenho: params.valorEmpenhoCents,
        observacoes,
        status: "empenho_received",
        updatedAt: new Date(),
      })
      .where(eq(proposalRequests.id, params.proposalId));
    return { kind: "ok", corrected } as const;
  });
}

export async function updateProposalRequest(id: number, data: Partial<InsertProposalRequest>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(proposalRequests).set({ ...data, updatedAt: new Date() }).where(eq(proposalRequests.id, id));
}

export async function createCompanyDocument(data: InsertCompanyDocument) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(companyDocuments).values(data);
  return result[0].insertId;
}

export async function getAllCompanyDocuments() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db.select().from(companyDocuments).orderBy(desc(companyDocuments.createdAt));
}

export async function getCompanyDocumentsByType(type: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db
    .select()
    .from(companyDocuments)
    .where(eq(companyDocuments.type, type as InsertCompanyDocument["type"]))
    .orderBy(desc(companyDocuments.version));
}

export async function getLatestCompanyDocuments() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const allDocs = await db.select().from(companyDocuments).orderBy(desc(companyDocuments.version));
  const latestDocs = new Map();
  for (const doc of allDocs) {
    if (!latestDocs.has(doc.type)) latestDocs.set(doc.type, doc);
  }
  return Array.from(latestDocs.values());
}

export async function updateCompanyDocumentStatus(id: number, status: "valid" | "expiring_soon" | "expired") {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(companyDocuments).set({ status, updatedAt: new Date() }).where(eq(companyDocuments.id, id));
}

export async function deleteCompanyDocument(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.delete(companyDocuments).where(eq(companyDocuments.id, id));
}
