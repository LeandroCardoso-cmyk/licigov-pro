/**
 * Kernel — Evidence Storage Service (R7 / PR-16, SEM-020).
 *
 * Fronteira do Kernel para guardar a EVIDÊNCIA documental dos Business Domains (ex.: documento obrigatório da
 * Contratação Direta). Os domínios nunca importam o Storage Service diretamente (RC-3.5.2): chamam este serviço,
 * que valida a disponibilidade do storage e devolve só a referência (chave) — nunca binário em banco.
 */
import { assertStorageUsable, storageDelete, storageGetBytes, storagePut, storageSignedUrl } from "../storage";
import { structuredLog } from "./observabilityService";

export async function storeEvidenceFile(params: { key: string; content: Buffer; mimeType: string }): Promise<{ key: string }> {
  assertStorageUsable();
  const stored = await storagePut(params.key, params.content, params.mimeType);
  return { key: stored.key };
}

/** Compensação: remove um objeto de evidência cuja persistência COMPROVADAMENTE falhou (best-effort, nunca lança). */
export async function discardEvidenceFile(key: string): Promise<void> {
  await storageDelete(key).catch((err: unknown) => {
    structuredLog({ level: "error", service: "storage", operation: "storage_orphan_candidate", key, reason: "delete_failed", error: err instanceof Error ? err.message : "erro" });
  });
}

/**
 * ADMIN-6 / P2-5 — compensação SEGURA depois de gravar um objeto e falhar a persistência do registro que o referencia.
 *  - `notCommitted: true` (erro lançado DENTRO da transação, recusa planejada, chave duplicada): o registro não existe ⇒
 *    o objeto é apagado.
 *  - Qualquer outro caso é AMBÍGUO (ex.: conexão perdida durante o COMMIT — o registro pode ter sido efetivado): o objeto
 *    é PRESERVADO e registrado como candidato a órfão no log estruturado. Nunca se apaga um objeto potencialmente
 *    referenciado por evidência de ato jurídico; um órfão custa só armazenamento.
 */
export async function compensateStoredObject(
  key: string, opts: { notCommitted: boolean; context: Record<string, unknown> },
): Promise<"deleted" | "preserved"> {
  if (opts.notCommitted) {
    await discardEvidenceFile(key);
    return "deleted";
  }
  structuredLog({ level: "warn", service: "storage", operation: "storage_orphan_candidate", key, reason: "ambiguous_commit", ...opts.context });
  return "preserved";
}

/** PB-DOC-JOURNEY-01 — bytes guardados, para o chamador conferir o hash registrado antes de liberar o arquivo. */
export async function readEvidenceFile(key: string): Promise<Buffer> {
  assertStorageUsable();
  return storageGetBytes(key);
}

/** PROMPT 13 — URL assinada e de curta duração para baixar uma evidência (o chamador valida tenant/workspace antes). */
export async function evidenceDownloadUrl(key: string, fileName: string, expiresInSeconds = 300): Promise<{ url: string }> {
  assertStorageUsable();
  const { url } = await storageSignedUrl(key, expiresInSeconds, fileName, "attachment");
  return { url };
}
