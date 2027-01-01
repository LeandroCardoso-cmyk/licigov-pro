/**
 * RC-5.1 (correção) — "Tirar Dúvidas" · Service (persistência institucional).
 *
 * Orquestra a consulta REUTILIZANDO integralmente a infraestrutura existente (RC-5.0) e PERSISTE
 * o resultado no banco (fonte de verdade), com estados explícitos, identidade de execução/replay e
 * observabilidade durável. Não cria IA/pipeline/engine. Multi-tenant, replay-safe, auditável.
 */

import { createHash } from "crypto";
import { buildOfficialKnowledgeCorpus, type OfficialCorpusBuildResult } from "./officialCorpus/officialCorpusBuilder";
import { readKnowledgeAudit, resolveConsultationKnowledge } from "./consultationKnowledgeService";
import { KNOWLEDGE_FICHAS, annualValuesNotice } from "../domain/consultationKnowledge/catalog";
import { executeCognitiveTask, type CognitiveExecution } from "./aiExecutionEngine";
import { CONSULTATION_COST_LIMITS_USD, LEGAL_ANALYSIS_MAX_OUTPUT_TOKENS } from "../config/ai";
import { usdToMicroUsd } from "../domain/aiCostCeiling";
import {
  CONSULTATION_COST_REFUSED, ConsultationAlreadyExecutedError, ConsultationCostRefusedError,
  type ConsultationCostGuard, type ConsultationCostLimits, type ConsultationCostRefusalReason, type CostConstraint, type CostReservationOutcome,
} from "../domain/consultationCostGuard";
import {
  COGNITIVE_BUDGET_EXCEEDED, COGNITIVE_COST_UNPROVABLE, budgetSummary, isCognitiveBudgetRefusal, openCognitiveBudget,
  type CognitiveBudgetRefusedError, type CognitiveCostBudget,
} from "./cognitiveCostBudget";
import { structuredLog } from "./observabilityService";
import type { ContextPackage } from "../domain/institutionalIntegration/contextPackage";
import {
  buildConsultationAnswer, sanitizeQuestion, normalizeQuestion, sanitizeErrorMessage,
  computeExecutionId, computeReplayId, CONSULTATION_DOMAIN_CODE,
  type InstitutionalConsultationAnswer, type ConsultationRecord, type ConsultationSource, type ListOpts,
} from "../domain/institutionalConsultation";
import { getConsultationRepository } from "./institutionalConsultationRepository";
import { declaresInsufficiency, findUnsupportedCitations, type AnswerDepth, type TurnPresentation, type TurnReferenceUse } from "../domain/assistantConversation";
import { getOrganizationInstitutionalProfile } from "../db/organizations";

/** Corpus oficial memoizado (build determinístico único por processo — não é RAG/cache paralelo). */
let _corpus: OfficialCorpusBuildResult | null = null;
export function getOfficialCorpus(): OfficialCorpusBuildResult {
  if (!_corpus) _corpus = buildOfficialKnowledgeCorpus({ correlationId: "consultation-corpus" });
  return _corpus;
}
export function __setOfficialCorpusForTests(corpus: OfficialCorpusBuildResult | null): void { _corpus = corpus; }

/**
 * Perfil institucional do tenant (UF/município) resolvido a partir da ORGANIZAÇÃO REAL — não mais de
 * um fixture de tenant. A resolução do corpus municipal passa a ocorrer por CONTEXTO INSTITUCIONAL:
 * Tenant → Organization → Município → Jurisdição → Corpus Municipal. O município só é considerado
 * quando a esfera da organização é municipal. Degrada graciosamente sem banco (nulos → resolve apenas
 * federal/estadual). Injetável para testes (mesma disciplina do repository/corpus).
 */
export interface InstitutionalProfile { readonly state: string | null; readonly municipality: string | null; }
export type InstitutionalProfileResolver = (tenantId: number) => Promise<InstitutionalProfile>;

const defaultInstitutionalProfileResolver: InstitutionalProfileResolver = async (tenantId) => {
  // Contexto OPCIONAL: leitura estreita e tolerante a falhas — se a organização não puder ser
  // carregada, degrada para federal/estadual (a consulta jamais falha por causa do perfil).
  const org = await getOrganizationInstitutionalProfile(tenantId);
  if (!org) return { state: null, municipality: null };
  return {
    state: org.uf ?? null,
    municipality: org.esfera === "municipal" ? (org.municipio ?? null) : null,
  };
};
let _profileResolver: InstitutionalProfileResolver = defaultInstitutionalProfileResolver;
export function setInstitutionalProfileResolverForTests(r: InstitutionalProfileResolver | null): void {
  _profileResolver = r ?? defaultInstitutionalProfileResolver;
}

const TASK_TYPE = "LEGAL_ANALYSIS";
// Limites da consulta: mantêm a resposta OBJETIVA (≈1 página) e CONTROLAM CUSTO por chamada — evitam
// despejar chunks inteiros de manuais/leis e limitam a geração do modelo. As fontes completas seguem
// no corpus.
const CONSULTATION_MAX_PASSAGES_PER_DOC = 3;
const CONSULTATION_MAX_PASSAGE_CHARS = 700;
/** RAG-QUALITY-003 — teto de tokens de saída, configurável (ver `LEGAL_ANALYSIS_MAX_OUTPUT_TOKENS`
 *  em server/config/ai.ts). Custo por consulta não explode ao escalar mesmo com o valor maior. */
const CONSULTATION_MAX_OUTPUT_TOKENS = LEGAL_ANALYSIS_MAX_OUTPUT_TOKENS;
/** No máximo 1 retry quando a geração for cortada por MAX_TOKENS — nunca mais que isso (sem laço). A
 *  2ª tentativa reusa o MESMO ContextPackage/correlationId (a recuperação NUNCA é re-executada) e
 *  recebe um orçamento maior, para maximizar a chance de completar a resposta em vez de cortá-la. */
const MAX_TOKENS_RETRY_BUDGET_MULTIPLIER = 1.6;
const MAX_TOKENS_RETRY_BUDGET_CEILING = 6000;

// ── TIRA-DUVIDAS-COST-GUARD-01 — limite de custo ─────────────────────────────
const configuredCostLimits: ConsultationCostLimits = {
  messageMicroUsd: usdToMicroUsd(CONSULTATION_COST_LIMITS_USD.message), orgWindowMicroUsd: usdToMicroUsd(CONSULTATION_COST_LIMITS_USD.orgWindow),
};
let _costLimits: ConsultationCostLimits = configuredCostLimits;
export function setConsultationCostLimitsForTests(l: ConsultationCostLimits | null): void { _costLimits = l ?? configuredCostLimits; }

/** Permite conferir pelo log, sem consultar o banco, o limite em vigor e o débito de cada mensagem. Só números e identificadores. */
function logCost(operation: string, tenantId: number, correlationId: string, g: ConsultationCostGuard): void {
  // Falha do log não pode transformar em erro uma resposta já gravada.
  try { structuredLog({
    level: "info", service: "institutionalConsultation", operation, outcome: g.state, tenantId, correlationId, messageLimitMicroUsd: g.messageLimitMicroUsd,
    orgLimitMicroUsd: g.orgLimitMicroUsd, temporaryLimitMicroUsd: g.temporaryLimitMicroUsd ?? null, committedMicroUsd: g.committedMicroUsd, estimatedMicroUsd: g.estimatedMicroUsd,
  }); } catch { /* informativo */ }
}

interface MessageBudget { readonly guard: ConsultationCostGuard; readonly constraint: CostConstraint | null; readonly budget: CognitiveCostBudget }

/** Reserva durável no órgão + envelope da mensagem. Sem reserva gravada não há chamada: controle indisponível também recusa. */
async function openMessageBudget(params: { organizationId: number; executionId: string; correlationId: string }): Promise<MessageBudget> {
  const { organizationId, executionId, correlationId } = params;
  let outcome: CostReservationOutcome;
  try {
    outcome = await getConsultationRepository().reserveCost(organizationId, executionId, _costLimits, new Date());
  } catch (e) {
    structuredLog({ level: "error", service: "institutionalConsultation", operation: "consultation_cost_reserve_failed", outcome: "refused", tenantId: organizationId, correlationId, errorName: e instanceof Error ? e.name : "unknown" });
    throw new ConsultationCostRefusedError("unavailable");
  }
  if (outcome.status === "duplicate") throw new ConsultationAlreadyExecutedError();
  if (outcome.status === "refused") {
    structuredLog({ level: "warn", service: "institutionalConsultation", operation: "consultation_cost_refused", outcome: "refused", tenantId: organizationId, correlationId, reason: outcome.reason, orgLimitMicroUsd: _costLimits.orgWindowMicroUsd });
    throw new ConsultationCostRefusedError(outcome.reason);
  }
  logCost("consultation_cost_reserved", organizationId, correlationId, outcome.guard);
  const budget = openCognitiveBudget({ tenantId: organizationId, operation: "consultation_message", correlationId, limitUsd: outcome.guard.committedMicroUsd / 1_000_000 });
  return { guard: outcome.guard, constraint: outcome.constraint, budget };
}

/** Débito final: teto das tentativas iniciadas (nunca o valor estimado, que é só informativo). */
function settledGuard(m: MessageBudget): ConsultationCostGuard {
  const s = budgetSummary(m.budget);
  return { ...m.guard, state: "settled", committedMicroUsd: s.committedMicroUsd, estimatedMicroUsd: s.estimatedMicroUsd, executions: s.executions, refusals: s.refusals.map((r) => r.code) };
}

function refusalReason(err: CognitiveBudgetRefusedError, constraint: CostConstraint | null): ConsultationCostRefusalReason {
  if (err.code === COGNITIVE_COST_UNPROVABLE) return "unprovable";
  return err.code === COGNITIVE_BUDGET_EXCEEDED ? constraint ?? "message_limit" : "inconsistent";
}

function buildSources(tenantId: number, consultationId: string, pkg: ContextPackage, createdAt: string): ConsultationSource[] {
  const docById = new Map(pkg.documents.map(d => [d.documentId, d]));
  return pkg.retrievedPassages.map((p, i) => {
    const doc = docById.get(p.documentId);
    const cit = pkg.citations[i];
    const id = createHash("sha256").update(`icsrc:${tenantId}:${consultationId}:${i}`).digest("hex").slice(0, 32);
    return {
      id, tenantId, consultationId, documentId: p.documentId, documentVersion: doc?.version ?? cit?.version ?? "",
      documentTitle: doc?.title ?? "", documentType: doc?.bindingLevel ?? "", authority: doc?.authority ?? cit?.authority ?? "",
      jurisdiction: doc?.jurisdiction ?? cit?.jurisdiction ?? "", bindingLevel: doc?.bindingLevel ?? cit?.bindingLevel ?? "",
      citation: cit?.reference ?? "", passage: p.text, lineage: cit?.lineageId ?? "", sourceOrder: i, createdAt,
    };
  });
}

function knowledgeSummary(pkg: ContextPackage) {
  const k = readKnowledgeAudit(pkg);
  return k && { version: k.version, year: k.year, topics: k.topics, pinned: k.pinned, notices: k.notices.map((n) => n.code) };
}

function buildSnapshot(pkg: ContextPackage, presentation?: TurnPresentation, costGuard?: ConsultationCostGuard): string {
  return JSON.stringify({
    ...(costGuard ? { costGuard } : {}),
    ...(presentation ? { presentation } : {}),
    schemaVersion: pkg.contract, contextReplayHash: pkg.replayHash, createdAt: pkg.contextId,
    documents: pkg.documents.map(d => ({ documentId: d.documentId, version: d.version, authority: d.authority, jurisdiction: d.jurisdiction, bindingLevel: d.bindingLevel })),
    citations: pkg.citations.map(c => ({ reference: c.reference, lineageId: c.lineageId })),
    passages: pkg.retrievedPassages.map(p => ({ blockId: p.blockId, identifier: p.identifier, score: p.score })),
    // SOURCE-SCOPE-ROUTER-001 — auditoria durável da decisão de escopo (intenção, diploma, incluídas/descartadas, ampliação).
    sourceScope: (pkg.metadata as { sourceScope?: unknown }).sourceScope ?? null,
    // Versão da curadoria, temas e avisos que formaram esta resposta (a procedência vai na apresentação).
    knowledge: knowledgeSummary(pkg),
  });
}

/**
 * EXP-V21 (E) — turno de conversa contínua. O turno já foi RESERVADO (registro `pending` gravado com a pergunta) por
 * assistantConversationService; aqui só muda o que entra na execução. O motor, o grounding e a persistência são os mesmos.
 */
export interface ConsultationTurnContext {
  /** Registro reservado, com id próprio (idempotência de envio) e vínculo com a conversa. */
  readonly record: ConsultationRecord;
  /** Consulta usada na recuperação de fontes (follow-up herda o assunto das perguntas anteriores). */
  readonly retrievalQuery: string;
  readonly priorTurns: string | null;
  readonly priorTurnsUsed: number;
  readonly depth: AnswerDepth;
  readonly referenceMaterial: string | null;
  /** O material tem relação com a pergunta e pode sustentar uma resposta sem norma localizada. */
  readonly materialGrounds: boolean;
  /** A pessoa anexou documento: "o que diz este documento?" tem assunto, não pede esclarecimento. */
  readonly hasAttachment: boolean;
  /** Pergunta e contexto enviados à IA, com CPF, e-mail e telefone omitidos. */
  readonly promptQuestion: string;
  readonly references: readonly TurnReferenceUse[];
  /** Limitações já conhecidas antes da execução (ex.: anexo ilegível, processo indisponível). */
  readonly limitations: readonly string[];
}

export interface AnswerConsultationParams {
  turn?: ConsultationTurnContext;
  organizationId: number;
  userId: number;
  question: string;
  correlationId: string;
  userContext?: { state?: string | null; municipality?: string | null };
  now?: () => number;
  createdAt?: () => string;
  /** Momento que decide redação e valores em vigor. Replay usa o da original: mesmo contexto, mesmo depois da virada do ano. */
  knowledgeAskedAt?: string;
  /** Replay real de uma execução anterior (define replayOfExecutionId + replayId). */
  replayOfExecutionId?: string | null;
}

/** Valores em reais escritos pelo modelo que não vieram de ficha vigente: o texto da lei traz os de 2021 (atualização anual, art. 182). */
function quotesStaleStatutoryValue(a: InstitutionalConsultationAnswer, year: number): boolean {
  const current = a.passages.filter((p) => KNOWLEDGE_FICHAS.some((f) => `ficha:${f.id}` === p.documentId && (!f.validFrom || f.validFrom.startsWith(String(year))))).map((p) => p.text).join(" ");
  const quoted = a.answer.match(/R\$\s?\d[\d.,]*\d|\d[\d.,]*\s*(?:mil|milh(?:ão|ões))\s*(?:de\s+)?reais/gi) ?? [];
  return quoted.some((v) => !current.includes(v.replace(/R\$\s?/i, "R$ "))) && a.passages.some((p) => /R\$\s?\d/.test(p.text) && a.documents.some((d) => d.documentId === p.documentId && /14\.?133/.test(d.title)));
}

/** Consulta avulsa: valor de 2021 repetido na resposta também baixa o selo (o aviso já está nas limitações). */
function reviewValues(a: InstitutionalConsultationAnswer, year: number | null): InstitutionalConsultationAnswer {
  return year !== null && a.evidenceSufficiency === "fundamentada" && quotesStaleStatutoryValue(a, year) ? { ...a, evidenceSufficiency: "parcial" } : a;
}

/**
 * Conferência determinística da resposta de um turno: citação que não está em nenhum material fornecido rebaixa o selo e vira
 * limitação visível. O texto do modelo não é reescrito em silêncio.
 */
function reviewTurnAnswer(a: InstitutionalConsultationAnswer, turn: ConsultationTurnContext, ctx: { isAmbiguous: boolean; engineContent: string; valuesYear: number | null }): InstitutionalConsultationAnswer {
  const limitations = [...turn.limitations, ...a.limitations];
  if (ctx.isAmbiguous) return { ...a, limitations: [...turn.limitations] };
  let evidenceSufficiency = a.evidenceSufficiency;
  const showsModelText = ctx.engineContent.trim().length > 0 && a.answer === ctx.engineContent.trim();
  if (showsModelText) {
    if (evidenceSufficiency === "insuficiente") evidenceSufficiency = "parcial"; // apoiada só no material da pessoa
    // Com material da pessoa e nenhuma norma citada no texto, a base é o material: o selo de base oficial afirmaria demais.
    const materialOnly = !!turn.referenceMaterial && !/\b(art(igo|s)?\b\.?|lei|decreto|lc|instru[cç][aã]o normativa|prejulgado|s[uú]mula|ac[oó]rd[aã]o)/i.test(a.answer);
    if (materialOnly) {
      evidenceSufficiency = "parcial";
      if (a.evidenceSufficiency !== "insuficiente") limitations.push("A resposta se apoia no material que você indicou e não cita norma do acervo.");
    }
    // Ressalvas que mudam o uso da resposta saem juntas em primeiro lugar: a tela mostra a primeira limitação aberta.
    const notices: string[] = [];
    const unsupported = findUnsupportedCitations(a.answer, [
      ...a.citations.map((c) => c.reference), turn.referenceMaterial ?? "",
    ], a.documents.map((d) => ({ title: d.title, text: a.passages.filter((p) => p.documentId === d.documentId).map((p) => `${p.identifier}\n${p.text}`).join("\n") })));
    if (unsupported.length > 0) {
      evidenceSufficiency = "parcial";
      notices.push(`A resposta cita ${unsupported.join(", ")}, que não está entre os trechos consultados. Confira no texto oficial antes de usar.`);
    }
    if (declaresInsufficiency(a.answer)) evidenceSufficiency = "insuficiente";
    const valuesNote = ctx.valuesYear === null ? null : annualValuesNotice(ctx.valuesYear);
    if (valuesNote && ctx.valuesYear !== null && quotesStaleStatutoryValue(a, ctx.valuesYear)) {
      if (evidenceSufficiency === "fundamentada") evidenceSufficiency = "parcial";
      if (!limitations.some((l) => l.includes(valuesNote))) notices.push(valuesNote);
    }
    if (notices.length > 0) limitations.unshift(notices.join(" "));
  }
  return { ...a, limitations, evidenceSufficiency };
}

const RETRY_REFUSED_NOTE = "A resposta foi interrompida pelo limite de tamanho e não foi completada, para respeitar o limite de uso de IA.";

/**
 * Responde uma consulta institucional e PERSISTE (pending → processing → completed/limited | failed).
 * Cada chamada é uma execução independente (executionId distinto por correlationId). Nunca marca
 * concluída sem persistir as fontes; em falha, registra `failed` com mensagem sanitizada.
 */
export async function answerConsultation(params: AnswerConsultationParams): Promise<InstitutionalConsultationAnswer> {
  const repo = getConsultationRepository();
  const turn = params.turn;
  const question = turn ? turn.record.question : sanitizeQuestion(params.question);
  if (question.length === 0) throw new Error("Pergunta vazia.");
  const normalizedQuestion = normalizeQuestion(params.question);
  const clock = params.now ?? (() => 0);
  const nowIso = params.createdAt ?? (() => new Date().toISOString());

  const executionId = turn ? turn.record.id : computeExecutionId(params.organizationId, params.correlationId);
  const replayOfExecutionId = params.replayOfExecutionId ?? null;
  const replayId = replayOfExecutionId ? computeReplayId(params.correlationId, replayOfExecutionId) : null;
  const createdAt = nowIso();

  // Estado inicial: pending → processing.
  const pending: ConsultationRecord = turn?.record ?? {
    id: executionId, tenantId: params.organizationId, userId: params.userId, question, normalizedQuestion,
    answer: "", status: "pending", limitationReason: "", contextPackageVersion: "", contextReplayHash: "",
    executionId, answerId: "", replayId, replayOfExecutionId, correlationId: params.correlationId,
    businessDomain: CONSULTATION_DOMAIN_CODE, taskType: TASK_TYPE, documentsCount: 0, passagesCount: 0,
    retrievalDurationMs: 0, executionDurationMs: 0, totalDurationMs: 0, contextSnapshot: null,
    errorCode: "", errorMessage: "", createdAt, startedAt: null, completedAt: null, failedAt: null, updatedAt: createdAt,
  };
  if (!turn) {
    // O id da consulta avulsa vem do correlationId, que o cliente pode repetir: repetir não pode gastar de novo nem apagar o débito.
    // A criação no banco é exclusiva e decide a corrida; esta leitura só evita chegar até ela.
    if (await repo.findByIdForTenant(params.organizationId, executionId)) throw new ConsultationAlreadyExecutedError();
    await repo.createConsultation(pending);
  }
  const startedAtIso = nowIso();
  await repo.markProcessing(params.organizationId, executionId, startedAtIso);

  const t0 = clock();
  let cost: MessageBudget | null = null;
  try {
    // Resolução por CONTEXTO INSTITUCIONAL REAL: quando o chamador não informa userContext, o
    // perfil (UF/município) é carregado da organização. Isso substitui a dependência do fixture de
    // tenant municipal — qualquer organização municipal resolve o próprio corpus pelo seu município.
    // O perfil é OPCIONAL: qualquer falha ao carregá-lo degrada para federal/estadual — nunca
    // derruba a consulta.
    let userContext = params.userContext ?? null;
    if (!userContext) {
      try { userContext = await _profileResolver(params.organizationId); }
      catch { userContext = { state: null, municipality: null }; }
    }
    // RC-5.0 — resolvido UMA única vez: a recuperação é determinística (mesmo query/contexto →
    // mesmo resultado) e NUNCA deve ser re-executada por um retry de geração (RAG-QUALITY-003) —
    // reexecutá-la duplicaria os eventos de observabilidade de recuperação sem necessidade.
    const contextPackage = resolveConsultationKnowledge(getOfficialCorpus(), {
      question, askedAt: params.knowledgeAskedAt ?? createdAt, dropOutsideDomain: !!turn && !turn.materialGrounds,
      tenantId: params.organizationId, businessDomain: CONSULTATION_DOMAIN_CODE, taskType: TASK_TYPE,
      query: turn?.retrievalQuery ?? question, correlationId: params.correlationId, userContext,
      maxPassagesPerDocument: CONSULTATION_MAX_PASSAGES_PER_DOC, maxPassageChars: CONSULTATION_MAX_PASSAGE_CHARS,
      // SOURCE-SCOPE-ROUTER-001 — roteamento determinístico de escopo ativo apenas no "Tirar Dúvidas".
      enableSourceScopeRouting: true,
    });

    // SOURCE-SCOPE-ROUTER-001 (lacuna 3) — pergunta ambígua: NÃO gerar resposta (sem retrieval
    // conclusivo, sem chamada ao provider). A resposta é a solicitação de esclarecimento montada por
    // buildConsultationAnswer a partir do escopo. Evita custo e qualquer alucinação sobre evidência vazia.
    const isAmbiguous = !turn?.hasAttachment && (contextPackage.metadata as { sourceScope?: { ambiguous?: boolean } }).sourceScope?.ambiguous === true;

    // Conversa: sem norma localizada E sem material da pessoa, a resposta seria descartada — não se paga por ela.
    const nothingToGround = !!turn && contextPackage.retrievedPassages.length === 0 && !turn.materialGrounds;
    const conversation = turn ? { priorTurns: turn.priorTurns, referenceMaterial: turn.referenceMaterial, depth: turn.depth } : undefined;
    const baseOutputTokens = turn?.depth === "detailed" ? Math.min(Math.round(CONSULTATION_MAX_OUTPUT_TOKENS * MAX_TOKENS_RETRY_BUDGET_MULTIPLIER), MAX_TOKENS_RETRY_BUDGET_CEILING) : CONSULTATION_MAX_OUTPUT_TOKENS;
    const aiCalled = !isAmbiguous && !nothingToGround;

    // A IA lê os mesmos avisos que a pessoa verá: sem isso, trataria como atual o valor escrito na lei em 2021.
    const sourceNotices = readKnowledgeAudit(contextPackage)?.notices ?? [];
    const aiQuestion = [(turn?.promptQuestion ?? question).replace(/\[\s*Avisos do sistema/gi, "[texto da pessoa"), ...(sourceNotices.length > 0 ? [`[Avisos do sistema sobre as fontes, a respeitar na resposta]\n${sourceNotices.map((n) => `- ${n.text}`).join("\n")}`] : [])].join("\n\n");
    let generationTruncated = false;
    let engineContent = "";
    let providerIsMock = false;
    let retryRefused = false;
    if (aiCalled) {
      cost = await openMessageBudget({ organizationId: params.organizationId, executionId, correlationId: params.correlationId });
      // RAG-QUALITY-003 — no máximo 1 retry quando a 1ª tentativa cortar por MAX_TOKENS. O
      // correlationId é o MESMO nas duas tentativas (rastreável no log [cognitive-observability]); não
      // é um replay (replayId/replayOfExecutionId são reservados a replay EXPLÍCITO pelo usuário) e não
      // cria/duplica nenhum registro de histórico — só a chamada ao provider é repetida.
      let execution: CognitiveExecution = await executeCognitiveTask({
        task: "LEGAL_ANALYSIS", tenantId: params.organizationId, userId: String(params.userId), query: aiQuestion,
        correlationId: params.correlationId, contextPackage, maxOutputTokens: baseOutputTokens, conversation,
        costBudget: cost.budget,
      });
      if (execution.context.outcome.finishReason === "max_tokens") {
        const retryBudget = Math.min(Math.round(baseOutputTokens * MAX_TOKENS_RETRY_BUDGET_MULTIPLIER), MAX_TOKENS_RETRY_BUDGET_CEILING);
        try {
          execution = await executeCognitiveTask({
            task: "LEGAL_ANALYSIS", tenantId: params.organizationId, userId: String(params.userId), query: aiQuestion,
            correlationId: params.correlationId, contextPackage, maxOutputTokens: retryBudget, conversation,
            costBudget: cost.budget, // MESMO envelope: a 2ª chamada só usa o que sobrou da 1ª
          });
        } catch (e) {
          if (!isCognitiveBudgetRefusal(e)) throw e;
          retryRefused = true; // a 1ª resposta já foi paga: entrega o que existe, com o aviso
        }
      }
      // RAG-QUALITY-002 — se o provider cortar a geração por limite de tokens, a resposta pode estar
      // incompleta — não pode ser classificada como "fundamentada" às cegas. (Tentativa FINAL.)
      generationTruncated = execution.context.outcome.finishReason === "max_tokens";
      engineContent = execution.response.content;
      // AI-015 — se a execução caiu no mock (só possível em dev/test com flag), a resposta não é oficial.
      providerIsMock = execution.context.outcome.provider === "mock";
    }
    const t1 = clock();
    const knowledge = readKnowledgeAudit(contextPackage);

    const built = buildConsultationAnswer({
      tenantId: params.organizationId, userId: params.userId, question, engineContent,
      contextPackage, executionId, replayId, replayOfExecutionId, createdAt, generationTruncated, providerIsMock,
      hasReferenceMaterial: !!turn?.materialGrounds,
    });
    const reviewed = turn ? reviewTurnAnswer(built, turn, { isAmbiguous, engineContent, valuesYear: knowledge?.year ?? null }) : reviewValues(built, knowledge?.year ?? null);
    const answer = retryRefused ? { ...reviewed, limitations: [RETRY_REFUSED_NOTE, ...reviewed.limitations] } : reviewed;
    const presentation: TurnPresentation | undefined = turn && {
      v: 1, kind: isAmbiguous ? "clarification" : "answer", evidenceSufficiency: isAmbiguous ? null : answer.evidenceSufficiency,
      limitations: answer.limitations, observations: answer.observations, depth: turn.depth, retrievalQuery: turn.retrievalQuery,
      priorTurnsUsed: turn.priorTurnsUsed, handoff: null, references: turn.references, aiCalled,
      ...(knowledge ? { sourceProvenance: knowledge.provenance } : {}),
    };
    const sources = buildSources(params.organizationId, executionId, contextPackage, createdAt);
    const t2 = clock();
    const completedAt = nowIso();

    const completed: ConsultationRecord = {
      ...pending, answer: answer.answer, status: answer.status, limitationReason: (answer.limitations[0] ?? "").slice(0, 500),
      contextPackageVersion: contextPackage.contract, contextReplayHash: contextPackage.replayHash, answerId: answer.answerId,
      documentsCount: answer.documents.length, passagesCount: answer.passages.length,
      retrievalDurationMs: Math.max(0, t1 - t0), executionDurationMs: Math.max(0, t2 - t1), totalDurationMs: Math.max(0, t2 - t0),
      contextSnapshot: buildSnapshot(contextPackage, presentation, cost ? settledGuard(cost) : undefined), startedAt: startedAtIso, completedAt, updatedAt: completedAt,
    };
    await repo.completeConsultation(completed, sources);
    if (cost) logCost("consultation_cost_settled", params.organizationId, params.correlationId, settledGuard(cost));
    return answer;
  } catch (caught) {
    if (caught instanceof ConsultationAlreadyExecutedError) throw caught; // o registro pertence à outra execução
    const e = isCognitiveBudgetRefusal(caught) ? new ConsultationCostRefusedError(refusalReason(caught, cost?.constraint ?? null)) : caught;
    if (cost) {
      // Falha ao liquidar mantém a reserva cheia debitada: o erro nunca libera saldo.
      await repo.settleCost(params.organizationId, executionId, settledGuard(cost)).then(() => logCost("consultation_cost_settled", params.organizationId, params.correlationId, settledGuard(cost!)), () => structuredLog({
        level: "warn", service: "institutionalConsultation", operation: "consultation_cost_settle_failed", outcome: "reserved_kept", tenantId: params.organizationId, correlationId: params.correlationId,
      }));
    }
    const failedAt = nowIso();
    await repo.failConsultation(params.organizationId, executionId, e instanceof ConsultationCostRefusedError ? CONSULTATION_COST_REFUSED : "EXECUTION_ERROR", sanitizeErrorMessage(e instanceof Error ? e.message : String(e)), failedAt);
    throw e;
  }
}

// ── Leituras (histórico durável via repository) ───────────────────────────────

export function getConsultationForTenant(tenantId: number, id: string) {
  return getConsultationRepository().findByIdForTenant(tenantId, id);
}
export function getConsultationSources(tenantId: number, consultationId: string) {
  return getConsultationRepository().getSourcesForTenant(tenantId, consultationId);
}
export function listTenantHistory(tenantId: number, opts?: ListOpts) {
  return getConsultationRepository().listByTenant(tenantId, opts);
}
export function listUserHistory(tenantId: number, userId: number, opts?: { limit?: number; offset?: number }) {
  return getConsultationRepository().listByUserForTenant(tenantId, userId, opts);
}
export function findReplayCandidate(tenantId: number, contextReplayHash: string) {
  return getConsultationRepository().findReplayCandidate(tenantId, contextReplayHash);
}

/**
 * Replay REAL de uma execução anterior: nova execução vinculada à original (replayOfExecutionId),
 * com replayId próprio, preservando o contexto/versões (o mesmo fluxo institucional é reexecutado).
 * Distinto de "nova execução" e de "reuso de resultado persistido".
 */
export async function replayConsultation(params: { organizationId: number; userId: number; originalExecutionId: string; correlationId: string }): Promise<InstitutionalConsultationAnswer> {
  const repo = getConsultationRepository();
  const original = await repo.findByIdForTenant(params.organizationId, params.originalExecutionId);
  if (!original) throw new Error("Execução original não encontrada para replay.");
  return answerConsultation({
    organizationId: params.organizationId, userId: params.userId, question: original.question,
    correlationId: params.correlationId, replayOfExecutionId: original.executionId, knowledgeAskedAt: original.createdAt,
  });
}
