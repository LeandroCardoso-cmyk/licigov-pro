/**
 * NEW-006 — RBAC do `contractWorkspaceRouter` (mockado, sem DB).
 *
 * 1. CONGELAMENTO: a matriz exportada (`CONTRACT_WORKSPACE_RBAC_MATRIX`) cobre exatamente as
 *    procedures do router e confere com o builder declarado no código-fonte.
 * 2. COMPORTAMENTO por papel (viewer / operator / manager / admin / owner) sobre o router real, com
 *    tenant e serviços mockados: recusa ⇒ FORBIDDEN, ZERO chamadas a serviço/escrita, e UM log
 *    estruturado `rbac/org_role_denied` com correlationId.
 * 3. `updateContract` dividido: operator edita campos; mudança de status exige manager (antes de
 *    qualquer escrita); status igual ao atual não é mudança.
 *
 * A prova contra MySQL real + router real está em `new006-contract-workspace-rbac-mysql-smoke.test.ts`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "fs";
import { TRPCError } from "@trpc/server";

const h = vi.hoisted(() => ({
  // Caminho de gravação da edição governada da PR-12 (compare-and-set + evento). Chaves extras no mock
  // são inócuas em main (onde a gravação é o upsert `insertContractWorkspace`); com elas a matriz vale
  // igual na árvore integrada sem reescrita.
  cas: vi.fn(async () => true),
  recordProcessEvent: vi.fn(async () => null),
  ORG: 70601,
  draftId: "ctw-new006-minuta",
  roleByUser: new Map<number, string>(),
  contract: {
    id: "ctw-new006", organizationId: 70601, originType: "avulso", originProcess: "", contractNumber: "CT-NEW006",
    contractor: "Fornecedor", object: "Objeto", value: 100, term: "12 meses", status: "vigente", manager: "", inspector: "",
    activeCopilots: [], correlationId: "c", createdBy: 1, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  },
}));

vi.mock("../../services/tenantService", () => ({
  // SECURITY-02 — fonte autoritativa da autoridade institucional: o fixture é um MEMBRO REAL com o mesmo papel do contexto.
  getMembership: vi.fn(async (userId: number, organizationId: number) => { const role = h.roleByUser.get(userId); return role && organizationId === h.ORG ? { id: userId, organizationId, userId, role, invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() } : null; }),
  resolveTenantForUser: vi.fn(async (userId: number) => {
    const role = h.roleByUser.get(userId);
    if (!role) throw new TRPCError({ code: "FORBIDDEN", message: "sem membership" });
    return {
      organizationId: h.ORG,
      membership: { id: userId, organizationId: h.ORG, userId, role, invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() },
    };
  }),
}));

vi.mock("../../services/contractService", () => {
  class ManualContractConflictError extends Error { constructor(public readonly existingId: string) { super("conflito"); } }
  return {
    ManualContractConflictError,
    createFromProcurement: vi.fn(async () => h.contract),
    createFromDirectProcurement: vi.fn(async () => h.contract),
    importExternalContract: vi.fn(async () => ({ workspace: h.contract, confidence: 1, reconstructed: {}, assisted: true, disclaimer: "" })),
    createManualContract: vi.fn(async () => h.contract),
    registerInForceLegacyContract: vi.fn(async () => ({ workspace: h.contract, created: true, provenance: "DECLARADO" })),
    generateContractDocument: vi.fn(async () => ({ document: null, officialDocumentId: "od", recommendation: {} })),
    createAddendum: vi.fn(async () => ({ addendum: null, requiresLegalOpinion: false })),
    formalizeAddendum: vi.fn(async () => ({ addendum: null, expiration: null, replayed: false })),
    createApostille: vi.fn(async () => null),
    registerOccurrence: vi.fn(async () => null),
    requestContractLegalOpinion: vi.fn(async () => ({ requestId: "req-1" })),
    getContractLegalOpinion: vi.fn(async () => ({ response: null, documents: [] })),
    listAddendumLegalOpinions: vi.fn(async () => []),
  };
});

// CONTRACTUAL-CLOSURE-01 — adoção da minuta composta: mockada (aqui só importa o piso de papel).
vi.mock("../../services/contractComposedTermService", () => ({
  adoptComposedAddendumTerm: vi.fn(async () => ({ termDocument: { id: "od", version: 2, lineageId: "l" }, generationManifestId: "m1", issuanceManifestId: "m2", replayed: false, resumed: false })),
  // CONTRACTUAL-READINESS-01 — leitura da minuta composta / versão vigente do termo (sem efeitos).
  getAddendumComposedTerm: vi.fn(async () => ({ addendum: { id: "adt-1", sequence: 1, status: "minuta" }, formalized: false, draft: null, review: null, currentTerm: null })),
  // INTEGRATION-FINAL-02 — adoção da minuta do CONTRATO / do termo de extinção (manager) e a leitura de ambos.
  adoptComposedContractTerm: vi.fn(async () => ({ termDocument: { id: "od", version: 2, lineageId: "l" }, generationManifestId: "m1", issuanceManifestId: "m2", replayed: false, resumed: false })),
  adoptComposedExtinctionTerm: vi.fn(async () => ({ termDocument: { id: "od", version: 2, lineageId: "l" }, generationManifestId: "m1", issuanceManifestId: "m2", replayed: false, resumed: false })),
  getContractComposedTerm: vi.fn(async () => ({ addendum: { id: "c-1", sequence: 0, status: "minuta" }, formalized: false, draft: null, review: null, currentTerm: null })),
  // ADOPTION-FAST-01 — adoção da minuta do APOSTILAMENTO (manager) e a leitura.
  adoptComposedApostilleTerm: vi.fn(async () => ({ termDocument: { id: "od", version: 2, lineageId: "l" }, generationManifestId: "m1", issuanceManifestId: "m2", replayed: false, resumed: false })),
  getApostilleComposedTerm: vi.fn(async () => ({ addendum: { id: "apo-1", sequence: 1, status: "reajuste" }, formalized: false, draft: null, review: null, currentTerm: null })),
}));

// CONTRACTUAL-READINESS-01 (complemento) — estado dos campos do termo: mockado (aqui só importa o piso de papel).
vi.mock("../../services/contractInstrumentFieldsService", () => ({
  getInstrumentFieldsState: vi.fn(async () => ({ status: "UNAVAILABLE", instrument: { kind: "aditivo", id: "adt-1", sequence: 1, status: "minuta", contractId: "c", contractNumber: "1/2026" }, reason: "sintético" })),
}));

// LG-OVERNIGHT-C3-FAST-DOMAINS-01 — dados da minuta/extinção já registrados: mockado (aqui só importa o piso de papel).
vi.mock("../../services/registeredFactsService", () => ({
  getContractFieldsState: vi.fn(async () => ({ status: "UNAVAILABLE", kind: "contrato", reason: "mock" })),
}));

// PROMPT 16 — registro de parecer externo do aditivo: mockado (aqui só importa o piso de papel).
vi.mock("../../services/externalLegalOpinionService", () => ({
  recordAddendumExternalLegalOpinion: vi.fn(async () => ({ decision: null, replayed: false })),
  getAddendumExternalLegalOpinion: vi.fn(async () => ({ current: null, history: [], currentRevision: 0, termVersion: null })),
  getAddendumExternalLegalOpinionDownload: vi.fn(async () => ({ url: "mem://x", fileName: "x.pdf", sha256: "0".repeat(64) })),
  recordContractExternalLegalOpinion: vi.fn(async () => ({ decision: null, replayed: false })),
  getContractExternalLegalOpinionDownload: vi.fn(async () => ({ url: "mem://x", fileName: "x.pdf", sha256: "0".repeat(64) })),
}));

// CONTRACTUAL-OPERATIONAL-FINAL-01 — ciclo de vida governado: mockado (aqui só importa o piso de papel).
vi.mock("../../services/contractLifecycleService", () => ({
  getContractLifecycleState: vi.fn(async () => ({ contractId: "c", status: "minuta" })),
  activateContract: vi.fn(async () => ({ activation: null, replayed: false })),
  registerContractPublication: vi.fn(async () => ({ publication: null, replayed: false })),
  extinguishContract: vi.fn(async () => ({ extinction: null, replayed: false })),
  formalizeApostille: vi.fn(async () => ({ formalization: null, replayed: false })),
}));

// SW-C1 / SEM-062 — `proposeInheritance` (leitura) delega a este serviço; mockado: aqui só importa o piso de papel.
vi.mock("../../services/contractInheritanceService", () => ({
  proposeContractInheritance: vi.fn(async () => ({ kind: "no_canonical_evidence", sourceType: "processo_licitatorio", sourceId: "p-1", reason: "PROCUREMENT_NO_AWARD_RECORD", message: "m", candidates: [] })),
  resolveSelectedDirectProposal: vi.fn(),
}));

vi.mock("../../db/contractWorkspace", () => ({
  getContractWorkspace: vi.fn(async (id: string, orgId: number) => {
    if (orgId !== h.ORG) return null;
    if (id === h.contract.id) return { ...h.contract };
    if (id === h.draftId) return { ...h.contract, id: h.draftId, status: "minuta" };
    return null;
  }),
  insertContractWorkspace: vi.fn(async (ws: unknown) => ws),
  compareAndSetContractWorkspace: h.cas,
  listContractWorkspaces: vi.fn(async () => []),
  listImportedContractWorkspaces: vi.fn(async () => []),
  listContractWsDocuments: vi.fn(async () => []),
  listContractAddenda: vi.fn(async () => []),
  listContractApostilles: vi.fn(async () => []),
  listContractOccurrences: vi.fn(async () => []),
}));

vi.mock("../../db/procurement", () => ({ listProcessTimeline: vi.fn(async () => []), recordProcessEvent: h.recordProcessEvent }));

vi.mock("../../services/idempotencyService", () => ({
  checkIdempotency: vi.fn(async () => ({ status: "new" })),
  saveIdempotencyResult: vi.fn(async () => undefined),
  failIdempotencyKey: vi.fn(async () => undefined),
}));

import { contractWorkspaceRouter } from "../../routers/contractWorkspaceRouter";
import { CONTRACT_WORKSPACE_RBAC_MATRIX, type ContractWorkspaceProcedureName } from "../../routers/contractWorkspaceRbac";
import * as contractService from "../../services/contractService";
import * as externalLegal from "../../services/externalLegalOpinionService";
import * as composedTerm from "../../services/contractComposedTermService";
import * as lifecycle from "../../services/contractLifecycleService";
import * as contractDb from "../../db/contractWorkspace";
import * as idem from "../../services/idempotencyService";

const ROLES = ["viewer", "operator", "manager", "admin", "owner"] as const;
type Role = (typeof ROLES)[number];
const RANK: Record<Role, number> = { viewer: 1, operator: 2, manager: 3, admin: 4, owner: 5 };
const USER_BY_ROLE: Record<Role, number> = { viewer: 11, operator: 12, manager: 13, admin: 14, owner: 15 };
for (const r of ROLES) h.roleByUser.set(USER_BY_ROLE[r], r);

const CID = h.contract.id; // vigente
const DRAFT = h.draftId; // minuta
// Revisão carregada pelo cliente. Inócua em main (zod descarta a chave); obrigatória no CAS da PR-12 —
// incluída desde já para a matriz valer sem reescrita na integração.
const REV = h.contract.updatedAt;
/** Entrada VÁLIDA (zod) de cada procedure — a recusa tem de vir do RBAC, nunca da validação. */
const VALID_INPUT: Record<ContractWorkspaceProcedureName, unknown> = {
  createFromProcurement: { processId: "p-1", contractNumber: "CT-1" },
  createFromDirectProcurement: { directWorkspaceId: "d-1", contractNumber: "CT-2" },
  createManual: { idempotencyKey: "k-1", contractNumber: "CT-3" },
  importExternalContract: { source: "pdf", rawText: "CONTRATO Nº 9/2026 — objeto: teste" },
  registerInForceContract: { idempotencyKey: "k-legado", contractNumber: "CT-4", contractor: "Fornecedor", object: "Objeto", term: "12 meses" },
  loadContract: { contractId: CID },
  listContracts: undefined,
  listImported: undefined,
  updateContract: { contractId: DRAFT, contractor: "Novo Fornecedor", expectedUpdatedAt: REV },
  generateDocuments: { contractId: CID, kind: "contrato" },
  createAddendum: { contractId: CID, addendumType: "prazo", justification: "prorrogação", idempotencyKey: "new006-cmd-add" },
  addendumComposedTerm: { contractId: CID, addendumId: "adt-1" },
  instrumentFieldsState: { contractId: CID, addendumId: "adt-1" },
  contractFieldsState: { contractId: CID, kind: "contrato" },
  templateComposition: { contractId: CID },
  adoptComposedAddendumTerm: { contractId: CID, addendumId: "adt-1", generatedDocumentId: "gd-1", contentHash: "a".repeat(64), idempotencyKey: "new006-cmd-adopt" },
  contractComposedTerm: { contractId: CID, kind: "contrato" },
  adoptComposedContractTerm: { contractId: CID, generatedDocumentId: "gd-1", contentHash: "a".repeat(64), idempotencyKey: "new006-cmd-adopt-c" },
  adoptComposedExtinctionTerm: { contractId: CID, generatedDocumentId: "gd-1", contentHash: "a".repeat(64), idempotencyKey: "new006-cmd-adopt-x" },
  apostilleComposedTerm: { contractId: CID, apostilleId: "apo-1" },
  adoptComposedApostilleTerm: { contractId: CID, apostilleId: "apo-1", generatedDocumentId: "gd-1", contentHash: "a".repeat(64), idempotencyKey: "new006-cmd-adopt-a" },
  formalizeAddendum: { contractId: CID, addendumId: "adt-1", signedOn: "2026-11-20", formalizationReference: "Termo assinado", idempotencyKey: "new006-cmd-form" },
  createApostille: { contractId: CID, kind: "reajuste", idempotencyKey: "new006-cmd-apo" },
  registerOccurrence: { contractId: CID, description: "atraso na entrega" },
  requestLegalOpinion: { contractId: CID },
  getLegalOpinion: { requestId: "req-1" },
  listAddendumLegalOpinions: { contractId: CID, addendumId: "adt-1" },
  recordAddendumExternalLegalOpinion: { contractId: CID, addendumId: "adt-1", outcome: "parecer_externo_referenciado", reference: "Parecer nº 1/2026", authorName: "Procuradoria", actDate: "2026-11-20", expectedRevision: 0, idempotencyKey: "new006-ext-01" },
  getAddendumExternalLegalOpinion: { contractId: CID, addendumId: "adt-1" },
  getAddendumExternalLegalOpinionDownload: { contractId: CID, addendumId: "adt-1", decisionId: "idc_1" },
  proposeInheritance: { sourceType: "processo_licitatorio", sourceId: "p-1" },
  contractLifecycleState: { contractId: CID },
  recordContractExternalLegalOpinion: { contractId: CID, outcome: "parecer_externo_referenciado", reference: "Parecer nº 2/2026", authorName: "Procuradoria", actDate: "2026-11-20", expectedRevision: 0, idempotencyKey: "new006-cext-01" },
  getContractExternalLegalOpinionDownload: { contractId: CID, decisionId: "idc_1" },
  activateContract: { contractId: CID, mode: "interno", authorityName: "Autoridade sintética", authorityRole: "Cargo sintético", signature: { signedOn: "2026-11-20", signedInstrumentReference: "Contrato assinado nº 1", signatories: [] }, idempotencyKey: "new006-act-01" },
  registerContractPublication: { contractId: CID, authorityName: "Autoridade sintética", authorityRole: "Cargo", publication: { kind: "pncp", reference: "PNCP 0001", publishedOn: "2026-11-21" }, expectedRevision: 0, idempotencyKey: "new006-pub-01" },
  extinguishContract: { contractId: CID, extinction: { hypothesis: "termino_vigencia", effectiveOn: "2026-11-20", reason: "Término sintético do prazo", authorityName: "Autoridade", authorityRole: "Cargo", references: { completionReference: "Termo nº 1" } }, idempotencyKey: "new006-ext-02" },
  formalizeApostille: { contractId: CID, apostilleId: "apo-1", signedOn: "2026-11-20", actReference: "Apostila nº 1", authorityName: "Autoridade", authorityRole: "Cargo", termPin: { documentId: "od", version: 1, contentHash: "a".repeat(64) }, idempotencyKey: "new006-apf-01" },
};

/** Todo efeito (serviço/escrita) que uma procedure pode disparar — tem de ficar em ZERO numa recusa. */
const EFFECT_MOCKS = () => [
  contractService.createFromProcurement, contractService.createFromDirectProcurement, contractService.importExternalContract,
  contractService.createManualContract, contractService.registerInForceLegacyContract, contractService.generateContractDocument, contractService.createAddendum, contractService.formalizeAddendum,
  contractService.createApostille, contractService.registerOccurrence, contractService.requestContractLegalOpinion,
  externalLegal.recordAddendumExternalLegalOpinion, composedTerm.adoptComposedAddendumTerm, composedTerm.adoptComposedContractTerm, composedTerm.adoptComposedExtinctionTerm, composedTerm.adoptComposedApostilleTerm, externalLegal.recordContractExternalLegalOpinion,
  lifecycle.activateContract, lifecycle.registerContractPublication, lifecycle.extinguishContract, lifecycle.formalizeApostille,
  contractDb.insertContractWorkspace, idem.checkIdempotency, idem.saveIdempotencyResult, idem.failIdempotencyKey,
  h.cas, h.recordProcessEvent,
].map(f => vi.mocked(f));

/** Gravações do contrato pela edição: upsert (main) + compare-and-set (PR-12). */
const contractWrites = () => vi.mocked(contractDb.insertContractWorkspace).mock.calls.length + h.cas.mock.calls.length;

function caller(role: Role, correlationId = `corr-new006-${role}`) {
  const userId = USER_BY_ROLE[role];
  return contractWorkspaceRouter.createCaller({
    user: { id: userId, role: "user", name: `U${userId}`, email: `u${userId}@teste.local` },
    req: { headers: {} }, res: {}, correlationId, requestId: "r", organizationId: null, orgMembership: null,
  } as unknown as Parameters<typeof contractWorkspaceRouter.createCaller>[0]);
}

function call(role: Role, name: ContractWorkspaceProcedureName, input: unknown = VALID_INPUT[name], corr?: string): Promise<unknown> {
  const c = caller(role, corr) as unknown as Record<string, (i: unknown) => Promise<unknown>>;
  return c[name](input);
}

function allowed(role: Role, name: ContractWorkspaceProcedureName): boolean {
  const min = CONTRACT_WORKSPACE_RBAC_MATRIX[name].minRole;
  return min === null || RANK[role] >= RANK[min];
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.clearAllMocks();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());

function denialLogs(): Array<Record<string, unknown>> {
  return warn.mock.calls
    .map(args => { try { return JSON.parse(String(args[0])) as Record<string, unknown>; } catch { return null; } })
    .filter((e): e is Record<string, unknown> => !!e && e.service === "rbac" && e.operation === "org_role_denied");
}

// ─── 1. Congelamento ───────────────────────────────────────────────────────────

describe("NEW-006 — matriz RBAC congelada do contractWorkspaceRouter", () => {
  const src = fs.readFileSync("server/routers/contractWorkspaceRouter.ts", "utf-8");
  const procedures = Object.keys(contractWorkspaceRouter._def.procedures).sort();

  it("a matriz cobre EXATAMENTE as procedures do router (nova procedure ⇒ atualizar a matriz deliberadamente)", () => {
    expect(Object.keys(CONTRACT_WORKSPACE_RBAC_MATRIX).sort()).toEqual(procedures);
    expect(procedures).toHaveLength(38); // LG-OVERNIGHT-C3-FAST-DOMAINS-01 — + contractFieldsState (leitura); ADOPTION-FAST-01 — + apostilleComposedTerm (leitura) e adoptComposedApostilleTerm (manager);  HOM-MODEL-JOURNEY-01 — + templateComposition (leitura); CONTRACTUAL-OPERATIONAL-FINAL-01 — + estado do ciclo de vida, controle jurídico da minuta (registro e download), ativação, divulgação, extinção e formalização do apostilamento; CONTRACTUAL-READINESS-01 — + addendumComposedTerm e instrumentFieldsState (leituras); CONTRACTUAL-CLOSURE-01 — + adoptComposedAddendumTerm (manager); INTEGRATION-FINAL-02 — + contractComposedTerm (leitura), adoptComposedContractTerm e adoptComposedExtinctionTerm (manager); PROMPT 08 / D-2 — + formalizeAddendum (manager, membership real); PROMPT 09 — + listAddendumLegalOpinions (leitura); PROMPT 16 — + registro/leitura/download do parecer externo do aditivo
  });

  it("o builder declarado no código-fonte confere com a matriz, procedure a procedure", () => {
    for (const [name, entry] of Object.entries(CONTRACT_WORKSPACE_RBAC_MATRIX)) {
      // SECURITY-02 — ato institucional (sem condição) usa institutionalProcedure (piso + membership REAL).
      const builder = entry.requiresRealMembership && !entry.conditionalMinRole ? "institutionalProcedure" : "orgRoleProcedure";
      const expected = entry.minRole === null ? "tenantProcedure\\b" : `${builder}\\("${entry.minRole}"\\)`;
      expect(new RegExp(`\\n  ${name}: ${expected}`).test(src), `${name} deveria usar ${expected}`).toBe(true);
    }
    // Nenhuma mutation ficou em tenantProcedure.
    const tenantDecls = [...src.matchAll(/\n  (\w+): tenantProcedure\b/g)].map(m => m[1]).sort();
    expect(tenantDecls).toEqual(["addendumComposedTerm", "apostilleComposedTerm", "contractComposedTerm", "contractFieldsState", "contractLifecycleState", "getAddendumExternalLegalOpinion", "getAddendumExternalLegalOpinionDownload", "getContractExternalLegalOpinionDownload", "getLegalOpinion", "instrumentFieldsState", "listAddendumLegalOpinions", "listContracts", "listImported", "loadContract", "proposeInheritance", "templateComposition"]);
  });

  it("todas as mutations exigem pelo menos operator; as leituras seguem tenantProcedure", () => {
    for (const name of procedures as ContractWorkspaceProcedureName[]) {
      const type = (contractWorkspaceRouter._def.procedures as Record<string, { _def: { type: string } }>)[name]._def.type;
      const entry = CONTRACT_WORKSPACE_RBAC_MATRIX[name];
      if (type === "mutation") expect(entry.minRole, name).not.toBeNull();
      else { expect(entry.minRole, name).toBeNull(); expect(entry.classes).toEqual(["READ"]); }
    }
  });

  it("instrumentos que mudam o status do contrato (aditivo/apostilamento) têm piso manager; updateContract divide por status", () => {
    expect(CONTRACT_WORKSPACE_RBAC_MATRIX.createAddendum.minRole).toBe("manager");
    expect(CONTRACT_WORKSPACE_RBAC_MATRIX.createApostille.minRole).toBe("manager");
    // LICIGOV-FAST: contrato vigente legado nasce vigente ⇒ mesmo piso técnico.
    expect(CONTRACT_WORKSPACE_RBAC_MATRIX.registerInForceContract.minRole).toBe("manager");
    expect(CONTRACT_WORKSPACE_RBAC_MATRIX.updateContract.minRole).toBe("operator");
    expect(CONTRACT_WORKSPACE_RBAC_MATRIX.updateContract.conditionalMinRole.minRole).toBe("manager");
    expect(src).toMatch(/assertOrgRoleAtLeast\(ctx, "manager", "contractWorkspace\.updateContract#status"\)/);
  });

  it("o piso manager é declarado como PISO TÉCNICO (competência legal fora do escopo: PR-07/PR-18/PR-20)", () => {
    const matrixSrc = fs.readFileSync("server/routers/contractWorkspaceRbac.ts", "utf-8");
    expect(matrixSrc).toMatch(/PISO T[ÉE]CNICO/);
    expect(matrixSrc).toMatch(/PR-07 \/ PR-18 \/ PR-20/);
    expect(src).toMatch(/PR-07\/PR-18\/PR-20/);
  });
});

// ─── 2. Comportamento por papel ──────────────────────────────────────────────────

describe("NEW-006 — comportamento por papel (router real, serviços mockados)", () => {
  const names = Object.keys(CONTRACT_WORKSPACE_RBAC_MATRIX) as ContractWorkspaceProcedureName[];

  for (const role of ROLES) {
    for (const name of names) {
      if (allowed(role, name)) {
        it(`${role} → ${name}: permitido`, async () => {
          await expect(call(role, name)).resolves.toBeDefined();
          expect(denialLogs()).toHaveLength(0);
        });
      } else {
        it(`${role} → ${name}: FORBIDDEN, zero efeitos, log de recusa com correlationId`, async () => {
          const corr = `corr-deny-${role}-${name}`;
          await expect(call(role, name, VALID_INPUT[name], corr)).rejects.toMatchObject({ code: "FORBIDDEN" });
          for (const m of EFFECT_MOCKS()) expect(m).not.toHaveBeenCalled();
          // A recusa acontece ANTES do lookup do contrato (nem existência é consultada).
          expect(vi.mocked(contractDb.getContractWorkspace)).not.toHaveBeenCalled();
          const logs = denialLogs();
          expect(logs).toHaveLength(1);
          expect(logs[0]).toMatchObject({
            level: "warn", procedure: name, requiredRole: CONTRACT_WORKSPACE_RBAC_MATRIX[name].minRole,
            userRole: role, userId: USER_BY_ROLE[role], organizationId: h.ORG, correlationId: corr,
          });
        });
      }
    }
  }

  it("viewer é recusado em TODAS as 22 mutations e aceito nas 14 leituras", () => {
    const denied = names.filter(n => !allowed("viewer", n));
    expect(denied.sort()).toEqual([
      "activateContract", "adoptComposedAddendumTerm", "adoptComposedApostilleTerm", "adoptComposedContractTerm", "adoptComposedExtinctionTerm", "createAddendum", "createApostille", "createFromDirectProcurement", "createFromProcurement", "createManual",
      "extinguishContract", "formalizeAddendum", "formalizeApostille", "generateDocuments", "importExternalContract", "recordAddendumExternalLegalOpinion",
      "recordContractExternalLegalOpinion", "registerContractPublication", "registerInForceContract", "registerOccurrence", "requestLegalOpinion", "updateContract",
    ]);
  });

  it("operator é recusado exatamente nos atos institucionais (aditivo, apostilamento, ativação, divulgação, extinção, legado)", () => {
    expect(names.filter(n => !allowed("operator", n)).sort()).toEqual(["activateContract", "adoptComposedAddendumTerm", "adoptComposedApostilleTerm", "adoptComposedContractTerm", "adoptComposedExtinctionTerm", "createAddendum", "createApostille", "extinguishContract", "formalizeAddendum", "formalizeApostille", "registerContractPublication", "registerInForceContract"]);
  });
});

// ─── 3. updateContract dividido ──────────────────────────────────────────────────

describe("NEW-006 — updateContract: campos = operator; mudança de status = manager", () => {
  it("operator edita campos (sem status) e grava", async () => {
    await expect(call("operator", "updateContract", { contractId: DRAFT, contractor: "X", expectedUpdatedAt: REV })).resolves.toMatchObject({ workspace: { contractor: "X" } });
    expect(contractWrites()).toBe(1);
  });

  it("operator enviando o MESMO status atual (minuta) não é mudança de status ⇒ permitido", async () => {
    await expect(call("operator", "updateContract", { contractId: DRAFT, contractor: "Y", status: "minuta", expectedUpdatedAt: REV })).resolves.toBeDefined();
    expect(contractWrites()).toBe(1);
  });

  // CONTRACTUAL-OPERATIONAL-FINAL-01 (CA-COF11) — encerrado/rescindido não passam pelo editor genérico (ação governada "Registrar extinção").
  for (const to of ["encerrado", "rescindido"] as const) {
    for (const role of ["operator", "manager", "owner"] as const) {
      it(`${role} mudando status vigente → ${to} pelo editor genérico ⇒ FORBIDDEN (extinção governada), nada gravado`, async () => {
        await expect(call(role, "updateContract", { contractId: CID, status: to, expectedUpdatedAt: REV }))
          .rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("CONTRACT_EXTINCTION_REQUIRES_GOVERNED_ACTION") });
        expect(contractWrites()).toBe(0);
      });
    }
  }

  for (const to of ["arquivado"] as const) {
    it(`operator mudando status vigente → ${to} ⇒ FORBIDDEN, nada gravado, log de recusa`, async () => {
      await expect(call("operator", "updateContract", { contractId: CID, status: to, expectedUpdatedAt: REV }, "corr-op-status"))
        .rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(contractWrites()).toBe(0);
      const logs = denialLogs();
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({ procedure: "contractWorkspace.updateContract#status", requiredRole: "manager", userRole: "operator", correlationId: "corr-op-status" });
    });
  }

  it("manager muda status vigente → arquivado (transição válida que segue no editor) e grava", async () => {
    await expect(call("manager", "updateContract", { contractId: CID, status: "arquivado", expectedUpdatedAt: REV })).resolves.toMatchObject({ workspace: { status: "arquivado" } });
    expect(contractWrites()).toBe(1);
  });

  it("manager com transição INVÁLIDA continua BAD_REQUEST da máquina de estados (RBAC não mascara a regra)", async () => {
    await expect(call("manager", "updateContract", { contractId: CID, status: "minuta", expectedUpdatedAt: REV })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(contractWrites()).toBe(0);
  });

  it("contrato de outra organização ⇒ NOT_FOUND (inalterado), mesmo para operator pedindo mudança de status", async () => {
    await expect(call("operator", "updateContract", { contractId: "ctw-outra-org", status: "rescindido", expectedUpdatedAt: REV })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(call("manager", "createAddendum", { contractId: "ctw-outra-org", addendumType: "prazo", justification: "j", idempotencyKey: "new006-cmd-xorg" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(contractWrites()).toBe(0);
    expect(vi.mocked(contractService.createAddendum)).not.toHaveBeenCalled();
  });
});
