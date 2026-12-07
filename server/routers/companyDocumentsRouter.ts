import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { platformCapabilityProcedure } from "../_core/platformProcedures";
import { throwLegacyEndpointDisabled } from "../services/legacyEndpointGuard";
import * as db from "../db";

/**
 * Leituras legadas dos documentos da empresa (sem consumidor na interface atual — a tela usa
 * `controlCenter.companyDocuments.*`). ADMIN-2: passam a exigir `commercial.manage` (antes: qualquer `role = admin`).
 */
const commercialRead = platformCapabilityProcedure("commercial.manage");

export const companyDocumentsRouter = router({
  // Listar todos os documentos da empresa (admin)
  list: commercialRead.query(async () => {
    return await db.getAllCompanyDocuments();
  }),

  // Listar documentos mais recentes (última versão de cada tipo)
  listLatest: commercialRead.query(async () => {
    return await db.getLatestCompanyDocuments();
  }),

  /**
   * ADMIN-2 — DESATIVADO. Aceitava `fileUrl`/`fileKey` LIVRES informados pelo cliente (uma chave arbitrária do bucket podia
   * virar "documento da empresa" e, depois, ser servida) e não validava conteúdo. Substituído pelo upload governado
   * `controlCenter.companyDocuments.upload` (chave emitida pelo servidor, assinatura de bytes, SHA-256, auditoria atômica).
   */
  create: protectedProcedure
    .input(z.object({}).passthrough())
    .mutation(({ ctx }) => throwLegacyEndpointDisabled(
      "companyDocuments.create", "ADMIN-2", ctx, "Control Center › Documentos da empresa (upload governado)",
    )),

  /** ADMIN-2 — DESATIVADO: a situação de validade é CALCULADA da data de validade (nunca gravada manualmente). */
  updateStatus: protectedProcedure
    .input(z.object({}).passthrough())
    .mutation(({ ctx }) => throwLegacyEndpointDisabled(
      "companyDocuments.updateStatus", "ADMIN-2", ctx, "Control Center › Documentos da empresa (validade calculada)",
    )),

  /** ADMIN-2 — DESATIVADO: excluía fisicamente (sem histórico). Use o arquivamento lógico justificado e auditado. */
  delete: protectedProcedure
    .input(z.object({}).passthrough())
    .mutation(({ ctx }) => throwLegacyEndpointDisabled(
      "companyDocuments.delete", "ADMIN-2", ctx, "Control Center › Documentos da empresa (arquivar)",
    )),

  // Verificar documentos vencidos ou próximos do vencimento
  checkExpiring: commercialRead.query(async () => {
    const allDocs = await db.getLatestCompanyDocuments();
    const now = new Date();
    
    const expiring = allDocs.filter(doc => {
      if (!doc.expiresAt) return false;
      const daysUntilExpiry = Math.floor((doc.expiresAt.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      return daysUntilExpiry >= 0 && daysUntilExpiry <= 30;
    });

    const expired = allDocs.filter(doc => {
      if (!doc.expiresAt) return false;
      return doc.expiresAt < now;
    });

    return {
      expiring,
      expired,
      hasIssues: expiring.length > 0 || expired.length > 0,
    };
  }),
});
