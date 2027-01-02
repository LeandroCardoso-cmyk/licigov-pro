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

import { multiplyQuantityCents, numberToDecimalString } from "../money";
import { annualValueIssue, lastDayOfWindow } from "./readiness";

export type Lc123Regime = "LC123_REDACAO_LC147_2014" | "LC123_REDACAO_LC238_2026";

/** Início dos efeitos da nova redação dos arts. 48 e 49 (LC 238/2026, art. 10, II). */
export const LC238_EFFECTIVE_FROM = "2027-01-01";
/** Valor fixado no texto do art. 48, I, na redação da LC 147/2014 (centavos). Regra estatutária do regime anterior, não parâmetro. */
export const LC147_ART48_I_STATUTORY_CENTS = 8_000_000;

export const LC123_SOURCES = Object.freeze({
  LC238: { identifier: "Lei Complementar nº 238, de 21/10/2026 (DOU de 21/10/2026, Edição Extra-A), arts. 8º e 10", url: "https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp238.htm" },
  LC123: { identifier: "Lei Complementar nº 123/2006, arts. 48 e 49 (texto consolidado)", url: "https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm" },
});

/** Data juridicamente relevante: QUAL data define o regime (declarada pelo chamador; nunca o relógio implícito). */
export type LegalDateKind = "PUBLICACAO_EDITAL" | "ABERTURA_PROPOSTAS" | "DATA_DECLARADA" | "ESTIMATIVA_HOJE";

/** Limite do art. 75 já resolvido para a data (contrato do resolvedor governado). */
export type ResolvedArt75Limit =
  | { readonly status: "verificado"; readonly valueCents: number; readonly effectiveFrom: string; readonly effectiveTo: string | null; readonly sourceIdentifier: string; readonly sourceUrl: string }
  | { readonly status: "indisponivel"; readonly reasonCode: string; readonly reason: string };

export type ParameterStatus =
  | { readonly status: "ESTATUTARIO"; readonly valueCents: number; readonly source: string }
  /**
   * `baseValueCents` = valor INTEIRO do art. 75 resolvido; `divisor` 1 (art. 48, I) ou 2 (art. 48, IV — metade). A comparação é sempre
   * `itemCents × divisor ≤ baseValueCents` (inteiros, sem divisão). `valueCents` é só exibição (piso em centavos; `halfCentRemainder`
   * indica meio centavo descartado na exibição — nunca na decisão).
   */
  | { readonly status: "VERIFICADO"; readonly valueCents: number; readonly baseValueCents: number; readonly divisor: 1 | 2; readonly halfCentRemainder: boolean; readonly basis: string; readonly effectiveFrom: string; readonly effectiveTo: string | null; readonly source: string; readonly sourceUrl: string }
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
  /** Art. 49 — hipóteses de NÃO aplicação dos arts. 47 e 48: sempre decisão humana fundamentada, nunca automática. */
  readonly art49Exceptions: readonly { readonly inciso: "II" | "III" | "IV"; readonly text: string }[];
  /** Motivo da indeterminação do valor do item (ex.: ausente, centavos não inteiros). */
  readonly itemValueIssue: string | null;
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
function parameterFor(limit: ResolvedArt75Limit | null, legalDate: string, basis: string, divisor: 1 | 2): ParameterStatus {
  if (!limit || limit.status === "indisponivel") {
    return { status: "NAO_VERIFICADO", reasonCode: limit?.reasonCode ?? "LEGAL_REFERENCE_UNAVAILABLE", reason: limit?.reason ?? "limite do art. 75 não resolvido para a data" };
  }
  const covered = limit.effectiveFrom <= legalDate && (limit.effectiveTo === null || legalDate < limit.effectiveTo); // [from, to), como no resolvedor
  if (!covered) return { status: "NAO_VERIFICADO", reasonCode: "OUT_OF_WINDOW", reason: `o valor resolvido vige de ${limit.effectiveFrom} a ${limit.effectiveTo ? lastDayOfWindow(limit.effectiveTo) : "aberto"}, fora da data ${legalDate}` };
  const pending = annualValueIssue(limit, legalDate);
  if (pending) return { status: "NAO_VERIFICADO", reasonCode: "ANNUAL_UPDATE_NOT_CONFIRMED", reason: pending };
  if (!Number.isSafeInteger(limit.valueCents) || limit.valueCents < 0) {
    return { status: "NAO_VERIFICADO", reasonCode: "INVALID_MONETARY_PARAMETER", reason: "o valor governado não está em centavos inteiros" };
  }
  return {
    status: "VERIFICADO", valueCents: Math.floor(limit.valueCents / divisor), baseValueCents: limit.valueCents, divisor,
    halfCentRemainder: divisor === 2 && limit.valueCents % 2 === 1, basis, effectiveFrom: limit.effectiveFrom, effectiveTo: limit.effectiveTo, source: limit.sourceIdentifier, sourceUrl: limit.sourceUrl };
}

const ART49_III_LC147 = "Art. 49, III (redação anterior): não se aplica quando o tratamento diferenciado e simplificado para as microempresas e empresas de pequeno porte não for vantajoso para a administração pública ou representar prejuízo ao conjunto ou complexo do objeto a ser contratado. A exceção exige justificativa registrada por decisão humana.";
const ART49_III_LC238 = "Art. 49, III (redação da LC 238/2026): não se aplica quando o tratamento diferenciado e simplificado para os microempreendedores, microempresas e empresas de pequeno porte não for vantajoso para a administração pública ou representar prejuízo ao conjunto ou complexo do objeto a ser contratado. A exceção exige justificativa registrada por decisão humana.";

const ART49_II = "Art. 49, II: não houver um mínimo de 3 (três) fornecedores competitivos enquadrados como microempresas ou empresas de pequeno porte sediados local ou regionalmente e capazes de cumprir as exigências estabelecidas no instrumento convocatório.";
const ART49_IV = "Art. 49, IV: a licitação for dispensável ou inexigível (remissão legal à Lei 8.666/1993, arts. 24 e 25), excetuadas as dispensas em razão do valor, nas quais a compra deverá ser feita preferencialmente de microempresas e empresas de pequeno porte, aplicando-se o art. 48, I.";
const art49Exceptions = (iii: string) => Object.freeze([
  { inciso: "II" as const, text: ART49_II }, { inciso: "III" as const, text: iii }, { inciso: "IV" as const, text: ART49_IV },
]);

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
  // Precisão determinística: só centavos inteiros (valor calculado com fração de centavo não é arredondado — fica indeterminado).
  const known = typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const itemValueIssue = v == null ? "valor estimado do item não disponível" : known ? null : "valor estimado do item não está em centavos inteiros (quantidade fracionária?) — conferência humana";
  if (regime === "LC123_REDACAO_LC147_2014") {
    const parameter: ParameterStatus = { status: "ESTATUTARIO", valueCents: LC147_ART48_I_STATUTORY_CENTS, source: "LC 123/2006, art. 48, I (redação da LC 147/2014)" };
    return {
      regime, legalDate: input.legalDate, legalDateKind: input.legalDateKind,
      meEpp: { parameter, applicability: !known ? "INDETERMINADA" : v! <= LC147_ART48_I_STATUTORY_CENTS ? "OBRIGATORIA" : "NAO_APLICAVEL", rule: "Art. 48, I: processo destinado exclusivamente a ME/EPP nos itens de valor até R$ 80.000,00." },
      mei: { parameter: null, applicability: "INEXISTENTE_NO_REGIME", rule: "Art. 48, IV: inexistente antes de 01/01/2027." },
      art49III: ART49_III_LC147, art49Exceptions: art49Exceptions(ART49_III_LC147), itemValueIssue, sources: [LC123_SOURCES.LC123], humanReview: "REQUIRED",
    };
  }
  const p1 = parameterFor(input.art75I, input.legalDate, "art. 75, I, da Lei 14.133/2021 (atualizado conforme art. 182)", 1);
  const p2 = parameterFor(input.art75II, input.legalDate, "metade do art. 75, II, da Lei 14.133/2021 (atualizado conforme art. 182)", 2);
  // "igual ou menor" (art. 48, I) e "igual ou inferior à metade" (art. 48, IV): v·divisor ≤ base, só inteiros
  const within = (p: ParameterStatus) => p.status === "VERIFICADO" && v! * p.divisor <= p.baseValueCents;
  const meEpp: Applicability = !known || p1.status !== "VERIFICADO" ? "INDETERMINADA" : within(p1) ? "OBRIGATORIA" : "NAO_APLICAVEL";
  // MEI: FACULDADE da administração — o sistema nunca decide por ela (só informa a possibilidade).
  const mei: Applicability = !known || p2.status !== "VERIFICADO" ? "INDETERMINADA" : within(p2) ? "FACULTATIVA" : "NAO_APLICAVEL";
  return {
    regime, legalDate: input.legalDate, legalDateKind: input.legalDateKind,
    meEpp: { parameter: p1, applicability: meEpp, rule: "Art. 48, I (LC 238/2026): exclusividade ME/EPP nos itens de valor igual ou menor ao do art. 75, I, da Lei 14.133/2021, atualizado conforme o art. 182." },
    mei: { parameter: p2, applicability: mei, rule: "Art. 48, IV (LC 238/2026): a administração PODERÁ destinar itens exclusivamente a MEI quando o valor for igual ou inferior à metade do art. 75, II, da Lei 14.133/2021." },
    art49III: ART49_III_LC238, art49Exceptions: art49Exceptions(ART49_III_LC238), itemValueIssue, sources: [LC123_SOURCES.LC238, LC123_SOURCES.LC123], humanReview: "REQUIRED",
  };
}

/**
 * Data juridicamente relevante para o regime (LC 147 × LC 238) a partir do cronograma do certame: a data de divulgação do edital, quando
 * registrada; senão a data da sessão. Nenhuma ⇒ null (a avaliação fica sem data — nunca o relógio). A escolha é registrada para revisão
 * humana (edital divulgado em 2026 com sessão em 2027 exige conferência do regime).
 */
export function lc123LegalDateFrom(schedule: { readonly dataDivulgacaoPrevista?: string | null; readonly dataSessao?: string | null }):
  { readonly date: string; readonly kind: LegalDateKind; readonly note: string } | null {
  const iso = (d: string | null | undefined) => (d && ISO.test(d) ? d : null);
  const pub = iso(schedule.dataDivulgacaoPrevista);
  const ses = iso(schedule.dataSessao);
  const crosses = pub && ses && lc123RegimeFor(pub) !== lc123RegimeFor(ses);
  if (pub) return { date: pub, kind: "PUBLICACAO_EDITAL", note: crosses ? "Divulgação e sessão em regimes diferentes (antes/depois de 01/01/2027): confira o regime aplicável." : "Data de divulgação do edital registrada no cronograma." };
  if (ses) return { date: ses, kind: "ABERTURA_PROPOSTAS", note: "Sem data de divulgação registrada: usada a data da sessão." };
  return null;
}

/**
 * Pontos que o valor NÃO resolve e que a pessoa confere antes de decidir (nada é inferido pelo sistema). Os de art. 4º vêm da Lei 14.133/2021.
 */
export const LC123_REVIEW_POINTS: readonly string[] = Object.freeze([
  "Regra local: lei ou regulamento do Estado ou do Município mais favorável à ME/EPP prevalece sobre a regra federal (LC 123, art. 47, parágrafo único).",
  "Unidade de disputa: vale o valor total estimado do item ou, se a disputa for por lote, do lote. Não divida nem agrupe itens para mudar o regime.",
  "Art. 4º, §§ 1º a 3º, da Lei 14.133: os benefícios não se aplicam a item (ou, em obras e serviços de engenharia, a licitação) de valor acima da receita bruta máxima de EPP; em contrato de mais de um ano, considera-se o valor anual nesses limites.",
  "Art. 4º, § 2º, da Lei 14.133: o benefício só vale para a ME/EPP que, no ano da licitação, ainda não tenha contratos com a Administração acima da receita bruta máxima de EPP. O órgão deve exigir declaração do licitante.",
  "Bens de natureza divisível: a lei manda estabelecer cota de até 25% do objeto para ME/EPP (LC 123, art. 48, III), salvo exceção do art. 49 decidida e justificada.",
  "Faculdades da Administração: exigir subcontratação de ME/EPP em obras e serviços (art. 48, II) e, com justificativa, dar prioridade às sediadas local ou regionalmente, até 10% do melhor preço válido (art. 48, § 3º).",
]);

/**
 * Valor estimado do item em centavos: o MESMO total do quadro de itens (`multiplyQuantityCents`, aritmética exata, arredondado uma vez ao centavo).
 * Quantidade do processo tem até 3 casas; preço não inteiro, quantidade fora desse formato ou total fora da faixa segura ⇒ null.
 */
export function itemEstimatedCents(unitPriceCents: number | null, quantity: number | null): number | null {
  if (unitPriceCents == null || quantity == null) return null;
  if (!Number.isSafeInteger(unitPriceCents) || !Number.isFinite(quantity)) return null;
  if (unitPriceCents < 0 || quantity < 0 || (numberToDecimalString(quantity)?.split(".")[1] ?? "").length > 3) return null;
  const total = multiplyQuantityCents(quantity, unitPriceCents);
  return Number.isSafeInteger(total) ? total : null;
}
