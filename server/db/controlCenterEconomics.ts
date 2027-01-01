/**
 * EXP-V21 D — dados da economia gerencial do Control Center. Acesso só por procedures com `finance.manage`.
 *
 * Reúne o que JÁ existe (contratos, notas, recebimentos, medidor `ai_usage_ledger`, proveniência e observabilidade cognitivas) e duas
 * tabelas novas da migration 0331, escrita pela C1: `platform_expenses` e `platform_fx_premises`. Sem as tabelas, as leituras respondem
 * `expensesAvailable: false` (custo desconhecido, nunca zero) e as escritas são recusadas. Meses em UTC, como no medidor.
 */
import { sql, type SQL } from "drizzle-orm";
import { CommercialRecordError } from "./commercialRecords";
import { insertControlCenterAudit, isDuplicateKeyError, requireControlCenterDb, type ControlCenterActor, type DbExecutor } from "./controlCenterShared";
import { commercialRequestHash } from "../domain/commercialRecords";
import {
  addMonths, addUsage, aiCostOfMonth, clientEconomics, expenseAppliesTo, expenseBrlCents, expenseTotals, hasUnknownCost, isFloorGap, moduleLabel, monthlyFixedCosts, NO_USAGE, recurringRevenue, reconcile, referenceDay, stageLabel, taskLabel,
  CONSULTATION_MODULE, contractInForce, type AiUsage, type Uncovered, type ContractForRevenue, type Expense, type ExpenseCategory,
} from "../domain/controlCenterEconomics";
import { nextPriceAfter, priceAt } from "../domain/aiCostMethodology";
import { calendarDateInSaoPaulo } from "../domain/licenseResolution";
import type { EconomicSnapshot } from "../domain/controlCenterAlerts";

type Row = Record<string, unknown>;
const num = (v: unknown): number => Number(v ?? 0);
const text = (v: unknown): string | null => (v == null ? null : String(v));
const start = (month: string): string => `${month}-01 00:00:00.000`;

async function rows(ex: Pick<DbExecutor, "execute">, q: SQL): Promise<Row[]> {
  const [r] = await ex.execute(q);
  return r as unknown as Row[];
}
async function affected(ex: Pick<DbExecutor, "execute">, q: SQL): Promise<{ affectedRows: number; insertId: number }> {
  const [r] = await ex.execute(q);
  const h = r as unknown as { affectedRows?: number; insertId?: number };
  return { affectedRows: num(h.affectedRows), insertId: num(h.insertId) };
}

function hasDriverCode(err: unknown, code: string): boolean {
  for (let e = err, i = 0; e && i < 4; e = (e as { cause?: unknown }).cause, i++) if ((e as { code?: string }).code === code) return true;
  return false;
}
/** Tabela ainda não criada (migration 0331 pendente no ambiente). Qualquer outro erro segue como erro. */
export const isMissingTable = (err: unknown): boolean => hasDriverCode(err, "ER_NO_SUCH_TABLE");

// ─── Consumo de IA ──────────────────────────────────────────────────────────

const USAGE = sql`COUNT(*) calls, COALESCE(SUM(l.cost_micro_usd), 0) cost,
  COALESCE(SUM(l.usage_reported = 1 AND l.cost_micro_usd IS NULL), 0) unpriced, COALESCE(SUM(l.usage_reported = 0), 0) unmetered`;
const usageOf = (r: Row): AiUsage => ({ calls: num(r.calls), costMicroUsd: num(r.cost), unpricedCalls: num(r.unpriced), unmeteredCalls: num(r.unmetered) });

interface UsageCell { readonly month: string; readonly organizationId: number | null; readonly provider: string; readonly usage: AiUsage }

/** Restrição de órgão aplicada DENTRO da consulta, antes de agregar. Sem órgão, a leitura é a da plataforma inteira (visão do Owner). */
const onlyOrganization = (column: string, organizationId?: number): SQL => (organizationId === undefined ? sql`` : sql` AND ${sql.raw(column)} = ${organizationId}`);

/** Uma leitura do medidor serve a todos os painéis: mês × órgão × provedor. */
async function loadUsage(from: string, until: string, organizationId?: number): Promise<UsageCell[]> {
  const month = sql`DATE_FORMAT(l.created_at, '%Y-%m')`;
  return (await rows(await requireControlCenterDb(), sql`SELECT ${month} month, l.organization_id, l.provider, ${USAGE}
    FROM ai_usage_ledger l WHERE l.created_at >= ${start(from)} AND l.created_at < ${start(addMonths(until, 1))}${onlyOrganization("l.organization_id", organizationId)}
    GROUP BY ${month}, l.organization_id, l.provider`)).map((r) => ({
    month: String(r.month), organizationId: r.organization_id == null ? null : num(r.organization_id), provider: text(r.provider) ?? "desconhecido", usage: usageOf(r),
  }));
}
const sumUsage = (cells: readonly UsageCell[]): AiUsage => cells.map((c) => c.usage).reduce(addUsage, NO_USAGE);
function byProvider(cells: readonly UsageCell[]): Map<string, AiUsage> {
  const m = new Map<string, AiUsage>();
  for (const c of cells) m.set(c.provider, addUsage(m.get(c.provider) ?? NO_USAGE, c.usage));
  return m;
}

/** Uma linha do medidor sempre vem de execução que chamou o provedor; falha registrada sem provedor é só a recusa do texto, não outra chamada. */
const REACHED_PROVIDER = sql`NOT (p.execution_status = 'failed' AND p.provider IS NULL)`;
const near = (column: string, from: string, until: string): SQL => {
  const c = sql.raw(column);
  return sql`${c} >= DATE_SUB(${start(from)}, INTERVAL 1 DAY) AND ${c} < DATE_ADD(${start(addMonths(until, 1))}, INTERVAL 1 DAY)`;
};
/** Valor único e presente em todas as execuções da correlação; senão `NULL`: nada é rateado nem escolhido por suposição. */
const single = (value: SQL): SQL => sql`IF(COUNT(DISTINCT ${value}) = 1 AND COUNT(${value}) = COUNT(*), MAX(${value}), NULL)`;

/**
 * Cada chamada do medidor com módulo, etapa e processo, e de onde o vínculo veio:
 *  - `declared`: a própria chamada (`module_code`, `process_ref`) ou a proveniência dela (mesmo órgão, correlação e tarefa) informa;
 *  - `recovered`: ninguém informou, mas um registro já gravado na mesma operação mostra — o documento gerado, a consulta do Tira-Dúvidas
 *    ou o evento único da linha do tempo do processo;
 *  - `not_applicable`: consulta do Tira-Dúvidas não pertence a processo nem a etapa;
 *  - `none`: sem vínculo. Leitura apenas: nada é gravado de volta no medidor, que é só de inclusão.
 * As tabelas documentais usam outra ordenação de texto (`utf8mb4_unicode_ci`); na junção a conversão fica do lado do medidor, para manter os índices.
 */
function attributedCalls(month: string, organizationId?: number): SQL {
  const stage = sql`COALESCE(LOWER(p.stage), IF(p.artifact_kind IN ('dfd', 'etp', 'tr', 'edital'), p.artifact_kind, NULL))`;
  const process = sql`COALESCE(p.process_id, g.process_id COLLATE utf8mb4_0900_ai_ci)`;
  return sql`(SELECT l.task, l.organization_id, l.provider, l.model, l.usage_reported, l.cost_micro_usd, l.input_tokens, l.output_tokens, GREATEST(COALESCE(l.attempts, 1), 1) - 1 extra_attempts,
      COALESCE(l.module_code, v.module, IF(c.correlation_id IS NULL, NULL, ${CONSULTATION_MODULE}), IF(COALESCE(v.module_seen, 0) = 0, t.module, NULL)) module,
      CASE WHEN COALESCE(l.module_code, v.module) IS NOT NULL THEN 'declared' WHEN c.correlation_id IS NOT NULL OR (COALESCE(v.module_seen, 0) = 0 AND t.module IS NOT NULL) THEN 'recovered' ELSE 'none' END module_origin,
      v.stage, CASE WHEN v.stage_declared IS NOT NULL THEN 'declared' WHEN v.stage IS NOT NULL THEN 'recovered' WHEN c.correlation_id IS NOT NULL OR l.module_code = ${CONSULTATION_MODULE} THEN 'not_applicable' ELSE 'none' END stage_origin,
      COALESCE(l.process_ref, v.process_id, IF(c.correlation_id IS NULL AND COALESCE(v.process_seen, 0) = 0, t.process_id, NULL)) process_id,
      CASE WHEN COALESCE(l.process_ref, v.process_declared) IS NOT NULL THEN 'declared' WHEN v.process_id IS NOT NULL THEN 'recovered'
        WHEN c.correlation_id IS NOT NULL OR l.module_code = ${CONSULTATION_MODULE} THEN 'not_applicable' WHEN COALESCE(v.process_seen, 0) = 0 AND t.process_id IS NOT NULL THEN 'recovered' ELSE 'none' END process_origin
    FROM ai_usage_ledger l
    LEFT JOIN (SELECT p.organization_id, p.correlation_id, p.task, ${single(sql`p.business_domain`)} module, COUNT(p.business_domain) module_seen, ${single(sql`LOWER(p.stage)`)} stage_declared, ${single(stage)} stage,
        ${single(sql`p.process_id`)} process_declared, ${single(process)} process_id, COUNT(${process}) process_seen
      FROM cognitive_provenance p LEFT JOIN generated_documents g ON g.organization_id = p.organization_id AND g.id = p.artifact_id COLLATE utf8mb4_unicode_ci
      WHERE p.correlation_id <> '' AND p.is_replay = 0 AND ${REACHED_PROVIDER} AND ${near("p.created_at", month, month)}${onlyOrganization("p.organization_id", organizationId)}
      GROUP BY p.organization_id, p.correlation_id, p.task) v ON v.organization_id = l.organization_id AND v.correlation_id = l.correlation_id AND v.task = l.task
    LEFT JOIN (SELECT DISTINCT i.organization_id, i.correlation_id FROM institutional_consultations i
      WHERE i.correlation_id <> '' AND ${near("i.created_at", month, month)}${onlyOrganization("i.organization_id", organizationId)}) c
      ON l.task = 'LEGAL_ANALYSIS' AND c.organization_id = l.organization_id AND c.correlation_id = l.correlation_id COLLATE utf8mb4_unicode_ci
    LEFT JOIN (SELECT e.organization_id, e.correlation_id, e.process_id COLLATE utf8mb4_0900_ai_ci process_id,
        (CASE CONCAT(pp.id IS NOT NULL, dw.id IS NOT NULL, cw.id IS NOT NULL) WHEN '100' THEN 'processo_licitatorio' WHEN '010' THEN 'contratacao_direta' WHEN '001' THEN 'contratos' END) COLLATE utf8mb4_0900_ai_ci module
      FROM (SELECT s.organization_id, s.correlation_id, MAX(s.process_id) process_id FROM process_timeline s
        WHERE s.correlation_id <> '' AND ${near("s.created_at", month, month)}${onlyOrganization("s.organization_id", organizationId)}
        GROUP BY s.organization_id, s.correlation_id HAVING COUNT(DISTINCT s.process_id) = 1) e
      LEFT JOIN procurement_processes pp ON pp.organization_id = e.organization_id AND pp.id = e.process_id
      LEFT JOIN direct_procurement_workspaces dw ON dw.organization_id = e.organization_id AND dw.id = e.process_id
      LEFT JOIN contract_workspaces cw ON cw.organization_id = e.organization_id AND cw.id = e.process_id) t
      ON t.organization_id = l.organization_id AND t.correlation_id = l.correlation_id COLLATE utf8mb4_unicode_ci
    WHERE l.created_at >= ${start(month)} AND l.created_at < ${start(addMonths(month, 1))}${onlyOrganization("l.organization_id", organizationId)})`;
}

/** Execuções de um mês × órgão × provedor diante do medidor. `missing` inclui `beforeMeter`; `failedUnmetered` fica à parte. */
export interface ExecutionCell {
  readonly month: string; readonly organizationId: number; readonly provider: string;
  /** Produziram saída (a degradada também consome IA). */
  readonly executions: number;
  /** Sem linha correspondente no medidor: custo desconhecido, nunca zero. */
  readonly missing: number;
  /** Das sem linha, as anteriores ao primeiro registro do medidor. */
  readonly beforeMeter: number;
  /** Falharam na chamada ao provedor e não têm linha: pode ter havido cobrança, e não há como provar que não houve. */
  readonly failedUnmetered: number;
}

/** Conta linhas por correlação e tarefa: duas execuções com uma só linha deixam uma sem medição. */
async function loadExecutions(from: string, until: string, organizationId?: number): Promise<ExecutionCell[]> {
  return (await rows(await requireControlCenterDb(), sql`SELECT p.month, p.organization_id, p.provider, SUM(p.done) executions, SUM(GREATEST(p.done - COALESCE(l.n, 0), p.done_before)) missing,
      SUM(p.done_before) before_meter, SUM(GREATEST(p.failed - GREATEST(COALESCE(l.n, 0) - p.done, 0), 0)) failed_unmetered
    FROM (SELECT x.month, x.organization_id, x.correlation_id, x.task, MAX(x.provider) provider, SUM(x.done) done, SUM(x.done AND x.early) done_before, SUM(1 - x.done) failed FROM
        (SELECT DATE_FORMAT(p.created_at, '%Y-%m') month, p.organization_id, p.correlation_id, p.task, p.provider, p.execution_status <> 'failed' done,
            COALESCE(p.created_at < (SELECT MIN(created_at) FROM ai_usage_ledger), 0) early
          FROM cognitive_provenance p WHERE p.created_at >= ${start(from)} AND p.created_at < ${start(addMonths(until, 1))} AND p.is_replay = 0 AND p.execution_mode = 'cognitive' AND p.correlation_id <> ''
            AND p.execution_status IN ('completed', 'completed_degraded', 'failed') AND ${REACHED_PROVIDER}${onlyOrganization("p.organization_id", organizationId)}) x
      GROUP BY x.month, x.organization_id, x.correlation_id, x.task) p
    LEFT JOIN (SELECT organization_id, correlation_id, task, COUNT(*) n FROM ai_usage_ledger WHERE ${near("created_at", from, until)}${onlyOrganization("organization_id", organizationId)}
      GROUP BY organization_id, correlation_id, task) l ON l.organization_id = p.organization_id AND l.correlation_id = p.correlation_id AND l.task = p.task
    GROUP BY p.month, p.organization_id, p.provider`)).map((r) => ({
    month: String(r.month), organizationId: num(r.organization_id), provider: text(r.provider) ?? "desconhecido",
    executions: num(r.executions), missing: num(r.missing), beforeMeter: num(r.before_meter), failedUnmetered: num(r.failed_unmetered),
  }));
}
const sumExecutions = (cells: readonly ExecutionCell[]) => {
  const total = (k: "executions" | "missing" | "beforeMeter" | "failedUnmetered") => cells.reduce((s, c) => s + c[k], 0);
  return { executions: total("executions"), missing: total("missing"), beforeMeter: total("beforeMeter"), failedUnmetered: total("failedUnmetered") };
};
const uncoveredOf = (cells: readonly ExecutionCell[]): Uncovered => { const t = sumExecutions(cells); return { missing: t.missing, failed: t.failedUnmetered }; };
const uncoveredByProvider = (cells: readonly ExecutionCell[]): Map<string, Uncovered> =>
  new Map([...new Set(cells.map((c) => c.provider))].map((p) => [p, uncoveredOf(cells.filter((c) => c.provider === p))]));
const NONE_UNCOVERED: Uncovered = { missing: 0, failed: 0 };

/** Modelos usados no mês cuja tarifa mudou nele ou na virada para ele: a variação de custo mistura preço e uso. */
function tariffChanges(month: string, models: ReadonlyArray<{ provider: string | null; model: string | null }>) {
  const previous = new Date(`${addMonths(month, -1)}-01T00:00:00Z`);
  const end = `${addMonths(month, 1)}-01`;
  return models.flatMap(({ provider, model }) => {
    const before = priceAt(model, previous, { provider });
    const after = nextPriceAfter(model, previous, { provider });
    if (!before || !after?.effectiveFrom || after.effectiveFrom.slice(0, 10) >= end || after.effectiveFrom < `${month}-01`) return [];
    return [{
      model: `${provider ?? "—"} · ${model}`, effectiveFrom: after.effectiveFrom,
      input: { before: before.inputMicroUsdPerKTok, after: after.inputMicroUsdPerKTok }, output: { before: before.outputMicroUsdPerKTok, after: after.outputMicroUsdPerKTok },
    }];
  });
}

type Origin = "declared" | "recovered" | "not_applicable" | "none";

/** Distribuição do mês por tarefa, módulo, etapa, órgão e modelo, com latência, falhas e reaproveitamentos já registrados. */
export async function getAiBreakdown(month: string, organizationId?: number) {
  const db = await requireControlCenterDb();
  const until = start(addMonths(month, 1));
  const [detail, latency, outcomes, executions, cells] = await Promise.all([
    rows(db, sql`SELECT l.task, l.module, l.module_origin, l.stage, l.stage_origin, l.process_id, l.process_origin, l.organization_id, o.nome organization_name, l.provider, l.model, ${USAGE},
        COALESCE(SUM(l.input_tokens), 0) input_tokens, COALESCE(SUM(l.output_tokens), 0) output_tokens, SUM(l.extra_attempts) extra_attempts
      FROM ${attributedCalls(month, organizationId)} l LEFT JOIN organizations o ON o.id = l.organization_id
      GROUP BY l.task, l.module, l.module_origin, l.stage, l.stage_origin, l.process_id, l.process_origin, l.organization_id, o.nome, l.provider, l.model`),
    rows(db, sql`SELECT x.task, COUNT(*) n, AVG(x.latency_ms) average, MAX(x.latency_ms) slowest FROM cognitive_observability x
      WHERE x.created_at >= ${start(month)} AND x.created_at < ${until} AND x.latency_ms > 0 AND x.execution_status IN ('completed', 'completed_degraded')${onlyOrganization("x.tenant_id", organizationId)} GROUP BY x.task`),
    rows(db, sql`SELECT p.task, COALESCE(SUM(p.execution_status = 'failed'), 0) failed, COALESCE(SUM(p.is_replay = 1), 0) reused FROM cognitive_provenance p
      WHERE p.created_at >= ${start(month)} AND p.created_at < ${until}${onlyOrganization("p.organization_id", organizationId)} GROUP BY p.task`),
    loadExecutions(addMonths(month, -5), month, organizationId),
    loadUsage(addMonths(month, -5), month, organizationId),
  ]);

  interface Group { usage: AiUsage; inputTokens: number; outputTokens: number }
  const group = <K extends string | null>(key: (r: Row) => K) => {
    const m = new Map<K, Group>();
    for (const r of detail) {
      const k = key(r);
      const cur = m.get(k) ?? { usage: NO_USAGE, inputTokens: 0, outputTokens: 0 };
      m.set(k, { usage: addUsage(cur.usage, usageOf(r)), inputTokens: cur.inputTokens + num(r.input_tokens), outputTokens: cur.outputTokens + num(r.output_tokens) });
    }
    return [...m].map(([k, g]) => ({ key: k, ...g })).sort((a, b) => b.usage.costMicroUsd - a.usage.costMicroUsd || b.usage.calls - a.usage.calls);
  };
  const names = new Map(detail.map((r) => [text(r.organization_id), text(r.organization_name)]));
  const processes = group((r) => (r.process_id == null ? null : `${String(r.organization_id)}:${String(r.process_id)}`)).filter((g) => g.key !== null);
  const linkedCost = processes.reduce((s, g) => s + g.usage.costMicroUsd, 0);
  const latencyOf = new Map(latency.map((r) => [String(r.task), { samples: num(r.n), averageMs: Math.round(num(r.average)), slowestMs: num(r.slowest) }]));
  const outcomeOf = new Map(outcomes.map((r) => [String(r.task), { failed: num(r.failed), reused: num(r.reused) }]));
  const tasks = group((r) => text(r.task));
  const origins = (column: string): Record<Origin, number> => {
    const n: Record<Origin, number> = { declared: 0, recovered: 0, not_applicable: 0, none: 0 };
    for (const r of detail) n[String(r[column]) as Origin] += num(r.calls);
    return n;
  };
  const withoutCalls = [...outcomeOf].filter(([t, o]) => o.failed + o.reused > 0 && !tasks.some((x) => x.key === t)).map(([t]) => ({ key: t as string | null, usage: NO_USAGE, inputTokens: 0, outputTokens: 0 }));

  return {
    month, total: sumUsage(cells.filter((c) => c.month === month)),
    history: Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5)).map((m) => ({ month: m, usage: sumUsage(cells.filter((c) => c.month === m)), uncovered: uncoveredOf(executions.filter((e) => e.month === m)) })),
    byTask: [...tasks, ...withoutCalls].map((g) => ({
      ...g, label: taskLabel(g.key), latency: latencyOf.get(g.key ?? "") ?? null, failed: outcomeOf.get(g.key ?? "")?.failed ?? 0, reused: outcomeOf.get(g.key ?? "")?.reused ?? 0,
    })),
    byModule: group((r) => text(r.module)).map((g) => ({ ...g, label: moduleLabel(g.key) })),
    byStage: group((r) => (r.stage_origin === "not_applicable" ? "not_applicable" : text(r.stage))).map((g) => ({ ...g, label: stageLabel(g.key) })),
    byOrganization: group((r) => text(r.organization_id)).map((g) => ({ ...g, label: g.key === null ? "Sem órgão (chamada de sistema)" : names.get(g.key) ?? `Órgão ${g.key}` })),
    byModel: group((r) => `${text(r.provider) ?? "—"} · ${text(r.model) ?? "—"}`).map((g) => ({ ...g, label: g.key })),
    linkedProcesses: processes.length === 0 ? null : {
      count: processes.length, averageMicroUsd: Math.round(linkedCost / processes.length), highestMicroUsd: processes[0].usage.costMicroUsd,
      partial: processes.some((g) => hasUnknownCost(g.usage)),
    },
    /** Quantas chamadas do mês têm cada vínculo, e de onde ele veio. */
    attribution: { module: origins("module_origin"), stage: origins("stage_origin"), process: origins("process_origin") },
    metering: { ...sumExecutions(executions.filter((e) => e.month === month)), extraAttempts: detail.reduce((s, r) => s + num(r.extra_attempts), 0) },
    tariffChanges: tariffChanges(month, [...new Map(detail.map((r) => [`${text(r.provider)}|${text(r.model)}`, { provider: text(r.provider), model: text(r.model) }])).values()]),
  };
}

/**
 * Consumo de IA de UM órgão, sem caminho para a visão global: o identificador é obrigatório, conferido no banco antes de qualquer
 * agregação e aplicado na origem de todas as leituras. Órgão inexistente devolve `null`. A resposta não traz lista de órgãos.
 */
export async function getOrganizationAiUsage(month: string, organizationId: number) {
  if (!Number.isSafeInteger(organizationId) || organizationId <= 0) throw new Error("Consumo por órgão exige um identificador válido.");
  const [org] = await rows(await requireControlCenterDb(), sql`SELECT id, nome FROM organizations WHERE id = ${organizationId}`);
  if (!org) return null;
  const { byOrganization: _omitted, ...usage } = await getAiBreakdown(month, organizationId);
  return { organization: { id: num(org.id), name: String(org.nome) }, ...usage };
}

// ─── Livro comercial ────────────────────────────────────────────────────────

interface LedgerContract extends ContractForRevenue { readonly id: number; readonly totalCents: number }
interface LedgerClient { readonly id: number; readonly name: string; readonly status: string; readonly organizationId: number | null }

async function loadContracts(clientId?: number): Promise<LedgerContract[]> {
  return (await rows(await requireControlCenterDb(), sql`SELECT id, client_id, status, starts_on, ends_on, terminated_on, monthly_cents, total_cents FROM commercial_contracts
    WHERE status <> 'draft'${clientId === undefined ? sql`` : sql` AND client_id = ${clientId}`}`)).map((r) => ({
    id: num(r.id), clientId: num(r.client_id), status: String(r.status), startsOn: text(r.starts_on), endsOn: text(r.ends_on), terminatedOn: text(r.terminated_on),
    monthlyCents: r.monthly_cents == null ? null : num(r.monthly_cents), totalCents: num(r.total_cents),
  }));
}
async function loadClients(): Promise<LedgerClient[]> {
  return (await rows(await requireControlCenterDb(), sql`SELECT id, legal_name, commercial_status, organization_id FROM commercial_clients ORDER BY legal_name, id`)).map((r) => ({
    id: num(r.id), name: String(r.legal_name), status: String(r.commercial_status), organizationId: r.organization_id == null ? null : num(r.organization_id),
  }));
}

// ─── Despesas e câmbio (0331) ───────────────────────────────────────────────

export interface ExpenseRecord extends Expense {
  readonly fxSource: string | null; readonly fxReferenceOn: string | null; readonly documentRef: string | null; readonly statusReason: string | null; readonly rowVersion: number;
}
export interface FxRecord { readonly competence: string; readonly brlPerUsdMicro: number; readonly source: string; readonly referenceOn: string; readonly rowVersion: number }

const toExpense = (r: Row): ExpenseRecord => ({
  id: num(r.id), vendor: String(r.vendor), description: String(r.description), category: String(r.category) as ExpenseCategory, behavior: r.behavior === "variable" ? "variable" : "fixed",
  recurrence: r.recurrence === "recurring" ? "recurring" : "one_off", allocation: r.allocation === "direct" ? "direct" : "shared", clientId: r.client_id == null ? null : num(r.client_id),
  aiProvider: text(r.ai_provider), currency: r.currency === "USD" ? "USD" : "BRL", amountCents: num(r.amount_cents), fxBrlPerUsdMicro: r.fx_brl_per_usd_micro == null ? null : num(r.fx_brl_per_usd_micro),
  fxSource: text(r.fx_source), fxReferenceOn: text(r.fx_reference_on), competence: String(r.competence), competenceEnd: text(r.competence_end), documentRef: text(r.document_ref),
  status: r.status === "active" ? "active" : "cancelled", statusReason: text(r.status_reason), rowVersion: num(r.row_version),
});

export interface ExpenseBook { readonly available: boolean; readonly expenses: ExpenseRecord[]; readonly fx: FxRecord[] }

export async function loadExpenseBook(): Promise<ExpenseBook> {
  const db = await requireControlCenterDb();
  try {
    const [expenses, fx] = await Promise.all([
      rows(db, sql`SELECT * FROM platform_expenses ORDER BY competence DESC, id DESC`),
      rows(db, sql`SELECT * FROM platform_fx_premises ORDER BY competence DESC`),
    ]);
    return {
      available: true, expenses: expenses.map(toExpense),
      fx: fx.map((r) => ({ competence: String(r.competence), brlPerUsdMicro: num(r.brl_per_usd_micro), source: String(r.source), referenceOn: String(r.reference_on), rowVersion: num(r.row_version) })),
    };
  } catch (err) {
    if (isMissingTable(err)) return { available: false, expenses: [], fx: [] };
    throw err;
  }
}

/** Câmbio que vale no mês: o declarado para ele ou, na falta, o último dos três meses anteriores. A tela mostra de qual mês veio, com fonte e data. */
export const fxFor = (book: Pick<ExpenseBook, "fx">, month: string): FxRecord | null =>
  book.fx.filter((f) => f.competence <= month && f.competence >= addMonths(month, -3)).sort((a, b) => b.competence.localeCompare(a.competence))[0] ?? null;

export interface ExpenseFields {
  readonly vendor: string; readonly description: string; readonly category: ExpenseCategory; readonly behavior: Expense["behavior"]; readonly recurrence: Expense["recurrence"];
  readonly allocation: Expense["allocation"]; readonly clientId: number | null; readonly aiProvider: string | null; readonly currency: Expense["currency"]; readonly amountCents: number;
  readonly fxBrlPerUsdMicro: number | null; readonly fxSource: string | null; readonly fxReferenceOn: string | null; readonly competence: string; readonly competenceEnd: string | null; readonly documentRef: string | null;
}

const UNAVAILABLE = "O registro de despesas ainda não está disponível neste ambiente.";
const STALE = "O lançamento foi alterado por outra pessoa. Recarregue antes de continuar.";
const REUSED = "Esta chave de idempotência já foi usada por um registro diferente. Recarregue e tente novamente.";
const corr = (a: ControlCenterActor): string => a.correlationId.slice(0, 64);

function assertCoherent(f: ExpenseFields): void {
  const bad = (m: string): never => { throw new CommercialRecordError("INVALID", m); };
  if ((f.allocation === "direct") !== (f.clientId !== null)) bad("Despesa direta exige o cliente; despesa compartilhada não tem cliente.");
  if (f.competenceEnd !== null && (f.recurrence !== "recurring" || f.competenceEnd < f.competence)) bad("O mês final só vale para despesa recorrente e não pode ser anterior ao inicial.");
  if (f.fxBrlPerUsdMicro !== null && (!f.fxSource || !f.fxReferenceOn)) bad("Informe a fonte e a data do câmbio.");
  if (f.aiProvider !== null && (f.recurrence !== "one_off" || f.allocation !== "shared" || f.category !== "ia")) bad("Fatura de provedor de IA é lançada por mês, como despesa eventual e compartilhada de inteligência artificial.");
}

async function writable<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (err) {
    if (isMissingTable(err)) throw new CommercialRecordError("INVALID_TRANSITION", UNAVAILABLE);
    if (hasDriverCode(err, "ER_LOCK_DEADLOCK")) throw new CommercialRecordError("VERSION_CONFLICT", "Outra pessoa gravou ao mesmo tempo. Recarregue antes de continuar.");
    throw err;
  }
}

async function assertClient(tx: DbExecutor, clientId: number | null): Promise<void> {
  if (clientId === null) return;
  if ((await rows(tx, sql`SELECT id FROM commercial_clients WHERE id = ${clientId}`)).length === 0) throw new CommercialRecordError("CLIENT_NOT_FOUND", "Cliente não encontrado.");
}

export async function createExpense(actor: ControlCenterActor, f: ExpenseFields, idempotencyKey: string): Promise<{ id: number; replayed: boolean }> {
  assertCoherent(f);
  const requestHash = commercialRequestHash(["expense.create", f]);
  return writable(async () => {
    const db = await requireControlCenterDb();
    const replay = async (): Promise<{ id: number; replayed: boolean } | null> => {
      const [ex] = await rows(db, sql`SELECT id, request_hash FROM platform_expenses WHERE idempotency_key = ${idempotencyKey}`);
      if (!ex) return null;
      if (ex.request_hash !== requestHash) throw new CommercialRecordError("IDEMPOTENCY_KEY_REUSED", REUSED);
      return { id: num(ex.id), replayed: true };
    };
    const existing = await replay();
    if (existing) return existing;
    try {
      return await db.transaction(async (tx) => {
        await assertClient(tx, f.clientId);
        const { insertId } = await affected(tx, sql`INSERT INTO platform_expenses
          (vendor, description, category, behavior, recurrence, allocation, client_id, ai_provider, currency, amount_cents, fx_brl_per_usd_micro, fx_source, fx_reference_on,
           competence, competence_end, source, document_ref, status, created_by_user_id, idempotency_key, request_hash, correlation_id)
          VALUES (${f.vendor}, ${f.description}, ${f.category}, ${f.behavior}, ${f.recurrence}, ${f.allocation}, ${f.clientId}, ${f.aiProvider}, ${f.currency}, ${f.amountCents},
           ${f.fxBrlPerUsdMicro}, ${f.fxSource}, ${f.fxReferenceOn}, ${f.competence}, ${f.competenceEnd}, 'manual', ${f.documentRef}, 'active', ${actor.actorUserId}, ${idempotencyKey}, ${requestHash}, ${corr(actor)})`);
        await insertControlCenterAudit(tx, actor, { operation: "platform_expense_created", expenseId: insertId, category: f.category, competence: f.competence, currency: f.currency, amountCents: f.amountCents, aiProvider: f.aiProvider });
        return { id: insertId, replayed: false };
      });
    } catch (err) {
      const raced = isDuplicateKeyError(err) ? await replay() : null; // dois envios da mesma intenção ao mesmo tempo
      if (raced) return raced;
      throw err;
    }
  });
}

async function lockActiveExpense(tx: DbExecutor, id: number, expectedRowVersion: number): Promise<ExpenseRecord> {
  const [r] = await rows(tx, sql`SELECT * FROM platform_expenses WHERE id = ${id} FOR UPDATE`);
  if (!r) throw new CommercialRecordError("NOT_FOUND", "Lançamento não encontrado.");
  const e = toExpense(r);
  if (e.rowVersion !== expectedRowVersion) throw new CommercialRecordError("VERSION_CONFLICT", STALE);
  if (e.status !== "active") throw new CommercialRecordError("INVALID_TRANSITION", "Lançamento cancelado não pode ser alterado.");
  return e;
}

export async function updateExpense(actor: ControlCenterActor, id: number, f: ExpenseFields, expectedRowVersion: number): Promise<void> {
  assertCoherent(f);
  await writable(async () => (await requireControlCenterDb()).transaction(async (tx) => {
    const before = await lockActiveExpense(tx, id, expectedRowVersion);
    await assertClient(tx, f.clientId);
    await tx.execute(sql`UPDATE platform_expenses SET vendor = ${f.vendor}, description = ${f.description}, category = ${f.category}, behavior = ${f.behavior}, recurrence = ${f.recurrence},
      allocation = ${f.allocation}, client_id = ${f.clientId}, ai_provider = ${f.aiProvider}, currency = ${f.currency}, amount_cents = ${f.amountCents}, fx_brl_per_usd_micro = ${f.fxBrlPerUsdMicro},
      fx_source = ${f.fxSource}, fx_reference_on = ${f.fxReferenceOn}, competence = ${f.competence}, competence_end = ${f.competenceEnd}, document_ref = ${f.documentRef},
      row_version = row_version + 1, updated_by_user_id = ${actor.actorUserId}, updated_at = CURRENT_TIMESTAMP(3), correlation_id = ${corr(actor)} WHERE id = ${id}`);
    // Valor anterior fica na auditoria: corrigir um lançamento não apaga o que estava registrado.
    const old = before as unknown as Record<string, unknown>;
    const changed = Object.fromEntries(Object.entries(f).filter(([k, v]) => old[k] !== v).map(([k, v]) => [k, { before: old[k], after: v }]));
    await insertControlCenterAudit(tx, actor, { operation: "platform_expense_updated", expenseId: id, changed });
  }));
}

export async function cancelExpense(actor: ControlCenterActor, id: number, reason: string, expectedRowVersion: number): Promise<void> {
  await writable(async () => (await requireControlCenterDb()).transaction(async (tx) => {
    const e = await lockActiveExpense(tx, id, expectedRowVersion);
    await tx.execute(sql`UPDATE platform_expenses SET status = 'cancelled', status_reason = ${reason}, row_version = row_version + 1, updated_by_user_id = ${actor.actorUserId},
      updated_at = CURRENT_TIMESTAMP(3), correlation_id = ${corr(actor)} WHERE id = ${id}`);
    await insertControlCenterAudit(tx, actor, { operation: "platform_expense_cancelled", expenseId: id, amountCents: e.amountCents, currency: e.currency, reason });
  }));
}

export async function setFxPremise(actor: ControlCenterActor, p: Omit<FxRecord, "rowVersion">, expectedRowVersion: number): Promise<void> {
  await writable(async () => (await requireControlCenterDb()).transaction(async (tx) => {
    const [cur] = await rows(tx, sql`SELECT brl_per_usd_micro, row_version FROM platform_fx_premises WHERE competence = ${p.competence} FOR UPDATE`);
    const stale = (): never => { throw new CommercialRecordError("VERSION_CONFLICT", "O câmbio deste mês foi alterado por outra pessoa. Recarregue antes de continuar."); };
    if ((cur ? num(cur.row_version) : 0) !== expectedRowVersion) stale();
    if (cur) {
      await tx.execute(sql`UPDATE platform_fx_premises SET brl_per_usd_micro = ${p.brlPerUsdMicro}, source = ${p.source}, reference_on = ${p.referenceOn}, row_version = row_version + 1,
        updated_by_user_id = ${actor.actorUserId}, updated_at = CURRENT_TIMESTAMP(3), correlation_id = ${corr(actor)} WHERE competence = ${p.competence}`);
    } else {
      try {
        await tx.execute(sql`INSERT INTO platform_fx_premises (competence, brl_per_usd_micro, source, reference_on, row_version, updated_by_user_id, correlation_id)
          VALUES (${p.competence}, ${p.brlPerUsdMicro}, ${p.source}, ${p.referenceOn}, 1, ${actor.actorUserId}, ${corr(actor)})`);
      } catch (err) { if (isDuplicateKeyError(err)) stale(); throw err; }
    }
    await insertControlCenterAudit(tx, actor, { operation: "platform_fx_premise_set", competence: p.competence, before: cur ? num(cur.brl_per_usd_micro) : null, after: p.brlPerUsdMicro, source: p.source, referenceOn: p.referenceOn });
  }));
}

// ─── Leituras compostas ─────────────────────────────────────────────────────

const fxView = (fx: FxRecord | null) => (fx ? { competence: fx.competence, brlPerUsdMicro: fx.brlPerUsdMicro, source: fx.source, referenceOn: fx.referenceOn } : null);

export function clientMonth(client: Pick<LedgerClient, "id" | "organizationId">, month: string, today: string, ledger: { contracts: readonly LedgerContract[]; cells: readonly UsageCell[]; executions: readonly ExecutionCell[]; book: ExpenseBook }) {
  const inForce = ledger.contracts.filter((c) => c.clientId === client.id && contractInForce(c, referenceDay(month, today)));
  const known = inForce.filter((c) => c.monthlyCents !== null);
  const cells = ledger.cells.filter((c) => c.month === month);
  const usage = client.organizationId === null ? null : sumUsage(cells.filter((c) => c.organizationId === client.organizationId));
  const revenueBaseCents = known.length ? known.reduce((s, c) => s + (c.monthlyCents ?? 0), 0) : null;
  const withoutMonthlyValue = inForce.length - known.length;
  const uncovered = uncoveredOf(ledger.executions.filter((e) => e.month === month && e.organizationId === client.organizationId));
  const economics = clientEconomics({
    revenueBaseCents, withoutMonthlyValue, usage, uncovered, meterActive: cells.length > 0,
    directExpenses: ledger.book.expenses.filter((e) => e.clientId === client.id), competence: month, fx: fxFor(ledger.book, month),
  });
  return { month, revenueBaseCents, contracts: inForce.length, withoutMonthlyValue, usage, uncovered, ...economics, complete: economics.complete && ledger.book.available };
}

/** Situação gerencial por cliente no mês, com o mês anterior para comparação, e o consolidado do mesmo recorte. */
export async function getClientsEconomics(month: string, now: Date = new Date()) {
  const today = calendarDateInSaoPaulo(now);
  const previous = addMonths(month, -1);
  const [clients, contracts, cells, executions, book] = await Promise.all([loadClients(), loadContracts(), loadUsage(previous, month), loadExecutions(previous, month), loadExpenseBook()]);
  const ledger = { contracts, cells, executions, book };
  const all = clients.map((c) => ({ clientId: c.id, clientName: c.name, status: c.status, current: clientMonth(c, month, today, ledger), previous: clientMonth(c, previous, today, ledger) }));
  // Cliente sem contrato em vigor, sem consumo e sem custo direto não tem o que mostrar.
  const listed = all.filter((c) => c.current.contracts > 0 || (c.current.usage?.calls ?? 0) > 0 || c.current.uncovered.missing + c.current.uncovered.failed > 0 || c.current.directCount > 0);
  const comparable = listed.filter((c) => c.current.balanceCents !== null);
  /** Nenhum cliente com conta possível ⇒ desconhecido, não zero. */
  const total = (value: (m: (typeof all)[number]["current"]) => number | null): number | null => (comparable.length === 0 ? null : comparable.reduce((s, c) => s + (value(c.current) ?? 0), 0));
  const linked = new Set(clients.map((c) => c.organizationId).filter((id) => id !== null));
  return {
    month, today, expensesAvailable: book.available, fx: fxView(fxFor(book, month)), clients: listed,
    /** Só clientes com base e custo conhecidos entram no total; os demais são contados à parte. */
    totals: {
      included: comparable.length, excluded: listed.length - comparable.length,
      revenueCents: total((m) => m.revenueBaseCents), aiCents: total((m) => m.aiCents), directCents: total((m) => m.directCents),
      directCount: comparable.reduce((s, c) => s + c.current.directCount, 0), directWithoutFx: comparable.reduce((s, c) => s + c.current.directWithoutFx, 0), balanceCents: total((m) => m.balanceCents),
      complete: book.available && comparable.length === listed.length && comparable.every((c) => c.current.complete),
    },
    /** Consumo de órgão sem cliente comercial ou de sistema: não é atribuído a ninguém. */
    unassignedUsage: sumUsage(cells.filter((c) => c.month === month && (c.organizationId === null || !linked.has(c.organizationId)))),
    unassignedUncovered: uncoveredOf(executions.filter((e) => e.month === month && !linked.has(e.organizationId))),
  };
}

/** Perfil do cliente: seis meses, receita por evento (nunca somada entre si) e uso do órgão em contagens. */
export async function getClientProfile(clientId: number, now: Date = new Date()) {
  const db = await requireControlCenterDb();
  const today = calendarDateInSaoPaulo(now);
  const month = today.slice(0, 7);
  const client = (await loadClients()).find((c) => c.id === clientId);
  if (!client) return null;
  const org = client.organizationId;
  const [contracts, cells, executions, book, [inv], [rec], [use]] = await Promise.all([
    loadContracts(clientId), loadUsage(addMonths(month, -5), month), org === null ? [] : loadExecutions(addMonths(month, -5), month, org), loadExpenseBook(),
    rows(db, sql`SELECT COALESCE(SUM(gross_cents), 0) gross, COALESCE(SUM(net_cents), 0) net FROM commercial_invoices WHERE client_id = ${clientId} AND status = 'issued'`),
    rows(db, sql`SELECT COALESCE(SUM(r.amount_cents), 0) received FROM commercial_receipts r JOIN commercial_invoices i ON i.id = r.invoice_id
      WHERE i.client_id = ${clientId} AND i.status = 'issued' AND r.status = 'confirmed'`),
    org === null ? Promise.resolve([] as Row[]) : rows(db, sql`SELECT (SELECT COUNT(*) FROM organization_members WHERE organizationId = ${org} AND ativo = 1) members,
      (SELECT COUNT(*) FROM procurement_processes WHERE organization_id = ${org}) processes,
      (SELECT COUNT(*) FROM direct_procurement_workspaces WHERE organization_id = ${org}) direct_processes,
      (SELECT COUNT(*) FROM official_documents WHERE tenant_id = ${org}) official_documents`),
  ]);
  const inForce = contracts.filter((c) => contractInForce(c, today));
  return {
    clientId, clientName: client.name, organizationId: org, fx: fxView(fxFor(book, month)), expensesAvailable: book.available,
    months: Array.from({ length: 6 }, (_, i) => clientMonth(client, addMonths(month, i - 5), today, { contracts, cells, executions, book })),
    revenue: {
      contractedTotalCents: inForce.reduce((s, c) => s + c.totalCents, 0), contractsInForce: inForce.length,
      nextEndsOn: inForce.map((c) => c.endsOn).filter((d): d is string => d !== null).sort()[0] ?? null,
      billedGrossCents: num(inv?.gross), billedNetCents: num(inv?.net), receivedCents: num(rec?.received), outstandingCents: num(inv?.net) - num(rec?.received),
    },
    usage: use ? { members: num(use.members), processes: num(use.processes), directProcesses: num(use.direct_processes), officialDocuments: num(use.official_documents) } : null,
  };
}

/** Visão consolidada de 12 meses. Receita recorrente e notas são colunas distintas: não se somam. */
export async function getConsolidated(now: Date = new Date()) {
  const db = await requireControlCenterDb();
  const today = calendarDateInSaoPaulo(now);
  const last = today.slice(0, 7);
  const first = addMonths(last, -11);
  const [contracts, cells, executions, book, invoices, receipts] = await Promise.all([
    loadContracts(), loadUsage(first, last), loadExecutions(first, last), loadExpenseBook(),
    rows(db, sql`SELECT competence, COALESCE(SUM(net_cents), 0) net FROM commercial_invoices WHERE status = 'issued' AND competence >= ${first} GROUP BY competence`),
    rows(db, sql`SELECT SUBSTRING(r.received_on, 1, 7) month, COALESCE(SUM(r.amount_cents), 0) received FROM commercial_receipts r WHERE r.status = 'confirmed' AND r.received_on >= ${`${first}-01`} GROUP BY SUBSTRING(r.received_on, 1, 7)`),
  ]);
  const net = new Map(invoices.map((r) => [String(r.competence), num(r.net)]));
  const received = new Map(receipts.map((r) => [String(r.month), num(r.received)]));
  const months = Array.from({ length: 12 }, (_, i) => addMonths(first, i)).map((month) => {
    const fx = fxFor(book, month);
    const revenue = recurringRevenue(contracts, referenceDay(month, today));
    const ai = aiCostOfMonth(byProvider(cells.filter((c) => c.month === month)), book.expenses, month, fx, uncoveredByProvider(executions.filter((e) => e.month === month)));
    const expenses = expenseTotals(book.expenses, month, fx);
    const variable = ai.cents === null ? null : ai.cents + expenses.variableDirectCents + expenses.variableSharedCents;
    const complete = book.available && expenses.withoutFx === 0 && ai.gaps.length === 0 && revenue.withoutMonthlyValue === 0;
    const after = (cost: number): number | null => (variable === null || revenue.mrrCents === null ? null : revenue.mrrCents - variable - cost);
    return {
      month, ...revenue, billedNetCents: net.get(month) ?? 0, receivedCents: received.get(month) ?? 0, ai, expenses, fx: fxView(fx),
      afterVariableCents: after(0), afterRegisteredCents: after(expenses.fixedCents), complete,
    };
  });
  const current = months[months.length - 1];
  return { today, expensesAvailable: book.available, months, mrrCents: current.mrrCents, arrCents: current.mrrCents === null ? null : current.mrrCents * 12, contracts: current.contracts, withoutMonthlyValue: current.withoutMonthlyValue };
}

export async function listExpenses() {
  const [book, clients] = await Promise.all([loadExpenseBook(), loadClients()]);
  const names = new Map(clients.map((c) => [c.id, c.name]));
  const months = calendarDateInSaoPaulo(new Date()).slice(0, 7);
  return {
    available: book.available, fx: book.fx, clients: clients.map((c) => ({ id: c.id, name: c.name })),
    expenses: book.expenses.map((e) => ({ ...e, clientName: e.clientId === null ? null : names.get(e.clientId) ?? null, brlCents: expenseBrlCents(e, fxFor(book, e.recurrence === "one_off" ? e.competence : months)), appliesNow: expenseAppliesTo(e, months) })),
  };
}

export async function getReconciliation(month: string, now: Date = new Date()) {
  const open = month >= now.toISOString().slice(0, 7);
  const [cells, executions, book] = await Promise.all([loadUsage(month, month), loadExecutions(month, month), loadExpenseBook()]);
  const uncovered = uncoveredByProvider(executions);
  const estimates = byProvider(cells);
  const invoiced = book.expenses.filter((e) => e.aiProvider !== null && expenseAppliesTo(e, month)).map((e) => e.aiProvider as string);
  const fx = fxFor(book, month);
  return { month, available: book.available, fx: fxView(fx), rows: [...new Set([...estimates.keys(), ...invoiced, ...uncovered.keys()])].sort().map((p) => {
    const u = uncovered.get(p) ?? NONE_UNCOVERED;
    return { ...reconcile(p, month, estimates.get(p) ?? NO_USAGE, book.expenses, fx, open, u), uncovered: u };
  }) };
}

/** Sugestão inicial da simulação, só com o que está registrado. O que não existe volta `null` e a pessoa informa. */
export async function getScenarioDefaults(now: Date = new Date(), configured?: { provider: string; model: string }) {
  const month = addMonths(calendarDateInSaoPaulo(now).slice(0, 7), -1); // último mês fechado
  const [economics, book] = await Promise.all([getClientsEconomics(month, now), loadExpenseBook()]);
  const paying = economics.clients.filter((c) => c.current.revenueBaseCents !== null);
  const measured = economics.clients.filter((c) => (c.current.usage?.costMicroUsd ?? 0) > 0);
  const fixed = monthlyFixedCosts(book.expenses, month, fxFor(book, month));
  return {
    month, fx: fxView(fxFor(book, addMonths(month, 1))), payingClients: paying.length, measuredClients: measured.length,
    /** Médias que são piso: há contrato sem valor mensal ou chamada sem custo conhecido entre os clientes contados. */
    ticketPartial: paying.some((c) => c.current.withoutMonthlyValue > 0), aiPartial: measured.some((c) => c.current.gaps.some(isFloorGap)),
    averageTicketCents: paying.length ? Math.round(paying.reduce((s, c) => s + (c.current.revenueBaseCents ?? 0), 0) / paying.length) : null,
    /** A média vem do mês fechado: se a tarifa do modelo em uso mudou depois dele, a premissa nasce no preço antigo. */
    tariffChange: configured ? tariffChanges(addMonths(month, 1), [configured]).find((t) => Date.parse(t.effectiveFrom) <= now.getTime()) ?? null : null,
    averageAiMicroUsd: measured.length ? Math.round(measured.reduce((s, c) => s + (c.current.usage?.costMicroUsd ?? 0), 0) / measured.length) : null,
    fixedCents: book.available && fixed.count > 0 && fixed.withoutFx === 0 ? fixed.cents : null,
  };
}

/** Retrato para os alertas econômicos: mês corrente contra os três anteriores e os dois últimos meses fechados. */
export async function getEconomicSnapshot(configuredModel: EconomicSnapshot["configuredModel"], now: Date = new Date()): Promise<EconomicSnapshot> {
  const db = await requireControlCenterDb();
  const today = calendarDateInSaoPaulo(now);
  const month = today.slice(0, 7);
  const closed = addMonths(month, -1);
  const [clients, contracts, cells, book, executions, [tokens], models] = await Promise.all([
    loadClients(), loadContracts(), loadUsage(addMonths(month, -3), month), loadExpenseBook(), loadExecutions(addMonths(month, -3), month),
    // Só as chamadas do motor cognitivo, o mesmo universo das execuções com que são comparadas.
    rows(db, sql`SELECT COUNT(*) n FROM ai_usage_ledger l WHERE l.created_at >= ${start(month)} AND l.created_at < ${start(addMonths(month, 1))} AND l.source = 'cognitive_task' AND l.usage_reported = 0`),
    rows(db, sql`SELECT l.provider, l.model, COUNT(*) calls FROM ai_usage_ledger l WHERE l.created_at >= ${start(month)} AND l.created_at < ${start(addMonths(month, 1))}
      AND l.usage_reported = 1 AND l.cost_micro_usd IS NULL GROUP BY l.provider, l.model`),
  ]);
  const orgIds = [...new Set(cells.filter((c) => c.month === month && c.organizationId !== null).map((c) => c.organizationId as number))];
  const names = new Map(orgIds.length ? (await rows(db, sql`SELECT id, nome FROM organizations WHERE id IN (${sql.join(orgIds.map((id) => sql`${id}`), sql`, `)})`)).map((r) => [num(r.id), String(r.nome)]) : []);
  const costOf = (org: number, m: string): number => sumUsage(cells.filter((c) => c.organizationId === org && c.month === m)).costMicroUsd;
  const ledger = { contracts, cells, executions, book };
  const fixed = (m: string) => monthlyFixedCosts(book.expenses, m, fxFor(book, m));
  // Tarifa que mudou dentro da janela comparada: a alta de custo pode ser de preço, não de uso.
  const changed = nextPriceAfter(configuredModel.model, new Date(`${addMonths(month, -3)}-01T00:00:00Z`), { provider: configuredModel.provider })?.effectiveFrom?.slice(0, 10) ?? null;
  const [fixedBefore, fixedAfter] = [fixed(closed), fixed(month)];
  const [mrrBefore, mrrNow] = [recurringRevenue(contracts, referenceDay(closed, today)), recurringRevenue(contracts, today)];
  const reconciliations = [month, closed].flatMap((m) => {
    const estimates = byProvider(cells.filter((c) => c.month === m));
    return [...new Set(book.expenses.filter((e) => e.aiProvider !== null && expenseAppliesTo(e, m)).map((e) => e.aiProvider as string))]
      .map((p) => reconcile(p, m, estimates.get(p) ?? NO_USAGE, book.expenses, fxFor(book, m), m === month, uncoveredByProvider(executions.filter((e) => e.month === m)).get(p)));
  });
  return {
    month, configuredModel, tariffChangedOn: changed && changed <= today ? changed : null,
    aiByOrganization: orgIds.map((id) => ({
      organizationId: id, organizationName: names.get(id) ?? `Órgão ${id}`, clientId: clients.find((c) => c.organizationId === id)?.id ?? null,
      currentMicroUsd: costOf(id, month), previousMicroUsd: [1, 2, 3].map((n) => costOf(id, addMonths(month, -n))),
    })),
    unpricedModels: models.map((r) => ({ provider: text(r.provider) ?? "—", model: text(r.model) ?? "—", calls: num(r.calls) })),
    metering: { ...sumExecutions(executions.filter((e) => e.month === month)), withoutTokens: num(tokens?.n) },
    mrr: mrrBefore.mrrCents === null || mrrNow.mrrCents === null || mrrNow.withoutMonthlyValue > mrrBefore.withoutMonthlyValue
      ? null : { previousCents: mrrBefore.mrrCents, currentCents: mrrNow.mrrCents },
    clientBalances: clients.map((c) => {
      const before = clientMonth(c, addMonths(closed, -1), today, ledger);
      const after = clientMonth(c, closed, today, ledger);
      return { clientId: c.id, clientName: c.name, month: closed, beforeCents: before.complete ? before.balanceCents : null, afterCents: after.complete ? after.balanceCents : null, label: after.balanceLabel };
    }),
    // Lançamento sem câmbio em um dos meses deixa a comparação sem sentido.
    fixedCosts: book.available && fixedBefore.withoutFx + fixedAfter.withoutFx === 0 ? { beforeCents: fixedBefore.cents, afterCents: fixedAfter.cents, month } : null,
    divergences: reconciliations.filter((r) => r.state === "divergente" || r.state === "sem_estimativa").map((r) => ({ provider: r.provider, month: r.competence, note: r.note, differenceBp: r.differenceBp })),
  };
}
