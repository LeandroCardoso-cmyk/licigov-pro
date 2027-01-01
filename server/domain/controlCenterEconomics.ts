/**
 * EXP-V21 D — economia gerencial do FORNECEDOR no Control Center: regras puras, sem I/O.
 *
 * Gerencial, não contábil: não apura imposto, lucro, competência contábil nem patrimônio. Três regras valem em todo o arquivo:
 *  1. ausência não é zero: custo sem medição, sem tarifa ou sem câmbio fica `null` e vem acompanhado do motivo;
 *  2. nada se soma duas vezes: contrato, nota e recebimento são eventos da mesma operação; a fatura do provedor de IA SUBSTITUI a
 *     estimativa daquele provedor no mês, nunca se soma a ela;
 *  3. dólar só vira real com câmbio declarado (valor, fonte e data). Contas em inteiros (centavos, micro-dólares), sem ponto flutuante.
 */
import type { BusinessDomainCode } from "./businessDomain";

// ─── Tempo e dinheiro ───────────────────────────────────────────────────────

export const COMPETENCE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function addMonths(competence: string, n: number): string {
  const [y, m] = competence.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

export function lastDayOf(competence: string): string {
  const [y, m] = competence.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

const divRound = (n: bigint, d: bigint): number => {
  const q = (2n * (n < 0n ? -n : n) + d) / (2n * d);
  return Number(n < 0n ? -q : q);
};

/** Micro-dólares × câmbio (micro-reais por dólar) → centavos de real, com meio centavo arredondado para cima. */
export function microUsdToBrlCents(microUsd: number, brlPerUsdMicro: number): number {
  return divRound(BigInt(microUsd) * BigInt(brlPerUsdMicro), 10_000_000_000n);
}
/** Centavos de dólar × câmbio → centavos de real. */
export function usdCentsToBrlCents(cents: number, brlPerUsdMicro: number): number {
  return divRound(BigInt(cents) * BigInt(brlPerUsdMicro), 1_000_000n);
}
/** Centésimos de ponto percentual (652 = 6,52%). `null` quando a base não permite a conta. */
export function basisPoints(part: number | null, base: number | null): number | null {
  return part === null || base === null || base <= 0 ? null : divRound(BigInt(part) * 10_000n, BigInt(base));
}

/** "5,4321" → 5432100 micro-reais por dólar. `null` = formato inválido ou fora de uma faixa plausível (0,5 a 50). */
export function parseFxRate(text: string): number | null {
  const m = /^(\d{1,2})(?:[.,](\d{1,6}))?$/.exec(text.trim());
  if (!m) return null;
  const micro = Number(m[1]) * 1_000_000 + Number((m[2] ?? "").padEnd(6, "0"));
  return micro >= 500_000 && micro <= 50_000_000 ? micro : null;
}

// ─── D1/D2: tarefa, módulo e cobertura da medição ───────────────────────────

export const AI_TASK_LABELS: Readonly<Record<string, string>> = {
  GENERATE_DOCUMENT: "Geração de documento", REVIEW_DOCUMENT: "Análise de documento", LEGAL_ANALYSIS: "Análise jurídica",
  LEGAL_REASONING: "Raciocínio jurídico", PROCUREMENT_REASONING: "Apoio à licitação", DIRECT_PROCUREMENT_REASONING: "Apoio à contratação direta",
  CONTRACT_REASONING: "Apoio a contratos", ITEM_REASONING: "Itens inteligentes", CATMAT_MATCHING: "Sugestão CATMAT/CATSER",
  RISK_ANALYSIS: "Análise de risco", COMPLIANCE_CHECK: "Verificação de conformidade", WORKFLOW_RECOMMENDATION: "Recomendação de fluxo",
  DOCUMENT_IMPROVEMENT: "Melhoria de texto",
};
export const AI_MODULE_LABELS: Readonly<Record<BusinessDomainCode, string>> = {
  processo_licitatorio: "Processo Licitatório", contratacao_direta: "Contratação Direta", contratos: "Contratos",
  parecer_juridico: "Parecer Jurídico", gestao_departamento: "Gestão do Departamento",
};
export const UNATTRIBUTED = "Sem vínculo registrado";
export const taskLabel = (task: string | null): string => (task ? AI_TASK_LABELS[task] ?? task : "Sem tarefa informada");
/** Código que o Tira-Dúvidas grava nas próprias consultas: não é módulo licenciado, mas é um destino de custo. */
export const CONSULTATION_MODULE = "institutional_consultation";
export const moduleLabel = (code: string | null): string =>
  code === null ? UNATTRIBUTED : code === CONSULTATION_MODULE ? "Tira-Dúvidas" : (AI_MODULE_LABELS as Record<string, string>)[code] ?? code;
const AI_STAGE_LABELS: Readonly<Record<string, string>> = {
  dfd: "DFD", etp: "ETP", tr: "TR", edital: "Edital", julgamento: "Julgamento", not_applicable: "Não se aplica (Tira-Dúvidas)",
};
export const stageLabel = (stage: string | null): string => (stage ? AI_STAGE_LABELS[stage] ?? stage : UNATTRIBUTED);

/** Consumo de IA que existe no sistema e NÃO passa pelo medidor. Texto exibido no painel: cobertura é sempre do universo medido. */
export const AI_METERING_GAPS: readonly string[] = [
  "Representações vetoriais (embeddings) da base de conhecimento não passam pelo medidor de chamadas.",
  "Chamadas que falham ou são repetidas pelo provedor não geram linha de consumo: a fatura pode cobrá-las.",
  "A gravação do medidor é de melhor esforço: se ela falhar, a resposta da IA segue e a chamada fica sem medição.",
];

// ─── D3/D4: receita recorrente ──────────────────────────────────────────────

export interface ContractForRevenue {
  readonly clientId: number; readonly status: string; readonly startsOn: string | null; readonly endsOn: string | null;
  readonly terminatedOn: string | null; readonly monthlyCents: number | null;
}

/** Contrato em vigor no dia `on`. Assinado com início futuro não conta; encerrado sem data de encerramento também não. */
export function contractInForce(c: ContractForRevenue, on: string): boolean {
  if (c.startsOn && c.startsOn > on) return false;
  if (c.endsOn && c.endsOn < on) return false;
  if (c.status === "active") return true;
  return c.status === "terminated" && c.terminatedOn !== null && c.terminatedOn > on;
}

/** `mrrCents` `null` = há contrato em vigor, mas nenhum informa valor mensal. */
export interface RecurringRevenue { readonly mrrCents: number | null; readonly contracts: number; readonly withoutMonthlyValue: number }

/** Receita recorrente mensal: soma do valor MENSAL declarado nos contratos em vigor. Contrato sem valor mensal é contado à parte. */
export function recurringRevenue(contracts: readonly ContractForRevenue[], on: string): RecurringRevenue {
  const inForce = contracts.filter((c) => contractInForce(c, on));
  const withoutMonthlyValue = inForce.filter((c) => c.monthlyCents === null).length;
  return {
    mrrCents: inForce.length > 0 && withoutMonthlyValue === inForce.length ? null : inForce.reduce((s, c) => s + (c.monthlyCents ?? 0), 0),
    contracts: inForce.length, withoutMonthlyValue,
  };
}

/** Dia de referência de um mês: o último, ou hoje no mês corrente. */
export const referenceDay = (competence: string, today: string): string => (lastDayOf(competence) < today ? lastDayOf(competence) : today);

// ─── D4: despesas ───────────────────────────────────────────────────────────

export const EXPENSE_CATEGORIES = ["infraestrutura", "banco_dados", "armazenamento", "ia", "email", "monitoramento", "dominio", "software", "servicos", "outros"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  infraestrutura: "Hospedagem e infraestrutura", banco_dados: "Banco de dados e cache", armazenamento: "Armazenamento e cópias", ia: "Inteligência artificial",
  email: "E-mail", monitoramento: "Monitoramento e segurança", dominio: "Domínios e certificados", software: "Software e licenças", servicos: "Serviços e suporte", outros: "Outros",
};

export interface Expense {
  readonly id: number; readonly vendor: string; readonly description: string; readonly category: ExpenseCategory;
  readonly behavior: "fixed" | "variable"; readonly recurrence: "recurring" | "one_off"; readonly allocation: "direct" | "shared";
  readonly clientId: number | null; readonly aiProvider: string | null; readonly currency: "BRL" | "USD"; readonly amountCents: number;
  readonly fxBrlPerUsdMicro: number | null; readonly competence: string; readonly competenceEnd: string | null; readonly status: "active" | "cancelled";
}

export function expenseAppliesTo(e: Expense, competence: string): boolean {
  if (e.status !== "active") return false;
  if (e.recurrence === "one_off") return e.competence === competence;
  return e.competence <= competence && (e.competenceEnd === null || competence <= e.competenceEnd);
}

export interface FxPremise { readonly competence: string; readonly brlPerUsdMicro: number }

/** Valor em reais: câmbio do próprio lançamento; sem ele, a premissa do mês; sem nenhuma, desconhecido. */
export function expenseBrlCents(e: Expense, fx: FxPremise | null): number | null {
  if (e.currency === "BRL") return e.amountCents;
  const rate = e.fxBrlPerUsdMicro ?? fx?.brlPerUsdMicro ?? null;
  return rate === null ? null : usdCentsToBrlCents(e.amountCents, rate);
}

export interface ExpenseTotals {
  readonly fixedCents: number; readonly variableSharedCents: number; readonly variableDirectCents: number;
  /** Quantidade de lançamentos de cada tipo, com ou sem câmbio: zero lançamento não é custo zero. */
  readonly fixedCount: number; readonly variableCount: number;
  /** Lançamentos em dólar sem câmbio: fora da soma, à vista. */
  readonly withoutFx: number; readonly fixedWithoutFx: number; readonly variableWithoutFx: number;
}

/** Totais do mês, SEM as faturas de provedor de IA (tratadas em `aiCostOfMonth`). */
export function expenseTotals(expenses: readonly Expense[], competence: string, fx: FxPremise | null): ExpenseTotals {
  const t = { fixedCents: 0, variableSharedCents: 0, variableDirectCents: 0, fixedCount: 0, variableCount: 0, withoutFx: 0, fixedWithoutFx: 0, variableWithoutFx: 0 };
  for (const e of expenses) {
    if (e.aiProvider !== null || !expenseAppliesTo(e, competence)) continue;
    if (e.behavior === "fixed") t.fixedCount += 1; else t.variableCount += 1;
    const cents = expenseBrlCents(e, fx);
    if (cents === null) { t.withoutFx += 1; if (e.behavior === "fixed") t.fixedWithoutFx += 1; else t.variableWithoutFx += 1; }
    else if (e.behavior === "fixed") t.fixedCents += cents;
    else if (e.allocation === "direct") t.variableDirectCents += cents;
    else t.variableSharedCents += cents;
  }
  return t;
}

/** Custo fixo que se repete todo mês: um gasto eventual não é base de simulação nem de alerta de alta. */
export function monthlyFixedCosts(expenses: readonly Expense[], competence: string, fx: FxPremise | null): { cents: number; count: number; withoutFx: number } {
  const t = expenseTotals(expenses.filter((e) => e.recurrence === "recurring" && e.behavior === "fixed"), competence, fx);
  return { cents: t.fixedCents, count: t.fixedCount, withoutFx: t.fixedWithoutFx };
}

// ─── Consumo medido e custo de IA do mês ────────────────────────────────────

export interface AiUsage { readonly calls: number; readonly costMicroUsd: number; readonly unpricedCalls: number; readonly unmeteredCalls: number }
export const NO_USAGE: AiUsage = { calls: 0, costMicroUsd: 0, unpricedCalls: 0, unmeteredCalls: 0 };
export const addUsage = (a: AiUsage, b: AiUsage): AiUsage => ({
  calls: a.calls + b.calls, costMicroUsd: a.costMicroUsd + b.costMicroUsd, unpricedCalls: a.unpricedCalls + b.unpricedCalls, unmeteredCalls: a.unmeteredCalls + b.unmeteredCalls,
});
/** Há chamada cujo custo não se conhece: o total mostrado é um piso. */
export const hasUnknownCost = (u: AiUsage): boolean => u.unpricedCalls + u.unmeteredCalls > 0;

export type AiCostGap = "sem_medicao" | "sem_cambio" | "custo_parcial" | "execucao_sem_medicao" | "falha_sem_medicao" | "sem_orgao";
export const AI_COST_GAP_LABELS: Record<AiCostGap, string> = {
  sem_medicao: "Não há consumo de IA medido neste mês.",
  sem_cambio: "Falta o câmbio do mês para converter o custo de IA em reais.",
  custo_parcial: "Parte das chamadas não tem custo conhecido: o valor é um piso.",
  execucao_sem_medicao: "Há execuções de IA sem registro de consumo: o custo delas é desconhecido, não zero.",
  falha_sem_medicao: "Há execuções que falharam na chamada ao provedor de IA: pode ter havido cobrança não medida.",
  sem_orgao: "O cliente não tem órgão vinculado: não há como atribuir consumo.",
};

/** Lacunas que tornam o custo mostrado um piso, e não o total. */
export const isFloorGap = (gap: AiCostGap): boolean => gap === "custo_parcial" || gap === "execucao_sem_medicao" || gap === "falha_sem_medicao";

/** Execuções sem linha no medidor: as que produziram saída e as que falharam na chamada ao provedor. */
export interface Uncovered { readonly missing: number; readonly failed: number }
const uncoveredGaps = (u: Uncovered): AiCostGap[] => [...(u.missing > 0 ? ["execucao_sem_medicao" as const] : []), ...(u.failed > 0 ? ["falha_sem_medicao" as const] : [])];

export interface AiCostOfMonth {
  readonly cents: number | null; readonly microUsd: number; readonly gaps: readonly AiCostGap[];
  readonly source: "none" | "estimate" | "invoice" | "mixed"; readonly invoiceCents: number;
}

/**
 * Custo de IA da plataforma no mês, por provedor: a fatura lançada substitui a estimativa daquele provedor e cobre também as execuções
 * dele que ficaram sem medição (`uncoveredByProvider`). As dos demais deixam o custo como piso.
 */
export function aiCostOfMonth(
  usageByProvider: ReadonlyMap<string, AiUsage>, expenses: readonly Expense[], competence: string, fx: FxPremise | null, uncoveredByProvider: ReadonlyMap<string, Uncovered> = new Map(),
): AiCostOfMonth {
  const invoices = expenses.filter((e) => e.aiProvider !== null && expenseAppliesTo(e, competence));
  const invoiced = new Set(invoices.map((e) => e.aiProvider as string));
  const estimated = [...usageByProvider].filter(([provider]) => !invoiced.has(provider)).map(([, u]) => u).reduce(addUsage, NO_USAGE);
  const invoiceValues = invoices.map((e) => expenseBrlCents(e, fx));
  const invoiceCents = invoiceValues.reduce<number>((s, v) => s + (v ?? 0), 0);
  const microUsd = [...usageByProvider.values()].reduce((s, u) => s + u.costMicroUsd, 0);
  const open = [...uncoveredByProvider].filter(([provider]) => !invoiced.has(provider)).map(([, u]) => u);
  const gaps = uncoveredGaps({ missing: open.reduce((s, u) => s + u.missing, 0), failed: open.reduce((s, u) => s + u.failed, 0) });
  if (invoices.length === 0 && estimated.calls === 0) return { cents: null, microUsd, gaps: gaps.length > 0 ? gaps : ["sem_medicao"], source: "none", invoiceCents: 0 };
  if (invoiceValues.includes(null) || (estimated.costMicroUsd > 0 && fx === null)) gaps.push("sem_cambio");
  if (hasUnknownCost(estimated)) gaps.push("custo_parcial");
  const nothingKnown = invoices.length === 0 && estimated.costMicroUsd === 0 && hasUnknownCost(estimated);
  const cents = gaps.includes("sem_cambio") || nothingKnown ? null : invoiceCents + (fx ? microUsdToBrlCents(estimated.costMicroUsd, fx.brlPerUsdMicro) : 0);
  return { cents, microUsd, gaps, source: invoices.length === 0 ? "estimate" : estimated.calls > 0 ? "mixed" : "invoice", invoiceCents };
}

// ─── D3: situação gerencial por cliente ─────────────────────────────────────

export interface ClientEconomicsInput {
  /** Valor mensal declarado dos contratos em vigor; `null` = nenhum contrato em vigor informa valor mensal. */
  readonly revenueBaseCents: number | null;
  /** Contratos em vigor sem valor mensal: a base mostrada é só a parte conhecida. */
  readonly withoutMonthlyValue: number;
  /** `null` = cliente sem órgão. */
  readonly usage: AiUsage | null;
  /** Execuções do órgão sem linha no medidor. */
  readonly uncovered: Uncovered;
  /** O medidor registrou algo na plataforma neste mês? Sem isso, "zero chamadas" não prova consumo zero. */
  readonly meterActive: boolean;
  readonly directExpenses: readonly Expense[];
  readonly competence: string;
  readonly fx: FxPremise | null;
}
export interface ClientEconomics {
  readonly aiCents: number | null; readonly aiShareBp: number | null; readonly directCents: number; readonly directCount: number; readonly directWithoutFx: number; readonly balanceCents: number | null;
  /** Nada do que deveria entrar no saldo ficou de fora. Falso ⇒ o saldo é mostrado como parcial e não gera alerta. */
  readonly complete: boolean;
  readonly balanceLabel: string; readonly gaps: readonly AiCostGap[]; readonly missing: readonly string[];
}

export const BALANCE_AFTER_AI = "Saldo após custo de IA";
export const BALANCE_AFTER_AI_AND_DIRECT = "Saldo após IA e custos diretos registrados";

/** Nunca é margem integral nem lucro: o rótulo diz exatamente o que foi descontado, e `missing` o que não entrou. */
export function clientEconomics(i: ClientEconomicsInput): ClientEconomics {
  const gaps: AiCostGap[] = [];
  let aiCents: number | null = null;
  if (i.usage === null) gaps.push("sem_orgao");
  else if (i.usage.calls === 0) { const open = uncoveredGaps(i.uncovered); if (open.length > 0) gaps.push(...open); else if (i.meterActive) aiCents = 0; else gaps.push("sem_medicao"); }
  else {
    gaps.push(...uncoveredGaps(i.uncovered));
    if (hasUnknownCost(i.usage)) gaps.push("custo_parcial");
    if (i.fx === null && i.usage.costMicroUsd > 0) gaps.push("sem_cambio");
    else if (i.usage.costMicroUsd > 0 || !hasUnknownCost(i.usage)) aiCents = i.fx ? microUsdToBrlCents(i.usage.costMicroUsd, i.fx.brlPerUsdMicro) : 0;
  }
  const direct = i.directExpenses.filter((e) => e.aiProvider === null && e.allocation === "direct" && expenseAppliesTo(e, i.competence));
  const values = direct.map((e) => expenseBrlCents(e, i.fx));
  const directCents = values.reduce<number>((s, v) => s + (v ?? 0), 0);
  const directWithoutFx = values.filter((v) => v === null).length;
  const balanceCents = i.revenueBaseCents === null || aiCents === null ? null : i.revenueBaseCents - aiCents - directCents;
  const missing = ["custos compartilhados", "suporte e armazenamento, se não lançados", "impostos"];
  if (directWithoutFx > 0) missing.unshift("custo direto em dólar sem câmbio");
  return {
    aiCents, aiShareBp: basisPoints(aiCents, i.revenueBaseCents), directCents, directCount: direct.length, directWithoutFx, balanceCents,
    complete: balanceCents !== null && gaps.length === 0 && directWithoutFx === 0 && i.withoutMonthlyValue === 0,
    balanceLabel: direct.length > 0 ? BALANCE_AFTER_AI_AND_DIRECT : BALANCE_AFTER_AI, gaps, missing,
  };
}

// ─── D5: cenários ───────────────────────────────────────────────────────────

export const DEFAULT_SCENARIO_CLIENTS = [5, 10, 25, 50, 100] as const;

export interface ScenarioPremises {
  readonly clients: readonly number[];
  readonly ticketCents: number;
  /** Custos mensais POR cliente. `null` = desconhecido: o cenário não inventa. */
  readonly aiMicroUsdPerClient: number | null;
  readonly brlPerUsdMicro: number | null;
  /** Variação em pontos percentuais inteiros (20 = +20%). */
  readonly usageChangePercent: number;
  readonly tariffChangePercent: number;
  readonly supportCentsPerClient: number | null;
  readonly otherVariableCentsPerClient: number | null;
  readonly fixedCents: number | null;
}
export interface ScenarioResult {
  readonly variablePerClientCents: number | null; readonly unitBalanceCents: number | null;
  readonly breakEvenClients: number | null; readonly breakEvenReason: string | null; readonly missing: readonly string[];
  readonly rows: ReadonlyArray<{ clients: number; revenueCents: number; aiCents: number | null; variableCents: number | null; fixedCents: number | null; balanceCents: number | null }>;
}

export function simulate(p: ScenarioPremises): ScenarioResult {
  const missing: string[] = [];
  // Fração exata (centavos por cliente × SCALE): só o resultado de cada quantidade é arredondado, para o erro não crescer com os clientes.
  const SCALE = 100_000_000_000_000n;
  let aiScaled: bigint | null = null;
  if (p.aiMicroUsdPerClient === null) missing.push("custo de IA por cliente");
  else if (p.aiMicroUsdPerClient === 0) aiScaled = 0n;
  else if (p.brlPerUsdMicro === null) missing.push("câmbio");
  else {
    aiScaled = BigInt(p.aiMicroUsdPerClient) * BigInt(100 + p.usageChangePercent) * BigInt(100 + p.tariffChangePercent) * BigInt(p.brlPerUsdMicro);
  }
  if (p.supportCentsPerClient === null) missing.push("suporte por cliente");
  if (p.otherVariableCentsPerClient === null) missing.push("outros custos variáveis por cliente");
  const others = p.supportCentsPerClient === null || p.otherVariableCentsPerClient === null ? null : p.supportCentsPerClient + p.otherVariableCentsPerClient;
  const aiFor = (n: number): number | null => (aiScaled === null ? null : divRound(BigInt(n) * aiScaled, SCALE));
  const variableFor = (n: number): number | null => { const ai = aiFor(n); return ai === null || others === null ? null : ai + n * others; };
  const variable = variableFor(1);
  const unitScaled = aiScaled === null || others === null ? null : BigInt(p.ticketCents - others) * SCALE - aiScaled;
  if (p.fixedCents === null) missing.push("custos fixos");
  let breakEvenClients: number | null = null;
  let breakEvenReason: string | null = null;
  if (unitScaled === null || p.fixedCents === null) breakEvenReason = `Não calculado: falta informar ${missing.join(", ")}.`;
  else if (unitScaled <= 0n) breakEvenReason = "Não há ponto de equilíbrio: cada cliente custa tanto quanto paga, ou mais.";
  else breakEvenClients = Number((BigInt(p.fixedCents) * SCALE + unitScaled - 1n) / unitScaled);
  return {
    variablePerClientCents: variable, unitBalanceCents: variable === null ? null : p.ticketCents - variable, breakEvenClients, breakEvenReason, missing,
    rows: [...new Set(p.clients)].sort((a, b) => a - b).map((n) => {
      const variableCents = variableFor(n);
      return {
        clients: n, revenueCents: n * p.ticketCents, aiCents: aiFor(n), variableCents, fixedCents: p.fixedCents,
        balanceCents: variableCents === null || p.fixedCents === null ? null : n * p.ticketCents - variableCents - p.fixedCents,
      };
    }),
  };
}

// ─── D6: conciliação da fatura do provedor com a estimativa ─────────────────

export const RECONCILIATION_TOLERANCE_BP = 1_500; // 15%

export interface Reconciliation {
  readonly provider: string; readonly competence: string; readonly estimate: AiUsage; readonly invoiceIds: readonly number[];
  readonly invoicedMicroUsd: number | null; readonly differenceMicroUsd: number | null; readonly differenceBp: number | null;
  readonly state: "sem_fatura" | "sem_estimativa" | "fatura_sem_cambio" | "em_andamento" | "dentro" | "divergente"; readonly note: string;
}

/** Fatura em dólar é comparada direto; em real, pelo câmbio do lançamento (ou do mês). Divergência é sinal de lacuna, não de erro do provedor.
 * `open`: mês ainda em andamento, em que fatura e estimativa não cobrem o mesmo período. */
export function reconcile(provider: string, competence: string, estimate: AiUsage, expenses: readonly Expense[], fx: FxPremise | null, open = false, uncovered: Uncovered = { missing: 0, failed: 0 }): Reconciliation {
  const invoices = expenses.filter((e) => e.aiProvider === provider && expenseAppliesTo(e, competence));
  const base = { provider, competence, estimate, invoiceIds: invoices.map((e) => e.id) };
  const none = { invoicedMicroUsd: null, differenceMicroUsd: null, differenceBp: null };
  if (invoices.length === 0) return { ...base, ...none, state: "sem_fatura", note: "Fatura do mês ainda não lançada." };
  const values = invoices.map((e) => {
    if (e.currency === "USD") return e.amountCents * 10_000;
    const rate = e.fxBrlPerUsdMicro ?? fx?.brlPerUsdMicro ?? null;
    return rate === null ? null : divRound(BigInt(e.amountCents) * 10_000_000_000n, BigInt(rate));
  });
  if (values.includes(null)) return { ...base, ...none, state: "fatura_sem_cambio", note: "Fatura em reais sem câmbio: não é possível comparar com a estimativa em dólar." };
  const invoicedMicroUsd = values.reduce<number>((s, v) => s + (v ?? 0), 0);
  const differenceMicroUsd = invoicedMicroUsd - estimate.costMicroUsd;
  if (estimate.costMicroUsd === 0 && !open) {
    return { ...base, invoicedMicroUsd, differenceMicroUsd, differenceBp: null, state: "sem_estimativa", note: "Há fatura, mas nenhuma chamada com custo medido deste provedor no mês." };
  }
  const differenceBp = basisPoints(differenceMicroUsd, estimate.costMicroUsd);
  if (open) return { ...base, invoicedMicroUsd, differenceMicroUsd, differenceBp, state: "em_andamento", note: "Mês em andamento: a comparação só é conclusiva depois que ele fechar." };
  const divergent = Math.abs(differenceBp ?? 0) > RECONCILIATION_TOLERANCE_BP;
  return {
    ...base, invoicedMicroUsd, differenceMicroUsd, differenceBp, state: divergent ? "divergente" : "dentro",
    note: !divergent ? "Diferença dentro da tolerância de 15%."
      : differenceMicroUsd > 0 ? `Fatura acima da estimativa${uncovered.missing + uncovered.failed > 0 ? `, e há ${uncovered.missing} execução(ões) sem registro de consumo e ${uncovered.failed} falha(s) na chamada, que a estimativa não inclui` : ""}: verifique consumo não medido (embeddings, falhas e repetições), tributos e tarifas.`
        : "Fatura abaixo da estimativa: verifique descontos, franquia gratuita e o período de corte da fatura.",
  };
}
