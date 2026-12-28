/**
 * Análise assistida das exigências que as regras não resolvem, pelo motor de IA comum (orçamento, proveniência e telemetria dele).
 * Só roda quando a pessoa pede. O que volta passa pelo contrato do domínio e fica como sugestão até alguém conferir.
 */
import { createHash } from "crypto";
import { TRPCError } from "@trpc/server";
import { executeCognitiveTask } from "../aiExecutionEngine";
import { COGNITIVE_OPERATION_BUDGETS_USD, isCognitiveBudgetRefusal, openCognitiveBudget } from "../cognitiveCostBudget";
import { listProvenanceByCorrelation } from "../../db/cognitiveProvenance";
import { runWithIdempotency } from "../idempotencyService";
import { serviceLogger } from "../observabilityService";
import { appendRecords, database, loadPages, type Actor, type NewRecord, type Scope } from "../../db/bidJudgmentRepository";
import { canonicalDigest } from "../../domain/canonicalJson";
import { ASSISTED_PROMPT_VERSION, AssistedContractError, assistedResponseSchema, buildAssistedRequest, interpretAssisted, MAX_REQUIREMENTS_PER_CALL } from "../../domain/bidJudgment/assistedAnalysis";
import { requirementHash } from "../../domain/bidJudgment/requirementMatrix";
import { findingSchema, isReadable, type Finding } from "../../domain/bidJudgment/types";
import { assessedOf, assistableOf, basisOf, bidderOf, event, findingKey, loadCentral } from "./judgmentService";

const log = serviceLogger("JudgmentAssistedAnalysis");
/** Dúvidas que a comparação de texto pode ajudar a esclarecer. Qualquer outra dúvida mantém o resultado inconclusivo. */
const SEMANTIC_CHECKS = ["Semelhança do objeto", "Conteúdo"];

export interface AssistedOutcome { readonly asked: number; readonly suggested: number; readonly discarded: number; readonly remaining: number; readonly provider: string | null; readonly model: string | null }

/** Usuário reservado (nenhuma conta tem id 0): a chave do conteúdo vale para o órgão inteiro. */
const SHARED_BY_ORGANIZATION = 0;

type Invoke = (prompt: string) => Promise<string>;
export async function assistBidder(scope: Scope, p: { bidderKey: string; idempotencyKey: string; invoke?: Invoke }, actor: Actor): Promise<AssistedOutcome & { replayed: boolean }> {
  bidderOf(await loadCentral(scope), p.bidderKey);
  // A chave da pessoa é conferida antes de olhar o estado: repetir um pedido concluído devolve o mesmo resultado.
  const { result, replayed } = await runWithIdempotency<AssistedOutcome>({ key: p.idempotencyKey, userId: actor.userId, organizationId: scope.organizationId, operation: "judgment.assist", payloadHash: canonicalDigest({ v: ASSISTED_PROMPT_VERSION, ws: scope.workspaceId, b: p.bidderKey }) }, () => runAssist(scope, p, actor));
  return { ...result, replayed };
}

async function runAssist(scope: Scope, p: { bidderKey: string; idempotencyKey: string; invoke?: Invoke }, actor: Actor): Promise<AssistedOutcome> {
  const c = await loadCentral(scope);
  if (!c.matrix) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Monte a matriz de requisitos antes da análise assistida." });
  const { basis, docs } = await basisOf(c, p.bidderKey), eligible = assistableOf(assessedOf(c, p.bidderKey, basis), bidderOf(c, p.bidderKey));
  if (!eligible.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Nenhuma exigência deste licitante precisa de análise assistida." });
  const pages = (await loadPages(scope, docs)).filter((x) => isReadable(x.state)), request = buildAssistedRequest(eligible.map((a) => a.requirement), pages);
  if (!request.requirements.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Nenhuma página lida trata destas exigências: confira no documento original." });
  const inputDigest = canonicalDigest({ v: ASSISTED_PROMPT_VERSION, prompt: request.prompt, ws: scope.workspaceId, b: p.bidderKey, revisions: eligible.map((a) => a.findingRevision) });

  // Segunda chave, pelo conteúdo e comum ao órgão: dois cliques, ou duas pessoas ao mesmo tempo, não pagam duas chamadas para o mesmo pedido.
  return (await runWithIdempotency<AssistedOutcome>({ key: `jul-run:${inputDigest.slice(0, 48)}`, userId: SHARED_BY_ORGANIZATION, organizationId: scope.organizationId, operation: "judgment.assist.run", payloadHash: inputDigest }, async () => {
    let raw: string, provider: string | null = null, model: string | null = null;
    if (p.invoke) raw = await p.invoke(request.prompt);
    else {
      try {
        const execution = await executeCognitiveTask({
          task: "COMPLIANCE_CHECK", tenantId: scope.organizationId, userId: String(actor.userId), actorUserId: actor.userId, correlationId: actor.correlationId, businessDomain: "processo_licitatorio",
          processId: c.row.processId, stage: "JULGAMENTO", query: request.prompt, responseType: "text", maxOutputTokens: 4096, responseSchema: assistedResponseSchema(request.requirements.map((r) => r.key)),
          idempotencyKey: `jul:${createHash("sha256").update(p.idempotencyKey, "utf8").digest("base64url")}`,
          costBudget: openCognitiveBudget({ tenantId: scope.organizationId, operation: "document_authoring:julgamento", correlationId: actor.correlationId, limitUsd: COGNITIVE_OPERATION_BUDGETS_USD.document_authoring }),
        });
        raw = execution.response.content ?? ""; provider = execution.response.provider ?? null; model = execution.response.model ?? null;
      } catch (err) {
        if (isCognitiveBudgetRefusal(err)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Análise não iniciada: ${err.message}. Nenhuma chamada de IA foi feita.` });
        throw err;
      }
      if ((await listProvenanceByCorrelation(scope.organizationId, actor.correlationId)).length === 0) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Proveniência cognitiva obrigatória ausente: operação abortada." });
    }
    let interpreted: ReturnType<typeof interpretAssisted>;
    try { interpreted = interpretAssisted(raw, request); } catch (err) {
      if (!(err instanceof AssistedContractError)) throw err;
      log.warn("judgment_assisted_rejected_by_contract", { ...scope, correlationId: actor.correlationId });
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "A IA respondeu fora do formato esperado e a resposta foi descartada. Nada foi alterado." });
    }
    const records = interpreted.findings.map(({ requirementKey, finding }): NewRecord => {
      const a = eligible.find((x) => x.requirement.key === requirementKey)!, keep = a.finding.checks.filter((x) => !SEMANTIC_CHECKS.includes(x.label));
      const blocked = keep.some((x) => x.outcome === "duvida");
      const merged: Finding = {
        ...finding, result: blocked && finding.result === "conforme" ? "inconclusivo" : finding.result, checks: [...keep, ...finding.checks].slice(0, 40), evidences: [...finding.evidences, ...a.finding.evidences].slice(0, 20), origin: "ia", context: a.finding.context,
        basis: { matrixRevision: c.matrix!.revision, requirementHash: requirementHash(a.requirement), ...basis }, coverageComplete: a.finding.coverageComplete,
      };
      return { kind: "finding", entityKey: findingKey(p.bidderKey, requirementKey), expectedRevision: a.findingRevision, payload: findingSchema.parse(merged), origin: "ia" };
    });
    // Resposta sem nada aproveitável não fica guardada como resultado: a pessoa pode pedir de novo.
    if (!records.length) {
      await event(c, actor, `Análise assistida: nenhuma sugestão aproveitável, ${interpreted.discarded.length} descartada(s) pelo servidor.`);
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A IA não trouxe nenhuma sugestão aproveitável. Nada foi alterado; você pode tentar de novo ou conferir no documento." });
    }
    // Sugestões e registro na linha do tempo entram juntos ou não entram.
    await (await database()).transaction(async (tx) => {
      await appendRecords(scope, records, actor, tx);
      await event(c, actor, `Análise assistida: ${records.length} sugestão(ões) para conferência, ${interpreted.discarded.length} descartada(s) pelo servidor.`, tx);
    });
    log.info("judgment_assisted", { ...scope, correlationId: actor.correlationId, provider, model, asked: request.requirements.length, suggested: records.length, discarded: interpreted.discarded.map((d) => d.reason) });
    return { asked: request.requirements.length, suggested: records.length, discarded: interpreted.discarded.length, remaining: Math.max(0, eligible.length - Math.min(eligible.length, MAX_REQUIREMENTS_PER_CALL)), provider, model };
  })).result;
}
