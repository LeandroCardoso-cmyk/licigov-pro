/**
 * PR B/#188 — Núcleo COMUM de exportação de documentos (DOCX/PDF).
 *
 * Pipeline transversal e MÓDULO-AGNÓSTICO: dado um conteúdo (Markdown) + metadados
 * institucionais + formato, produz o artefato binário com ACABAMENTO INSTITUCIONAL
 * (cabeçalho, status, versão, data; sem artefatos Markdown) e o armazena no Storage
 * Service (S3), retornando uma URL de download assinada — com **nome de download
 * legível separado da chave interna técnica**.
 *
 * NÃO conhece Processo/Contrato/Parecer — cada módulo é um ADAPTER que fornece
 * `{content, baseName, meta}`. Reutiliza o Document Engine (renderização, fronteira
 * RC-3.5.2) e o Storage Service (ponto único de S3). Sem store paralelo.
 */
import { createHash } from "crypto";
import { resolveInstitutionalIdentity } from "./institutionalIdentityService";
import { renderContent, renderInstitutionalContent, type InstitutionalMeta } from "./documentEngineService";
import { assertStorageUsable, storagePut, storageSignedUrl } from "../storage";
// Formatador pt-BR puro (domínio) — reexportado aqui para manter a API pública deste módulo.
export { formatBrazilianDateTime } from "../domain/brazilianDateTime";

export type ExportFormat = "docx" | "pdf";

/** Cabeçalho institucional opcional (aplicado pelo conversor legado). Genérico. */
export interface ExportHeader {
  organizationName?: string;
  address?: string;
  cnpj?: string;
  phone?: string;
  email?: string;
  website?: string;
}

export interface ExportDocumentParams {
  organizationId: number;
  /** Conteúdo do documento (Markdown/representação intermediária). */
  content: string;
  /** Nome-base para a CHAVE INTERNA do storage (sanitizado). */
  baseName: string;
  format: ExportFormat;
  /** Prefixo lógico da chave (ex.: "processo") — apenas organização. */
  scope?: string;
  /** Metadados institucionais → renderização com cabeçalho/status/versão/data. */
  meta?: InstitutionalMeta;
  /** Nome de download APRESENTADO ao usuário (determinístico). Default: baseName. */
  downloadBaseName?: string;
  /** Cabeçalho legado (usado apenas quando `meta` ausente). */
  header?: ExportHeader;
  expiresInSeconds?: number;
  /** "attachment" (baixar) ou "inline" (visualizar/imprimir). Default attachment. */
  disposition?: "attachment" | "inline";
}

export interface ExportedDocument {
  key: string;
  url: string;
  format: ExportFormat;
  mimeType: string;
  fileName: string;
  /** SEM-043 — sha256 dos bytes renderizados (o que o ledger de artefatos oficiais registra). */
  artifactHash: string;
  /** Tamanho em bytes do artefato renderizado. */
  sizeBytes: number;
}

const MIME: Record<ExportFormat, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
};

/**
 * Sanitiza um nome-base: converte separadores de caminho e caracteres inseguros em
 * "_" (previne path traversal SEM descartar partes legítimas do nome, ex.: o número
 * do processo "100/2026" → "100_2026"), neutraliza sequências de ponto e limita o
 * comprimento.
 */
export function sanitizeExportBaseName(baseName: string): string {
  const cleaned = baseName
    .replace(/[^a-zA-Z0-9_\-. ]/g, "_")
    .replace(/\.{2,}/g, "_")
    .replace(/^\.+/, "")
    .trim();
  const safe = cleaned.slice(0, 120).trim();
  return safe.length > 0 ? safe : "documento";
}

/**
 * Renderiza o conteúdo para DOCX/PDF (institucional quando `meta` presente), grava
 * no Storage Service e devolve a URL assinada com nome de download legível.
 * Núcleo comum — sem dependência de módulo específico.
 */
export async function exportDocument(params: ExportDocumentParams): Promise<ExportedDocument> {
  assertStorageUsable();

  const ext = params.format;
  const safeInternal = sanitizeExportBaseName(params.baseName);
  // Nome de download legível e DETERMINÍSTICO (sem timestamp/ids internos).
  const downloadFileName = `${sanitizeExportBaseName(params.downloadBaseName ?? params.baseName)}.${ext}`;

  // PROMPT 11 / DOC-001 — quem não informa o rodapé institucional (minutas de qualquer módulo) recebe o da identidade VIGENTE
  // do órgão; versões emitidas informam explicitamente o do snapshot (adaptador oficial). Falha de leitura ⇒ sem a linha.
  const meta = params.meta && params.meta.institutionalFooter === undefined
    ? { ...params.meta, institutionalFooter: await resolveInstitutionalIdentity(params.organizationId).then((i) => i.footerText ?? "").catch(() => "") }
    : params.meta;
  const buffer = meta
    ? await renderInstitutionalContent({ content: params.content, meta, format: params.format })
    : await renderContent({ content: params.content, fileName: downloadFileName, format: params.format, header: params.header });

  const scope = (params.scope ?? "export").replace(/[^a-z0-9_-]/gi, "");
  // Chave INTERNA por tenant (timestamp evita colisão/sobrescrita entre exportações).
  const key = `exports/${scope}/${params.organizationId}/${Date.now()}_${safeInternal}.${ext}`;
  await storagePut(key, buffer, MIME[params.format]);
  // URL assinada com o nome apresentado (Content-Disposition); inline p/ impressão.
  const { url } = await storageSignedUrl(key, params.expiresInSeconds ?? 3600, downloadFileName, params.disposition ?? "attachment");

  return {
    key, url, format: params.format, mimeType: MIME[params.format], fileName: downloadFileName,
    artifactHash: createHash("sha256").update(buffer).digest("hex"), sizeBytes: buffer.length,
  };
}
