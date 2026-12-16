/**
 * V1 PRE-PILOT CLOSURE — Fase A2 (fechamento) — AUTORIA ESTRUTURADA PRODUZIDA PELO PROVIDER.
 *
 * Fluxo obrigatório (UMA chamada cognitiva por documento):
 *   seções canônicas (servidor) → contexto+evidências reais → provider (structured output via
 *   responseSchema) → parse governado (JSON+Zod) → validação legal/evidência → render.
 *
 * Autoridade do SERVIDOR (o provider NÃO escolhe seções): keys permitidas, required/optional, tamanho,
 * quantidade, âncora legal, grounding FACTUAL. O provider apenas PREENCHE campos das seções canônicas.
 *
 * Princípios de grounding (fechamento):
 *   - grounding POR LOCATOR, não por sourceId: evidência de outro artigo não fundamenta a seção; e a
 *     existência do §/inciso/alínea é comprovada no TEXTO verbatim do artigo (corpus particionado por
 *     artigo → sub-locators verificados deterministicamente);
 *   - `evidenceComplete` = cobertura de TODOS os anchors OBRIGATÓRIOS (não confidence, não coverageRatio);
 *   - qualidade da fonte: âncora legal exige fonte NORMATIVA vigente (manual complementa, não substitui);
 *   - citação inexistente/revogada NÃO permanece na prosa (removida + limitação; ou fail-closed);
 *   - structured output inválido → FAIL-CLOSED, proveniência `failed`, nenhum artifact válido.
 */

import type { BudgetAllocationBlock } from "../../domain/institutionalTemplates/budgetAllocation";
import { substantiveDraftingInstructions } from "../../domain/authoring/substantiveDraftingPolicy";
import { createHash } from "crypto";
import { authoritativeAmounts, flagUnverifiedAmounts, serverEstimateProse, ESTIMATE_SECTION_KEY, type EstimateAuthorityInput } from "../../domain/aiNumericAuthority";
import type { OfficialCorpusBuildResult } from "../officialCorpus/officialCorpusBuilder";
import type { ContextPackage } from "../../domain/institutionalIntegration/contextPackage";
import type { EvidenceRef, GroundingState } from "../../domain/cognitiveProvenance";
import { EDITAL_SECTION_NORMATIVE_BASIS, assessSectionNormativePertinence, editalSectionNormativeGuidance } from "../../domain/authoring/editalSectionNormativeBasis";
import { executeCognitiveTask, type CognitiveExecution } from "../aiExecutionEngine";
import { resolveInstitutionalContextPackage } from "../institutionalIntegration/institutionalKnowledgeIntegration";
import { assessGrounding } from "../../domain/institutionalIntegration/evidenceFromContext";
import { captureCognitiveFailure } from "../cognitive/cognitiveProvenanceService";
import {
  canonicalSectionsFor, validateStructuredAuthoring, parseProviderAuthoringOutput, buildAuthoringResponseSchema,
  AUTHORING_CONTRACT_VERSION, AuthoringContractError,
  type StructuredAuthoring, type AuthoredSection, type AuthoredLegalReference, type CanonicalAuthoringSection,
  type ProviderSectionFill, type AuthoringKind,
} from "../../domain/authoring/authoringSchema";
import {
  buildCorpusLegalIndex, validateCitedLegalReferences, locatorExistsAndCurrent, sourceKindOf, articleKeyOf,
  type CorpusLegalIndex,
} from "./legalReferenceValidationService";
import { isNormativeCurrent } from "../../domain/institutionalIntegration/evidenceFromContext";
import { getAuthoringCorpus } from "./authoringCorpus";
import type { EditalSourceContext } from "./editalContext";
import type { DocumentAuthoringContext } from "./authoringContext";
import { TRPCError } from "@trpc/server";
import { openCognitiveBudget, isCognitiveBudgetRefusal, COGNITIVE_OPERATION_BUDGETS_USD, type CognitiveCostBudget } from "../cognitiveCostBudget";
import { PENDING_SELECTION_DECISIONS, guardSelectionDecisionClaims, selectionDecisionsPrompt, type TrSelectionDecisions } from "../../domain/authoring/selectionDecisions";

const DOMAIN = "processo_licitatorio";
const REVIEW_NOTICE = "Rascunho fundamentado gerado com apoio de IA supervisionada. Revisão OBRIGATÓRIA pelo servidor competente — não constitui documento aprovado nem juízo definitivo de legalidade.";

export interface StructuredAuthoringInput {
  readonly organizationId: number;
  readonly kind: "etp" | "tr";
  readonly object: string;
  readonly correlationId: string;
  readonly actorUserId?: number;
  readonly userContext?: { state?: string | null; municipality?: string | null };
  readonly corpus?: OfficialCorpusBuildResult;
  /** Seam determinístico (testes/legado): fornece o OUTPUT ESTRUTURADO do provider (JSON) sem chamar o Engine. */
  readonly invoke?: (prompt: string) => Promise<string>;
  /**
   * AI-COST-ENFORCEMENT-01 — orçamento vinculante da operação. Ausente (pipeline oficial) ⇒ abre o orçamento de uma
   * geração documental (`COGNITIVE_OPERATION_BUDGETS_USD.document_authoring`): teto acima do saldo ⇒ recusa ANTES da IA.
   */
  readonly costBudget?: CognitiveCostBudget;
  /**
   * P0 piloto — CONTEXTO REAL do processo (DFD/ETP/itens aprovados/cotações/classificação confirmada),
   * montado por authoringContext.ts. Ausente ⇒ comportamento anterior (só objeto), por compatibilidade.
   */
  readonly sourceContext?: DocumentAuthoringContext;
  /**
   * M8 pós-homologação — parâmetros estruturados do TR CONFIRMADOS no processo (bloco do sistema + rótulos pendentes/em conflito).
   * Só TR. Ausente ⇒ prompt idêntico ao anterior.
   */
  readonly confirmedParams?: TrConfirmedParams | null;
  /**
   * LICIGOV-FAST PR-2 — Dados orçamentários do processo (dotação/fonte). Só TR. Declarados ⇒ usados literalmente na "Adequação orçamentária";
   * pendentes ⇒ pendência INFORMATIVA (sem `[REVISAR]`: o bloco do sistema já traz o marcador governado). Ausente ⇒ prompt idêntico ao anterior.
   */
  readonly budgetAllocation?: BudgetAllocationPromptInput | null;
  /**
   * COGNITIVE-DOCUMENT-FIDELITY-01 (HF-R04-02) — estado REGISTRADO do critério de julgamento e da forma de adjudicação (só TR).
   * Ausente ⇒ PENDENTE (nunca presumido): o prompt declara o estado e a guarda marca afirmação não confirmada/divergente.
   */
  readonly selectionDecisions?: TrSelectionDecisions | null;
  /** PROMPT 15 — domínio do sujeito (proveniência). Ausente ⇒ Processo Licitatório (comportamento anterior). */
  readonly businessDomain?: "processo_licitatorio" | "contratacao_direta";
}

/** Parâmetros confirmados do TR para a autoria: o MESMO bloco determinístico anexado ao texto e o que ainda falta (só rótulos). */
export interface TrConfirmedParams {
  readonly block: string;
  readonly digest: string;
  readonly pending?: readonly string[];
  readonly conflicting?: readonly string[];
}

export interface StructuredAuthoringResult {
  readonly content: string;
  readonly structured: StructuredAuthoring;
  readonly evidences: readonly EvidenceRef[];
  readonly evidenceComplete: boolean;
  readonly groundingState: GroundingState;
  readonly evidenceFingerprint: string | null;
  readonly corpusFingerprint: string;
  readonly contextPackage: ContextPackage;
  readonly execution?: CognitiveExecution;
  readonly rejectedReferences: readonly { readonly raw: string; readonly reason: string }[];
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max);
}

/** Query determinística de recuperação para o tipo de documento (independe de ordem/posição). */
function retrievalQuery(kind: "etp" | "tr", object: string): string {
  return kind === "tr"
    ? `Termo de Referência: definição do objeto, fundamentação, requisitos e seleção do fornecedor para "${object}" (Lei 14.133/2021, art. 6º XXIII e art. 40).`
    : `Estudo Técnico Preliminar: necessidade, requisitos, levantamento de mercado e viabilidade para "${object}" (Lei 14.133/2021, art. 18).`;
}

/** Segmentos de locator (após o sourceId) da âncora de uma seção. */
function anchorParts(anchor: string): { sourceId: string; locatorPath: string; article: string } {
  const segs = anchor.split(":").filter(Boolean);
  const sourceId = segs[0] ?? "";
  const rest = segs.slice(1);
  const artSeg = rest.find((s) => s.startsWith("art-")) ?? "";
  return { sourceId, locatorPath: rest.join(":"), article: articleKeyOf(artSeg.replace(/^art-/, "")) };
}

/**
 * GROUNDING POR LOCATOR + qualidade da fonte. Uma seção está aterrada quando:
 *   - houve evidência REAL recuperada da MESMA fonte e do MESMO artigo da âncora;
 *   - a fonte é NORMATIVA e vigente (manual/jurisprudencial não fundamenta âncora legal);
 *   - o sub-locator (§/inciso/alínea) da âncora EXISTE no texto verbatim do artigo (corpus).
 * Evidência de outro artigo (ex.: art-40) NÃO fundamenta uma âncora em art-18.
 */
function buildRetrievedNormativeArticles(pkg: ContextPackage, index: CorpusLegalIndex): Set<string> {
  const statusByNorm = new Map(pkg.documents.map((d) => [d.normId, d.status]));
  const set = new Set<string>();
  for (const p of pkg.retrievedPassages) {
    const status = statusByNorm.get(p.normId);
    if (!status || !isNormativeCurrent(status)) continue;         // fonte revogada/desconhecida não conta
    if (sourceKindOf(index, p.normId) !== "normative") continue; // Gap 8: âncora legal exige fonte normativa
    set.add(`${p.normId}|${articleKeyOf(p.identifier)}`);
  }
  return set;
}

function sectionGrounded(section: CanonicalAuthoringSection, retrieved: Set<string>, index: CorpusLegalIndex): boolean {
  const { sourceId, locatorPath, article } = anchorParts(section.legalAnchor);
  if (!retrieved.has(`${sourceId}|${article}`)) return false;         // evidência do artigo da âncora?
  return locatorExistsAndCurrent(index, sourceId, locatorPath);       // sub-locator existe no corpus?
}

export interface SectionCoverageAssessment {
  readonly groundedByKey: ReadonlyMap<string, boolean>;
  readonly mandatoryCovered: number;
  readonly mandatoryTotal: number;
  readonly evidenceComplete: boolean;
  readonly groundingState: GroundingState;
}

/**
 * Avalia a cobertura de fundamentação POR LOCATOR (Gaps 2/3/4/8) de forma pura e determinística:
 *   - cada seção é aterrada só se houver evidência normativa vigente do MESMO artigo E o sub-locator
 *     existir no texto verbatim do artigo;
 *   - `evidenceComplete` = TODOS os anchors obrigatórios cobertos;
 *   - groundingState: todos obrigatórios → grounded; algum → partially_grounded; nenhum → ungrounded.
 */
export function assessSectionCoverage(kind: "etp" | "tr", pkg: ContextPackage, index: CorpusLegalIndex): SectionCoverageAssessment {
  const canon = canonicalSectionsFor(kind);
  const retrieved = buildRetrievedNormativeArticles(pkg, index);
  const groundedByKey = new Map<string, boolean>();
  for (const s of canon) groundedByKey.set(s.key, sectionGrounded(s, retrieved, index));
  // Estimativa PRÉ-provider (assume todas as seções produzidas): cobertura dos MÍNIMOS LEGAIS.
  const mandatory = canon.filter((s) => s.mustProvide);
  const mandatoryCovered = mandatory.filter((s) => groundedByKey.get(s.key)).length;
  const anyGrounded = canon.some((s) => groundedByKey.get(s.key));
  const evidenceComplete = mandatory.length > 0 && mandatoryCovered === mandatory.length;
  const groundingState: GroundingState = evidenceComplete ? "grounded" : anyGrounded ? "partially_grounded" : "ungrounded";
  return { groundedByKey, mandatoryCovered, mandatoryTotal: mandatory.length, evidenceComplete, groundingState };
}

/** Grounding de RECUPERAÇÃO por âncora (mapa key→bool), independente do output do provider. */
export function retrievalGroundedByAnchor(kind: "etp" | "tr", pkg: ContextPackage, index: CorpusLegalIndex): Map<string, boolean> {
  const retrieved = buildRetrievedNormativeArticles(pkg, index);
  const m = new Map<string, boolean>();
  for (const s of canonicalSectionsFor(kind)) m.set(s.key, sectionGrounded(s, retrieved, index));
  return m;
}

/**
 * Cobertura FINAL do documento (Gaps 3/4) — pós-provider. Uma seção "precisa de grounding" quando é
 * MÍNIMO LEGAL ou foi efetivamente PRODUZIDA. `evidenceComplete` = todas as que precisam estão FINAL-aterradas
 * (retrieval + produzida + sem citação rejeitada). Seção legitimamente omitida/não-aplicável com justificativa
 * NÃO conta como "faltando". Determinística.
 */
export function assessDocumentCoverage(
  kind: "etp" | "tr",
  sections: readonly { key: string; contentMode: string; grounded: boolean }[],
): { evidenceComplete: boolean; groundingState: GroundingState } {
  const canonByKey = new Map(canonicalSectionsFor(kind).map((s) => [s.key, s]));
  const needs = sections.filter((s) => {
    const canon = canonByKey.get(s.key);
    return (canon?.mustProvide ?? false) || s.contentMode === "provided";
  });
  const needsGroundedCount = needs.filter((s) => s.grounded).length;
  const evidenceComplete = needs.length > 0 && needsGroundedCount === needs.length;
  const groundingState: GroundingState = evidenceComplete ? "grounded" : needsGroundedCount > 0 ? "partially_grounded" : "ungrounded";
  return { evidenceComplete, groundingState };
}

/** Valida uma referência declarada pelo provider (identifier + diploma) contra o corpus. */
function validateProviderRef(index: CorpusLegalIndex, fill: ProviderSectionFill): AuthoredLegalReference[] {
  const out: AuthoredLegalReference[] = [];
  for (const r of fill.legalReferences ?? []) {
    const text = `${r.identifier}${r.diploma ? ` ${r.diploma}` : ""}`;
    const res = validateCitedLegalReferences(index, text);
    out.push(...res.valid);
  }
  return out;
}

/** Categoriza o motivo de rejeição SEM reproduzir números/dispositivos (Gap 6). */
function rejectionCategory(reason: string): string {
  if (/sub-locator/.test(reason)) return "dispositivo (§/inciso/alínea) inexistente";
  if (/artigo inexistente/.test(reason)) return "artigo inexistente";
  return "diploma ausente, revogado ou incompatível";
}

/** Remove citações REJEITADAS da prosa (Gap 6) — a citação falsa não permanece no rascunho. */
function sanitizeProse(prose: string, rejected: readonly { raw: string }[]): string {
  let out = prose;
  for (const r of rejected) {
    if (r.raw && out.includes(r.raw)) out = out.split(r.raw).join("[referência não verificada removida]");
  }
  return out;
}

/**
 * Renderiza o markdown revisável a partir da ESTRUTURA já validada (não do texto livre do LLM).
 *
 * O texto é CONTEÚDO DO DOCUMENTO (é o que a emissão congela): leva o dispositivo legal de cada seção e a "Base legal" validada, nunca
 * metadado técnico (homologação M8, P2.2/P3.2). O estado de fundamentação, o status de grounding por seção e o aviso de rascunho
 * continuam no resultado estruturado (`groundingState`, `sections[].grounded`, `reviewNotice`), nos marcadores de lineage do rascunho e
 * na tela/exportação do RASCUNHO — um documento emitido não carrega "rascunho … não constitui documento aprovado" no próprio texto.
 */
function renderMarkdown(doc: StructuredAuthoring): string {
  const heading = doc.kind === "tr" ? "Termo de Referência" : doc.kind === "edital" ? "Edital de Licitação" : "Estudo Técnico Preliminar";
  const lines: string[] = [`# ${heading} — ${doc.object}`, ""];
  for (const [idx, s] of doc.sections.entries()) {
    // Omissão justificada é conteúdo jurídico (o leitor precisa saber que o elemento não se aplica); "fundamentada/pendente" é grounding.
    const omission = s.contentMode === "provided" ? null
      : s.contentMode === "not_applicable_with_justification" ? "não aplicável (justificada)" : "não contemplada (justificada)";
    // PROMPT 11 / DOC — Edital com numeração HIERÁRQUICA das seções (1., 2., …), como instrumento convocatório; ETP/TR mantêm títulos.
    const title = doc.kind === "edital" ? `${idx + 1}. ${s.title}` : s.title;
    lines.push(`## ${title}`, `_${s.legalAnchorLabel}${omission ? ` · ${omission}` : ""}_`, "");
    lines.push(s.contentMode === "provided" ? s.prose : `**Justificativa:** ${s.omissionJustification}`, "");
    if (s.legalReferences.length > 0) {
      lines.push("**Base legal:**");
      for (const r of s.legalReferences) lines.push(`- ${r.display}`);
      lines.push("");
    }
  }
  if (doc.limitations.length > 0) {
    lines.push("## Limitações e ressalvas");
    for (const l of doc.limitations) lines.push(`- ${l}`);
    lines.push("");
  }
  return lines.join("\n").replace(/\n+$/, "\n");
}

/** Constrói o prompt/query cognitiva com a instrução de structured output (a estrutura vem do responseSchema). */
function authoringQuery(
  kind: "etp" | "tr", object: string, sourceContext?: DocumentAuthoringContext, confirmedParams?: TrConfirmedParams | null,
  budget?: BudgetAllocationPromptInput | null, selection?: TrSelectionDecisions | null,
): string {
  const canon = canonicalSectionsFor(kind).map((s) => `${s.key} (${s.legalAnchorLabel})`).join("; ");
  const mandatory = canonicalSectionsFor(kind).filter((s) => s.mustProvide).map((s) => s.key).join(", ");
  const base = `${retrievalQuery(kind, object)}\n\nPreencha, em JSON estruturado, a prosa de cada seção canônica (NÃO invente seções): ${canon}. ` +
    `Cite apenas dispositivos legais REAIS e vigentes; declare as referências jurídicas de forma estruturada.\n` +
    // Homologação visual M8: a IA real omitia seção de MÍNIMO LEGAL sem fatos (ex.: fundamentação do TR) e o rascunho era recusado.
    `Seções de MÍNIMO LEGAL — sempre contentMode "provided", NUNCA omitidas nem "não aplicável": ${mandatory}. ` +
    `Se faltar fato para elas, redija o que o contexto sustenta e marque o que falta com '[REVISAR: <o que falta>]'.\n` +
    // ETP/TR: fato × hipótese × decisão humana — nada de conclusões sem análise demonstrada.
    `Distinga fato do processo, fundamentação normativa e conclusão: NÃO afirme como conclusão (ex.: parcelamento ou lote único, economicidade, ` +
    `vantajosidade, benefícios) o que não estiver demonstrado no contexto; quando depender de análise ou decisão humana, escreva ` +
    `'[REVISAR: decisão/análise necessária — <qual>]'.`;
  const params = kind === "tr" ? confirmedParams ?? null : null;
  const budgetLines = kind === "tr" && budget ? budgetAllocationPrompt(budget) : [];
  // PROMPT 11 / Frente C — política única de redação substantiva (norma × fato × padrão × recomendação × decisão pendente).
  const policy = substantiveDraftingInstructions(kind);
  // HF-R04-02 — o estado das decisões de seleção (confirmado × pendente) governa a seção de seleção do TR.
  // MODEL-ENABLEMENT-FAST-01 (OWN-03) — o ETP reutiliza a MESMA forma de adjudicação confirmada (ponto único do processo).
  const selectionLines = kind === "tr" || kind === "etp" ? selectionDecisionsPrompt(selection ?? PENDING_SELECTION_DECISIONS) : [];
  if (!sourceContext && !params) return [base, ...policy, ...budgetLines, ...selectionLines].join("\n");
  // P0 piloto — o CONTEXTO do processo entra na cognição. Números NÃO são da IA (bloco autoritativo do servidor).
  const lines = [base, ""];
  if (sourceContext) {
    lines.push(
      "Reaproveite o CONTEXTO do processo abaixo (DFD" + (kind === "tr" ? ", ETP, Itens Inteligentes aprovados e Pesquisa de Preços" : " e, se houver, a pesquisa de preços") + ").",
      params
        ? "Onde o contexto e os parâmetros confirmados NÃO fornecerem a informação, escreva '[REVISAR: <o que falta>]' — JAMAIS invente dados institucionais."
        : "Onde o contexto NÃO fornecer a informação, escreva '[REVISAR: <o que falta>]' — JAMAIS invente dados institucionais.",
      kind === "tr"
        ? "NÃO redija quantidades, preços, valores estimados nem totais: o sistema insere o quadro autoritativo de itens e valores. Refira-se a ele como \"conforme o quadro de itens deste Termo\"."
        : "Não fixe valores monetários: a seção de estimativa do valor é redigida pelo sistema a partir da Pesquisa de Preços (valores citados fora do quadro serão marcados para revisão).",
      "",
      "=== CONTEXTO DO PROCESSO (reaproveitado) ===",
      sourceContext.promptContext,
    );
  }
  if (params) lines.push(...confirmedParamsPrompt(params));
  lines.push(...budgetLines);
  lines.push(...selectionLines);
  lines.push(...policy);
  return lines.join("\n");
}

/**
 * LICIGOV-FAST PR-2 — dotação/fonte DECLARADAS no processo entram como fatos (a IA não pede de novo); as pendentes são INFORMATIVAS:
 * a falta não vira `[REVISAR]` (que bloquearia a emissão) — o bloco do sistema anexado ao TR já traz o marcador governado. Com registro de
 * preços declarado (status NÃO APLICÁVEL), a autoria recebe esse contexto (A3). O prompt depende só dos status/valores (mesma base do digest).
 */
export type BudgetAllocationPromptInput = Pick<BudgetAllocationBlock, "declared" | "pending"> & Partial<Pick<BudgetAllocationBlock, "notApplicable">>;

export function budgetAllocationPrompt(b: BudgetAllocationPromptInput): string[] {
  const notApplicable = b.notApplicable ?? [];
  if (b.declared.length === 0 && b.pending.length === 0 && notApplicable.length === 0) return [];
  return [
    "",
    "=== DADOS ORÇAMENTÁRIOS DO PROCESSO (informados uma vez pelo servidor do órgão; declarados, não verificados pelo sistema) ===",
    ...b.declared.map(([label, value]) => `- ${label}: ${value}`),
    ...(b.declared.length ? ["Na seção 'adequacao_orcamentaria', use estes dados LITERALMENTE; não os altere nem afirme que foram conferidos pela contabilidade."] : []),
    ...(b.pending.length
      ? [`Ainda não informados no processo (pendência INFORMATIVA, não impede a emissão): ${b.pending.join("; ")}. NÃO use '[REVISAR]' para eles e NÃO invente valores: ` +
          "registre que serão indicados pelo setor responsável pela execução orçamentária (o sistema anexa o quadro com a pendência)."]
      : []),
    // A3 (pós-homologação H5) — registro de preços DECLARADO no processo: o contexto chega à autoria (antes, nada era dito e a IA criava
    // `[REVISAR]` só pela ausência da dotação). Não dispensa a exigência orçamentária: ela fica para a formalização de cada contratação.
    ...(notApplicable.length
      ? [`Registro de preços declarado neste processo: ${notApplicable.join("; ")} não precisa(m) ser indicada(s) nesta fase; será(ão) indicada(s) ` +
          "na formalização de cada contratação decorrente da ata, conforme o regulamento de registro de preços aplicável ao órgão. Na seção " +
          "'adequacao_orcamentaria', registre isso sem inventar valores, sem afirmar que a dotação já foi indicada ou conferida, sem citar " +
          "regulamento que não esteja no contexto e sem tratar regulamento federal presente no contexto como aplicável ao órgão, salvo se o " +
          "contexto indicar que o órgão o adotou. A ausência desses dados NÃO é motivo para '[REVISAR]'; mantenha '[REVISAR]' apenas para o que " +
          "de fato exigir revisão humana. Isso não dispensa a indicação dos créditos orçamentários na formalização de cada contratação."]
      : []),
  ];
}

/**
 * M8 pós-homologação (LICIGOV-FAST "uma informação, um preenchimento") — os parâmetros que o servidor do órgão JÁ CONFIRMOU entram na
 * cognição como fatos: a IA os usa literalmente e não pede de novo. O que segue pendente/em conflito continua [REVISAR] (nada presumido);
 * divergência com DFD/ETP não é resolvida em silêncio — o parâmetro do TR prevalece no TR (autoridade exclusiva do fluxo do TR,
 * `AUTHORITY_POLICY`) e a divergência vai para as limitações, para a revisão humana. O bloco do sistema continua anexado ao texto.
 */
function confirmedParamsPrompt(p: TrConfirmedParams): string[] {
  const pending = p.pending ?? [];
  const conflicting = p.conflicting ?? [];
  return [
    "",
    "=== PARÂMETROS DA CONTRATAÇÃO CONFIRMADOS NESTE PROCESSO (fatos informados pelo servidor do órgão) ===",
    p.block,
    "",
    "Use estes valores LITERALMENTE nas seções correspondentes (objeto e vigência; requisitos; modelo de execução — local, prazos, " +
      "recebimento, substituição; modelo de gestão — gestor e fiscal; medição e pagamento — forma, prazo, marco, reajuste; seleção — " +
      "qualificação). NÃO escreva '[REVISAR]' pedindo informação que consta destes parâmetros e NÃO os altere nem os complete com suposição.",
    "Se o DFD ou o ETP divergirem de um parâmetro confirmado, use o parâmetro no TR e registre a divergência em 'limitations' (a revisão humana decide).",
    ...(pending.length > 0 ? [`Parâmetros ainda NÃO confirmados (mantenha '[REVISAR: <parâmetro>]' onde forem necessários; não presuma): ${pending.join("; ")}.`] : []),
    ...(conflicting.length > 0 ? [`Parâmetros com registro divergente ou inválido (NÃO use valor; marque '[REVISAR: conflito em <parâmetro>]'): ${conflicting.join("; ")}.`] : []),
  ];
}

/**
 * Anexa o bloco AUTORITATIVO de itens (TR) ao texto. O bloco é texto do servidor (determinístico), nunca prosa do provider.
 * As chaves técnicas das fontes usadas/ausentes (`dfd, etp, itens, pesquisa_precos`, `fonte_alterada:N`…) NÃO entram no documento
 * (P3.2): são proveniência (marcadores de lineage do rascunho). As AUSENTES continuam visíveis ao revisor como ressalva, em "Limitações e
 * ressalvas", com rótulo humano (`missingSourceLabel`).
 */
function withSourceContext(rendered: string, ctx: DocumentAuthoringContext): string {
  return ctx.authoritativeBlock ? `${rendered.replace(/\s+$/, "")}\n\n${ctx.authoritativeBlock}\n` : rendered;
}

/**
 * M8 P3.2 — rótulo HUMANO de uma fonte ausente (`DocumentAuthoringContext.missing`): a ressalva do documento nunca expõe a chave técnica
 * (`dfd`, `pesquisa_precos`, `fonte_alterada:3`…). Chave desconhecida ⇒ rótulo genérico (nunca a chave crua).
 */
export function missingSourceLabel(key: string): string {
  const LABELS: Readonly<Record<string, string>> = {
    objeto: "objeto da contratação", dfd: "Documento de Formalização da Demanda (DFD)", etp: "Estudo Técnico Preliminar (ETP)",
    itens: "Itens da contratação", pesquisa_precos: "Pesquisa de preços", quantidade_prevista: "quantidade prevista dos itens",
  };
  const changed = /^fonte_alterada:(\d+)$/.exec(key);
  if (changed) return `pesquisa de preços do item ${changed[1]} alterada após a decisão`;
  return LABELS[key] ?? "informação do processo";
}
const missingSourcesText = (keys: readonly string[]): string => [...new Set(keys.map(missingSourceLabel))].join("; ");

/** Registra proveniência FAILED de contrato de autoria (structured output inválido) — best-effort. */
/** Identificação da execução que falhou (DOC-QUAL-01: o tipo documental é o REAL — "edital" não é registrado como "tr"). */
type AuthoringFailureSubject = Pick<StructuredAuthoringInput, "organizationId" | "object" | "correlationId" | "actorUserId" | "businessDomain"> & { readonly kind: AuthoringKind };

async function recordAuthoringContractFailure(input: AuthoringFailureSubject, err: unknown): Promise<void> {
  const replayHash = createHash("sha256").update(`authoring-contract:${input.organizationId}:${input.correlationId}:${input.kind}`).digest("hex").slice(0, 32);
  const executionId = createHash("sha256").update(`authoring-exec:${input.correlationId}:${replayHash}`).digest("hex").slice(0, 20);
  try {
    await captureCognitiveFailure({
      organizationId: input.organizationId, executionId, correlationId: input.correlationId,
      task: "GENERATE_DOCUMENT", provider: null, model: null, replayHash,
      usesGrounding: true, usesRAG: true, businessDomain: input.businessDomain ?? DOMAIN,
      actorUserId: String(input.actorUserId ?? "system"),
      semanticInput: { tenantId: input.organizationId, task: "GENERATE_DOCUMENT", businessDomain: input.businessDomain ?? DOMAIN, query: input.object },
      error: { name: "STRUCTURED_OUTPUT_INVALID", message: err instanceof Error ? err.message : String(err) },
    });
  } catch { /* best-effort: não mascara o fail-closed original */ }
}

/**
 * Gera a autoria estruturada com grounding REAL e output produzido pelo PROVIDER. Determinístico dado o
 * mesmo corpus/objeto. Fail-closed: structured output inválido → AuthoringContractError + proveniência failed.
 */
export async function generateStructuredAuthoring(input: StructuredAuthoringInput): Promise<StructuredAuthoringResult> {
  const corpus = input.corpus ?? getAuthoringCorpus();
  const index = buildCorpusLegalIndex(corpus);
  const canon = canonicalSectionsFor(input.kind);

  // 1) Recuperação institucional REAL (governada, determinística) → ContextPackage.
  const contextPackage = resolveInstitutionalContextPackage(corpus, {
    tenantId: input.organizationId, businessDomain: input.businessDomain ?? DOMAIN, taskType: input.kind,
    query: retrievalQuery(input.kind, input.object), correlationId: input.correlationId,
    userContext: input.userContext, enableSourceScopeRouting: true,
  });

  // 2) Evidências REAIS (fontes vigentes) → fingerprint/lineage (A1).
  const grounding = assessGrounding(contextPackage, { minEvidences: 1, minCoverage: 0 });

  // 3) GROUNDING POR LOCATOR (retrieval) + estimativa PRÉ-provider dos mínimos legais (hint da cognição).
  const retrievalGrounded = retrievalGroundedByAnchor(input.kind, contextPackage, index);
  const preEstimate = assessSectionCoverage(input.kind, contextPackage, index);
  const evidenceCount = grounding.evidenceCount;
  const evidenceFingerprint = grounding.evidenceFingerprint;

  // 4) UMA chamada cognitiva → OUTPUT ESTRUTURADO do provider. Fail-closed em output inválido.
  const responseSchema = buildAuthoringResponseSchema(input.kind);
  let rawProviderText = "";
  let execution: CognitiveExecution | undefined;
  try {
    if (input.invoke) {
      rawProviderText = await input.invoke(authoringQuery(input.kind, input.object, input.sourceContext, input.confirmedParams, input.budgetAllocation, input.selectionDecisions));
    } else {
      execution = await executeCognitiveTask({
        task: "GENERATE_DOCUMENT", tenantId: input.organizationId,
        userId: String(input.actorUserId ?? "system"), correlationId: input.correlationId,
        query: authoringQuery(input.kind, input.object, input.sourceContext, input.confirmedParams, input.budgetAllocation, input.selectionDecisions), businessDomain: input.businessDomain ?? DOMAIN,
        contextPackage,
        documentRefs: contextPackage.documents.map((d) => d.documentId),
        lawRefs: contextPackage.citations.map((c) => c.reference),
        evidences: grounding.evidences, evidenceComplete: preEstimate.evidenceComplete,
        responseSchema,
        costBudget: input.costBudget ?? openCognitiveBudget({
          tenantId: input.organizationId, operation: `document_authoring:${input.kind}`,
          correlationId: input.correlationId, limitUsd: COGNITIVE_OPERATION_BUDGETS_USD.document_authoring,
        }),
      });
      rawProviderText = execution.response.content ?? "";
    }
  } catch (err) {
    if (err instanceof AuthoringContractError) await recordAuthoringContractFailure(input, err);
    // AI-COST-ENFORCEMENT-01 — recusa PREVENTIVA (nenhuma chamada ao provedor): erro governado, não 500.
    if (isCognitiveBudgetRefusal(err)) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Geração não iniciada: ${err.message}. Nenhuma chamada de IA foi feita.` });
    }
    throw err;
  }

  // 5) Parse GOVERNADO do structured output (JSON + Zod + autoridade do servidor). Fail-closed.
  let providerOutput;
  try {
    providerOutput = parseProviderAuthoringOutput(input.kind, rawProviderText);
  } catch (err) {
    if (err instanceof AuthoringContractError) await recordAuthoringContractFailure(input, err);
    throw err;
  }
  const fillByKey = new Map<string, ProviderSectionFill>(providerOutput.sections.map((s) => [s.key, s]));

  // R9 / SEM-080 — autoridade NUMÉRICA: a estimativa do valor é redigida pelo SERVIDOR (quadro autoritativo) e
  // todo `R$ …` da IA fora dos valores do quadro recebe [REVISAR]. Sem contexto do processo, nenhum valor é conferível.
  const ctx = input.sourceContext;
  const estimateInput: EstimateAuthorityInput = ctx
    ? {
        itemCount: ctx.estimate.itemCount, pricedItemCount: ctx.estimate.pricedItemCount, unpricedItemCount: ctx.estimate.unpricedItemCount,
        contributingItemCount: ctx.estimate.contributingItemCount,
        globalTotalCents: ctx.estimate.globalTotalCents, rows: ctx.estimate.rows,
        missingPlannedQuantity: ctx.canonical?.missingPlannedQuantity.length ?? 0, hasAuthoritativeBlock: !!ctx.authoritativeBlock,
      }
    : { itemCount: 0, pricedItemCount: 0, unpricedItemCount: 0, globalTotalCents: 0, rows: [], missingPlannedQuantity: 0, hasAuthoritativeBlock: false };
  const allowedAmounts = authoritativeAmounts(estimateInput);
  let unverifiedAmounts = 0;
  let unverifiedSelectionClaims = 0;

  // 6) Monta seções (autoridade do servidor: key/title/anchor/modo/grounding) + prosa do provider sanitizada.
  const rejectedAll: { raw: string; reason: string }[] = [];
  const limitations: string[] = [];
  const sections: AuthoredSection[] = canon.map((section) => {
    const fill = fillByKey.get(section.key);
    const contentMode = fill?.contentMode ?? "provided";
    const isProvided = contentMode === "provided";
    const rawProse = isProvided ? (fill?.prose ?? "") : "";
    // Gap 6 — citações inexistentes/revogadas na prosa: validar e REMOVER (não permanecem no rascunho).
    const cite = validateCitedLegalReferences(index, rawProse);
    rejectedAll.push(...cite.rejected);
    const sanitized = isProvided ? sanitizeProse(rawProse, cite.rejected).trim() : "";
    const amountsFlagged = flagUnverifiedAmounts(sanitized, allowedAmounts);
    // HF-R04-02 — afirmação de critério de julgamento/forma de adjudicação sem confirmação (ou divergente) ⇒ [REVISAR] (TR).
    const selectionGuard = (input.kind === "tr" || input.kind === "etp") && section.key !== ESTIMATE_SECTION_KEY
      ? guardSelectionDecisionClaims(amountsFlagged.prose, input.selectionDecisions ?? PENDING_SELECTION_DECISIONS)
      : { prose: amountsFlagged.prose, flagged: 0 };
    unverifiedSelectionClaims += selectionGuard.flagged;
    const flaggedProse = { prose: selectionGuard.prose, flagged: amountsFlagged.flagged };
    unverifiedAmounts += section.key === ESTIMATE_SECTION_KEY ? 0 : flaggedProse.flagged;
    // R9 / SEM-080 — a seção de estimativa é SEMPRE do servidor (a prosa do provider é descartada).
    const prose = section.key === ESTIMATE_SECTION_KEY ? serverEstimateProse(estimateInput) : flaggedProse.prose;
    // Gap 4 — a referência rejeitada DEGRADA a seção: só aterrada se produzida, com âncora recuperada E
    // SEM nenhuma citação rejeitada (recalculado APÓS a validação do output do provider).
    const { sourceId, locatorPath } = anchorParts(section.legalAnchor);
    const grounded = isProvided && (retrievalGrounded.get(section.key) ?? false) && cite.rejected.length === 0;
    // Referências estruturadas: citadas validadas + declaradas validadas + âncora canônica quando aterrada.
    const refs = new Map<string, AuthoredLegalReference>();
    for (const r of cite.valid) refs.set(r.locatorId, r);
    const declaredRefs = fill ? validateProviderRef(index, fill) : [];
    for (const r of declaredRefs) refs.set(r.locatorId, r);
    // M8 (ETP): a base legal citada no TEXTO deve coincidir com a declarada na ESTRUTURA — divergência vira ressalva (sem novo motor).
    const textIds = new Set(cite.valid.map((r) => r.locatorId));
    const declaredIds = new Set(declaredRefs.map((r) => r.locatorId));
    if (textIds.size > 0 && declaredIds.size > 0 && ([...textIds].some((x) => !declaredIds.has(x)) || [...declaredIds].some((x) => !textIds.has(x)))) {
      limitations.push(`${section.title}: referência normativa citada no texto difere da base legal estruturada da seção — conferir.`);
    }
    if (grounded && locatorExistsAndCurrent(index, sourceId, locatorPath)) {
      const anchorRef: AuthoredLegalReference = { sourceId, locatorId: section.legalAnchor, display: `Lei nº 14.133/2021 — ${section.legalAnchorLabel}`, status: "vigente" };
      refs.set(anchorRef.locatorId, anchorRef);
    }
    for (const l of fill?.limitations ?? []) limitations.push(`${section.title}: ${l}`);
    return {
      key: section.key, title: section.title, legalAnchorLabel: section.legalAnchorLabel,
      contentMode: section.key === ESTIMATE_SECTION_KEY ? "provided" : contentMode, prose: truncate(prose, 8000),
      omissionJustification: isProvided ? "" : truncate((fill?.omissionJustification ?? "").trim(), 8000),
      grounded, legalReferences: [...refs.values()].slice(0, 24),
    };
  });

  // M8 (ETP): fundamentação normativa ≠ suficiência factual. Com lacunas factuais ([REVISAR] na prosa ou fontes ausentes),
  // a conclusão de viabilidade é explicitamente PRELIMINAR — nunca uma conclusão definitiva sobre evidência insuficiente.
  const factualGaps = sections.reduce((n, s) => n + (s.prose.match(/\[REVISAR[^\]]*\]/g) ?? []).length, 0) + (input.sourceContext?.missing.length ?? 0);
  if (input.kind === "etp" && factualGaps > 0) {
    const v = sections.findIndex((s) => s.key === "viabilidade" && s.contentMode === "provided" && s.prose.trim() !== "");
    if (v >= 0) {
      sections[v] = { ...sections[v], prose: truncate(`Conclusão preliminar, condicionada ao saneamento de ${factualGaps} lacuna(s) factual(is) marcada(s) para revisão neste estudo. ${sections[v].prose}`, 8000) };
      limitations.push(`Suficiência factual pendente: ${factualGaps} lacuna(s) — a conclusão de viabilidade é preliminar até a complementação pelo servidor.`);
    }
  }

  // 7) Cobertura FINAL do documento (Gaps 3/4) — recalculada APÓS a validação do output do provider.
  const finalCoverage = assessDocumentCoverage(input.kind, sections);
  const groundingState = finalCoverage.groundingState;
  const evidenceComplete = finalCoverage.evidenceComplete;

  // Limitações honestas (fundamentação parcial/ausente, citações rejeitadas, seções não contempladas).
  // M8 P2.2/P3.2 — as ressalvas entram no TEXTO (que a emissão congela): linguagem do documento, sem "rascunho" nem chaves técnicas.
  if (groundingState === "ungrounded") limitations.unshift("Nenhuma evidência normativa vigente foi recuperada para este documento — a fundamentação exige elaboração pelo servidor competente.");
  else if (groundingState === "partially_grounded") limitations.unshift("Fundamentação parcial: nem todas as seções que exigem grounding contam com evidência normativa compatível.");
  // Gap 6 — a limitação registra a CATEGORIA da rejeição, sem reproduzir a citação falsa (não vira nota de
  // rodapé que ecoa o dispositivo inexistente). O texto exato fica só em `rejectedReferences` (dado, não render).
  const rejectionCategories = new Set(rejectedAll.map((r) => rejectionCategory(r.reason)));
  for (const cat of rejectionCategories) limitations.push(`Uma ou mais referências jurídicas citadas não puderam ser verificadas no corpus e foram removidas da fundamentação (${cat}).`);
  const omittedSections = sections.filter((s) => s.contentMode !== "provided").map((s) => s.title);
  if (omittedSections.length > 0) limitations.push(`Seções não contempladas (com justificativa): ${omittedSections.join("; ")}.`);
  const pendingGrounding = sections.filter((s) => s.contentMode === "provided" && !s.grounded).map((s) => s.title);
  if (pendingGrounding.length > 0 && groundingState !== "ungrounded") limitations.push(`Seções produzidas com fundamentação pendente: ${pendingGrounding.join("; ")}.`);
  if (unverifiedSelectionClaims > 0) limitations.push(`${unverifiedSelectionClaims} afirmação(ões) de critério de julgamento ou forma de adjudicação não confirmados no processo (ou divergentes do registrado) — marcadas [REVISAR]; a definição cabe à autoridade competente.`);
  if (unverifiedAmounts > 0) limitations.push(`${unverifiedAmounts} valor(es) monetário(s) citado(s) pela IA não coincidem com o quadro do sistema — marcados [REVISAR].`);
  if (input.sourceContext && input.sourceContext.missing.length > 0) {
    limitations.push(`Informações ausentes no processo (marcadas para revisão): ${missingSourcesText(input.sourceContext.missing)}.`);
  }

  // 8) Contrato Zod bounded → fail-closed (mínimos legais, representação de todas as seções, justificativas).
  const contractGroundingState: StructuredAuthoring["groundingState"] =
    groundingState === "grounded" || groundingState === "partially_grounded" || groundingState === "not_applicable" ? groundingState : "ungrounded";
  const candidate: StructuredAuthoring = {
    contract: AUTHORING_CONTRACT_VERSION, kind: input.kind, object: truncate(input.object, 500),
    sections, groundingState: contractGroundingState, evidenceCount,
    evidenceComplete, usedSourceIds: [...grounding.usedSourceIds],
    evidenceFingerprint, corpusFingerprint: grounding.corpusFingerprint,
    limitations: [...new Set(limitations)].slice(0, 24), reviewNotice: REVIEW_NOTICE,
  };
  let structured: StructuredAuthoring;
  try {
    structured = validateStructuredAuthoring(candidate);
  } catch (err) {
    if (err instanceof AuthoringContractError) await recordAuthoringContractFailure(input, err);
    throw err;
  }
  const rendered = renderMarkdown(structured);
  const content = input.sourceContext ? withSourceContext(rendered, input.sourceContext) : rendered;

  return {
    content, structured, evidences: grounding.evidences, evidenceComplete,
    groundingState, evidenceFingerprint, corpusFingerprint: grounding.corpusFingerprint,
    contextPackage, execution, rejectedReferences: rejectedAll,
  };
}

// ─── EDITAL — autoria estruturada contextual (P0) ─────────────────────────────
// Reutiliza INTEGRALMENTE a infraestrutura cognitiva (executeCognitiveTask), o RAG governado
// (resolveInstitutionalContextPackage), a avaliação de evidência (assessGrounding), a validação
// anti-alucinação de citações (validateCitedLegalReferences) e o contrato Zod (validateStructuredAuthoring).
// NÃO há chamada direta a provider, novo RAG, nova idempotência ou novo pipeline — apenas a autoria
// específica do Edital (seções institucionais + contexto DFD/ETP/TR). Grounding do Edital é POR EVIDÊNCIA
// (RAG), não por locator verbatim (a estrutura do Edital deriva de múltiplos dispositivos).

export interface EditalAuthoringInput {
  readonly organizationId: number;
  readonly object: string;
  readonly modality: string;
  readonly form: string;
  readonly platform: string | null;
  /** Contexto institucional já montado (DFD/ETP/TR/itens/parâmetros) — o reaproveitamento canônico. */
  readonly sourceContext: EditalSourceContext;
  readonly correlationId: string;
  readonly actorUserId?: number;
  readonly userContext?: { state?: string | null; municipality?: string | null };
  readonly corpus?: OfficialCorpusBuildResult;
  /** Seam determinístico (testes): fornece o OUTPUT ESTRUTURADO do provider (JSON) sem chamar o Engine. */
  readonly invoke?: (prompt: string) => Promise<string>;
}

/** Query determinística de recuperação legal para o Edital (independe de ordem). */
function editalRetrievalQuery(object: string, modality: string): string {
  return `Edital de licitação (modalidade ${modality}): conteúdo obrigatório do instrumento convocatório, ` +
    `condições de participação, julgamento, habilitação, recursos e sanções para "${object}" ` +
    `(Lei 14.133/2021, arts. 25, 33-34, 56, 62-70, 155-156 e 165).`;
}

/** Prompt cognitivo do Edital: estrutura (responseSchema) + CONTEXTO reaproveitado + regra anti-alucinação. */
function editalAuthoringQuery(input: EditalAuthoringInput): string {
  const canon = canonicalSectionsFor("edital").map((s) => `${s.key} (${s.title})`).join("; ");
  return [
    editalRetrievalQuery(input.object, input.modality),
    "",
    "Elabore, em JSON estruturado, a prosa de CADA seção canônica do Edital (NÃO invente seções): " + canon + ".",
    "Reaproveite o CONTEXTO institucional abaixo (DFD, ETP, TR, itens e parâmetros). NÃO reintroduza o que já",
    "consta. Onde um FATO ou DECISÃO do processo faltar, escreva explicitamente '[REVISAR: <o que falta>]' —",
    "JAMAIS invente dados institucionais, prazos não legais, valores, exigências de habilitação técnica ou dispositivos legais.",
    "Regras e prazos fixados pela própria Lei NÃO são lacunas: redija-os por extenso.",
    "NÃO redija quantidades, preços nem valores estimados: o sistema insere o quadro autoritativo de itens e valores.",
    "Cite apenas dispositivos legais REAIS e vigentes; declare as referências jurídicas de forma estruturada.",
    "",
    ...substantiveDraftingInstructions("edital"),
    "",
    ...editalSectionNormativeGuidance(canonicalSectionsFor("edital").map((s) => s.key)),
    "",
    "=== CONTEXTO DO PROCESSO (reaproveitado) ===",
    input.sourceContext.promptContext,
  ].join("\n");
}

/**
 * Gera a autoria estruturada do EDITAL com reaproveitamento de contexto (DFD/ETP/TR/itens/parâmetros) e
 * grounding por evidência (RAG governado). Uma ÚNICA chamada cognitiva via AIExecutionEngine (ou seam
 * `invoke` nos testes). Fail-closed: structured output inválido → AuthoringContractError + proveniência failed.
 */
export async function generateEditalAuthoring(input: EditalAuthoringInput): Promise<StructuredAuthoringResult> {
  const kind: AuthoringKind = "edital";
  const corpus = input.corpus ?? getAuthoringCorpus();
  const index = buildCorpusLegalIndex(corpus);
  const canon = canonicalSectionsFor(kind);

  // 1) Recuperação institucional REAL (RAG governado) → ContextPackage. Reusa o mesmo resolvedor do ETP/TR.
  const contextPackage = resolveInstitutionalContextPackage(corpus, {
    // DOC-QUAL-01 — o tipo da tarefa é o documento REAL: antes "tr" (herdado do TR), o que fazia os eventos de recuperação
    // e o ContextPackage da geração do Edital aparecerem como TR na observabilidade. O `taskType` não filtra a recuperação.
    tenantId: input.organizationId, businessDomain: DOMAIN, taskType: kind,
    query: editalRetrievalQuery(input.object, input.modality), correlationId: input.correlationId,
    userContext: input.userContext, enableSourceScopeRouting: true,
  });

  // 2) Evidências REAIS (fontes vigentes) → fingerprint/contagem (A1). Grounding do Edital é por evidência.
  const grounding = assessGrounding(contextPackage, { minEvidences: 1, minCoverage: 0 });
  const evidenceCount = grounding.evidenceCount;
  const evidenceFingerprint = grounding.evidenceFingerprint;

  // 3) UMA chamada cognitiva → OUTPUT ESTRUTURADO do provider. Fail-closed em output inválido.
  const responseSchema = buildAuthoringResponseSchema(kind);
  const query = editalAuthoringQuery(input);
  const semanticInput: AuthoringFailureSubject = {
    organizationId: input.organizationId, kind, object: input.object,
    correlationId: input.correlationId, actorUserId: input.actorUserId,
  };
  let rawProviderText = "";
  let execution: CognitiveExecution | undefined;
  try {
    if (input.invoke) {
      rawProviderText = await input.invoke(query);
    } else {
      execution = await executeCognitiveTask({
        task: "GENERATE_DOCUMENT", tenantId: input.organizationId,
        userId: String(input.actorUserId ?? "system"), correlationId: input.correlationId,
        query, businessDomain: DOMAIN, contextPackage,
        documentRefs: contextPackage.documents.map((d) => d.documentId),
        lawRefs: contextPackage.citations.map((c) => c.reference),
        evidences: grounding.evidences, evidenceComplete: evidenceCount > 0,
        responseSchema,
      });
      rawProviderText = execution.response.content ?? "";
    }
  } catch (err) {
    if (err instanceof AuthoringContractError) await recordAuthoringContractFailure(semanticInput, err);
    throw err;
  }

  // 4) Parse GOVERNADO do structured output (JSON + Zod + autoridade do servidor). Fail-closed.
  let providerOutput;
  try {
    providerOutput = parseProviderAuthoringOutput(kind, rawProviderText);
  } catch (err) {
    if (err instanceof AuthoringContractError) await recordAuthoringContractFailure(semanticInput, err);
    throw err;
  }
  const fillByKey = new Map<string, ProviderSectionFill>(providerOutput.sections.map((s) => [s.key, s]));

  // 5) Monta seções (autoridade do servidor: key/title/anchor/modo) + prosa do provider sanitizada. Grounding
  // do Edital por EVIDÊNCIA: uma seção produzida está aterrada quando há evidência normativa recuperada e a
  // seção não contém citação rejeitada (não por sub-locator verbatim, que não se aplica ao Edital).
  const rejectedAll: { raw: string; reason: string }[] = [];
  const limitations: string[] = [];
  const hasEvidence = evidenceCount > 0;
  const sections: AuthoredSection[] = canon.map((section) => {
    const fill = fillByKey.get(section.key);
    const contentMode = fill?.contentMode ?? "provided";
    const isProvided = contentMode === "provided";
    const rawProse = isProvided ? (fill?.prose ?? "") : "";
    const cite = validateCitedLegalReferences(index, rawProse);
    rejectedAll.push(...cite.rejected);
    const prose = isProvided ? sanitizeProse(rawProse, cite.rejected).trim() : "";
    const refs = new Map<string, AuthoredLegalReference>();
    for (const r of cite.valid) refs.set(r.locatorId, r);
    if (fill) for (const r of validateProviderRef(index, fill)) refs.set(r.locatorId, r);
    // PROMPT 11 / GOV-003/004 — seção do Edital só é "fundamentada" com ao menos uma referência normativa VALIDADA no corpus (antes
    // bastava existir qualquer evidência recuperada no documento: "Fundamentado" genérico com seções sem referência alguma).
    // PROMPT 14 (Frente F) — cobertura ≠ pertinência: referência que não é da matéria da seção (ex.: só o art. 25 em
    // "Recursos") não a torna "fundamentada"; o servidor vê a limitação com o dispositivo específico esperado.
    const pertinence = assessSectionNormativePertinence(section.key, [...refs.keys()]);
    const grounded = isProvided && hasEvidence && cite.rejected.length === 0 && refs.size > 0 && pertinence !== "generic_only";
    if (isProvided && pertinence === "generic_only") {
      limitations.push(`${section.title}: fundamentação genérica — esperado dispositivo específico (${EDITAL_SECTION_NORMATIVE_BASIS[section.key]?.guidance ?? "da matéria"}).`);
    }
    for (const l of fill?.limitations ?? []) limitations.push(`${section.title}: ${l}`);
    return {
      key: section.key, title: section.title, legalAnchorLabel: section.legalAnchorLabel,
      contentMode, prose: truncate(prose, 8000),
      omissionJustification: isProvided ? "" : truncate((fill?.omissionJustification ?? "").trim(), 8000),
      grounded, legalReferences: [...refs.values()].slice(0, 24),
    };
  });

  // 6) Estado de fundamentação por evidência (honesto): sem evidência → ungrounded; com evidência e sem
  // citação rejeitada → grounded; com evidência mas alguma citação removida → partially_grounded.
  const providedSections = sections.filter((s) => s.contentMode === "provided");
  const ungroundedSections = providedSections.filter((s) => !s.grounded);
  const groundingState: GroundingState = !hasEvidence ? "ungrounded"
    : rejectedAll.length === 0 && ungroundedSections.length === 0 ? "grounded" : "partially_grounded";
  const evidenceComplete = hasEvidence && rejectedAll.length === 0;
  if (hasEvidence && rejectedAll.length === 0 && ungroundedSections.length > 0) {
    limitations.unshift(`Fundamentação parcial: ${ungroundedSections.length} seção(ões) sem referência normativa validada (${ungroundedSections.slice(0, 6).map((s) => s.title).join("; ")}${ungroundedSections.length > 6 ? "; …" : ""}).`);
  }

  if (groundingState === "ungrounded") limitations.unshift("Nenhuma evidência normativa vigente foi recuperada — o Edital exige elaboração/validação pelo servidor.");
  else if (groundingState === "partially_grounded" && rejectedAll.length > 0) limitations.unshift("Fundamentação parcial: uma ou mais citações não puderam ser verificadas e foram removidas.");
  if (input.sourceContext.missing.length > 0) {
    limitations.push(`Informações ausentes no processo (marcadas para revisão): ${missingSourcesText(input.sourceContext.missing)}.`);
  }
  const rejectionCategories = new Set(rejectedAll.map((r) => rejectionCategory(r.reason)));
  for (const cat of rejectionCategories) limitations.push(`Referências jurídicas não verificadas foram removidas da fundamentação (${cat}).`);

  // groundingState do Edital já pertence ao enum do contrato (grounded/partially_grounded/ungrounded).
  const candidate: StructuredAuthoring = {
    contract: AUTHORING_CONTRACT_VERSION, kind, object: truncate(input.object, 500),
    sections, groundingState, evidenceCount,
    evidenceComplete, usedSourceIds: [...grounding.usedSourceIds],
    evidenceFingerprint, corpusFingerprint: grounding.corpusFingerprint,
    limitations: [...new Set(limitations)].slice(0, 24), reviewNotice: REVIEW_NOTICE,
  };
  let structured: StructuredAuthoring;
  try {
    structured = validateStructuredAuthoring(candidate);
  } catch (err) {
    if (err instanceof AuthoringContractError) await recordAuthoringContractFailure(semanticInput, err);
    throw err;
  }

  // 7) Render markdown + quadro autoritativo. As fontes reaproveitadas são proveniência (lineage + tela), não texto do Edital (P3.2).
  const content = [
    renderMarkdown(structured),
    "",
    // P0 piloto — quadro AUTORITATIVO de itens/valores (servidor), idêntico ao do TR. Não é prosa da IA.
    input.sourceContext.authoritativeBlock ?? "",
  ].filter(Boolean).join("\n");

  return {
    content, structured, evidences: grounding.evidences, evidenceComplete,
    groundingState, evidenceFingerprint, corpusFingerprint: grounding.corpusFingerprint,
    contextPackage, execution, rejectedReferences: rejectedAll,
  };
}

/**
 * Helper de teste/seam: constrói um OUTPUT ESTRUTURADO válido do provider (JSON) preenchendo todas as
 * seções canônicas do tipo. `overrides` permite injetar prosa/refs específicas por key (testes A/E/injeção).
 */
export function buildMockProviderAuthoring(
  kind: AuthoringKind,
  overrides: Record<string, { contentMode?: string; prose?: string; omissionJustification?: string; legalReferences?: { identifier: string; diploma?: string }[] }> = {},
): string {
  return JSON.stringify({
    sections: canonicalSectionsFor(kind).map((s) => {
      const o = overrides[s.key];
      const contentMode = o?.contentMode ?? "provided";
      return {
        key: s.key,
        contentMode,
        prose: contentMode === "provided" ? (o?.prose ?? `Conteúdo determinístico para ${s.title.toLowerCase()} (${s.legalAnchorLabel}).`) : "",
        omissionJustification: contentMode === "provided" ? "" : (o?.omissionJustification ?? `Elemento não aplicável ao objeto: justificativa determinística (${s.legalAnchorLabel}).`),
        legalReferences: o?.legalReferences ?? [],
        limitations: [],
      };
    }),
  });
}
