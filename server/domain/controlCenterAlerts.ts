/**
 * ADMIN-4 — alertas operacionais do back-office do FORNECEDOR (LiciGov Control Center). Regras puras: recebem um
 * retrato do livro (contratos, notas, empenhos, licenças) e a data de hoje (calendário de São Paulo) e devolvem os
 * alertas ATIVOS. Nada é gravado aqui; o mesmo cálculo alimenta a lista na tela e, quando o Owner habilita, o
 * enfileiramento idempotente no `email_outbox`.
 *
 * Chave do alerta = tipo + entidade + período: o mesmo fato gera sempre a mesma chave (reexecutar não duplica e-mail);
 * um fato NOVO (ex.: contrato renovado com outro término) gera chave nova.
 */

export const CONTROL_CENTER_ALERT_TYPES = ["contract_expiring", "invoice_overdue", "commitment_low_balance", "license_expiring"] as const;
export type ControlCenterAlertType = (typeof CONTROL_CENTER_ALERT_TYPES)[number];

export const CONTROL_CENTER_ALERT_LABELS: Record<ControlCenterAlertType, string> = {
  contract_expiring: "Contrato comercial próximo do término",
  invoice_overdue: "Nota fiscal vencida sem recebimento integral",
  commitment_low_balance: "Empenho com saldo baixo",
  license_expiring: "Licença de módulo próxima do vencimento",
};

/** Contrato vencendo em até N dias (inclusive hoje). */
export const CONTRACT_EXPIRING_ALERT_DAYS = 30;
/** Empenho com saldo disponível abaixo de N% do empenhado. */
export const COMMITMENT_LOW_BALANCE_PERCENT = 10;

export type AlertSeverity = "info" | "warning" | "critical";

export interface ControlCenterAlert {
  key: string;
  type: ControlCenterAlertType;
  severity: AlertSeverity;
  /** Identificador da entidade (id numérico como texto; licença = `org:módulo`). */
  entityId: string;
  title: string;
  detail: string;
  /** Rota do Control Center onde o fato é tratado. */
  href: string;
}

export interface AlertSnapshot {
  contracts: ReadonlyArray<{ id: number; contractNumber: string; clientName: string; status: string; endsOn: string | null }>;
  invoices: ReadonlyArray<{
    id: number; contractId: number; invoiceNumber: string; clientName: string; status: string;
    dueOn: string | null; netCents: number; receivedCents: number;
  }>;
  commitments: ReadonlyArray<{
    id: number; contractId: number; commitmentNumber: string; clientName: string; contractStatus: string;
    committedCents: number; availableCents: number;
  }>;
  licenses: ReadonlyArray<{ organizationId: number; moduleCode: string; organizationName: string; moduleLabel: string; state: string; endsOn: string | null }>;
}

const DAY_MS = 86_400_000;

/** Dias de `from` até `to` (datas de calendário AAAA-MM-DD; negativo se `to` é anterior). */
export function calendarDaysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

function brl(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function brDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

export function computeControlCenterAlerts(snapshot: AlertSnapshot, today: string): ControlCenterAlert[] {
  const alerts: ControlCenterAlert[] = [];

  for (const c of snapshot.contracts) {
    if (c.status !== "active" || !c.endsOn) continue;
    const days = calendarDaysBetween(today, c.endsOn);
    if (days < 0 || days > CONTRACT_EXPIRING_ALERT_DAYS) continue;
    alerts.push({
      key: `contract_expiring:${c.id}:${c.endsOn}`,
      type: "contract_expiring",
      severity: days <= 7 ? "critical" : "warning",
      entityId: String(c.id),
      title: `Contrato ${c.contractNumber} — ${c.clientName}`,
      detail: days === 0 ? `Termina hoje (${brDate(c.endsOn)}).` : `Termina em ${days} dia(s), em ${brDate(c.endsOn)}.`,
      href: `/admin/financeiro/contratos/${c.id}`,
    });
  }

  for (const i of snapshot.invoices) {
    if (i.status !== "issued" || !i.dueOn) continue;
    const outstanding = i.netCents - i.receivedCents;
    if (outstanding <= 0) continue;
    const late = calendarDaysBetween(i.dueOn, today);
    if (late <= 0) continue;
    alerts.push({
      key: `invoice_overdue:${i.id}:${i.dueOn}`,
      type: "invoice_overdue",
      severity: late > 30 ? "critical" : "warning",
      entityId: String(i.id),
      title: `Nota ${i.invoiceNumber} — ${i.clientName}`,
      detail: `Vencida há ${late} dia(s) (vencimento ${brDate(i.dueOn)}); a receber ${brl(outstanding)}.`,
      href: `/admin/financeiro/contratos/${i.contractId}`,
    });
  }

  const month = today.slice(0, 7);
  for (const c of snapshot.commitments) {
    if (c.contractStatus !== "active" || c.committedCents <= 0) continue;
    // saldo * 100 < empenhado * pct  ⇔  saldo/empenhado < pct% (inteiros, sem arredondamento)
    if (c.availableCents * 100 >= c.committedCents * COMMITMENT_LOW_BALANCE_PERCENT) continue;
    alerts.push({
      key: `commitment_low_balance:${c.id}:${month}`,
      type: "commitment_low_balance",
      severity: c.availableCents <= 0 ? "critical" : "warning",
      entityId: String(c.id),
      title: `Empenho ${c.commitmentNumber} — ${c.clientName}`,
      detail: `Saldo ${brl(c.availableCents)} de ${brl(c.committedCents)} empenhados (abaixo de ${COMMITMENT_LOW_BALANCE_PERCENT}%).`,
      href: `/admin/financeiro/contratos/${c.contractId}`,
    });
  }

  for (const l of snapshot.licenses) {
    if (l.state !== "expiring_soon" || !l.endsOn) continue;
    const days = calendarDaysBetween(today, l.endsOn);
    alerts.push({
      key: `license_expiring:${l.organizationId}:${l.moduleCode}:${l.endsOn}`,
      type: "license_expiring",
      severity: days <= 7 ? "critical" : "warning",
      entityId: `${l.organizationId}:${l.moduleCode}`,
      title: `${l.moduleLabel} — ${l.organizationName}`,
      detail: `Licença vence em ${Math.max(days, 0)} dia(s), em ${brDate(l.endsOn)}.`,
      href: "/admin/licencas",
    });
  }

  const order: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 };
  return alerts.sort((a, b) => order[a.severity] - order[b.severity] || a.key.localeCompare(b.key));
}

/** Chave de idempotência do e-mail do alerta para UM destinatário (≤ 190, limite do `email_outbox`). */
export function alertEmailIdempotencyKey(alertKey: string, recipientUserId: number): string {
  return `cc-alert:${alertKey}:u${recipientUserId}`.slice(0, 190);
}
