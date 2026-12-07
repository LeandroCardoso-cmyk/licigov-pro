import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { platformCapabilityProcedure } from "../_core/platformProcedures";
import { throwLegacyEndpointDisabled } from "../services/legacyEndpointGuard";
import { listCompanyDocumentsGoverned } from "../db/companyDocumentsGoverned";

/**
 * Leituras legadas dos documentos da empresa (sem consumidor na interface atual — a tela usa
 * `controlCenter.companyDocuments.*`). ADMIN-2: passam a exigir `commercial.manage` (antes: qualquer `role = admin`).
 */
const commercialRead = platformCapabilityProcedure("commercial.manage");

export const companyDocumentsRouter = router({
  // ADMIN-6 — mesma projeção da tela governada (sem `fileUrl`/`fileKey` crus: o download passa sempre pela rota auditada).
  // Listar todos os documentos da empresa, inclusive arquivados (identificados por `archivedAt`/`isCurrent`).
  list: commercialRead.query(async () => listCompanyDocumentsGoverned(true)),

  // Listar a versão VIGENTE de cada tipo (nunca uma versão arquivada).
  listLatest: commercialRead.query(async () => (await listCompanyDocumentsGoverned(false)).filter((d) => d.isCurrent)),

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

  // Verificar documentos vencidos ou próximos do vencimento — só a versão VIGENTE de cada tipo (ADMIN-6), mesma regra de
  // validade da tela (data de calendário de São Paulo; janela `COMPANY_DOCUMENT_EXPIRING_DAYS`).
  checkExpiring: commercialRead.query(async () => {
    const current = (await listCompanyDocumentsGoverned(false)).filter((d) => d.isCurrent);
    const expiring = current.filter((d) => d.validity === "expiring_soon");
    const expired = current.filter((d) => d.validity === "expired");
    return { expiring, expired, hasIssues: expiring.length > 0 || expired.length > 0 };
  }),
});
