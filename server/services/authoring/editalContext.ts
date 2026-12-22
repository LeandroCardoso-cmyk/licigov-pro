/**
 * P0 EDITAL — CONTEXT BUILDER canônico do Edital.
 *
 * Coleta, de forma TENANT-SCOPED, o contexto institucional já existente no processo (DFD, ETP, TR,
 * itens aprovados, parâmetros do edital e metadados do processo) e o consolida num bloco de contexto
 * BOUNDED que alimenta a autoria estruturada do Edital pelo Kernel cognitivo. O servidor NÃO reintroduz
 * manualmente o que já existe estruturado no fluxo DFD → ETP → TR.
 *
 * Regras (Constituição do Produto + mandato P0):
 *   - NÃO inventar dado. Fonte ausente/indisponível → marcador EXPLÍCITO `[REVISAR: …]` (nunca alucinação).
 *   - Precedência de fonte: TR (peso elevado) → ETP → DFD → processo → parâmetros. Preferir conteúdo de
 *     documento em estado mais avançado (aprovado > em_revisão > rascunho) na sinalização de confiança.
 *   - Determinístico: mesmo conjunto de fontes ⇒ mesmo `sourcesDigest` (replay-safe + detecção de
 *     desatualização). Alterar DFD/ETP/TR/itens/parâmetros muda o digest.
 *   - Puro e testável: `buildEditalSourceContext` não faz IO; `resolveEditalSources` faz as leituras
 *     org-scoped e delega ao builder puro.
 */

import { createHash } from "crypto";
import { assessExecutionRegimeValue, assessJudgmentCriterion, disputeModeRestriction, executionRegimeState } from "@shared/editalParameterSemantics";
import { getProcess, listIntelligentItems } from "../../db/procurement";
import { fictitiousPriceBlocker } from "../priceGovernanceService";
import { authorityLabel, authorityMarker, resolveAuthoritativeUpstream, type AuthoritativeUpstream, type UpstreamAuthority } from "./upstreamAuthority";
import { sourceDigestMarkers, sourceHash, type SourceKey } from "../../domain/sourceDigests";
import { draftContentHash } from "../../domain/generatedDocument";
import { getLatestCatmatDecisionsForItems } from "../../db/catmatGovernance";
import { formatBRL, reaisToCents } from "../../domain/money";
import {
  AUTHORITATIVE_ITEMS_CONTRACT_VERSION, computeItemEstimates, renderAuthoritativeItemsBlock, formatQuantityOrReview,
  fictitiousQuotesReviewText,
  suspectedQuotesReviewText,
} from "../../domain/authoritativeItems";
import {
  confirmedCatalogFromDecision, resolveCanonicalDocumentItems, type CanonicalItemsState, type ContextItem,
} from "./authoringContext";
import { selectDocumentExcerpt, sha256Hex } from "../../domain/canonicalJson";
import { globalEstimateText } from "../../../shared/estimateLabel";

/**
 * Versão do contrato de montagem de contexto do Edital (compõe o digest/lineage).
 * 1.1 (P0 piloto): preço médio lido em REAIS (antes `/100` exibia R$ 25,50 como R$ 0,26), classificação só
 * quando CONFIRMADA por decisão humana, bloco autoritativo de itens compartilhado com o TR. Editais gerados
 * com 1.0 passam a aparecer como `source_changed` (o contexto deles continha o valor errado) — correto.
 * 1.2 (hardening P0): o digest representa o que o prompt CONSOME — número do processo, recorte efetivo de
 * cada documento (hash + cobertura, seleção por seções) e estado da fonte dos itens (antes: número do
 * processo fora do digest e hash do documento inteiro mesmo quando só 4.000 caracteres entravam).
 */
export const EDITAL_CONTEXT_VERSION = "edital-context/1.2";

/** Limite de caracteres por documento-base injetado no contexto (custo/tamanho previsíveis). */
const MAX_DOC_CHARS = 4000;
const MAX_ITEMS = 60;

/** Rascunho canônico de um documento-base (DFD/ETP/TR) já lido do generated_documents. */
export interface EditalUpstreamDoc {
  readonly present: boolean;
  readonly status: string | null;
  readonly contentHash: string | null;
  readonly content: string;
  /** R9 / SEM-039 — autoridade da fonte consumida (emitido > aprovado > rascunho); ausente em chamadores legados. */
  readonly authority?: UpstreamAuthority;
  readonly version?: number | null;
}

export interface EditalApprovedItem {
  readonly id: string;
  readonly description: string;
  readonly quantity: number;
  readonly unit: string;
  /** Preço médio em REAIS (DECIMAL(14,2) canônico) — NUNCA centavos. */
  readonly averagePrice: number;
  /** Sugestão automática (NÃO é decisão). */
  readonly suggestedCATMAT: string | null;
  /** Classificação CONFIRMADA (ledger catmat_decisions); ausente/null ⇒ "a revisar". */
  readonly confirmedCatalogCode?: string | null;
  /** Nº de cotações VÁLIDAS que compõem o preço médio. */
  readonly quoteCount?: number;
  /** M8 hardening — das cotações, quantas são de fonte fictícia (demonstrativas); ausente/0 ⇒ nenhuma. */
  readonly fictitiousQuoteCount?: number;
  /** M8 — cotações legadas possivelmente demonstrativas (só [REVISAR]). */
  readonly suspectedQuoteCount?: number;
  /** M8 — preço suspenso (`FICTITIOUS_SOURCE`): `averagePrice` já vem 0; renderizado ⇒ entra no digest via preço. */
  readonly priceBlockedReason?: string | null;
  /** current | source_changed | review_required (renderizado ⇒ entra no digest). */
  readonly sourceState?: string;
}

/** Entradas JÁ RESOLVIDAS (fetched) para o builder PURO. */
export interface EditalSourceInputs {
  readonly organizationId: number;
  readonly processId: string;
  readonly object: string;
  readonly modality: string;
  readonly form: string;
  readonly platform: string | null;
  readonly processObject: string | null;
  readonly processNumber: string | null;
  readonly currentStage: string | null;
  readonly dfd: EditalUpstreamDoc | null;
  readonly etp: EditalUpstreamDoc | null;
  readonly tr: EditalUpstreamDoc | null;
  readonly approvedItems: readonly EditalApprovedItem[];
  /** Parâmetros complementares do edital, quando existirem no espaço canônico (senão REVISAR). */
  readonly criterioJulgamento: string | null;
  readonly regimeContratacao: string | null;
  /**
   * Contexto Canônico — presente ⇔ o processo tem Itens da contratação. Os itens vêm da MESMA projeção do
   * ETP/TR (`canonicalDocumentItems`): quantidade = PREVISTA, preço = referência vinculada, ordem oficial.
   * `approvedItems` continua sendo lido apenas como evidência (nunca como necessidade).
   */
  readonly canonical?: { readonly items: readonly ContextItem[]; readonly state: CanonicalItemsState };
}

/** Estado de UMA fonte-base para lineage + detecção de desatualização. */
export interface EditalSourceVersion {
  readonly present: boolean;
  readonly status: string | null;
  readonly contentHash: string | null;
}

export interface EditalSourceContext {
  /** Bloco de contexto BOUNDED (markdown) injetado na query cognitiva. */
  readonly promptContext: string;
  /** Fontes efetivamente localizadas (para exibição/explicabilidade). */
  readonly usedSources: string[];
  /** Campos NÃO localizados (marcados como [REVISAR] no contexto). */
  readonly missing: string[];
  /** Digest determinístico das FONTES (upstream + parâmetros + itens) — replay + stale detection. */
  readonly sourcesDigest: string;
  /** Estado por fonte (DFD/ETP/TR) para lineage e detecção de mudança. */
  readonly sourceVersions: { dfd: EditalSourceVersion; etp: EditalSourceVersion; tr: EditalSourceVersion };
  /** Marcadores de lineage a persistir em `sources` do documento gerado. */
  readonly lineageMarkers: string[];
  /** Bloco AUTORITATIVO de itens/valores (servidor, determinístico) — anexado à minuta, nunca redigido pela IA. */
  readonly authoritativeBlock: string;
  /** "canonical_planned" = quantidade PREVISTA dos Itens da contratação; "legacy" = quantidade da cotação. */
  readonly quantitySource: "canonical_planned" | "legacy";
  readonly canonical: CanonicalItemsState | null;
  /** R6 / PR-13 (SEM-008) — itens aprovados só com quantidade da COTAÇÃO (sem Itens da contratação). */
  readonly legacyQuotedItemCount: number;
  /** R9 / SEM-029 — objeto digitado que DIVERGE de `process.object` (ignorado; mudar o objeto é ação explícita no processo). */
  readonly objectProposal: { current: string; proposed: string; source: "client_input" } | null;
  /** R9 / SEM-047 — hash POR FONTE (conteúdo integral da fonte autoritativa); gravado como `srcd:` na geração. */
  readonly sourceDigests: Partial<Record<SourceKey, string>>;
}

function short(hash: string | null): string {
  return hash ? hash.slice(0, 12) : "none";
}

/** Assinatura determinística e ORDENADA dos itens aprovados (independe da ordem de leitura). */
function itemsSignature(items: readonly EditalApprovedItem[]): Array<Record<string, unknown>> {
  return items
    .map((i) => ({
      id: i.id, d: i.description.trim(), q: i.quantity, u: i.unit.trim(), c: reaisToCents(i.averagePrice),
      cm: i.suggestedCATMAT ?? null, cc: i.confirmedCatalogCode ?? null, n: i.quoteCount ?? 0, ss: i.sourceState ?? "current",
      ...(i.fictitiousQuoteCount ? { fq: i.fictitiousQuoteCount } : {}),
      ...(i.suspectedQuoteCount ? { sus: i.suspectedQuoteCount } : {}),
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Builder PURO: consolida o contexto do Edital a partir de entradas já resolvidas. Sem IO, determinístico.
 * Fontes ausentes viram `[REVISAR: …]` — nunca conteúdo fabricado.
 */
export function buildEditalSourceContext(input: EditalSourceInputs): EditalSourceContext {
  const usedSources: string[] = [];
  const missing: string[] = [];
  const lines: string[] = [];

  // R9 / SEM-029 — o objeto AUTORITATIVO é `process.object`. O objeto digitado no navegador só é usado quando o processo
  // não tem objeto (legado); se diverge, é uma PROPOSTA ignorada (exposta em `objectProposal`), nunca 2ª autoridade.
  const objeto = input.processObject?.trim() || input.object?.trim() || "";
  const proposedObject = input.object?.trim() ?? "";
  const objectProposal = input.processObject?.trim() && proposedObject && proposedObject !== input.processObject.trim()
    ? { current: input.processObject.trim(), proposed: proposedObject, source: "client_input" as const } : null;
  lines.push("## Parâmetros do certame (definidos no fluxo do Edital)");
  lines.push(`- Objeto: ${objeto || "[REVISAR: objeto não informado]"}`);
  if (!objeto) missing.push("objeto");
  lines.push(`- Modalidade: ${input.modality}`);
  lines.push(`- Forma: ${input.form}`);
  lines.push(`- Plataforma: ${input.platform ?? "(não aplicável / presencial)"}`);
  if (input.processNumber) lines.push(`- Número do processo: ${input.processNumber}`);
  const jc = assessJudgmentCriterion(input.modality, input.criterioJulgamento);
  if (jc.kind === "valid") {
    lines.push(`- Critério de julgamento: ${input.criterioJulgamento!.trim()}`);
    // DOC-QUAL-01 — restrição LEGAL do modo de disputa decorrente do critério (art. 56, §§ 1º e 2º): regra da Lei, não decisão.
    const disputeRule = disputeModeRestriction(jc.canonical);
    if (disputeRule) lines.push(`- Modo de disputa — restrição legal: ${disputeRule}`);
  } else if (jc.kind !== "empty") {
    // PROMPT 14.1 — valor LEGADO preservado (não reescrito), mas não validado para a modalidade: decisão humana pendente.
    lines.push(`- Critério de julgamento registrado: ${input.criterioJulgamento!.trim()} — [REVISAR: critério ${jc.kind === "incompatible" ? "incompatível com a modalidade" : "fora da lista do art. 33 ou sem mapeamento para a modalidade"}; decisão necessária]`);
    missing.push("criterio_julgamento");
  } else {
    lines.push("- Critério de julgamento: [REVISAR: definir critério de julgamento conforme o objeto e a Lei 14.133/2021]");
    missing.push("criterio_julgamento");
  }
  // PROMPT 11 / GOV-006 — regime de execução (art. 46) ≠ forma de adjudicação. "Por item/lote/global" digitado no campo de regime é
  // apresentado à IA como o que é (forma de adjudicação/disputa); regime vazio NÃO é lacuna para fornecimento de bens.
  const regime = assessExecutionRegimeValue(input.regimeContratacao);
  if (regime.kind === "ok") {
    lines.push(`- Regime de execução (art. 46): ${input.regimeContratacao!.trim()}`);
  } else if (regime.kind === "adjudication_value") {
    lines.push(`- Forma de adjudicação/disputa informada: ${input.regimeContratacao!.trim()} (registrada no campo de regime — NÃO é regime de execução)`);
    lines.push("- Regime de execução (art. 46): não definido — aplica-se a obras e serviços; em fornecimento de bens não se aplica. Não escreva \"regime de execução por item\".");
  } else {
    // PROMPT 14 — estado pela natureza do objeto (sem contradição com a orientação do formulário): bens ⇒ NÃO SE APLICA
    // (nunca vira pendência); serviço/obra ⇒ aplicável e pendente; natureza não sustentada ⇒ aplicabilidade a confirmar.
    const state = executionRegimeState({ value: null, object: objeto });
    if (state === "not_applicable") {
      lines.push("- Regime de execução (art. 46): não se aplica — o objeto é fornecimento de bens. Não mencione regime de execução no Edital.");
    } else if (state === "pending") {
      lines.push("- Regime de execução (art. 46): [REVISAR: decisão necessária — regime de execução do serviço/obra]");
      missing.push("regime_execucao");
    } else {
      lines.push("- Regime de execução (art. 46): não definido — aplica-se a obras e serviços; em fornecimento de bens não se aplica (se o objeto for serviço, '[REVISAR: decisão necessária — regime de execução]').");
    }
  }
  lines.push("");

  const excerpts: Record<string, { h: string; cov: string; used: number; total: number } | null> = { dfd: null, etp: null, tr: null };
  const renderDoc = (label: string, key: "dfd" | "etp" | "tr", doc: EditalUpstreamDoc | null) => {
    if (doc?.present && doc.content.trim()) {
      usedSources.push(key);
      // Seleção por SEÇÕES com cobertura explícita (nunca afirma consumo integral quando não houve).
      const ex = selectDocumentExcerpt(doc.content, MAX_DOC_CHARS);
      excerpts[key] = { h: sha256Hex(ex.text), cov: ex.coverage, used: ex.usedChars, total: ex.totalChars };
      const cov = ex.coverage === "full" ? "cobertura: integral" : `cobertura: PARCIAL — ${ex.usedChars} de ${ex.totalChars} caracteres; todas as ${ex.sections.length} seção(ões) representadas`;
      lines.push(`## Base — ${label} (estado: ${doc.authority ? authorityLabel(doc) : (doc.status ?? "?")}; ${cov})`);
      lines.push(ex.text);
      lines.push("");
    } else {
      missing.push(key);
      lines.push(`## Base — ${label}`);
      lines.push(`[REVISAR: ${label} não localizado no processo — elaborar a seção correspondente sem inferir dados inexistentes]`);
      lines.push("");
    }
  };
  // Precedência de exibição: TR primeiro (peso elevado), depois ETP e DFD.
  renderDoc("Termo de Referência (TR)", "tr", input.tr);
  renderDoc("Estudo Técnico Preliminar (ETP)", "etp", input.etp);
  renderDoc("Documento de Formalização da Demanda (DFD)", "dfd", input.dfd);

  // Estimativa AUTORITATIVA (mesmo renderer do TR): centavos half-up; preço lido em REAIS (sem /100).
  // Modo canônico: MESMA projeção do ETP/TR (quantidade PREVISTA × referência vinculada; ordem oficial).
  const canonical = input.canonical ?? null;
  const estimate = canonical
    ? computeItemEstimates(canonical.items, { preserveOrder: true })
    : computeItemEstimates(input.approvedItems.map((i) => ({
      id: i.id, description: i.description, quantity: i.quantity, unit: i.unit,
      averagePriceCents: reaisToCents(i.averagePrice), quoteCount: i.quoteCount ?? 0, fictitiousQuoteCount: i.fictitiousQuoteCount,
      priceBlockedReason: i.priceBlockedReason ?? null, suspectedQuoteCount: i.suspectedQuoteCount,
      confirmedCatalogCode: i.confirmedCatalogCode ?? null, suggestedCatalogCode: i.suggestedCATMAT,
    })));
  const itemCount = canonical ? canonical.items.length : input.approvedItems.length;
  const stateOf = (id: string) => (canonical ? canonical.items.find((c) => c.id === id)?.sourceState : input.approvedItems.find((a) => a.id === id)?.sourceState);
  const lotOf = (id: string) => (canonical ? canonical.items.find((c) => c.id === id)?.lotCode ?? null : null);
  const items = estimate.rows.slice(0, MAX_ITEMS);
  if (items.length > 0) {
    usedSources.push("itens");
    lines.push(canonical
      ? `## Itens da contratação (${items.length}${itemCount > MAX_ITEMS ? `, exibindo ${MAX_ITEMS}` : ""}) — quantidade PREVISTA; referência, NÃO redigir valores`
      : `## Itens aprovados (${items.length}${input.approvedItems.length > MAX_ITEMS ? `, exibindo ${MAX_ITEMS}` : ""}) — referência, NÃO redigir valores`);
    for (const it of items) {
      const price = it.averagePriceCents > 0 ? ` · ${canonical ? "valor de referência" : "valor médio est."}: ${formatBRL(it.averagePriceCents)}` : "";
      // Sugestão automática NÃO é apresentada como código oficial.
      const catmat = it.confirmedCatalogCode ? ` · CATMAT/CATSER: ${it.confirmedCatalogCode}` : it.suggestedCatalogCode ? " · CATMAT/CATSER: a revisar (sugestão não confirmada)" : "";
      const changed = stateOf(it.id);
      const flag = changed && changed !== "current" ? " · [REVISAR: fonte da pesquisa alterada após a decisão]" : "";
      const lot = lotOf(it.id);
      const fict = (it.fictitiousQuoteCount ? ` · ${fictitiousQuotesReviewText(it.fictitiousQuoteCount)}` : "")
        + (it.suspectedQuoteCount ? ` · ${suspectedQuotesReviewText(it.suspectedQuoteCount)}` : "");
      lines.push(`- ${it.description || "[item sem descrição]"} — ${formatQuantityOrReview(it.quantity)} ${it.unit}${canonical ? " (quantidade prevista)" : ""}${lot ? ` · lote ${lot}` : ""}${price}${catmat}${flag}${fict}`);
    }
    // PROMPT 08 / D-5 — sem preço de referência o total é INDISPONÍVEL (texto M8), nunca "R$ 0,00".
    const globalLine = globalEstimateText(estimate);
    lines.push(`- ${globalLine.available ? globalLine.text : `Valor estimado global: [REVISAR: ${globalLine.text}]`}`);
    lines.push("");
  } else {
    missing.push("itens");
    lines.push("## Itens aprovados");
    lines.push("[REVISAR: nenhum item aprovado localizado — confira o Termo de Referência quanto a quantitativos e especificações]");
    lines.push("");
  }

  const sourcesDigest = createHash("sha256")
    .update(JSON.stringify({
      v: EDITAL_CONTEXT_VERSION,
      iv: AUTHORITATIVE_ITEMS_CONTRACT_VERSION,
      o: input.organizationId,
      p: input.processId,
      obj: objeto,
      pn: input.processNumber ?? null,
      m: input.modality,
      f: input.form,
      pl: input.platform ?? null,
      cj: input.criterioJulgamento ?? null,
      rc: input.regimeContratacao ?? null,
      // Recorte EFETIVAMENTE consumido de cada documento (hash + cobertura), não o documento inteiro.
      dfd: excerpts.dfd, etp: excerpts.etp, tr: excerpts.tr,
      items: canonical ? canonicalItemsSignature(canonical.items) : itemsSignature(input.approvedItems),
      // Chaves só no modo canônico ⇒ o digest dos processos legados permanece byte-idêntico.
      ...(canonical ? {
        qs: "canonical_planned",
        missingPlanned: canonical.state.missingPlannedQuantity.map((m) => m.id).sort(),
        unlinked: canonical.state.unlinkedApprovedItemCount,
      } : {}),
    }))
    .digest("hex");

  const sourceVersions = {
    dfd: { present: !!input.dfd?.present, status: input.dfd?.status ?? null, contentHash: input.dfd?.contentHash ?? null },
    etp: { present: !!input.etp?.present, status: input.etp?.status ?? null, contentHash: input.etp?.contentHash ?? null },
    tr: { present: !!input.tr?.present, status: input.tr?.status ?? null, contentHash: input.tr?.contentHash ?? null },
  };

  // R9 / SEM-047 — hash POR FONTE: conteúdo INTEGRAL da fonte autoritativa (não o recorte de 6000/4000 chars).
  const docHash = (d: EditalUpstreamDoc | null) => (d?.present && d.contentHash ? d.contentHash.slice(0, 12) : "ausente");
  const sourceDigests: Partial<Record<SourceKey, string>> = {
    processo: sourceHash({ obj: objeto, pn: input.processNumber ?? null }),
    parametros: sourceHash({ m: input.modality, f: input.form, pl: input.platform ?? null, cj: input.criterioJulgamento ?? null, rc: input.regimeContratacao ?? null }),
    dfd: docHash(input.dfd), etp: docHash(input.etp), tr: docHash(input.tr),
    itens: sourceHash(canonical
      ? { items: canonicalItemsSignature(canonical.items), mp: canonical.state.missingPlannedQuantity.map((m) => m.id).sort(), un: canonical.state.unlinkedApprovedItemCount }
      : { items: itemsSignature(input.approvedItems) }),
  };
  const lineageMarkers = [
    `srcdigest:${sourcesDigest.slice(0, 16)}`,
    ...sourceDigestMarkers(sourceDigests),
    authorityMarker("tr", input.tr), authorityMarker("etp", input.etp), authorityMarker("dfd", input.dfd),
    `base:tr@${short(sourceVersions.tr.contentHash)}`,
    `base:etp@${short(sourceVersions.etp.contentHash)}`,
    `base:dfd@${short(sourceVersions.dfd.contentHash)}`,
    `itens:${itemCount}`,
    ...(canonical ? ["qtd:prevista", `ctxdigest:${canonical.state.contextDigest.slice(0, 16)}`] : []),
  ];

  return {
    promptContext: lines.join("\n"),
    usedSources,
    missing,
    sourcesDigest,
    sourceVersions,
    lineageMarkers,
    authoritativeBlock: renderAuthoritativeItemsBlock(estimate, {
      heading: "Itens, quantitativos e valor estimado (dados autoritativos do processo)",
      ...(canonical ? { quantitySource: "canonical_planned" as const } : {}),
    }),
    quantitySource: canonical ? "canonical_planned" : "legacy",
    canonical: canonical?.state ?? null,
    legacyQuotedItemCount: canonical ? 0 : input.approvedItems.length,
    objectProposal,
    sourceDigests,
  };
}

/** Assinatura dos itens CANÔNICOS na ordem OFICIAL (a ordem/lote é renderizada ⇒ entra no digest). */
function canonicalItemsSignature(items: readonly ContextItem[]): Array<Record<string, unknown>> {
  return items.map((i) => ({
    id: i.id, d: i.description.trim(), q: i.quantity, u: i.unit.trim(), c: i.averagePriceCents, l: i.lotCode ?? null,
    cm: i.suggestedCatalogCode ?? null, cc: i.confirmedCatalogCode ?? null, n: i.quoteCount, ss: i.sourceState,
    ...(i.fictitiousQuoteCount ? { fq: i.fictitiousQuoteCount } : {}),
    ...(i.suspectedQuoteCount ? { sus: i.suspectedQuoteCount } : {}),
  }));
}

function toUpstream(doc: AuthoritativeUpstream | null): EditalUpstreamDoc | null {
  if (!doc) return null;
  return {
    present: !!doc.content && doc.content.trim().length > 0,
    status: doc.status ?? null,
    contentHash: doc.content ? draftContentHash(doc.content) : null,
    content: doc.content ?? "",
    authority: doc.authority, version: doc.version,
  };
}

/**
 * Resolve as fontes do Edital de forma TENANT-SCOPED e monta o contexto. Toda leitura é escopada por
 * `organizationId` (documento de outro tenant retorna null → tratado como ausente/[REVISAR], nunca vaza).
 * Os parâmetros modalidade/forma/plataforma vêm do próprio passo do Edital (não há reentrada de dados de
 * etapas anteriores). PR-09 / R5 (0311): critério de julgamento / regime de execução são os PERSISTIDOS no
 * rascunho canônico do Edital (passados pelo chamador); NULL ⇒ ficam como [REVISAR] (nunca inferidos).
 */
export async function resolveEditalSources(params: {
  organizationId: number;
  processId: string;
  object: string;
  modality: string;
  form: string;
  platform: string | null;
  criterioJulgamento?: string | null;
  regimeContratacao?: string | null;
}): Promise<EditalSourceContext> {
  const [process, dfd, etp, tr, items] = await Promise.all([
    getProcess(params.processId, params.organizationId),
    // R9 / SEM-039 — fontes AUTORITATIVAS a montante (versão emitida quando existir; senão o rascunho, rotulado).
    resolveAuthoritativeUpstream(params.organizationId, params.processId, "dfd"),
    resolveAuthoritativeUpstream(params.organizationId, params.processId, "etp"),
    resolveAuthoritativeUpstream(params.organizationId, params.processId, "tr"),
    listIntelligentItems(params.processId, params.organizationId),
  ]);
  const approved = items.filter((i) => i.status === "aprovado");
  const decisions = await getLatestCatmatDecisionsForItems(approved.map((i) => i.id), params.organizationId);
  // M8 (política de 20/10/2026): mesmo bloqueio de fonte fictícia do contexto canônico e do ETP/TR legado.
  const priceBlocked = await fictitiousPriceBlocker(params.organizationId, approved);
  const approvedItems: EditalApprovedItem[] = approved.map((i) => ({
    id: i.id, description: i.description, quantity: i.quantity, unit: i.unit,
    ...(priceBlocked(i)
      ? { averagePrice: 0, priceBlockedReason: "FICTITIOUS_SOURCE" }
      : { averagePrice: i.averagePrice }),
    suggestedCATMAT: i.suggestedCATMAT, confirmedCatalogCode: confirmedCatalogFromDecision(decisions.get(i.id)),
    quoteCount: i.quoteCount, fictitiousQuoteCount: i.fictitiousQuoteCount, suspectedQuoteCount: i.suspectedQuoteCount, sourceState: i.sourceState,
  }));
  // Gate determinístico COMPARTILHADO com ETP/TR: Itens da contratação ativos ⇒ modo canônico obrigatório.
  const canonical = await resolveCanonicalDocumentItems(params, approvedItems.map((i) => ({
    id: i.id, description: i.description, quantity: i.quantity, unit: i.unit,
    averagePriceCents: reaisToCents(i.averagePrice), quoteCount: i.quoteCount ?? 0, fictitiousQuoteCount: i.fictitiousQuoteCount,
    suspectedQuoteCount: i.suspectedQuoteCount,
    confirmedCatalogCode: i.confirmedCatalogCode ?? null, suggestedCatalogCode: i.suggestedCATMAT,
    sourceState: i.sourceState ?? "current", quotes: [],
  })));

  return buildEditalSourceContext({
    organizationId: params.organizationId,
    processId: params.processId,
    object: params.object,
    modality: params.modality,
    form: params.form,
    platform: params.platform,
    processObject: process?.object ?? null,
    processNumber: process?.processNumber ?? null,
    currentStage: process?.currentStage ?? null,
    dfd: toUpstream(dfd),
    etp: toUpstream(etp),
    tr: toUpstream(tr),
    approvedItems,
    criterioJulgamento: params.criterioJulgamento ?? null,
    regimeContratacao: params.regimeContratacao ?? null,
    canonical: canonical ?? undefined,
  });
}

/**
 * Recalcula APENAS o digest de fontes (sem montar o contexto completo) — usado pela detecção de
 * desatualização (SOURCE_CHANGED). Reusa `buildEditalSourceContext` para garantir a MESMA fórmula.
 */
export async function computeCurrentSourcesDigest(params: {
  organizationId: number;
  processId: string;
  object: string;
  modality: string;
  form: string;
  platform: string | null;
  criterioJulgamento?: string | null;
  regimeContratacao?: string | null;
}): Promise<string> {
  const ctx = await resolveEditalSources(params);
  return ctx.sourcesDigest;
}
