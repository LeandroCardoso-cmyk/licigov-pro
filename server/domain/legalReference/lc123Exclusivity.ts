/**
 * DOC-MODELS §5 — tratamento diferenciado de ME/EPP/MEI nas licitações: LC 123/2006, arts. 48 e 49, com a redação da LC 238/2026
 * (domínio puro; sem banco, relógio ou rede).
 *
 * Separação obrigatória (nunca misturar):
 *  - REGRA (texto legal vigente na data juridicamente relevante) × PARÂMETRO MONETÁRIO (valor do art. 75 da Lei 14.133, atualizado por ato
 *    do Poder Executivo — art. 182) × VIGÊNCIA × FONTE × APLICABILIDADE × EVIDÊNCIA × REVISÃO HUMANA.
 *  - A regra nova vale para a data juridicamente relevante a partir de 01/01/2027 (LC 238/2026, art. 10, II). Antes disso vale a redação
 *    da LC 147/2014 (art. 48, I: até R$ 80.000,00 — valor fixado no PRÓPRIO texto legal, não é parâmetro atualizável).
 *  - O parâmetro monetário do regime novo vem do resolvedor governado (`resolveNormativeLimit`); NUNCA de constante. Se o valor para a data
 *    não estiver verificado — inclusive quando o único valor conhecido é de exercício anterior (2026 ≠ 2027 sem ato que o confirme) —, a
 *    aplicabilidade fica INDETERMINADA, com o motivo, sem bloquear o restante da lógica e sem presumir valor.
 *  - O resultado é APOIO à decisão: a aplicação (e as exceções do art. 49) é decisão humana registrada no processo.
 */

export type Lc123Regime = "LC123_REDACAO_LC147_2014" | "LC123_REDACAO_LC238_2026";

/** Início dos efeitos da nova redação dos arts. 48 e 49 (LC 238/2026, art. 10, II). */
export const LC238_EFFECTIVE_FROM = "2027-01-01";
/** Valor fixado no texto do art. 48, I, na redação da LC 147/2014 (centavos). Regra estatutária do regime anterior, não parâmetro. */
export const LC147_ART48_I_STATUTORY_CENTS = 8_000_000;

export const LC123_SOURCES = Object.freeze({
  LC238: { identifier: "Lei Complementar nº 238, de 21/10/2026 (DOU de 21/10/2026, Edição Extra-A), arts. 8º e 10", url: "https://www2.camara.leg.br/legin/fed/leicom/2026/leicomplementar-238-21-outubro-2026.html" },
  LC123: { identifier: "Lei Complementar nº 123/2006, arts. 48 e 49 (texto consolidado)", url: "https://www2.camara.leg.br/legin/fed/leicom/2006/leicomplementar-123-14-dezembro-2006-539389-normaatualizada-pl.html" },
});

/** Data juridicamente relevante: QUAL data define o regime (declarada pelo chamador; nunca o relógio implícito). */
export type LegalDateKind = "PUBLICACAO_EDITAL" | "ABERTURA_PROPOSTAS" | "DATA_DECLARADA";

/** Limite do art. 75 já resolvido para a data (contrato do resolvedor governado). */
export type ResolvedArt75Limit =
  | { readonly status: "verificado"; readonly valueCents: number; readonly effectiveFrom: string; readonly effectiveTo: string | null; readonly sourceIdentifier: string; readonly sourceUrl: string }
  | { readonly status: "indisponivel"; readonly reasonCode: string; readonly reason: string };

export type ParameterStatus =
  | { readonly status: "ESTATUTARIO"; readonly valueCents: number; readonly source: string }
  | { readonly status: "VERIFICADO"; readonly valueCents: number; readonly basis: string; readonly effectiveFrom: string; readonly effectiveTo: string | null; readonly source: string; readonly sourceUrl: string }
  | { readonly status: "NAO_VERIFICADO"; readonly reasonCode: string; readonly reason: string };

export type Applicability = "OBRIGATORIA" | "FACULTATIVA" | "NAO_APLICAVEL" | "INDETERMINADA" | "INEXISTENTE_NO_REGIME";

export interface Lc123ExclusivityAssessment {
  readonly regime: Lc123Regime;
  readonly legalDate: string;
  readonly legalDateKind: LegalDateKind;
  /** Art. 48, I — exclusividade ME/EPP (obrigatória até o limite). */
  readonly meEpp: { readonly parameter: ParameterStatus; readonly applicability: Applicability; readonly rule: string };
  /** Art. 48, IV — exclusividade MEI (faculdade; só existe no regime da LC 238). */
  readonly mei: { readonly parameter: ParameterStatus | null; readonly applicability: Applicability; readonly rule: string };
  /** Art. 49, III — exceção (redação do regime aplicável): decisão humana fundamentada, nunca automática. */
  readonly art49III: string;
  readonly sources: readonly { readonly identifier: string; readonly url: string }[];
  readonly humanReview: "REQUIRED";
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function lc123RegimeFor(legalDate: string): Lc123Regime {
  if (!ISO.test(legalDate)) throw new Error(`data juridicamente relevante inválida: ${legalDate}`);
  return legalDate >= LC238_EFFECTIVE_FROM ? "LC123_REDACAO_LC238_2026" : "LC123_REDACAO_LC147_2014";
}

/**
 * Parâmetro do art. 75 para a data: só VERIFICADO se o valor resolvido tem vigência que começa no MESMO exercício da data ou depois de
 * um ato explícito para ela. Valor de exercício anterior sem `effectiveTo` não é presumido para o exercício seguinte (2026 ≠ 2027).
 */
function parameterFor(limit: ResolvedArt75Limit | null, legalDate: string, basis: string, factor: 1 | 0.5): ParameterStatus {
  if (!limit || limit.status === "indisponivel") {
    return { status: "NAO_VERIFICADO", reasonCode: limit?.reasonCode ?? "LEGAL_REFERENCE_UNAVAILABLE", reason: limit?.reason ?? "limite do art. 75 não resolvido para a data" };
  }
  const covered = limit.effectiveFrom <= legalDate && (limit.effectiveTo === null || legalDate <= limit.effectiveTo);
  if (!covered) return { status: "NAO_VERIFICADO", reasonCode: "OUT_OF_WINDOW", reason: `o valor resolvido vige de ${limit.effectiveFrom} a ${limit.effectiveTo ?? "aberto"}, fora da data ${legalDate}` };
  if (limit.effectiveFrom.slice(0, 4) !== legalDate.slice(0, 4)) {
    return {
      status: "NAO_VERIFICADO", reasonCode: "ANNUAL_UPDATE_NOT_CONFIRMED",
      reason: `o único valor governado é do exercício ${limit.effectiveFrom.slice(0, 4)} (${limit.sourceIdentifier}); a atualização para ${legalDate.slice(0, 4)} (art. 182 da Lei 14.133) não foi confirmada — nenhum valor foi presumido`,
    };
  }
  // metade do art. 75, II: mantida em centavos exatos SEM arredondar a comparação (ver `withinHalf`); exibição usa o valor inteiro do limite.
  return { status: "VERIFICADO", valueCents: factor === 1 ? limit.valueCents : limit.valueCents / 2, basis, effectiveFrom: limit.effectiveFrom, effectiveTo: limit.effectiveTo, source: limit.sourceIdentifier, sourceUrl: limit.sourceUrl };
}

const ART49_III_LC147 = "Art. 49, III (redação anterior): não se aplica quando o tratamento diferenciado e simplificado para as microempresas e empresas de pequeno porte não for vantajoso para a administração pública ou representar prejuízo ao conjunto ou complexo do objeto a ser contratado. A exceção exige justificativa registrada por decisão humana.";
const ART49_III_LC238 = "Art. 49, III (redação da LC 238/2026): não se aplica quando o tratamento diferenciado e simplificado para os microempreendedores, microempresas e empresas de pequeno porte não for vantajoso para a administração pública ou representar prejuízo ao conjunto ou complexo do objeto a ser contratado. A exceção exige justificativa registrada por decisão humana.";

/**
 * Avalia a aplicabilidade para UM item (valor estimado do item, em centavos). `itemValueCents` ausente ⇒ INDETERMINADA (nunca zero).
 * `art75I` / `art75II` vêm do resolvedor governado para `legalDate` (só são consultados no regime da LC 238).
 */
export function assessLc123Exclusivity(input: {
  readonly legalDate: string; readonly legalDateKind: LegalDateKind; readonly itemValueCents: number | null;
  readonly art75I: ResolvedArt75Limit | null; readonly art75II: ResolvedArt75Limit | null;
}): Lc123ExclusivityAssessment {
  const regime = lc123RegimeFor(input.legalDate);
  const v = input.itemValueCents;
  const known = typeof v === "number" && Number.isFinite(v) && v >= 0;
  if (regime === "LC123_REDACAO_LC147_2014") {
    const parameter: ParameterStatus = { status: "ESTATUTARIO", valueCents: LC147_ART48_I_STATUTORY_CENTS, source: "LC 123/2006, art. 48, I (redação da LC 147/2014)" };
    return {
      regime, legalDate: input.legalDate, legalDateKind: input.legalDateKind,
      meEpp: { parameter, applicability: !known ? "INDETERMINADA" : v! <= LC147_ART48_I_STATUTORY_CENTS ? "OBRIGATORIA" : "NAO_APLICAVEL", rule: "Art. 48, I: processo destinado exclusivamente a ME/EPP nos itens de valor até R$ 80.000,00." },
      mei: { parameter: null, applicability: "INEXISTENTE_NO_REGIME", rule: "Art. 48, IV: inexistente antes de 01/01/2027." },
      art49III: ART49_III_LC147, sources: [LC123_SOURCES.LC123], humanReview: "REQUIRED",
    };
  }
  const p1 = parameterFor(input.art75I, input.legalDate, "art. 75, I, da Lei 14.133/2021 (atualizado conforme art. 182)", 1);
  const p2 = parameterFor(input.art75II, input.legalDate, "metade do art. 75, II, da Lei 14.133/2021 (atualizado conforme art. 182)", 0.5);
  const meEpp: Applicability = !known || p1.status !== "VERIFICADO" ? "INDETERMINADA" : v! <= p1.valueCents ? "OBRIGATORIA" : "NAO_APLICAVEL";
  // "igual ou inferior à metade": compara 2·v ≤ limite (sem arredondamento de meio centavo)
  const mei: Applicability = !known || p2.status !== "VERIFICADO" || input.art75II?.status !== "verificado" ? "INDETERMINADA"
    : 2 * v! <= input.art75II.valueCents ? "FACULTATIVA" : "NAO_APLICAVEL";
  return {
    regime, legalDate: input.legalDate, legalDateKind: input.legalDateKind,
    meEpp: { parameter: p1, applicability: meEpp, rule: "Art. 48, I (LC 238/2026): exclusividade ME/EPP nos itens de valor igual ou menor ao do art. 75, I, da Lei 14.133/2021, atualizado conforme o art. 182." },
    mei: { parameter: p2, applicability: mei, rule: "Art. 48, IV (LC 238/2026): a administração PODERÁ destinar itens exclusivamente a MEI quando o valor for igual ou inferior à metade do art. 75, II, da Lei 14.133/2021." },
    art49III: ART49_III_LC238, sources: [LC123_SOURCES.LC238, LC123_SOURCES.LC123], humanReview: "REQUIRED",
  };
}
