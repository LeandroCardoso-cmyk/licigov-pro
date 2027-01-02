/**
 * Adapter REAL do `TemplateDraftPort` sobre o rascunho canônico (`generated_documents`) e sua mutação governada
 * (`applyDraftContentMutationTx`: lock, ledger append-only de edições, autoria preservada).
 *
 * Regras:
 *  - id determinístico por (organização, processo, tipo): repetir o comando não cria segundo rascunho;
 *  - NUNCA sobrescreve um rascunho existente com conteúdo diferente (a edição humana não é perdida): falha fechada;
 *    conteúdo idêntico ⇒ no-op (replay) — com OUTRO M1 (ex.: novo pin oficial; a referência institucional não carrega id/hash, então o
 *    texto pode não mudar) só o vínculo `tpl-m1:` é atualizado, com a MESMA trava de documento oficial da recomposição; a ÚNICA exceção é a RECOMPOSIÇÃO governada (`draft.replace`): hash esperado sob lock,
 *    sem documento aprovado/oficial, sem edição humana (ou `confirmReplace`), com o conteúdo anterior preservado no ledger;
 *  - só documentos de processo licitatório (dfd/etp/tr/edital); outros tipos ⇒ falha fechada (sem backing).
 */
import { createHash } from "crypto";
import { and, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { generatedDocumentEditsTable, generatedDocumentsTable } from "../../../../drizzle/schema";
import { getDb } from "../../../db/connection";
import { applyDraftContentMutationTx, recordProcessEvent, type ProcurementExecutor } from "../../../db/procurement";
import { TemplatePersistenceError } from "../../../db/institutionalTemplates";
import { toDbDatetime } from "../../../db/institutionalConsultations";
import { timelineDocumentName } from "../../../domain/processReview";
import { draftContentHash, type DocumentKind, type GeneratedDocument } from "../../../domain/generatedDocument";
import { classifyTemplateDraftHumanState, humanEditRefusalMessage, officialRegenerationBlock, officialRegenerationRefusalMessage } from "../../../domain/draftRegeneration";
import { getLatestOfficialPromotion, type PromotionExecutor } from "../../../db/officialDocumentPromotions";
import type { TemplateDraftPort } from "../ports";
import { confirmPreliminaryReferencesTx } from "../preliminaryReferenceService";

const KINDS: readonly string[] = ["dfd", "etp", "tr", "edital", "pesquisa_precos", "projeto_basico", "contrato", "aditivo", "apostilamento", "rescisao", "parecer_inicial", "instrucao_direta"];

/** HOM20-PERSIST-01 — token estável: minuta legada presente e a composição chegou sem o hash visto (CAS) para adotá-la. */
export const LEGACY_DRAFT_ADOPTION_REQUIRES_VIEWED_DRAFT = "LEGACY_DRAFT_ADOPTION_REQUIRES_VIEWED_DRAFT";

function assertKind(documentType: string): DocumentKind {
  if (!KINDS.includes(documentType)) {
    throw new TemplatePersistenceError("INVALID_INPUT", `composição por modelo não tem rascunho canônico para o tipo ${documentType} (sem backing — falha fechada)`);
  }
  return documentType as DocumentKind;
}

/** Sem `subjectKey` a semente é EXATAMENTE a anterior (ids legados intactos); com ele, um rascunho por sujeito documental. */
export const templateDraftId = (organizationId: number, processId: string, kind: string, subjectKey?: string): string =>
  `gd${createHash("sha256").update(`tpl-draft:${organizationId}:${processId}:${kind}${subjectKey ? `:${subjectKey}` : ""}`).digest("hex").slice(0, 18)}`;

/** OPERATIONAL-CLOSURE-01 (Frente B) — marcador do sujeito documental no rascunho (`generated_documents.sources`; sem DDL). */
export const DRAFT_SUBJECT_MARK = "sujeito:";
export function draftSubjectKeyOf(sources: readonly string[]): string | undefined {
  return sources.find((x) => x.startsWith(DRAFT_SUBJECT_MARK))?.slice(DRAFT_SUBJECT_MARK.length);
}
/** Linhagem dos parâmetros confirmados do TR (mesmo marcador do TR gerado sem modelo; lido por `structuredParamsMarker`). */
const TR_PARAMS_MARK = "trparams:";
type MarkedDraft = Pick<Parameters<TemplateDraftPort["writeDraft"]>[0], "structuredParamsDigest">;
const trParamsMark = (d: MarkedDraft): string[] => (d.structuredParamsDigest ? [`${TR_PARAMS_MARK}${d.structuredParamsDigest}`] : []);
const sameTrParams = (sources: readonly string[], d: MarkedDraft): boolean =>
  d.structuredParamsDigest === undefined || (sources.find((x) => x.startsWith(TR_PARAMS_MARK))?.slice(TR_PARAMS_MARK.length) ?? null) === d.structuredParamsDigest;
/** O rascunho do sujeito pedido entre os do processo + tipo (sem sujeito ⇒ o rascunho sem marcador: o legado). */
function pickDraftOfSubject<R extends { sources: string | null }>(rows: readonly R[], subjectKey: string | undefined): R | undefined {
  return rows.find((r) => draftSubjectKeyOf(parseSources(r.sources)) === subjectKey);
}

export function createTemplateDraftAdapter(): TemplateDraftPort {
  return {
    // PROMPT 14.3.1 (Frente A) — ponto de consistência da referência preliminar, no MESMO `tx` da escrita da composição.
    confirmPreliminaryReferences: (organizationId, subjectId, refs, executor) => confirmPreliminaryReferencesTx(executor, organizationId, subjectId, refs),
    async reserveDraftId(organizationId, subjectId, documentType, subjectKey) {
      const kind = assertKind(documentType);
      const db = await getDb();
      if (!db) throw new TemplatePersistenceError("DB_UNAVAILABLE", "banco indisponível");
      const rows = await db.select({ id: generatedDocumentsTable.id, sources: generatedDocumentsTable.sources }).from(generatedDocumentsTable).where(and(
        eq(generatedDocumentsTable.organizationId, organizationId), eq(generatedDocumentsTable.processId, subjectId), eq(generatedDocumentsTable.kind, kind)));
      return pickDraftOfSubject(rows, subjectKey)?.id ?? templateDraftId(organizationId, subjectId, kind, subjectKey);
    },

    async writeDraft(draft, executor) {
      const kind = assertKind(draft.documentType);
      const tx = executor as unknown as ProcurementExecutor;
      // Trava TODOS os rascunhos do processo + tipo (ordem determinística) e escolhe o do sujeito: nenhum rascunho de outro contrato é lido
      // como "o existente" nem sobrescrito.
      const rows = await tx.select().from(generatedDocumentsTable).where(and(
        eq(generatedDocumentsTable.organizationId, draft.organizationId), eq(generatedDocumentsTable.processId, draft.subjectId), eq(generatedDocumentsTable.kind, kind)))
        .orderBy(generatedDocumentsTable.id).for("update");
      const existing = pickDraftOfSubject(rows, draft.subjectKey);
      if (existing) {
        // M1 reproduzido já existente e rascunho JÁ vinculado a ele ⇒ replay puro (o conteúdo vigente — inclusive edição humana — fica intacto).
        // (parâmetro do TR que só o Edital usa não muda o texto nem o M1: a linhagem do TR ainda assim precisa acompanhá-lo.)
        if (draft.reuseExistingManifest && parseSources(existing.sources).includes(`tpl-m1:${draft.generationManifestId}`)) {
          return sameTrParams(parseSources(existing.sources), draft) ? false : relinkIdenticalDraft(tx, existing, draft, kind);
        }
        if (existing.id === draft.id && draftContentHash(existing.content ?? "") === draftContentHash(draft.content)) {
          return relinkIdenticalDraft(tx, existing, draft, kind);   // replay (mesmo M1) ou só o vínculo do M1 novo
        }
        if (!draft.replace) {
          // HOM20-PERSIST-01 — minuta de OUTRA origem (gerador legado): a adoção do modelo é uma NOVA versão governada, nunca descarte/reset.
          // Sem o hash que a pessoa viu (CAS) nada é gravado; a mensagem diz o que fazer (a tela envia o hash automaticamente).
          if (!parseSources(existing.sources).includes("origem:template")) {
            throw new TemplatePersistenceError("CONFLICT", `${LEGACY_DRAFT_ADOPTION_REQUIRES_VIEWED_DRAFT}: já existe rascunho para este processo e tipo com outro conteúdo, gerado sem modelo institucional; recarregue a minuta e componha novamente — a minuta anterior fica preservada no histórico e nada foi sobrescrito`);
          }
          throw new TemplatePersistenceError("CONFLICT", "já existe rascunho para este processo e tipo com outro conteúdo; descarte-o (reset governado) antes de compor por modelo — nada foi sobrescrito");
        }
        await recomposeExisting(tx, existing, draft, kind);
        return true;
      }
      const now = new Date().toISOString();
      const doc: GeneratedDocument = {
        id: draft.id, processId: draft.subjectId, organizationId: draft.organizationId, kind, title: draft.title, content: draft.content,
        status: "rascunho", sources: ["origem:template", `tpl-m1:${draft.generationManifestId}`, ...(draft.subjectKey ? [`${DRAFT_SUBJECT_MARK}${draft.subjectKey}`] : []), ...trParamsMark(draft)], modality: null, form: null, platform: null,
        legalJustification: "", judgmentCriterion: null, executionRegime: null, authorUserId: draft.actorUserId,
        lastSubstantiveActorUserId: draft.actorUserId, lastSubstantiveAt: now, correlationId: draft.correlationId, createdAt: now, updatedAt: now,
      };
      await applyDraftContentMutationTx(tx, {
        organizationId: draft.organizationId, processId: draft.subjectId, kind, actorUserId: draft.actorUserId, doc, operation: "template_compose",
        expectedState: { type: "absent" }, idempotencyKey: `tplc_${draft.generationManifestId}`.slice(0, 64), correlationId: draft.correlationId,
        ...(draft.subjectKey ? { targetById: true } : {}),
        reason: `Composição governada por modelo institucional (${draft.generationManifestId}).`, ledgerOnCreate: true,
      });
      return true;
    },
  };
}

/**
 * Texto IDÊNTICO ao do rascunho `origem:template` existente (já bloqueado FOR UPDATE). Mesmo M1 ⇒ replay puro. OUTRO M1 (fontes/pins
 * mudaram sem mudar o texto composto) ⇒ o conteúdo não muda: o vínculo `tpl-m1:` passa a apontar o M1 vigente, sem mudar autoria nem
 * último ator substantivo. NÃO é silencioso: `updatedAt`/`correlationId` mudam (a revisão confirmada antes deixa de valer — o revisor
 * revê a minuta, agora ligada a outras fontes/referências oficiais) e um evento de processo registra a troca, na MESMA transação.
 * Documento com versão OFICIAL emitida nunca é revinculado (mesma recusa da recomposição): sem isso, um novo M1 geraria uma versão
 * `gerado` depois da emissão.
 */
async function relinkIdenticalDraft(
  tx: ProcurementExecutor, existing: typeof generatedDocumentsTable.$inferSelect,
  draft: Parameters<TemplateDraftPort["writeDraft"]>[0], kind: DocumentKind,
): Promise<boolean> {
  const sources = parseSources(existing.sources);
  const link = `tpl-m1:${draft.generationManifestId}`;
  const sameLink = sources.includes(link);
  if (!sources.includes("origem:template") || (sameLink && sameTrParams(sources, draft))) return false;
  const block = officialRegenerationBlock(existing, await getLatestOfficialPromotion(draft.organizationId, draft.subjectId, kind, tx as unknown as PromotionExecutor));
  if (block && sameLink) return false;   // documento oficial: a repetição do mesmo pedido continua sem efeito (a linhagem emitida não muda)
  if (block) throw new TRPCError({ code: "PRECONDITION_FAILED", message: officialRegenerationRefusalMessage(kind as "etp" | "tr" | "edital", block) });
  const previous = sources.find((x) => x.startsWith("tpl-m1:"))?.slice("tpl-m1:".length) ?? "—";
  await tx.update(generatedDocumentsTable).set({
    sources: JSON.stringify([...sources.filter((x) => !x.startsWith("tpl-m1:") && !(draft.structuredParamsDigest !== undefined && x.startsWith(TR_PARAMS_MARK))), link, ...trParamsMark(draft)]),
    correlationId: draft.correlationId, updatedAt: toDbDatetime(new Date().toISOString()) ?? undefined,
  }).where(and(eq(generatedDocumentsTable.id, existing.id), eq(generatedDocumentsTable.organizationId, draft.organizationId)));
  await recordProcessEvent({
    organizationId: draft.organizationId, processId: draft.subjectId, eventType: "change", actor: String(draft.actorUserId),
    summary: sameLink ? `Minuta ${timelineDocumentName(kind)} mantida; passa a se apoiar nos parâmetros da contratação confirmados agora — revise antes de emitir.`
      : `Minuta ${timelineDocumentName(kind)} recomposta pelo modelo com texto idêntico; passa a se apoiar na composição vigente (${previous} → ${draft.generationManifestId}): fontes ou documentos oficiais referenciados mudaram — revise antes de emitir.`,
    // único POR REVINCULAÇÃO (X → Y → X → Y pode revincular ao MESMO M1 mais de uma vez); o retry da mesma transação converge.
    refId: existing.id, correlationId: draft.correlationId, idempotencyKey: `tpl-relink:${previous}>${draft.generationManifestId}@${String(existing.updatedAt)}`,
  }, tx);
  return true;
}

/** RECOMPOSIÇÃO governada do rascunho `origem:template` existente (já bloqueado FOR UPDATE pelo chamador). */
async function recomposeExisting(
  tx: ProcurementExecutor, existing: typeof generatedDocumentsTable.$inferSelect,
  draft: Parameters<TemplateDraftPort["writeDraft"]>[0], kind: DocumentKind,
): Promise<void> {
  const replace = draft.replace!;
  const sources = parseSources(existing.sources);
  // HOM20-PERSIST-01 — rascunho de OUTRA origem (gerador legado) ⇒ ADOÇÃO do modelo (nova versão; mesmas garantias abaixo). Rascunho JÁ composto
  // por modelo segue o gate de capability/R3 da composição: `legacyAdoption` (hash enviado só para adoção) não o recompõe — CONFLICT, nada sobrescrito.
  const adoption = !sources.includes("origem:template");
  if (!adoption && replace.legacyAdoption === true) {
    throw new TemplatePersistenceError("CONFLICT", "já existe rascunho para este processo e tipo com outro conteúdo; descarte-o (reset governado) antes de compor por modelo — nada foi sobrescrito");
  }
  const kindLabel = kind as "etp" | "tr" | "edital";
  // documento aprovado ou com versão OFICIAL emitida: nunca recomposto (novo ciclo de versão governado)
  const block = officialRegenerationBlock(existing, await getLatestOfficialPromotion(draft.organizationId, draft.subjectId, kind, tx as unknown as PromotionExecutor));
  if (block) throw new TRPCError({ code: "PRECONDITION_FAILED", message: officialRegenerationRefusalMessage(kindLabel, block) });
  const content = existing.content ?? "";
  if (draftContentHash(content) !== replace.expectedContentHash) {
    throw new TRPCError({ code: "CONFLICT", message: "O rascunho mudou desde o carregamento — recarregue e revise antes de recompor." });
  }
  const last = (await tx.select({
    id: generatedDocumentEditsTable.id, operation: generatedDocumentEditsTable.operation, actorUserId: generatedDocumentEditsTable.actorUserId,
    newContentHash: generatedDocumentEditsTable.newContentHash, createdAt: generatedDocumentEditsTable.createdAt,
  }).from(generatedDocumentEditsTable).where(and(
    eq(generatedDocumentEditsTable.organizationId, draft.organizationId), eq(generatedDocumentEditsTable.processId, draft.subjectId), eq(generatedDocumentEditsTable.kind, kind),
    // o ledger é do RASCUNHO (um por sujeito documental quando há vários do mesmo tipo no processo)
    eq(generatedDocumentEditsTable.generatedDocumentId, existing.id)))
    .orderBy(desc(generatedDocumentEditsTable.id)).limit(1))[0];
  const refusal = humanEditRefusalMessage(kindLabel, classifyTemplateDraftHumanState({ content, sources }, last ? { ...last, createdAt: String(last.createdAt) } : null), replace.confirmReplace);
  if (refusal) throw new TRPCError({ code: "CONFLICT", message: refusal });
  const now = new Date().toISOString();
  const doc: GeneratedDocument = {
    id: existing.id, processId: draft.subjectId, organizationId: draft.organizationId, kind, title: draft.title, content: draft.content,
    status: "rascunho", sources: ["origem:template", `tpl-m1:${draft.generationManifestId}`, ...sources.filter((x) => x.startsWith(DRAFT_SUBJECT_MARK)), ...trParamsMark(draft)],
    modality: (existing.modality ?? null) as GeneratedDocument["modality"], form: (existing.form ?? null) as GeneratedDocument["form"],
    platform: (existing.platform ?? null) as GeneratedDocument["platform"], legalJustification: existing.legalJustification ?? "",
    judgmentCriterion: existing.judgmentCriterion ?? null, executionRegime: existing.executionRegime ?? null,
    authorUserId: existing.authorUserId ?? null, lastSubstantiveActorUserId: draft.actorUserId, lastSubstantiveAt: now,
    correlationId: draft.correlationId, createdAt: String(existing.createdAt), updatedAt: now,
  };
  await applyDraftContentMutationTx(tx, {
    organizationId: draft.organizationId, processId: draft.subjectId, kind, actorUserId: draft.actorUserId, doc, operation: "template_compose",
    // A chave é única POR RECOMPOSIÇÃO (M1 + última linha do ledger do rascunho, lida sob lock): voltar ao MESMO M1 (X → Y → X → Y…) é uma
    // mutação nova e legítima e nunca colide; o retry do mesmo pedido converge antes daqui (rascunho já vinculado ⇒ no-op).
    expectedState: { type: "present", contentHash: replace.expectedContentHash }, idempotencyKey: `tplc_${draft.generationManifestId}_e${last?.id ?? 0}`.slice(0, 64),
    ...(draftSubjectKeyOf(sources) ? { targetById: true } : {}),
    correlationId: draft.correlationId, reason: adoption
      ? `Adoção do modelo institucional (${draft.generationManifestId}): nova versão composta pelo modelo; a minuta anterior (gerador legado) permanece no histórico.`
      : `Recomposição governada por modelo institucional (${draft.generationManifestId}); o conteúdo anterior permanece no histórico.`,
  });
  if (adoption) {
    // Rastreabilidade da TRANSIÇÃO de origem (legado → modelo), na MESMA transação; o retry da mesma composição converge (chave por M1 + ledger).
    await recordProcessEvent({
      organizationId: draft.organizationId, processId: draft.subjectId, eventType: "change", actor: String(draft.actorUserId),
      summary: `Minuta ${timelineDocumentName(kind)} passou a ser composta pelo modelo institucional (${draft.generationManifestId}); a minuta anterior, do gerador sem modelo, permanece no histórico — revise antes de emitir.`,
      refId: existing.id, correlationId: draft.correlationId, idempotencyKey: `tpl-adopt:${draft.generationManifestId}@e${last?.id ?? 0}`,
    }, tx);
  }
}

function parseSources(raw: string | null): string[] {
  try { const v = JSON.parse(raw ?? "[]"); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; }
}
