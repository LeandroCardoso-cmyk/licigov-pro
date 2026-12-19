/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * C.4B.3A — SoD ESTENDIDA da emissão oficial (UNITÁRIO, sem MySQL).
 *
 * Fundação de proveniência: além de `emitter ≠ originador` (author, C.4B.1), o ÚLTIMO ator substantivo
 * do rascunho (quem fez a última alteração material) também NÃO pode emitir. Fail-closed, sem bypass.
 * Usa a governança REAL (assertInstitutionalDecisionRules + orgRoleMeets); persistência/idempotência
 * são espiões. A concorrência real/ledger/rollback têm cobertura no smoke MySQL C.4B.3A.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

import { createAuthorityFixture } from "../helpers/institutionalAuthorityFixture";
// SECURITY-02 — fonte autoritativa da autoridade do emissor (membership REAL); padrão: todo ator é manager real.
const authority = createAuthorityFixture();
const fakeTx = { __tx: true, select: () => authority.txSelect() };
vi.mock("../../services/tenantService", () => ({ getMembership: (u: number, o: number) => authority.getMembership(u, o) }));

const createDocument = vi.fn(async (params: { status?: string; metadata?: any }, _e?: unknown) => ({
  id: "off-1", version: 1, status: params.status ?? "emitido", lineageId: "lin-1", __meta: params.metadata,
}));
vi.mock("../../services/officialDocumentLifecycleService", () => ({
  createDocument: (...a: unknown[]) => createDocument(a[0] as any, a[1]),
}));

const getGeneratedDocumentByKind = vi.fn();
vi.mock("../../db/procurement", () => ({
  // PROMPT 15.2 — descendência de importação lida do ledger de edições (rascunho não importado aqui).
  draftDescendsFromImport: vi.fn(async () => false),
  getGeneratedDocumentByKind: (...a: unknown[]) => getGeneratedDocumentByKind(...a),
  // R7 / PR-15 (SEM-013) — a emissão congela nº do processo/objeto e a identidade institucional da época.
  getProcess: vi.fn(async () => ({ processNumber: "SINT/0001", object: "Objeto sintético" })),
  // M8 — bloqueio estrutural de preços fictícios na emissão: sem itens aprovados ⇒ nada a bloquear.
  listIntelligentItems: vi.fn(async () => []),
  // M8 (emenda) — trava das fontes de preço dentro da transação de emissão (no mock: sem efeito).
  lockedFictitiousPriceItemCount: vi.fn(async () => 0),
}));
vi.mock("../../services/institutionalIdentityService", () => ({
  snapshotInstitutionalIdentity: vi.fn(async () => ({ snapshot: { organizationName: "Órgão Sintético" }, fingerprint: "fp-sint" })),
}));

const insertOfficialPromotion = vi.fn(async () => undefined);
const getLatestOfficialPromotion = vi.fn(async () => null);
vi.mock("../../db/officialDocumentPromotions", () => ({
  insertOfficialPromotion: (...a: unknown[]) => insertOfficialPromotion(...a),
  getLatestOfficialPromotion: (...a: unknown[]) => getLatestOfficialPromotion(...a),
}));

const checkIdempotency = vi.fn();
const saveIdempotencyResult = vi.fn(async () => undefined);
const failIdempotencyKey = vi.fn(async () => undefined);
vi.mock("../../services/idempotencyService", () => ({
  checkIdempotency: (...a: unknown[]) => checkIdempotency(...a),
  saveIdempotencyResult: (...a: unknown[]) => saveIdempotencyResult(...a),
  failIdempotencyKey: (...a: unknown[]) => failIdempotencyKey(...a),
}));

// R9 / SEM-057 — pré-condições semânticas da emissão: fontes atuais e nenhuma versão emitida anterior (fixture).
vi.mock("../../services/procurementProcessService", () => ({
  getAuthoringSourceState: vi.fn(async () => ({ state: "current", changedSources: [] })),
  getEditalSourceState: vi.fn(async () => ({ state: "current", changedSources: [] })),
}));
vi.mock("../../db/officialDocuments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../db/officialDocuments")>()),
  getLatestEmittedByOrigin: vi.fn(async () => null),
}));
vi.mock("../../db/connection", () => ({
  getDb: vi.fn(async () => ({ transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb(fakeTx) })),
}));

import { promoteOfficialDocument, draftContentHash } from "../../services/documentPromotionService";

const ORG = 88;
const PID = "proc-c4b3a-1";
// Originador = 5; último ator substantivo (ex.: editou/regenerou depois) = 9.
const DRAFT = {
  id: "gdoc-1", kind: "etp", title: "ETP — X", content: "conteúdo do rascunho",
  status: "rascunho", authorUserId: 5, lastSubstantiveActorUserId: 9,
  updatedAt: "2026-08-27T00:00:00.000Z",
};

function base(overrides: Record<string, unknown> = {}) {
  return {
    organizationId: ORG, processId: PID, kind: "etp" as const,
    actorUserId: 7, actorRole: "manager" as const,
    idempotencyKey: "emit-key", correlationId: "corr-1",
    expectedContentHash: draftContentHash(DRAFT.content),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  authority.reset();
  getGeneratedDocumentByKind.mockResolvedValue({ ...DRAFT });
  checkIdempotency.mockResolvedValue({ status: "new" });
});

describe("C.4B.3A + LICIGOV-FAST — rastreabilidade de autoria (sem exigir terceiro servidor na emissão preparatória)", () => {
  it("emitter == originador (author) → emite; a autoria original fica registrada", async () => {
    const res = await promoteOfficialDocument(base({ actorUserId: 5 }));
    expect(res.promoted).toBe(true);
    expect(createDocument.mock.calls[0][0].metadata).toMatchObject({ authorUserId: 5, emitterUserId: 5, lastSubstantiveActorUserId: 9 });
  });

  it("emitter == último ator substantivo (≠ author) → emite (regressão 2167/2026: quem resolveu os trechos conclui a versão)", async () => {
    const res = await promoteOfficialDocument(base({ actorUserId: 9 }));
    expect(res.promoted).toBe(true);
    expect(createDocument.mock.calls[0][0].metadata).toMatchObject({ authorUserId: 5, emitterUserId: 9, lastSubstantiveActorUserId: 9 });
    expect(failIdempotencyKey).not.toHaveBeenCalled();
  });

  it("IA/sistema (id ≤ 0) continua sem emitir, mesmo sendo o último ator", async () => {
    await expect(promoteOfficialDocument(base({ actorUserId: 0 }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(createDocument).not.toHaveBeenCalled();
  });

  it("a regra de APROVAÇÃO institucional (autor ≠ aprovador) permanece intacta para quem aprova", async () => {
    const { assertInstitutionalDecisionRules } = await vi.importActual<typeof import("../../services/documentWorkflowService")>("../../services/documentWorkflowService");
    expect(() => assertInstitutionalDecisionRules({ toState: "approved", actorUserId: 5, authorUserId: 5, reason: null })).toThrow(/Segregação de deveres/);
    expect(() => assertInstitutionalDecisionRules({ toState: "approved", actorUserId: 7, authorUserId: 5, reason: null })).not.toThrow();
  });

  it("terceiro manager (≠ originador e ≠ último ator substantivo) → emite", async () => {
    const res = await promoteOfficialDocument(base({ actorUserId: 7 }));
    expect(res.promoted).toBe(true);
    expect(createDocument).toHaveBeenCalledTimes(1);
    expect(insertOfficialPromotion).toHaveBeenCalledTimes(1);
    // Evidência aditiva: o último ator substantivo vai na metadata da versão oficial.
    expect(createDocument.mock.calls[0][0].metadata.lastSubstantiveActorUserId).toBe(9);
    expect(createDocument.mock.calls[0][0].metadata.authorUserId).toBe(5);
  });

  it("author NULL → PRECONDITION_FAILED (mesmo com último ator substantivo definido)", async () => {
    getGeneratedDocumentByKind.mockResolvedValue({ ...DRAFT, authorUserId: null, lastSubstantiveActorUserId: 9 });
    await expect(promoteOfficialDocument(base({ actorUserId: 7 }))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(createDocument).not.toHaveBeenCalled();
  });

  it("sem último ator substantivo (null) → emite", async () => {
    getGeneratedDocumentByKind.mockResolvedValue({ ...DRAFT, lastSubstantiveActorUserId: null });
    const res = await promoteOfficialDocument(base({ actorUserId: 7 }));
    expect(res.promoted).toBe(true);
  });
});
