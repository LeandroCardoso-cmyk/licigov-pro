/**
 * CONTRACTUAL-CLOSURE-01 (Frente C) — ponte da minuta COMPOSTA pelo motor documental compartilhado para o fluxo PRÓPRIO do termo aditivo
 * no Contract Workspace.
 *
 * A minuta composta (rascunho governado do processo, sujeito `contract:<id>:addendum:<id>`) e o termo formalizável (linhagem do
 * instrumento: origem = contrato, instrumentId = aditivo) são linhagens distintas. Este comando ADOTA uma minuta composta EXATA como nova
 * versão do termo do aditivo:
 *  - pin exato (rascunho + hash do conteúdo atual); qualquer edição posterior muda o hash ⇒ CONFLICT (nunca "a versão mais recente");
 *  - o rascunho tem de ser do MESMO contrato e do MESMO aditivo (marcador do sujeito e pins do M1) — nunca de outro termo;
 *  - a MESMA revalidação canônica da emissão (`createTemplateIssuanceHook`, STRICT: marcadores pendentes, deriva de fonte, natureza,
 *    referência preliminar) roda antes de qualquer efeito; o M2 é persistido na mesma transação da versão;
 *  - a versão nasce com status "gerado" na linhagem do instrumento: NÃO é assinatura, aprovação nem formalização. A formalização continua
 *    sendo `formalizeAddendum` (inalterado), que formaliza a versão vigente do termo e exige o parecer sobre ESSA versão.
 * Não cria motor novo nem linhagem paralela; não simula ato humano.
 */
import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { createHash } from "crypto";
import { contractAddendaTable } from "../../drizzle/schema";
import { getDb } from "../db/connection";
import { getContractAddendumById, getContractWorkspace, lockContractWorkspaceForInstrument } from "../db/contractWorkspace";
import { getDraftById } from "../db/draftRevisions";
import { getLatestByLineage } from "../db/officialDocuments";
import { recordProcessEvent, type ProcurementExecutor } from "../db/procurement";
import { draftContentHash } from "../domain/generatedDocument";
import { computeLineageId } from "../domain/officialDocument";
import { timelineActor } from "../domain/timelineActor";
import { generateOfficialDocument } from "./documentEngineService";
import { checkIdempotency, failIdempotencyKey, saveIdempotencyResult } from "./idempotencyService";
import { draftSubjectKeyOf } from "./institutionalTemplates/adapters/draftAdapter";
import { getTemplateCompositionPorts } from "./institutionalTemplates/portsRegistry";
import { createTemplateIssuanceHook } from "./institutionalTemplates/templateCompositionService";
import { runTransactionWithDeadlockRetry } from "./transactionDeadlockRetry";

export const COMPOSED_TERM_NOT_FOUND = "COMPOSED_TERM_NOT_FOUND";
export const COMPOSED_TERM_SUBJECT_MISMATCH = "COMPOSED_TERM_SUBJECT_MISMATCH";
export const COMPOSED_TERM_STALE = "COMPOSED_TERM_STALE";
export const COMPOSED_TERM_FROZEN = "COMPOSED_TERM_FROZEN";

export interface AdoptComposedAddendumTermParams {
  readonly organizationId: number;
  readonly contractId: string;
  readonly addendumId: string;
  /** Pin EXATO da minuta composta: id do rascunho + hash do conteúdo que a pessoa conferiu. */
  readonly generatedDocumentId: string;
  readonly contentHash: string;
  readonly actorUserId: number;
  readonly correlationId: string;
  readonly idempotencyKey: string;
}

export interface AdoptComposedAddendumTermResult {
  readonly termDocument: { readonly id: string; readonly version: number; readonly lineageId: string };
  readonly generationManifestId: string;
  readonly issuanceManifestId: string;
  readonly replayed: boolean;
  readonly resumed: boolean;
}

const OP = "contract.adoptComposedAddendumTerm";
/** M1 do qual o M2 materializado DERIVA (o hook relê o M1; a proveniência segue o que foi de fato revalidado). */
const generationManifestIdOf = (m: { issuanceManifest: { derivedFromManifestId: string } }): string => m.issuanceManifest.derivedFromManifestId;
const FORMALIZED = "finalizado";

export async function adoptComposedAddendumTerm(params: AdoptComposedAddendumTermParams): Promise<AdoptComposedAddendumTermResult> {
  if (!Number.isInteger(params.actorUserId) || params.actorUserId <= 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "A adoção do termo exige o usuário que a registra; nada foi gravado." });
  }
  const contentHash = params.contentHash.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(contentHash)) throw new TRPCError({ code: "BAD_REQUEST", message: "Hash do conteúdo inválido (sha256). Nada foi gravado." });
  const key = params.idempotencyKey.trim();
  const payloadHash = createHash("sha256").update(JSON.stringify({ op: OP, o: params.organizationId, c: params.contractId, a: params.addendumId, d: params.generatedDocumentId, h: contentHash })).digest("hex");

  // Leituras e recusas ANTES de qualquer efeito (tenant-scoped: outro órgão ⇒ inexistente).
  const ws = await getContractWorkspace(params.contractId, params.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  const addendum = await getContractAddendumById(params.addendumId, ws.id, params.organizationId);
  if (!addendum) throw new TRPCError({ code: "NOT_FOUND", message: "Aditivo não encontrado neste contrato." });
  if (addendum.status === FORMALIZED) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${COMPOSED_TERM_FROZEN}: o aditivo ${addendum.sequence} já foi formalizado; o termo não recebe nova versão.` });
  }
  const draft = await getDraftById(params.organizationId, params.generatedDocumentId);
  if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: `${COMPOSED_TERM_NOT_FOUND}: minuta composta não encontrada.` });
  const expectedSubject = `contract:${ws.id}:addendum:${addendum.id}`;
  if (draft.kind !== "aditivo" || draft.processId !== ws.originProcess || draftSubjectKeyOf(draft.sources) !== expectedSubject) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${COMPOSED_TERM_SUBJECT_MISMATCH}: a minuta informada não é do termo aditivo ${addendum.sequence} deste contrato.` });
  }
  if (draftContentHash(draft.content) !== contentHash) {
    throw new TRPCError({ code: "CONFLICT", message: `${COMPOSED_TERM_STALE}: a minuta mudou depois da conferência (hash diferente). Recarregue e confira a versão exata.` });
  }
  const ports = getTemplateCompositionPorts();
  const m1 = await ports.manifests.findGenerationManifestForDraft(params.organizationId, draft.id);
  if (!m1 || m1.subjects?.contractId !== ws.id || m1.subjects?.addendumId !== addendum.id) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${COMPOSED_TERM_SUBJECT_MISMATCH}: a minuta não foi composta por modelo para este termo aditivo (M1 ausente ou de outro sujeito).` });
  }

  const check = await checkIdempotency(key, params.actorUserId, params.organizationId, OP, payloadHash);
  if (check.status === "completed") {
    if (check.payloadMismatch) throw new TRPCError({ code: "CONFLICT", message: "Esta chave já registrou outra adoção de termo; nada foi gravado." });
    return { ...(typeof check.response === "string" ? JSON.parse(check.response) : check.response), replayed: true };
  }
  if (check.status === "processing") throw new TRPCError({ code: "CONFLICT", message: "Esta adoção já está em andamento — aguarde." });

  try {
    const lineageId = computeLineageId({ tenantId: params.organizationId, businessDomain: "contratos", documentType: "aditivo", origin: ws.id, instrumentId: addendum.id });
    // Retomada natural: a versão vigente do termo JÁ é esta minuta exata ⇒ nenhuma versão nova.
    const latest = await getLatestByLineage(lineageId, params.organizationId);
    const from = (latest?.metadata as { composedFrom?: { generatedDocumentId?: string; contentHash?: string; issuanceManifestId?: string } } | null)?.composedFrom;
    if (latest && from?.generatedDocumentId === draft.id && from.contentHash === contentHash) {
      const out: AdoptComposedAddendumTermResult = {
        termDocument: { id: latest.id, version: latest.version, lineageId }, generationManifestId: m1.id,
        issuanceManifestId: from.issuanceManifestId ?? "", replayed: false, resumed: true,
      };
      await saveIdempotencyResult(key, params.actorUserId, params.organizationId, out);
      return out;
    }

    // Revalidação canônica STRICT (a MESMA da emissão), fora da transação: bloqueio ⇒ nenhum efeito.
    const prepared = await createTemplateIssuanceHook(ports).prepare({
      organizationId: params.organizationId, processId: ws.originProcess, draftId: draft.id, content: draft.content, contentHash,
      actorUserId: params.actorUserId, correlationId: params.correlationId,
    });
    if (!prepared) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${COMPOSED_TERM_SUBJECT_MISMATCH}: a minuta não foi composta por modelo.` });

    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Persistência indisponível — termo não adotado." });
    const title = `Termo Aditivo nº ${addendum.sequence} — ${ws.contractNumber}`;
    const result = await runTransactionWithDeadlockRetry({ label: "contract.aditivo.adoptComposedTerm", organizationId: params.organizationId, correlationId: params.correlationId }, () => db.transaction(async (tx) => {
      // Mesma primeira trava da formalização: adoção e formalização do mesmo contrato são serializadas.
      const locked = await lockContractWorkspaceForInstrument(ws.id, params.organizationId, tx);
      if (!locked) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
      const [now] = await tx.select({ status: contractAddendaTable.status }).from(contractAddendaTable)
        .where(and(eq(contractAddendaTable.id, addendum.id), eq(contractAddendaTable.contractId, ws.id), eq(contractAddendaTable.organizationId, params.organizationId)))
        .limit(1).for("update");
      if (!now) throw new TRPCError({ code: "NOT_FOUND", message: "Aditivo não encontrado neste contrato." });
      if (now.status === FORMALIZED) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${COMPOSED_TERM_FROZEN}: o aditivo ${addendum.sequence} foi formalizado durante a adoção; nada foi gravado.` });
      }
      const at = prepared.clock.now();
      const materialized = prepared.materializeForOfficialIssuance(at);
      const official = await generateOfficialDocument({
        organizationId: params.organizationId, businessDomain: "contratos", documentType: "aditivo", origin: ws.id, instrumentId: addendum.id,
        title, content: materialized.officialContent, author: String(params.actorUserId), status: "gerado", correlationId: params.correlationId,
        metadata: {
          instrumentId: addendum.id, instrumentKind: "aditivo", sequence: addendum.sequence, lineageScope: "instrument", contractNumber: ws.contractNumber,
          clauseOrigin: "modelo_institucional",
          composedFrom: {
            generatedDocumentId: draft.id, processId: draft.processId, contentHash, generationManifestId: generationManifestIdOf(materialized),
            issuanceManifestId: materialized.issuanceManifest.id, templateIdentityId: m1.templateIdentityId, templateRevisionId: m1.templateRevisionId,
          },
          templateGenerationManifestId: generationManifestIdOf(materialized),
          templateIssuanceManifestId: materialized.issuanceManifest.id,
          templateManifestHash: materialized.issuanceManifest.manifestHash,
        },
      }, tx);
      await materialized.persist({ officialDocumentId: official.id, officialVersion: official.version }, tx);
      // Trilha de auditoria na MESMA transação da versão (como a formalização): sem evento, sem versão.
      await recordProcessEvent({
        organizationId: params.organizationId, processId: ws.id, eventType: "change", actor: timelineActor(params.actorUserId),
        summary: `Termo aditivo nº ${addendum.sequence}: versão ${official.version} adotada da minuta composta por modelo institucional (rascunho revisável; não é formalização).`,
        refId: official.id, correlationId: params.correlationId,
      }, tx as unknown as ProcurementExecutor);
      const out: AdoptComposedAddendumTermResult = {
        termDocument: { id: official.id, version: official.version, lineageId: official.lineageId }, generationManifestId: generationManifestIdOf(materialized),
        issuanceManifestId: materialized.issuanceManifest.id, replayed: false, resumed: false,
      };
      await saveIdempotencyResult(key, params.actorUserId, params.organizationId, out, tx);
      return out;
    }));
    return result;
  } catch (err) {
    await failIdempotencyKey(key, params.actorUserId, params.organizationId).catch(() => {});
    throw err;
  }
}
