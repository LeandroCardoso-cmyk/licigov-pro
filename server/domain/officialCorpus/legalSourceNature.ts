/**
 * PROMPT 13 / 15.4 — NATUREZA da fonte jurídica recuperada do Official Knowledge Corpus, derivada da classificação CANÔNICA
 * do documento (`OfficialDocument.bindingLevel`, RC-4.9.1). Não é um classificador novo: só traduz o nível de vinculação já
 * registrado na incorporação para o que o servidor/IA precisam saber ao usar a fonte.
 *
 * Antes, toda passagem do corpus chegava à IA e à tela como "norma oficial" — inclusive manuais e orientações do TCU e
 * prejulgados de TCE, que não são lei e cuja aplicabilidade depende da jurisdição. Valor desconhecido ⇒ `referencia`
 * (fail-safe: nunca promovido a vinculante).
 */
import type { BindingLevel } from "./officialDocument";

export type LegalSourceNature = "norma" | "prejulgado_tce" | "orientacao" | "referencia";

export interface LegalSourceNatureInfo {
  readonly nature: LegalSourceNature;
  /** Vinculação normativa geral (só legislação/regulamentação). */
  readonly binding: boolean;
  /** Rótulo curto para citações ("[orientação — não vinculante]"). Vazio para norma. */
  readonly shortLabel: string;
  /** Título da seção em que a fonte é apresentada. */
  readonly heading: string;
}

const INFO: Readonly<Record<LegalSourceNature, LegalSourceNatureInfo>> = {
  norma: {
    nature: "norma", binding: true, shortLabel: "",
    heading: "Normas (legislação e regulamentação vigentes na jurisdição)",
  },
  prejulgado_tce: {
    nature: "prejulgado_tce", binding: false, shortLabel: "prejulgado/jurisprudência de tribunal de contas — aplicável conforme a jurisdição",
    heading: "Prejulgados e jurisprudência de tribunais de contas (não são lei; aplicabilidade conforme a jurisdição do tribunal)",
  },
  orientacao: {
    nature: "orientacao", binding: false, shortLabel: "orientação técnica/manual — não vinculante",
    heading: "Orientações técnicas e manuais (referência; não vinculantes)",
  },
  referencia: {
    nature: "referencia", binding: false, shortLabel: "referência — não vinculante",
    heading: "Outras referências (não vinculantes)",
  },
};

const BY_BINDING: Readonly<Record<BindingLevel, LegalSourceNature>> = {
  mandatory: "norma", prejulgado_tce: "prejulgado_tce", orientacao: "orientacao", referencia: "referencia",
};

export function legalSourceNatureOf(bindingLevel: string | null | undefined): LegalSourceNatureInfo {
  const n = BY_BINDING[(bindingLevel ?? "") as BindingLevel];
  return INFO[n ?? "referencia"];
}

/** Citação acompanhada da natureza quando NÃO é norma (a norma segue com a citação simples). */
export function citationWithNature(citation: string, bindingLevel: string | null | undefined): string {
  const info = legalSourceNatureOf(bindingLevel);
  return info.shortLabel ? `${citation} [${info.shortLabel}]` : citation;
}

export const LEGAL_SOURCE_NATURE_ORDER: readonly LegalSourceNature[] = ["norma", "prejulgado_tce", "orientacao", "referencia"];
export const legalSourceNatureHeading = (n: LegalSourceNature): string => INFO[n].heading;
