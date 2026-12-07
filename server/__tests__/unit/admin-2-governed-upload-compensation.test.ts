/**
 * ADMIN-2 — correções da auditoria independente no upload GOVERNADO (sem banco: camada de dados e storage simulados).
 *
 *  - P1: a compensação do storage só roda quando a TRANSAÇÃO do registro falha; uma falha DEPOIS do commit (releitura) nunca
 *    apaga o objeto de um registro já gravado.
 *  - replay exige o MESMO pedido: mesma chave com metadados diferentes (nome, validade, descrição) ⇒ IDEMPOTENCY_KEY_REUSED.
 *  - o segmento do nome na chave de storage é limitado (a chave cabe em `file_key varchar(255)`; o nome completo fica no registro).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const storage = vi.hoisted(() => ({
  assertStorageUsable: vi.fn(),
  storagePut: vi.fn(async () => undefined),
  storageDelete: vi.fn(async () => undefined),
  storageObjectStatus: vi.fn(async () => "present"),
  storageSignedUrl: vi.fn(async () => ({ url: "https://assinada.invalid/x" })),
}));
const files = vi.hoisted(() => ({
  findCommercialFileByIdempotencyKey: vi.fn(),
  resolveFileOwner: vi.fn(async () => ({ clientId: 7 })),
  insertCommercialFileRecord: vi.fn(),
  getCommercialFile: vi.fn(),
}));
const docs = vi.hoisted(() => ({
  findCompanyDocumentByUploadKey: vi.fn(),
  insertCompanyDocumentVersion: vi.fn(),
  getCompanyDocument: vi.fn(),
}));

vi.mock("../../storage", () => storage);
vi.mock("../../db/commercialRecords", async (orig) => ({ ...(await orig<typeof import("../../db/commercialRecords")>()), ...files }));
vi.mock("../../db/companyDocumentsGoverned", async (orig) => ({ ...(await orig<typeof import("../../db/companyDocumentsGoverned")>()), ...docs }));

import { storageKeyName, STORAGE_KEY_NAME_MAX, uploadCommercialFile, uploadCompanyDocument } from "../../services/governedUploadService";
import { sha256Hex } from "../../domain/commercialRecords";
import { CommercialRecordError } from "../../db/commercialRecords";
import { thrownInsideTransactionBody, txBody } from "../../db/controlCenterShared";

const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n% sintetico\n"), Buffer.alloc(128, 0x20)]);
const actor = { actorUserId: 501, correlationId: "corr-unit-a2" };
const fileInput = (over: Record<string, unknown> = {}) => ({
  ...actor, entityType: "commercial_contract" as const, entityId: 11, fileName: "contrato.pdf", mimeType: "application/pdf",
  fileBase64: PDF.toString("base64"), idempotencyKey: "cfu-unit-1", ...over,
});
const docInput = (over: Record<string, unknown> = {}) => ({
  ...actor, type: "certidao_federal" as const, name: "CND federal", description: null, validUntil: "2027-06-30",
  fileName: "cnd.pdf", mimeType: "application/pdf", fileBase64: PDF.toString("base64"), idempotencyKey: "cdu-unit-1", ...over,
});
const fileRow = (over: Record<string, unknown> = {}) => ({
  id: 42, entityType: "commercial_contract", entityId: 11, clientId: 7, fileKey: "commercial/7/commercial_contract/11/1_abcd_contrato.pdf",
  fileName: "contrato.pdf", mimeType: "application/pdf", fileSize: PDF.length, fileSha256: sha256Hex(PDF), uploadedByUserId: 501,
  idempotencyKey: "cfu-unit-1", archivedAt: null, archivedByUserId: null, archiveReason: null, correlationId: "c", createdAt: "2026-12-07 00:00:00.000",
  ...over,
});
const docRow = (over: Record<string, unknown> = {}) => ({
  id: 9, type: "certidao_federal", name: "CND federal", description: null, fileUrl: "k", fileKey: "company-documents/certidao_federal/1_abcd_cnd.pdf",
  fileName: "cnd.pdf", fileSize: PDF.length, mimeType: "application/pdf", expiresAt: null, status: "valid", version: 1, previousVersionId: null,
  createdAt: new Date(), updatedAt: new Date(), uploadedBy: 501, fileSha256: sha256Hex(PDF), validUntil: "2027-06-30", versionKey: "certidao_federal:1",
  uploadIdempotencyKey: "cdu-unit-1", archivedAt: null, archivedByUserId: null, archiveReason: null, correlationId: "c", ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  files.findCommercialFileByIdempotencyKey.mockResolvedValue(null);
  docs.findCompanyDocumentByUploadKey.mockResolvedValue(null);
});

describe("P1 — compensação restrita à falha da transação", () => {
  it("arquivo comercial: falha da RELEITURA após o commit não apaga o objeto", async () => {
    files.insertCommercialFileRecord.mockResolvedValue(42);
    files.getCommercialFile.mockRejectedValue(new Error("conexão perdida"));
    await expect(uploadCommercialFile(fileInput())).rejects.toThrow("conexão perdida");
    expect(storage.storagePut).toHaveBeenCalledTimes(1);
    expect(storage.storageDelete).not.toHaveBeenCalled();
  });

  it("arquivo comercial: recusa PLANEJADA dentro da transação compensa (objeto removido) e propaga o erro", async () => {
    files.insertCommercialFileRecord.mockRejectedValue(new CommercialRecordError("NOT_FOUND", "registro de destino inexistente"));
    await expect(uploadCommercialFile(fileInput())).rejects.toThrow("registro de destino inexistente");
    expect(storage.storageDelete).toHaveBeenCalledTimes(1);
    expect(storage.storageDelete).toHaveBeenCalledWith(storage.storagePut.mock.calls[0][0]);
    expect(files.getCommercialFile).not.toHaveBeenCalled();
  });

  it("ADMIN-6 / P2-5 — arquivo comercial: erro do CORPO da transação (marcado por txBody, ex.: auditoria recusada) ⇒ rollback certo ⇒ compensa", async () => {
    const inBody = await txBody(async () => { throw new Error("Data too long for column 'ipAddress'"); }).catch((e: unknown) => e);
    expect(thrownInsideTransactionBody(inBody)).toBe(true);
    expect(thrownInsideTransactionBody(new Error("fora do corpo"))).toBe(false);
    files.insertCommercialFileRecord.mockRejectedValue(inBody);
    await expect(uploadCommercialFile(fileInput())).rejects.toThrow("Data too long");
    expect(storage.storageDelete).toHaveBeenCalledTimes(1);
  });

  it("ADMIN-6 / P2-5 — arquivo comercial: falha AMBÍGUA (ex.: conexão perdida no COMMIT) preserva o objeto e propaga o erro", async () => {
    files.insertCommercialFileRecord.mockRejectedValue(new Error("Connection lost: The server closed the connection."));
    await expect(uploadCommercialFile(fileInput())).rejects.toThrow("Connection lost");
    expect(storage.storagePut).toHaveBeenCalledTimes(1);
    expect(storage.storageDelete).not.toHaveBeenCalled(); // pode estar referenciado por um registro efetivado
  });

  it("documento da empresa: falha da releitura após o commit não apaga; falha ambígua preserva; recusa planejada compensa", async () => {
    docs.insertCompanyDocumentVersion.mockResolvedValue(9);
    docs.getCompanyDocument.mockRejectedValue(new Error("conexão perdida"));
    await expect(uploadCompanyDocument(docInput())).rejects.toThrow("conexão perdida");
    expect(storage.storageDelete).not.toHaveBeenCalled();

    docs.insertCompanyDocumentVersion.mockRejectedValue(new Error("falha ambígua"));
    await expect(uploadCompanyDocument(docInput({ idempotencyKey: "cdu-unit-2" }))).rejects.toThrow("falha ambígua");
    expect(storage.storageDelete).not.toHaveBeenCalled(); // ADMIN-6: erro genérico ⇒ commit ambíguo ⇒ preserva

    docs.insertCompanyDocumentVersion.mockRejectedValue(new CommercialRecordError("INVALID_TRANSITION", "recusa planejada"));
    await expect(uploadCompanyDocument(docInput({ idempotencyKey: "cdu-unit-3" }))).rejects.toThrow("recusa planejada");
    expect(storage.storageDelete).toHaveBeenCalledTimes(1);
  });

  it("caminho feliz: registro relido e devolvido sem chave interna", async () => {
    files.insertCommercialFileRecord.mockResolvedValue(42);
    files.getCommercialFile.mockResolvedValue(fileRow());
    const r = await uploadCommercialFile(fileInput());
    expect(r.replayed).toBe(false);
    expect(r.file).toMatchObject({ id: 42, fileSha256: sha256Hex(PDF) });
    expect(r.file).not.toHaveProperty("fileKey");
    expect(storage.storageDelete).not.toHaveBeenCalled();
  });
});

describe("replay exige o mesmo pedido (conteúdo E metadados)", () => {
  it("arquivo comercial: mesma chave + mesmo conteúdo + mesmo nome ⇒ replay sem novo upload; nome diferente ⇒ conflito", async () => {
    files.findCommercialFileByIdempotencyKey.mockResolvedValue(fileRow());
    expect(await uploadCommercialFile(fileInput())).toMatchObject({ replayed: true });
    await expect(uploadCommercialFile(fileInput({ fileName: "outro-nome.pdf" }))).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    expect(storage.storagePut).not.toHaveBeenCalled();
  });

  it("documento da empresa: validade, nome ou descrição diferentes ⇒ IDEMPOTENCY_KEY_REUSED; igual ⇒ replay", async () => {
    docs.findCompanyDocumentByUploadKey.mockResolvedValue(docRow());
    expect(await uploadCompanyDocument(docInput())).toMatchObject({ replayed: true });
    await expect(uploadCompanyDocument(docInput({ validUntil: "2027-12-31" }))).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    await expect(uploadCompanyDocument(docInput({ name: "Outra certidão" }))).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    await expect(uploadCompanyDocument(docInput({ description: "nova descrição" }))).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    expect(storage.storagePut).not.toHaveBeenCalled();
  });
});

describe("chave de storage com nome limitado", () => {
  it("nome até o limite fica intacto; nome longo é encurtado preservando início e extensão", () => {
    expect(storageKeyName("contrato.pdf")).toBe("contrato.pdf");
    const long = `${"a".repeat(190)}_final.pdf`;
    const k = storageKeyName(long);
    expect(k.length).toBe(STORAGE_KEY_NAME_MAX);
    expect(k.endsWith("_final.pdf")).toBe(true);
    expect(k.startsWith("aaaa")).toBe(true);
    expect(k.includes("..")).toBe(false);
  });

  it("upload com nome de 200 caracteres gera chave ≤ 255 e guarda o nome completo no registro", async () => {
    files.insertCommercialFileRecord.mockResolvedValue(42);
    files.getCommercialFile.mockResolvedValue(fileRow());
    const longName = `${"b".repeat(196)}.pdf`;
    await uploadCommercialFile(fileInput({ fileName: longName }));
    const key = storage.storagePut.mock.calls[0][0] as string;
    expect(key.length).toBeLessThanOrEqual(255);
    expect(key.startsWith("commercial/7/commercial_contract/11/")).toBe(true);
    expect(files.insertCommercialFileRecord.mock.calls[0][0]).toMatchObject({ fileName: longName, fileKey: key });
  });
});
