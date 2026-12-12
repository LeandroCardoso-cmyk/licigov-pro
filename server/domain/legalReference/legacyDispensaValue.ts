/**
 * Contratação direta LEGADA (catálogo `direct_contract_legal_articles`) — leitura do fundamento e verificação de valor (domínio puro).
 *
 * Histórico: o caminho legado usava `article.includes("75, I")` (casava III e IV) e limites nominais de 2021. A continuidade DOC-MODELS
 * passou a ler o inciso exatamente; a continuidade pós-#389 corrige o enquadramento do VALOR:
 *  - o registro legado "Art. 75, I" do seed MISTURAVA os incisos I e II (LEGAL_REFERENCE_MANIFEST_V1_2026: INCORRECT). Agora o inciso
 *    aplicável vem da NATUREZA do objeto (art. 75, I: obras/serviços de engenharia e manutenção de veículos; II: compras e outros
 *    serviços) — nunca o limite do inciso I para compras ou serviços comuns (`art75ValueAssessment.ts`);
 *  - os demais incisos do art. 75 no seed reproduzem hipóteses de outra lei/numeração (manifesto: INCORRECT, fora da cobertura V1): o
 *    sistema não afirma "sem limite de valor" para eles — registra pendência de fundamento sob revisão, sem bloquear a minuta.
 * Locator lido com o normalizador semântico existente (`legalArticleLocator.ts`).
 */
import { catalogArticleLocator } from "../legalArticleLocator";
import { ART75_LOCATORS, type Art75Assessment, type Art75Inciso, art75AssessmentMessage } from "./art75ValueAssessment";

/** @deprecated use ART75_LOCATORS. Mantido para consumidores existentes. */
export const ART75_VALUE_LOCATORS: Readonly<Record<Art75Inciso, string>> = Object.freeze({ I: ART75_LOCATORS.I, II: ART75_LOCATORS.II });

export type LegacyDispensaLimitRule =
  | { readonly kind: "VALUE_INCISO"; readonly inciso: Art75Inciso; readonly canonicalLocator: string }
  | { readonly kind: "LEGACY_UNDER_REVIEW"; readonly inciso: string }
  | { readonly kind: "UNRECOGNIZED"; readonly reason: string };

export function legacyDispensaLimitRule(article: { readonly article: string; readonly inciso?: string | null }): LegacyDispensaLimitRule {
  const loc = catalogArticleLocator(article);
  if (!loc || loc.article !== "75" || !loc.inciso) {
    return { kind: "UNRECOGNIZED", reason: `artigo "${article.article}" não é um inciso do art. 75 reconhecível` };
  }
  const declared = article.inciso?.trim().toUpperCase() || null;
  if (declared && declared !== loc.inciso) return { kind: "UNRECOGNIZED", reason: `inciso registrado (${declared}) diverge do artigo (${article.article})` };
  if (loc.inciso === "I" || loc.inciso === "II") return { kind: "VALUE_INCISO", inciso: loc.inciso, canonicalLocator: ART75_LOCATORS[loc.inciso] };
  return { kind: "LEGACY_UNDER_REVIEW", inciso: loc.inciso };
}

export type LegacyDispensaValueCheck =
  | { readonly status: "ART75_VALOR"; readonly assessment: Art75Assessment }
  | { readonly status: "FUNDAMENTO_LEGADO_SOB_REVISAO"; readonly inciso: string }
  | { readonly status: "ARTIGO_NAO_RECONHECIDO"; readonly reason: string };

/** Bloqueia apenas o comprovadamente incorreto; pendências não impedem a elaboração da minuta. */
export function legacyCheckBlocks(c: LegacyDispensaValueCheck): boolean {
  return c.status === "ARTIGO_NAO_RECONHECIDO" || (c.status === "ART75_VALOR" && c.assessment.blocking);
}

export function legacyDispensaValueMessage(c: LegacyDispensaValueCheck, valueCents: number): string {
  switch (c.status) {
    case "ART75_VALOR": return art75AssessmentMessage(c.assessment, valueCents);
    case "FUNDAMENTO_LEGADO_SOB_REVISAO":
      return `O registro "Art. 75, ${c.inciso}" do catálogo legado diverge da Lei 14.133/2021 (catálogo sob revisão jurídica): confirme o fundamento; nenhum enquadramento de valor foi afirmado.`;
    case "ARTIGO_NAO_RECONHECIDO": return `Fundamentação não reconhecida para verificação de valor: ${c.reason}.`;
  }
}

const ART75_I_CORRECTED = Object.freeze({
  summary: "Dispensa em razão do valor — obras e serviços de engenharia ou serviços de manutenção de veículos automotores (valor inferior ao limite vigente)",
  description: `Art. 75. É dispensável a licitação:

I - para contratação que envolva valores inferiores a R$ 100.000,00 (cem mil reais), no caso de obras e serviços de engenharia ou de serviços de manutenção de veículos automotores;

(Valor nominal da redação original; o limite aplicável é o vigente, atualizado por decreto — art. 182. Compras e outros serviços: art. 75, II.)`,
});

/**
 * Correção NA LEITURA dos registros legados já gravados (nenhuma escrita no banco; documentos históricos intactos):
 * "Art. 75, I" passa a ser apresentado só com o inciso I (o registro antigo misturava I e II, com valores invertidos) e sem teto
 * próprio (`valueLimit` null — o limite é o governado); os demais incisos do art. 75 do seed são sinalizados como sob revisão.
 */
export function correctLegacyLegalArticle<T extends { article: string; inciso?: string | null; summary: string; description: string; valueLimit?: number | null }>(row: T): T {
  const rule = legacyDispensaLimitRule(row);
  if (rule.kind === "VALUE_INCISO" && rule.inciso === "I" && !row.summary.startsWith("Dispensa em razão do valor")) {
    return { ...row, ...ART75_I_CORRECTED, valueLimit: null };
  }
  if (rule.kind === "VALUE_INCISO") return { ...row, valueLimit: null };
  if (rule.kind === "LEGACY_UNDER_REVIEW" && !row.summary.startsWith("[Sob revisão")) {
    return { ...row, summary: `[Sob revisão jurídica — diverge da Lei 14.133/2021] ${row.summary}` };
  }
  return row;
}
