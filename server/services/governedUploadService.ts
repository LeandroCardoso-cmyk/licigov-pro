/**
 * ADMIN-2 — upload GOVERNADO do back-office (arquivos comerciais e documentos da empresa).
 *
 * Contrato (reutiliza a política de anexo seguro do SEC-037/PROMPT 08-09):
 *  1. idempotência ANTES de qualquer efeito: mesma chave + mesmo conteúdo ⇒ replay; mesma chave + conteúdo diferente ⇒ recusa;
 *  2. conteúdo validado pelo SERVIDOR: tamanho, allowlist e assinatura de bytes (MIME declarado não é confiável);
 *  3. SHA-256 calculado pelo servidor; nome sanitizado; CHAVE emitida pelo servidor (prefixo do domínio + sufixo aleatório);
 *  4. registro + auditoria numa transação; se ELA falhar, o objeto recém-gravado é removido (compensação) — falha da
 *     compensação gera evento estruturado `governed_upload_orphan` com a chave, para reconciliação (nunca silencioso).
 *     A releitura do registro acontece DEPOIS e fora da compensação: falha após o commit nunca apaga objeto já registrado.
 *  5. replay exige o MESMO pedido (entidade/tipo, conteúdo e metadados); qualquer diferença ⇒ IDEMPOTENCY_KEY_REUSED.
 * Download: URL assinada de curta duração, apenas para registros governados, com emissão auditada.
 */
import { randomUUID } from "node:crypto";
import { assertStorageUsable, storageDelete, storageGetBytes, storageObjectStatus, storagePut, storageSignedUrl } from "../storage";
import { setSupplierLogoRecord } from "../db/supplierCompanyProfile";
import { sanitizeAttachmentFileName, validateUploadedFileContent } from "../domain/taskAttachmentPolicy";
import { inspectLogoImage } from "./logoImageSafety";
import {
  commercialFileKeyPrefix,
  companyDocumentKeyPrefix,
  GOVERNED_DOCUMENT_MAX_BYTES,
  GOVERNED_DOCUMENT_MIME_TYPES,
  GOVERNED_DOWNLOAD_URL_TTL_SECONDS,
  isGovernedCommercialFileKey,
  isGovernedCompanyDocument,
  sha256Hex,
  type CommercialFileEntityType,
  type CompanyDocumentType,
} from "../domain/commercialRecords";
import {
  auditCommercialFileDownload,
  CommercialRecordError,
  fileView,
  findCommercialFileByIdempotencyKey,
  getCommercialFile,
  insertCommercialFileRecord,
  resolveFileOwner,
  type CommercialFileRow,
} from "../db/commercialRecords";
import {
  auditCompanyDocumentDownload,
  companyDocumentView,
  findCompanyDocumentByUploadKey,
  getCompanyDocument,
  insertCompanyDocumentVersion,
  type CompanyDocumentRow,
} from "../db/companyDocumentsGoverned";
import { isDuplicateKeyError, thrownInsideTransactionBody, type ControlCenterActor } from "../db/controlCenterShared";
import { parseCalendarDate, calendarDateInSaoPaulo } from "../domain/licenseResolution";
import { serviceLogger } from "./observabilityService";

const log = serviceLogger("governedUpload");

interface UploadPayload {
  fileName: string;
  mimeType: string;
  fileBase64: string;
  idempotencyKey: string;
}

function decodeAndValidate(p: UploadPayload): { buffer: Buffer; sha256: string; safeName: string } {
  const buffer = Buffer.from(p.fileBase64, "base64");
  const validation = validateUploadedFileContent(buffer, p.mimeType, {
    allowedMimes: GOVERNED_DOCUMENT_MIME_TYPES,
    maxBytes: GOVERNED_DOCUMENT_MAX_BYTES,
  });
  if (!validation.valid) throw new CommercialRecordError("INVALID", validation.reason ?? "Arquivo inválido.");
  return { buffer, sha256: sha256Hex(buffer), safeName: sanitizeAttachmentFileName(p.fileName) };
}

/** Segmento do nome na CHAVE de storage (o nome completo fica no registro): limita a chave a `file_key varchar(255)`. */
export const STORAGE_KEY_NAME_MAX = 120;
export function storageKeyName(safeName: string): string {
  return safeName.length <= STORAGE_KEY_NAME_MAX ? safeName : `${safeName.slice(0, STORAGE_KEY_NAME_MAX - 21)}_${safeName.slice(-20)}`;
}

/** PROMPT 09 — só "missing" (404) autoriza dizer que o objeto não existe; estado indeterminado segue para a assinatura. */
async function assertObjectPresent(key: string): Promise<void> {
  if ((await storageObjectStatus(key)) === "missing") {
    throw new CommercialRecordError("NOT_FOUND", "O arquivo não está mais disponível no armazenamento. Envie-o novamente.");
  }
}

async function compensate(key: string, context: Record<string, unknown>): Promise<void> {
  try {
    await storageDelete(key);
  } catch {
    log.error("governed_upload_orphan", { ...context, s3Key: key });
  }
}

/**
 * ADMIN-6 / P2-5 — só é CERTO que nada foi gravado quando o erro nasceu DENTRO do corpo da transação (marcado por
 * `txBody`: regra do Control Center, chave duplicada, auditoria recusada ⇒ ROLLBACK). Qualquer outra falha (ex.: conexão
 * perdida no COMMIT) é ambígua: o objeto é preservado e registrado como candidato a órfão — nunca se apaga um arquivo que
 * pode estar referenciado.
 */
function failedBeforeCommit(err: unknown): boolean {
  return err instanceof CommercialRecordError || isDuplicateKeyError(err) || thrownInsideTransactionBody(err);
}

async function compensateAfterInsertFailure(key: string, err: unknown, context: Record<string, unknown>): Promise<void> {
  if (failedBeforeCommit(err)) {
    await compensate(key, context);
    return;
  }
  log.warn("governed_upload_orphan_candidate", { ...context, s3Key: key, reason: "ambiguous_commit" });
}

// ─── Arquivos comerciais ───────────────────────────────────────────────────────

export async function uploadCommercialFile(input: UploadPayload & ControlCenterActor & { entityType: CommercialFileEntityType; entityId: number }) {
  const { buffer, sha256, safeName } = decodeAndValidate(input);
  const replayOf = (ex: CommercialFileRow) => {
    if (ex.entityType !== input.entityType || ex.entityId !== input.entityId || ex.fileSha256 !== sha256 || ex.fileName !== safeName) {
      throw new CommercialRecordError("IDEMPOTENCY_KEY_REUSED", "Esta chave de idempotência já foi usada por outro arquivo. Recarregue e tente novamente.");
    }
    return { file: fileView(ex), replayed: true as const };
  };
  const existing = await findCommercialFileByIdempotencyKey(input.idempotencyKey);
  if (existing) return replayOf(existing);

  const { clientId } = await resolveFileOwner(input.entityType, input.entityId);
  assertStorageUsable();
  const key = `${commercialFileKeyPrefix(clientId, input.entityType, input.entityId)}${Date.now()}_${randomUUID().slice(0, 8)}_${storageKeyName(safeName)}`;
  await storagePut(key, buffer, input.mimeType);
  let id: number;
  try {
    id = await insertCommercialFileRecord({
      ...input, fileKey: key, fileName: safeName, mimeType: input.mimeType, fileSize: buffer.length, fileSha256: sha256,
    });
  } catch (err) {
    await compensateAfterInsertFailure(key, err, { entityType: input.entityType, entityId: input.entityId, reason: "record_insert_failed" });
    if (isDuplicateKeyError(err)) {
      const again = await findCommercialFileByIdempotencyKey(input.idempotencyKey);
      if (again) return replayOf(again);
    }
    throw err;
  }
  const row = await getCommercialFile(id);
  if (!row) throw new CommercialRecordError("NOT_FOUND", "Arquivo registrado, mas não foi possível relê-lo. Recarregue a página.");
  return { file: fileView(row), replayed: false as const };
}

export async function commercialFileDownloadUrl(actor: ControlCenterActor, f: CommercialFileRow) {
  if (!isGovernedCommercialFileKey(f.fileKey, f.clientId, f.entityType, f.entityId)) {
    log.error("governed_download_refused_key_outside_namespace", { fileId: f.id, entityType: f.entityType });
    throw new CommercialRecordError("INVALID", "Arquivo sem chave governada: download indisponível.");
  }
  await assertObjectPresent(f.fileKey);
  await auditCommercialFileDownload(actor, f);
  const { url } = await storageSignedUrl(f.fileKey, GOVERNED_DOWNLOAD_URL_TTL_SECONDS, f.fileName, "attachment");
  return { url, expiresInSeconds: GOVERNED_DOWNLOAD_URL_TTL_SECONDS };
}

// ─── Documentos da empresa ─────────────────────────────────────────────────────

export async function uploadCompanyDocument(input: UploadPayload & ControlCenterActor & {
  type: CompanyDocumentType; name: string; description?: string | null; validUntil?: string | null;
}) {
  const name = input.name.trim();
  if (name.length < 3) throw new CommercialRecordError("INVALID", "Informe o nome do documento (mínimo 3 caracteres).");
  let validUntil: string | null = null;
  if (input.validUntil) {
    validUntil = parseCalendarDate(input.validUntil);
    if (!validUntil) throw new CommercialRecordError("INVALID", "Validade: data inválida (AAAA-MM-DD).");
  }
  const description = input.description?.trim() ? input.description.trim().slice(0, 2000) : null;
  const { buffer, sha256, safeName } = decodeAndValidate(input);
  const today = calendarDateInSaoPaulo(new Date());
  const storedName = name.slice(0, 255);
  const replayOf = (ex: CompanyDocumentRow) => {
    if (ex.type !== input.type || ex.fileSha256 !== sha256 || ex.fileName !== safeName || ex.name !== storedName
      || (ex.description ?? null) !== description || (ex.validUntil ?? null) !== validUntil) {
      throw new CommercialRecordError("IDEMPOTENCY_KEY_REUSED", "Esta chave de idempotência já foi usada por outro documento. Recarregue e tente novamente.");
    }
    return { document: companyDocumentView(ex, today), replayed: true as const };
  };
  const existing = await findCompanyDocumentByUploadKey(input.idempotencyKey);
  if (existing) return replayOf(existing);

  assertStorageUsable();
  const key = `${companyDocumentKeyPrefix(input.type)}${Date.now()}_${randomUUID().slice(0, 8)}_${storageKeyName(safeName)}`;
  await storagePut(key, buffer, input.mimeType);
  let id: number;
  try {
    id = await insertCompanyDocumentVersion({
      ...input, name: storedName, description, validUntil,
      fileKey: key, fileName: safeName, fileSize: buffer.length, mimeType: input.mimeType, fileSha256: sha256,
    });
  } catch (err) {
    await compensateAfterInsertFailure(key, err, { type: input.type, reason: "record_insert_failed" });
    if (isDuplicateKeyError(err)) {
      const again = await findCompanyDocumentByUploadKey(input.idempotencyKey);
      if (again) return replayOf(again);
      throw new CommercialRecordError("CONFLICT", "Outra versão deste tipo foi enviada ao mesmo tempo. Tente novamente.");
    }
    throw err;
  }
  const row = await getCompanyDocument(id);
  if (!row) throw new CommercialRecordError("NOT_FOUND", "Documento registrado, mas não foi possível relê-lo. Recarregue a página.");
  return { document: companyDocumentView(row, today), replayed: false as const };
}

export async function companyDocumentDownloadUrl(actor: ControlCenterActor, d: CompanyDocumentRow) {
  if (!isGovernedCompanyDocument(d)) {
    throw new CommercialRecordError("INVALID", "Documento legado sem upload governado (chave não emitida pelo servidor): download indisponível. Envie uma nova versão.");
  }
  await assertObjectPresent(d.fileKey);
  await auditCompanyDocumentDownload(actor, d);
  const { url } = await storageSignedUrl(d.fileKey, GOVERNED_DOWNLOAD_URL_TTL_SECONDS, d.fileName, "attachment");
  return { url, expiresInSeconds: GOVERNED_DOWNLOAD_URL_TTL_SECONDS };
}

// ─── ADMIN-UX-03 — logotipo da empresa fornecedora ─────────────────────────────

/** Só imagem (subconjunto da allowlist governada), até 1 MB: o logotipo vai no cabeçalho do PDF. */
export const SUPPLIER_LOGO_MIME_TYPES = ["image/png", "image/jpeg"] as const;
export const SUPPLIER_LOGO_MAX_BYTES = 1_048_576;
export const SUPPLIER_LOGO_KEY_PREFIX = "company-profile/logo/";

/**
 * Upload do logotipo: valida tamanho/assinatura de bytes no SERVIDOR, chave emitida aqui, grava o objeto e então o
 * registro (CAS + auditoria). Falha certa antes do commit ⇒ o objeto novo é removido (compensação). O objeto anterior
 * NUNCA é apagado (propostas enviadas referenciam o logotipo congelado).
 */
export async function uploadSupplierLogo(input: ControlCenterActor & { mimeType: string; fileBase64: string; expectedRowVersion: number }) {
  const buffer = Buffer.from(input.fileBase64, "base64");
  const validation = validateUploadedFileContent(buffer, input.mimeType, { allowedMimes: SUPPLIER_LOGO_MIME_TYPES, maxBytes: SUPPLIER_LOGO_MAX_BYTES });
  if (!validation.valid) throw new CommercialRecordError("INVALID", validation.reason ?? "Imagem inválida (use PNG ou JPEG de até 1 MB).");
  // Decodificação completa e limitada ANTES de aceitar: imagem que derrubaria o gerador de PDF nunca é gravada.
  const image = inspectLogoImage(buffer);
  if (!image.ok) throw new CommercialRecordError("INVALID", image.reason);
  const sha256 = sha256Hex(buffer);
  assertStorageUsable();
  const ext = input.mimeType === "image/png" ? "png" : "jpg";
  const key = `${SUPPLIER_LOGO_KEY_PREFIX}${Date.now()}_${randomUUID().slice(0, 8)}.${ext}`;
  await storagePut(key, buffer, input.mimeType);
  try {
    return await setSupplierLogoRecord({ ...input, logo: { fileKey: key, sha256, mimeType: input.mimeType, size: buffer.length } });
  } catch (err) {
    await compensateAfterInsertFailure(key, err, { entity: "supplier_logo", reason: "record_update_failed" });
    throw err;
  }
}

export type SupplierLogoLoad =
  | { ok: true; bytes: Buffer; mimeType: string }
  | { ok: false; reason: "missing" | "integrity" | "unavailable" };

/** Lê o logotipo pela chave e confere o SHA-256 registrado; qualquer falha vira motivo explícito (nunca outra imagem). */
export async function loadSupplierLogo(logo: { fileKey: string; sha256: string; mimeType: string } | null): Promise<SupplierLogoLoad | null> {
  if (!logo) return null;
  if (!logo.fileKey.startsWith(SUPPLIER_LOGO_KEY_PREFIX)) return { ok: false, reason: "integrity" };
  try {
    const bytes = await storageGetBytes(logo.fileKey);
    if (sha256Hex(bytes) !== logo.sha256) return { ok: false, reason: "integrity" };
    return { ok: true, bytes, mimeType: logo.mimeType };
  } catch {
    try {
      if ((await storageObjectStatus(logo.fileKey)) === "missing") return { ok: false, reason: "missing" };
    } catch { /* indeterminado */ }
    return { ok: false, reason: "unavailable" };
  }
}
