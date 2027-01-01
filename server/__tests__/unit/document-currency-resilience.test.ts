import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ hashes: vi.fn(), emitted: vi.fn() }));
vi.mock("../../db/draftRevisions", () => ({
  getDraftById: vi.fn(async () => ({ id: "d1", processId: "p1", content: "Minuta", authorUserId: null })),
  listDraftEditHashes: db.hashes, listDraftEditsWithContent: vi.fn(async () => []),
}));
vi.mock("../../db/officialDocuments", () => ({ getLatestEmittedByOrigin: db.emitted }));
vi.mock("../../db/procurement", async (original) => ({
  ...(await original<typeof import("../../db/procurement")>()),
  getProcess: vi.fn(async () => ({ object: "Objeto" })),
  getGeneratedDocumentByKind: vi.fn(async () => ({ id: "d1", content: "Minuta", sources: [], updatedAt: null })),
}));
import { getDocumentCurrency } from "../../services/documentCurrencyService";

const read = () => getDocumentCurrency(null, { organizationId: 910090, processId: "p1", correlationId: "t", kind: "pesquisa_precos" });

describe("atualidade da minuta: falha de leitura auxiliar", () => {
  beforeEach(() => { db.hashes.mockReset().mockResolvedValue([]); db.emitted.mockReset().mockResolvedValue(null); });

  it.each([["histórico", db.hashes], ["documento emitido", db.emitted]])("%s indisponível não derruba a exportação nem vira atual", async (_n, port) => {
    port.mockRejectedValue(new Error("indisponível"));
    expect(await read()).toMatchObject({ state: "NOT_VERIFIABLE", reason: expect.stringContaining("Não foi possível conferir") });
  });
  it("conteúdo igual ao emitido continua reconhecido", async () => {
    db.emitted.mockResolvedValue({ content: "Minuta" });
    expect((await read()).state).toBe("ISSUED");
  });
});
