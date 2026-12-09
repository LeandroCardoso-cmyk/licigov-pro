/**
 * ADMIN-UX-02 — regras puras de termos comerciais do Control Center (cliente e servidor usam as MESMAS funções).
 *
 * UX-10 — valor global de uma proposta comercial, em centavos inteiros (sem ponto flutuante):
 *   - `one_time` (parcela única): o próprio valor, com ou sem prazo;
 *   - `monthly`: valor × meses do prazo;
 *   - `annual`: valor × (meses ÷ 12) SOMENTE quando o prazo é múltiplo de 12 — para prazo fracionário de ano não há
 *     regra de proporcionalidade definida, e o valor global fica "não calculado" (nunca inventado);
 *   - sem valor, sem prazo (recorrente), prazo inválido ou resultado acima do teto ⇒ `null` ("não calculado").
 *
 * UX-14 — término INCLUSIVO sugerido para um prazo em meses: o último dia de vigência é a véspera do mesmo dia N meses
 * depois (08/12/2026 + 12 meses ⇒ 07/12/2027). Quando o dia não existe no mês de destino (31/01 + 1 mês), o prazo
 * vence no primeiro dia do mês seguinte (mesma lógica da contagem de prazos em meses do Código Civil, art. 132, § 3º),
 * e o último dia inclusivo é o último dia do mês de destino (28/02, ou 29/02 em ano bissexto).
 * É SUGESTÃO editável — não é regra jurídica universal; prazo indeterminado/ausente não gera sugestão.
 */
import { COMMERCIAL_AMOUNT_MAX_CENTS } from "./moneyInput";

export type CommercialBillingPeriod = "monthly" | "annual" | "one_time";

export interface ProposalValueInput {
  readonly amountCents: number | null | undefined;
  readonly billingPeriod: string | null | undefined;
  readonly termMonths: number | null | undefined;
}

/** Prazo máximo aceito pelo servidor para propostas/contratos (meses). */
export const MAX_TERM_MONTHS = 120;

function isPositiveTerm(termMonths: number | null | undefined): termMonths is number {
  return typeof termMonths === "number" && Number.isInteger(termMonths) && termMonths >= 1 && termMonths <= MAX_TERM_MONTHS;
}

/** Valor global em centavos, ou `null` quando não pode ser determinado com segurança. */
export function proposalGlobalCents(input: ProposalValueInput): number | null {
  const { amountCents, billingPeriod, termMonths } = input;
  if (typeof amountCents !== "number" || !Number.isSafeInteger(amountCents) || amountCents <= 0) return null;
  let total: number;
  switch (billingPeriod) {
    case "one_time":
      total = amountCents;
      break;
    case "monthly":
      if (!isPositiveTerm(termMonths)) return null;
      total = amountCents * termMonths;
      break;
    case "annual":
      if (!isPositiveTerm(termMonths) || termMonths % 12 !== 0) return null;
      total = amountCents * (termMonths / 12);
      break;
    default:
      return null;
  }
  // Mesmo teto do valor total do contrato: um global acima dele seria recusado ao registrar o contrato.
  return Number.isSafeInteger(total) && total <= COMMERCIAL_AMOUNT_MAX_CENTS ? total : null;
}

/** Motivo legível quando o valor global não é calculado (ou `null` quando é). */
export function proposalGlobalUnavailableReason(input: ProposalValueInput): string | null {
  if (proposalGlobalCents(input) !== null) return null;
  if (typeof input.amountCents !== "number" || input.amountCents <= 0) return "Informe o valor para calcular.";
  if (input.billingPeriod === "one_time") return "Valor inválido.";
  if (!isPositiveTerm(input.termMonths)) return "Informe o prazo em meses para calcular.";
  if (input.billingPeriod !== "monthly" && input.billingPeriod !== "annual") return "Não calculado.";
  if (input.billingPeriod === "annual" && input.termMonths % 12 !== 0) return "Prazo não múltiplo de 12 meses: sem regra de proporcionalidade definida.";
  return "Valor global acima do limite aceito para contratos.";
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseIso(value: string): { y: number; m: number; d: number } | null {
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return { y, m, d };
}

function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Término inclusivo sugerido (`AAAA-MM-DD`) para início `startIso` e prazo de `months` meses, ou `null` quando não há
 * base segura (data inválida, prazo ausente/indeterminado/fora de 1..120).
 */
export function inclusiveTermEnd(startIso: string | null | undefined, months: number | null | undefined): string | null {
  if (!startIso || !isPositiveTerm(months)) return null;
  const start = parseIso(startIso);
  if (!start) return null;
  const targetMonthIndex = start.m - 1 + months;
  const lastDayOfTarget = new Date(Date.UTC(start.y, targetMonthIndex + 1, 0)).getUTCDate();
  // Dia correspondente existe ⇒ vence nesse dia; não existe ⇒ vence no 1º dia do mês seguinte.
  const expiry =
    start.d <= lastDayOfTarget
      ? new Date(Date.UTC(start.y, targetMonthIndex, start.d))
      : new Date(Date.UTC(start.y, targetMonthIndex + 1, 1));
  expiry.setUTCDate(expiry.getUTCDate() - 1);
  return iso(expiry);
}
