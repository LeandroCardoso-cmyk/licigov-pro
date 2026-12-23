/**
 * ADOPTION-FAST-01 — referências documentais de uma solicitação criada pelo roteador GENÉRICO.
 *
 * O cliente só informa QUAIS documentos oficiais do próprio órgão o pedido cita (id; versão opcional apenas como conferência). Título,
 * versão e o snapshot de integridade vêm SEMPRE do servidor (registro oficial do órgão + hash do conteúdo): uma referência declarada pelo
 * solicitante nunca é gravada com aparência de verificada (o painel do Parecer conta os snapshots como "verificáveis"). Documento
 * inexistente ou de outro órgão é indistinguível de inexistente. Os fluxos governados (contrato, processo, Direta) montam as próprias
 * referências no servidor e não passam por aqui.
 */
import { TRPCError } from "@trpc/server";
import { getOfficialDocument } from "../db/officialDocuments";
import { officialContentHash } from "../domain/contractLifecycle";

export const REQUEST_DOCUMENT_UNVERIFIED = "REQUEST_DOCUMENT_UNVERIFIED";
export const REQUEST_DOCUMENTS_MAX = 20;
/** Prefixo do snapshot de referência a documento oficial verificado pelo servidor (conteúdo canônico → sha256). */
export const OFFICIAL_REFERENCE_SNAPSHOT_PREFIX = "official-document:";

export interface VerifiedRequestDocument { readonly documentId: string; readonly title: string; readonly version: number; readonly snapshotSource: string }

export async function verifyRequestDocumentReferences(
  organizationId: number, declared: ReadonlyArray<{ documentId: string; title?: string; version?: number }> | undefined,
): Promise<VerifiedRequestDocument[]> {
  if (!declared || declared.length === 0) return [];
  if (declared.length > REQUEST_DOCUMENTS_MAX) throw new TRPCError({ code: "BAD_REQUEST", message: `${REQUEST_DOCUMENT_UNVERIFIED}: no máximo ${REQUEST_DOCUMENTS_MAX} documentos por pedido.` });
  const out: VerifiedRequestDocument[] = [];
  for (const d of declared) {
    const doc = await getOfficialDocument(d.documentId, organizationId);
    if (!doc) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `${REQUEST_DOCUMENT_UNVERIFIED}: o documento "${d.documentId.slice(0, 40)}" não é um documento oficial deste órgão; o pedido só referencia documentos oficiais do próprio órgão (nada foi gravado).` });
    }
    if (d.version !== undefined && d.version !== doc.version) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `${REQUEST_DOCUMENT_UNVERIFIED}: a versão informada (${d.version}) não corresponde à versão registrada do documento (${doc.version}); nada foi gravado.` });
    }
    if (out.some((x) => x.documentId === doc.id)) continue;
    out.push({ documentId: doc.id, title: doc.title, version: doc.version, snapshotSource: `${OFFICIAL_REFERENCE_SNAPSHOT_PREFIX}${officialContentHash(doc.content)}` });
  }
  return out;
}
