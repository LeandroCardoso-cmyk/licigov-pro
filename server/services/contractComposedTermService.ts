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
import { and, asc, desc, eq } from "drizzle-orm";
import { createHash } from "crypto";
import {
  contractAddendaTable, directProcurementWorkspacesTable, generatedDocumentsTable, legalOpinionWorkspacesTable, officialDocumentsTable, organizations, procurementProcessesTable,
} from "../../drizzle/schema";
import { TemplatePersistenceError } from "../db/institutionalTemplates";
import { getDb } from "../db/connection";
import { getContractAddendumById, getContractWorkspace, lockContractWorkspaceForInstrument } from "../db/contractWorkspace";
import { getDraftById } from "../db/draftRevisions";
import { recordProcessEvent, type ProcurementExecutor } from "../db/procurement";
import { draftContentHash } from "../domain/generatedDocument";
import { computeLineageId } from "../domain/officialDocument";
import { timelineActor } from "../domain/timelineActor";
import { generateOfficialDocument } from "./documentEngineService";
import { checkIdempotency, failIdempotencyKey, saveIdempotencyResult } from "./idempotencyService";
import { draftSubjectKeyOf } from "./institutionalTemplates/adapters/draftAdapter";
import { getTemplateCompositionPorts } from "./institutionalTemplates/portsRegistry";
import { createTemplateIssuanceHook, inspectTemplateReview } from "./institutionalTemplates/templateCompositionService";
import { runTransactionWithDeadlockRetry } from "./transactionDeadlockRetry";

export const COMPOSED_TERM_NOT_FOUND = "COMPOSED_TERM_NOT_FOUND";
export const COMPOSED_TERM_SUBJECT_MISMATCH = "COMPOSED_TERM_SUBJECT_MISMATCH";
export const COMPOSED_TERM_STALE = "COMPOSED_TERM_STALE";
export const COMPOSED_TERM_FROZEN = "COMPOSED_TERM_FROZEN";
/**
 * CONTRACTUAL-READINESS-01 (Frente B) — a minuta EXATA (rascunho + hash) já foi adotada numa versão ANTERIOR do termo e a vigente veio de outra
 * minuta (X → Y → X). O registro de emissão (M2) é um só por composição + conteúdo exato e já pertence àquela versão: a mesma minuta não vira
 * uma segunda versão com outra proveniência. Recusa de domínio, nada gravado (antes: erro 500 por colisão do M2).
 */
export const COMPOSED_TERM_ALREADY_ADOPTED = "COMPOSED_TERM_ALREADY_ADOPTED";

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
/** Metadados da versão oficial (JSON nativo ou texto, conforme o driver). */
const parseMeta = (m: unknown): unknown => { if (typeof m !== "string") return m; try { return JSON.parse(m); } catch { return null; } };

export async function adoptComposedAddendumTerm(params: AdoptComposedAddendumTermParams): Promise<AdoptComposedAddendumTermResult> {
  if (!Number.isInteger(params.actorUserId) || params.actorUserId <= 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "A adoção do termo exige o usuário que a registra; nada foi gravado." });
  }
  const contentHash = params.contentHash.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(contentHash)) throw new TRPCError({ code: "BAD_REQUEST", message: "Hash do conteúdo inválido (sha256). Nada foi gravado." });
  const key = params.idempotencyKey.trim();
  const payloadHash = createHash("sha256").update(JSON.stringify({ op: OP, o: params.organizationId, c: params.contractId, a: params.addendumId, d: params.generatedDocumentId, h: contentHash })).digest("hex");

  // CONTRACTUAL-READINESS-01 (Frente C) — a idempotência vem ANTES das leituras: o retry legítimo (mesma chave e mesmo pedido, resposta
  // perdida) devolve o resultado original mesmo que a minuta tenha sido editada ou o aditivo formalizado depois — nunca outro erro nem outra
  // versão. A chave é do usuário + órgão + operação, com hash do pedido: outro pedido com a mesma chave ⇒ CONFLICT.
  const check = await checkIdempotency(key, params.actorUserId, params.organizationId, OP, payloadHash);
  if (check.status === "completed") {
    if (check.payloadMismatch) throw new TRPCError({ code: "CONFLICT", message: "Esta chave já registrou outra adoção de termo; nada foi gravado." });
    return { ...(typeof check.response === "string" ? JSON.parse(check.response) : check.response), replayed: true };
  }
  if (check.status === "processing") throw new TRPCError({ code: "CONFLICT", message: "Esta adoção já está em andamento — aguarde." });

  try {
    // Leituras e recusas ANTES de qualquer efeito (tenant-scoped: outro órgão ⇒ inexistente). Repetidas SOB TRAVA abaixo.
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

    const lineageId = computeLineageId({ tenantId: params.organizationId, businessDomain: "contratos", documentType: "aditivo", origin: ws.id, instrumentId: addendum.id });
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Persistência indisponível — termo não adotado." });
    const title = `Termo Aditivo nº ${addendum.sequence} — ${ws.contractNumber}`;
    const result = await runTransactionWithDeadlockRetry({ label: "contract.aditivo.adoptComposedTerm", organizationId: params.organizationId, correlationId: params.correlationId }, () => db.transaction(async (tx) => {
      // Mesma primeira trava da formalização: adoção e formalização do mesmo contrato são serializadas (e os registros governados do
      // contrato e do termo — que travam a MESMA linha — também).
      const locked = await lockContractWorkspaceForInstrument(ws.id, params.organizationId, tx);
      if (!locked) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
      const [now] = await tx.select({ status: contractAddendaTable.status }).from(contractAddendaTable)
        .where(and(eq(contractAddendaTable.id, addendum.id), eq(contractAddendaTable.contractId, ws.id), eq(contractAddendaTable.organizationId, params.organizationId)))
        .limit(1).for("update");
      if (!now) throw new TRPCError({ code: "NOT_FOUND", message: "Aditivo não encontrado neste contrato." });
      if (now.status === FORMALIZED) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${COMPOSED_TERM_FROZEN}: o aditivo ${addendum.sequence} foi formalizado durante a adoção; nada foi gravado.` });
      }
      // CONTRACTUAL-READINESS-01 (Frente C) — PONTO DE CONSISTÊNCIA: a minuta e as linhas-pai das fontes do M1 ficam travadas (FOR SHARE)
      // até o commit. Edição/recomposição concorrente da minuta e registros governados do processo, do parecer ou do órgão esperam o fim da
      // adoção — a revalidação abaixo vê exatamente o estado que o M2 registra.
      const [pinned] = await tx.select({ content: generatedDocumentsTable.content }).from(generatedDocumentsTable)
        .where(and(eq(generatedDocumentsTable.id, draft.id), eq(generatedDocumentsTable.organizationId, params.organizationId)))
        .limit(1).for("share");
      if (!pinned || draftContentHash(pinned.content ?? "") !== contentHash) {
        throw new TRPCError({ code: "CONFLICT", message: `${COMPOSED_TERM_STALE}: a minuta mudou durante a adoção (hash diferente). Recarregue e confira a versão exata; nada foi gravado.` });
      }
      await tx.select({ id: procurementProcessesTable.id }).from(procurementProcessesTable)
        .where(and(eq(procurementProcessesTable.id, ws.originProcess), eq(procurementProcessesTable.organizationId, params.organizationId))).for("share");
      // Mesma ordem do lock do ledger (processo licitatório, depois workspace da Contratação Direta): a origem pode ser qualquer um dos dois.
      await tx.select({ id: directProcurementWorkspacesTable.id }).from(directProcurementWorkspacesTable)
        .where(and(eq(directProcurementWorkspacesTable.id, ws.originProcess), eq(directProcurementWorkspacesTable.organizationId, params.organizationId))).for("share");
      if (m1.subjects?.legalOpinionId) {
        await tx.select({ id: legalOpinionWorkspacesTable.id }).from(legalOpinionWorkspacesTable)
          .where(and(eq(legalOpinionWorkspacesTable.id, m1.subjects.legalOpinionId), eq(legalOpinionWorkspacesTable.organizationId, params.organizationId))).for("share");
      }
      await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, params.organizationId)).for("share");

      // Retomada / readoção decididas SOB TRAVA (adoções concorrentes da mesma minuta convergem; nunca colidem no M2).
      const versions = await tx.select({ id: officialDocumentsTable.id, version: officialDocumentsTable.version, metadata: officialDocumentsTable.metadata })
        .from(officialDocumentsTable)
        .where(and(eq(officialDocumentsTable.lineageId, lineageId), eq(officialDocumentsTable.tenantId, params.organizationId)))
        .orderBy(asc(officialDocumentsTable.version)).for("share");
      const fromOf = (m: unknown) => (parseMeta(m) as { composedFrom?: { generatedDocumentId?: string; contentHash?: string; issuanceManifestId?: string; generationManifestId?: string } } | null)?.composedFrom;
      // Identidade da adoção = rascunho + hash + M1 (o M2 é único por M1 + conteúdo): a mesma minuta recomposta por OUTRO M1 é adoção nova legítima.
      const sameDraft = (m: unknown) => { const f = fromOf(m); return f?.generatedDocumentId === draft.id && f.contentHash === contentHash && f.generationManifestId === m1.id; };
      const latest = versions.at(-1);
      if (latest && sameDraft(latest.metadata)) {
        // Retomada natural: a versão vigente do termo JÁ é esta minuta exata ⇒ nenhuma versão nova (retry com outra chave, adoção concorrente).
        const out: AdoptComposedAddendumTermResult = {
          termDocument: { id: latest.id, version: latest.version, lineageId }, generationManifestId: m1.id,
          issuanceManifestId: fromOf(latest.metadata)?.issuanceManifestId ?? "", replayed: false, resumed: true,
        };
        await saveIdempotencyResult(key, params.actorUserId, params.organizationId, out, tx);
        return out;
      }
      const earlier = versions.find((v) => sameDraft(v.metadata));
      if (earlier) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${COMPOSED_TERM_ALREADY_ADOPTED}: esta minuta exata já foi adotada como versão ${earlier.version} do termo; a versão vigente (${latest!.version}) veio de outra minuta. A mesma minuta não gera nova versão — revise a minuta (o conteúdo muda) e adote a versão revisada. Nada foi gravado.` });
      }

      // Revalidação canônica STRICT (a MESMA da emissão), SOB as travas acima: bloqueio ⇒ nenhum efeito.
      const prepared = await createTemplateIssuanceHook(ports).prepare({
        organizationId: params.organizationId, processId: ws.originProcess, draftId: draft.id, content: pinned.content ?? "", contentHash,
        actorUserId: params.actorUserId, correlationId: params.correlationId,
      });
      if (!prepared) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${COMPOSED_TERM_SUBJECT_MISMATCH}: a minuta não foi composta por modelo.` });
      const at = prepared.clock.now();
      const materialized = prepared.materializeForOfficialIssuance(at);
      // A proveniência segue o M1 EFETIVAMENTE revalidado (o hook relê o M1 vinculado à minuta): divergência do lido antes ⇒ recusa.
      if (generationManifestIdOf(materialized) !== m1.id) {
        throw new TRPCError({ code: "CONFLICT", message: `${COMPOSED_TERM_STALE}: a composição da minuta mudou durante a adoção; recarregue e confira. Nada foi gravado.` });
      }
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
      await materialized.persist({ officialDocumentId: official.id, officialVersion: official.version }, tx).catch((err: unknown) => {
        // Rede de segurança (a checagem acima já recusa): M2 desta minuta exata já ligado a outra versão ⇒ recusa de domínio, nunca 500.
        if (err instanceof TemplatePersistenceError && (err.code === "ISSUANCE_MANIFEST_CONFLICT" || err.code === "MANIFEST_ID_CONFLICT")) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${COMPOSED_TERM_ALREADY_ADOPTED}: esta minuta exata já está registrada para outra versão do termo. Nada foi gravado.` });
        }
        throw err;
      });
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

// ─── CONTRACTUAL-READINESS-01 (Frente D) — leitura para o Contract Workspace ─────────────────────────────────────────────────────────

export interface AddendumComposedTermView {
  readonly addendum: { readonly id: string; readonly sequence: number; readonly status: string };
  readonly formalized: boolean;
  /** Minuta composta por modelo do PRÓPRIO aditivo (sujeito `contract:<id>:addendum:<id>`); `null` = ainda não composta. */
  readonly draft: {
    readonly id: string; readonly title: string; readonly contentHash: string; readonly updatedAt: string | null;
    readonly generationManifestId: string | null; readonly templateRevisionId: string | null;
  } | null;
  /**
   * Pendências da MESMA revalidação da emissão (sem detector paralelo): BLOCKED impede a adoção; marcadores e desvios são informativos para
   * elaboração/exportação. `null` = sem minuta composta.
   */
  readonly review: { readonly status: "PASSED" | "BLOCKED"; readonly issues: readonly { readonly code: string; readonly message: string }[]; readonly unresolvedMarkers: number } | null;
  /** Versão VIGENTE do termo (linhagem do instrumento) e de onde ela veio — a formalização recai sobre ELA e exige o parecer DELA. */
  readonly currentTerm: {
    readonly id: string; readonly version: number; readonly status: string;
    readonly composedFrom: { readonly generatedDocumentId: string; readonly contentHash: string; readonly issuanceManifestId: string | null } | null;
    /** A versão vigente é exatamente a minuta atual (mesmo rascunho + mesmo hash). */
    readonly adoptedFromCurrentDraft: boolean;
  } | null;
}

/**
 * CONTRACTUAL-READINESS-01 — minuta composta por modelo de UM termo (sujeito exato) e as pendências da MESMA revalidação da emissão.
 * Leitura sem efeitos; nunca falha por causa da revalidação (vira pendência BLOQUEANTE visível). `processId` = processo de origem do contrato.
 */
export async function composedDraftState(organizationId: number, processId: string, subjectKey: string, kind: "aditivo" | "apostilamento" | "contrato"): Promise<{
  draft: AddendumComposedTermView["draft"]; review: AddendumComposedTermView["review"];
}> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Persistência indisponível." });
  const candidates = await db.select({ id: generatedDocumentsTable.id, sources: generatedDocumentsTable.sources }).from(generatedDocumentsTable)
    .where(and(eq(generatedDocumentsTable.organizationId, organizationId), eq(generatedDocumentsTable.processId, processId), eq(generatedDocumentsTable.kind, kind)));
  const sourcesOf = (raw: unknown): string[] => { const v = parseMeta(raw); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; };
  const match = candidates.find((r) => draftSubjectKeyOf(sourcesOf(r.sources)) === subjectKey);
  const draftRow = match ? await getDraftById(organizationId, match.id) : null;
  if (!draftRow) return { draft: null, review: null };
  const ports = getTemplateCompositionPorts();
  // Leitura nunca falha por causa da revalidação (ex.: módulo de modelos desativado depois da composição): vira pendência BLOQUEANTE visível.
  const state = await inspectTemplateReview(ports, { organizationId, processId, draftId: draftRow.id, content: draftRow.content })
    .catch((e: unknown) => ({
      composedByTemplate: false as const, generationManifestId: undefined, templateRevisionId: undefined, unresolvedMarkers: { count: 0, slots: [], samples: [] },
      revalidation: { status: "BLOCKED" as const, issues: [{ code: "REVIEW_UNAVAILABLE", path: "", message: e instanceof Error ? e.message : "revalidação indisponível" }] },
    }));
  const [meta] = await db.select({ updatedAt: generatedDocumentsTable.updatedAt }).from(generatedDocumentsTable)
    .where(and(eq(generatedDocumentsTable.id, draftRow.id), eq(generatedDocumentsTable.organizationId, organizationId))).limit(1);
  return {
    draft: {
      id: draftRow.id, title: draftRow.title, contentHash: draftContentHash(draftRow.content), updatedAt: meta?.updatedAt ? String(meta.updatedAt) : null,
      generationManifestId: state.generationManifestId ?? null, templateRevisionId: state.templateRevisionId ?? null,
    },
    review: { status: state.composedByTemplate ? state.revalidation.status : "BLOCKED", issues: state.revalidation.issues.map((i) => ({ code: i.code, message: i.message })), unresolvedMarkers: state.unresolvedMarkers.count },
  };
}

/** Leitura tenant/contrato-scoped: contrato ou aditivo de outro órgão/contrato ⇒ NOT_FOUND (indistinguível de inexistente). Sem efeitos. */
export async function getAddendumComposedTerm(p: { organizationId: number; contractId: string; addendumId: string }): Promise<AddendumComposedTermView> {
  const ws = await getContractWorkspace(p.contractId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  const addendum = await getContractAddendumById(p.addendumId, ws.id, p.organizationId);
  if (!addendum) throw new TRPCError({ code: "NOT_FOUND", message: "Aditivo não encontrado neste contrato." });
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Persistência indisponível." });
  const { draft, review } = await composedDraftState(p.organizationId, ws.originProcess, `contract:${ws.id}:addendum:${addendum.id}`, "aditivo");
  const lineageId = computeLineageId({ tenantId: p.organizationId, businessDomain: "contratos", documentType: "aditivo", origin: ws.id, instrumentId: addendum.id });
  const [latest] = await db.select({ id: officialDocumentsTable.id, version: officialDocumentsTable.version, status: officialDocumentsTable.status, metadata: officialDocumentsTable.metadata })
    .from(officialDocumentsTable).where(and(eq(officialDocumentsTable.lineageId, lineageId), eq(officialDocumentsTable.tenantId, p.organizationId)))
    .orderBy(desc(officialDocumentsTable.version)).limit(1);
  const fromAll = latest ? (parseMeta(latest.metadata) as { composedFrom?: { generatedDocumentId?: string; contentHash?: string; issuanceManifestId?: string; generationManifestId?: string } } | null)?.composedFrom : undefined;
  const from = fromAll;
  const composedFrom = from?.generatedDocumentId && from.contentHash
    ? { generatedDocumentId: from.generatedDocumentId, contentHash: from.contentHash, issuanceManifestId: from.issuanceManifestId ?? null } : null;
  return {
    addendum: { id: addendum.id, sequence: addendum.sequence, status: addendum.status },
    formalized: addendum.status === FORMALIZED,
    draft, review,
    currentTerm: latest ? {
      id: latest.id, version: latest.version, status: latest.status, composedFrom,
      adoptedFromCurrentDraft: !!draft && composedFrom?.generatedDocumentId === draft.id && composedFrom.contentHash === draft.contentHash
        && (!draft.generationManifestId || fromAll?.generationManifestId === draft.generationManifestId),
    } : null,
  };
}
