/**
 * PROMPT 15 — Persistência do SUJEITO DE CONTRATAÇÃO TIPADO (Processo Licitatório × Contratação Direta).
 *
 * ÚNICA porta de resolução tipada: `resolveContractingSubject({ organizationId, kind, id })`. O `organizationId` vem SEMPRE
 * do contexto autenticado (nunca do cliente); o `kind` é declarado pelo chamador e VALIDADO aqui contra:
 *   1. a tabela do próprio domínio (tenant-scoped; Licitação só na geração ATIVA, como `getProcess`);
 *   2. o registro de identidade `contracting_subjects` (0321): linha de outro domínio/órgão, ambígua ou conflitante ⇒ não
 *      resolve (fail-closed, NOT_FOUND neutro no chamador — anti-enumeração);
 *   3. sem linha no registro (legado ainda não reconciliado / janela de deploy): resolve SOMENTE se o id não existir no
 *      outro domínio do órgão. O caminho legado nunca decide uma ambiguidade em silêncio.
 *
 * O registro é gravado na criação, na MESMA transação do processo/workspace (`registerContractingSubjectTx`). A PK global
 * em `subject_id` recusa, no banco, um segundo domínio para o mesmo id.
 */
import { and, eq, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { getDb } from "./connection";
import {
  contractingSubjectsTable, directProcurementWorkspacesTable, procurementProcessesTable,
} from "../../drizzle/schema";
import { getProcess, type ProcurementExecutor } from "./procurement";
import { getDirectProcurementWorkspace } from "./directProcurement";
import { fromDbDatetime } from "./institutionalConsultations";
import type {
  ContractingSubjectKind, ContractingSubjectRef, ContractingSubjectView, SubjectRegistration, UnregisteredResolution,
} from "../domain/contractingSubject";
import { businessDomainOfKind, registrationAdmits } from "../domain/contractingSubject";

const fromDb = (v: string): string => fromDbDatetime(v) ?? v;

/** O id já pertence a outro domínio/órgão (ou a criação perdeu uma corrida): nada é escrito. */
export class ContractingSubjectConflictError extends Error {
  constructor(readonly subjectId: string, readonly reason: "registered_elsewhere" | "exists_in_other_domain") {
    super(`Identidade de contratação indisponível (${reason}).`);
    this.name = "ContractingSubjectConflictError";
  }
}

export interface RegistryRow {
  readonly subjectId: string;
  readonly organizationId: number | null;
  readonly kind: ContractingSubjectKind | null;
  readonly registration: SubjectRegistration;
  readonly evidence: string | null;
}

export async function getRegistryRow(id: string, executor?: ProcurementExecutor): Promise<RegistryRow | null> {
  const db = executor ?? await getDb();
  if (!db) return null;
  const rows = await db.select().from(contractingSubjectsTable).where(eq(contractingSubjectsTable.subjectId, id)).limit(1);
  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    subjectId: r.subjectId, organizationId: r.organizationId ?? null,
    kind: (r.subjectKind === "licitacao" || r.subjectKind === "direta") ? r.subjectKind : null,
    registration: r.registration as SubjectRegistration, evidence: r.evidence ?? null,
  };
}

async function existsInDomain(db: ProcurementExecutor, kind: ContractingSubjectKind, organizationId: number, id: string, forUpdate = false): Promise<boolean> {
  if (kind === "licitacao") {
    // Qualquer geração (ativa ou histórica): uma linha histórica com o mesmo id também tornaria o id ambíguo.
    const q = db.select({ id: procurementProcessesTable.id }).from(procurementProcessesTable)
      .where(and(eq(procurementProcessesTable.id, id), eq(procurementProcessesTable.organizationId, organizationId))).limit(1);
    return (await (forUpdate ? q.for("update") : q)).length > 0;
  }
  const q = db.select({ id: directProcurementWorkspacesTable.id }).from(directProcurementWorkspacesTable)
    .where(and(eq(directProcurementWorkspacesTable.id, id), eq(directProcurementWorkspacesTable.organizationId, organizationId))).limit(1);
  return (await (forUpdate ? q.for("update") : q)).length > 0;
}

const otherKind = (k: ContractingSubjectKind): ContractingSubjectKind => (k === "licitacao" ? "direta" : "licitacao");

async function existsInDomainAnyOrg(db: ProcurementExecutor, kind: ContractingSubjectKind, id: string): Promise<boolean> {
  if (kind === "licitacao") {
    return (await db.select({ id: procurementProcessesTable.id }).from(procurementProcessesTable).where(eq(procurementProcessesTable.id, id)).limit(1)).length > 0;
  }
  return (await db.select({ id: directProcurementWorkspacesTable.id }).from(directProcurementWorkspacesTable).where(eq(directProcurementWorkspacesTable.id, id)).limit(1)).length > 0;
}

/** O sujeito não pôde ser determinado inequivocamente (ausente, ambíguo, conflitante ou leitura indisponível). */
export class ContractingSubjectUnresolvedError extends TRPCError {
  constructor(readonly subjectId: string, readonly reason: "unresolved" | "read_failed") {
    super(reason === "read_failed"
      ? { code: "INTERNAL_SERVER_ERROR", message: "Não foi possível determinar o tipo da contratação (leitura indisponível) — nada foi gravado." }
      : { code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
    this.name = "ContractingSubjectUnresolvedError";
  }
}

/**
 * Registra a identidade na MESMA transação da criação do processo/workspace. Recusa (sem escrita, a transação do chamador
 * é revertida) se o id já existir no OUTRO domínio do órgão ou já estiver registrado (qualquer domínio/órgão).
 */
export async function registerContractingSubjectTx(tx: ProcurementExecutor, p: {
  organizationId: number; kind: ContractingSubjectKind; id: string; correlationId?: string;
}): Promise<void> {
  // PROMPT 15.1 / Frente H — unicidade GLOBAL do id mesmo na janela pré-reconciliação: o outro domínio é verificado em QUALQUER
  // órgão (lookup por PK). Um id legado não registrado de outro órgão nunca é assimilado por uma criação nova.
  if (await existsInDomainAnyOrg(tx, otherKind(p.kind), p.id)) {
    throw new ContractingSubjectConflictError(p.id, "exists_in_other_domain");
  }
  try {
    await tx.insert(contractingSubjectsTable).values({
      subjectId: p.id, organizationId: p.organizationId, subjectKind: p.kind, registration: "created",
      evidence: null, detail: "registrado na criação", correlationId: (p.correlationId ?? "").slice(0, 64),
    });
  } catch (err) {
    const e = err as { code?: string; errno?: number; cause?: { code?: string; errno?: number } };
    const dup = e?.code === "ER_DUP_ENTRY" || e?.errno === 1062 || e?.cause?.code === "ER_DUP_ENTRY" || e?.cause?.errno === 1062;
    if (dup) throw new ContractingSubjectConflictError(p.id, "registered_elsewhere");
    throw err;
  }
}

/** Situação de um id SEM linha no registro (compatibilidade de deploy / legado não reconciliado). */
export async function unregisteredResolution(db: ProcurementExecutor, kind: ContractingSubjectKind, organizationId: number, id: string): Promise<UnregisteredResolution> {
  const [mine, other] = await Promise.all([
    existsInDomain(db, kind, organizationId, id),
    existsInDomain(db, otherKind(kind), organizationId, id),
  ]);
  if (mine && other) return "ambiguous";
  return mine ? "unique" : "absent";
}

/**
 * O id pode ser tratado como sujeito do tipo `kind` no órgão? (independe do estado do processo). Regras do cabeçalho.
 * Exportado para os testes e para os guards que já carregaram a linha de domínio por conta própria.
 */
export async function identityAdmits(db: ProcurementExecutor, ref: ContractingSubjectRef & { organizationId: number }): Promise<boolean> {
  const reg = await getRegistryRow(ref.id, db);
  if (reg) {
    // PROMPT 15.1 — validação POSITIVA (created|demonstrated, tipo e órgão preenchidos): estado fora do contrato não admite.
    return registrationAdmits(reg.registration, reg.kind, reg.organizationId)
      && reg.kind === ref.kind && reg.organizationId === ref.organizationId;
  }
  return (await unregisteredResolution(db, ref.kind, ref.organizationId, ref.id)) === "unique";
}

function licitacaoView(r: typeof procurementProcessesTable.$inferSelect): ContractingSubjectView {
  return {
    kind: "licitacao", id: r.id, organizationId: r.organizationId, processNumber: r.processNumber, object: r.object ?? "",
    modality: r.modality, responsibleUser: r.responsibleUser, createdAt: fromDb(r.createdAt), updatedAt: fromDb(r.updatedAt),
    currentStage: r.currentStage, status: r.status, legalBasis: null, directFlags: null,
  };
}

function diretaView(r: typeof directProcurementWorkspacesTable.$inferSelect): ContractingSubjectView {
  let usesDFD = r.startOption !== "sem_dfd";
  try { const f = r.flags ? JSON.parse(r.flags) as { usesDFD?: unknown } : null; if (f && typeof f.usesDFD === "boolean") usesDFD = f.usesDFD; } catch { /* flags inválidas ⇒ default */ }
  return {
    kind: "direta", id: r.id, organizationId: r.organizationId, processNumber: r.processNumber, object: r.object ?? "",
    modality: r.procurementType, responsibleUser: r.responsibleUser, createdAt: fromDb(r.createdAt), updatedAt: fromDb(r.updatedAt),
    currentStage: r.currentStage, status: r.status, legalBasis: r.legalBasis, directFlags: { usesDFD },
  };
}

/**
 * RESOLUÇÃO TIPADA. Devolve a visão do sujeito ou `null` (inexistente no órgão, de outro domínio, ambíguo, conflitante ou —
 * Licitação — geração não ativa). O chamador traduz `null` em NOT_FOUND neutro.
 */
export async function resolveContractingSubject(p: {
  organizationId: number; kind: ContractingSubjectKind; id: string; executor?: ProcurementExecutor; forUpdate?: boolean;
}): Promise<ContractingSubjectView | null> {
  const db = p.executor ?? await getDb();
  if (!db || !p.id) return null;
  let view: ContractingSubjectView | null = null;
  if (p.kind === "licitacao") {
    const q = db.select().from(procurementProcessesTable).where(and(
      eq(procurementProcessesTable.id, p.id), eq(procurementProcessesTable.organizationId, p.organizationId),
      eq(procurementProcessesTable.lifecycleState, "active"))).limit(1);
    const rows = await (p.forUpdate ? q.for("update") : q);
    view = rows.length ? licitacaoView(rows[0]) : null;
  } else {
    const q = db.select().from(directProcurementWorkspacesTable).where(and(
      eq(directProcurementWorkspacesTable.id, p.id), eq(directProcurementWorkspacesTable.organizationId, p.organizationId))).limit(1);
    const rows = await (p.forUpdate ? q.for("update") : q);
    view = rows.length ? diretaView(rows[0]) : null;
  }
  if (!view) return null;
  return (await identityAdmits(db, { kind: p.kind, id: p.id, organizationId: p.organizationId })) ? view : null;
}

/** Trava (FOR UPDATE) o sujeito tipado dentro da transação; false = não resolve (mesmas regras de `resolveContractingSubject`). */
export async function lockContractingSubjectTx(tx: ProcurementExecutor, ref: ContractingSubjectRef & { organizationId: number }): Promise<boolean> {
  return (await resolveContractingSubject({ ...ref, executor: tx, forUpdate: true })) !== null;
}

/**
 * Domínio de um id JÁ VALIDADO na fronteira (para o motor compartilhado, que recebe só `processId`): devolve o tipo único do
 * id no órgão, ou null quando não houver UM tipo inequívoco. Nunca escolhe entre dois domínios.
 */
export async function subjectKindOf(organizationId: number, id: string, executor?: ProcurementExecutor): Promise<ContractingSubjectKind | null> {
  const db = executor ?? await getDb();
  if (!db || !id) return null;
  const reg = await getRegistryRow(id, db);
  if (reg) {
    if (!registrationAdmits(reg.registration, reg.kind, reg.organizationId) || reg.organizationId !== organizationId) return null;
    return reg.kind;
  }
  const [lic, dir] = await Promise.all([
    existsInDomain(db, "licitacao", organizationId, id), existsInDomain(db, "direta", organizationId, id),
  ]);
  if (lic === dir) return null; // ausente ou ambíguo
  return lic ? "licitacao" : "direta";
}

/**
 * Visão do sujeito para o MOTOR COMPARTILHADO (contexto canônico, templates, ingestão de documentos), que é chaveado só por
 * `(organizationId, processId)`. O tipo é DERIVADO do registro/da presença única (nunca presumido); a fronteira já validou
 * o tipo declarado pelo cliente. Ambíguo/ausente ⇒ null (fail-closed).
 */
export async function getContractingSubjectView(organizationId: number, id: string, executor?: ProcurementExecutor): Promise<ContractingSubjectView | null> {
  // Fora de transação: as portas de domínio JÁ endurecidas pelo registro (cada uma só resolve o próprio domínio; no máximo
  // uma devolve o sujeito) — mesma fonte da fronteira e uma consulta a menos no caminho comum.
  if (!executor) return (await subjectViewThroughPorts(id, organizationId, "licitacao")) ?? subjectViewThroughPorts(id, organizationId, "direta");
  const kind = await subjectKindOf(organizationId, id, executor);
  if (!kind) return null;
  return resolveContractingSubject({ organizationId, kind, id, executor });
}

/** Diagnóstico agregado (somente leitura) — usado pelo preflight de reconciliação. */
export async function countRegistry(executor?: ProcurementExecutor): Promise<Array<{ registration: string; kind: string | null; n: number }>> {
  const db = executor ?? await getDb();
  if (!db) return [];
  const rows = await db.select({
    registration: contractingSubjectsTable.registration, kind: contractingSubjectsTable.subjectKind, n: sql<number>`COUNT(*)`,
  }).from(contractingSubjectsTable).groupBy(contractingSubjectsTable.registration, contractingSubjectsTable.subjectKind);
  return rows.map((r) => ({ registration: r.registration, kind: r.kind ?? null, n: Number(r.n) }));
}

/**
 * Domínio de negócio do sujeito para PROVENIÊNCIA/LINHAGEM (AIExecutionEngine, Document Engine). O id já foi validado na
 * fronteira; sem tipo inequívoco mantém o rótulo histórico do motor ("processo_licitatorio") — nunca rotula a Direta como
 * Licitação quando o registro/presença única diz o contrário.
 */
export async function businessDomainOfSubject(organizationId: number, id: string, validatedKind?: ContractingSubjectKind): Promise<"processo_licitatorio" | "contratacao_direta"> {
  // PROMPT 15.1 / Frente G — SEM fallback: o domínio gravado em proveniência/linhagem vem do tipo JÁ VALIDADO na fronteira
  // (`validatedKind`) ou da resolução inequívoca. Falha de leitura ou identidade não inequívoca ⇒ erro tipado; nunca se assume
  // "processo_licitatorio" (rótulos históricos já gravados não são alterados).
  if (validatedKind) return businessDomainOfKind(validatedKind);
  let kind: ContractingSubjectKind | null;
  try {
    kind = await subjectKindOf(organizationId, id);
  } catch {
    throw new ContractingSubjectUnresolvedError(id, "read_failed");
  }
  if (!kind) throw new ContractingSubjectUnresolvedError(id, "unresolved");
  return businessDomainOfKind(kind);
}

/**
 * PROMPT 15.1 — domínio para LEITURA de linhagem oficial (ex.: autoridade upstream). Nunca grava proveniência. Estrito onde
 * importa: registro do PRÓPRIO órgão fora do contrato ou id ambíguo no órgão ⇒ erro tipado (fail-closed); tipo registrado ou
 * presença única ⇒ domínio real. Sujeito inexistente NESTE órgão (outro órgão, fixture, processo removido) ⇒ não há linhagem da
 * Direta a ler; a consulta segue no rótulo da Licitação, sempre filtrada pelo órgão (nada de outro tenant é lido).
 */
export async function businessDomainForLineageRead(organizationId: number, id: string, validatedKind?: ContractingSubjectKind): Promise<"processo_licitatorio" | "contratacao_direta"> {
  if (validatedKind) return businessDomainOfKind(validatedKind);
  try {
    const db = await getDb();
    if (!db) throw new Error("db");
    const reg = await getRegistryRow(id, db);
    if (reg && reg.organizationId === organizationId) {
      if (!registrationAdmits(reg.registration, reg.kind, reg.organizationId)) throw new ContractingSubjectUnresolvedError(id, "unresolved");
      return businessDomainOfKind(reg.kind as ContractingSubjectKind);
    }
    if (reg) return "processo_licitatorio"; // registrado em OUTRO órgão: inexistente aqui (consulta filtrada pelo órgão)
    if ((await unregisteredResolution(db, "licitacao", organizationId, id)) === "ambiguous") throw new ContractingSubjectUnresolvedError(id, "unresolved");
    return (await existsInDomain(db, "direta", organizationId, id)) ? "contratacao_direta" : "processo_licitatorio";
  } catch (err) {
    if (err instanceof ContractingSubjectUnresolvedError) throw err;
    throw new ContractingSubjectUnresolvedError(id, "read_failed");
  }
}

/**
 * Visão tipada pelas portas de domínio existentes (Licitação = `getProcess`, só a geração ativa; Direta =
 * `getDirectProcurementWorkspace`), ambas fail-closed pelo registro de identidade. Usada pela fronteira e pelo motor compartilhado.
 */
export async function subjectViewThroughPorts(id: string, organizationId: number, kind: ContractingSubjectKind): Promise<ContractingSubjectView | null> {
  if (kind === "licitacao") {
    const p = await getProcess(id, organizationId);
    return p && p.organizationId === organizationId ? {
      kind: "licitacao", id: p.id, organizationId: p.organizationId, processNumber: p.processNumber, object: p.object,
      modality: p.modality, responsibleUser: p.responsibleUser, createdAt: p.createdAt, updatedAt: p.updatedAt,
      currentStage: p.currentStage, status: p.status, legalBasis: null, directFlags: null,
    } : null;
  }
  const w = await getDirectProcurementWorkspace(id, organizationId);
  return w && w.organizationId === organizationId ? {
    kind: "direta", id: w.id, organizationId: w.organizationId, processNumber: w.processNumber, object: w.object,
    modality: w.procurementType, responsibleUser: w.responsibleUser, createdAt: w.createdAt, updatedAt: w.updatedAt,
    currentStage: w.currentStage, status: w.status, legalBasis: w.legalBasis, directFlags: { usesDFD: w.flags.usesDFD },
  } : null;
}
