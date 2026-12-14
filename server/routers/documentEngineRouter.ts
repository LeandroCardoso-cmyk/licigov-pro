/**
 * RC-3 — Document Engine Router (pipeline único de documentos oficiais).
 *
 * Endpoint compartilhado por TODOS os Business Domains para geração, versionamento,
 * timeline, prévia e exportação (DOCX/PDF) de documentos oficiais. tenantProcedure,
 * multi-tenant. O acesso ao Kernel ocorre nos serviços via kernelAccessService.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { orgRoleProcedure, router, tenantProcedure } from "../_core/trpc";
import { getLatestEmittedByOrigin } from "../db/officialDocuments";
import { LINEAGE_HAS_EMITTED_VERSION } from "../services/officialDocumentLifecycleService";
import {
  generateOfficialDocument, renderOfficialDocument, previewOfficialDocument,
  getOfficialDocument, listOfficialDocuments, listVersions, listDocumentTimeline, computeLineageId,
} from "../services/documentEngineService";
import { listOfficialDocumentArtifacts } from "../db/officialDocumentArtifacts";
import { logActivity } from "../services/activityLogService";
import { exportOfficialDocument } from "../services/officialDocumentExportAdapter";
import { governedLineageOriginKind } from "../db/governedLineageOrigin";

const DOMAINS = ["processo_licitatorio", "contratacao_direta", "parecer_juridico", "contratos"] as const;
const DOC_TYPES = ["dfd", "etp", "tr", "edital", "pesquisa_precos", "projeto_basico", "instrucao_direta", "justificativa_contratacao", "justificativa_preco", "ratificacao", "aviso", "extrato_contrato", "parecer_inicial", "parecer_final", "despacho", "contrato", "aditivo", "apostilamento", "rescisao", "outro"] as const;
const FORMATS = ["docx", "pdf"] as const;

/**
 * Linhagens que têm gerador GOVERNADO próprio (rascunho → revisão → emissão com SoD): o endpoint genérico não escreve
 * nelas. Antes, qualquer membro (até viewer) podia anexar versões `gerado` a essas linhagens — inclusive depois da
 * emissão —, deslocando a numeração das versões oficiais.
 */
export const GOVERNED_GENERIC_GENERATE_BLOCK: Readonly<Record<string, readonly string[]>> = {
  processo_licitatorio: ["dfd", "etp", "tr", "edital", "pesquisa_precos", "projeto_basico"],
  // PROMPT 15.2 — TODA linhagem da Contratação Direta tem fluxo governado: DFD/ETP/TR pelo pipeline de emissão
  // (promoteOfficial); justificativas, razão da escolha, ratificação e aviso pelos serviços da instrução, sob a guarda
  // transacional da instrução protegida. A geração genérica contornaria essa guarda (anexar versão depois da
  // ratificação) — então nenhum tipo do domínio é aceito aqui.
  contratacao_direta: DOC_TYPES,
};
const GOVERNED_SUBJECT_DOMAINS: ReadonlySet<string> = new Set(["contratos", "parecer_juridico"]);
export function isGovernedLineage(businessDomain: string, documentType: string): boolean {
  return (GOVERNED_GENERIC_GENERATE_BLOCK[businessDomain] ?? []).includes(documentType);
}

export const documentEngineRouter = router({
  /**
   * Gera (ou versiona) um documento oficial pelo pipeline único. RBAC: manager+ (mesmo degrau de quem emite). Nunca
   * escreve em linhagem governada nem em linhagem que já tem versão EMITIDA (a numeração oficial é imutável).
   */
  generate: orgRoleProcedure("manager")
    .input(z.object({
      businessDomain: z.enum(DOMAINS),
      documentType: z.enum(DOC_TYPES),
      origin: z.string().min(1),
      title: z.string().min(1),
      content: z.string(),
      metadata: z.record(z.string(), z.unknown()).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      if (isGovernedLineage(input.businessDomain, input.documentType)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "GOVERNED_LINEAGE: este documento é gerado e emitido pelo seu fluxo governado (rascunho, revisão e emissão)." });
      }
      // OPERATIONAL-CLOSURE-01 (Frente E) — contrato/parecer: a linhagem cuja ORIGEM é um sujeito governado do próprio órgão (workspace do
      // contrato, workspace do parecer ou processo com minuta composta por modelo) só é escrita pelo seu fluxo; a versão livre viraria a
      // "última versão" lida pela formalização. Origem que não é sujeito governado segue aceita (sem bloqueio indiscriminado).
      if (GOVERNED_SUBJECT_DOMAINS.has(input.businessDomain) && await governedLineageOriginKind(orgId, input.origin)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "GOVERNED_LINEAGE: este documento pertence a um contrato, parecer ou processo com fluxo próprio (geração, revisão, assinatura e formalização)." });
      }
      // Recusa rápida (sem abrir transação); a garantia é a checagem SOB o lock da linhagem, no ponto da escrita
      // (`refuseIfLineageHasEmitted`): uma emissão concluída depois desta leitura também é recusada.
      if (await getLatestEmittedByOrigin(orgId, input.businessDomain, input.origin, input.documentType)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${LINEAGE_HAS_EMITTED_VERSION}: a linhagem já tem versão oficial emitida; versões oficiais são imutáveis.` });
      }
      const document = await generateOfficialDocument({
        organizationId: orgId, businessDomain: input.businessDomain, documentType: input.documentType,
        origin: input.origin, title: input.title, content: input.content, metadata: input.metadata,
        author: String(ctx.user.id), correlationId: ctx.correlationId, refuseIfLineageHasEmitted: true,
      });
      return { document };
    }),

  get: tenantProcedure
    .input(z.object({ documentId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const document = await getOfficialDocument(input.documentId, orgId);
      return { document };
    }),

  list: tenantProcedure
    .input(z.object({ businessDomain: z.enum(DOMAINS).optional(), origin: z.string().optional(), limit: z.number().min(1).max(200).optional() }).optional())
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const listed = await listOfficialDocuments(orgId, { businessDomain: input?.businessDomain, origin: input?.origin, limit: input?.limit ?? 100 });
      // M8 P3.3 — ordinal da emissão ("1ª emissão") contado na LINHAGEM COMPLETA (a lista é limitada e mistura snapshots técnicos).
      // Só com `origin` (poucas linhagens: as de um processo/contrato); sem ele o campo fica ausente e a tela mostra a revisão técnica.
      const ordinals = new Map<string, number>();
      if (input?.origin) {
        // Só processo licitatório (ETP/TR/Edital): parecer (NEW-007), contratos e contratação direta mantêm a apresentação atual.
        for (const lineageId of new Set(listed.filter((d) => d.status === "emitido" && d.businessDomain === "processo_licitatorio").map((d) => d.lineageId))) {
          let n = 0;
          for (const v of await listVersions(lineageId, orgId)) if (v.status === "emitido") ordinals.set(v.id, ++n);
        }
      }
      const documents = listed.map((d) => (ordinals.has(d.id) ? { ...d, emissionNumber: ordinals.get(d.id)! } : d));
      return { documents, total: documents.length };
    }),

  /**
   * Versões de uma linhagem (informe origin+domain+tipo). SEM-040: `instrumentId` (aditivo/apostilamento) seleciona a
   * linhagem PRÓPRIA do instrumento; ausente ⇒ a linhagem por origem+tipo (documentos anteriores à SEM-040, que
   * compartilhavam uma linhagem por contrato, continuam legíveis por aqui).
   */
  versions: tenantProcedure
    .input(z.object({ businessDomain: z.enum(DOMAINS), documentType: z.enum(DOC_TYPES), origin: z.string().min(1), instrumentId: z.string().min(1).optional() }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const lineageId = computeLineageId({ tenantId: orgId, businessDomain: input.businessDomain, documentType: input.documentType, origin: input.origin, instrumentId: input.instrumentId });
      const versions = await listVersions(lineageId, orgId);
      return { lineageId, versions, total: versions.length };
    }),

  /** Timeline documental (append-only) de uma linhagem. */
  timeline: tenantProcedure
    .input(z.object({ businessDomain: z.enum(DOMAINS), documentType: z.enum(DOC_TYPES), origin: z.string().min(1), instrumentId: z.string().min(1).optional() }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      const lineageId = computeLineageId({ tenantId: orgId, businessDomain: input.businessDomain, documentType: input.documentType, origin: input.origin, instrumentId: input.instrumentId });
      const timeline = await listDocumentTimeline(lineageId, orgId);
      return { timeline };
    }),

  /** Prévia (conteúdo) do documento — sem gerar binário. */
  preview: tenantProcedure
    .input(z.object({ documentId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      return previewOfficialDocument({ organizationId: orgId, documentId: input.documentId });
    }),

  /**
   * Artefatos (DOCX/PDF) já exportados de um documento oficial — ledger append-only SEM-043 (hash dos bytes,
   * hashes de origem, ator humano). Leitura tenant-scoped; versões exportadas antes da 0315 retornam lista vazia
   * (desconhecido, nunca inventado).
   */
  artifacts: tenantProcedure
    .input(z.object({ documentId: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      // Fail-closed: o documento precisa pertencer ao tenant autenticado (NOT_FOUND idêntico para inexistente/alheio).
      const doc = await getOfficialDocument(input.documentId, orgId);
      if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Documento não encontrado." });
      const artifacts = await listOfficialDocumentArtifacts(orgId, input.documentId);
      return { documentId: input.documentId, artifacts };
    }),

  /** Exporta o documento em DOCX ou PDF (base64 do binário real). Caminho legado. */
  download: tenantProcedure
    .input(z.object({ documentId: z.string().min(1), format: z.enum(FORMATS) }))
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.organizationId!;
      try {
        const rendered = await renderOfficialDocument({
          organizationId: orgId, documentId: input.documentId, format: input.format,
          actorUserId: ctx.user.id, correlationId: ctx.correlationId,
        });
        // SEM-043 — auditoria da exportação com o hash do artefato (o caminho legado não tinha log de atividade).
        await logActivity({
          organizationId: orgId, userId: ctx.user.id, action: "exportou documento oficial",
          entityType: "official_document", correlationId: ctx.correlationId,
          details: {
            documentId: input.documentId, format: input.format, artifactHash: rendered.artifactHash,
            artifactId: rendered.artifactId ?? null, artifactSizeBytes: rendered.bytes, artifactRecorded: rendered.artifactRecorded ?? null,
            path: "document_engine_download",
          },
        });
        return rendered;
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({ code: "NOT_FOUND", message: e instanceof Error ? e.message : "Falha ao exportar.", cause: e });
      }
    }),

  /**
   * PR B.1 — Exportação INSTITUCIONAL (DOCX/PDF) de um documento oficial: cabeçalho
   * institucional, status/versão fiéis, sem artefatos Markdown, nome de download
   * legível/determinístico. Reutiliza o núcleo comum da PR B (renderInstitucional +
   * S3 + URL assinada). Ação de LEITURA — não gera, não versiona, não altera status.
   * Serve Contratos/Aditivos, Contratação Direta e Parecer (todos em official_documents).
   */
  exportInstitutional: tenantProcedure
    .input(z.object({
      documentId: z.string().min(1),
      format: z.enum(FORMATS),
      /** true → URL inline (visualizar/imprimir); default false (baixar). */
      inline: z.boolean().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      // C.4B.1 — a policy de status oficial é DERIVADA NO SERVIDOR pelo businessDomain do documento
      // (ver exportOfficialDocument): o cliente NÃO controla o gate. processo_licitatorio só exporta
      // 'emitido'; demais domínios inalterados.
      return exportOfficialDocument({
        organizationId: ctx.organizationId!, userId: ctx.user.id,
        documentId: input.documentId, format: input.format,
        disposition: input.inline ? "inline" : "attachment",
        correlationId: ctx.correlationId,
        platformTechnicalAccess: ctx.platformAdminAccess,
      });
    }),
});
