/**
 * PROMPT 15 — guard de FRONTEIRA do sujeito de contratação tipado, compartilhado pelos routers das capacidades comuns
 * (itens, Itens Inteligentes, contexto canônico, DFD/ETP/TR, ingestão). O cliente DECLARA `subjectKind` (default
 * "licitacao" — compatível com todos os clientes existentes); o servidor valida com o tenant do contexto. Inexistente, de
 * outro órgão, de outro domínio ou ambíguo ⇒ NOT_FOUND neutro (anti-enumeração; mesma mensagem em todos os casos).
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { getProcess } from "../db/procurement";
import { getDirectProcurementWorkspace } from "../db/directProcurement";
import type { ContractingSubjectKind, ContractingSubjectView } from "../domain/contractingSubject";

/** Campo de input opcional: ausente ⇒ Processo Licitatório (contrato anterior preservado). */
export const SUBJECT_KIND_INPUT = z.enum(["licitacao", "direta"]).optional();

export const SUBJECT_NOT_FOUND_MESSAGE = "Processo não encontrado nesta organização.";

/**
 * Reutiliza as portas de domínio JÁ existentes (ambas endurecidas pelo registro de identidade): Licitação = `getProcess`
 * (só a geração ativa); Direta = `getDirectProcurementWorkspace`. Nenhuma das duas resolve o id do outro domínio.
 */
export async function requireContractingSubject(
  id: string, organizationId: number, kind: ContractingSubjectKind | undefined,
): Promise<ContractingSubjectView> {
  let subject: ContractingSubjectView | null = null;
  if ((kind ?? "licitacao") === "licitacao") {
    const p = await getProcess(id, organizationId);
    if (p) subject = {
      kind: "licitacao", id: p.id, organizationId: p.organizationId, processNumber: p.processNumber, object: p.object,
      modality: p.modality, responsibleUser: p.responsibleUser, createdAt: p.createdAt, updatedAt: p.updatedAt,
      currentStage: p.currentStage, status: p.status, legalBasis: null, directFlags: null,
    };
  } else {
    const w = await getDirectProcurementWorkspace(id, organizationId);
    if (w) subject = {
      kind: "direta", id: w.id, organizationId: w.organizationId, processNumber: w.processNumber, object: w.object,
      modality: w.procurementType, responsibleUser: w.responsibleUser, createdAt: w.createdAt, updatedAt: w.updatedAt,
      currentStage: w.currentStage, status: w.status, legalBasis: w.legalBasis, directFlags: { usesDFD: w.flags.usesDFD },
    };
  }
  if (!subject || subject.organizationId !== organizationId) throw new TRPCError({ code: "NOT_FOUND", message: SUBJECT_NOT_FOUND_MESSAGE });
  return subject;
}

/** O Edital é instrumento do Processo Licitatório: a Contratação Direta compartilha só DFD/ETP/TR (nunca simula licitação). */
export function assertDocumentKindForSubject(kind: ContractingSubjectKind | undefined, documentKind: string): void {
  if ((kind ?? "licitacao") === "direta" && documentKind === "edital") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Edital não se aplica à Contratação Direta." });
  }
}
