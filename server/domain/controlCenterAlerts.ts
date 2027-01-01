/**
 * ADMIN-4 — alertas operacionais do back-office do FORNECEDOR (LiciGov Control Center). Regras puras: recebem um
 * retrato do livro (contratos, notas, empenhos, licenças) e a data de hoje (calendário de São Paulo) e devolvem os
 * alertas ATIVOS. Nada é gravado aqui; o mesmo cálculo alimenta a lista na tela e, quando o Owner habilita, o
 * enfileiramento idempotente no `email_outbox`.
 *
 * Chave do alerta = tipo + entidade + período: o mesmo fato gera sempre a mesma chave (reexecutar não duplica e-mail);
 * um fato NOVO (ex.: contrato renovado com outro término) gera chave nova.
 */

import { contractDisplayState } from "./commercialRecords";
import { licenseStateAllowsNewOperations, type LicenseState } from "./licenseResolution";

export const CONTROL_CENTER_ALERT_TYPES = [
  "contract_expiring", "invoice_overdue", "commitment_low_balance", "license_expiring",
  // COMMERCIAL-GOVERNANCE-FAST-01 (D3) — coerência INFORMATIVA contrato comercial × cliente × licença. Nunca altera estado nem licença.
  "license_without_client", "license_without_active_contract", "client_not_active_with_license",
  // EXP-V21 D5 — economia gerencial (IA, receita recorrente e infraestrutura). Informativos: nunca limitam o uso de um órgão.
  "ai_cost_atypical", "ai_tariff_missing", "ai_tariff_change", "ai_metering_gap", "mrr_drop", "client_balance_drop", "infrastructure_cost_rise", "ai_invoice_divergence", "economics_unavailable",
] as const;
export type ControlCenterAlertType = (typeof CONTROL_CENTER_ALERT_TYPES)[number];

export const CONTROL_CENTER_ALERT_LABELS: Record<ControlCenterAlertType, string> = {
  contract_expiring: "Contrato comercial próximo do término",
  invoice_overdue: "Nota fiscal vencida sem recebimento integral",
  commitment_low_balance: "Empenho com saldo baixo",
  license_expiring: "Licença de módulo próxima do vencimento",
  license_without_client: "Licença ativa sem cliente comercial vinculado",
  license_without_active_contract: "Licença ativa sem contrato comercial vigente",
  client_not_active_with_license: "Cliente suspenso/encerrado com licença ativa",
  ai_cost_atypical: "Consumo de IA fora do padrão do órgão",
  ai_tariff_missing: "Modelo de IA sem tarifa registrada",
  ai_tariff_change: "Mudança de tarifa de IA anunciada",
  ai_metering_gap: "Falha na medição de IA",
  mrr_drop: "Receita recorrente em queda",
  client_balance_drop: "Saldo do cliente em queda",
  infrastructure_cost_rise: "Custo fixo em alta",
  economics_unavailable: "Alertas econômicos indisponíveis",
  ai_invoice_divergence: "Fatura de IA diferente da estimativa",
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
  /** EXP-V21 D5 — retrato econômico; ausente ⇒ nenhum alerta econômico. */
  economics?: EconomicSnapshot;
  /** D3 — retrato canônico por organização com licença; opcional para não quebrar quem monta o retrato à mão. */
  coherence?: ReadonlyArray<CoherenceOrganization>;
}

/**
 * D3 — o que o alerta de coerência lê, sem copiar dados nem recriar ledger: a licença VIGENTE de cada módulo (estado e a
 * justificativa registrada na última concessão/renovação, `licensed_module_events.reason`), o cliente vinculado (1:1) e os
 * contratos comerciais dele.
 */
export interface CoherenceOrganization {
  organizationId: number;
  organizationName: string;
  client: { id: number; legalName: string; status: string } | null;
  contracts: ReadonlyArray<{ id: number; contractNumber: string; status: string; startsOn: string | null; endsOn: string | null }>;
  licenses: ReadonlyArray<{ moduleCode: string; moduleLabel: string; state: string; plan: string | null; registeredReason: string | null }>;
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

  alerts.push(...computeCoherenceAlerts(snapshot.coherence ?? [], today));
  if (snapshot.economics) alerts.push(...computeEconomicAlerts(snapshot.economics, today));

  const order: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 };
  return alerts.sort((a, b) => order[a.severity] - order[b.severity] || a.key.localeCompare(b.key));
}

/** Chave de idempotência do e-mail do alerta para UM destinatário (≤ 190, limite do `email_outbox`). */
export function alertEmailIdempotencyKey(alertKey: string, recipientUserId: number): string {
  return `cc-alert:${alertKey}:u${recipientUserId}`.slice(0, 190);
}

/**
 * D3 — alertas INFORMATIVOS de coerência. Derivados do estado canônico; não suspendem, revogam nem bloqueiam nada
 * (`licenseEffect: none` permanece). Não existe hoje campo próprio de "exceção comercial justificada": o sistema NÃO
 * infere exceção do texto livre da concessão — mostra a justificativa registrada (se houver) só como contexto, e a exceção
 * segue "não comprovada" até existir o campo (ver relatório). Contrato agendado, em rascunho, vencido ou encerrado é
 * descrito como tal (nunca como "inexistente"); contrato ativo sem término (indeterminado) conta como vigente.
 */
export function computeCoherenceAlerts(orgs: ReadonlyArray<CoherenceOrganization>, today: string): ControlCenterAlert[] {
  const out: ControlCenterAlert[] = [];
  for (const o of orgs) {
    const granting = o.licenses.filter((l) => licenseStateAllowsNewOperations(l.state as LicenseState));
    if (granting.length === 0) continue;
    const label = (ls: ReadonlyArray<{ moduleLabel: string }>) => ls.map((l) => l.moduleLabel).sort().join(", ");
    const reasons = Array.from(new Set(granting.map((l) => (l.registeredReason ?? "").trim()).filter((r) => r !== "")));
    const justificationHint = reasons.length
      ? `Justificativa registrada na licença (texto livre, não verificado como exceção comercial): «${reasons.join(" | ").slice(0, 240)}». Exceção deliberada: não comprovada.`
      : "Nenhuma justificativa registrada na licença; exceção deliberada (piloto/cortesia): não comprovada.";

    if (!o.client) {
      out.push({
        key: `license_without_client:${o.organizationId}:${label(granting)}`, type: "license_without_client", severity: "warning",
        entityId: String(o.organizationId), title: `${o.organizationName}`,
        detail: `Módulos licenciados (${label(granting)}) sem cliente comercial vinculado ao órgão. ${justificationHint}`,
        href: "/admin/licencas",
      });
      continue;
    }

    const c = o.client;
    if (c.status === "suspended" || c.status === "terminated") {
      out.push({
        key: `client_not_active_with_license:${o.organizationId}:${c.status}`, type: "client_not_active_with_license",
        severity: c.status === "terminated" ? "critical" : "warning", entityId: String(o.organizationId),
        title: `${c.legalName} — ${o.organizationName}`,
        detail: `Cliente ${c.status === "terminated" ? "encerrado" : "suspenso comercialmente"} com licença ativa (${label(granting)}). Decisão humana: manter, suspender a licença ou regularizar o cliente. Nada é alterado automaticamente.`,
        href: `/admin/clientes/${c.id}`,
      });
      continue;
    }

    const states = o.contracts.map((k) => contractDisplayState(k, today));
    if (states.some((st) => st === "active" || st === "expiring_soon")) continue;
    const subtype = states.includes("scheduled") ? "agendado" : states.includes("draft") ? "rascunho" : states.includes("expired") ? "vencido"
      : states.includes("terminated") ? "encerrado" : "nenhum";
    const why: Record<string, string> = {
      agendado: "há contrato comercial agendado, ainda não vigente",
      rascunho: "o contrato comercial ainda está em rascunho",
      vencido: "o contrato comercial venceu (término anterior a hoje)",
      encerrado: "o contrato comercial está encerrado",
      nenhum: "não há contrato comercial cadastrado",
    };
    out.push({
      key: `license_without_active_contract:${o.organizationId}:${subtype}:${label(granting)}`, type: "license_without_active_contract",
      severity: c.status === "active" ? "warning" : "info", entityId: String(o.organizationId),
      title: `${c.legalName} — ${o.organizationName}`,
      detail: `Licença ativa (${label(granting)}) e ${why[subtype]}. ${justificationHint}`,
      href: `/admin/clientes/${c.id}`,
    });
  }
  return out;
}

// ─── EXP-V21 D5 — alertas econômicos ────────────────────────────────────────

/** Critérios fixos, exibidos no painel. Valem para sinalizar; nenhum deles bloqueia ou limita o uso de um órgão. */
export const ECONOMIC_ALERT_CRITERIA = {
  /** Mês corrente acima de N× a média dos 3 meses anteriores com consumo… */
  atypicalMultiple: 2,
  /** …e acima de um piso, para não alarmar por centavos (US$ 1). */
  atypicalFloorMicroUsd: 1_000_000,
  tariffChangeDays: 30,
  /** Sem medição: N% das execuções do mês, com ao menos `meteringMinCalls` ausentes. */
  meteringGapPercent: 5,
  meteringMinCalls: 3,
  mrrDropPercent: 5,
  balanceDropPercent: 20,
  fixedCostRisePercent: 20,
} as const;

export interface EconomicSnapshot {
  readonly month: string;
  /** Custo do mês corrente e dos 3 anteriores, por órgão (só meses com consumo entram na média). */
  readonly aiByOrganization: ReadonlyArray<{ organizationId: number; organizationName: string; clientId: number | null; currentMicroUsd: number; previousMicroUsd: readonly number[] }>;
  readonly configuredModel: { provider: string; model: string; priced: boolean; nextPriceFrom: string | null };
  /** Data em que a tarifa do modelo em uso mudou dentro da janela comparada em `aiByOrganization`. */
  readonly tariffChangedOn?: string | null;
  readonly unpricedModels: ReadonlyArray<{ provider: string; model: string; calls: number }>;
  readonly metering: { executions: number; missing: number; withoutTokens: number };
  /** Receita recorrente no fim do mês anterior e hoje; `null` = não comparável (contrato passou a não informar valor mensal). */
  readonly mrr: { previousCents: number; currentCents: number } | null;
  /** Dois últimos meses FECHADOS, por cliente; `null` = não calculável ou parcial: saldo com lacuna não sustenta alerta de queda. */
  readonly clientBalances: ReadonlyArray<{ clientId: number; clientName: string; month: string; beforeCents: number | null; afterCents: number | null; label: string }>;
  readonly fixedCosts: { beforeCents: number; afterCents: number; month: string } | null;
  readonly divergences: ReadonlyArray<{ provider: string; month: string; note: string; differenceBp: number | null }>;
}

const pct = (bp: number): string => `${(bp / 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const usd = (micro: number): string => `US$ ${(micro / 1_000_000).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Queda percentual inteira de `before` para `after`, sem ponto flutuante na comparação. */
const fellBy = (before: number, after: number, percent: number): boolean => before > 0 && (before - after) * 100 >= before * percent;

export function computeEconomicAlerts(s: EconomicSnapshot, today: string): ControlCenterAlert[] {
  const c = ECONOMIC_ALERT_CRITERIA;
  const out: ControlCenterAlert[] = [];
  const finance = "/admin/financeiro";
  const add = (type: ControlCenterAlertType, entityId: string, period: string, severity: AlertSeverity, title: string, detail: string, href = finance) =>
    out.push({ key: `${type}:${entityId}:${period}`, type, severity, entityId, title, detail, href });

  for (const o of s.aiByOrganization) {
    const history = o.previousMicroUsd.filter((v) => v > 0);
    if (history.length === 0 || o.currentMicroUsd < c.atypicalFloorMicroUsd) continue;
    const total = history.reduce((a, b) => a + b, 0);
    if (o.currentMicroUsd * history.length <= total * c.atypicalMultiple) continue;
    add("ai_cost_atypical", String(o.organizationId), s.month, "warning", o.organizationName,
      `Custo estimado de IA no mês: ${usd(o.currentMicroUsd)}, mais de ${c.atypicalMultiple} vezes a média de ${usd(Math.round(total / history.length))} dos meses anteriores com consumo.${s.tariffChangedOn ? ` A tarifa do modelo em uso mudou em ${brDate(s.tariffChangedOn)}: parte da alta pode ser de preço, não de uso.` : ""}`,
      o.clientId ? `/admin/clientes/${o.clientId}` : finance);
  }

  const missing = new Map(s.unpricedModels.map((m) => [`${m.provider} · ${m.model}`, m.calls]));
  if (!s.configuredModel.priced) { const k = `${s.configuredModel.provider} · ${s.configuredModel.model}`; missing.set(k, missing.get(k) ?? 0); }
  for (const [model, calls] of missing) {
    add("ai_tariff_missing", model, s.month, "warning", model,
      calls > 0 ? `${calls} chamada(s) do mês sem tarifa registrada: o custo delas é desconhecido.` : "É o modelo em uso e não tem tarifa registrada: o custo das próximas chamadas ficará desconhecido.");
  }

  const next = s.configuredModel.nextPriceFrom?.slice(0, 10);
  if (next) {
    const days = calendarDaysBetween(today, next);
    if (days >= 0 && days <= c.tariffChangeDays) {
      add("ai_tariff_change", `${s.configuredModel.provider} · ${s.configuredModel.model}`, next, "info", `${s.configuredModel.provider} · ${s.configuredModel.model}`,
        `Nova tarifa a partir de ${brDate(next)}. Use a simulação para ver o efeito.`);
    }
  }

  const gap = s.metering.missing + s.metering.withoutTokens;
  if (gap >= c.meteringMinCalls && gap * 100 >= s.metering.executions * c.meteringGapPercent) {
    add("ai_metering_gap", "medidor", s.month, "warning", "Medição de IA incompleta no mês",
      `${s.metering.missing} execução(ões) sem registro de consumo e ${s.metering.withoutTokens} chamada(s) sem contagem de tokens, em ${s.metering.executions} execução(ões).`);
  }

  if (s.mrr && fellBy(s.mrr.previousCents, s.mrr.currentCents, c.mrrDropPercent)) {
    add("mrr_drop", "mrr", s.month, "warning", "Receita recorrente mensal em queda",
      `De ${brl(s.mrr.previousCents)} no fim do mês anterior para ${brl(s.mrr.currentCents)} hoje, pelos contratos em vigor.`);
  }

  for (const b of s.clientBalances) {
    if (b.beforeCents === null || b.afterCents === null || !fellBy(b.beforeCents, b.afterCents, c.balanceDropPercent)) continue;
    add("client_balance_drop", String(b.clientId), b.month, b.afterCents < 0 ? "critical" : "warning", b.clientName,
      `${b.label}: de ${brl(b.beforeCents)} para ${brl(b.afterCents)} em ${b.month.slice(5)}/${b.month.slice(0, 4)}.`, `/admin/clientes/${b.clientId}`);
  }

  const f = s.fixedCosts;
  if (f && f.beforeCents > 0 && (f.afterCents - f.beforeCents) * 100 >= f.beforeCents * c.fixedCostRisePercent) {
    add("infrastructure_cost_rise", "fixos", f.month, "warning", "Custos fixos registrados em alta", `De ${brl(f.beforeCents)} para ${brl(f.afterCents)} por mês, pelos lançamentos do período.`);
  }

  for (const d of s.divergences) {
    add("ai_invoice_divergence", d.provider, d.month, "warning", `${d.provider} — ${d.month.slice(5)}/${d.month.slice(0, 4)}`,
      `${d.differenceBp === null ? "Fatura sem estimativa correspondente." : `Diferença de ${pct(d.differenceBp)}.`} ${d.note}`);
  }
  return out;
}
