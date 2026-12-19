/**
 * PROMPT 15.1 / Frentes C, D e F — guarda COMUM da instrução da Contratação Direta (ponto autoritativo no backend).
 *
 * `assertDirectInstructionWritableTx(tx, org, processId, op)` é chamada como PRIMEIRA instrução das transações que alteram
 * materialmente a instrução (itens, lotes, Itens Inteligentes, rascunhos DFD/ETP/TR, importações, preço, fundamento, contratado):
 *   1. trava (FOR UPDATE) a linha do workspace — a MESMA linha travada pelo registro da ratificação e da reabertura
 *      (`lockDecisionSubject`), o que serializa "ratificação × edição" (quem chega depois relê o ledger sob lock);
 *   2. lê os atos registrados (ledger + publicações + contratos registrados) NA MESMA transação;
 *   3. recusa (PRECONDITION_FAILED, mensagem com o caminho legítimo) se a instrução estiver protegida ou for histórica.
 * Id que não é workspace da Direta (Processo Licitatório) ⇒ no-op (uma leitura por PK): a Licitação não muda.
 *
 * Operações que validaram permissões ANTES da ratificação (edição iniciada antes, geração de IA que volta depois, worker de
 * ingestão) são recusadas no ponto de persistência — nada é aplicado e o motivo é explícito.
 */
import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, ne } from "drizzle-orm";
import { getDb } from "../db/connection";
import {
  contractWorkspacesTable, directProcurementWorkspacesTable, generatedPublicationsTable, institutionalDecisionsTable,
} from "../../drizzle/schema";
import type { ProcurementExecutor } from "../db/procurement";
import { runTransactionWithDeadlockRetry } from "./transactionDeadlockRetry";
import {
  directInstructionState, protectedWriteMessage, REOPENING_SUBJECT_TYPE, DIRECT_INSTRUCTION_PROTECTED, type DirectInstructionFacts, type DirectInstructionState,
} from "../domain/directInstructionGovernance";

async function currentDecisionRow(exec: ProcurementExecutor, orgId: number, subjectType: string, wsId: string, locking: boolean) {
  const q = exec.select({
    id: institutionalDecisionsTable.id, outcome: institutionalDecisionsTable.outcome, revision: institutionalDecisionsTable.revision,
    evidence: institutionalDecisionsTable.evidence,
  }).from(institutionalDecisionsTable).where(and(
    eq(institutionalDecisionsTable.organizationId, orgId), eq(institutionalDecisionsTable.subjectType, subjectType),
    eq(institutionalDecisionsTable.subjectId, wsId),
  )).orderBy(desc(institutionalDecisionsTable.revision)).limit(1);
  const rows = locking ? await q.for("share") : await q;
  return rows[0] ?? null;
}

function parseEvidence(raw: string | null): string[] {
  if (!raw) return [];
  try { const v = JSON.parse(raw) as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; }
}

/** Fatos registrados da instrução (leitura no executor dado — dentro da transação quando houver). */
export async function loadDirectInstructionFacts(
  exec: ProcurementExecutor, orgId: number, wsId: string,
  /** Dentro da guarda: leituras TRAVANTES (último commit), independentes do snapshot da transação. */
  opts: { locking?: boolean } = {},
): Promise<DirectInstructionFacts> {
  const locking = opts.locking === true;
  const pubsQ = exec.select({ n: count() }).from(generatedPublicationsTable)
    .where(and(eq(generatedPublicationsTable.organizationId, orgId), eq(generatedPublicationsTable.workspaceId, wsId)));
  const contractsQ = exec.select({ contractNumber: contractWorkspacesTable.contractNumber, status: contractWorkspacesTable.status }).from(contractWorkspacesTable)
    .where(and(
      eq(contractWorkspacesTable.organizationId, orgId), eq(contractWorkspacesTable.originType, "contratacao_direta"),
      eq(contractWorkspacesTable.originProcess, wsId), ne(contractWorkspacesTable.status, "arquivado"),
    ));
  // Sequencial (mesma conexão de transação): consultas paralelas no mesmo executor não ganham nada e complicam a ordem de travas.
  const rat = await currentDecisionRow(exec, orgId, "direct_procurement.ratification", wsId, locking);
  const reo = await currentDecisionRow(exec, orgId, REOPENING_SUBJECT_TYPE, wsId, locking);
  const pubs = locking ? await pubsQ.for("share") : await pubsQ;
  const contracts = locking ? await contractsQ.for("share") : await contractsQ;
  return {
    ratification: rat ? { id: rat.id, outcome: rat.outcome, revision: rat.revision } : null,
    reopening: reo ? { id: reo.id, outcome: reo.outcome, revision: reo.revision, evidence: parseEvidence(reo.evidence) } : null,
    publicationCount: Number(pubs[0]?.n ?? 0),
    // Contrato REGISTRADO = fora de minuta e com número (mesma regra do extrato de contrato).
    registeredContractCount: contracts.filter((c) => c.status !== "minuta" && (c.contractNumber ?? "").trim() !== "").length,
  };
}

/** Estado da instrução (fora de transação) — para a interface e para os gates de leitura. null = não é workspace da Direta. */
export async function getDirectInstructionState(orgId: number, wsId: string): Promise<DirectInstructionState | null> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível — situação da instrução não verificada (fail-closed)." });
  const ws = await db.select({ id: directProcurementWorkspacesTable.id }).from(directProcurementWorkspacesTable)
    .where(and(eq(directProcurementWorkspacesTable.id, wsId), eq(directProcurementWorkspacesTable.organizationId, orgId))).limit(1);
  if (ws.length === 0) return null;
  return directInstructionState(await loadDirectInstructionFacts(db as unknown as ProcurementExecutor, orgId, wsId));
}

function refuse(state: DirectInstructionState, operation: string): never {
  throw new TRPCError({ code: "PRECONDITION_FAILED", message: protectedWriteMessage(state, operation) });
}

/**
 * Guarda transacional (ponto autoritativo). DEVE ser a primeira trava da transação (ordem estável workspace → item/documento).
 * `processId` de Licitação ⇒ no-op.
 */
export async function assertDirectInstructionWritableTx(tx: ProcurementExecutor, orgId: number, processId: string, operation: string): Promise<void> {
  // FOR UPDATE como PRIMEIRA leitura (auditoria P15.1): uma leitura simples antes abriria o snapshot REPEATABLE READ antes de
  // esperar a trava e o ledger lido depois ficaria desatualizado (ratificação concorrente invisível). Custo aceito: id de
  // Licitação toma gap lock curto em `direct_procurement_workspaces` (só atrasa criações concorrentes da Direta no mesmo vão).
  const ws = await tx.select({ id: directProcurementWorkspacesTable.id }).from(directProcurementWorkspacesTable)
    .where(and(eq(directProcurementWorkspacesTable.id, processId), eq(directProcurementWorkspacesTable.organizationId, orgId)))
    .for("update").limit(1);
  if (ws.length === 0) return;
  const state = directInstructionState(await loadDirectInstructionFacts(tx, orgId, processId, { locking: true }));
  if (!state.materialEditable) refuse(state, operation);
}

/**
 * Recusa antecipada (fora de transação) — evita trabalho caro (IA, conversão) que seria recusado na persistência. NÃO
 * substitui a guarda transacional (há janela até o commit); serve só para falhar cedo com a mesma mensagem.
 */
export async function assertDirectInstructionWritable(orgId: number, processId: string, operation: string): Promise<void> {
  // Sem banco não há o que persistir: a recusa antecipada não muda a degradação existente (a guarda transacional é a autoridade).
  if (!(await getDb())) return;
  const state = await getDirectInstructionState(orgId, processId);
  if (state && !state.materialEditable) refuse(state, operation);
}

/**
 * Para operações de workspace ainda não transacionais: abre uma transação curta que trava o workspace, revalida e executa
 * `fn(tx)` (escritas diretas no executor). Sem IA, S3 ou HTTP dentro.
 */
export async function withDirectInstructionWritable<T>(orgId: number, wsId: string, operation: string, fn: (tx: ProcurementExecutor) => Promise<T>): Promise<T> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível — nada foi alterado (fail-closed)." });
  return db.transaction(async (raw) => {
    const tx = raw as unknown as ProcurementExecutor;
    await assertDirectInstructionWritableTx(tx, orgId, wsId, operation);
    return fn(tx);
  });
}

/**
 * PROMPT 15.2 / Frente D — fatos MATERIAIS da instrução (proposta, contratado, justificativas) gravados na MESMA transação que
 * trava o workspace e revalida o estado (mesmo ponto de consistência da ratificação e da reabertura): uma operação iniciada antes
 * da proteção não é gravada depois dela. Sem banco configurado (testes unitários com persistência ausente) ⇒ executa sem
 * transação, como as escritas que ele envolve (que também degradam para no-op sem banco).
 */
export async function runUnderDirectInstruction<T>(
  orgId: number, wsId: string, operation: string, correlationId: string, fn: (tx: ProcurementExecutor | undefined) => Promise<T>,
): Promise<T> {
  const db = await getDb();
  if (!db) return fn(undefined);
  // READ COMMITTED (auditoria P15.2): a escrita pode criar a 1ª versão de uma linhagem documental (`createDocument` com
  // executor externo herda o nível do chamador); em REPEATABLE READ o `MAX(version) … FOR UPDATE` dessa linhagem vazia
  // tomaria gap lock no índice do tenant e workspaces distintos do mesmo órgão entrariam em deadlock em cascata (o mesmo
  // achado do PROMPT 09). As travas da guarda (workspace FOR UPDATE, fatos FOR SHARE) valem igualmente neste nível.
  return runTransactionWithDeadlockRetry({ label: "direct_instruction.material_write", organizationId: orgId, correlationId }, () => db.transaction(async (raw) => {
    const tx = raw as unknown as ProcurementExecutor;
    await assertDirectInstructionWritableTx(tx, orgId, wsId, operation);
    return fn(tx);
  }, { isolationLevel: "read committed" }));
}

/**
 * PROMPT 15.2 (auditoria) — escrita cuja NATUREZA (complementação × substituição/retirada) só se decide sobre a linha travada:
 * trava o workspace (mesma primeira trava da guarda), carrega o estado da instrução sob trava e entrega `requireWritable`, que o
 * chamador invoca SÓ quando, relida a linha alvo sob trava, a escrita altera base material. Sem banco ⇒ `fn(undefined, noop)`.
 */
export async function runWithDirectInstructionLock<T>(
  orgId: number, wsId: string, correlationId: string,
  fn: (tx: ProcurementExecutor | undefined, requireWritable: (operation: string) => void) => Promise<T>,
): Promise<T> {
  const db = await getDb();
  if (!db) return fn(undefined, () => undefined);
  return runTransactionWithDeadlockRetry({ label: "direct_instruction.locked_write", organizationId: orgId, correlationId }, () => db.transaction(async (raw) => {
    const tx = raw as unknown as ProcurementExecutor;
    const ws = await tx.select({ id: directProcurementWorkspacesTable.id }).from(directProcurementWorkspacesTable)
      .where(and(eq(directProcurementWorkspacesTable.id, wsId), eq(directProcurementWorkspacesTable.organizationId, orgId)))
      .for("update").limit(1);
    const state = ws.length ? directInstructionState(await loadDirectInstructionFacts(tx, orgId, wsId, { locking: true })) : null;
    return fn(tx, (operation) => { if (state && !state.materialEditable) refuse(state, operation); });
  }, { isolationLevel: "read committed" }));
}

/**
 * PROMPT 15.1 (auditoria) — publicação × reabertura: grava os atos de publicação numa transação que trava o workspace (mesma
 * linha da ratificação/reabertura) e REVALIDA sob o lock que a ratificação lida antes (`ratificationId`) ainda é a corrente e
 * ainda se aplica. Reabertura concorrente ⇒ recusa sem efeito; publicação que comita primeiro torna a instrução histórica e a
 * reabertura posterior é recusada.
 */
export async function withRatificationStillApplicable<T>(orgId: number, wsId: string, ratificationId: string, fn: (tx: ProcurementExecutor) => Promise<T>): Promise<T> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível — nada foi publicado (fail-closed)." });
  return db.transaction(async (raw) => {
    const tx = raw as unknown as ProcurementExecutor;
    await tx.select({ id: directProcurementWorkspacesTable.id }).from(directProcurementWorkspacesTable)
      .where(and(eq(directProcurementWorkspacesTable.id, wsId), eq(directProcurementWorkspacesTable.organizationId, orgId)))
      .for("update").limit(1);
    const facts = await loadDirectInstructionFacts(tx, orgId, wsId, { locking: true });
    const state = directInstructionState(facts);
    if (facts.ratification?.id !== ratificationId || !state.ratificationApplies) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: `Publicação bloqueada: a decisão de ratificação mudou ou foi reaberta durante a publicação. Nada foi publicado (${DIRECT_INSTRUCTION_PROTECTED}).`,
      });
    }
    return fn(tx);
  });
}
