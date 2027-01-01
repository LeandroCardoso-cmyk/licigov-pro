/**
 * CONTRACTUAL-OPERATIONAL-FINAL-01 — atos governados do ciclo de vida do contrato no Contract Workspace (ACT-D01..D13).
 *
 *  - Formalização/ativação (minuta → vigente) de contrato GERADO no sistema: versão EXATA da minuta (id + versão + hash), evidência da
 *    assinatura (externa — o sistema não assina), controle jurídico VINCULADO àquela versão (parecer favorável ou dispensa fundamentada).
 *  - Ingresso de contrato EXTERNO importado (minuta → vigente): instrumento externo identificado e controle jurídico DECLARADOS (nunca
 *    apresentados como verificados), sem fabricar atos retroativos. Contratos legados já entram vigentes pelo registro próprio (inalterado).
 *  - Divulgação no PNCP (art. 94) ou urgência (§ 1º): registro de ato externo; a eficácia é INDICADOR derivado, nunca presumida da assinatura.
 *  - Extinção por hipótese (arts. 137 a 139) e formalização do apostilamento (art. 136).
 * Mecanismo reutilizado: ledger `institutional_decisions` (append-only, CAS por revisão, idempotência por órgão, autoridade declarada ≠ quem
 * registra), trava da linha do contrato, CAS de status da máquina EXISTENTE (`compareAndSetContractWorkspaceStatus`), timeline na MESMA
 * transação. Sem migration, sem estado novo, sem IA, sem publicação ou assinatura reais.
 */
import { TRPCError } from "@trpc/server";
import { createHash } from "crypto";
import { and, eq } from "drizzle-orm";
import { contractWsApostillesTable } from "../../drizzle/schema";
import { getDb } from "../db/connection";
import { getContractApostilleById, getContractWorkspace, lockContractWorkspaceForInstrument, compareAndSetContractWorkspaceStatus } from "../db/contractWorkspace";
import { DecisionWriteRaceError, getCurrentDecision, getDecisionByIdempotencyKey, insertDecision, listDecisions, lockDecisionSubject } from "../db/institutionalDecisions";
import { getLatestByLineage } from "../db/officialDocuments";
import { recordProcessEvent, type ProcurementExecutor } from "../db/procurement";
import { getRequest as getInstitutionalRequest, listRequestsByReferenceDocument } from "../db/institutionalRequests";
import {
  APOSTILLE_BASIS, APOSTILLE_ECONOMIC_INPUT_REQUIRED, APOSTILLE_FORMALIZATION_EVIDENCE_REQUIRED, APOSTILLE_FORMALIZATION_SUBJECT, APOSTILLE_TERM_REQUIRED,
  APOSTILLE_TERM_STALE, CONTRACT_EXTINCTION_TERM_STALE, CONTRACT_ACTIVATION_EVIDENCE_REQUIRED, CONTRACT_ACTIVATION_FIELDS_REQUIRED, CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED,
  CONTRACT_ACTIVATION_NOT_FOUND, CONTRACT_ACTIVATION_ORIGIN_MISMATCH, CONTRACT_ACTIVATION_SUBJECT, CONTRACT_ACTIVATION_TERM_STALE,
  CONTRACT_EXTINCTION_EVIDENCE_REQUIRED, CONTRACT_EXTINCTION_SUBJECT, CONTRACT_PUBLICATION_EVIDENCE_REQUIRED, CONTRACT_PUBLICATION_SUBJECT,
  CONTRACT_BINDING_VERSION, CONTRACT_LEGAL_RECORD_SUBJECT, CONTRACT_OPINION_ORIGIN_DOMAIN, assessInternalOpinionBinding, EXTINCTION_HYPOTHESES, EXTINGUISHABLE, apostilleFormalizationSubjectId, contractTermBindingSource, decodeLifecycleEvidence,
  CONTRACT_TERM_FACTS_DIVERGED, contractTermDivergence, contractTermFacts, type TermFactDivergence,
  effectivenessIndicator, encodeLifecycleEvidence, missingActivationFields, publicationDeadlineHint, validateDeclaredLegalControl, validateExtinction,
  validatePublication, validateSignature, type EffectivenessIndicator, type InternalOpinionBinding, type Issue, type PublicationRecord,
} from "../domain/contractLifecycle";
import { CONTRACT_STATUS_TRANSITION_INVALID, canContractTransition, nextContractRevision, type ContractStatus } from "../domain/contractWorkspace";
import {
  DECISION_MESSAGES, DECISION_STALE_REVISION, planDecision, validateDecisionRequest, type DecisionRequest, type DecisionSubjectType,
  type InstitutionalDecision, type InstitutionalDecisionType,
} from "../domain/institutionalDecision";
import { assessExternalBinding } from "../domain/externalLegalOpinion";
import { brasiliaDateIso } from "../domain/brazilianDateTime";
import { computeLineageId } from "../domain/officialDocument";
import { documentReferenceSnapshot } from "../domain/documentReference";
import { timelineActor } from "../domain/timelineActor";
import { contractTerm, getContractExternalLegalOpinion } from "./externalLegalOpinionService";
import { readLegalOpinionForConsumer } from "./institutionalRequestService";
import { serviceLogger } from "./observabilityService";
import { assertContractOriginSource } from "./contractService";
import { rescheduleExpiration, closeExpiration } from "./operationRecordService";
import { validLocalDate } from "../domain/operationRecordSchedule";
import { runTransactionWithDeadlockRetry } from "./transactionDeadlockRetry";

const log = serviceLogger("contractLifecycle");
/** Hash do conteúdo da versão oficial (mesma regra dos pins de documento oficial: SHA-256 do conteúdo). */
const docHash = (d: { content: string }): string => createHash("sha256").update(d.content ?? "").digest("hex");
/** Data CIVIL de Brasília (nunca a data do instante UTC) — mecanismo único `brasiliaDateIso`. */
const todayLocalIso = (): string => brasiliaDateIso();
const issuesText = (issues: readonly Issue[]) => issues.slice(0, 6).map((i) => `${i.field}: ${i.message}`).join("; ");
const bad = (token: string, issues: readonly Issue[]) => new TRPCError({ code: "BAD_REQUEST", message: `${token}: ${issuesText(issues)}. Nada foi registrado.` });
const pre = (token: string, msg: string) => new TRPCError({ code: "PRECONDITION_FAILED", message: `${token}: ${msg} Nada foi registrado.` });

interface Actor { readonly organizationId: number; readonly actorUserId: number; readonly correlationId: string; readonly idempotencyKey: string }
function assertActor(a: Actor): void {
  if (!Number.isInteger(a.actorUserId) || a.actorUserId <= 0) throw new TRPCError({ code: "BAD_REQUEST", message: "O ato exige o usuário que o registra; nada foi registrado." });
  if (a.idempotencyKey.trim().length < 8) throw new TRPCError({ code: "BAD_REQUEST", message: "Chave de idempotência inválida." });
}

/** Replay verdadeiro ANTES de qualquer revalidação: a mesma chave devolve o mesmo ato (resposta perdida não vira erro de estado). */
async function replayOf(a: Actor, subjectType: DecisionSubjectType, subjectId: string): Promise<InstitutionalDecision | null> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Persistência indisponível — nada foi registrado." });
  const d = await getDecisionByIdempotencyKey(db as unknown as ProcurementExecutor, a.organizationId, a.idempotencyKey.trim());
  if (!d) return null;
  if (d.subjectType !== subjectType || d.subjectId !== subjectId) throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES.DECISION_IDEMPOTENCY_CONFLICT ?? "Chave já usada em outro ato." });
  return d;
}

/**
 * Grava UM ato no ledger dentro da transação do chamador (lock do assunto já feito pelo chamador ⇒ `lockDecisionSubject` aqui é a mesma trava).
 * Replay (mesma chave + mesmo pedido) ⇒ devolve o gravado; pedido diferente / revisão velha ⇒ CONFLICT.
 */
async function writeAct(tx: ProcurementExecutor, request: DecisionRequest): Promise<{ decision: InstitutionalDecision; replayed: boolean }> {
  const dv = validateDecisionRequest(request);
  if (!dv.ok) throw new TRPCError({ code: "BAD_REQUEST", message: `${DECISION_MESSAGES[dv.code] ?? dv.code} Nada foi registrado.` });
  if (!(await lockDecisionSubject(tx, request.organizationId, request.subjectType, request.subjectId))) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  const byKey = await getDecisionByIdempotencyKey(tx, request.organizationId, request.idempotencyKey.trim());
  const current = await getCurrentDecision(tx, request.organizationId, request.subjectType, request.subjectId, { locking: true });
  const plan = planDecision(request, { byIdempotencyKey: byKey, current });
  if (plan.kind === "conflict") throw new TRPCError({ code: "CONFLICT", message: `${DECISION_MESSAGES[plan.code] ?? plan.code} Nada foi registrado.` });
  if (plan.kind === "replay") return { decision: plan.decision, replayed: true };
  await insertDecision(tx, plan.decision);
  return { decision: plan.decision, replayed: false };
}

async function inTx<T>(label: string, a: Actor, fn: (tx: ProcurementExecutor) => Promise<T>): Promise<T> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Persistência indisponível — nada foi registrado." });
  try {
    return await runTransactionWithDeadlockRetry({ label, organizationId: a.organizationId, correlationId: a.correlationId },
      () => db.transaction(async (raw) => fn(raw as unknown as ProcurementExecutor)));
  } catch (err) {
    if (err instanceof DecisionWriteRaceError) throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES[DECISION_STALE_REVISION] });
    throw err;
  }
}

async function transitionUnderLock(tx: ProcurementExecutor, a: Actor, contractId: string, allowedFrom: readonly ContractStatus[], to: ContractStatus, seenUpdatedAt?: string): Promise<{ from: ContractStatus }> {
  const locked = await lockContractWorkspaceForInstrument(contractId, a.organizationId, tx as never);
  if (!locked) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  if (!allowedFrom.includes(locked.status) || !canContractTransition(locked.status, to)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `${CONTRACT_STATUS_TRANSITION_INVALID}: o contrato está em "${locked.status}"; esta transição não se aplica. Nada foi registrado.` });
  }
  // O que foi avaliado antes da trava (dados × minuta, campos obrigatórios) só vale se o contrato ainda é o mesmo.
  if (seenUpdatedAt !== undefined && locked.updatedAt !== seenUpdatedAt) {
    throw new TRPCError({ code: "CONFLICT", message: "CONTRACT_REVISION_CONFLICT: o contrato mudou durante o registro — recarregue e confira. Nada foi registrado." });
  }
  const ok = await compareAndSetContractWorkspaceStatus({ id: contractId, orgId: a.organizationId, fromStatus: locked.status, toStatus: to, updatedAt: nextContractRevision(locked.updatedAt), expectedUpdatedAt: locked.updatedAt }, tx as never);
  if (!ok) throw new TRPCError({ code: "CONFLICT", message: "O contrato mudou durante o registro — recarregue. Nada foi registrado." });
  return { from: locked.status };
}

/**
 * Cronologia: divulgação, apostila e extinção sucedem a assinatura. A data de referência é a da formalização/ingresso registrada no ledger;
 * contrato legado (sem ato de formalização no sistema) não tem data a comparar e nada é presumido.
 */
async function assertNotBeforeSignature(organizationId: number, contractId: string, token: string, field: string, date: string): Promise<void> {
  const signedOn = (await getCurrentDecision(null, organizationId, CONTRACT_ACTIVATION_SUBJECT, contractId))?.decidedAt.slice(0, 10);
  if (signedOn && date < signedOn) throw bad(token, [{ field, message: `data anterior à assinatura registrada do contrato (${signedOn})` }]);
}

// ─── controle jurídico da minuta do contrato (interno ou externo), vinculado à versão EXATA ───────────────────────────────

export interface LegalControlChoice { readonly legalOpinionRequestId?: string; readonly reservationsAddressed?: string }
interface LegalControlResult { readonly kind: "parecer_interno" | "parecer_externo" | "analise_dispensada"; readonly ref: string; readonly conclusion: string | null; readonly recordId: string; readonly responseId?: string }

/** Mesmas regras da formalização do aditivo (conclusão favorável ou ressalvas atendidas; dispensa só fundamentada; versão exata). */
async function assessContractLegalControl(organizationId: number, contractId: string, term: { id: string; version: number; contentHash: string }, c: LegalControlChoice): Promise<LegalControlResult> {
  const reservations = (c.reservationsAddressed ?? "").trim();
  const conclusionOk = (conclusion: string | null | undefined): string => {
    if (conclusion === "favoravel") return conclusion;
    if (conclusion === "com_ressalvas") {
      if (reservations.length < 10 || reservations.length > 1000) throw pre(CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED, "o parecer tem ressalvas — registre como foram atendidas (10 a 1000 caracteres).");
      return conclusion;
    }
    throw pre(CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED, `a conclusão do parecer é "${conclusion ?? "não informada"}"; a formalização exige parecer favorável (ou ressalvas atendidas).`);
  };
  if (c.legalOpinionRequestId) {
    const [request, opinion] = await Promise.all([
      getInstitutionalRequest(c.legalOpinionRequestId, organizationId), readLegalOpinionForConsumer(c.legalOpinionRequestId, organizationId, "contratos"),
    ]);
    if (!request || request.sourceDomain !== CONTRACT_OPINION_ORIGIN_DOMAIN || request.referenceProcessId !== contractId || !opinion.response) throw pre(CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED, "o parecer informado não é um parecer jurídico governado deste contrato.");
    // OPERATIONAL-STABILIZATION-01 — vínculo RECOMPUTADO: id + versão + hash do conteúdo da minuta vigente (snapshot da referência fixada pelo
    // servidor ao solicitar). Outra versão/conteúdo ⇒ obsoleto; sem o hash (pedido antigo ou documentos do cliente) ⇒ sem vínculo verificável.
    const binding = assessInternalOpinionBinding(opinion.documents, term, (id, v, src) => documentReferenceSnapshot(CONTRACT_OPINION_ORIGIN_DOMAIN, id, v, src));
    if (binding === "outra_versao") throw pre(CONTRACT_ACTIVATION_TERM_STALE, `o parecer examinou outra versão da minuta (vigente: v${term.version}). Solicite parecer sobre a versão vigente.`);
    if (binding !== "corresponde") throw pre(CONTRACT_ACTIVATION_TERM_STALE, `a solicitação de parecer não fixou a versão exata (versão e hash) da minuta vigente v${term.version}. Solicite parecer pelo contrato: o sistema vincula a versão vigente.`);
    return { kind: "parecer_interno", ref: `solicitação ${request.id}`, conclusion: conclusionOk(opinion.response.responseStatus), recordId: request.id, responseId: opinion.response.id };
  }
  const ext = (await getContractExternalLegalOpinion({ organizationId, contractId })).current;
  if (!ext) throw pre(CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED, "registre o parecer jurídico (interno ou externo) ou a dispensa fundamentada da análise sobre a versão vigente da minuta.");
  const same = assessExternalBinding(ext.view, "contratos", new Map([[CONTRACT_BINDING_VERSION, contractTermBindingSource(term.id, term.version)]]));
  if (same !== "corresponde") throw pre(CONTRACT_ACTIVATION_TERM_STALE, `o controle jurídico registrado (${ext.basisReference}) refere-se a outra versão da minuta. Registre-o sobre a versão vigente; o anterior fica no histórico.`);
  if (ext.outcome === "analise_dispensada") return { kind: "analise_dispensada", ref: ext.basisReference, conclusion: null, recordId: ext.id };
  return { kind: "parecer_externo", ref: ext.basisReference, conclusion: conclusionOk(ext.view.conclusion), recordId: ext.id };
}

// ─── ATIVAÇÃO ───────────────────────────────────────────────────────────────────────────────────────────────

export interface ActivateContractParams extends Actor {
  readonly contractId: string;
  readonly expectedUpdatedAt?: string;
  /** Autoridade que assinou pela Administração (declarada; nunca inferida do usuário que registra). */
  readonly authorityName: string;
  readonly authorityRole: string;
  readonly signature: unknown;
  readonly mode: "interno" | "externo";
  /** Interno: versão EXATA da minuta conferida (id + versão + hash). */
  readonly termPin?: { readonly documentId: string; readonly version: number; readonly contentHash: string };
  readonly legalControl?: LegalControlChoice;
  /** Externo: instrumento e controle jurídico DECLARADOS. */
  readonly externalInstrument?: { readonly documentReference: string; readonly source: string };
  readonly declaredLegalControl?: unknown;
  readonly notes?: string;
  /** Término de vigência (AAAA-MM-DD), opcional: quando informado, agenda vencimento e alertas 90/60/30/15/7d na própria formalização. */
  readonly endDate?: string;
  /** Os dados do contrato mudaram depois da minuta conferida: quem registra confirma que a versão assinada é mesmo esta (a divergência fica no ato). */
  readonly termDivergenceConfirmed?: boolean;
}

export async function activateContract(p: ActivateContractParams) {
  assertActor(p);
  const replay = await replayOf(p, CONTRACT_ACTIVATION_SUBJECT, p.contractId);
  if (replay) return { activation: replay, replayed: true };
  const ws = await getContractWorkspace(p.contractId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  if (ws.status !== "minuta") throw new TRPCError({ code: "BAD_REQUEST", message: `${CONTRACT_STATUS_TRANSITION_INVALID}: o contrato está em "${ws.status}"; só uma minuta é formalizada. Nada foi registrado.` });
  if (p.expectedUpdatedAt && p.expectedUpdatedAt !== ws.updatedAt) throw new TRPCError({ code: "CONFLICT", message: "CONTRACT_REVISION_CONFLICT: o contrato mudou desde que você o abriu — recarregue. Nada foi registrado." });
  const missing = missingActivationFields(ws);
  if (missing.length) throw pre(CONTRACT_ACTIVATION_FIELDS_REQUIRED, `complete no contrato: ${missing.join(", ")}.`);
  const today = todayLocalIso();
  const sig = validateSignature(p.signature, today);
  if (!sig.ok) throw bad(CONTRACT_ACTIVATION_EVIDENCE_REQUIRED, sig.issues);
  await assertContractOriginSource(ws);
  const external = ws.originType === "externo";
  if ((p.mode === "externo") !== external) {
    throw pre(CONTRACT_ACTIVATION_ORIGIN_MISMATCH, external ? "contrato importado de fora do sistema ingressa como EXTERNO (instrumento e controle jurídico declarados)." : "contrato gerado no sistema é formalizado sobre a versão exata da sua minuta (modo interno).");
  }

  const endDate = (p.endDate ?? "").trim() || null;
  if (endDate && (!validLocalDate(endDate) || endDate < sig.value.signedOn)) {
    throw bad(CONTRACT_ACTIVATION_EVIDENCE_REQUIRED, [{ field: "endDate", message: "término de vigência inválido (AAAA-MM-DD) ou anterior à assinatura" }]);
  }
  let payload: Record<string, unknown>;
  let outcome: "formalizado_interno" | "ingresso_externo";
  let term: { id: string; version: number } | null = null;
  let externalLegalRecordId: string | null = null;
  if (!external) {
    const t = await contractTerm(p.organizationId, ws.id);
    if (!t) throw pre(CONTRACT_ACTIVATION_EVIDENCE_REQUIRED, "gere a minuta do contrato: a formalização recai sobre uma versão exata dela.");
    const pin = p.termPin;
    if (!pin || pin.documentId !== t.id || pin.version !== t.version || pin.contentHash.toLowerCase() !== docHash(t)) {
      throw pre(CONTRACT_ACTIVATION_TERM_STALE, `a minuta conferida não é a versão vigente (v${t.version}). Recarregue e confira a versão exata.`);
    }
    const divergence = contractTermDivergence(t.metadata, contractTermFacts(ws));
    if (divergence.length && p.termDivergenceConfirmed !== true) {
      throw pre(CONTRACT_TERM_FACTS_DIVERGED, `os dados do contrato mudaram depois da minuta v${t.version} (${divergence.map((d) => d.field).join(", ")}). Gere ou adote nova versão da minuta, ou confirme que a versão assinada é esta.`);
    }
    const legal = await assessContractLegalControl(p.organizationId, ws.id, { id: t.id, version: t.version, contentHash: docHash(t) }, p.legalControl ?? {});
    term = { id: t.id, version: t.version };
    if (legal.kind !== "parecer_interno") externalLegalRecordId = String(legal.recordId);
    outcome = "formalizado_interno";
    payload = {
      origin: "interno", term: { documentId: t.id, version: t.version, contentHash: pin.contentHash.toLowerCase() }, signature: sig.value,
      legalControl: { ...legal, verification: legal.kind === "parecer_interno" ? "PARECER_GOVERNADO_NO_SISTEMA" : "REGISTRO_EXTERNO_DECLARADO" },
      provenance: { signature: "DECLARADA_PELO_REGISTRANTE", signatureVerifiedBySystem: false },
      ...(divergence.length ? { termDivergenceConfirmed: divergence } : {}),
    };
  } else {
    const inst = p.externalInstrument;
    const documentReference = (inst?.documentReference ?? "").trim(); const source = (inst?.source ?? "").trim();
    if (documentReference.length < 3 || documentReference.length > 300 || source.length < 3 || source.length > 300) {
      throw bad(CONTRACT_ACTIVATION_EVIDENCE_REQUIRED, [{ field: "externalInstrument", message: "identifique o instrumento externo e sua origem (3 a 300 caracteres)" }]);
    }
    const lc = validateDeclaredLegalControl(p.declaredLegalControl, today);
    if (!lc.ok) throw bad(CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED, lc.issues);
    // Auditoria COF-01 (P2-6): o controle jurídico é PRÉVIO à assinatura (art. 53) — data declarada posterior é inconsistente.
    if (lc.value.actDate > sig.value.signedOn) throw bad(CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED, [{ field: "declaredLegalControl.actDate", message: "o controle jurídico declarado é posterior à assinatura; o art. 53 exige controle prévio" }]);
    outcome = "ingresso_externo";
    payload = {
      origin: "externo", externalInstrument: { documentReference, source }, signature: sig.value, legalControl: lc.value,
      // ACT-D02/D05: tudo o que ocorreu antes do ingresso é DECLARADO (não verificado); nenhum ato retroativo é fabricado.
      provenance: { instrument: "DECLARADO", legalControl: "DECLARADO", dates: "DECLARADAS", verifiedBySystem: false },
    };
  }
  if (endDate) payload = { ...payload, endDate };
  const notes = (p.notes ?? "").trim();
  const request: DecisionRequest = {
    organizationId: p.organizationId, subjectType: CONTRACT_ACTIVATION_SUBJECT, subjectId: ws.id, decisionType: "contract_activation" satisfies InstitutionalDecisionType,
    outcome, decidedByName: p.authorityName.trim(), decidedByRole: p.authorityRole.trim(), decidedByUserId: null, decidedAt: sig.value.signedOn,
    basisReference: sig.value.signedInstrumentReference,
    reason: notes.length >= 10 ? notes : `${outcome === "formalizado_interno" ? "Formalização do contrato gerado no sistema" : "Ingresso de contrato externo"} ${ws.contractNumber} (registro de ato assinado fora do sistema).`,
    evidence: encodeLifecycleEvidence(payload), recordedByUserId: p.actorUserId, expectedRevision: 0, idempotencyKey: p.idempotencyKey.trim(), correlationId: p.correlationId,
  };
  const out = await inTx("contract.activate", p, async (tx) => {
    const { from } = await transitionUnderLock(tx, p, ws.id, ["minuta"], "vigente", ws.updatedAt);
    if (term) {
      const now = await getLatestByLineage(computeLineageId({ tenantId: p.organizationId, businessDomain: "contratos", documentType: "contrato", origin: ws.id }), p.organizationId, tx as never);
      if (!now || now.id !== term.id || now.version !== term.version) throw new TRPCError({ code: "CONFLICT", message: `${CONTRACT_ACTIVATION_TERM_STALE}: a minuta mudou durante a formalização — recarregue. Nada foi registrado.` });
    }
    // Auditoria COF-01 (P1-1): o registro jurídico avaliado fora da transação é RELIDO sob a trava do contrato (mesma trava do registro
    // jurídico do contrato); um novo registro concorrente (ex.: parecer desfavorável) torna a formalização obsoleta.
    if (externalLegalRecordId !== null) {
      const legalNow = await getCurrentDecision(tx, p.organizationId, CONTRACT_LEGAL_RECORD_SUBJECT, ws.id, { locking: true });
      if (!legalNow || String(legalNow.id) !== externalLegalRecordId) throw new TRPCError({ code: "CONFLICT", message: `${CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED}: o registro do controle jurídico mudou durante a formalização — recarregue e confira. Nada foi registrado.` });
    }
    const act = await writeAct(tx, request);
    // Vigência: o contrato formalizado/ingressado com término informado passa a ter vencimento e alertas (90/60/30/15/7d), atomicamente
    // com o ato — antes só o legado agendava. Sem término (apenas prazo textual) nada é inventado.
    if (endDate) {
      await rescheduleExpiration({
        organizationId: p.organizationId, kind: "contrato", referenceId: ws.id, title: `Contrato ${ws.contractNumber}`, expirationDate: endDate,
        actor: `user:${p.actorUserId}`, correlationId: p.correlationId, reason: outcome === "formalizado_interno" ? "contrato formalizado" : "contrato externo ingressado",
      }, tx as never);
    }
    await recordProcessEvent({
      organizationId: p.organizationId, processId: ws.id, eventType: "change", actor: timelineActor(p.actorUserId),
      summary: outcome === "formalizado_interno"
        ? `Contrato FORMALIZADO (${from} → vigente): minuta v${term!.version} assinada em ${sig.value.signedOn} (${sig.value.signedInstrumentReference}; assinatura externa declarada, não verificada pelo sistema); controle jurídico vinculado à versão. Eficácia: depende da divulgação no PNCP (art. 94).`
        : `Contrato EXTERNO ingressou (${from} → vigente): instrumento ${String((payload.externalInstrument as Record<string, string>).documentReference)}; assinatura, controle jurídico e datas DECLARADOS, não verificados. Nenhum ato anterior foi produzido pelo sistema.`,
      refId: act.decision.id, correlationId: p.correlationId,
    }, tx);
    return act;
  });
  log.info("contract_activation_committed", { organizationId: p.organizationId, contractId: ws.id, outcome, actorUserId: p.actorUserId, correlationId: p.correlationId });
  return { activation: out.decision, replayed: out.replayed };
}

// ─── DIVULGAÇÃO (art. 94) ───────────────────────────────────────────────────────────────────────────────────

export async function registerContractPublication(p: Actor & { contractId: string; publication: unknown; authorityName: string; authorityRole: string; expectedRevision: number }) {
  assertActor(p);
  const replay = await replayOf(p, CONTRACT_PUBLICATION_SUBJECT, p.contractId);
  if (replay) return { publication: replay, replayed: true };
  const ws = await getContractWorkspace(p.contractId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  // Contrato LEGADO (registrado em vigor na etapa atual, sem formalização no sistema — declarado, nunca retroativo) pode ter a divulgação declarada;
  // os demais exigem a formalização registrada antes.
  if (ws.originType !== "legado" && !(await getCurrentDecision(null, p.organizationId, CONTRACT_ACTIVATION_SUBJECT, ws.id))) throw pre(CONTRACT_ACTIVATION_NOT_FOUND, "registre a formalização do contrato antes da divulgação.");
  if (!EXTINGUISHABLE.includes(ws.status)) throw new TRPCError({ code: "BAD_REQUEST", message: `${CONTRACT_STATUS_TRANSITION_INVALID}: o contrato está em "${ws.status}". Nada foi registrado.` });
  const v = validatePublication(p.publication, todayLocalIso());
  if (!v.ok) throw bad(CONTRACT_PUBLICATION_EVIDENCE_REQUIRED, v.issues);
  const pub = v.value;
  if (pub.kind === "pncp") await assertNotBeforeSignature(p.organizationId, ws.id, CONTRACT_PUBLICATION_EVIDENCE_REQUIRED, "publishedOn", pub.publishedOn);
  const request: DecisionRequest = {
    organizationId: p.organizationId, subjectType: CONTRACT_PUBLICATION_SUBJECT, subjectId: ws.id, decisionType: "contract_publication",
    outcome: pub.kind === "pncp" ? "divulgacao_pncp_registrada" : "urgencia_art94_registrada",
    decidedByName: p.authorityName.trim(), decidedByRole: p.authorityRole.trim(), decidedByUserId: null,
    decidedAt: pub.kind === "pncp" ? pub.publishedOn : todayLocalIso(), basisReference: pub.kind === "pncp" ? pub.reference : "Art. 94, § 1º, da Lei nº 14.133/2021",
    reason: pub.kind === "pncp" ? `Divulgação do contrato ${ws.contractNumber} no PNCP registrada (declarada; não verificada no PNCP pelo sistema).` : pub.basis,
    evidence: encodeLifecycleEvidence({ publication: pub, verifiedBySystem: false }), recordedByUserId: p.actorUserId,
    expectedRevision: p.expectedRevision, idempotencyKey: p.idempotencyKey.trim(), correlationId: p.correlationId,
  };
  const out = await inTx("contract.publication", p, async (tx) => {
    // Auditoria COF-01 (P2-4): status relido sob a trava — divulgação concorrente com extinção não grava após o encerramento.
    const locked = await lockContractWorkspaceForInstrument(ws.id, p.organizationId, tx as never);
    if (!locked) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
    if (!EXTINGUISHABLE.includes(locked.status as ContractStatus)) throw new TRPCError({ code: "BAD_REQUEST", message: `${CONTRACT_STATUS_TRANSITION_INVALID}: o contrato está em "${locked.status}". Nada foi registrado.` });
    const act = await writeAct(tx, request);
    if (!act.replayed) {
      await recordProcessEvent({
        organizationId: p.organizationId, processId: ws.id, eventType: "change", actor: timelineActor(p.actorUserId),
        summary: pub.kind === "pncp" ? `Divulgação no PNCP registrada: ${pub.reference}, em ${pub.publishedOn} (ato externo declarado; o sistema não publica).`
          : "Urgência registrada (art. 94, § 1º): eficácia a partir da assinatura; a divulgação no PNCP continua devida.",
        refId: act.decision.id, correlationId: p.correlationId,
      }, tx);
    }
    return act;
  });
  return { publication: out.decision, replayed: out.replayed };
}

// ─── EXTINÇÃO (arts. 137 a 139) ───────────────────────────────────────────────────────────────────────────────

export async function extinguishContract(p: Actor & {
  contractId: string; extinction: unknown;
  /** INTEGRATION-FINAL-02 — OPCIONAL: pin EXATO do termo de extinção (versão vigente + hash) conferido por quem registra o ato. Sem termo, o ato segue (uma informação, um preenchimento). */
  termPin?: { documentId: string; version: number; contentHash: string };
}) {
  assertActor(p);
  const replay = await replayOf(p, CONTRACT_EXTINCTION_SUBJECT, p.contractId);
  if (replay) return { extinction: replay, replayed: true };
  const ws = await getContractWorkspace(p.contractId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  const v = validateExtinction(p.extinction, todayLocalIso());
  if (!v.ok) throw bad(CONTRACT_EXTINCTION_EVIDENCE_REQUIRED, v.issues);
  const e = v.value;
  const spec = EXTINCTION_HYPOTHESES[e.hypothesis];
  if (!EXTINGUISHABLE.includes(ws.status)) throw new TRPCError({ code: "BAD_REQUEST", message: `${CONTRACT_STATUS_TRANSITION_INVALID}: o contrato está em "${ws.status}"; a extinção só se registra sobre contrato formalizado e não encerrado. Nada foi registrado.` });
  await assertNotBeforeSignature(p.organizationId, ws.id, CONTRACT_EXTINCTION_EVIDENCE_REQUIRED, "effectiveOn", e.effectiveOn);
  // INTEGRATION-FINAL-02 — termo de extinção PINADO (opcional): o ato registra a versão EXATA conferida (id + versão + hash), recomputada aqui e
  // relida SOB TRAVA. Termo ausente ou já substituído ⇒ recusa de domínio, nada gravado (nunca "a versão mais recente").
  const extinctionLineage = computeLineageId({ tenantId: p.organizationId, businessDomain: "contratos", documentType: "rescisao", origin: ws.id });
  let extinctionTerm: { id: string; version: number } | null = null;
  if (p.termPin) {
    const t = await getLatestByLineage(extinctionLineage, p.organizationId);
    if (!t) throw pre(CONTRACT_EXTINCTION_TERM_STALE, "não há termo de extinção gerado para conferir; gere o termo ou registre o ato sem ele.");
    if (p.termPin.documentId !== t.id || p.termPin.version !== t.version || p.termPin.contentHash.toLowerCase() !== docHash(t)) {
      throw pre(CONTRACT_EXTINCTION_TERM_STALE, `o termo de extinção conferido não é a versão vigente (v${t.version}). Recarregue e confira a versão exata.`);
    }
    extinctionTerm = { id: t.id, version: t.version };
  }
  const request: DecisionRequest = {
    organizationId: p.organizationId, subjectType: CONTRACT_EXTINCTION_SUBJECT, subjectId: ws.id, decisionType: "contract_extinction", outcome: e.hypothesis,
    decidedByName: e.authorityName, decidedByRole: e.authorityRole, decidedByUserId: null, decidedAt: e.effectiveOn,
    basisReference: Object.values(e.references)[0] ?? spec.label, reason: e.reason,
    evidence: encodeLifecycleEvidence({
      hypothesis: e.hypothesis, label: spec.label, target: spec.target, references: e.references, effectiveOn: e.effectiveOn, verifiedBySystem: false,
      ...(p.termPin && extinctionTerm ? { term: { documentId: extinctionTerm.id, version: extinctionTerm.version, contentHash: p.termPin.contentHash.toLowerCase() } } : {}),
    }),
    recordedByUserId: p.actorUserId, expectedRevision: 0, idempotencyKey: p.idempotencyKey.trim(), correlationId: p.correlationId,
  };
  const out = await inTx("contract.extinguish", p, async (tx) => {
    const { from } = await transitionUnderLock(tx, p, ws.id, EXTINGUISHABLE, spec.target);
    if (extinctionTerm) {
      const now = await getLatestByLineage(extinctionLineage, p.organizationId, tx as never);
      if (!now || now.id !== extinctionTerm.id || now.version !== extinctionTerm.version) throw new TRPCError({ code: "CONFLICT", message: `${CONTRACT_EXTINCTION_TERM_STALE}: o termo de extinção mudou durante o registro — recarregue. Nada foi registrado.` });
    }
    const act = await writeAct(tx, request);
    // Contrato extinto não gera mais vencimento nem alertas (atomicamente com o ato).
    await closeExpiration({
      organizationId: p.organizationId, kind: "contrato", referenceId: ws.id, title: `Contrato ${ws.contractNumber}`,
      actor: `user:${p.actorUserId}`, correlationId: p.correlationId, reason: `extinção: ${spec.label}`,
    }, tx as never);
    await recordProcessEvent({
      organizationId: p.organizationId, processId: ws.id, eventType: "change", actor: timelineActor(p.actorUserId),
      summary: `Extinção registrada (${from} → ${spec.target}): ${spec.label}, com efeito em ${e.effectiveOn}; ato de ${e.authorityName} (${e.authorityRole}). Referências: ${Object.entries(e.references).map(([k, x]) => `${k}=${x}`).join("; ")}. Histórico, instrumentos e documentos preservados; o sistema não decide a extinção nem trata indenização ou pagamento.`,
      refId: act.decision.id, correlationId: p.correlationId,
    }, tx);
    return act;
  });
  return { extinction: out.decision, replayed: out.replayed };
}

// ─── FORMALIZAÇÃO DO APOSTILAMENTO (art. 136) ───────────────────────────────────────────────────────────────

export async function formalizeApostille(p: Actor & {
  contractId: string; apostilleId: string; signedOn: string; actReference: string; authorityName: string; authorityRole: string;
  termPin: { documentId: string; version: number; contentHash: string };
}) {
  assertActor(p);
  const subjectId = apostilleFormalizationSubjectId(p.contractId, p.apostilleId);
  const replay = await replayOf(p, APOSTILLE_FORMALIZATION_SUBJECT, subjectId);
  if (replay) return { formalization: replay, replayed: true };
  const ws = await getContractWorkspace(p.contractId, p.organizationId);
  const ap = ws ? await getContractApostilleById(p.apostilleId, ws.id, p.organizationId) : null;
  if (!ws || !ap) throw new TRPCError({ code: "NOT_FOUND", message: "Apostilamento não encontrado neste contrato." });
  const today = todayLocalIso();
  const issues: Issue[] = [];
  if (!validLocalDate(p.signedOn) || p.signedOn > today) issues.push({ field: "signedOn", message: "data do registro inválida ou futura" });
  const actReference = p.actReference.trim();
  if (actReference.length < 3 || actReference.length > 300) issues.push({ field: "actReference", message: "identifique o registro assinado (3 a 300 caracteres)" });
  if (issues.length) throw bad(APOSTILLE_FORMALIZATION_EVIDENCE_REQUIRED, issues);
  await assertNotBeforeSignature(p.organizationId, ws.id, APOSTILLE_FORMALIZATION_EVIDENCE_REQUIRED, "signedOn", p.signedOn);
  const basis = APOSTILLE_BASIS[ap.kind];
  if (!basis) throw pre(APOSTILLE_FORMALIZATION_EVIDENCE_REQUIRED, `o tipo "${ap.kind}" não é registrável por apostila neste fluxo; alteração contratual exige termo aditivo.`);
  // Insumo econômico indispensável do reajuste: o valor resultante registrado no apostilamento (o sistema não calcula índice nem valor).
  if (ap.kind === "reajuste" && !(Number(ap.newValue) > 0)) throw pre(APOSTILLE_ECONOMIC_INPUT_REQUIRED, "o reajuste não tem o valor resultante registrado (índice, data-base e memória de cálculo são do processo; nada é presumido).");
  const lineageId = computeLineageId({ tenantId: p.organizationId, businessDomain: "contratos", documentType: "apostilamento", origin: ws.id, instrumentId: ap.id });
  const term = await getLatestByLineage(lineageId, p.organizationId);
  if (!term) throw pre(APOSTILLE_TERM_REQUIRED, "gere o termo do apostilamento antes de formalizá-lo.");
  if (p.termPin.documentId !== term.id || p.termPin.version !== term.version || p.termPin.contentHash.toLowerCase() !== docHash(term)) {
    throw pre(APOSTILLE_TERM_STALE, `o termo conferido não é a versão vigente (v${term.version}). Recarregue e confira.`);
  }
  const request: DecisionRequest = {
    organizationId: p.organizationId, subjectType: APOSTILLE_FORMALIZATION_SUBJECT, subjectId, decisionType: "apostille_formalization", outcome: "formalizado",
    decidedByName: p.authorityName.trim(), decidedByRole: p.authorityRole.trim(), decidedByUserId: null, decidedAt: p.signedOn, basisReference: actReference,
    reason: `Formalização do apostilamento nº ${ap.sequence} (${ap.kind}) — ${basis}.`,
    evidence: encodeLifecycleEvidence({ apostille: { id: ap.id, sequence: ap.sequence, kind: ap.kind }, basis, term: { documentId: term.id, version: term.version, contentHash: p.termPin.contentHash.toLowerCase() }, verifiedBySystem: false }),
    recordedByUserId: p.actorUserId, expectedRevision: 0, idempotencyKey: p.idempotencyKey.trim(), correlationId: p.correlationId,
  };
  const out = await inTx("contract.apostille.formalize", p, async (tx) => {
    const locked = await lockContractWorkspaceForInstrument(ws.id, p.organizationId, tx as never);
    if (!locked) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
    // Auditoria COF-01 (P2-7): apostila só se formaliza sobre contrato formalizado e não extinto.
    if (!EXTINGUISHABLE.includes(locked.status as ContractStatus)) throw new TRPCError({ code: "BAD_REQUEST", message: `${CONTRACT_STATUS_TRANSITION_INVALID}: o contrato está em "${locked.status}"; o apostilamento só se formaliza sobre contrato vigente. Nada foi registrado.` });
    const now = await getLatestByLineage(lineageId, p.organizationId, tx as never);
    if (!now || now.id !== term.id || now.version !== term.version) throw new TRPCError({ code: "CONFLICT", message: `${APOSTILLE_TERM_STALE}: o termo mudou durante a formalização — recarregue. Nada foi registrado.` });
    const act = await writeAct(tx, request);
    if (!act.replayed) {
      await tx.update(contractWsApostillesTable).set({ documentReference: actReference.slice(0, 500) })
        .where(and(eq(contractWsApostillesTable.id, ap.id), eq(contractWsApostillesTable.contractId, ws.id), eq(contractWsApostillesTable.organizationId, p.organizationId)));
      await recordProcessEvent({
        organizationId: p.organizationId, processId: ws.id, eventType: "change", actor: timelineActor(p.actorUserId),
        summary: `Apostilamento nº ${ap.sequence} FORMALIZADO: termo v${term.version} registrado em ${p.signedOn} (${actReference}; ato de ${p.authorityName.trim()}). ${basis}. Instrumentos anteriores preservados.`,
        refId: act.decision.id, correlationId: p.correlationId,
      }, tx);
    }
    return act;
  });
  return { formalization: out.decision, replayed: out.replayed };
}

// ─── LEITURA ────────────────────────────────────────────────────────────────────────────────────────────────

export interface ContractLifecycleState {
  readonly contractId: string; readonly status: ContractStatus; readonly originType: string; readonly updatedAt: string;
  readonly mode: "interno" | "externo" | "legado";
  readonly term: { readonly documentId: string; readonly version: number; readonly contentHash: string } | null;
  readonly missingFields: readonly string[];
  /** Campos do contrato alterados depois da versão vigente da minuta (só enquanto em minuta). */
  readonly termDivergence: readonly TermFactDivergence[];
  readonly legalControl: { readonly current: { readonly id: string; readonly outcome: string; readonly reference: string; readonly correspondence: string } | null; readonly revision: number };
  readonly activation: { readonly id: string; readonly outcome: string; readonly signedOn: string; readonly reference: string; readonly authority: string; readonly payload: Record<string, unknown> | null } | null;
  readonly publication: { readonly id: string; readonly record: PublicationRecord | null; readonly revision: number } | null;
  readonly extinction: { readonly id: string; readonly hypothesis: string; readonly effectiveOn: string; readonly authority: string } | null;
  /** INTEGRATION-FINAL-02 — versão vigente do TERMO DE EXTINÇÃO (se houver) para o pin opcional do ato de extinção. */
  readonly extinctionTerm: { readonly documentId: string; readonly version: number; readonly contentHash: string } | null;
  readonly effectiveness: EffectivenessIndicator;
  readonly publicationDeadline: string;
  readonly apostilleFormalizations: readonly { readonly apostilleId: string; readonly decisionId: string; readonly signedOn: string; readonly reference: string }[];
  /** Versão EXATA do termo de cada apostilamento (pin da formalização pela tela) e se já foi formalizado. */
  readonly apostilleTerms: readonly { readonly apostilleId: string; readonly sequence: number; readonly kind: string; readonly term: { readonly documentId: string; readonly version: number; readonly contentHash: string } | null; readonly formalized: boolean }[];
  /**
   * OPERATIONAL-STABILIZATION-01 — pareceres INTERNOS pedidos para a minuta (seleção na formalização, sem digitar id): conclusão governada e
   * se o vínculo recomputado (id + versão + hash) corresponde à versão vigente. `eligible` = governado, vinculado e favorável/com ressalvas.
   */
  readonly internalOpinions: readonly { readonly requestId: string; readonly requestedAt: string; readonly status: string; readonly conclusion: string | null; readonly governed: boolean; readonly termVersion: number | null; readonly binding: InternalOpinionBinding; readonly eligible: boolean }[];
}

export async function getContractLifecycleState(p: { organizationId: number; contractId: string }): Promise<ContractLifecycleState> {
  const ws = await getContractWorkspace(p.contractId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  const extinctionTermDoc = await getLatestByLineage(computeLineageId({ tenantId: p.organizationId, businessDomain: "contratos", documentType: "rescisao", origin: ws.id }), p.organizationId);
  const [term, legal, activation, publication, extinction] = await Promise.all([
    contractTerm(p.organizationId, ws.id), getContractExternalLegalOpinion({ organizationId: p.organizationId, contractId: ws.id }),
    getCurrentDecision(null, p.organizationId, CONTRACT_ACTIVATION_SUBJECT, ws.id), getCurrentDecision(null, p.organizationId, CONTRACT_PUBLICATION_SUBJECT, ws.id),
    getCurrentDecision(null, p.organizationId, CONTRACT_EXTINCTION_SUBJECT, ws.id),
  ]);
  const pubPayload = publication ? decodeLifecycleEvidence(publication.evidence) : null;
  const pubRecord = (pubPayload?.publication ?? null) as PublicationRecord | null;
  const apostilleFormalizations: Array<ContractLifecycleState["apostilleFormalizations"][number]> = [];
  const apostilleTerms: Array<ContractLifecycleState["apostilleTerms"][number]> = [];
  const db = await getDb();
  if (db) {
    const aps = await db.select({ id: contractWsApostillesTable.id, sequence: contractWsApostillesTable.sequence, kind: contractWsApostillesTable.kind }).from(contractWsApostillesTable)
      .where(and(eq(contractWsApostillesTable.contractId, ws.id), eq(contractWsApostillesTable.organizationId, p.organizationId)));
    for (const a of aps) {
      const d = (await listDecisions(p.organizationId, APOSTILLE_FORMALIZATION_SUBJECT, apostilleFormalizationSubjectId(ws.id, a.id))).at(-1);
      if (d) apostilleFormalizations.push({ apostilleId: a.id, decisionId: d.id, signedOn: d.decidedAt, reference: d.basisReference });
      const t = await getLatestByLineage(computeLineageId({ tenantId: p.organizationId, businessDomain: "contratos", documentType: "apostilamento", origin: ws.id, instrumentId: a.id }), p.organizationId);
      apostilleTerms.push({ apostilleId: a.id, sequence: a.sequence, kind: a.kind, term: t ? { documentId: t.id, version: t.version, contentHash: docHash(t) } : null, formalized: !!d });
    }
  }
  return {
    contractId: ws.id, status: ws.status, originType: ws.originType, updatedAt: ws.updatedAt,
    mode: ws.originType === "externo" ? "externo" : ws.originType === "legado" ? "legado" : "interno",
    term: term ? { documentId: term.id, version: term.version, contentHash: docHash(term) } : null,
    missingFields: missingActivationFields(ws),
    termDivergence: term && ws.status === "minuta" ? contractTermDivergence(term.metadata, contractTermFacts(ws)) : [],
    legalControl: { current: legal.current ? { id: legal.current.id, outcome: legal.current.outcome, reference: legal.current.basisReference, correspondence: legal.current.correspondence } : null, revision: legal.currentRevision },
    activation: activation ? { id: activation.id, outcome: activation.outcome, signedOn: activation.decidedAt, reference: activation.basisReference, authority: `${activation.decidedByName} (${activation.decidedByRole})`, payload: decodeLifecycleEvidence(activation.evidence) } : null,
    publication: publication ? { id: publication.id, record: pubRecord, revision: publication.revision } : null,
    extinction: extinction ? { id: extinction.id, hypothesis: extinction.outcome, effectiveOn: extinction.decidedAt, authority: `${extinction.decidedByName} (${extinction.decidedByRole})` } : null,
    effectiveness: effectivenessIndicator({ status: ws.status, originType: ws.originType, activated: !!activation, publication: pubRecord }),
    publicationDeadline: publicationDeadlineHint(ws.originType),
    apostilleFormalizations, apostilleTerms,
    extinctionTerm: extinctionTermDoc ? { documentId: extinctionTermDoc.id, version: extinctionTermDoc.version, contentHash: docHash(extinctionTermDoc) } : null,
    internalOpinions: await listContractInternalOpinions(p.organizationId, ws.id, term ? { id: term.id, version: term.version, contentHash: docHash(term) } : null),
  };
}

/** Somente leitura, escopo do tenant e do contrato: as solicitações vinculadas à minuta (`referenceDocumentId` = contrato). */
async function listContractInternalOpinions(organizationId: number, contractId: string, term: { id: string; version: number; contentHash: string } | null): Promise<ContractLifecycleState["internalOpinions"]> {
  const requests = await listRequestsByReferenceDocument(organizationId, CONTRACT_OPINION_ORIGIN_DOMAIN, contractId, contractId);
  return Promise.all(requests.map(async (r) => {
    const opinion = await readLegalOpinionForConsumer(r.id, organizationId, CONTRACT_OPINION_ORIGIN_DOMAIN);
    const binding: InternalOpinionBinding = term ? assessInternalOpinionBinding(opinion.documents, term, (id, v, src) => documentReferenceSnapshot(CONTRACT_OPINION_ORIGIN_DOMAIN, id, v, src)) : "sem_vinculo";
    const conclusion = opinion.response?.responseStatus ?? null;
    return {
      requestId: r.id, requestedAt: r.createdAt, status: r.status, conclusion, governed: !!opinion.response, termVersion: opinion.documents[0]?.version ?? null, binding,
      eligible: !!opinion.response && binding === "corresponde" && (conclusion === "favoravel" || conclusion === "com_ressalvas"),
    };
  }));
}
