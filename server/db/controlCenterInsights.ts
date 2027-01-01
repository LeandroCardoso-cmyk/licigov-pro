/**
 * ADMIN-4 — indicadores do Owner no LiciGov Control Center (somente LEITURA). Tudo calculado do livro real:
 * notas `issued`, recebimentos `confirmed`, movimentos de empenho, contratos comerciais, licenças e o medidor de IA.
 * Nenhuma projeção, meta ou valor inventado; centavos inteiros; datas de calendário de São Paulo.
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import {
  aiUsageLedgerTable,
  commercialClientsTable,
  commercialCommitmentMovementsTable,
  commercialCommitmentsTable,
  commercialContractsTable,
  commercialInvoicesTable,
  commercialReceiptsTable,
  licensedModuleEventsTable,
  organizations,
} from "../../drizzle/schema";
import { requireControlCenterDb } from "./controlCenterShared";
import { costMilliMicroUsd } from "../domain/aiCostMethodology";
import { listPlatformLicensePairs } from "./licenseGovernance";
import { calendarDateInSaoPaulo, licenseStateAllowsNewOperations, type LicenseState } from "../domain/licenseResolution";
import { contractInForce } from "../domain/controlCenterEconomics";
import { calendarDaysBetween, type AlertSnapshot } from "../domain/controlCenterAlerts";
import { getBusinessDomainDefinition, ALL_BUSINESS_DOMAIN_CODES, type BusinessDomainCode } from "../domain/businessDomain";

const num = (v: unknown) => Number(v ?? 0);

export const AGING_BUCKETS = ["not_due", "d1_30", "d31_60", "d61_90", "d90_plus"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];
export const AGING_BUCKET_LABELS: Record<AgingBucket, string> = {
  not_due: "A vencer / sem vencimento", d1_30: "Vencido 1–30 dias", d31_60: "Vencido 31–60 dias", d61_90: "Vencido 61–90 dias", d90_plus: "Vencido há mais de 90 dias",
};

export function agingBucket(dueOn: string | null, today: string): AgingBucket {
  if (!dueOn) return "not_due";
  const late = calendarDaysBetween(dueOn, today);
  if (late <= 0) return "not_due";
  if (late <= 30) return "d1_30";
  if (late <= 60) return "d31_60";
  if (late <= 90) return "d61_90";
  return "d90_plus";
}

/** Últimos `n` meses (AAAA-MM) terminando no mês de `today`, do mais antigo ao mais recente. */
export function lastMonths(today: string, n: number): string[] {
  const [y, m] = today.split("-").map(Number);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

/** Notas emitidas (ativas) com o recebido confirmado de cada uma. */
async function issuedInvoicesWithReceived() {
  const db = await requireControlCenterDb();
  const invoices = await db.select({
    id: commercialInvoicesTable.id, contractId: commercialInvoicesTable.contractId, invoiceNumber: commercialInvoicesTable.invoiceNumber,
    competence: commercialInvoicesTable.competence, dueOn: commercialInvoicesTable.dueOn, grossCents: commercialInvoicesTable.grossCents,
    netCents: commercialInvoicesTable.netCents, status: commercialInvoicesTable.status, clientName: commercialClientsTable.legalName,
  }).from(commercialInvoicesTable)
    .innerJoin(commercialClientsTable, eq(commercialClientsTable.id, commercialInvoicesTable.clientId))
    .where(eq(commercialInvoicesTable.status, "issued"));
  const received = await db.select({
    invoiceId: commercialReceiptsTable.invoiceId, n: sql<string>`COALESCE(SUM(${commercialReceiptsTable.amountCents}), 0)`,
  }).from(commercialReceiptsTable)
    .innerJoin(commercialInvoicesTable, eq(commercialInvoicesTable.id, commercialReceiptsTable.invoiceId))
    .where(and(eq(commercialReceiptsTable.status, "confirmed"), eq(commercialInvoicesTable.status, "issued")))
    .groupBy(commercialReceiptsTable.invoiceId);
  const byInvoice = new Map(received.map((r) => [r.invoiceId, num(r.n)]));
  return invoices.map((i) => ({ ...i, receivedCents: byInvoice.get(i.id) ?? 0 }));
}

/** Empenhos com saldo (empenhado = movimentos; faturado = notas ativas), com o status do contrato. */
async function commitmentsWithBalance() {
  const db = await requireControlCenterDb();
  const commitments = await db.select({
    id: commercialCommitmentsTable.id, contractId: commercialCommitmentsTable.contractId, commitmentNumber: commercialCommitmentsTable.commitmentNumber,
    contractStatus: commercialContractsTable.status, clientName: commercialClientsTable.legalName,
  }).from(commercialCommitmentsTable)
    .innerJoin(commercialContractsTable, eq(commercialContractsTable.id, commercialCommitmentsTable.contractId))
    .innerJoin(commercialClientsTable, eq(commercialClientsTable.id, commercialCommitmentsTable.clientId));
  if (commitments.length === 0) return [];
  const ids = commitments.map((c) => c.id);
  const committed = await db.select({
    commitmentId: commercialCommitmentMovementsTable.commitmentId,
    n: sql<string>`COALESCE(SUM(CASE WHEN ${commercialCommitmentMovementsTable.kind} = 'annulment' THEN -${commercialCommitmentMovementsTable.amountCents} ELSE ${commercialCommitmentMovementsTable.amountCents} END), 0)`,
  }).from(commercialCommitmentMovementsTable).where(inArray(commercialCommitmentMovementsTable.commitmentId, ids))
    .groupBy(commercialCommitmentMovementsTable.commitmentId);
  const billed = await db.select({ commitmentId: commercialInvoicesTable.commitmentId, n: sql<string>`COALESCE(SUM(${commercialInvoicesTable.grossCents}), 0)` })
    .from(commercialInvoicesTable).where(and(inArray(commercialInvoicesTable.commitmentId, ids), eq(commercialInvoicesTable.status, "issued")))
    .groupBy(commercialInvoicesTable.commitmentId);
  const cm = new Map(committed.map((r) => [r.commitmentId, num(r.n)]));
  const bl = new Map(billed.map((r) => [r.commitmentId, num(r.n)]));
  return commitments.map((c) => {
    const committedCents = cm.get(c.id) ?? 0;
    return { ...c, committedCents, availableCents: committedCents - (bl.get(c.id) ?? 0) };
  });
}

/** Painel financeiro do Owner (`finance.manage`). */
export async function getFinanceDashboard(now: Date = new Date()) {
  const db = await requireControlCenterDb();
  const today = calendarDateInSaoPaulo(now);
  const invoices = await issuedInvoicesWithReceived();
  const aging = Object.fromEntries(AGING_BUCKETS.map((b) => [b, { cents: 0, count: 0 }])) as Record<AgingBucket, { cents: number; count: number }>;
  let billedNetCents = 0;
  let billedGrossCents = 0;
  let receivedCents = 0;
  for (const i of invoices) {
    billedNetCents += i.netCents;
    billedGrossCents += i.grossCents;
    receivedCents += i.receivedCents;
    const outstanding = i.netCents - i.receivedCents;
    if (outstanding <= 0) continue;
    const b = agingBucket(i.dueOn, today);
    aging[b].cents += outstanding;
    aging[b].count += 1;
  }
  const overdue = AGING_BUCKETS.filter((b) => b !== "not_due").reduce((s, b) => ({ cents: s.cents + aging[b].cents, count: s.count + aging[b].count }), { cents: 0, count: 0 });

  const months = lastMonths(today, 12);
  const receiptsByMonth = await db.select({
    month: sql<string>`SUBSTRING(${commercialReceiptsTable.receivedOn}, 1, 7)`, n: sql<string>`COALESCE(SUM(${commercialReceiptsTable.amountCents}), 0)`,
  }).from(commercialReceiptsTable)
    .where(and(eq(commercialReceiptsTable.status, "confirmed"), gte(commercialReceiptsTable.receivedOn, `${months[0]}-01`)))
    .groupBy(sql`SUBSTRING(${commercialReceiptsTable.receivedOn}, 1, 7)`);
  const billedByCompetence = await db.select({
    month: commercialInvoicesTable.competence,
    gross: sql<string>`COALESCE(SUM(${commercialInvoicesTable.grossCents}), 0)`, net: sql<string>`COALESCE(SUM(${commercialInvoicesTable.netCents}), 0)`,
  }).from(commercialInvoicesTable)
    .where(and(eq(commercialInvoicesTable.status, "issued"), gte(commercialInvoicesTable.competence, months[0])))
    .groupBy(commercialInvoicesTable.competence);
  const rcv = new Map(receiptsByMonth.map((r) => [r.month, num(r.n)]));
  const bil = new Map(billedByCompetence.map((r) => [r.month, { gross: num(r.gross), net: num(r.net) }]));

  const commitments = await commitmentsWithBalance();
  const activeCommitments = commitments.filter((c) => c.contractStatus === "active");
  const contracts = await db.select({ clientId: commercialContractsTable.clientId, status: commercialContractsTable.status, startsOn: commercialContractsTable.startsOn, endsOn: commercialContractsTable.endsOn, terminatedOn: commercialContractsTable.terminatedOn, monthlyCents: commercialContractsTable.monthlyCents })
    .from(commercialContractsTable).where(ne(commercialContractsTable.status, "draft"));
  // EXP-V21 D: mesma regra da receita recorrente. Contrato ativo com início futuro ainda não é receita do mês.
  const active = contracts.filter((c) => contractInForce(c, today));

  return {
    today,
    // ADMIN-UX-02 (UX-20): bruto e retenções explícitos (notas ativas); "a receber" continua sobre o LÍQUIDO.
    receivables: { billedGrossCents, billedWithheldCents: billedGrossCents - billedNetCents, billedNetCents, receivedCents, outstandingCents: billedNetCents - receivedCents, overdueCents: overdue.cents, overdueCount: overdue.count },
    aging: AGING_BUCKETS.map((b) => ({ bucket: b, label: AGING_BUCKET_LABELS[b], ...aging[b] })),
    monthly: months.map((m) => ({ month: m, receivedCents: rcv.get(m) ?? 0, billedGrossCents: bil.get(m)?.gross ?? 0, billedNetCents: bil.get(m)?.net ?? 0 })),
    commitments: {
      count: activeCommitments.length,
      committedCents: activeCommitments.reduce((s, c) => s + c.committedCents, 0),
      availableCents: activeCommitments.reduce((s, c) => s + c.availableCents, 0),
    },
    contracts: {
      active: active.length,
      /** Soma do valor MENSAL declarado nos contratos vigentes que o informam (sem estimar os que não informam). */
      declaredMonthlyCents: active.reduce((s, c) => s + (c.monthlyCents ?? 0), 0),
      withoutMonthlyValue: active.filter((c) => c.monthlyCents === null).length,
    },
  };
}

/**
 * D3 (COMMERCIAL-GOVERNANCE-FAST-01) — retrato de coerência cliente × contrato × licença, SOMENTE LEITURA e derivado do
 * estado canônico (nada é copiado nem persistido). Só entram órgãos com ao menos uma licença que concede novas operações
 * (ativa / a vencer). A justificativa é o `reason` da última concessão/renovação da licença vigente (campo já existente).
 */
async function loadCoherenceSnapshot(
  pairs: Awaited<ReturnType<typeof listPlatformLicensePairs>>,
  moduleLabel: (code: string) => string,
): Promise<NonNullable<AlertSnapshot["coherence"]>> {
  const granting = pairs.filter((p) => licenseStateAllowsNewOperations(p.state as LicenseState));
  if (granting.length === 0) return [];
  const db = await requireControlCenterDb();
  const orgIds = Array.from(new Set(granting.map((p) => p.organizationId)));
  const orgs = await db.select({ id: organizations.id, nome: organizations.nome }).from(organizations).where(inArray(organizations.id, orgIds));
  const clients = await db.select({
    id: commercialClientsTable.id, legalName: commercialClientsTable.legalName, status: commercialClientsTable.commercialStatus,
    organizationId: commercialClientsTable.organizationId,
  }).from(commercialClientsTable).where(inArray(commercialClientsTable.organizationId, orgIds));
  const clientIds = clients.map((c) => c.id);
  const contracts = clientIds.length
    ? await db.select({
        id: commercialContractsTable.id, clientId: commercialContractsTable.clientId, contractNumber: commercialContractsTable.contractNumber,
        status: commercialContractsTable.status, startsOn: commercialContractsTable.startsOn, endsOn: commercialContractsTable.endsOn,
      }).from(commercialContractsTable).where(inArray(commercialContractsTable.clientId, clientIds))
    : [];
  const licenseIds = granting.map((p) => p.licenseId).filter((id): id is string => !!id);
  const events = licenseIds.length
    ? await db.select({
        licensedModuleId: licensedModuleEventsTable.licensedModuleId, action: licensedModuleEventsTable.action,
        reason: licensedModuleEventsTable.reason, id: licensedModuleEventsTable.id,
      }).from(licensedModuleEventsTable)
        .where(and(inArray(licensedModuleEventsTable.licensedModuleId, licenseIds), inArray(licensedModuleEventsTable.action, ["grant", "renew"])))
        .orderBy(desc(licensedModuleEventsTable.id))
    : [];
  const latestReason = new Map<string, string | null>();
  for (const e of events) if (!latestReason.has(e.licensedModuleId)) latestReason.set(e.licensedModuleId, e.reason);
  const orgName = new Map(orgs.map((o) => [o.id, o.nome]));
  return orgIds.map((organizationId) => {
    const client = clients.find((c) => c.organizationId === organizationId) ?? null;
    return {
      organizationId,
      organizationName: orgName.get(organizationId) ?? `Organização ${organizationId}`,
      client: client ? { id: client.id, legalName: client.legalName, status: client.status } : null,
      contracts: client ? contracts.filter((c) => c.clientId === client.id).map(({ clientId: _c, ...rest }) => rest) : [],
      licenses: granting.filter((p) => p.organizationId === organizationId).map((p) => ({
        moduleCode: p.code, moduleLabel: moduleLabel(p.code), state: p.state, plan: p.plan,
        registeredReason: p.licenseId ? latestReason.get(p.licenseId) ?? null : null,
      })),
    };
  }).sort((a, b) => a.organizationId - b.organizationId);
}

/** Retrato do livro para os alertas (contratos, notas, empenhos e licenças). */
export async function getAlertSnapshot(now: Date = new Date()): Promise<AlertSnapshot> {
  const db = await requireControlCenterDb();
  const contracts = await db.select({
    id: commercialContractsTable.id, contractNumber: commercialContractsTable.contractNumber, status: commercialContractsTable.status,
    endsOn: commercialContractsTable.endsOn, clientName: commercialClientsTable.legalName,
  }).from(commercialContractsTable)
    .innerJoin(commercialClientsTable, eq(commercialClientsTable.id, commercialContractsTable.clientId))
    .where(eq(commercialContractsTable.status, "active"));
  const invoices = await issuedInvoicesWithReceived();
  const commitments = await commitmentsWithBalance();
  const allPairs = await listPlatformLicensePairs(now);
  const pairs = allPairs.filter((p) => p.state === "expiring_soon");
  const orgIds = Array.from(new Set(pairs.map((p) => p.organizationId)));
  const orgs = orgIds.length ? await db.select({ id: organizations.id, nome: organizations.nome }).from(organizations).where(inArray(organizations.id, orgIds)) : [];
  const orgName = new Map(orgs.map((o) => [o.id, o.nome]));
  const moduleLabel = (code: string) =>
    (ALL_BUSINESS_DOMAIN_CODES as readonly string[]).includes(code) ? getBusinessDomainDefinition(code as BusinessDomainCode).name : code;
  const coherence = await loadCoherenceSnapshot(allPairs, moduleLabel);
  return {
    contracts,
    coherence,
    invoices: invoices.map((i) => ({
      id: i.id, contractId: i.contractId, invoiceNumber: i.invoiceNumber, clientName: i.clientName, status: i.status,
      dueOn: i.dueOn, netCents: i.netCents, receivedCents: i.receivedCents,
    })),
    commitments: commitments.map((c) => ({
      id: c.id, contractId: c.contractId, commitmentNumber: c.commitmentNumber, clientName: c.clientName, contractStatus: c.contractStatus,
      committedCents: c.committedCents, availableCents: c.availableCents,
    })),
    licenses: pairs.map((p) => ({
      organizationId: p.organizationId, moduleCode: p.code, organizationName: orgName.get(p.organizationId) ?? `Organização ${p.organizationId}`,
      moduleLabel: moduleLabel(p.code), state: p.state, endsOn: p.validUntil,
    })),
  };
}

/**
 * Custo de IA (medidor `ai_usage_ledger`) dos últimos `monthsBack` meses: por mês, por organização (mês corrente e
 * anterior) e por modelo. Separa chamadas SEM medição (provider não reportou tokens) e NÃO ESTIMADAS (sem tarifa no
 * registro).
 *
 * ADMIN-UX-03 — distingue, sem misturar: (1) custo REGISTRADO na chamada (soma do medidor); (2) estimativa RETROSPECTIVA
 * explícita para chamadas gravadas sem preço cujo modelo hoje tem tarifa vigente NAQUELE instante (calculada só aqui, por
 * hora cheia UTC — as vigências são sempre em hora cheia —, nunca gravada nem somada ao registrado); (3) custo
 * DESCONHECIDO (sem tarifa nem retrospectiva). Cobertura em tokens para não apresentar subtotal como total.
 */
export async function getAiUsageSummary(now: Date = new Date(), monthsBack = 6) {
  const db = await requireControlCenterDb();
  // O medidor grava e agrupa em UTC: pelo mês de São Paulo, as chamadas das três últimas horas do mês sumiam da série.
  const months = lastMonths(now.toISOString().slice(0, 10), monthsBack);
  const since = `${months[0]}-01 00:00:00.000`;
  const L = aiUsageLedgerTable;
  const monthExpr = sql<string>`DATE_FORMAT(${L.createdAt}, '%Y-%m')`;
  const agg = {
    calls: sql<string>`COUNT(*)`,
    reported: sql<string>`COALESCE(SUM(${L.usageReported}), 0)`,
    inputTokens: sql<string>`COALESCE(SUM(${L.inputTokens}), 0)`,
    outputTokens: sql<string>`COALESCE(SUM(${L.outputTokens}), 0)`,
    reasoningTokens: sql<string>`COALESCE(SUM(${L.reasoningTokens}), 0)`,
    cachedInputTokens: sql<string>`COALESCE(SUM(${L.cachedInputTokens}), 0)`,
    costMicroUsd: sql<string>`COALESCE(SUM(${L.costMicroUsd}), 0)`,
    pricedTokens: sql<string>`COALESCE(SUM(CASE WHEN ${L.costMicroUsd} IS NOT NULL THEN ${L.inputTokens} + ${L.outputTokens} ELSE 0 END), 0)`,
    unpriced: sql<string>`COALESCE(SUM(CASE WHEN ${L.usageReported} = 1 AND ${L.costMicroUsd} IS NULL THEN 1 ELSE 0 END), 0)`,
  };
  type AggRow = { [K in keyof typeof agg]: string };
  const shape = (r: AggRow) => ({
    calls: num(r.calls), unmeteredCalls: num(r.calls) - num(r.reported), unpricedCalls: num(r.unpriced),
    inputTokens: num(r.inputTokens), outputTokens: num(r.outputTokens),
    reasoningTokens: num(r.reasoningTokens), cachedInputTokens: num(r.cachedInputTokens),
    costMicroUsd: num(r.costMicroUsd), pricedTokens: num(r.pricedTokens),
  });

  // Estimativa retrospectiva: chamadas medidas e gravadas sem preço, agrupadas por hora cheia UTC/modelo/organização.
  const hourExpr = sql<string>`DATE_FORMAT(${L.createdAt}, '%Y-%m-%d %H:00:00')`;
  const unpricedGroups = await db.select({
    hour: hourExpr, provider: L.provider, model: L.model, organizationId: L.organizationId,
    calls: sql<string>`COUNT(*)`,
    inputTokens: sql<string>`COALESCE(SUM(${L.inputTokens}), 0)`,
    outputTokens: sql<string>`COALESCE(SUM(${L.outputTokens}), 0)`,
    cachedInputTokens: sql<string>`COALESCE(SUM(${L.cachedInputTokens}), 0)`,
  }).from(L)
    .where(and(gte(L.createdAt, since), eq(L.usageReported, 1), isNull(L.costMicroUsd)))
    .groupBy(hourExpr, L.provider, L.model, L.organizationId);
  type Retro = { calls: number; milli: number; tokens: number };
  const retroBy = { month: new Map<string, Retro>(), org: new Map<string, Retro>(), model: new Map<string, Retro>() };
  const bump = (m: Map<string, Retro>, k: string, calls: number, milli: number, tokens: number) => {
    const cur = m.get(k) ?? { calls: 0, milli: 0, tokens: 0 };
    m.set(k, { calls: cur.calls + calls, milli: cur.milli + milli, tokens: cur.tokens + tokens });
  };
  const recentWindowStart = months[Math.max(0, months.length - 2)];
  const modelKey = (provider: string | null, model: string | null) => `${provider ?? "—"}\u0000${model ?? "—"}`;
  for (const g of unpricedGroups) {
    const at = new Date(`${String(g.hour).replace(" ", "T")}Z`);
    const inTok = num(g.inputTokens), outTok = num(g.outputTokens), cached = num(g.cachedInputTokens);
    const milli = costMilliMicroUsd({ model: g.model, at, inputTokens: inTok, outputTokens: outTok, cachedInputTokens: cached }, { provider: g.provider });
    if (milli === null) continue; // segue "não estimado"
    const calls = num(g.calls);
    const month = String(g.hour).slice(0, 7);
    bump(retroBy.month, month, calls, milli, inTok + outTok);
    if (month >= recentWindowStart) bump(retroBy.org, String(g.organizationId ?? "null"), calls, milli, inTok + outTok);
    bump(retroBy.model, modelKey(g.provider, g.model), calls, milli, inTok + outTok);
  }
  const retro = (r: Retro | undefined) => ({
    retroCalls: r?.calls ?? 0, retroCostMicroUsd: r ? Math.ceil(r.milli / 1_000) : 0, retroTokens: r?.tokens ?? 0,
  });
  const withRetro = <T extends ReturnType<typeof shape>>(b: T, r: Retro | undefined) => {
    const x = retro(r);
    return { ...b, ...x, unknownCostCalls: b.unpricedCalls - x.retroCalls };
  };

  const byMonthRows = await db.select({ month: monthExpr, ...agg }).from(L)
    .where(gte(L.createdAt, since)).groupBy(monthExpr);
  const byMonth = new Map(byMonthRows.map((r) => [r.month, shape(r)]));
  const recentSince = `${recentWindowStart}-01 00:00:00.000`;
  const byOrgRows = await db.select({ organizationId: L.organizationId, orgName: organizations.nome, ...agg })
    .from(L).leftJoin(organizations, eq(organizations.id, L.organizationId))
    .where(gte(L.createdAt, recentSince))
    .groupBy(L.organizationId, organizations.nome)
    .orderBy(desc(sql`COALESCE(SUM(${L.costMicroUsd}), 0)`), desc(sql`COUNT(*)`)).limit(50);
  const byModelRows = await db.select({ provider: L.provider, model: L.model, ...agg })
    .from(L).where(gte(L.createdAt, since))
    .groupBy(L.provider, L.model);
  const byVersionRows = await db.select({
    priceVersion: L.priceVersion, calls: sql<string>`COUNT(*)`, costMicroUsd: sql<string>`COALESCE(SUM(${L.costMicroUsd}), 0)`,
  }).from(L).where(and(gte(L.createdAt, since), isNotNull(L.costMicroUsd))).groupBy(L.priceVersion);
  const empty = shape({ calls: "0", reported: "0", inputTokens: "0", outputTokens: "0", reasoningTokens: "0", cachedInputTokens: "0", costMicroUsd: "0", pricedTokens: "0", unpriced: "0" });
  return {
    months: months.map((m) => ({ month: m, ...withRetro(byMonth.get(m) ?? empty, retroBy.month.get(m)) })),
    byOrganization: byOrgRows.map((r) => ({
      organizationId: r.organizationId ?? null,
      organizationName: r.organizationId === null ? "Sem organização (chamada de sistema)" : (r.orgName ?? `Organização ${r.organizationId}`),
      ...withRetro(shape(r), retroBy.org.get(String(r.organizationId ?? "null"))),
    })),
    byModel: byModelRows.map((r) => ({
      provider: r.provider ?? "—", model: r.model ?? "—", ...withRetro(shape(r), retroBy.model.get(modelKey(r.provider, r.model))),
    })),
    byPriceVersion: byVersionRows.map((r) => ({ priceVersion: r.priceVersion ?? "—", calls: num(r.calls), costMicroUsd: num(r.costMicroUsd) })),
    windowStart: months[0],
    recentWindowStart,
  };
}
