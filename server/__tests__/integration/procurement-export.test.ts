/**
 * PR B — Adapter de exportação do Processo Licitatório (procurementProcess.exportDocument).
 * Mapeia (processId, kind) → conteúdo canônico e delega ao núcleo comum.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// ADMIN-1 — autoridade de plataforma em modo TRANSIÇÃO (sem Owner designado, estado atual): o admin mantém as
// capacidades delegáveis, inclusive `tenant.support` (acesso técnico a órgãos). Sem banco neste teste.
vi.mock("../../db/platformAuthority", async (importOriginal) => {
  const { resolvePlatformAuthority } = await import("../../domain/platformCapabilities");
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    loadPlatformAuthority: vi.fn(async (_userId: number, role: string | null | undefined) =>
      resolvePlatformAuthority({ role, grantedCapabilities: [], activeOwnerCount: 0 })),
  };
});
vi.mock("../../db/procurement");
vi.mock("../../db/organizations", () => ({
  getOrganizationById: vi.fn().mockResolvedValue({ id: 1, nome: "Prefeitura de Moreira Sales" }),
}));
vi.mock("../../services/documentExportService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/documentExportService")>();
  return {
    ...actual, // mantém formatBrazilianDateTime real
    exportDocument: vi.fn().mockResolvedValue({
      key: "exports/processo/1/1_ETP.pdf", url: "https://s3/signed", format: "pdf",
      mimeType: "application/pdf", fileName: "ETP_100-2026_rascunho_v1.pdf",
    }),
  };
});
vi.mock("../../db/officialDocumentPromotions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../db/officialDocumentPromotions")>()),
  getLatestOfficialPromotion: vi.fn().mockResolvedValue(null),
}));
vi.mock("../../services/officialDocumentExportAdapter", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/officialDocumentExportAdapter")>()),
  exportOfficialDocument: vi.fn().mockResolvedValue({ url: "https://s3/official", format: "pdf", fileName: "TR_100-2026_emitido_v2.pdf", artifactHash: "a", artifactId: null, artifactReused: false }),
}));
vi.mock("../../services/tenantService", () => ({
  resolveTenantForUser: vi.fn().mockResolvedValue({
    organizationId: 1,
    membership: { id: 1, organizationId: 1, userId: 1, role: "owner", invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() },
  }),
  getMembership: vi.fn().mockResolvedValue({ id: 1, organizationId: 1, userId: 1, role: "owner", invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() }),
  NO_ORGANIZATION_MEMBERSHIP: "NO_ORGANIZATION_MEMBERSHIP",
}));
// Frente C — acesso técnico do admin de plataforma (resolveTenant): auditoria cross-tenant e organização sintética, sem banco.
vi.mock("../../db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../db")>()),
  createAuditLog: vi.fn(async () => undefined),
  getOrganizationById: vi.fn(async () => ({ id: 1, nome: "Órgão Sintético" })),
}));
vi.mock("../../_core/sdk", () => ({
  sdk: { signSession: vi.fn().mockResolvedValue("t"), authenticateRequest: vi.fn().mockResolvedValue(null) },
}));

import { procurementProcessRouter } from "../../routers/procurementProcessRouter";
import * as procDb from "../../db/procurement";
import { exportDocument as exportCore } from "../../services/documentExportService";
// OPERATIONAL-READINESS-02 (C1) — histórico do rascunho controlado no teste (revisão verificável ⇒ sufixo `_rN`, nunca `v1` fixo).
vi.mock("../../db/draftRevisions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../db/draftRevisions")>()),
  getDraftById: vi.fn(),
  listDraftEditsWithContent: vi.fn(),
}));
import { getDraftById, listDraftEditsWithContent } from "../../db/draftRevisions";
import { createHash } from "crypto";
import { makeContext, mockUser } from "../helpers/fixtures";
import { getLatestOfficialPromotion } from "../../db/officialDocumentPromotions";
import { exportOfficialDocument } from "../../services/officialDocumentExportAdapter";
import { draftContentHash } from "../../domain/generatedDocument";

const PID = "proc-x";
const proc = { id: PID, organizationId: 1, processNumber: "100/2026", object: "Aquisição" };

describe("procurementProcess.exportDocument (adapter)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(procDb.getProcess).mockResolvedValue(proc as never);
    vi.mocked(procDb.getGeneratedDocumentByKind).mockResolvedValue(
      { id: "d1", kind: "etp", title: "ETP — X", content: "# ETP\nconteúdo", status: "rascunho", updatedAt: "2026-07-26T00:00:00.000Z" } as never,
    );
    vi.mocked(procDb.recordProcessEvent).mockResolvedValue(undefined as never);
    vi.mocked(procDb.listIntelligentItems).mockResolvedValue([] as never);
    vi.mocked(getDraftById).mockResolvedValue({ id: "d1", processId: PID, kind: "etp", content: "# ETP\nconteúdo", authorUserId: 7 } as never);
    vi.mocked(listDraftEditsWithContent).mockResolvedValue([] as never);
  });

  it("pós-M8: rascunho com item de cotação fictícia ⇒ aviso de VALORES DEMONSTRATIVOS no cabeçalho do arquivo; sem fictícia ⇒ nenhum", async () => {
    const caller = procurementProcessRouter.createCaller(makeContext(mockUser));
    await caller.exportDocument({ processId: PID, kind: "etp", format: "pdf" });
    expect(vi.mocked(exportCore).mock.calls[0][0].meta?.notices).toEqual([]);
    vi.mocked(procDb.listIntelligentItems).mockResolvedValue([{ status: "aprovado", fictitiousQuoteCount: 3 }] as never);
    await caller.exportDocument({ processId: PID, kind: "etp", format: "docx" });
    expect(vi.mocked(exportCore).mock.calls[1][0].meta?.notices?.[0]).toMatch(/^VALORES DEMONSTRATIVOS — 1 item\(ns\) deste processo com 3 cotação/);
  });

  it("exporta o documento canônico chamando o núcleo comum e retorna a URL", async () => {
    const caller = procurementProcessRouter.createCaller(makeContext(mockUser));
    const r = await caller.exportDocument({ processId: PID, kind: "etp", format: "pdf" });

    expect(r.url).toBe("https://s3/signed");
    expect(r.fileName).toBe("ETP_100-2026_rascunho_v1.pdf");
    // Delegou ao núcleo comum com o conteúdo do documento + metadados institucionais.
    const arg = vi.mocked(exportCore).mock.calls[0][0];
    expect(arg.content).toContain("conteúdo"); // conteúdo persistido, fiel
    expect(arg.baseName).toBe("ETP_100/2026");
    expect(arg.downloadBaseName).toBe("ETP_100-2026_rascunho_r1"); // determinístico, sem timestamp; revisão do histórico verificável
    expect(arg.meta?.revisionLabel).toBe("1 (vigente; minuta não emitida)");
    expect(arg.meta?.contentIdLabel).toMatch(/^[0-9a-f]{12}$/);
    expect(arg.organizationId).toBe(1);
    expect(arg.meta?.statusLabel).toBe("RASCUNHO");
    expect(arg.meta?.isDraft).toBe(true);
    expect(arg.meta?.processNumber).toBe("100/2026");
    expect(arg.meta?.organizationName).toBe("Prefeitura de Moreira Sales");
    expect(arg.meta?.documentTitle).toContain("Estudo Técnico Preliminar");
    expect(procDb.recordProcessEvent).toHaveBeenCalledTimes(1); // auditoria
  });

  it("documento inexistente ou vazio → NOT_FOUND, sem chamar o núcleo", async () => {
    vi.mocked(procDb.getGeneratedDocumentByKind).mockResolvedValue(null as never);
    const caller = procurementProcessRouter.createCaller(makeContext(mockUser));
    await expect(caller.exportDocument({ processId: PID, kind: "tr", format: "docx" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(exportCore).not.toHaveBeenCalled();
  });

  it("cross-tenant / processo inexistente → NOT_FOUND, sem exportar", async () => {
    vi.mocked(procDb.getProcess).mockResolvedValue(null as never);
    const caller = procurementProcessRouter.createCaller(makeContext(mockUser));
    await expect(caller.exportDocument({ processId: "outro", kind: "etp", format: "pdf" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(exportCore).not.toHaveBeenCalled();
  });

  describe("M8 P2.2 — TR emitido não sai com rótulo de rascunho", () => {
    const TR = "# Termo de Referência — Aquisição\n\n## Definição do objeto\nTexto.";
    const promotion = (contentHash: string) => ({ officialDocumentId: "odoc_tr_2", lineageId: "odln_tr", version: 2, contentHash, actorUserId: 2, createdAt: "2026-10-28 10:00:00" });
    beforeEach(() => {
      vi.mocked(procDb.getGeneratedDocumentByKind).mockResolvedValue({ id: "d-tr", kind: "tr", title: "TR — X", content: TR, status: "rascunho", updatedAt: "2026-10-28T00:00:00.000Z" } as never);
    });

    it("rascunho IDÊNTICO à versão emitida ⇒ exporta a versão oficial (adaptador oficial: EMITIDO), nunca 'RASCUNHO'", async () => {
      vi.mocked(getLatestOfficialPromotion).mockResolvedValue(promotion(draftContentHash(TR)));
      const r = await procurementProcessRouter.createCaller(makeContext(mockUser)).exportDocument({ processId: PID, kind: "tr", format: "pdf" });
      expect(r).toEqual({ url: "https://s3/official", format: "pdf", fileName: "TR_100-2026_emitido_v2.pdf" });
      expect(getLatestOfficialPromotion).toHaveBeenCalledWith(1, PID, "tr");                 // tenant-scoped
      expect(vi.mocked(exportOfficialDocument).mock.calls[0][0]).toMatchObject({ organizationId: 1, userId: mockUser.id, documentId: "odoc_tr_2", format: "pdf" });
      expect(exportCore).not.toHaveBeenCalled();                                              // sem cabeçalho de rascunho
      expect(vi.mocked(procDb.recordProcessEvent).mock.calls[0][0]).toMatchObject({ refId: "odoc_tr_2" });
    });

    it("rascunho ALTERADO depois da emissão ⇒ continua exportado como RASCUNHO (não finge ser a versão oficial)", async () => {
      vi.mocked(getLatestOfficialPromotion).mockResolvedValue(promotion(draftContentHash(`${TR}\nalteração`)));
      await procurementProcessRouter.createCaller(makeContext(mockUser)).exportDocument({ processId: PID, kind: "tr", format: "docx" });
      expect(exportOfficialDocument).not.toHaveBeenCalled();
      expect(vi.mocked(exportCore).mock.calls[0][0].meta).toMatchObject({ statusLabel: "RASCUNHO", isDraft: true });
    });

    it("sem emissão ⇒ rascunho; DFD (não promovível) nem consulta o ledger", async () => {
      vi.mocked(getLatestOfficialPromotion).mockResolvedValue(null);
      await procurementProcessRouter.createCaller(makeContext(mockUser)).exportDocument({ processId: PID, kind: "tr", format: "pdf" });
      expect(vi.mocked(exportCore).mock.calls[0][0].meta?.isDraft).toBe(true);
      vi.mocked(getLatestOfficialPromotion).mockClear();
      await procurementProcessRouter.createCaller(makeContext(mockUser)).exportDocument({ processId: PID, kind: "dfd", format: "pdf" });
      expect(getLatestOfficialPromotion).not.toHaveBeenCalled();
    });
  });

  describe("LICIGOV-FAST PR-1 — Visualizar/Imprimir na etapa (disposition inline)", () => {
    it("inline só muda o Content-Disposition: mesmo conteúdo salvo, mesma marcação de rascunho, mesmo evento", async () => {
      const caller = procurementProcessRouter.createCaller(makeContext(mockUser));
      await caller.exportDocument({ processId: PID, kind: "etp", format: "pdf", disposition: "inline" });
      const arg = vi.mocked(exportCore).mock.calls[0][0];
      expect(arg.disposition).toBe("inline");
      expect(arg.content).toBe("# ETP\nconteúdo");                       // conteúdo persistido — nada é gerado/regenerado
      expect(arg.meta).toMatchObject({ statusLabel: "RASCUNHO", isDraft: true });
      expect(procDb.recordProcessEvent).toHaveBeenCalledTimes(1);          // auditoria inalterada
    });

    it("sem disposition ⇒ comportamento anterior (o núcleo aplica attachment)", async () => {
      await procurementProcessRouter.createCaller(makeContext(mockUser)).exportDocument({ processId: PID, kind: "dfd", format: "docx" });
      expect(vi.mocked(exportCore).mock.calls[0][0].disposition).toBeUndefined();
    });

    it("versão emitida idêntica ⇒ o inline segue pelo adaptador oficial", async () => {
      vi.mocked(getLatestOfficialPromotion).mockResolvedValueOnce({ officialDocumentId: "odoc_etp", lineageId: "l", version: 2, contentHash: draftContentHash("# ETP\nconteúdo"), actorUserId: 2, createdAt: "2026-10-28 10:00:00" } as never);
      await procurementProcessRouter.createCaller(makeContext(mockUser)).exportDocument({ processId: PID, kind: "etp", format: "pdf", disposition: "inline" });
      expect(vi.mocked(exportOfficialDocument).mock.calls[0][0]).toMatchObject({ documentId: "odoc_etp", disposition: "inline" });
      expect(exportCore).not.toHaveBeenCalled();
    });

    it("disposition inválida é recusada pelo contrato; sem membership continua negado (nada exportado)", async () => {
      const caller = procurementProcessRouter.createCaller(makeContext(mockUser));
      await expect(caller.exportDocument({ processId: PID, kind: "etp", format: "pdf", disposition: "download" as never })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      const { resolveTenantForUser } = await import("../../services/tenantService");
      vi.mocked(resolveTenantForUser).mockRejectedValueOnce(new Error("NO_ORGANIZATION_MEMBERSHIP"));
      await expect(caller.exportDocument({ processId: PID, kind: "etp", format: "pdf", disposition: "inline" })).rejects.toBeTruthy();
      expect(exportCore).not.toHaveBeenCalled();
      expect(exportOfficialDocument).not.toHaveBeenCalled();
    });
  });

  describe("Frente C — exportação sob acesso TÉCNICO da plataforma", () => {
    const adminCtx = () => ({
      ...makeContext({ ...mockUser, id: 77, role: "admin" } as never),
      req: { headers: { "x-organization-id": "1" }, ip: "127.0.0.1" } as never,
      correlationId: "corr-frente-c",
    });

    it("o evento da linha do tempo diz que foi acesso técnico (não ato do órgão) e leva o MESMO correlationId da auditoria", async () => {
      const db = await import("../../db");
      await procurementProcessRouter.createCaller(adminCtx() as never).exportDocument({ processId: PID, kind: "etp", format: "pdf" });
      const ev = vi.mocked(procDb.recordProcessEvent).mock.calls[0][0];
      expect(ev.actor).toBe("77"); // mesmo formato de ator (usuário autenticado), sem identidade institucional fictícia
      expect(ev.summary).toBe("Documento ETP exportado (PDF). Acesso técnico da plataforma (suporte) — não é ato do órgão.");
      expect(ev.correlationId).toBe("corr-frente-c");
      const audit = JSON.parse(String((vi.mocked(db.createAuditLog).mock.calls[0][0] as { details: string }).details));
      expect(audit).toMatchObject({ event: "platform_admin_tenant_access", correlationId: "corr-frente-c", operation: "exportDocument" });
    });

    it("versão oficial emitida exportada sob acesso técnico também é marcada", async () => {
      vi.mocked(getLatestOfficialPromotion).mockResolvedValueOnce({ officialDocumentId: "odoc_etp", lineageId: "l", version: 2, contentHash: draftContentHash("# ETP\nconteúdo"), actorUserId: 2, createdAt: "2026-10-28 10:00:00" } as never);
      await procurementProcessRouter.createCaller(adminCtx() as never).exportDocument({ processId: PID, kind: "etp", format: "pdf" });
      expect(vi.mocked(procDb.recordProcessEvent).mock.calls[0][0].summary).toMatch(/versão oficial emitida\. Acesso técnico da plataforma \(suporte\) — não é ato do órgão\.$/);
    });

    it("membro do órgão: resumo inalterado (sem marca técnica)", async () => {
      await procurementProcessRouter.createCaller(makeContext(mockUser)).exportDocument({ processId: PID, kind: "etp", format: "pdf" });
      expect(vi.mocked(procDb.recordProcessEvent).mock.calls[0][0].summary).toBe("Documento ETP exportado (PDF).");
    });
  });

  it("exige autenticação (UNAUTHORIZED)", async () => {
    await expect(
      procurementProcessRouter.createCaller(makeContext(null)).exportDocument({ processId: PID, kind: "etp", format: "pdf" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

// OPERATIONAL-READINESS-02 (C1 · R05-P2-01) — snapshot v2 deixa de sair como "Versão: 1"/`rascunho_v1`; histórico não verificável ⇒ sem número.
describe("procurementProcess.exportDocument — identificação da revisão da minuta (C1)", () => {
  const sha = (t: string): string => createHash("sha256").update(t).digest("hex");
  const V1 = "# TR\nprimeira", V2 = "# TR\nsegunda";
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(procDb.getProcess).mockResolvedValue(proc as never);
    vi.mocked(procDb.getGeneratedDocumentByKind).mockResolvedValue({ id: "d2", kind: "tr", title: "TR", content: V2, status: "rascunho", updatedAt: "2026-07-26T00:00:00.000Z" } as never);
    vi.mocked(procDb.recordProcessEvent).mockResolvedValue(undefined as never);
    vi.mocked(procDb.listIntelligentItems).mockResolvedValue([] as never);
  });
  it("minuta na revisão 2 (histórico verificável) ⇒ `_r2`, 'Revisão da minuta: 2' e identificação do conteúdo", async () => {
    vi.mocked(getDraftById).mockResolvedValue({ id: "d2", processId: PID, kind: "tr", content: V2, authorUserId: 7 } as never);
    vi.mocked(listDraftEditsWithContent).mockResolvedValue([
      { previousContentHash: sha(V1), newContentHash: sha(V2), previousContent: V1 },
    ] as never);
    const caller = procurementProcessRouter.createCaller(makeContext(mockUser));
    await caller.exportDocument({ processId: PID, kind: "tr", format: "pdf" });
    const arg = vi.mocked(exportCore).mock.calls[0][0];
    expect(arg.downloadBaseName).toBe("TR_100-2026_rascunho_r2");
    expect(arg.meta?.revisionLabel).toBe("2 (vigente; minuta não emitida)");
    expect(arg.meta?.contentIdLabel).toBe(sha(V2).slice(0, 12));
  });
  it("histórico NÃO verificável (legado parcial) ⇒ nenhum número atribuído por presunção", async () => {
    vi.mocked(getDraftById).mockResolvedValue({ id: "d2", processId: PID, kind: "tr", content: V2, authorUserId: null } as never);
    vi.mocked(listDraftEditsWithContent).mockResolvedValue([] as never);
    const caller = procurementProcessRouter.createCaller(makeContext(mockUser));
    await caller.exportDocument({ processId: PID, kind: "tr", format: "pdf" });
    const arg = vi.mocked(exportCore).mock.calls[0][0];
    expect(arg.downloadBaseName).toBe("TR_100-2026_rascunho");
    expect(arg.meta?.revisionLabel).toMatch(/não verificável/);
    expect(arg.downloadBaseName).not.toMatch(/_v1|_r\d/);
  });
});
