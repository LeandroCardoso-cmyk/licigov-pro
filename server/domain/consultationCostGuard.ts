/**
 * TIRA-DUVIDAS-COST-GUARD-01 — limite de custo de IA do Tira-Dúvidas · Domínio puro.
 *
 * O teto de UMA mensagem (todas as chamadas e tentativas) é o envelope já existente (`cognitiveCostBudget`). Aqui fica só o que
 * o envelope não cobre: o acumulado do ÓRGÃO entre mensagens, conversas, rotas e processos do servidor. O débito de cada
 * consulta vive no próprio registro dela (`context_snapshot.costGuard`), sem tabela, medidor ou motor novos.
 *
 * Valores: `committed` é o débito conservador (reserva, depois teto das tentativas iniciadas); `estimated` é o cálculo pelos tokens
 * reportados; `billed` é a fatura do provedor, que não é integrada e por isso é sempre null.
 */
export const CONSULTATION_COST_WINDOW_MS = 24 * 60 * 60_000;
/**
 * Limite TEMPORÁRIO de um órgão (ex.: homologação com custo autorizado). Quem o liga é a flag por órgão já governada e auditada
 * (`featureFlagAdminService`); o valor e o período são fixos no código. Ele só REDUZ o saldo: soma-se aos limites gerais, nunca os troca.
 * O período é maior que 24 horas para que esperar um dia não devolva saldo durante a homologação.
 */
export const CONSULTATION_TEMPORARY_LIMIT_FLAG = "FF_CONSULTATION_TEMPORARY_COST_LIMIT";
export const CONSULTATION_TEMPORARY_LIMIT_MICRO_USD = 500_000;
export const CONSULTATION_TEMPORARY_WINDOW_MS = 7 * CONSULTATION_COST_WINDOW_MS;
/** Reserva aberta há mais que isto é de uma execução interrompida: continua debitada, mas não vale pedir para "aguardar". */
const IN_FLIGHT_MS = 5 * 60_000;

export interface ConsultationCostGuard {
  readonly v: 1;
  readonly state: "reserved" | "settled";
  /** Instante da reserva (ISO, UTC). */
  readonly at: string;
  readonly messageLimitMicroUsd: number;
  readonly orgLimitMicroUsd: number;
  /** Limite temporário do órgão em vigor na reserva. Ausente ⇒ só os limites gerais. */
  readonly temporaryLimitMicroUsd?: number;
  readonly committedMicroUsd: number;
  readonly estimatedMicroUsd: number | null;
  readonly billedMicroUsd: null;
  readonly executions: number;
  /** Códigos das recusas ocorridas nesta mensagem. */
  readonly refusals: readonly string[];
}

export interface ConsultationCostLimits { readonly messageMicroUsd: number; readonly orgWindowMicroUsd: number }

/** O que reduziu o valor concedido: consumo já feito pelo órgão ou outra pergunta ainda em andamento. */
export type CostConstraint = "org_limit" | "temporary_limit" | "in_flight";
export type CostReservationOutcome =
  | { readonly status: "granted"; readonly guard: ConsultationCostGuard; readonly constraint: CostConstraint | null }
  | { readonly status: "refused"; readonly reason: CostConstraint | "inconsistent" }
  /** Este registro já gastou: repetir a execução nele apagaria o débito anterior. */
  | { readonly status: "duplicate" };

const amount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** `null` = sem débito registrado; `"invalid"` = registro ilegível (quem soma deve recusar, nunca presumir zero). */
export function parseCostGuard(raw: unknown): ConsultationCostGuard | "invalid" | null {
  if (raw === null || raw === undefined) return null;
  const g = raw as Partial<ConsultationCostGuard>;
  const ok = typeof raw === "object" && g.v === 1 && (g.state === "reserved" || g.state === "settled")
    && amount(g.committedMicroUsd) && typeof g.at === "string" && !Number.isNaN(Date.parse(g.at));
  return ok ? (raw as ConsultationCostGuard) : "invalid";
}

export function readCostGuard(snapshot: string | null): ConsultationCostGuard | "invalid" | null {
  if (!snapshot) return null;
  try { return parseCostGuard((JSON.parse(snapshot) as { costGuard?: unknown } | null)?.costGuard); }
  catch { return "invalid"; }
}

/** O registro já tem gasto (ou reserva em aberto) que uma nova execução apagaria? */
export const hasRecordedCost = (g: ConsultationCostGuard | "invalid" | null): boolean =>
  g === "invalid" || (g !== null && (g.state === "reserved" || g.committedMicroUsd > 0));

/** Decide a reserva de uma mensagem. Deve rodar com o órgão travado: leitura e gravação na mesma transação. */
export function decideCostReservation(
  own: ConsultationCostGuard | "invalid" | null,
  others: readonly (ConsultationCostGuard | "invalid" | null)[],
  limits: ConsultationCostLimits,
  at: Date,
  temporaryLimit = false,
): CostReservationOutcome {
  if (hasRecordedCost(own)) return { status: "duplicate" };
  if (!amount(limits.messageMicroUsd) || !amount(limits.orgWindowMicroUsd)) return { status: "refused", reason: "inconsistent" };
  let used = 0;
  let usedTemporary = 0;
  let inFlight = 0;
  for (const g of others) {
    if (g === null) continue;
    if (g === "invalid") return { status: "refused", reason: "inconsistent" };
    const age = at.getTime() - Date.parse(g.at);
    if (temporaryLimit && age < CONSULTATION_TEMPORARY_WINDOW_MS) usedTemporary += g.committedMicroUsd;
    if (age >= CONSULTATION_COST_WINDOW_MS) continue;
    used += g.committedMicroUsd;
    if (g.state === "reserved" && age < IN_FLIGHT_MS) inFlight += g.committedMicroUsd;
  }
  const generalLeft = limits.orgWindowMicroUsd - used;
  const temporaryLeft = temporaryLimit ? CONSULTATION_TEMPORARY_LIMIT_MICRO_USD - usedTemporary : Infinity;
  const grantFor = (released: number): number => Math.min(limits.messageMicroUsd, Math.max(0, Math.min(generalLeft, temporaryLeft) + released));
  const granted = grantFor(0);
  const constraint: CostConstraint | null = granted >= limits.messageMicroUsd ? null
    : grantFor(inFlight) > granted ? "in_flight" : temporaryLeft < generalLeft ? "temporary_limit" : "org_limit";
  if (granted <= 0) return { status: "refused", reason: constraint ?? "org_limit" };
  return {
    status: "granted", constraint,
    guard: {
      v: 1, state: "reserved", at: at.toISOString(), messageLimitMicroUsd: limits.messageMicroUsd, orgLimitMicroUsd: limits.orgWindowMicroUsd,
      ...(temporaryLimit ? { temporaryLimitMicroUsd: CONSULTATION_TEMPORARY_LIMIT_MICRO_USD } : {}),
      committedMicroUsd: granted, estimatedMicroUsd: null, billedMicroUsd: null, executions: 0, refusals: [],
    },
  };
}

export const CONSULTATION_COST_REFUSED = "AI_BUDGET_REFUSED";
export type ConsultationCostRefusalReason = CostConstraint | "message_limit" | "unprovable" | "inconsistent" | "unavailable";

const KEPT = "Sua pergunta não foi enviada à IA e a conversa continua guardada.";
export const COST_REFUSAL_MESSAGES: Record<ConsultationCostRefusalReason, string> = {
  org_limit: `O limite de uso de IA do Tira-Dúvidas para o seu órgão nas últimas 24 horas foi atingido. ${KEPT} Tente mais tarde ou fale com quem administra o sistema.`,
  temporary_limit: `O limite temporário de uso de IA do Tira-Dúvidas definido para o seu órgão foi atingido. ${KEPT} Fale com quem administra o sistema.`,
  in_flight: `Outra pergunta do seu órgão está sendo respondida e reservou o limite de uso de IA disponível. ${KEPT} Tente de novo em instantes.`,
  message_limit: `Esta pergunta, com os anexos e o histórico, passa do limite de uso de IA por mensagem. ${KEPT} Remova anexos ou comece uma nova conversa.`,
  unprovable: `Não foi possível calcular com segurança o custo desta resposta. ${KEPT} Avise quem administra o sistema.`,
  inconsistent: `O controle de uso de IA encontrou um registro inconsistente. ${KEPT} Avise quem administra o sistema.`,
  unavailable: `O controle de uso de IA está indisponível agora. ${KEPT} Tente de novo em instantes.`,
};

/** Recusa por limite de custo ANTES de qualquer chamada ao provedor. A mensagem é a que a pessoa lê. */
export class ConsultationCostRefusedError extends Error {
  readonly name = "ConsultationCostRefusedError";
  constructor(readonly reason: ConsultationCostRefusalReason) { super(COST_REFUSAL_MESSAGES[reason]); }
}

/** O mesmo registro de consulta já foi executado: não gasta de novo nem altera a resposta guardada. */
export class ConsultationAlreadyExecutedError extends Error {
  readonly name = "ConsultationAlreadyExecutedError";
  constructor() { super("Esta consulta já foi enviada. Abra o histórico para ver a resposta."); }
}

/** Custo é informação da plataforma: não acompanha o registro devolvido ao órgão. */
export function withoutCostGuard<T extends { readonly contextSnapshot: string | null }>(rec: T): T {
  if (!rec.contextSnapshot?.includes('"costGuard"')) return rec;
  try {
    const { costGuard: _omitted, ...rest } = JSON.parse(rec.contextSnapshot) as Record<string, unknown>;
    return { ...rec, contextSnapshot: Object.keys(rest).length ? JSON.stringify(rest) : null };
  } catch { return { ...rec, contextSnapshot: null }; }
}
