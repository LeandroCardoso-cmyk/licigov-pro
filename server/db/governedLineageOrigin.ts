/**
 * OPERATIONAL-CLOSURE-01 (Frente E) — a ORIGEM de uma linhagem oficial de contrato/parecer é um sujeito com fluxo governado próprio?
 *
 * As linhagens `contratos/*` e `parecer_juridico/*` cuja origem é o workspace do contrato, o workspace do parecer ou o processo licitatório
 * (minuta composta por modelo) são escritas SÓ pelos seus fluxos (geração, termo, assinatura, formalização). O endpoint genérico do Document
 * Engine não escreve nelas: uma versão `gerado` de conteúdo livre viraria "a última versão" lida pela formalização. Origem desconhecida
 * (texto livre de integrações legadas) continua aceita — o bloqueio não é indiscriminado. Tenant-scoped; sem banco ⇒ falha fechada.
 */
import { and, eq } from "drizzle-orm";
import { contractWorkspacesTable, legalOpinionWorkspacesTable, procurementProcessesTable } from "../../drizzle/schema";
import { getDb } from "./connection";

export type GovernedOriginKind = "contract_workspace" | "legal_opinion_workspace" | "procurement_process";

export async function governedLineageOriginKind(organizationId: number, origin: string): Promise<GovernedOriginKind | null> {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível — origem da linhagem não verificada (fail-closed).");
  const [ctr, opinion, proc] = await Promise.all([
    db.select({ id: contractWorkspacesTable.id }).from(contractWorkspacesTable)
      .where(and(eq(contractWorkspacesTable.organizationId, organizationId), eq(contractWorkspacesTable.id, origin))).limit(1),
    db.select({ id: legalOpinionWorkspacesTable.id }).from(legalOpinionWorkspacesTable)
      .where(and(eq(legalOpinionWorkspacesTable.organizationId, organizationId), eq(legalOpinionWorkspacesTable.id, origin))).limit(1),
    db.select({ id: procurementProcessesTable.id }).from(procurementProcessesTable)
      .where(and(eq(procurementProcessesTable.organizationId, organizationId), eq(procurementProcessesTable.id, origin))).limit(1),
  ]);
  return ctr.length ? "contract_workspace" : opinion.length ? "legal_opinion_workspace" : proc.length ? "procurement_process" : null;
}
