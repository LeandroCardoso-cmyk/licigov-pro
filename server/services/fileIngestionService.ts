/**
 * Sprint 2.8 — File Ingestion Service.
 *
 * Orquestração oficial de ingestão: validação → staging → fila → dispatch.
 * Idempotent: mesmo arquivo + mesmo sessionId não cria duplicata.
 * Tenant-safe: organizationId obrigatório em todas as operações.
 */
import { eq, and, ne, inArray, desc } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createHash } from "crypto";
import { getDb } from "../db/connection";
import { identityAdmits, resolveContractingSubject } from "../db/contractingSubject";
import type { ContractingSubjectKind } from "../domain/contractingSubject";
import { activityLogs, importSessions, processes, procurementProcessesTable } from "../../drizzle/schema";
import { getOrganizationMemberNames } from "../db/organizations";
import { serviceLogger } from "./observabilityService";
import { logActivity } from "./activityLogService";
import {
  MAX_FILE_SIZE_BYTES,
  detectParserType,
  type ImportType,
  type ImportSessionStatus,
  type ExtractionSummary,
  type ImportWarning,
  type ImportError,
} from "../domain/importTypes";
import type { TrpcAuditCtx } from "./activityLogService";

const log = serviceLogger("FileIngestionService");

// ─── Validation ───────────────────────────────────────────────────────────────

export interface FileValidationResult {
  valid:      boolean;
  reason?:    string;
  parserType?: string;
  checksum:   string;
}

export function validateFile(
  buffer:   Buffer,
  mimeType: string,
  filename: string,
): FileValidationResult {
  const checksum = createHash("sha256").update(buffer).digest("hex");

  if (buffer.length === 0)
    return { valid: false, reason: "Arquivo vazio.", checksum };

  if (buffer.length > MAX_FILE_SIZE_BYTES)
    return { valid: false, reason: `Arquivo excede ${MAX_FILE_SIZE_BYTES / 1024 / 1024}MB.`, checksum };

  const parserType = detectParserType(mimeType, filename);
  if (!parserType)
    return { valid: false, reason: `Formato não suportado: ${mimeType}.`, checksum };

  return { valid: true, parserType, checksum };
}

// ─── Create session ───────────────────────────────────────────────────────────

export interface CreateImportSessionParams {
  sourceFileName: string;
  sourceMimeType: string;
  sourceSize:     number;
  sourceFileId:   string;
  importType:     ImportType;
  correlationId?: string;
  // PR B.2.1 — vínculo legado (int → tabela `processes`) + dedup
  processId?:     number | null;
  // PR B.2.2 — vínculo com o PROCESSO CANÔNICO (varchar(20) → procurement_processes.id)
  procurementProcessId?: string | null;
  /** PROMPT 15 — domínio do sujeito em `procurementProcessId` (default: Processo Licitatório). Validado no servidor. */
  subjectKind?: ContractingSubjectKind;
  importPurpose?: string | null;
  checksum?:      string | null;
}

export async function createImportSession(
  params: CreateImportSessionParams,
  ctx:    TrpcAuditCtx,
): Promise<typeof importSessions.$inferSelect> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB indisponível." });

  const orgId = ctx.organizationId;
  if (!orgId) throw new TRPCError({ code: "BAD_REQUEST", message: "organizationId obrigatório." });

  // Autorização por processo LEGADO (int): quando informado, DEVE pertencer ao tenant.
  if (params.processId != null) {
    const proc = await db.select({ id: processes.id }).from(processes)
      .where(and(eq(processes.id, params.processId), eq(processes.organizationId, orgId)))
      .limit(1);
    if (proc.length === 0) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
    }
  }

  // Autorização por processo CANÔNICO (varchar): quando informado, DEVE pertencer ao tenant.
  // Ownership em nível de aplicação (procurementProcessId + organizationId) — sem confiar no cliente.
  if (params.procurementProcessId != null) {
    // PROMPT 15 — sujeito TIPADO (Licitação: só a geração ativa — geração histórica não recebe ingestão; Direta: workspace do
    // órgão). Id de outro domínio/órgão ou ambíguo ⇒ NOT_FOUND (a sessão nunca se vincula ao domínio errado).
    const subject = await resolveContractingSubject({ organizationId: orgId, kind: params.subjectKind ?? "licitacao", id: params.procurementProcessId });
    if (!subject) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Processo canônico não encontrado nesta organização." });
    }
  }

  const parserType = detectParserType(params.sourceMimeType, params.sourceFileName) ?? "auto";

  const [inserted] = await db.insert(importSessions).values({
    organizationId:  orgId,
    uploadedBy:      ctx.user.id,
    sourceFileId:    params.sourceFileId,
    sourceFileName:  params.sourceFileName,
    sourceMimeType:  params.sourceMimeType,
    sourceSize:      params.sourceSize,
    importType:      params.importType,
    parserType,
    parserVersion:   "1.0.0",
    status:          "uploaded",
    progress:        0,
    retryCount:      0,
    correlationId:   params.correlationId ?? ctx.correlationId ?? null,
    processId:       params.processId     ?? null,
    procurementProcessId: params.procurementProcessId ?? null,
    importPurpose:   params.importPurpose ?? null,
    checksum:        params.checksum      ?? null,
  }).$returningId();

  await logActivity({
    organizationId: orgId,
    userId:         ctx.user.id,
    actorName:      ctx.user.name   ?? undefined,
    actorEmail:     ctx.user.email  ?? undefined,
    actorRole:      ctx.orgMembership?.role ?? undefined,
    sourceContext:  "api",
    action:         "import_session_created",
    entityType:     "import_session",
    entityId:       inserted.id,
    correlationId:  ctx.correlationId,
    requestId:      ctx.requestId,
    details:        { fileName: params.sourceFileName, importType: params.importType, parserType },
  });

  log.info("import_session_created", {
    sessionId:  inserted.id,
    importType: params.importType,
    parserType,
    orgId,
  });

  const rows = await db.select().from(importSessions)
    .where(eq(importSessions.id, inserted.id))
    .limit(1);
  return rows[0];
}

// ─── Read ─────────────────────────────────────────────────────────────────────

export async function getImportSession(
  sessionId:      number,
  organizationId: number,
): Promise<typeof importSessions.$inferSelect | null> {
  const db = await getDb();
  if (!db) return null;

  const rows = await db.select().from(importSessions)
    .where(and(
      eq(importSessions.id,             sessionId),
      eq(importSessions.organizationId, organizationId),
    ))
    .limit(1);

  return rows[0] ?? null;
}

export async function listImportSessions(
  organizationId: number,
  limit = 20,
): Promise<(typeof importSessions.$inferSelect)[]> {
  const db = await getDb();
  if (!db) return [];

  return db.select().from(importSessions)
    .where(eq(importSessions.organizationId, organizationId))
    .limit(limit);
}

// ─── M8 (homologação visual) — histórico SOMENTE LEITURA das sessões de ingestão de um processo ─────────────────

export interface ImportSessionHistoryEntry {
  id: number;
  importType: string | null;
  status: string;
  sourceFileName: string;
  sourceSize: number | null;
  /** Prefixo do sha256 do arquivo de origem (identifica a evidência sem expor a chave de armazenamento). */
  checksumPrefix: string | null;
  createdAt: string;
  finishedAt: string | null;
  uploadedBy: { userId: number; name: string | null };
  /** Aprovação registrada na trilha de auditoria (`import_session_approved`); null quando não há registro. */
  approval: { userId: number; name: string | null; at: string } | null;
  /** Promoção registrada na sessão; `researchId` é a Pesquisa de Preços gerada (vínculo com as cotações). */
  promotion: { userId: number | null; name: string | null; at: string | null; researchId: string | null; status: string | null } | null;
}

const isoOrNull = (d: Date | string | null | undefined): string | null =>
  d == null ? null : (d instanceof Date ? d.toISOString() : new Date(d).toISOString());

/**
 * Sessões de ingestão (qualquer estado, inclusive concluídas/rejeitadas) de UM processo canônico do tenant, mais recentes
 * primeiro, paginadas por limit/offset. Só exibe o que está REGISTRADO: sessão (envio/promoção) e trilha de auditoria
 * (aprovação). O processo deve pertencer ao tenant (qualquer ciclo de vida: histórico não some com o arquivamento).
 * Não expõe chave de armazenamento, conteúdo do arquivo nem dados de outro processo/tenant.
 */
export async function listProcessImportSessionHistory(
  organizationId: number, procurementProcessId: string, page: { limit: number; offset: number },
  subjectKind: ContractingSubjectKind = "licitacao",
): Promise<{ sessions: ImportSessionHistoryEntry[]; hasMore: boolean }> {
  const db = await getDb();
  if (!db) return { sessions: [], hasMore: false };
  // PROMPT 15 — sujeito tipado. Licitação: qualquer geração do órgão (histórico não some com o arquivamento), com a identidade
  // admitida no registro; Direta: o workspace do órgão.
  const owned = subjectKind === "direta"
    ? (await resolveContractingSubject({ organizationId, kind: "direta", id: procurementProcessId })) !== null
    : (await db.select({ id: procurementProcessesTable.id }).from(procurementProcessesTable)
        .where(and(eq(procurementProcessesTable.id, procurementProcessId), eq(procurementProcessesTable.organizationId, organizationId)))
        .limit(1)).length > 0 && await identityAdmits(db, { kind: "licitacao", id: procurementProcessId, organizationId });
  if (!owned) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });

  // Índice (organizationId, procurementProcessId) + PK: ordenação por id desc sem filesort.
  const rows = await db.select().from(importSessions)
    .where(and(eq(importSessions.organizationId, organizationId), eq(importSessions.procurementProcessId, procurementProcessId)))
    .orderBy(desc(importSessions.id))
    .limit(page.limit + 1).offset(page.offset);
  const hasMore = rows.length > page.limit;
  const pageRows = rows.slice(0, page.limit);
  if (pageRows.length === 0) return { sessions: [], hasMore: false };

  const ids = pageRows.map((r) => r.id);
  const approvals = await db.select({ entityId: activityLogs.entityId, userId: activityLogs.userId, createdAt: activityLogs.createdAt })
    .from(activityLogs)
    .where(and(
      eq(activityLogs.organizationId, organizationId),
      eq(activityLogs.entityType, "import_session"),
      eq(activityLogs.action, "import_session_approved"),
      inArray(activityLogs.entityId, ids),
    ))
    .orderBy(desc(activityLogs.id));
  const approvalBySession = new Map<number, { userId: number; at: string }>();
  for (const a of approvals) {
    if (a.entityId != null && !approvalBySession.has(a.entityId)) approvalBySession.set(a.entityId, { userId: a.userId, at: isoOrNull(a.createdAt)! });
  }
  const names = await getOrganizationMemberNames(organizationId, [
    ...pageRows.map((r) => r.uploadedBy), ...pageRows.map((r) => r.promotedByUserId ?? 0), ...[...approvalBySession.values()].map((a) => a.userId),
  ]);
  const sessions = pageRows.map((r): ImportSessionHistoryEntry => {
    const ap = approvalBySession.get(r.id) ?? null;
    const promoted = r.promotedAt != null || r.promotionRef != null || r.promotedByUserId != null;
    return {
      id: r.id, importType: r.importType ?? null, status: r.status, sourceFileName: r.sourceFileName,
      sourceSize: r.sourceSize ?? null, checksumPrefix: r.checksum ? r.checksum.slice(0, 12) : null,
      createdAt: isoOrNull(r.createdAt)!, finishedAt: isoOrNull(r.finishedAt),
      uploadedBy: { userId: r.uploadedBy, name: names.get(r.uploadedBy) ?? null },
      approval: ap ? { userId: ap.userId, name: names.get(ap.userId) ?? null, at: ap.at } : null,
      promotion: promoted ? {
        userId: r.promotedByUserId ?? null, name: r.promotedByUserId ? names.get(r.promotedByUserId) ?? null : null,
        at: isoOrNull(r.promotedAt), researchId: r.promotionRef ?? null, status: r.promotionStatus ?? null,
      } : null,
    };
  });
  return { sessions, hasMore };
}

/**
 * PR B.2.1/B.2.2 — Dedup por checksum, ESCOPADO ao processo canônico: retorna a sessão NÃO-terminal
 * mais recente do tenant com o mesmo checksum E o mesmo `procurementProcessId`. Assim uma sessão de
 * um processo NUNCA é reutilizada por outro processo do mesmo tenant. Sessões `rejected`/`archived`
 * são ignoradas (re-import legítimo).
 */
export async function findActiveSessionByChecksum(
  organizationId:       number,
  checksum:             string,
  procurementProcessId: string | null = null,
  importType:           string | null = null,
): Promise<typeof importSessions.$inferSelect | null> {
  const db = await getDb();
  if (!db) return null;

  const rows = await db.select().from(importSessions)
    .where(and(
      eq(importSessions.organizationId, organizationId),
      eq(importSessions.checksum,       checksum),
    ));

  const active = rows.filter(r =>
    r.status !== "rejected" && r.status !== "archived" &&
    // Dedup só dentro do MESMO processo canônico (null == null para o fluxo sem processo).
    (r.procurementProcessId ?? null) === (procurementProcessId ?? null) &&
    // P0 piloto — e do MESMO tipo de importação: o mesmo arquivo enviado como "TR" não pode adotar a
    // sessão de "Pesquisa de Preços" (workspaces distintos; antes havia adoção cruzada).
    (importType == null || r.importType === importType),
  );
  // Mais recente primeiro (id crescente = criação crescente).
  active.sort((a, b) => b.id - a.id);
  return active[0] ?? null;
}

/**
 * PR B.2.2 — Retomada por processo: a sessão RESUMÍVEL mais recente (não-terminal) daquele
 * processo canônico + tenant. Usada no reload para retomar somente a sessão daquele processo
 * (nunca de outro). Terminais (`approved`/`archived`/`rejected`) não são retomadas.
 */
export async function findResumableSessionForProcess(
  organizationId:       number,
  procurementProcessId: string,
  importType:           string | null = null,
): Promise<typeof importSessions.$inferSelect | null> {
  const db = await getDb();
  if (!db) return null;

  const rows = await db.select().from(importSessions)
    .where(and(
      eq(importSessions.organizationId,       organizationId),
      eq(importSessions.procurementProcessId, procurementProcessId),
    ));

  const resumable = rows.filter(r =>
    r.status !== "approved" && r.status !== "archived" && r.status !== "rejected" &&
    // P0 piloto — retomada escopada ao workspace (DFD/ETP/TR/Pesquisa não se misturam).
    (importType == null || r.importType === importType),
  );
  resumable.sort((a, b) => b.id - a.id);
  return resumable[0] ?? null;
}

/**
 * PR B.2.1 — Registra que o binário foi persistido no storage (após storagePut na rota
 * de upload). Atualiza tamanho real e checksum verificado server-side; mantém a sessão em
 * `uploaded` (o enqueueProcessing é um passo explícito e replay-safe). Tenant-safe.
 */
export async function attachStoredFile(
  sessionId:      number,
  organizationId: number,
  params:         { sourceSize: number; checksum: string; stage?: string },
): Promise<void> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB indisponível." });

  await db.update(importSessions).set({
    sourceSize: params.sourceSize,
    checksum:   params.checksum,
    stage:      params.stage ?? "file_stored",
    progress:   3,
  }).where(and(
    eq(importSessions.id,             sessionId),
    eq(importSessions.organizationId, organizationId),
  ));

  log.info("import_file_stored", { sessionId, organizationId, size: params.sourceSize });
}

/**
 * PR B.2.1 — Sessões "presas" em processamento (queued/parsing) — usadas na recuperação
 * determinística após restart (a fila in-memory é volátil). Cross-tenant por natureza
 * (varredura de recovery no boot); cada uma carrega organizationId para reprocessamento
 * tenant-safe.
 */
export async function listStuckImportSessions(
  limit = 500,
): Promise<(typeof importSessions.$inferSelect)[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(importSessions)
    .where(inArray(importSessions.status, ["queued", "parsing"]))
    .limit(limit);
}

/**
 * PR B.2.1 — Claim atômico para recuperação: marca a sessão como "recovering" apenas se
 * ainda estiver presa (queued/parsing) e não reivindicada. Retorna true se ESTE chamador
 * ganhou o claim — impede execução concorrente duplicada (mesma instância ou instâncias
 * paralelas), pois o UPDATE condicional é resolvido pelo row-lock do MySQL.
 */
export async function claimSessionForRecovery(
  sessionId:      number,
  organizationId: number,
): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const result = await db.update(importSessions)
    .set({ stage: "recovering" })
    .where(and(
      eq(importSessions.id,             sessionId),
      eq(importSessions.organizationId, organizationId),
      inArray(importSessions.status,    ["queued", "parsing"]),
      ne(importSessions.stage,          "recovering"),
    ));
  // mysql2/drizzle devolve [ResultSetHeader, fields]; aceita também o header direto (mocks/drivers).
  // (Antes lia `affectedRows` da tupla → sempre 0 → a recuperação nunca reivindicava a sessão.)
  const header = (Array.isArray(result) ? result[0] : result) as { affectedRows?: number } | undefined;
  return (header?.affectedRows ?? 0) === 1;
}

// ─── Status transitions ───────────────────────────────────────────────────────

export async function updateSessionStatus(
  sessionId:      number,
  organizationId: number,
  status:         ImportSessionStatus,
  extras?: {
    progress?:          number;
    stage?:             string;
    confidenceScore?:   number;
    extractionSummary?: ExtractionSummary;
    warnings?:          ImportWarning[];
    errors?:            ImportError[];
    failedAt?:          Date;
    finishedAt?:        Date;
    startedAt?:         Date;
    /** Versão do parser que produziu a extração vigente (rastreabilidade/replay). */
    parserVersion?:     string;
  },
): Promise<void> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB indisponível." });

  await db.update(importSessions).set({
    status,
    ...(extras?.progress          !== undefined ? { progress:          extras.progress }          : {}),
    ...(extras?.stage             !== undefined ? { stage:             extras.stage }             : {}),
    ...(extras?.confidenceScore   !== undefined ? { confidenceScore:   String(extras.confidenceScore) } : {}),
    ...(extras?.extractionSummary !== undefined ? { extractionSummary: extras.extractionSummary }       : {}),
    ...(extras?.warnings          !== undefined ? { warnings:          extras.warnings }   : {}),
    ...(extras?.errors            !== undefined ? { errors:            extras.errors }     : {}),
    ...(extras?.failedAt          !== undefined ? { failedAt:          extras.failedAt }          : {}),
    ...(extras?.finishedAt        !== undefined ? { finishedAt:        extras.finishedAt }        : {}),
    ...(extras?.startedAt         !== undefined ? { startedAt:         extras.startedAt }         : {}),
    ...(extras?.parserVersion     !== undefined ? { parserVersion:     extras.parserVersion }     : {}),
  }).where(and(
    eq(importSessions.id,             sessionId),
    eq(importSessions.organizationId, organizationId),
  ));

  log.debug("session_status_updated", { sessionId, status, organizationId });
}

// ─── Ingestion dispatch ────────────────────────────────────────────────────────

export async function startIngestion(
  sessionId:      number,
  organizationId: number,
  buffer:         Buffer,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB indisponível." });

  const session = await getImportSession(sessionId, organizationId);
  if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "Sessão não encontrada." });

  const validation = validateFile(buffer, session.sourceMimeType, session.sourceFileName);
  if (!validation.valid) {
    await updateSessionStatus(sessionId, organizationId, "failed", {
      errors: [{ code: "UNSUPPORTED_FORMAT", message: validation.reason ?? "Arquivo inválido.", fatal: true }],
      failedAt: new Date(),
    });
    throw new TRPCError({ code: "BAD_REQUEST", message: validation.reason ?? "Arquivo inválido." });
  }

  // Atualiza para queued — a fila de importação pega daqui
  await updateSessionStatus(sessionId, organizationId, "queued", { progress: 5, stage: "queued" });

  log.info("ingestion_dispatched", { sessionId, parserType: session.parserType, orgId: organizationId });
}

// ─── Cancel ───────────────────────────────────────────────────────────────────

export async function cancelImportSession(
  sessionId:      number,
  organizationId: number,
  _ctx:           TrpcAuditCtx,
): Promise<void> {
  const session = await getImportSession(sessionId, organizationId);
  if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "Sessão não encontrada." });

  if (["approved", "archived"].includes(session.status)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Sessão em estado terminal não pode ser cancelada." });
  }

  await updateSessionStatus(sessionId, organizationId, "archived");
  log.info("import_session_cancelled", { sessionId, orgId: organizationId });
}
