/**
 * RC-4.1 → A3 — Assistente de Enquadramento Legal via **Cognitive Kernel**.
 *
 * MIGRADO (A3 — Cognitive Authoring Extension & Legacy Chain Retirement): este serviço
 * NÃO usa mais `invokeLLM`. Ele solicita a Cognitive Task `DIRECT_PROCUREMENT_REASONING`
 * (domínio contratacao_direta) ao AIExecutionEngine (`executeCognitiveTask`) — provider,
 * modelo (pinado), proveniência (A1), replay e o prompt tipado são governados pelo Kernel.
 * O structured output é declarado por `responseSchema`; a validação de citações legais
 * permanece obrigatória e fail-closed (nunca emite artigo inexistente).
 *
 * Multi-tenant: `tenantId` (organizationId), `correlationId` e o ator (userId) são
 * obrigatórios e fluem do router (`tenantProcedure`) para o Kernel.
 */
import { executeCognitiveTask } from "./aiExecutionEngine";
import * as db from "../db";
import { validateLegalCitations } from "./legalValidation";
import { z } from "zod";
import { findUniqueLegalArticle } from "../domain/legalArticleLocator";
import { brasiliaDateIso } from "../domain/brazilianDateTime";
import {
  legacyCheckBlocks, legacyDispensaLimitRule, legacyDispensaValueMessage, type LegacyDispensaValueCheck,
} from "../domain/legalReference/legacyDispensaValue";
import { annualValueIssue, LegalReferenceError } from "../domain/legalReference/readiness";
import {
  ART75_LOCATORS, ART75_NATURE_INCISO, assessArt75Value, priorSums, recordedNature, recordedManagingUnit,
  type Art75Assessment, type Art75Inciso, type Art75ObjectNature, type Art75Parameter, type Art75QualifiedEntity,
} from "../domain/legalReference/art75ValueAssessment";

/**
 * A3 — Validação ESTRITA (autoridade final) da resposta de DIRECT_PROCUREMENT_REASONING.
 * O response schema do provider apenas ORIENTA a geração; o Zod é a autoridade de validação.
 */
const legalArticleResponseSchema = z
  .object({
    articleNumber: z.string().min(1),
    articleType: z.enum(["dispensa", "inexigibilidade"]),
    confidence: z.number().min(0).max(100),
    reasoning: z.string().min(1),
    warnings: z.array(z.string()),
    requiredDocuments: z.array(z.string()),
  })
  .strict();

/** Boundary institucional obrigatório propagado do router (`tenantProcedure`). */
export interface LegalFrameworkMeta {
  organizationId: number;
  correlationId: string;
  userId: number;
}

/**
 * Assistente de Enquadramento Legal com IA
 * Analisa a situação descrita e sugere o artigo legal aplicável (Art. 74 ou 75 da Lei 14.133/2021)
 */

interface SuggestLegalArticleParams {
  situation: string; // Descrição da situação pelo usuário
  object: string; // Objeto da contratação
  estimatedValue: number; // Valor estimado em centavos
  urgency?: string; // Nível de urgência (opcional)
  hasExclusiveSupplier?: boolean; // Se há fornecedor exclusivo (opcional)
  /** Data de resolução temporal (ISO YYYY-MM-DD). Explícita no boundary; nunca "hoje" implícito no domínio. */
  asOfDate?: string;
}

/** JSON Schema da sugestão de artigo que o provider DEVE preencher (o servidor revalida). */
export const LEGAL_ARTICLE_SCHEMA = {
  name: "legal_article_suggestion",
  schema: {
    type: "object",
    properties: {
      articleNumber: { type: "string" },
      articleType: { type: "string", enum: ["dispensa", "inexigibilidade"] },
      confidence: { type: "number" },
      reasoning: { type: "string" },
      warnings: { type: "array", items: { type: "string" } },
      requiredDocuments: { type: "array", items: { type: "string" } },
    },
    required: ["articleNumber", "articleType", "confidence", "reasoning", "warnings", "requiredDocuments"],
    additionalProperties: false,
  },
} as const;

/**
 * A3-RD1 — saída GOVERNADA. Identidade explícita do domínio governado (legalReferenceEntryId,
 * canonicalLocator, referenceSetVersion) — NUNCA reutiliza o `legalArticleId` legado.
 * `suggestedDocuments` é ASSISTIVO (não autoritativo); `requiresHumanValidation` sempre true.
 */
export interface GovernedLegalArticleSuggestion {
  legalReferenceEntryId: number;
  canonicalLocator: string;
  referenceSetVersion: number;
  articleType: "dispensa" | "inexigibilidade";
  articleNumber: string; // display canônico (ex.: "Art. 75, I")
  confidence: number;
  reasoning: string;
  warnings: string[];
  requiresHumanValidation: true;
  suggestedDocuments: string[]; // assistivo — requer validação humana; não é obrigação legal
  resolvedValueCents: number | null; // limite vigente resolvido do value override governado
}

/**
 * A3-RD1 — Sugere artigo legal a partir do REFERENCE SET GOVERNADO (readiness fail-closed):
 * set ativo aprovado → entries dentro da cobertura → valores resolvidos na data → prompt →
 * Cognitive Kernel → Zod strict → casamento por locator canônico → autoridade do set governado.
 * NÃO usa mais o catálogo legado `getLegalArticles()` nem valores/exemplos ungoverned.
 * Fail-closed se não houver set ativo aprovado (comportamento correto até a ativação humana).
 */
export async function suggestLegalArticle(
  params: SuggestLegalArticleParams,
  meta: LegalFrameworkMeta
): Promise<GovernedLegalArticleSuggestion> {
  const { situation, object, estimatedValue, urgency, hasExclusiveSupplier } = params;
  const asOfDate = params.asOfDate ?? brasiliaDateIso();

  // Catálogo GOVERNADO vigente na data (fail-closed via readiness se set ausente/não aprovado).
  const catalog = await db.getGovernedCatalog(asOfDate);

  // Contexto para a IA: SOMENTE dados governados (display canônico, hipótese verificada, valor resolvido).
  const articlesContext = catalog.items
    .map((i) =>
      `${i.canonicalDisplay} (${i.procurementType}): ${i.hypothesisSummary}\n` +
      (i.valueCents != null
        ? `Limite de valor vigente em ${asOfDate} (a contratação precisa ser de valor INFERIOR a ele): R$ ${(i.valueCents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`
        : i.valueIssue
          ? `Limite de valor: EXISTE, mas NÃO está verificado para ${asOfDate} (${i.valueIssue}). Não informe valor de limite nem afirme que o valor se enquadra; registre a pendência em "warnings".`
          : `Limite de valor: não se aplica (sem limite governado)`)
    )
    .join("\n---\n");

  const valueInReais = estimatedValue / 100;

  const query = `Analise a situação de contratação direta e sugira o artigo legal mais adequado dentre os DADOS DE REFERÊNCIA GOVERNADOS abaixo (Lei 14.133/2021).

**DADOS DE REFERÊNCIA GOVERNADOS (autoridade oficial):**
${articlesContext}

**SITUAÇÃO DESCRITA PELO USUÁRIO:**
- Objeto da contratação: ${object}
- Valor estimado: R$ ${valueInReais.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
- Situação: ${situation}
${urgency ? `- Urgência: ${urgency}` : ""}
${hasExclusiveSupplier !== undefined ? `- Fornecedor exclusivo: ${hasExclusiveSupplier ? "Sim" : "Não"}` : ""}

**DIRETRIZES:**
- Escolha APENAS um dos dispositivos listados acima; use "articleNumber" no display exato mostrado (ex.: "Art. 75, I").
- Baseie-se EXCLUSIVAMENTE nos dados governados acima — NÃO use limites, hipóteses ou exemplos de memória.
- "warnings": alertas relevantes (prazos, limites, condições).
- "requiredDocuments": documentos SUGERIDOS (assistivos, a validar por humano — não são obrigação legal).
- "articleType" deve ser "dispensa" ou "inexigibilidade"; "confidence" entre 0 e 100.`;

  const execution = await executeCognitiveTask({
    task: "DIRECT_PROCUREMENT_REASONING",
    tenantId: meta.organizationId,
    userId: String(meta.userId),
    correlationId: meta.correlationId,
    businessDomain: "contratacao_direta",
    query,
    responseSchema: LEGAL_ARTICLE_SCHEMA,
  });

  // Validação ESTRITA server-side (autoridade final): fail-closed em qualquer desvio de contrato.
  let parsed: z.infer<typeof legalArticleResponseSchema>;
  try {
    parsed = legalArticleResponseSchema.parse(JSON.parse(execution.response.content || "{}"));
  } catch {
    throw new Error("Sugestão de artigo inválida (estrutura fora do contrato).");
  }

  // Casamento SEMÂNTICO por locator contra o catálogo GOVERNADO (não fuzzy). Exatamente 1 → aceito.
  const match = findUniqueLegalArticle(
    catalog.items.map((i) => ({ ...i, article: i.canonicalDisplay })),
    parsed.articleNumber,
  );
  if (match.status === "malformed") throw new Error(`Número de artigo inválido na sugestão: ${parsed.articleNumber}`);
  if (match.status === "not_found") throw new Error(`Artigo sugerido fora do reference set governado: ${parsed.articleNumber}`);
  if (match.status === "ambiguous") throw new Error(`Artigo sugerido ambíguo no reference set: ${parsed.articleNumber}`);

  // Autoridade do REFERENCE SET: identidade/type/display/valor vêm do registro governado (nunca da IA).
  const matched = match.item;
  if (parsed.articleType !== matched.procurementType) {
    throw new Error(`Tipo divergente do reference set para ${matched.canonicalDisplay}: IA="${parsed.articleType}" vs governado="${matched.procurementType}".`);
  }

  // A pendência do limite é determinística: não depende de a IA tê-la mencionado.
  const limitWarning = matched.valueIssue ? [`Limite de ${matched.canonicalDisplay} não verificado para ${asOfDate}: ${matched.valueIssue}.`] : [];

  return {
    legalReferenceEntryId: matched.legalReferenceEntryId,
    canonicalLocator: matched.canonicalLocator,
    referenceSetVersion: catalog.referenceSetVersion,
    articleType: matched.procurementType, // autoridade do set governado
    articleNumber: matched.canonicalDisplay, // display canônico governado
    confidence: parsed.confidence,
    reasoning: parsed.reasoning,
    warnings: [...limitWarning, ...parsed.warnings],
    requiresHumanValidation: true,
    suggestedDocuments: parsed.requiredDocuments, // assistivo (não autoritativo)
    resolvedValueCents: matched.valueCents,
  };
}

/**
 * A3-RD1 — Entrada da justificativa com resolução de autoridade legal em DOIS DOMÍNIOS DISJUNTOS:
 *  - GOVERNADO (preferencial): `canonicalLocator` (+ `asOfDate` opcional) → resolvido no reference
 *    set ativo aprovado via `resolveGovernedReference`; autoridade/valor vêm do registro governado.
 *  - LEGADO (compatibilidade): `articleId` → catálogo legado `getLegalArticleById`.
 * Os dois caminhos são MUTUAMENTE EXCLUSIVOS; IDs nunca são misturados. Se ambos forem informados,
 * o governado tem precedência e o `articleId` é ignorado (nunca combinado).
 */
export type GenerateJustificationParams =
  & { object: string; situation: string; estimatedValue: number }
  & (
      | { canonicalLocator: string; asOfDate?: string; articleId?: undefined }
      | { articleId: number; canonicalLocator?: undefined; asOfDate?: undefined }
    );

/** Contexto legal normalizado (display + descrição) resolvido de um único domínio de autoridade. */
interface ResolvedLegalContext {
  readonly display: string;
  readonly description: string;
}

/**
 * A3-RD1 — Gera justificativa inicial para a contratação direta.
 * Resolve a autoridade legal a partir do domínio GOVERNADO (canonicalLocator) ou, como
 * compatibilidade, do catálogo LEGADO (articleId). A geração passa pelo Cognitive Kernel e a
 * validação de citações permanece fail-closed.
 */
export async function generateJustification(
  params: GenerateJustificationParams,
  meta: LegalFrameworkMeta
): Promise<string> {
  const { object, situation, estimatedValue } = params;

  // Resolução de autoridade em DOMÍNIO ÚNICO (governado preferencial; legado como compatibilidade).
  let legal: ResolvedLegalContext;
  let limitUnverified = false;
  if (params.canonicalLocator) {
    const asOfDate = params.asOfDate ?? brasiliaDateIso();
    const resolved = await db.resolveGovernedReference(params.canonicalLocator, asOfDate);
    const issue = resolved.valueCents != null && resolved.override ? annualValueIssue(resolved.override, asOfDate) : null;
    limitUnverified = issue != null;
    legal = {
      display: resolved.entry.canonicalDisplay,
      description:
        `${resolved.entry.hypothesisSummary}` +
        (issue
          ? `\nLimite de valor: NÃO VERIFICADO para ${asOfDate} (${issue}).`
          : resolved.valueCents != null
          ? `\nLimite de valor vigente em ${asOfDate}; a contratação precisa ser de valor INFERIOR a ele (reference set v${resolved.referenceSetVersion}): R$ ${(resolved.valueCents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`
          : ""),
    };
  } else {
    // Caminho LEGADO (consumidores antigos): NUNCA busca autoridade governada aqui.
    if (params.articleId == null) {
      throw new Error("Informe canonicalLocator (governado) ou articleId (legado).");
    }
    const article = await db.getLegalArticleById(params.articleId);
    if (!article) {
      throw new Error("Artigo legal não encontrado");
    }
    legal = {
      display: `${article.article} ${article.inciso || ""}`.trim() + `: ${article.summary}`,
      description: article.description,
    };
  }

  const valueInReais = estimatedValue / 100;

  const query = `Elabore uma justificativa técnica e jurídica COMPLETA para a contratação direta.

**ARTIGO LEGAL APLICÁVEL:**
${legal.display}
Descrição: ${legal.description}

**DADOS DA CONTRATAÇÃO:**
- Objeto: ${object}
- Valor estimado: R$ ${valueInReais.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
- Situação: ${situation}

**ESTRUTURA OBRIGATÓRIA:**

1. **INTRODUÇÃO**
   - Apresentar o objeto da contratação
   - Citar o artigo legal aplicável

2. **FUNDAMENTAÇÃO LEGAL**
   - Explicar detalhadamente por que o artigo se aplica
   - Citar a Lei 14.133/2021 e outros normativos relevantes

3. **JUSTIFICATIVA TÉCNICA**
   - Explicar a necessidade da contratação
   - Descrever as características do objeto
   - Justificar a escolha do fornecedor (se inexigibilidade)

4. **ANÁLISE DE VALOR**
   - ${limitUnverified
    ? "O limite legal do exercício NÃO está verificado: não cite valor de limite nem afirme enquadramento; escreva [REVISAR: conferir o limite vigente do art. 75]"
    : "Confrontar o valor com o limite informado acima, quando houver (o valor precisa ser inferior a ele); sem limite informado, não citar valor de limite"}
   - Justificar a razoabilidade do preço

5. **CONCLUSÃO**
   - Resumir os pontos principais
   - Afirmar a legalidade da contratação

**IMPORTANTE:**
- Use linguagem formal e técnica
- Cite a legislação aplicável
- Seja objetivo mas completo
- Formate em Markdown com títulos e subtítulos
- Mínimo 500 palavras`;

  const execution = await executeCognitiveTask({
    task: "DIRECT_PROCUREMENT_REASONING",
    tenantId: meta.organizationId,
    userId: String(meta.userId),
    correlationId: meta.correlationId,
    businessDomain: "contratacao_direta",
    query,
    responseType: "text",
    maxOutputTokens: 2048,
  });

  const content = execution.response.content || "";

  // VALIDAÇÃO DE ARTIGOS LEGAIS (Auditoria Técnica - Item 6.5)
  const validation = validateLegalCitations(content);
  
  if (!validation.isValid) {
    console.error("[Legal Framework] Artigos inválidos:", validation.invalidArticles);
    throw new Error(
      `Justificativa contém citações legais inválidas:\n${validation.warnings.join('\n')}\n\n` +
      `Por favor, gere novamente a justificativa.`
    );
  }
  
  console.info("[Legal Framework] Justificativa validada com sucesso");
  
  return content;
}

/**
 * A3-RD1 — Validação de valor GOVERNADA (autoridade oficial via value override do reference set).
 * Resolve o limite vigente na data para o `canonicalLocator` e compara o valor estimado. Fail-closed:
 * qualquer falha de readiness (set ausente/não aprovado, locator fora da cobertura, ausência de
 * override) propaga o `LegalReferenceError` — nunca cai em limite hardcoded. Inexigibilidade e
 * dispensas sem limite governado (valueCents = null) → sem restrição de valor.
 */
export async function validateGovernedValue(params: {
  canonicalLocator: string;
  estimatedValue: number; // centavos
  asOfDate?: string;
}): Promise<{ isValid: boolean; message: string; limitCents: number | null; referenceSetVersion: number }> {
  const asOfDate = params.asOfDate ?? brasiliaDateIso();
  const resolved = await db.resolveGovernedReference(params.canonicalLocator, asOfDate);
  const limitCents = resolved.valueCents;
  const issue = limitCents != null && resolved.override ? annualValueIssue(resolved.override, asOfDate) : null;
  if (issue) throw new LegalReferenceError("ANNUAL_UPDATE_NOT_CONFIRMED", `${resolved.entry.canonicalDisplay}: ${issue}.`);

  if (limitCents == null) {
    return {
      isValid: true,
      message: `${resolved.entry.canonicalDisplay}: sem limite de valor governado aplicável.`,
      limitCents: null,
      referenceSetVersion: resolved.referenceSetVersion,
    };
  }

  const valueInReais = params.estimatedValue / 100;
  const limitInReais = limitCents / 100;
  if (params.estimatedValue >= limitCents) { // art. 75: "valores INFERIORES a" — comparação estrita
    return {
      isValid: false,
      message: `Valor estimado (R$ ${valueInReais.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}) não é inferior ao limite vigente de ${resolved.entry.canonicalDisplay} (R$ ${limitInReais.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}, reference set v${resolved.referenceSetVersion}).`,
      limitCents,
      referenceSetVersion: resolved.referenceSetVersion,
    };
  }
  return {
    isValid: true,
    message: `Valor inferior ao limite vigente de ${resolved.entry.canonicalDisplay} (reference set v${resolved.referenceSetVersion}).`,
    limitCents,
    referenceSetVersion: resolved.referenceSetVersion,
  };
}

/**
 * RH-01 / GOV-053 / GOV-055 / IA-048 — PARÂMETRO NORMATIVO de valor (limite legal) resolvido de forma DETERMINÍSTICA no
 * conjunto de referência governado (mesmo mecanismo de `validateGovernedValue`), na DATA de referência informada:
 * fonte oficial (ato que fixou/atualizou o valor), dispositivo, vigência e versão do conjunto. Fail-closed SEM valor
 * inventado: conjunto ausente/não aprovado, data fora da vigência coberta (ex.: exercício anterior ao conjunto vigente),
 * locator fora da cobertura ou override ausente ⇒ `indisponivel` com o motivo. Nunca há limite hardcoded aqui.
 * Parâmetro normativo ≠ valor factual da contratação (declarado/importado/calculado/comprovado).
 */
export type NormativeLimit =
  | {
      readonly status: "verificado"; readonly canonicalLocator: string; readonly display: string; readonly asOfDate: string;
      readonly valueCents: number; readonly effectiveFrom: string; readonly effectiveTo: string | null;
      readonly sourceIdentifier: string; readonly sourceUrl: string; readonly referenceSetVersion: number;
    }
  | { readonly status: "sem_limite"; readonly canonicalLocator: string; readonly display: string; readonly asOfDate: string; readonly referenceSetVersion: number }
  | { readonly status: "indisponivel"; readonly canonicalLocator: string; readonly asOfDate: string; readonly reasonCode: string; readonly reason: string };

export async function resolveNormativeLimit(canonicalLocator: string, asOfDate: string): Promise<NormativeLimit> {
  try {
    if (canonicalLocator === ART75_LOCATORS.PAR7) {
      // Não é hipótese de contratação direta: o valor vem de `referenceValues` do conjunto ativo (ausente no V1 ⇒ indisponível, como antes).
      const { value, referenceSetVersion } = await db.resolveGovernedValue(canonicalLocator, asOfDate);
      return {
        status: "verificado", canonicalLocator, display: value.display, asOfDate, valueCents: value.valueCents, effectiveFrom: value.effectiveFrom,
        effectiveTo: value.effectiveTo, sourceIdentifier: value.sourceIdentifier, sourceUrl: value.sourceUrl, referenceSetVersion,
      };
    }
    const r = await db.resolveGovernedReference(canonicalLocator, asOfDate);
    if (r.valueCents == null) {
      return { status: "sem_limite", canonicalLocator, display: r.entry.canonicalDisplay, asOfDate, referenceSetVersion: r.referenceSetVersion };
    }
    const o = r.override ?? null;
    if (!o || !o.sourceIdentifier || !o.sourceUrl) {
      return { status: "indisponivel", canonicalLocator, asOfDate, reasonCode: "LEGAL_REFERENCE_SOURCE_UNVERIFIED", reason: "o valor governado não tem fonte oficial registrada" };
    }
    const pending = annualValueIssue(o, asOfDate);
    if (pending) return { status: "indisponivel", canonicalLocator, asOfDate, reasonCode: "ANNUAL_UPDATE_NOT_CONFIRMED", reason: pending };
    return {
      status: "verificado", canonicalLocator, display: r.entry.canonicalDisplay, asOfDate, valueCents: r.valueCents,
      effectiveFrom: o.effectiveFrom, effectiveTo: o.effectiveTo ?? null, sourceIdentifier: o.sourceIdentifier, sourceUrl: o.sourceUrl,
      referenceSetVersion: r.referenceSetVersion,
    };
  } catch (e) {
    const code = (e as { code?: string }).code ?? "LEGAL_REFERENCE_UNAVAILABLE";
    const reason = code === "LEGAL_REFERENCE_VERSION_GAP"
      ? `não há conjunto de referência verificado vigente em ${asOfDate}`
      : code === "LEGAL_REFERENCE_SET_MISSING" ? "não há conjunto de referência aprovado e ativo neste ambiente"
      : code === "ANNUAL_UPDATE_NOT_CONFIRMED" ? (e as Error).message
      : "o conjunto de referência vigente não pôde ser conferido";
    return { status: "indisponivel", canonicalLocator, asOfDate, reasonCode: code, reason };
  }
}

/** Parâmetro normativo do conjunto governado no formato do domínio do art. 75 (sem limite governado ⇒ indisponível, nunca presumido). */
function toArt75Parameter(r: NormativeLimit): Art75Parameter {
  if (r.status === "verificado") return { status: "verificado", valueCents: r.valueCents, effectiveFrom: r.effectiveFrom, sourceIdentifier: r.sourceIdentifier };
  if (r.status === "sem_limite") return { status: "indisponivel", reasonCode: "LEGAL_REFERENCE_NO_VALUE", reason: "o conjunto vigente não registra valor para o dispositivo" };
  return { status: "indisponivel", reasonCode: r.reasonCode, reason: r.reason };
}

export interface Art75Context {
  readonly nature: Art75ObjectNature | null;
  readonly qualifiedEntity?: Art75QualifiedEntity | null;
  /** Tenant para o somatório do § 1º; sem ele o somatório fica NAO_APURADO (pendência). */
  readonly organizationId?: number | null;
  readonly excludeDirectContractId?: number;
  /** Unidade gestora declarada (art. 75, § 1º). Sem ela não há enquadramento positivo do somatório. */
  readonly managingUnit?: string | null;
}

/** Inciso efetivo (I/II) de um registro anterior, para o somatório: governado pelo locator; legado "Art. 75, I" misturava I e II ⇒ null. */
function priorInciso(row: { legalReferenceLocator: string | null; legacyArticle: string | null }): Art75Inciso | null | "NAO_VALOR" {
  if (row.legalReferenceLocator === ART75_LOCATORS.I) return "I";
  if (row.legalReferenceLocator === ART75_LOCATORS.II) return "II";
  if (row.legalReferenceLocator) return "NAO_VALOR";
  if (!row.legacyArticle) return "NAO_VALOR";
  const rule = legacyDispensaLimitRule({ article: row.legacyArticle });
  return rule.kind === "VALUE_INCISO" ? null : "NAO_VALOR";
}

/**
 * Avaliação do art. 75 (I/II) com parâmetros governados do exercício e somatório do § 1º apurado no tenant.
 * Toda leitura é escopada por `organizationId`; nada é gravado.
 */
export async function assessArt75(declaredInciso: Art75Inciso, valueCents: number, asOfDate: string, ctx: Art75Context): Promise<Art75Assessment> {
  const nature = ctx.nature;
  const applicable = nature ? ART75_NATURE_INCISO[nature] : null;
  const resolveNeeded = applicable != null && applicable === declaredInciso;
  // sem natureza: o limite do inciso DECLARADO serve só de teto (bloqueia valor igual/acima; nunca enquadra positivamente)
  const limitInciso: Art75Inciso | null = resolveNeeded ? applicable! : nature == null ? declaredInciso : null;
  const limit = limitInciso ? toArt75Parameter(await resolveNormativeLimit(ART75_LOCATORS[limitInciso], asOfDate)) : null;
  const par7 = resolveNeeded && nature === "MANUTENCAO_VEICULOS" ? toArt75Parameter(await resolveNormativeLimit(ART75_LOCATORS.PAR7, asOfDate)) : null;
  let priorSameNatureCents: number | null = null;
  let priorUnclassifiedCents = 0;
  let priorSameIncisoOtherClassesCents = 0;
  if (resolveNeeded && ctx.organizationId != null) {
    const rows = await db.listDispensasForExerciseYear(ctx.organizationId, Number(asOfDate.slice(0, 4)), ctx.excludeDirectContractId);
    if (rows) {
      const mapped = rows.flatMap((r) => {
        const inc = priorInciso(r);
        return inc === "NAO_VALOR" ? [] : [{ valueCents: r.value, inciso: inc, nature: recordedNature(r.metadata), managingUnit: recordedManagingUnit(r.metadata) }];
      });
      const sums = priorSums(mapped, nature!); // unidade declarada não exclui registros (identidade textual não verificada)
      priorSameIncisoOtherClassesCents = sums.sameIncisoOtherClassesCents;
      priorSameNatureCents = sums.sameNatureCents;
      priorUnclassifiedCents = sums.unclassifiedCents;
    }
  }
  return assessArt75Value({
    declaredInciso, nature, valueCents, asOfDate, limit, par7, priorSameNatureCents, priorUnclassifiedCents,
    qualifiedEntity: ctx.qualifiedEntity ?? null, priorSameIncisoOtherClassesCents, managingUnit: ctx.managingUnit ?? null,
  });
}

/** Locator governado ⇒ inciso de valor do art. 75 (ou null para os demais dispositivos). */
export function governedArt75Inciso(canonicalLocator: string): Art75Inciso | null {
  return canonicalLocator === ART75_LOCATORS.I ? "I" : canonicalLocator === ART75_LOCATORS.II ? "II" : null;
}

/**
 * Verificação de valor do caminho LEGADO de contratação direta (catálogo `direct_contract_legal_articles`).
 * Inciso aplicável pela NATUREZA do objeto; limite vigente governado do exercício; somatório do § 1º; pendências não bloqueiam.
 */
export async function checkLegacyDispensaValue(
  article: { readonly article: string; readonly inciso?: string | null; readonly summary?: string | null },
  valueCents: number,
  asOfDate: string = brasiliaDateIso(),
  ctx: Art75Context = { nature: null },
): Promise<LegacyDispensaValueCheck> {
  const rule = legacyDispensaLimitRule(article);
  if (rule.kind === "UNRECOGNIZED") return { status: "ARTIGO_NAO_RECONHECIDO", reason: rule.reason };
  if (rule.kind === "LEGACY_UNDER_REVIEW") return { status: "FUNDAMENTO_LEGADO_SOB_REVISAO", inciso: rule.inciso };
  // registro misto: inciso pela natureza; sem natureza, o teto é o do inciso I (o maior — nunca enquadra positivamente)
  const declared: Art75Inciso = rule.kind === "VALUE_BY_NATURE" ? (ctx.nature ? ART75_NATURE_INCISO[ctx.nature] : "I") : rule.inciso;
  return { status: "ART75_VALOR", assessment: await assessArt75(declared, valueCents, asOfDate, ctx) };
}

const CATEGORY_NATURE: Readonly<Record<"obras" | "servicos" | "compras", Art75ObjectNature | null>> = Object.freeze({
  obras: "OBRA_ENGENHARIA", compras: "COMPRA",
  servicos: null, // ambíguo: serviço de engenharia, manutenção de veículos (inciso I) ou outro serviço (inciso II) — nunca presumido
});

/**
 * @legacy — consumidor `directContracts.assistant.validateValue`. Mantém { isValid, message, limit? }. A natureza explícita prevalece;
 * sem ela, `category` só classifica obras (I) e compras (II) — "serviços" fica pendente de classificação (nunca o limite do inciso I).
 */
export async function validateValue(params: {
  articleId: number;
  articleType: "dispensa" | "inexigibilidade";
  estimatedValue: number;
  category: "obras" | "servicos" | "compras";
  objectNature?: Art75ObjectNature;
  qualifiedEntity?: Art75QualifiedEntity;
  asOfDate?: string;
  organizationId?: number | null;
}): Promise<{ isValid: boolean; message: string; limit?: number; check?: LegacyDispensaValueCheck }> {
  if (params.articleType === "inexigibilidade") return { isValid: true, message: "Inexigibilidade não possui limite de valor." };
  const article = await db.getLegalArticleById(params.articleId);
  if (!article) return { isValid: false, message: "Artigo legal não encontrado." };
  const check = await checkLegacyDispensaValue(article, Math.round(params.estimatedValue), params.asOfDate ?? brasiliaDateIso(), {
    nature: params.objectNature ?? CATEGORY_NATURE[params.category],
    qualifiedEntity: params.qualifiedEntity ?? null,
    organizationId: params.organizationId ?? null,
  });
  const message = legacyDispensaValueMessage(check, params.estimatedValue);
  const limit = check.status === "ART75_VALOR" && check.assessment.limitCents != null ? check.assessment.limitCents : undefined;
  return { isValid: !legacyCheckBlocks(check), message, ...(limit != null ? { limit } : {}), check };
}
