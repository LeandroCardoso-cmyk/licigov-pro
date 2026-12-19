/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PR B.2.1 — Testes do ingestionRouter (superfície canônica de ingestão).
 *
 * Cobre: feature flag fail-closed, isolamento/autorização por tenant e processo, idempotência
 * (chave e replay), dedup por checksum, replay-safety do enqueue, transições inválidas,
 * aprovação sem revisão (bloqueada), revisão idempotente/conflito, isolamento de itens entre
 * sessões, e emissão de audit log. Sem DB real — serviços existentes são mockados.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";

// ── Mocks de infraestrutura de tenant/auth (para tenantProcedure) ──
vi.mock("../../services/tenantService", () => ({
  resolveTenantForUser: vi.fn().mockResolvedValue({
    organizationId: 1,
    membership: { id: 1, organizationId: 1, userId: 1, role: "owner", invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() },
  }),
}));

vi.mock("../../services/featureFlagService", () => ({
  isFeatureEnabled: vi.fn().mockResolvedValue(true),
}));

vi.mock("../../services/idempotencyService", () => ({
  checkIdempotency: vi.fn().mockResolvedValue({ status: "new" }),
  saveIdempotencyResult: vi.fn().mockResolvedValue(undefined),
  failIdempotencyKey: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../services/activityLogService", () => ({
  logActivity: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../services/fileIngestionService", () => ({
  createImportSession: vi.fn(),
  getImportSession: vi.fn(),
  findActiveSessionByChecksum: vi.fn().mockResolvedValue(null),
  findResumableSessionForProcess: vi.fn().mockResolvedValue(null),
  updateSessionStatus: vi.fn().mockResolvedValue(undefined),
  attachStoredFile: vi.fn().mockResolvedValue(undefined),
  listProcessImportSessionHistory: vi.fn().mockResolvedValue({ sessions: [], hasMore: false }),
}));

vi.mock("../../services/importStagingService", () => ({
  getStagingItems: vi.fn().mockResolvedValue([]),
  getStagingItem: vi.fn(),
  reviewStagingItem: vi.fn().mockResolvedValue(undefined),
  bulkReviewStagingItems: vi.fn().mockResolvedValue(0),
  getStagingSummary: vi.fn().mockResolvedValue({ total: 0, pending: 0, approved: 0, rejected: 0, skipped: 0 }),
  correctStagingItem: vi.fn().mockResolvedValue({ item: {}, revision: 1, idempotent: false, reviewReopened: false, sessionReopened: false }),
}));

vi.mock("../../services/importQueueService", () => ({
  enqueueImport: vi.fn().mockReturnValue("job_1_123"),
  isSessionInFlight: vi.fn(() => false), getProvenanceRevalidationFailure: vi.fn(() => null),
}));

// PROMPT 15 — guard do sujeito tipado: "P1"/"P-1" existem como Processo Licitatório do órgão 1; "W1" como Contratação Direta.
vi.mock("../../routers/contractingSubjectGuard", async (orig) => {
  const actual = await orig<typeof import("../../routers/contractingSubjectGuard")>();
  return {
    ...actual,
    requireContractingSubject: vi.fn(async (id: string, org: number, kind?: string) => {
      const k = kind ?? "licitacao";
      const ok = org === 1 && ((k === "licitacao" && (id === "P1" || id === "P-1")) || (k === "direta" && id === "W1"));
      if (!ok) throw new TRPCError({ code: "NOT_FOUND", message: actual.SUBJECT_NOT_FOUND_MESSAGE });
      return { kind: k, id, organizationId: org } as any;
    }),
  };
});

// ── Imports (após os mocks) ──
import { ingestionRouter } from "../../routers/ingestionRouter";
import { makeContext, mockUser } from "../helpers/fixtures";
import * as ingestion from "../../services/fileIngestionService";
import * as staging from "../../services/importStagingService";
import * as queue from "../../services/importQueueService";
import * as idem from "../../services/idempotencyService";
import * as flags from "../../services/featureFlagService";
import * as audit from "../../services/activityLogService";

const caller = () => ingestionRouter.createCaller(makeContext(mockUser) as any);

function sessionRow(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 100, organizationId: 1, uploadedBy: 1,
    sourceFileId: "imports/1/20260804/abc-planilha.xlsx",
    sourceFileName: "planilha.xlsx",
    sourceMimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    sourceSize: 10, checksum: "a".repeat(64), importType: "price_research",
    importPurpose: null, processId: null, parserType: "xlsx", parserVersion: "1.0.0",
    status: "uploaded", stage: "file_stored", progress: 3, confidenceScore: null,
    extractionSummary: null, warnings: [], errors: [], correlationId: null, retryCount: 0,
    startedAt: null, finishedAt: null, failedAt: null, createdAt: new Date(), updatedAt: new Date(),
    ...over,
  };
}

const validCreateInput = {
  importType: "price_research" as const,
  sourceFileName: "planilha.xlsx",
  sourceMimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  sourceSize: 10,
  checksum: "a".repeat(64),
  idempotencyKey: "idem-key-123456",
  procurementProcessId: "PROC-CANON-01", // B.2.2 — vínculo canônico obrigatório
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(flags.isFeatureEnabled).mockResolvedValue(true);
  vi.mocked(idem.checkIdempotency).mockResolvedValue({ status: "new" });
  vi.mocked(ingestion.findActiveSessionByChecksum).mockResolvedValue(null);
  vi.mocked(ingestion.createImportSession).mockResolvedValue(sessionRow() as any);
});

describe("feature flag — fail-closed", () => {
  it("bloqueia (FORBIDDEN) quando a ingestão canônica está desabilitada", async () => {
    vi.mocked(flags.isFeatureEnabled).mockResolvedValue(false);
    await expect(caller().createSession(validCreateInput)).rejects.toThrowError(/não habilitada/i);
  });
});

describe("createSession", () => {
  it("cria sessão e retorna uploadPath server-side", async () => {
    const r = await caller().createSession(validCreateInput);
    expect(r.sessionId).toBe(100);
    expect(r.uploadPath).toBe("/api/ingestion/upload/100");
    expect(r.duplicate).toBe(false);
    expect(idem.saveIdempotencyResult).toHaveBeenCalled();
  });

  it("dedup por checksum: reutiliza sessão ativa existente", async () => {
    vi.mocked(ingestion.findActiveSessionByChecksum).mockResolvedValue(sessionRow({ id: 55 }) as any);
    const r = await caller().createSession(validCreateInput);
    expect(r.sessionId).toBe(55);
    expect(r.duplicate).toBe(true);
    expect(ingestion.createImportSession).not.toHaveBeenCalled();
  });

  it("idempotência: replay de chave concluída retorna resposta cacheada", async () => {
    vi.mocked(idem.checkIdempotency).mockResolvedValue({
      status: "completed", payloadMismatch: false,
      response: { sessionId: 77, uploadPath: "/api/ingestion/upload/77", duplicate: false },
    });
    const r = await caller().createSession(validCreateInput);
    expect(r.sessionId).toBe(77);
    expect(ingestion.createImportSession).not.toHaveBeenCalled();
  });

  it("idempotência: mesma chave com arquivo diferente → CONFLICT", async () => {
    vi.mocked(idem.checkIdempotency).mockResolvedValue({ status: "completed", payloadMismatch: true, response: {} });
    await expect(caller().createSession(validCreateInput)).rejects.toThrowError(/outro arquivo/i);
  });

  it("idempotência: requisição idêntica em andamento → CONFLICT", async () => {
    vi.mocked(idem.checkIdempotency).mockResolvedValue({ status: "processing" });
    await expect(caller().createSession(validCreateInput)).rejects.toThrowError(/em andamento/i);
  });

  it("MIME não suportado → erro", async () => {
    await expect(caller().createSession({ ...validCreateInput, sourceMimeType: "application/x-msdownload" }))
      .rejects.toThrowError(/não suportado/i);
  });

  it("processId de outro tenant → NOT_FOUND (validado no serviço createImportSession)", async () => {
    vi.mocked(ingestion.createImportSession).mockRejectedValue(
      new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." }),
    );
    await expect(caller().createSession({ ...validCreateInput, processId: 999 }))
      .rejects.toThrowError(/processo não encontrado/i);
  });

  it("processId válido do tenant → aceito", async () => {
    const r = await caller().createSession({ ...validCreateInput, processId: 5 });
    expect(r.sessionId).toBe(100);
    expect(ingestion.createImportSession).toHaveBeenCalledWith(
      expect.objectContaining({ processId: 5 }),
      expect.anything(),
    );
  });
});

describe("vínculo com processo canônico (B.2.2)", () => {
  it("createSession propaga procurementProcessId ao serviço", async () => {
    await caller().createSession(validCreateInput);
    expect(ingestion.createImportSession).toHaveBeenCalledWith(
      expect.objectContaining({ procurementProcessId: "PROC-CANON-01" }),
      expect.anything(),
    );
  });

  it("createSession com processo canônico de outro tenant / forjado → NOT_FOUND", async () => {
    vi.mocked(ingestion.createImportSession).mockRejectedValue(
      new TRPCError({ code: "NOT_FOUND", message: "Processo canônico não encontrado nesta organização." }),
    );
    await expect(caller().createSession({ ...validCreateInput, procurementProcessId: "FORJADO" }))
      .rejects.toThrowError(/processo canônico não encontrado/i);
  });

  it("sessionId válido usado no PROCESSO ERRADO → NOT_FOUND (status/staging/approve)", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ procurementProcessId: "P1" }) as any);
    await expect(caller().getSessionStatus({ sessionId: 100, procurementProcessId: "P2" }))
      .rejects.toThrowError(/não encontrada para este processo/i);
    await expect(caller().listStagingItems({ sessionId: 100, procurementProcessId: "P2" }))
      .rejects.toThrowError(/não encontrada para este processo/i);

    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ status: "awaiting_review", procurementProcessId: "P1" }) as any);
    await expect(caller().approveSession({ sessionId: 100, procurementProcessId: "P2" }))
      .rejects.toThrowError(/não encontrada para este processo/i);
  });

  it("reviewItem/reviewBulk validam o processo da sessão", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ procurementProcessId: "P1" }) as any);
    await expect(caller().reviewItem({ sessionId: 100, procurementProcessId: "P2", itemId: 1, action: "approved" }))
      .rejects.toThrowError(/não encontrada para este processo/i);
    await expect(caller().reviewBulk({ sessionId: 100, procurementProcessId: "P2", itemIds: [1], action: "approved" }))
      .rejects.toThrowError(/não encontrada para este processo/i);
  });

  it("mesmo processo → operações liberadas (status expõe o vínculo canônico)", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ procurementProcessId: "P1" }) as any);
    const r = await caller().getSessionStatus({ sessionId: 100, procurementProcessId: "P1" });
    expect(r.session.procurementProcessId).toBe("P1");
  });

  it("getActiveSession retorna a sessão resumível do processo, ou null", async () => {
    vi.mocked(ingestion.findResumableSessionForProcess).mockResolvedValue(sessionRow({ procurementProcessId: "P1" }) as any);
    const r = await caller().getActiveSession({ procurementProcessId: "P1" });
    expect(r.session?.id).toBe(100);

    vi.mocked(ingestion.findResumableSessionForProcess).mockResolvedValue(null);
    const r2 = await caller().getActiveSession({ procurementProcessId: "P1" });
    expect(r2.session).toBeNull();
  });

  it("PROMPT 15 — getActiveSession exige o sujeito TIPADO do órgão: id de outro domínio/órgão ⇒ NOT_FOUND, sem ler sessão", async () => {
    vi.mocked(ingestion.findResumableSessionForProcess).mockClear();
    await expect(caller().getActiveSession({ procurementProcessId: "W1" })).rejects.toMatchObject({ code: "NOT_FOUND" }); // Direta lida como Licitação
    await expect(caller().getActiveSession({ procurementProcessId: "P1", subjectKind: "direta" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller().getActiveSession({ procurementProcessId: "ALHEIO" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(ingestion.findResumableSessionForProcess).not.toHaveBeenCalled();
    await expect(caller().getActiveSession({ procurementProcessId: "W1", subjectKind: "direta" })).resolves.toBeTruthy();
  });

  it("PROMPT 15 — createSession na Contratação Direta aceita só importação DOCUMENTAL (pesquisa segue o fluxo governado da Direta)", async () => {
    vi.mocked(ingestion.createImportSession).mockClear();
    await expect(caller().createSession({
      importType: "price_research", sourceFileName: "p.xlsx", sourceMimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      sourceSize: 10, checksum: "a".repeat(64), idempotencyKey: "idem-p15-dir-1", procurementProcessId: "W1", subjectKind: "direta",
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(ingestion.createImportSession).not.toHaveBeenCalled();
  });
});

describe("correctItem — correção humana (B.2.2)", () => {
  const correctInput = {
    sessionId: 100, procurementProcessId: "P1", itemId: 7, expectedRevision: 0,
    corrections: { unitPrice: "12,50" }, justification: "valor digitado errado", idempotencyKey: "corr-key-123456",
  };

  it("valida o processo canônico da sessão (processo errado → NOT_FOUND)", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ importType: "price_research", procurementProcessId: "P1" }) as any);
    await expect(caller().correctItem({ ...correctInput, procurementProcessId: "P2" }))
      .rejects.toThrowError(/não encontrada para este processo/i);
  });

  it("importType não corrigível → FORBIDDEN (sem patch genérico)", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ importType: "generic", procurementProcessId: "P1" }) as any);
    await expect(caller().correctItem(correctInput)).rejects.toThrowError(/não disponível/i);
  });

  it("delega ao serviço e audita (idempotência refletida)", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ importType: "price_research", procurementProcessId: "P1" }) as any);
    // R9 / SEM-048 (reescrito) — o serviço agora informa a reabertura da revisão; o router a devolve à UI.
    vi.mocked(staging.correctStagingItem).mockResolvedValue({ item: {} as any, revision: 1, idempotent: false, reviewReopened: true, sessionReopened: true });
    const r = await caller().correctItem(correctInput);
    expect(r.revision).toBe(1);
    expect(r.idempotent).toBe(false);
    expect(r).toMatchObject({ reviewReopened: true, sessionReopened: true });
    expect(staging.correctStagingItem).toHaveBeenCalledWith(expect.objectContaining({
      itemId: 7, importType: "price_research", expectedRevision: 0, idempotencyKey: "corr-key-123456",
    }));
    expect(audit.logActivity).toHaveBeenCalled();
  });

  it("flag desligada → FORBIDDEN", async () => {
    vi.mocked(flags.isFeatureEnabled).mockResolvedValue(false);
    await expect(caller().correctItem(correctInput)).rejects.toThrowError(/não habilitada/i);
  });
});

describe("getSessionStatus", () => {
  it("sessão inexistente/cross-tenant → NOT_FOUND", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(null);
    await expect(caller().getSessionStatus({ sessionId: 1 })).rejects.toThrowError(/não encontrada/i);
  });

  it("retorna status com erros sanitizados (apenas code+message)", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(
      sessionRow({ status: "failed", errors: [{ code: "PARSE_ERROR", message: "x", fatal: true, internalStack: "SECRET" }] }) as any,
    );
    const r = await caller().getSessionStatus({ sessionId: 100 });
    expect(r.session.errors[0]).toEqual({ code: "PARSE_ERROR", message: "x" });
    expect(JSON.stringify(r.session.errors)).not.toContain("SECRET");
  });
});

describe("enqueueProcessing — replay-safe", () => {
  it("não re-enfileira quando já em processamento", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ status: "parsing" }) as any);
    const r = await caller().enqueueProcessing({ sessionId: 100 });
    expect(r.enqueued).toBe(false);
    expect(r.alreadyInFlight).toBe(true);
    expect(queue.enqueueImport).not.toHaveBeenCalled();
  });

  it("estado terminal → CONFLICT", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ status: "approved" }) as any);
    await expect(caller().enqueueProcessing({ sessionId: 100 })).rejects.toThrowError(/terminal/i);
  });

  it("arquivo ainda não enviado → PRECONDITION", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ status: "uploaded", stage: "created" }) as any);
    await expect(caller().enqueueProcessing({ sessionId: 100 })).rejects.toThrowError(/ainda não enviado/i);
  });

  it("uploaded + file_stored → enfileira e audita", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ status: "uploaded", stage: "file_stored" }) as any);
    const r = await caller().enqueueProcessing({ sessionId: 100 });
    expect(r.enqueued).toBe(true);
    // Job carrega storageKey + metadados — NUNCA Buffer.
    const [sid, org, key, opts] = vi.mocked(queue.enqueueImport).mock.calls[0];
    expect(sid).toBe(100);
    expect(org).toBe(1);
    expect(key).toBe("imports/1/20260804/abc-planilha.xlsx");
    expect(Buffer.isBuffer(key)).toBe(false);
    expect(Buffer.isBuffer(opts)).toBe(false);
    expect(typeof opts).toBe("object");
    expect(audit.logActivity).toHaveBeenCalled();
  });
});

describe("reviewItem — idempotente e auditável", () => {
  it("item de outra sessão → NOT_FOUND", async () => {
    vi.mocked(staging.getStagingItem).mockResolvedValue({ id: 9, importSessionId: 999, organizationId: 1, reviewStatus: "pending" } as any);
    await expect(caller().reviewItem({ sessionId: 100, itemId: 9, action: "approved" }))
      .rejects.toThrowError(/não encontrado/i);
  });

  it("reaplicar a mesma ação é no-op idempotente", async () => {
    vi.mocked(staging.getStagingItem).mockResolvedValue({ id: 9, importSessionId: 100, organizationId: 1, reviewStatus: "approved" } as any);
    const r = await caller().reviewItem({ sessionId: 100, itemId: 9, action: "approved" });
    expect(r.idempotent).toBe(true);
    expect(staging.reviewStagingItem).not.toHaveBeenCalled();
  });

  it("já revisado com ação diferente → CONFLICT", async () => {
    vi.mocked(staging.getStagingItem).mockResolvedValue({ id: 9, importSessionId: 100, organizationId: 1, reviewStatus: "rejected" } as any);
    await expect(caller().reviewItem({ sessionId: 100, itemId: 9, action: "approved" }))
      .rejects.toThrowError(/já revisado/i);
  });

  it("revisa item pendente e audita", async () => {
    vi.mocked(staging.getStagingItem).mockResolvedValue({ id: 9, importSessionId: 100, organizationId: 1, reviewStatus: "pending" } as any);
    const r = await caller().reviewItem({ sessionId: 100, itemId: 9, action: "approved", note: "ok" });
    expect(r.idempotent).toBe(false);
    expect(staging.reviewStagingItem).toHaveBeenCalledWith(9, 1, 1, "approved", "ok");
    expect(audit.logActivity).toHaveBeenCalled();
  });
});

describe("reviewBulk — isolamento de itens", () => {
  it("itens fora da sessão → NOT_FOUND", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow() as any);
    vi.mocked(staging.getStagingItems).mockResolvedValue([{ id: 1 }, { id: 2 }] as any);
    await expect(caller().reviewBulk({ sessionId: 100, itemIds: [2, 3], action: "approved" }))
      .rejects.toThrowError(/não pertencem/i);
  });

  it("aplica em lote apenas itens da sessão", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow() as any);
    vi.mocked(staging.getStagingItems).mockResolvedValue([{ id: 1 }, { id: 2 }] as any);
    vi.mocked(staging.bulkReviewStagingItems).mockResolvedValue(2);
    const r = await caller().reviewBulk({ sessionId: 100, itemIds: [1, 2], action: "rejected" });
    expect(r.affected).toBe(2);
  });
});

describe("approveSession — exige revisão completa, sem promoção", () => {
  it("aprovação com itens pendentes → PRECONDITION (bloqueada)", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ status: "awaiting_review" }) as any);
    vi.mocked(staging.getStagingSummary).mockResolvedValue({ total: 3, pending: 2, approved: 1, rejected: 0, skipped: 0 });
    await expect(caller().approveSession({ sessionId: 100 })).rejects.toThrowError(/revisão incompleta/i);
  });

  it("status inválido (não awaiting_review) → PRECONDITION", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ status: "uploaded" }) as any);
    await expect(caller().approveSession({ sessionId: 100 })).rejects.toThrowError(/aguardando revisão/i);
  });

  it("aprova quando revisão está completa e não promove ao domínio", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ status: "awaiting_review" }) as any);
    vi.mocked(staging.getStagingSummary).mockResolvedValue({ total: 3, pending: 0, approved: 2, rejected: 1, skipped: 0 });
    const r = await caller().approveSession({ sessionId: 100 });
    expect(r.status).toBe("approved");
    expect(ingestion.updateSessionStatus).toHaveBeenCalledWith(100, 1, "approved", expect.any(Object));
    expect(audit.logActivity).toHaveBeenCalled();
  });

  it("aprovação idempotente quando já aprovada", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ status: "approved" }) as any);
    const r = await caller().approveSession({ sessionId: 100 });
    expect(r.idempotent).toBe(true);
  });
});

// ─── U2A — invariantes de sessão vazia + checksum nunca bloqueado ─────────────────────────

describe("U2A — approveSession: validItemCount === 0 ⇒ aprovar PROIBIDO", () => {
  it("sessão sem nenhum item → PRECONDITION_FAILED com código NO_VALID_ITEMS_TO_APPROVE", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ status: "awaiting_review" }) as any);
    vi.mocked(staging.getStagingSummary).mockResolvedValue({ total: 0, pending: 0, approved: 0, rejected: 0, skipped: 0 });
    await expect(caller().approveSession({ sessionId: 100 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringMatching(/^NO_VALID_ITEMS_TO_APPROVE/) });
    expect(ingestion.updateSessionStatus).not.toHaveBeenCalled();
  });

  it("todos os itens rejeitados → PRECONDITION_FAILED (aprovar 'nada' é sucesso fingido)", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ status: "awaiting_review" }) as any);
    vi.mocked(staging.getStagingSummary).mockResolvedValue({ total: 2, pending: 0, approved: 0, rejected: 1, skipped: 1 });
    await expect(caller().approveSession({ sessionId: 100 })).rejects.toThrowError(/NO_VALID_ITEMS_TO_APPROVE/);
  });

  it("sessão OCR_REQUIRED (failed/ocr_required) não é aprovável", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ status: "failed", stage: "ocr_required" }) as any);
    await expect(caller().approveSession({ sessionId: 100 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

describe("U2A — createSession: checksum nunca fica bloqueado", () => {
  it("sessão falha (OCR_FAILED) sem revisão é REUTILIZADA (reprocessamento seguro, mesma sessão)", async () => {
    vi.mocked(ingestion.findActiveSessionByChecksum).mockResolvedValue(sessionRow({ id: 61, status: "failed", stage: "ocr_failed" }) as any);
    const r = await caller().createSession(validCreateInput);
    expect(r).toMatchObject({ sessionId: 61, duplicate: true });
    expect(ingestion.createImportSession).not.toHaveBeenCalled();
  });

  it("legado: sessão awaiting_review VAZIA é encerrada (rejected, auditado) e uma nova é criada", async () => {
    vi.mocked(ingestion.findActiveSessionByChecksum).mockResolvedValue(sessionRow({ id: 62, status: "awaiting_review" }) as any);
    vi.mocked(staging.getStagingSummary).mockResolvedValue({ total: 0, pending: 0, approved: 0, rejected: 0, skipped: 0 });
    const r = await caller().createSession(validCreateInput);
    expect(r).toMatchObject({ sessionId: 100, duplicate: false });
    expect(ingestion.updateSessionStatus).toHaveBeenCalledWith(62, 1, "rejected", expect.objectContaining({ stage: "no_items" }));
    expect(audit.logActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "import_session_empty_retired", entityId: 62 }));
  });

  it("legado: sessão approved sem item aceito e não promovida é arquivada; nova sessão criada", async () => {
    vi.mocked(ingestion.findActiveSessionByChecksum).mockResolvedValue(sessionRow({ id: 63, status: "approved", promotionStatus: "none" }) as any);
    vi.mocked(staging.getStagingSummary).mockResolvedValue({ total: 2, pending: 0, approved: 0, rejected: 2, skipped: 0 });
    const r = await caller().createSession(validCreateInput);
    expect(r.duplicate).toBe(false);
    expect(ingestion.updateSessionStatus).toHaveBeenCalledWith(63, 1, "archived", expect.any(Object));
  });

  it("sessão aprovada COM itens (ou promovida) continua sendo reutilizada — nada é descartado", async () => {
    vi.mocked(ingestion.findActiveSessionByChecksum).mockResolvedValue(sessionRow({ id: 64, status: "approved", promotionStatus: "promoted" }) as any);
    vi.mocked(staging.getStagingSummary).mockResolvedValue({ total: 2, pending: 0, approved: 0, rejected: 2, skipped: 0 });
    const r = await caller().createSession(validCreateInput);
    expect(r).toMatchObject({ sessionId: 64, duplicate: true });
    expect(ingestion.updateSessionStatus).not.toHaveBeenCalled();
  });

  it("enqueueProcessing aceita retry de sessão failed (OCR_FAILED) — mesma sessão, sem nova promoção", async () => {
    vi.mocked(ingestion.getImportSession).mockResolvedValue(sessionRow({ id: 61, status: "failed", stage: "ocr_failed" }) as any);
    const r = await caller().enqueueProcessing({ sessionId: 61 });
    expect(r).toMatchObject({ enqueued: true, status: "queued" });
    expect(queue.enqueueImport).toHaveBeenCalledWith(61, 1, expect.any(String), expect.any(Object));
  });
});

describe("U2B — formatos reais expostos (sem .doc)", () => {
  it("getCapabilities não anuncia .doc nem application/msword", async () => {
    const caps = await caller().getCapabilities();
    const exts = caps.formats.flatMap((f) => f.extensions);
    expect(exts).not.toContain(".doc");
    expect(caps.formats.flatMap((f) => f.mimeTypes)).not.toContain("application/msword");
  });
});

// ── M8 (homologação visual) — histórico somente leitura das sessões ──
describe("listSessionHistory — histórico somente leitura", () => {
  it("consulta pelo tenant do CONTEXTO (nunca do cliente) e repassa a paginação", async () => {
    await caller().listSessionHistory({ procurementProcessId: "P-1", limit: 5, offset: 10 });
    expect(ingestion.listProcessImportSessionHistory).toHaveBeenCalledWith(1, "P-1", { limit: 5, offset: 10 }, "licitacao");
  });

  it("evidência já registrada continua consultável com a ingestão DESLIGADA (não exige a flag)", async () => {
    vi.mocked(flags.isFeatureEnabled).mockResolvedValue(false);
    await expect(caller().listSessionHistory({ procurementProcessId: "P-1" })).resolves.toEqual({ sessions: [], hasMore: false });
    expect(ingestion.listProcessImportSessionHistory).toHaveBeenCalledWith(1, "P-1", { limit: 20, offset: 0 }, "licitacao");
  });

  it("limites de paginação validados (máx. 50 por página; offset não negativo)", async () => {
    await expect(caller().listSessionHistory({ procurementProcessId: "P-1", limit: 51 })).rejects.toBeInstanceOf(TRPCError);
    await expect(caller().listSessionHistory({ procurementProcessId: "P-1", offset: -1 })).rejects.toBeInstanceOf(TRPCError);
    await expect(caller().listSessionHistory({ procurementProcessId: "" })).rejects.toBeInstanceOf(TRPCError);
  });

  it("processo de outro tenant/inexistente ⇒ NOT_FOUND do serviço é propagado", async () => {
    vi.mocked(ingestion.listProcessImportSessionHistory).mockRejectedValueOnce(new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." }));
    await expect(caller().listSessionHistory({ procurementProcessId: "ALHEIO" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
