/**
 * ADMIN-3 — regras PURAS (sem I/O) do financeiro do FORNECEDOR no Control Center: empenhos recebidos dos clientes (com
 * reforço e anulação), faturamento por competência (nota fiscal emitida FORA do sistema, retenções, bruto/líquido) e
 * recebimentos. Back-office da empresa — nada aqui é ERP do órgão cliente: não calcula tributo, não emite nota, não
 * integra banco, não cobra. Apenas REGISTRA, com integridade, o que já aconteceu fora do sistema.
 *
 * Valores são CENTAVOS inteiros. Datas de CALENDÁRIO AAAA-MM-DD; competência AAAA-MM; "hoje" no fuso de São Paulo.
 * Saldos e situações (paga, parcialmente paga, vencida) são CALCULADOS a partir do livro, nunca gravados.
 */
import { parseCalendarDate } from "./licenseResolution";

// ─── Empenhos ──────────────────────────────────────────────────────────────────

export const COMMITMENT_MOVEMENT_KINDS = ["original", "reinforcement", "annulment"] as const;
export type CommitmentMovementKind = (typeof COMMITMENT_MOVEMENT_KINDS)[number];
export const COMMITMENT_MOVEMENT_LABELS: Record<CommitmentMovementKind, string> = {
  original: "Empenho original",
  reinforcement: "Reforço",
  annulment: "Anulação",
};
/** Reforço e anulação são lançados depois do original; anulação exige justificativa (rastreabilidade da redução). */
export type CommitmentAdjustmentKind = Exclude<CommitmentMovementKind, "original">;

export interface CommitmentBalance {
  /** Original + reforços − anulações. */
  committedCents: number;
  /** Soma das notas ATIVAS (não canceladas) faturadas contra o empenho. */
  billedCents: number;
  /** Saldo disponível para faturar ou anular. */
  availableCents: number;
}

export function commitmentBalance(movements: ReadonlyArray<{ kind: string; amountCents: number }>, billedCents: number): CommitmentBalance {
  let committed = 0;
  for (const m of movements) committed += m.kind === "annulment" ? -m.amountCents : m.amountCents;
  return { committedCents: committed, billedCents, availableCents: committed - billedCents };
}

// ─── Competência ───────────────────────────────────────────────────────────────

const COMPETENCE_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** Competência válida AAAA-MM (2000–2099) ou null. */
export function parseCompetence(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const m = COMPETENCE_RE.exec(value.trim());
  if (!m) return null;
  const year = Number(m[1]);
  return year >= 2000 && year <= 2099 ? `${m[1]}-${m[2]}` : null;
}

export function competenceOf(calendarDate: string): string {
  return calendarDate.slice(0, 7);
}

export function competenceFirstDay(competence: string): string {
  return `${competence}-01`;
}

export function competenceLastDay(competence: string): string {
  const [y, mo] = competence.split("-").map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return `${competence}-${String(last).padStart(2, "0")}`;
}

export const COMPETENCE_ISSUE_MESSAGES = {
  invalid: "Competência inválida (use AAAA-MM).",
  future: "A competência não pode ser posterior ao mês corrente.",
  before_contract: "A competência é anterior ao início da vigência do contrato.",
  after_contract: "A competência é posterior ao término da vigência do contrato.",
} as const;
export type CompetenceIssue = keyof typeof COMPETENCE_ISSUE_MESSAGES;

/** A competência faturada precisa existir na vigência do contrato (sobreposição de mês) e não pode estar no futuro. */
export function competenceIssue(competence: string | null, contract: { startsOn: string | null; endsOn: string | null }, today: string): CompetenceIssue | null {
  if (!competence) return "invalid";
  if (competence > competenceOf(today)) return "future";
  const startsOn = parseCalendarDate(contract.startsOn);
  const endsOn = parseCalendarDate(contract.endsOn);
  if (startsOn && competenceLastDay(competence) < startsOn) return "before_contract";
  if (endsOn && competenceFirstDay(competence) > endsOn) return "after_contract";
  return null;
}

/**
 * ADMIN-6 — forma canônica do número da nota para a unicidade entre notas ATIVAS: sem espaços e em maiúsculas (zeros à
 * esquerda e prefixos são preservados — podem distinguir séries). Exibição e auditoria mantêm o número como digitado.
 */
export function invoiceNumberKey(invoiceNumber: string): string {
  return invoiceNumber.trim().toUpperCase().replace(/\s+/g, "");
}

/** Chave da nota ATIVA por contrato+competência (UNIQUE; NULL quando cancelada ⇒ a competência pode ser refaturada). */
export function invoiceActiveCompetenceKey(contractId: number, competence: string): string {
  return `${contractId}:${competence}`;
}

// ─── Notas fiscais (emitidas fora do sistema) ──────────────────────────────────

export const INVOICE_WITHHOLDING_FIELDS = ["issCents", "irrfCents", "inssCents", "csrfCents", "otherWithholdingCents"] as const;
export type InvoiceWithholdingField = (typeof INVOICE_WITHHOLDING_FIELDS)[number];
export const INVOICE_WITHHOLDING_LABELS: Record<InvoiceWithholdingField, string> = {
  issCents: "ISS retido",
  irrfCents: "IRRF retido",
  inssCents: "INSS retido",
  csrfCents: "PIS/COFINS/CSLL retidos",
  otherWithholdingCents: "Outras retenções",
};
export type InvoiceWithholdings = Record<InvoiceWithholdingField, number>;

export function invoiceNetCents(grossCents: number, w: InvoiceWithholdings): { ok: true; netCents: number; withheldCents: number } | { ok: false; message: string } {
  let withheld = 0;
  for (const f of INVOICE_WITHHOLDING_FIELDS) {
    const v = w[f];
    if (!Number.isSafeInteger(v) || v < 0) return { ok: false, message: `${INVOICE_WITHHOLDING_LABELS[f]}: valor inválido.` };
    withheld += v;
  }
  if (withheld > grossCents) return { ok: false, message: "A soma das retenções não pode superar o valor bruto da nota." };
  return { ok: true, netCents: grossCents - withheld, withheldCents: withheld };
}

export const INVOICE_STATUSES = ["issued", "cancelled"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export type InvoicePaymentState = "cancelled" | "open" | "overdue" | "partially_paid" | "paid";
export const INVOICE_PAYMENT_STATE_LABELS: Record<InvoicePaymentState, string> = {
  cancelled: "Cancelada",
  open: "Em aberto",
  overdue: "Vencida",
  partially_paid: "Parcialmente recebida",
  paid: "Recebida",
};

export function invoicePaymentState(inv: { status: string; netCents: number; dueOn: string | null }, receivedCents: number, today: string): InvoicePaymentState {
  if (inv.status === "cancelled") return "cancelled";
  if (receivedCents >= inv.netCents) return "paid";
  const dueOn = parseCalendarDate(inv.dueOn);
  if (dueOn && dueOn < today) return "overdue";
  return receivedCents > 0 ? "partially_paid" : "open";
}

// ─── Recebimentos ──────────────────────────────────────────────────────────────

export const RECEIPT_STATUSES = ["confirmed", "reversed"] as const;
export type ReceiptStatus = (typeof RECEIPT_STATUSES)[number];
export const RECEIPT_STATUS_LABELS: Record<ReceiptStatus, string> = { confirmed: "Confirmado", reversed: "Estornado" };

/** Justificativa mínima para anular empenho, cancelar nota ou estornar recebimento. */
export const FINANCE_REASON_MIN = 5;
