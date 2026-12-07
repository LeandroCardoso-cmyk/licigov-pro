/**
 * ADMIN-2 — regras puras da gestão comercial do Control Center (sem banco): valores explícitos em centavos, transições
 * de proposta/contrato, estados derivados, validade de documentos, política de arquivo governado, chaves do storage
 * e desativação das superfícies legadas de chave livre (estrutural).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  COMMERCIAL_AMOUNT_MAX_CENTS,
  COMMITMENT_AMOUNT_MAX_CENTS,
  commercialAmountMessage,
  formatCentsBRL,
  parseCommitmentAmountToCents,
} from "../../domain/commercialCommitmentAmount";
import {
  canTransitionContract,
  canTransitionProposal,
  commercialFileCapability,
  commercialRequestHash,
  companyDocumentValidUntil,
  contractActivationIssue,
  contractDisplayState,
  documentValidityState,
  isGovernedCommercialFileKey,
  isGovernedCompanyDocument,
  proposalDisplayState,
  sha256Hex,
  validateContractDates,
} from "../../domain/commercialRecords";
import { validateTaskAttachment, validateUploadedFileContent } from "../../domain/taskAttachmentPolicy";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(64, 0x20)]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const DOCX = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);

describe("valores comerciais explícitos (centavos inteiros)", () => {
  it("reutiliza o parser do empenho com teto próprio, sem mudar o padrão do empenho", () => {
    expect(parseCommitmentAmountToCents("21.474.836,47")).toEqual({ ok: true, cents: COMMITMENT_AMOUNT_MAX_CENTS });
    expect(parseCommitmentAmountToCents("21.474.836,48")).toEqual({ ok: false, reason: "too_large" });
    expect(parseCommitmentAmountToCents("21.474.836,48", { maxCents: COMMERCIAL_AMOUNT_MAX_CENTS })).toEqual({ ok: true, cents: 2_147_483_648 });
    expect(parseCommitmentAmountToCents("1.000.000.000,00", { maxCents: COMMERCIAL_AMOUNT_MAX_CENTS })).toEqual({ ok: true, cents: COMMERCIAL_AMOUNT_MAX_CENTS });
    expect(parseCommitmentAmountToCents("1.000.000.000,01", { maxCents: COMMERCIAL_AMOUNT_MAX_CENTS })).toEqual({ ok: false, reason: "too_large" });
    expect(parseCommitmentAmountToCents("1.500,50", { maxCents: COMMERCIAL_AMOUNT_MAX_CENTS })).toEqual({ ok: true, cents: 150_050 });
  });

  it("zero só quando permitido; negativos, 3 casas e lixo sempre recusados", () => {
    expect(parseCommitmentAmountToCents("0")).toEqual({ ok: false, reason: "zero" });
    expect(parseCommitmentAmountToCents("0,00", { allowZero: true })).toEqual({ ok: true, cents: 0 });
    expect(parseCommitmentAmountToCents("-10", { allowZero: true })).toEqual({ ok: false, reason: "negative" });
    expect(parseCommitmentAmountToCents("10,505", { maxCents: COMMERCIAL_AMOUNT_MAX_CENTS }).ok).toBe(false);
    expect(parseCommitmentAmountToCents("dez reais", { maxCents: COMMERCIAL_AMOUNT_MAX_CENTS })).toEqual({ ok: false, reason: "invalid" });
  });

  it("formatação determinística e mensagens sem eco do valor", () => {
    expect(formatCentsBRL(150_050)).toBe("R$ 1.500,50");
    expect(formatCentsBRL(5)).toBe("R$ 0,05");
    expect(formatCentsBRL(COMMERCIAL_AMOUNT_MAX_CENTS)).toBe("R$ 1.000.000.000,00");
    expect(commercialAmountMessage("too_large", "o valor da proposta")).toBe("O valor da proposta excede o limite suportado (R$ 1.000.000.000,00).");
    expect(commercialAmountMessage("empty", "o valor total do contrato")).toBe("Informe o valor total do contrato.");
  });
});

describe("propostas — ciclo e estado derivado", () => {
  it("transições permitidas e terminais", () => {
    expect(canTransitionProposal("draft", "sent")).toBe(true);
    expect(canTransitionProposal("draft", "withdrawn")).toBe(true);
    expect(canTransitionProposal("draft", "accepted")).toBe(false);
    expect(canTransitionProposal("sent", "accepted")).toBe(true);
    expect(canTransitionProposal("sent", "rejected")).toBe(true);
    for (const terminal of ["accepted", "rejected", "withdrawn"] as const) {
      for (const to of ["draft", "sent", "accepted", "rejected", "withdrawn"] as const) expect(canTransitionProposal(terminal, to)).toBe(false);
    }
  });

  it("'expirada' é calculada (enviada com validade passada), com término inclusivo", () => {
    expect(proposalDisplayState({ status: "sent", validUntil: "2026-12-06" }, "2026-12-07")).toBe("expired");
    expect(proposalDisplayState({ status: "sent", validUntil: "2026-12-07" }, "2026-12-07")).toBe("sent");
    expect(proposalDisplayState({ status: "draft", validUntil: "2020-01-01" }, "2026-12-07")).toBe("draft");
    expect(proposalDisplayState({ status: "accepted", validUntil: "2020-01-01" }, "2026-12-07")).toBe("accepted");
  });
});

describe("contratos comerciais — ativação e vigência", () => {
  it("transições: rascunho → vigente/encerrado; vigente → encerrado; encerrado é terminal", () => {
    expect(canTransitionContract("draft", "active")).toBe(true);
    expect(canTransitionContract("draft", "terminated")).toBe(true);
    expect(canTransitionContract("active", "terminated")).toBe(true);
    expect(canTransitionContract("active", "draft")).toBe(false);
    expect(canTransitionContract("terminated", "active")).toBe(false);
  });

  it("ativação exige assinatura, início, datas coerentes e o contrato assinado anexado", () => {
    const ok = { signedOn: "2026-11-30", startsOn: "2026-12-01", endsOn: "2027-11-30" };
    expect(contractActivationIssue(ok, 1)).toBeNull();
    expect(contractActivationIssue(ok, 0)).toBe("signed_file_missing");
    expect(contractActivationIssue({ ...ok, signedOn: null }, 1)).toBe("signed_on_missing");
    expect(contractActivationIssue({ ...ok, startsOn: null }, 1)).toBe("starts_on_missing");
    expect(contractActivationIssue({ ...ok, endsOn: "2026-11-01" }, 1)).toBe("ends_before_start");
    expect(validateContractDates({ signedOn: "2026-02-30" })).toBe("invalid_date");
    expect(validateContractDates({ startsOn: null, endsOn: null })).toBeNull();
  });

  it("estado derivado: início futuro, a vencer (60 dias), vigência encerrada (término inclusivo)", () => {
    const base = { status: "active", startsOn: "2026-01-01", endsOn: "2027-12-31" };
    expect(contractDisplayState(base, "2026-12-07")).toBe("active");
    expect(contractDisplayState({ ...base, startsOn: "2027-01-01" }, "2026-12-07")).toBe("scheduled");
    expect(contractDisplayState({ ...base, endsOn: "2027-01-31" }, "2026-12-07")).toBe("expiring_soon");
    expect(contractDisplayState({ ...base, endsOn: "2026-12-07" }, "2026-12-07")).toBe("expiring_soon");
    expect(contractDisplayState({ ...base, endsOn: "2026-12-06" }, "2026-12-07")).toBe("expired");
    expect(contractDisplayState({ ...base, endsOn: null }, "2026-12-07")).toBe("active");
    expect(contractDisplayState({ status: "draft", startsOn: null, endsOn: null }, "2026-12-07")).toBe("draft");
  });
});

describe("documentos da empresa — validade de calendário", () => {
  it("válido / a vencer (30 dias) / vencido no dia seguinte ao término / sem validade", () => {
    expect(documentValidityState(null, "2026-12-07")).toBe("no_expiry");
    expect(documentValidityState("2027-06-30", "2026-12-07")).toBe("valid");
    expect(documentValidityState("2027-01-06", "2026-12-07")).toBe("expiring_soon");
    expect(documentValidityState("2026-12-07", "2026-12-07")).toBe("expiring_soon");
    expect(documentValidityState("2026-12-06", "2026-12-07")).toBe("expired");
  });

  it("linhas legadas: o timestamp antigo vira a data de São Paulo; a governada prevalece", () => {
    expect(companyDocumentValidUntil({ validUntil: null, expiresAt: new Date("2027-01-01T02:00:00.000Z") })).toBe("2026-12-31");
    expect(companyDocumentValidUntil({ validUntil: "2027-03-31", expiresAt: new Date("2027-01-01T02:00:00.000Z") })).toBe("2027-03-31");
    expect(companyDocumentValidUntil({ validUntil: null, expiresAt: null })).toBeNull();
  });
});

describe("arquivos governados — política, hash e chaves", () => {
  it("allowlist restrita (PDF/PNG/JPEG), assinatura de bytes e teto de tamanho", () => {
    const policy = { allowedMimes: ["application/pdf", "image/png", "image/jpeg"], maxBytes: 1024 };
    expect(validateUploadedFileContent(PDF, "application/pdf", policy).valid).toBe(true);
    expect(validateUploadedFileContent(PNG, "image/png", policy).valid).toBe(true);
    expect(validateUploadedFileContent(PNG, "application/pdf", policy).valid).toBe(false);
    expect(validateUploadedFileContent(DOCX, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", policy).valid).toBe(false);
    expect(validateUploadedFileContent(Buffer.from("texto"), "text/plain", policy).valid).toBe(false);
    expect(validateUploadedFileContent(Buffer.alloc(0), "application/pdf", policy).valid).toBe(false);
    expect(validateUploadedFileContent(Buffer.concat([PDF, Buffer.alloc(2048)]), "application/pdf", policy).valid).toBe(false);
    // Um MIME sem assinatura conhecida nunca é aceito, mesmo se o chamador o incluir na allowlist.
    expect(validateUploadedFileContent(PDF, "application/x-desconhecido", { ...policy, allowedMimes: ["application/x-desconhecido"] }).valid).toBe(false);
  });

  it("o anexo de tarefa mantém a política anterior (inclui DOCX e texto)", () => {
    expect(validateTaskAttachment(DOCX, "application/vnd.openxmlformats-officedocument.wordprocessingml.document").valid).toBe(true);
    expect(validateTaskAttachment(Buffer.from("ola"), "text/plain").valid).toBe(true);
  });

  it("SHA-256 hex do conteúdo e hash de pedido estável (undefined ≠ null)", () => {
    expect(sha256Hex(Buffer.from("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(commercialRequestHash(["a", 1])).toBe(commercialRequestHash(["a", 1]));
    expect(commercialRequestHash(["a", undefined])).not.toBe(commercialRequestHash(["a", null]));
    expect(commercialRequestHash(["a", 1])).toMatch(/^[0-9a-f]{64}$/);
  });

  it("chave governada: prefixo da própria entidade, sem travessia; documento legado sem download", () => {
    expect(isGovernedCommercialFileKey("commercial/7/commercial_contract/3/1_ab_contrato.pdf", 7, "commercial_contract", 3)).toBe(true);
    expect(isGovernedCommercialFileKey("commercial/7/commercial_contract/30/1_ab_x.pdf", 7, "commercial_contract", 3)).toBe(false);
    expect(isGovernedCommercialFileKey("commercial/8/commercial_contract/3/1_ab_x.pdf", 7, "commercial_contract", 3)).toBe(false);
    expect(isGovernedCommercialFileKey("commercial/7/commercial_contract/3/../../../tasks/1/x.pdf", 7, "commercial_contract", 3)).toBe(false);
    expect(isGovernedCommercialFileKey("tasks/1/x.pdf", 7, "commercial_contract", 3)).toBe(false);
    expect(isGovernedCompanyDocument({ type: "cartao_cnpj", fileKey: "company-documents/cartao_cnpj/1_ab_cnpj.pdf", fileSha256: "a".repeat(64) })).toBe(true);
    expect(isGovernedCompanyDocument({ type: "cartao_cnpj", fileKey: "company-documents/cartao_cnpj/1_ab_cnpj.pdf", fileSha256: null })).toBe(false);
    expect(isGovernedCompanyDocument({ type: "cartao_cnpj", fileKey: "processes/42/edital.pdf", fileSha256: "a".repeat(64) })).toBe(false);
    expect(isGovernedCompanyDocument({ type: "cartao_cnpj", fileKey: "company-documents/certidao_fgts/1.pdf", fileSha256: "a".repeat(64) })).toBe(false);
  });

  it("capacidade por tipo de entidade (desconhecido ⇒ nenhuma)", () => {
    expect(commercialFileCapability("commercial_contract")).toBe("commercial.manage");
    expect(commercialFileCapability("qualquer")).toBeNull();
  });
});

describe("estrutural — superfícies legadas de chave livre desativadas e procedures de plataforma", () => {
  const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("companyDocuments.create/updateStatus/delete e commercial.uploadEmpenho/uploadContrato recusam antes de qualquer efeito", () => {
    const cd = code("server/routers/companyDocumentsRouter.ts");
    for (const p of ["companyDocuments.create", "companyDocuments.updateStatus", "companyDocuments.delete"]) {
      expect(cd).toContain(`throwLegacyEndpointDisabled(\n      "${p}"`);
    }
    expect(cd).not.toMatch(/createCompanyDocument|deleteCompanyDocument|updateCompanyDocumentStatus|fileUrl|fileKey/);
    const cr = code("server/routers/commercialRouter.ts");
    for (const p of ["commercial.uploadEmpenho", "commercial.uploadContrato"]) expect(cr).toContain(`throwLegacyEndpointDisabled(\n      "${p}"`);
    expect(cr).not.toMatch(/empenhoFileUrl|contratoFileUrl|empenhoFileKey|contratoFileKey/);
  });

  it("leituras legadas de documentos exigem commercial.manage; nenhuma checagem manual de role", () => {
    const cd = code("server/routers/companyDocumentsRouter.ts");
    expect(cd).toContain('platformCapabilityProcedure("commercial.manage")');
    expect(cd).not.toMatch(/role !== "admin"/);
  });

  it("router do ADMIN-2: só procedures de plataforma, chave do storage nunca vem do cliente", () => {
    const src = code("server/routers/controlCenterCommercialRouter.ts");
    expect(src).not.toMatch(/tenantProcedure|orgRoleProcedure|protectedProcedure|adminProcedure\b(?!\.)/);
    expect(src).not.toMatch(/fileKey\s*:|fileUrl\s*:/);
    const svc = code("server/services/governedUploadService.ts");
    expect(svc).toMatch(/randomUUID\(\)\.slice\(0, 8\)/);
    expect(svc).toMatch(/validateUploadedFileContent\(/);
    expect(svc).toMatch(/await compensate\(key/);
  });

  it("as telas legadas com chave livre foram removidas", () => {
    expect(() => read("client/src/pages/AdminDocuments.tsx")).toThrow();
    expect(() => read("client/src/components/UploadContractDialog.tsx")).toThrow();
  });
});
