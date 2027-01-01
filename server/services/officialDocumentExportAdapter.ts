/**
 * PR B.1 — Adapter COMPARTILHADO de exportação institucional de documentos oficiais.
 *
 * Ponte entre a entidade `OfficialDocument` (produzida por TODOS os Business Domains
 * via `generateOfficialDocument`) e o núcleo comum de exportação
 * (`documentExportService.exportDocument`, entregue na PR B). Mapeia status/tipo/
 * metadados → `InstitutionalMeta` e delega renderização/armazenamento/URL ao núcleo.
 *
 * NÃO é específico de contrato/aditivo/contratação direta/parecer — serve os quatro
 * porque todos persistem em `official_documents`. É uma AÇÃO DE LEITURA: não gera,
 * não versiona, não altera status. Não cria renderer paralelo (fronteira RC-3.5.2
 * preservada: a conversão ocorre no Document Engine, via o núcleo comum).
 */
import { TRPCError } from "@trpc/server";
import { getOfficialDocument } from "./documentEngineService";
import { listVersions } from "../db/officialDocuments";
import { exportDocument, formatBrazilianDateTime } from "./documentExportService";
import { logActivity, PLATFORM_ADMIN_ACTOR_ROLE } from "./activityLogService";
import { recordOfficialArtifact } from "./officialDocumentLifecycleService";
import {
  institutionalIdentityFromMetadataOrLive,
  institutionalIdentityFingerprint,
} from "./institutionalIdentityService";
import type { OfficialFormat } from "../domain/officialDocument";
import { serviceLogger } from "./observabilityService";
import { resolveConsolidatedEdital, type ConsolidatedEditalSource } from "./editalConsolidatedExportService";

const log = serviceLogger("officialDocumentExportAdapter");

const TYPE_TITLES: Record<string, string> = {
  dfd: "DFD — Documento de Formalização da Demanda",
  etp: "ETP — Estudo Técnico Preliminar",
  tr: "TR — Termo de Referência",
  edital: "Edital",
  justificativa_contratacao: "Justificativa da Contratação",
  justificativa_preco: "Justificativa de Preço",
  ratificacao: "Ratificação",
  aviso: "Aviso",
  extrato_contrato: "Extrato de Contrato",
  parecer_inicial: "Parecer Inicial",
  parecer_final: "Parecer Final",
  despacho: "Despacho",
  contrato: "Contrato",
  aditivo: "Termo Aditivo",
  apostilamento: "Apostilamento",
  rescisao: "Rescisão",
  outro: "Documento",
};
const STATUS_LABELS: Record<string, string> = { gerado: "GERADO", revisado: "REVISADO", emitido: "EMITIDO" };
const STATUS_SLUGS: Record<string, string> = { gerado: "gerado", revisado: "revisado", emitido: "emitido" };

/** Extrai a 1ª string não vazia dentre chaves candidatas dos metadados. */
function metaString(m: Record<string, unknown> | undefined, keys: string[]): string | undefined {
  if (!m) return undefined;
  for (const k of keys) {
    const v = m[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

/** Rótulos humanos de método de assinatura. Só `manual` é implementado no V1. */
const SIGNATURE_METHOD_LABELS: Record<string, string> = { manual: "Manual" };

/**
 * Reconstrói o bloco de assinatura a partir do SNAPSHOT imutável gravado no metadata da
 * versão emitida (nunca de lookup mutável posterior). Retorna undefined quando não há
 * assinatura registrada — assim os demais documentos/domínios ficam inalterados.
 */
function signatureFromMeta(m: Record<string, unknown> | undefined): import("./documentConverter").SignatureMeta | undefined {
  if (!m) return undefined;
  const snap = m["signatureSnapshot"];
  if (!snap || typeof snap !== "object") return undefined;
  const s = snap as Record<string, unknown>;
  if (s["signed"] !== true) return undefined;
  const signerName = typeof s["signerName"] === "string" && s["signerName"].trim() ? (s["signerName"] as string).trim() : "";
  if (!signerName) return undefined;
  const method = typeof s["signatureMethod"] === "string" ? (s["signatureMethod"] as string) : "manual";
  const signerRole = typeof s["signerRole"] === "string" ? (s["signerRole"] as string).trim() : "";
  const signedAtRaw = typeof s["signedAt"] === "string" ? (s["signedAt"] as string) : "";
  const signedAtDate = signedAtRaw ? new Date(signedAtRaw) : null;
  const signedAtLabel = signedAtDate && !Number.isNaN(signedAtDate.getTime()) ? formatBrazilianDateTime(signedAtDate) : "—";
  return {
    signed: true,
    signerName,
    signerRole: signerRole || undefined,
    methodLabel: SIGNATURE_METHOD_LABELS[method] ?? "Manual",
    signedAtLabel,
  };
}

/**
 * C.4B.1 — POLICY de exportação oficial DERIVADA NO SERVIDOR pelo businessDomain do próprio documento
 * (nunca controlada pelo cliente). Para o Processo Licitatório, apenas a versão `emitido` (autoridade
 * institucional) pode sair pelo pipeline oficial — um snapshot `gerado` NUNCA é exportável como oficial,
 * mesmo com chamada direta ao endpoint. Domínios ausentes deste mapa preservam o comportamento atual
 * (Contratos/Contratação Direta exportam qualquer versão oficial).
 *
 * V1 — Parecer Jurídico entra no mesmo gate: o boundary institucional é a ASSINATURA humana, então
 * apenas a versão `emitido` (materializada em `signOpinion` com o conteúdo EXATO assinado) pode sair
 * pelo pipeline oficial. Um rascunho `gerado` do parecer NUNCA exporta como oficial, mesmo por chamada
 * direta ao endpoint.
 */
const OFFICIAL_EXPORT_REQUIRED_STATUS: Record<string, string | undefined> = {
  processo_licitatorio: "emitido",
  parecer_juridico: "emitido",
};

export async function exportOfficialDocument(params: {
  organizationId: number;
  userId: number;
  documentId: string;
  format: OfficialFormat;
  /** "inline" para impressão (visualizar no navegador), "attachment" para baixar. */
  disposition?: "attachment" | "inline";
  correlationId?: string;
  /** Pós-homologação (Frente C) — export sob acesso TÉCNICO da plataforma (`ctx.platformAdminAccess`): marcado na trilha, nunca ato do órgão. */
  platformTechnicalAccess?: boolean;
  /**
   * F2 — Edital COMPLETO: o Anexo I recebe o TR oficial integral fixado no M2 desta versão (`resolveConsolidatedEdital`, fail-closed).
   * Mesmo pipeline (renderizadores, armazenamento, ledger de artefatos, auditoria); só o conteúdo renderizado e o nome do arquivo mudam.
   */
  consolidated?: boolean;
}): Promise<{
  url: string; format: OfficialFormat; fileName: string;
  /** SEM-043 — sha256 dos bytes exportados (DOCX ≠ PDF; registrado no ledger `official_document_artifacts`). */
  artifactHash: string;
  /** Id da linha do ledger (null sem DB — desenvolvimento). */
  artifactId: string | null;
  /** true = bytes idênticos já registrados (no-op idempotente); false = artefato novo anexado ao ledger. */
  artifactReused: boolean;
}> {
  // Fail-closed + tenant-scoped: getOfficialDocument filtra por organização.
  const doc = await getOfficialDocument(params.documentId, params.organizationId);
  if (!doc || !doc.content.trim()) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Documento não encontrado ou vazio para exportar." });
  }
  // Gate SERVER-OWNED por domínio (não confia no cliente): status exigido é derivado do documento.
  const requiredStatus = OFFICIAL_EXPORT_REQUIRED_STATUS[doc.businessDomain];
  if (requiredStatus && doc.status !== requiredStatus) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `Somente a versão oficial "${requiredStatus}" pode ser exportada como documento oficial (atual: "${doc.status}").`,
    });
  }
  // REPLAY-SAFE: identidade institucional a partir do SNAPSHOT congelado na emissão desta versão
  // (`official_documents.metadata`); cai para o vigente só em documentos legados sem snapshot. Assim a
  // reexportação reproduz EXATAMENTE o cabeçalho da época, mesmo que a identidade mude depois.
  const identity = await institutionalIdentityFromMetadataOrLive(
    doc.metadata as Record<string, unknown> | null | undefined,
    params.organizationId,
  );
  // R7 / PR-15 (SEM-013) — versões anteriores ao snapshot caem para a identidade VIGENTE (não reproduzem o
  // cabeçalho da época). Rastreável em log; o backfill dessas versões é decisão humana (R7.2), nunca automático.
  if (!(doc.metadata as Record<string, unknown> | null | undefined)?.["institutionalIdentitySnapshot"]) {
    log.warn("official_export_identity_live_fallback", {
      organizationId: params.organizationId, documentId: doc.id, documentType: doc.documentType, version: doc.version,
      status: doc.status, correlationId: params.correlationId ?? null,
    });
  }
  const identityFingerprint = institutionalIdentityFingerprint(identity);
  // M8 P3.3 — a linhagem numera snapshots técnicos e emissões na mesma sequência (1ª emissão costuma ser v2). Para a versão EMITIDA,
  // o cabeçalho informa o ordinal da emissão (contado na própria linhagem, só leitura) ao lado da revisão técnica. Nada é renumerado.
  // Só o processo licitatório (ETP/TR/Edital): outros domínios (parecer — NEW-007 —, contratos, contratação direta) mantêm o cabeçalho.
  const emissionNumber = doc.status === "emitido" && doc.businessDomain === "processo_licitatorio"
    ? (await listVersions(doc.lineageId, params.organizationId)).filter((v) => v.status === "emitido" && v.version <= doc.version).length
    : 0;
  // F2 — Edital completo: conteúdo DERIVADO (o documento oficial não muda). Recusa explícita se a fonte fixada não for verificável.
  const bundle: ConsolidatedEditalSource | null = params.consolidated ? await resolveConsolidatedEdital(doc, params.organizationId) : null;
  const statusLabel = STATUS_LABELS[doc.status] ?? doc.status.toUpperCase();
  const statusSlug = STATUS_SLUGS[doc.status] ?? doc.status;

  // Número humano do processo/contrato vem dos METADADOS (nunca o `origin`, que é id
  // interno) — assim o nome de download não vaza UUID interno.
  const procRef = metaString(doc.metadata, ["processNumber", "numero", "numeroProcesso", "contractNumber", "numeroContrato"]);
  const object = metaString(doc.metadata, ["object", "objeto"]);
  const refForName = procRef ? procRef.replace(/\//g, "-") : "";
  const typeSlug = bundle ? "EDITAL_COMPLETO" : doc.documentType.toUpperCase();
  const downloadBaseName = refForName
    ? `${typeSlug}_${refForName}_${statusSlug}_v${doc.version}`
    : `${typeSlug}_${statusSlug}_v${doc.version}`;

  const exported = await exportDocument({
    organizationId: params.organizationId,
    content: bundle ? bundle.content : doc.content, // conteúdo persistido (ou Edital + TR oficial fixado), renderizado FIELMENTE
    baseName: `${bundle ? "edital_completo" : doc.documentType}_${doc.lineageId}_v${doc.version}`, // chave interna (linhagem, não UUID sensível)
    downloadBaseName,
    format: params.format,
    scope: doc.businessDomain,
    disposition: params.disposition ?? "attachment",
    meta: {
      organizationName: identity.organizationName || undefined,
      documentTitle: bundle ? "Edital — completo, com anexos" : TYPE_TITLES[doc.documentType] ?? doc.title,
      processNumber: procRef,
      object,
      statusLabel,
      isDraft: doc.status !== "emitido", // só "emitido" é versão oficial finalizada
      draftNoticeLabel: statusLabel,
      version: doc.version,
      ...(emissionNumber > 0 ? { emissionNumber } : {}),
      exportedAtLabel: formatBrazilianDateTime(new Date()),
      // Bloco de assinatura institucional a partir do snapshot imutável — presente apenas
      // quando o ato foi assinado (ex.: Parecer emitido); undefined para os demais.
      signature: signatureFromMeta(doc.metadata as Record<string, unknown> | undefined),
      // PROMPT 11 / DOC-001 — rodapé institucional da identidade CONGELADA na emissão (o fingerprint já o incluía); vazio ⇒ sem linha.
      institutionalFooter: identity.footerText ?? "",
    },
  });

  // SEM-043 — lineage do artefato: registra no ledger append-only (+ evento `documento_exportado` com formato e hash)
  // O upload ao S3 já ocorreu em `exportDocument`, FORA de qualquer transação; aqui só persistência determinística.
  // Falha fechada: sem a prova registrada, o export não devolve a URL. NÃO escreve mais a linha da versão (a
  // exportação segue sendo AÇÃO DE LEITURA sobre `official_documents`; DOCX e PDF não se sobrescrevem).
  const recorded = await recordOfficialArtifact({
    doc, format: params.format, artifactHash: exported.artifactHash, sizeBytes: exported.sizeBytes,
    mimeType: exported.mimeType, storageKey: exported.key, identityFingerprint,
    actorUserId: params.userId, correlationId: params.correlationId, platformTechnicalAccess: params.platformTechnicalAccess,
    ...(bundle ? { bundleNote: `Edital completo com o ${bundle.tr.documentLabel} oficial incorporado (documento ${bundle.tr.documentId}, revisão técnica v${bundle.tr.version}, sha256:${bundle.tr.contentHash})` } : {}),
  });

  // Auditoria (leitura) — sem conteúdo integral; sem nova versão/evento de lifecycle.
  await logActivity({
    organizationId: params.organizationId,
    userId: params.userId,
    action: "exportou documento oficial",
    ...(params.platformTechnicalAccess ? { actorRole: PLATFORM_ADMIN_ACTOR_ROLE } : {}),
    entityType: "official_document",
    correlationId: params.correlationId,
    details: {
      documentId: doc.id, businessDomain: doc.businessDomain, documentType: doc.documentType,
      version: doc.version, status: doc.status, format: params.format,
      // Lineage: fingerprint da identidade institucional efetivamente aplicada ao artefato exportado.
      institutionalIdentityFingerprint: identityFingerprint,
      // SEM-043 — "hash do artefato": sha256 dos bytes exportados + origem (conteúdo/replay) + id do ledger.
      artifactHash: exported.artifactHash, artifactSizeBytes: exported.sizeBytes,
      artifactId: recorded.artifact?.id ?? null, artifactReused: recorded.artifact ? !recorded.created : null,
      sourceContentHash: recorded.artifact?.sourceContentHash ?? null, sourceReplayHash: doc.replayHash,
      // F2 — proveniência do pacote consolidado: TR oficial EXATO incorporado (pin do M2 desta versão do Edital).
      ...(bundle ? {
        consolidated: true, issuanceManifestId: bundle.issuanceManifestId, trDocumentId: bundle.tr.documentId, trLineageId: bundle.tr.lineageId,
        trVersion: bundle.tr.version, trContentHash: bundle.tr.contentHash,
      } : {}),
    },
  });

  return {
    url: exported.url, format: params.format, fileName: exported.fileName,
    artifactHash: exported.artifactHash, artifactId: recorded.artifact?.id ?? null,
    artifactReused: recorded.artifact ? !recorded.created : false,
  };
}
