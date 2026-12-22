/**
 * MODEL-ENABLEMENT-FAST-01 (OWN-03) — ponto ÚNICO de confirmação humana da forma de adjudicação do processo, no ledger EXISTENTE de fatos do
 * Contexto Canônico (`selection.adjudicationForm`). Sem migration. Mesmo padrão de `editalScopeService`: processo travado na transação,
 * CAS por `expectedValueHash` (a pessoa confirma sobre o que VIU), mesmo valor ⇒ idempotente, evento na linha do tempo, log estruturado.
 * Tenant-scoped (processo de outra organização ⇒ NOT_FOUND). A sugestão pela estrutura dos Itens é só informativa.
 */
import { TRPCError } from "@trpc/server";
import { getProcess, lockActiveProcessTx, recordProcessEvent } from "../db/procurement";
import { getDb } from "../db/connection";
import { listContextFacts } from "../db/procurementContext";
import {
  ADJUDICATION_FORM_LABEL, ADJUDICATION_FORM_PATH, adjudicationFormSelection, isAdjudicationForm, suggestAdjudicationForm,
  type AdjudicationForm, type AdjudicationFormSelection,
} from "../domain/adjudicationFormSelection";
import { recordContextAssertions } from "./canonicalContextService";
import { loadItemStructure } from "./institutionalTemplates/editalContextReuse";
import { serviceLogger } from "./observabilityService";

const log = serviceLogger("AdjudicationForm");

export const ADJUDICATION_FORM_CHANGED = "ADJUDICATION_FORM_CHANGED";

async function requireTenantProcess(organizationId: number, processId: string): Promise<void> {
  if (!(await getProcess(processId, organizationId))) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
}

export interface AdjudicationFormState {
  readonly selection: AdjudicationFormSelection;
  /** Sugestão FACTUAL pela estrutura atual dos Itens (nunca é a decisão). */
  readonly suggestion: { readonly form: "item" | "lote" | null; readonly reason: string };
}

export async function getAdjudicationFormState(organizationId: number, processId: string): Promise<AdjudicationFormState> {
  await requireTenantProcess(organizationId, processId);
  const [facts, items] = await Promise.all([listContextFacts(organizationId, processId), loadItemStructure(organizationId, processId)]);
  return { selection: adjudicationFormSelection(facts), suggestion: suggestAdjudicationForm(items) };
}

export interface RecordAdjudicationFormInput {
  readonly organizationId: number;
  readonly processId: string;
  readonly actorUserId: number;
  readonly correlationId: string;
  readonly form: AdjudicationForm;
  /** Hash do valor vigente que a pessoa viu (`null` = nenhum registrado). */
  readonly expectedValueHash: string | null;
}

export async function recordAdjudicationForm(input: RecordAdjudicationFormInput): Promise<{ readonly recorded: boolean; readonly selection: AdjudicationFormSelection }> {
  if (!Number.isInteger(input.actorUserId) || input.actorUserId <= 0) throw new TRPCError({ code: "FORBIDDEN", message: "A forma de adjudicação só é confirmada por pessoa identificada." });
  if (!isAdjudicationForm(input.form)) throw new TRPCError({ code: "BAD_REQUEST", message: "Forma de adjudicação inválida (por item, por lote ou global)." });
  await requireTenantProcess(input.organizationId, input.processId);
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível." });

  const recorded = await db.transaction(async (tx) => {
    if (!(await lockActiveProcessTx(tx, input.organizationId, input.processId))) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
    }
    const facts = await listContextFacts(input.organizationId, input.processId, tx);
    const current = adjudicationFormSelection(facts);
    if (current.form === input.form && !current.conflict) return false;
    if (current.conflict || (current.valueHash ?? null) !== (input.expectedValueHash ?? null)) {
      throw new TRPCError({ code: "CONFLICT", message: `${ADJUDICATION_FORM_CHANGED}: a forma de adjudicação foi alterada por outra pessoa; recarregue antes de confirmar.` });
    }
    const previous = facts.filter((f) => f.path === ADJUDICATION_FORM_PATH).reduce((m, f) => Math.max(m, f.id), 0);
    await recordContextAssertions({
      organizationId: input.organizationId, processId: input.processId, correlationId: input.correlationId, executor: tx,
      facts: [{
        path: ADJUDICATION_FORM_PATH, value: input.form, sourceType: "user", sourceId: "adjudication-form", sourceVersion: `rev:${previous}`,
        status: "confirmed", actorUserId: input.actorUserId, basisValueHash: current.valueHash,
      }],
    });
    await recordProcessEvent({
      organizationId: input.organizationId, processId: input.processId, eventType: "decision", actor: String(input.actorUserId),
      summary: `Forma de adjudicação confirmada: ${ADJUDICATION_FORM_LABEL[input.form]}${current.form ? ` (antes: ${ADJUDICATION_FORM_LABEL[current.form]}; documentos compostos com a decisão anterior ficam desatualizados)` : ""}.`,
      correlationId: input.correlationId,
    }, tx);
    return true;
  });
  const selection = adjudicationFormSelection(await listContextFacts(input.organizationId, input.processId));
  if (recorded) {
    log.info("adjudication_form_recorded", { organizationId: input.organizationId, processId: input.processId, actorUserId: input.actorUserId, correlationId: input.correlationId, form: input.form });
  }
  return { recorded, selection };
}
