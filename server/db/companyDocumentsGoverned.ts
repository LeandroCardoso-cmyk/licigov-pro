/**
 * ADMIN-2 — documentos da EMPRESA fornecedora (contrato social, cartão CNPJ, certidões, alvará) com upload GOVERNADO.
 * Reutiliza `company_documents` (linhas legadas preservadas como estão; sem reinterpretação nem exclusão).
 *
 * Versão por tipo calculada na transação e garantida por `UNIQUE(version_key)`; idempotência do upload por chave;
 * arquivamento LÓGICO com justificativa; auditoria na mesma transação; validade como data de calendário.
 * Download: só para linhas governadas (`isGovernedCompanyDocument`) — chave legada livre nunca vira URL assinada.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { companyDocuments } from "../../drizzle/schema";
import {
  insertControlCenterAudit,
  requireControlCenterDb,
  txBody,
  type ControlCenterActor,
} from "./controlCenterShared";
import {
  companyDocumentValidUntil,
  documentValidityState,
  isGovernedCompanyDocument,
  type CompanyDocumentType,
} from "../domain/commercialRecords";
import { calendarDateInSaoPaulo } from "../domain/licenseResolution";
import { CommercialRecordError } from "./commercialRecords";

export type CompanyDocumentRow = typeof companyDocuments.$inferSelect;

/** Visão pública: sem URL/chave do storage; validade calculada; indica se o download é possível. */
/**
 * ADMIN-6 — `isCurrent`: versão VIGENTE do tipo (a mais recente não arquivada). Versões anteriores continuam visíveis e
 * baixáveis (histórico auditado), mas nunca se apresentam como a situação atual da empresa.
 */
export function companyDocumentView(d: CompanyDocumentRow, today: string, currentIds?: ReadonlySet<number>) {
  const validUntil = companyDocumentValidUntil(d);
  return {
    id: d.id, type: d.type, name: d.name, description: d.description, fileName: d.fileName, fileSize: d.fileSize, mimeType: d.mimeType,
    version: d.version, previousVersionId: d.previousVersionId, fileSha256: d.fileSha256, validUntil,
    validity: documentValidityState(validUntil, today), createdAt: d.createdAt, uploadedBy: d.uploadedBy,
    archivedAt: d.archivedAt, archiveReason: d.archiveReason,
    governed: isGovernedCompanyDocument(d),
    isCurrent: !d.archivedAt && (currentIds ? currentIds.has(d.id) : true),
  };
}

/** Ids da versão vigente de cada tipo: maior versão (desempate pelo id) entre as NÃO arquivadas. */
export function currentCompanyDocumentIds(rows: readonly CompanyDocumentRow[]): Set<number> {
  const latest = new Map<string, CompanyDocumentRow>();
  for (const r of rows) {
    if (r.archivedAt) continue;
    const cur = latest.get(r.type);
    if (!cur || r.version > cur.version || (r.version === cur.version && r.id > cur.id)) latest.set(r.type, r);
  }
  return new Set(Array.from(latest.values()).map((r) => r.id));
}

export async function listCompanyDocumentsGoverned(includeArchived: boolean) {
  const db = await requireControlCenterDb();
  const rows = await db.select().from(companyDocuments)
    .where(includeArchived ? undefined : isNull(companyDocuments.archivedAt))
    .orderBy(companyDocuments.type, desc(companyDocuments.version), desc(companyDocuments.id)).limit(1000);
  const today = calendarDateInSaoPaulo(new Date());
  const current = currentCompanyDocumentIds(rows);
  return rows.map((r) => companyDocumentView(r, today, current));
}

export async function getCompanyDocument(id: number): Promise<CompanyDocumentRow | null> {
  const db = await requireControlCenterDb();
  const [row] = await db.select().from(companyDocuments).where(eq(companyDocuments.id, id)).limit(1);
  return row ?? null;
}

export async function findCompanyDocumentByUploadKey(key: string): Promise<CompanyDocumentRow | null> {
  const db = await requireControlCenterDb();
  const [row] = await db.select().from(companyDocuments).where(eq(companyDocuments.uploadIdempotencyKey, key)).limit(1);
  return row ?? null;
}

/**
 * Grava a nova versão de um documento JÁ ENVIADO ao storage (versão = maior versão do tipo + 1; auditoria atômica).
 * Devolve SÓ o id confirmado (a releitura fica fora do escopo da compensação do storage — ver insertCommercialFileRecord).
 */
export async function insertCompanyDocumentVersion(input: ControlCenterActor & {
  type: CompanyDocumentType; name: string; description: string | null; validUntil: string | null;
  fileKey: string; fileName: string; fileSize: number; mimeType: string; fileSha256: string; idempotencyKey: string;
}): Promise<number> {
  const db = await requireControlCenterDb();
  return db.transaction((tx) => txBody(async () => {
    // Trava as linhas do tipo (serializa uploads concorrentes do mesmo tipo); UNIQUE(version_key) é a garantia final.
    const sameType = await tx.select({ id: companyDocuments.id, version: companyDocuments.version, archivedAt: companyDocuments.archivedAt })
      .from(companyDocuments).where(eq(companyDocuments.type, input.type)).orderBy(desc(companyDocuments.version), desc(companyDocuments.id)).for("update");
    const version = sameType.reduce((m, r) => Math.max(m, r.version), 0) + 1;
    const previous = sameType.find((r) => !r.archivedAt) ?? null;
    const [ins] = await tx.insert(companyDocuments).values({
      type: input.type,
      name: input.name,
      description: input.description,
      // PROMPT 08 / D-3 — guarda a CHAVE interna (bucket privado), nunca URL pública.
      fileUrl: input.fileKey,
      fileKey: input.fileKey,
      fileName: input.fileName,
      fileSize: input.fileSize,
      mimeType: input.mimeType,
      expiresAt: null,
      status: "valid",
      version,
      previousVersionId: previous?.id ?? null,
      uploadedBy: input.actorUserId,
      fileSha256: input.fileSha256,
      validUntil: input.validUntil,
      versionKey: `${input.type}:${version}`,
      uploadIdempotencyKey: input.idempotencyKey,
      correlationId: input.correlationId.slice(0, 64),
    }).$returningId();
    await insertControlCenterAudit(tx, input, {
      event: "company_document_uploaded", documentId: ins.id, type: input.type, version, previousVersionId: previous?.id ?? null,
      fileSha256: input.fileSha256, fileSize: input.fileSize, mimeType: input.mimeType, validUntil: input.validUntil,
    });
    return ins.id;
  }));
}

export async function archiveCompanyDocument(input: ControlCenterActor & { id: number; reason: string }): Promise<{ changed: boolean }> {
  const reason = input.reason.trim();
  if (reason.length < 5) throw new CommercialRecordError("INVALID", "Informe a justificativa (mínimo 5 caracteres) para arquivar o documento.");
  const db = await requireControlCenterDb();
  return db.transaction(async (tx) => {
    const [d] = await tx.select().from(companyDocuments).where(eq(companyDocuments.id, input.id)).for("update");
    if (!d) throw new CommercialRecordError("NOT_FOUND", "Documento não encontrado.");
    if (d.archivedAt) return { changed: false };
    await insertControlCenterAudit(tx, input, {
      event: "company_document_archived", documentId: d.id, type: d.type, version: d.version, fileSha256: d.fileSha256 ?? null,
      governed: isGovernedCompanyDocument(d), reason,
    });
    await tx.update(companyDocuments).set({ archivedAt: sql`CURRENT_TIMESTAMP(3)`, archivedByUserId: input.actorUserId, archiveReason: reason.slice(0, 500) })
      .where(eq(companyDocuments.id, d.id));
    return { changed: true };
  });
}

export async function auditCompanyDocumentDownload(actor: ControlCenterActor, d: CompanyDocumentRow): Promise<void> {
  const db = await requireControlCenterDb();
  // ADMIN-6 — acesso ao histórico fica identificado: versão arquivada é registrada como tal.
  await insertControlCenterAudit(db, actor, {
    event: "company_document_download_issued", documentId: d.id, type: d.type, version: d.version, archived: !!d.archivedAt,
  });
}

/** Contagem de documentos vigentes (não arquivados) por situação de validade — para a visão geral. */
export async function summarizeCompanyDocuments() {
  const db = await requireControlCenterDb();
  const rows = await db.select().from(companyDocuments).where(and(isNull(companyDocuments.archivedAt)));
  const today = calendarDateInSaoPaulo(new Date());
  // Só a versão mais recente (não arquivada) de cada tipo conta para a situação atual da empresa.
  const latest = new Map<string, CompanyDocumentRow>();
  for (const r of rows) {
    const cur = latest.get(r.type);
    if (!cur || r.version > cur.version || (r.version === cur.version && r.id > cur.id)) latest.set(r.type, r);
  }
  const summary = { valid: 0, expiring_soon: 0, expired: 0, no_expiry: 0 };
  for (const r of Array.from(latest.values())) summary[documentValidityState(companyDocumentValidUntil(r), today)] += 1;
  return summary;
}
