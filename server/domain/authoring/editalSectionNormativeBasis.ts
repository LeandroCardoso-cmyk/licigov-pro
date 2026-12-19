/**
 * PROMPT 14 — Frente F — PERTINÊNCIA normativa por seção do Edital (Lei nº 14.133/2021).
 *
 * Defeito de homologação: seções de modo de disputa, julgamento, habilitação, recursos, sanções, adjudicação,
 * contratação e impugnações citavam repetidamente o art. 25 (conteúdo do edital) em vez do dispositivo ESPECÍFICO da
 * matéria — e mesmo assim eram exibidas como "Fundamentado". A existência formal de uma referência não comprova sua
 * pertinência semântica.
 *
 * Este módulo é a base DETERMINÍSTICA (puro, sem rede) de duas coisas:
 *   1. orientação ao provider: o dispositivo específico de cada seção (prompt);
 *   2. verificação de pertinência: uma seção só é "fundamentada" quando cita ao menos um dispositivo PERTINENTE à
 *      matéria; citar apenas o art. 25 numa seção com dispositivo específico é "genérico" (cobertura ≠ pertinência).
 *
 * Escopo: normas NACIONAIS vinculantes (Lei 14.133/2021; LC 123/2006 para ME/EPP). Regulamentos locais, jurisprudência e
 * orientações de tribunais de contas NÃO entram aqui (natureza e jurisdição distintas; nunca tratadas como lei).
 * Isto NÃO é revisão jurídica: "pertinente" significa apenas "cita o dispositivo da matéria".
 */

export interface SectionNormativeBasis {
  /** Artigos da Lei 14.133/2021 pertinentes à matéria da seção. */
  readonly lei14133: readonly number[];
  /** Artigos da LC 123/2006 pertinentes (ME/EPP), quando aplicável. */
  readonly lc123?: readonly number[];
  /** Orientação curta para o provider (dispositivos por extenso). */
  readonly guidance: string;
}

const range = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** Base normativa por chave canônica de seção do Edital (EDITAL_CANONICAL_SECTIONS). */
export const EDITAL_SECTION_NORMATIVE_BASIS: Readonly<Record<string, SectionNormativeBasis>> = Object.freeze({
  preambulo: { lei14133: [25, 17, 54], guidance: "art. 25 (conteúdo do edital) e art. 54 (publicidade do edital)" },
  objeto: { lei14133: [6, 18, 25, 40], guidance: "art. 6º, XXIII, art. 40 (planejamento de compras) e art. 25" },
  participacao: { lei14133: [9, 14, 15, 16], lc123: range(42, 49), guidance: "arts. 9º, 14, 15 e 16 (impedimentos, consórcios, cooperativas) e LC 123/2006, arts. 42 a 49 (ME/EPP)" },
  apresentacao_proposta: { lei14133: [17, 55, 56, 63], guidance: "art. 17 (fases), art. 55 (prazos mínimos de propostas) e art. 63 (declarações)" },
  modo_disputa: { lei14133: [56, 57, 58], guidance: "arts. 56 a 58 (modos de disputa, intervalo de lances, garantia de proposta); modo fechado ISOLADO vedado com menor preço ou maior desconto (art. 56, § 1º) e modo aberto vedado com técnica e preço (art. 56, § 2º)" },
  criterio_julgamento: { lei14133: [33, 34, 35, 36, 37, 38, 39, 59, 60, 61], lc123: [44, 45], guidance: "arts. 33 e 34 (critérios), art. 59 (desclassificação/exequibilidade), art. 60 (desempate), art. 61 (negociação); LC 123/2006, arts. 44 e 45 (empate ficto)" },
  habilitacao: { lei14133: range(62, 70), lc123: [42, 43], guidance: "arts. 62 a 70 (habilitação jurídica, técnica, fiscal/social/trabalhista e econômico-financeira); LC 123/2006, arts. 42 e 43 (regularidade fiscal tardia)" },
  recursos: { lei14133: range(165, 168), guidance: "arts. 165 a 168 (recursos, prazos em dias úteis, efeito suspensivo)" },
  sancoes: { lei14133: range(155, 163), guidance: "arts. 155 a 163 (infrações, sanções, dosimetria, processo de responsabilização, reabilitação)" },
  adjudicacao_homologacao: { lei14133: [71], guidance: "art. 71 (encerramento: adjudicação e homologação após julgamento, habilitação e recursos)" },
  contratacao_obrigacoes: { lei14133: [89, 90, 91, 92, 93, 94, 95, 96, 104, 115], guidance: "art. 90 (convocação e prazo para assinatura), art. 92 (cláusulas necessárias), art. 95 (substituição do instrumento de contrato), arts. 96 a 102 (garantias, quando decididas)" },
  execucao_pagamento: { lei14133: [25, 92, 115, 116, 117, 140, 141, 142, 143, 144, 145, 146], guidance: "art. 117 (fiscalização), art. 140 (recebimento provisório e definitivo), art. 141 (ordem cronológica de pagamentos); reajuste: art. 25, § 7º, e art. 92, V" },
  impugnacoes_esclarecimentos: { lei14133: [164], guidance: "art. 164 (impugnação e pedido de esclarecimento — prazo de até 3 dias úteis antes da abertura; resposta em até 3 dias úteis)" },
  disposicoes_anexos: { lei14133: [25, 18, 6], guidance: "art. 25, § 3º (anexos do edital: TR, minuta de contrato, demais documentos)" },
});

/** Linhas de orientação para o prompt do Edital: dispositivo ESPECÍFICO por seção. */
export function editalSectionNormativeGuidance(sectionKeys: readonly string[]): string[] {
  const lines = [
    "Fundamentação por seção — cite o dispositivo ESPECÍFICO da matéria de cada seção (a citação genérica do art. 25,",
    "que trata do conteúdo do edital e do reajuste, NÃO fundamenta disputa, julgamento, habilitação, recursos, sanções,",
    "adjudicação, contratação ou impugnações). Prazos legais em DIAS ÚTEIS quando a Lei assim os fixa. Não cite",
    "regulamento local, jurisprudência ou orientação de tribunal de contas como se fossem lei nacional:",
  ];
  for (const k of sectionKeys) {
    const b = EDITAL_SECTION_NORMATIVE_BASIS[k];
    if (b) lines.push(`- ${k}: ${b.guidance}`);
  }
  return lines;
}

/** Referência (locator) → diploma e artigo. Ex.: "lei-14133-2021:art-56:inc-i" → { diploma: "lei14133", article: 56 }. */
export function parseLegalLocator(locatorId: string): { diploma: "lei14133" | "lc123" | "other"; article: number | null } {
  const id = (locatorId ?? "").toLowerCase();
  const art = /(?:^|:)art-?(\d+)/.exec(id);
  const article = art ? Number(art[1]) : null;
  const diploma = /14[.-]?133/.test(id) ? "lei14133" : /(?:lc|lei-complementar)[-_]?123|(?:^|[^\d])123[-_]2006/.test(id) ? "lc123" : "other";
  return { diploma, article };
}

export type SectionNormativePertinence = "pertinent" | "generic_only" | "no_reference" | "not_mapped";

/**
 * Pertinência da fundamentação de uma seção: "pertinent" se ao menos uma referência cita artigo da matéria (que não
 * seja apenas o art. 25 genérico onde há dispositivo específico); "generic_only" se só cita dispositivos fora da
 * matéria; "no_reference" sem referência; "not_mapped" para seção sem base mapeada (sem julgamento).
 */
export function assessSectionNormativePertinence(sectionKey: string, locatorIds: readonly string[]): SectionNormativePertinence {
  const basis = EDITAL_SECTION_NORMATIVE_BASIS[sectionKey];
  if (!basis) return "not_mapped";
  if (locatorIds.length === 0) return "no_reference";
  // O art. 25 só é pertinente nas seções cuja matéria ELE regula (conteúdo/anexos do edital, reajuste) — está na lista delas.
  for (const id of locatorIds) {
    const { diploma, article } = parseLegalLocator(id);
    if (article === null) continue;
    if (diploma === "lei14133" && basis.lei14133.includes(article)) return "pertinent";
    if (diploma === "lc123" && basis.lc123?.includes(article)) return "pertinent";
  }
  return "generic_only";
}
