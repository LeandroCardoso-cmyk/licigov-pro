/**
 * MINUTA-REUSE-01 (A) — registro ou correção da unidade requisitante DEPOIS da criação do processo, no fato canônico que já existe
 * (`demand.requestingUnit`) e que DFD, ETP, Pesquisa de Preços, TR e Edital já consomem. Sem migration e sem cadastro novo de unidades.
 * Mesmo padrão da forma de adjudicação: processo travado, conferência do que a pessoa VIU, mesmo valor ⇒ nada muda, evento e log. O valor
 * anterior permanece no histórico; documentos emitidos não mudam. O sistema não valida titularidade nem presume a unidade.
 */
import { TRPCError } from "@trpc/server";
import { getProcess, lockActiveProcessTx, recordProcessEvent, type ProcurementExecutor } from "../db/procurement";
import { getDb } from "../db/connection";
import { listContextFacts, type NewFactAssertion } from "../db/procurementContext";
import { factValueHash, resolveField, STATUS_RANK, type FactAssertion } from "../domain/canonicalProcurementContext";
import { recordContextAssertions } from "./canonicalContextService";
import { serviceLogger } from "./observabilityService";

const log = serviceLogger("RequestingUnit");
const PATH = "demand.requestingUnit" as const;
const SOURCE_ID = "requesting-unit";
export const REQUESTING_UNIT_MAX = 200;
export const REQUESTING_UNIT_CHANGED = "REQUESTING_UNIT_CHANGED";

export interface RequestingUnitState {
  readonly value: string | null;
  /** Registros divergentes de mesma autoridade: a pessoa escolhe ao registrar. */
  readonly conflictingValues: readonly string[];
  /** Último registro que a tela viu (0 = nenhum): conferido na gravação. */
  readonly revision: number;
  /** `false` ⇒ a unidade vem de documento já aprovado e não é corrigida aqui. */
  readonly editable: boolean;
}

export function requestingUnitState(facts: readonly FactAssertion[]): RequestingUnitState {
  const own = facts.filter((f) => f.path === PATH);
  const field = resolveField(PATH, own);
  const approved = field.status === "approved" || (field.conflict ?? []).some((c) => STATUS_RANK[c.status] > STATUS_RANK.confirmed);
  return {
    value: field.value === null ? null : String(field.value),
    conflictingValues: [...new Set((field.conflict ?? []).flatMap((c) => (c.value === null ? [] : [String(c.value)])))],
    revision: own.reduce((m, f) => Math.max(m, f.id), 0), editable: !approved,
  };
}

const assertProcess = async (organizationId: number, processId: string): Promise<void> => {
  if (!(await getProcess(processId, organizationId))) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
};

export async function getRequestingUnitState(organizationId: number, processId: string): Promise<RequestingUnitState> {
  await assertProcess(organizationId, processId);
  return requestingUnitState(await listContextFacts(organizationId, processId));
}

export interface RecordRequestingUnitInput {
  readonly organizationId: number; readonly processId: string; readonly actorUserId: number; readonly correlationId: string;
  readonly unit: string;
  readonly expectedRevision: number;
  /** Execução da proposta aceita sem alteração (rastro da fonte). */
  readonly proposalId?: string | null;
}

/** Corpo transacional: o processo já está travado por quem chama. Devolve `false` quando o valor é o vigente. */
export async function recordRequestingUnitTx(tx: ProcurementExecutor, input: RecordRequestingUnitInput): Promise<boolean> {
  const unit = input.unit.replace(/\s+/g, " ").trim();
  if (unit.length < 2 || unit.length > REQUESTING_UNIT_MAX) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Informe a unidade requisitante com 2 a ${REQUESTING_UNIT_MAX} caracteres, por exemplo Secretaria Municipal de Educação.` });
  }
  if (/\[REVISAR\b/i.test(unit)) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o nome da unidade requisitante, sem o marcador de pendência." });
  const facts = await listContextFacts(input.organizationId, input.processId, tx);
  const state = requestingUnitState(facts);
  if (state.value === unit) return false;
  if (state.revision !== input.expectedRevision) {
    throw new TRPCError({ code: "CONFLICT", message: `${REQUESTING_UNIT_CHANGED}: a unidade requisitante foi alterada em outra tela; confira o valor atual antes de registrar.` });
  }
  if (!state.editable) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A unidade requisitante vem de documento já aprovado neste processo e não pode ser trocada por aqui." });
  }
  const field = resolveField(PATH, facts);
  // Uma afirmação por valor superado: registros divergentes são resolvidos juntos, com o histórico de cada um preservado.
  const superseded: Array<string | null> = field.conflict ? [...new Set(field.conflict.map((c) => factValueHash(c.value)))] : [field.valueHash];
  const assertions = superseded.map((basisValueHash, i): NewFactAssertion => ({
    path: PATH, value: unit, sourceType: "user", sourceId: i === 0 ? SOURCE_ID : `${SOURCE_ID}:${i + 1}`,
    sourceVersion: `rev:${state.revision}${input.proposalId ? `;prop:${input.proposalId}` : ""}`.slice(0, 64),
    status: "confirmed", actorUserId: input.actorUserId, basisValueHash,
  }));
  await recordContextAssertions({ organizationId: input.organizationId, processId: input.processId, correlationId: input.correlationId, executor: tx, facts: assertions });
  await recordProcessEvent({
    organizationId: input.organizationId, processId: input.processId, eventType: "decision", actor: String(input.actorUserId),
    summary: `Unidade requisitante registrada: ${unit}${state.value ? ` (antes: ${state.value}; minutas compostas com a unidade anterior ficam desatualizadas)` : ""}.`,
    correlationId: input.correlationId,
  }, tx);
  return true;
}

export async function recordRequestingUnit(input: RecordRequestingUnitInput): Promise<{ readonly recorded: boolean; readonly state: RequestingUnitState }> {
  if (!Number.isInteger(input.actorUserId) || input.actorUserId <= 0) throw new TRPCError({ code: "FORBIDDEN", message: "A unidade requisitante só é registrada por pessoa identificada." });
  await assertProcess(input.organizationId, input.processId);
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível." });
  const recorded = await db.transaction(async (tx) => {
    if (!(await lockActiveProcessTx(tx, input.organizationId, input.processId))) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
    return recordRequestingUnitTx(tx, input);
  });
  if (recorded) log.info("requesting_unit_recorded", { organizationId: input.organizationId, processId: input.processId, actorUserId: input.actorUserId, correlationId: input.correlationId });
  return { recorded, state: requestingUnitState(await listContextFacts(input.organizationId, input.processId)) };
}
