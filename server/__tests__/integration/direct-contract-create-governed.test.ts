/**
 * A3-RD1 — `directContracts.create` em DOIS DOMÍNIOS DISJUNTOS (governed/legacy).
 *
 * Cobre (spec §15 C/D/E/F + identidade):
 *   - GOVERNED: resolve reference set ativo, tipo é autoridade governada, valor via value override;
 *     persiste legalReferenceEntryId (legalArticleId = null); audit referenceMode=governed;
 *   - LEGACY: usa legalArticleId + validação legada; persiste legalArticleId (governed = null);
 *   - identidade: governado NUNCA consulta o catálogo legado e vice-versa; IDs nunca misturados;
 *   - refine estrito: ambos/nenhum → FAIL-CLOSED;
 *   - readiness fail-closed: sem set ativo → governed create falha.
 * Persistência e resolução são mockadas; o smoke MySQL cobre o caminho real ponta a ponta.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../services/tenantService", () => ({
  resolveTenantForUser: vi.fn().mockResolvedValue({
    organizationId: 1,
    membership: { id: 1, organizationId: 1, userId: 1, role: "owner", invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() },
  }),
  getMembership: vi.fn().mockResolvedValue({ id: 1, organizationId: 1, userId: 1, role: "owner", invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() }),
  NO_ORGANIZATION_MEMBERSHIP: "NO_ORGANIZATION_MEMBERSHIP",
}));

vi.mock("../../_core/sdk", () => ({
  sdk: { signSession: vi.fn().mockResolvedValue("fake-token"), authenticateRequest: vi.fn().mockResolvedValue(null) },
}));

vi.mock("../../db");
vi.mock("../../services/legalFrameworkAssistant");
vi.mock("../../services/contractValidation");

import { directContractsRouter } from "../../routers/directContractsRouter";
import * as db from "../../db";
import * as assistant from "../../services/legalFrameworkAssistant";
import * as contractValidation from "../../services/contractValidation";
import { makeContext, mockUser } from "../helpers/fixtures";
import { assessArt75Value, type Art75Input } from "../../domain/legalReference/art75ValueAssessment";
import { brasiliaDateIso } from "../../domain/brazilianDateTime";

const P2026 = (valueCents: number) => ({ status: "verificado" as const, valueCents, effectiveFrom: "2026-01-01", sourceIdentifier: "Decreto nº 12.807/2025" });
const art75 = (o: Partial<Art75Input>) => assessArt75Value({
  declaredInciso: "II", nature: "COMPRA", valueCents: 1000000, asOfDate: "2026-12-12", limit: P2026(6549211), par7: null,
  priorSameNatureCents: 0, priorUnclassifiedCents: 0, qualifiedEntity: null, managingUnit: "UG sintética", ...o,
});

const GOVERNED_ENTRY = {
  id: 42, setId: 5, law: "lei-14.133-2021", article: "Art. 75", inciso: "I", alinea: null,
  canonicalLocator: "lei-14.133-2021/art-75/inc-I", canonicalDisplay: "Art. 75, I",
  procurementType: "dispensa" as const, hypothesisSummary: "x",
  sourceAuthority: "a", sourceIdentifier: "b", sourceUrl: "u", publicationDate: null,
  contentHash: "h", createdAt: new Date(),
};

const base = {
  number: "001/2026", year: 2026,
  object: "Aquisição de material de expediente",
  justification: "Justificativa técnica e jurídica suficiente para o enquadramento.",
  value: 10000000, // R$ 100.000,00 (abaixo do override 130.984,20)
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(assistant.governedArt75Inciso).mockReset();
  vi.mocked(assistant.assessArt75).mockReset();
  vi.mocked(db.createDirectContract).mockResolvedValue({ id: 999 } as never);
  vi.mocked(db.createDirectContractAuditLog).mockResolvedValue(undefined as never);
});

describe("A3-RD1 — create GOVERNADO", () => {
  it("resolve reference set, persiste identidade governada (legalArticleId null) e audita referenceMode=governed", async () => {
    vi.mocked(db.resolveGovernedReference).mockResolvedValue({ referenceSetVersion: 1, setId: 5, entry: GOVERNED_ENTRY, valueCents: 13098420 } as never);
    vi.mocked(assistant.validateGovernedValue).mockResolvedValue({ isValid: true, message: "ok", limitCents: 13098420, referenceSetVersion: 1 } as never);

    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await caller.create({ ...base, type: "dispensa", canonicalLocator: "lei-14.133-2021/art-75/inc-I", asOfDate: "2026-06-01" });

    expect(db.resolveGovernedReference).toHaveBeenCalledWith("lei-14.133-2021/art-75/inc-I", "2026-06-01");
    expect(db.getLegalArticleById).not.toHaveBeenCalled(); // domínio legado NUNCA consultado
    const insert = vi.mocked(db.createDirectContract).mock.calls[0][0];
    expect(insert.legalReferenceEntryId).toBe(42);
    expect(insert.legalReferenceSetVersion).toBe(1);
    expect(insert.legalReferenceLocator).toBe("lei-14.133-2021/art-75/inc-I");
    expect(insert.legalArticleId).toBeNull();
    const audit = vi.mocked(db.createDirectContractAuditLog).mock.calls[0][0];
    expect((audit.details as Record<string, unknown>).referenceMode).toBe("governed");
    expect((audit.details as Record<string, unknown>).resolvedValueOverrideCents).toBe(13098420);
  });

  it("art. 75, I governado + compra ⇒ avaliação por natureza recusa o inciso I (nunca o limite de obras para compras)", async () => {
    vi.mocked(db.resolveGovernedReference).mockResolvedValue({ referenceSetVersion: 1, setId: 5, entry: GOVERNED_ENTRY, valueCents: 13098420 } as never);
    vi.mocked(assistant.governedArt75Inciso).mockReturnValue("I");
    vi.mocked(assistant.assessArt75).mockResolvedValue(art75({ declaredInciso: "I", nature: "COMPRA", valueCents: 10000000 }));
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await expect(caller.create({ ...base, type: "dispensa", canonicalLocator: "lei-14.133-2021/art-75/inc-I", objectNature: "COMPRA", asOfDate: "2026-06-01" })).rejects.toThrow(/art\. 75, II/);
    expect(vi.mocked(assistant.assessArt75).mock.calls[0]).toEqual(["I", 10000000, "2026-06-01", { nature: "COMPRA", qualifiedEntity: null, organizationId: 1, managingUnit: null }]);
    expect(assistant.validateGovernedValue).not.toHaveBeenCalled();
    expect(db.createDirectContract).not.toHaveBeenCalled();
  });
  it("art. 75, I governado + obra dentro do limite ⇒ cria e registra natureza/avaliação (somatório incluído)", async () => {
    vi.mocked(db.resolveGovernedReference).mockResolvedValue({ referenceSetVersion: 1, setId: 5, entry: GOVERNED_ENTRY, valueCents: 13098420 } as never);
    vi.mocked(assistant.governedArt75Inciso).mockReturnValue("I");
    vi.mocked(assistant.assessArt75).mockResolvedValue(art75({ declaredInciso: "I", nature: "OBRA_ENGENHARIA", valueCents: 10000000, limit: P2026(13098420) }));
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await caller.create({ ...base, type: "dispensa", canonicalLocator: "lei-14.133-2021/art-75/inc-I", objectNature: "OBRA_ENGENHARIA" });
    const insert = vi.mocked(db.createDirectContract).mock.calls[0][0];
    expect(insert.metadata).toMatchObject({ art75: { objectNature: "OBRA_ENGENHARIA", status: "DENTRO_DO_LIMITE", applicableInciso: "I" } });
    const audit = vi.mocked(db.createDirectContractAuditLog).mock.calls[0][0];
    expect((audit.details as Record<string, unknown>).resolvedValueOverrideCents).toBe(13098420);
  });

  it("valor acima do override governado → FAIL (nunca DISPENSA_LIMITS)", async () => {
    vi.mocked(db.resolveGovernedReference).mockResolvedValue({ referenceSetVersion: 1, setId: 5, entry: GOVERNED_ENTRY, valueCents: 13098420 } as never);
    vi.mocked(assistant.validateGovernedValue).mockResolvedValue({ isValid: false, message: "excede limite", limitCents: 13098420, referenceSetVersion: 1 } as never);

    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await expect(caller.create({ ...base, value: 20000000, type: "dispensa", canonicalLocator: "lei-14.133-2021/art-75/inc-I" })).rejects.toThrow(/excede limite/);
    expect(db.createDirectContract).not.toHaveBeenCalled();
    expect(contractValidation.validateDispensaValue).not.toHaveBeenCalled(); // caminho governado não usa validação legada
  });

  it("tipo divergente do registro governado → FAIL-CLOSED", async () => {
    vi.mocked(db.resolveGovernedReference).mockResolvedValue({ referenceSetVersion: 1, setId: 5, entry: { ...GOVERNED_ENTRY, procurementType: "inexigibilidade" }, valueCents: null } as never);

    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await expect(caller.create({ ...base, type: "dispensa", canonicalLocator: "lei-14.133-2021/art-75/inc-I" })).rejects.toThrow(/divergente/i);
    expect(db.createDirectContract).not.toHaveBeenCalled();
  });

  it("readiness fail-closed: sem set ativo → create governado falha", async () => {
    vi.mocked(db.resolveGovernedReference).mockRejectedValue(new Error("LEGAL_REFERENCE_SET_MISSING"));

    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await expect(caller.create({ ...base, type: "dispensa", canonicalLocator: "lei-14.133-2021/art-75/inc-I" })).rejects.toThrow(/SET_MISSING/);
    expect(db.createDirectContract).not.toHaveBeenCalled();
  });

  it("versão esperada divergente da ativa → FAIL", async () => {
    vi.mocked(db.resolveGovernedReference).mockResolvedValue({ referenceSetVersion: 1, setId: 5, entry: GOVERNED_ENTRY, valueCents: 13098420 } as never);

    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await expect(caller.create({ ...base, type: "dispensa", canonicalLocator: "lei-14.133-2021/art-75/inc-I", referenceSetVersion: 2 })).rejects.toThrow(/vers[aã]o do reference set divergente/i);
  });
});

describe("A3-RD1 — create LEGADO", () => {
  it("usa legalArticleId + verificação do inciso exato com limite VIGENTE governado (DOC-MODELS §4); persiste governed = null; audita referenceMode=legacy", async () => {
    vi.mocked(db.getLegalArticleById).mockResolvedValue({ id: 7, article: "Art. 75, II", type: "dispensa" } as never);
    vi.mocked(assistant.checkLegacyDispensaValue).mockResolvedValue({ status: "ART75_VALOR", assessment: art75({ valueCents: 5000000 }) });

    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await caller.create({ ...base, value: 5000000, type: "dispensa", legalArticleId: 7, objectNature: "COMPRA" });

    expect(contractValidation.validateDispensaValue).not.toHaveBeenCalled(); // limites de 2021 NUNCA usados
    expect(vi.mocked(assistant.checkLegacyDispensaValue).mock.calls[0][0]).toMatchObject({ article: "Art. 75, II" });
    // natureza do objeto e tenant chegam à avaliação (inciso pela natureza; somatório escopado ao órgão)
    expect(vi.mocked(assistant.checkLegacyDispensaValue).mock.calls[0][3]).toMatchObject({ nature: "COMPRA", organizationId: 1 });
    const insert = vi.mocked(db.createDirectContract).mock.calls[0][0];
    expect(insert.legalArticleId).toBe(7);
    expect(insert.metadata).toMatchObject({ art75: { objectNature: "COMPRA", status: "DENTRO_DO_LIMITE", applicableInciso: "II" } });
    expect(insert.legalReferenceEntryId).toBeNull();
    const audit = vi.mocked(db.createDirectContractAuditLog).mock.calls[0][0];
    expect((audit.details as Record<string, unknown>).referenceMode).toBe("legacy");
    expect((audit.details as Record<string, unknown>).legacyValueCheck).toMatchObject({ status: "ART75_VALOR", assessment: { status: "DENTRO_DO_LIMITE" } });
  });
  it("compra sob o registro legado 'Art. 75, I' ⇒ recusa por inciso incompatível (nunca o limite do inciso I), nada persistido", async () => {
    vi.mocked(db.getLegalArticleById).mockResolvedValue({ id: 3, article: "Art. 75, I", type: "dispensa" } as never);
    vi.mocked(assistant.checkLegacyDispensaValue).mockResolvedValue({ status: "ART75_VALOR", assessment: art75({ declaredInciso: "I", nature: "COMPRA", valueCents: 10000000 }) });
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await expect(caller.create({ ...base, type: "dispensa", legalArticleId: 3, objectNature: "COMPRA" })).rejects.toThrow(/art\. 75, II/);
    expect(db.createDirectContract).not.toHaveBeenCalled();
  });
  it("valor ACIMA do limite vigente ⇒ recusa, nada persistido", async () => {
    vi.mocked(db.getLegalArticleById).mockResolvedValue({ id: 7, article: "Art. 75, II", type: "dispensa" } as never);
    vi.mocked(assistant.checkLegacyDispensaValue).mockResolvedValue({ status: "ART75_VALOR", assessment: art75({ valueCents: 7000000 }) });
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await expect(caller.create({ ...base, value: 7000000, type: "dispensa", legalArticleId: 7, objectNature: "COMPRA" })).rejects.toThrow(/não é inferior ao limite do art\. 75, II/);
    expect(db.createDirectContract).not.toHaveBeenCalled();
  });
  it("limite vigente NÃO verificado ⇒ cria o rascunho e registra a pendência na auditoria (nenhum teto presumido)", async () => {
    vi.mocked(db.getLegalArticleById).mockResolvedValue({ id: 7, article: "Art. 75, I", type: "dispensa" } as never);
    vi.mocked(assistant.checkLegacyDispensaValue).mockResolvedValue({ status: "ART75_VALOR", assessment: art75({ limit: { status: "indisponivel", reasonCode: "LEGAL_REFERENCE_SET_MISSING", reason: "x" } }) });
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await caller.create({ ...base, type: "dispensa", legalArticleId: 7 });
    const audit = vi.mocked(db.createDirectContractAuditLog).mock.calls[0][0];
    expect((audit.details as Record<string, unknown>).legacyValueCheck).toMatchObject({ status: "ART75_VALOR", assessment: { status: "LIMITE_NAO_VERIFICADO", blocking: false } });
  });
  it("artigo legado irreconhecível ⇒ recusa (fail-closed)", async () => {
    vi.mocked(db.getLegalArticleById).mockResolvedValue({ id: 7, article: "Art. 75, I", type: "dispensa" } as never);
    vi.mocked(assistant.checkLegacyDispensaValue).mockResolvedValue({ status: "ARTIGO_NAO_RECONHECIDO", reason: "inciso divergente" } as never);
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await expect(caller.create({ ...base, type: "dispensa", legalArticleId: 7 })).rejects.toThrow(/não reconhecida/);
    expect(db.createDirectContract).not.toHaveBeenCalled();
  });
});

describe("A3-RD1 — refine estrito (exatamente-um domínio)", () => {
  it("ambos os domínios → FAIL-CLOSED (nunca misturar IDs)", async () => {
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await expect(caller.create({ ...base, type: "dispensa", legalArticleId: 7, canonicalLocator: "lei-14.133-2021/art-75/inc-I" } as never)).rejects.toThrow();
    expect(db.createDirectContract).not.toHaveBeenCalled();
  });

  it("nenhum domínio → FAIL-CLOSED", async () => {
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await expect(caller.create({ ...base, type: "dispensa" } as never)).rejects.toThrow();
    expect(db.createDirectContract).not.toHaveBeenCalled();
  });
});

describe("DOC-MODELS P1-6 — update reavalia o art. 75 e protege metadata.art75", () => {
  const existing = (o: Record<string, unknown> = {}) => ({
    id: 77, organizationId: 1, createdBy: mockUser.id, status: "draft", type: "dispensa", value: 1000000,
    legalArticleId: null, legalReferenceLocator: "lei-14.133-2021/art-75/inc-II",
    metadata: { outro: 1, art75: { objectNature: "COMPRA", qualifiedEntity: null, status: "DENTRO_DO_LIMITE", applicableInciso: "II", asOfDate: "2026-12-01" } },
    ...o,
  });
  beforeEach(() => {
    vi.mocked(db.updateDirectContractForOrganization).mockResolvedValue({ id: 77 } as never);
  });

  it("cliente não sobrescreve metadata.art75 (sem mudança de valor, nada é reavaliado)", async () => {
    vi.mocked(db.getDirectContractByIdForOrganization).mockResolvedValue(existing() as never);
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await caller.update({ id: 77, data: { metadata: { outro: 2, art75: { status: "DENTRO_DO_LIMITE", objectNature: "OBRA_ENGENHARIA" } } } });
    const data = vi.mocked(db.updateDirectContractForOrganization).mock.calls[0][2] as { metadata: { outro: number; art75: { objectNature: string } } };
    expect(data.metadata.outro).toBe(2);
    expect(data.metadata.art75.objectNature).toBe("COMPRA");
    expect(assistant.assessArt75).not.toHaveBeenCalled();
  });

  it("valor novo acima do limite (governado) ⇒ recusa, nada persistido; somatório exclui o próprio registro", async () => {
    vi.mocked(db.getDirectContractByIdForOrganization).mockResolvedValue(existing() as never);
    vi.mocked(assistant.governedArt75Inciso).mockReturnValue("II");
    vi.mocked(assistant.assessArt75).mockResolvedValue(art75({ valueCents: 7000000 }));
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await expect(caller.update({ id: 77, data: { value: 7000000 } })).rejects.toThrow();
    expect(db.updateDirectContractForOrganization).not.toHaveBeenCalled();
    expect(vi.mocked(assistant.assessArt75).mock.calls[0][3]).toMatchObject({ nature: "COMPRA", organizationId: 1, excludeDirectContractId: 77 });
  });

  it("valor novo dentro do limite ⇒ atualiza e regrava a apuração do servidor", async () => {
    vi.mocked(db.getDirectContractByIdForOrganization).mockResolvedValue(existing() as never);
    vi.mocked(assistant.governedArt75Inciso).mockReturnValue("II");
    vi.mocked(assistant.assessArt75).mockResolvedValue(art75({ valueCents: 2000000 }));
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await caller.update({ id: 77, data: { value: 2000000 } });
    const data = vi.mocked(db.updateDirectContractForOrganization).mock.calls[0][2] as { metadata: { outro: number; art75: { status: string; asOfDate: string } } };
    expect(data.metadata.outro).toBe(1);
    expect(data.metadata.art75).toMatchObject({ status: "DENTRO_DO_LIMITE", objectNature: "COMPRA", asOfDate: "2026-12-12" });
  });

  it("legado: valor novo reavaliado pelo registro do catálogo; bloqueio recusa", async () => {
    vi.mocked(db.getDirectContractByIdForOrganization).mockResolvedValue(existing({ legalReferenceLocator: null, legalArticleId: 5 }) as never);
    vi.mocked(db.getLegalArticleById).mockResolvedValue({ id: 5, article: "Art. 75, II", inciso: "II", summary: "Dispensa em razão do valor — compras" } as never);
    vi.mocked(assistant.checkLegacyDispensaValue).mockResolvedValue({ status: "ART75_VALOR", assessment: art75({ valueCents: 7000000 }) });
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await expect(caller.update({ id: 77, data: { value: 7000000 } })).rejects.toThrow();
    expect(db.updateDirectContractForOrganization).not.toHaveBeenCalled();
  });

  it("unidade gestora declarada na edição: gravada pelo servidor em metadata.art75 e reavaliada (nunca coluna avulsa)", async () => {
    vi.mocked(db.getDirectContractByIdForOrganization).mockResolvedValue(existing() as never);
    vi.mocked(assistant.governedArt75Inciso).mockReturnValue("II");
    vi.mocked(assistant.assessArt75).mockResolvedValue(art75({ valueCents: 1000000 }));
    const caller = directContractsRouter.createCaller(makeContext(mockUser));
    await caller.update({ id: 77, data: { managingUnit: "  Fundo Municipal de Saúde " } });
    expect(vi.mocked(assistant.assessArt75).mock.calls[0][3]).toMatchObject({ managingUnit: "Fundo Municipal de Saúde", excludeDirectContractId: 77 });
    const data = vi.mocked(db.updateDirectContractForOrganization).mock.calls[0][2] as Record<string, unknown> & { metadata: { art75: { managingUnit: string } } };
    expect(data).not.toHaveProperty("managingUnit");
    expect(data.metadata.art75.managingUnit).toBe("Fundo Municipal de Saúde");
  });

  describe("data da reavaliação (achado 2): relevante × execução × evidência anterior", () => {
    const today = brasiliaDateIso();
    const withAsOf = (asOfDate: string | undefined, o: Record<string, unknown> = {}) => existing({
      metadata: { art75: { objectNature: "COMPRA", qualifiedEntity: null, status: "DENTRO_DO_LIMITE", applicableInciso: "II", ...(asOfDate ? { asOfDate } : {}), managingUnit: "Sec. Saúde" } },
      ...o,
    });
    const setup = (rec: unknown, assessment = art75({ valueCents: 1000000 })) => {
      vi.mocked(db.getDirectContractByIdForOrganization).mockResolvedValue(rec as never);
      vi.mocked(assistant.governedArt75Inciso).mockReturnValue("II");
      vi.mocked(assistant.assessArt75).mockImplementation(async (_i, _v, asOfDate) => ({ ...assessment, asOfDate }));
    };
    const saved = () => (vi.mocked(db.updateDirectContractForOrganization).mock.calls[0][2] as { metadata: { art75: Record<string, unknown> } }).metadata.art75;

    it("só a unidade muda (registro de 31/12/2025): reavalia em 2025-12-31, nunca com a data de hoje; anterior preservada; execução em evaluatedAt", async () => {
      setup(withAsOf("2025-12-31"));
      await directContractsRouter.createCaller(makeContext(mockUser)).update({ id: 77, data: { managingUnit: "Secretaria de Saúde" } });
      expect(vi.mocked(assistant.assessArt75).mock.calls[0][2]).toBe("2025-12-31");
      expect(saved()).toMatchObject({ asOfDate: "2025-12-31", evaluatedAt: today, managingUnit: "Secretaria de Saúde", reassessment: { reason: "MANAGING_UNIT_CHANGED" },
        previous: { asOfDate: "2025-12-31", managingUnit: "Sec. Saúde", status: "DENTRO_DO_LIMITE" } });
      const audit = vi.mocked(db.createDirectContractAuditLog).mock.calls.at(-1)![0] as { details: { art75Reassessment: Record<string, unknown> } };
      expect(audit.details.art75Reassessment).toMatchObject({ reason: "MANAGING_UNIT_CHANGED", asOfDate: "2025-12-31", previous: { managingUnit: "Sec. Saúde" } });
    });

    it("fronteira: registro de 01/01/2026 reavaliado em 2026-01-01", async () => {
      setup(withAsOf("2026-01-01"));
      await directContractsRouter.createCaller(makeContext(mockUser)).update({ id: 77, data: { managingUnit: "Secretaria de Saúde" } });
      expect(vi.mocked(assistant.assessArt75).mock.calls[0][2]).toBe("2026-01-01");
    });

    it("sem data registrada: usa a data de criação em Brasília (01/01 02:00 UTC ⇒ 31/12 do exercício anterior)", async () => {
      setup(withAsOf(undefined, { createdAt: new Date("2026-01-01T02:00:00Z") }));
      await directContractsRouter.createCaller(makeContext(mockUser)).update({ id: 77, data: { managingUnit: "Secretaria de Saúde" } });
      expect(vi.mocked(assistant.assessArt75).mock.calls[0][2]).toBe("2025-12-31");
    });

    it("parâmetro oficial do exercício pertinente indisponível ⇒ pendência registrada, edição não bloqueada, nenhum valor presumido", async () => {
      setup(withAsOf("2025-12-31"), art75({ limit: null }));
      await directContractsRouter.createCaller(makeContext(mockUser)).update({ id: 77, data: { managingUnit: "Secretaria de Saúde" } });
      expect(saved()).toMatchObject({ status: "LIMITE_NAO_VERIFICADO", asOfDate: "2025-12-31", previous: { status: "DENTRO_DO_LIMITE" } });
    });

    it("mudança de VALOR é nova avaliação na data corrente (comportamento mantido) com a anterior preservada", async () => {
      setup(withAsOf("2025-12-31"));
      await directContractsRouter.createCaller(makeContext(mockUser)).update({ id: 77, data: { value: 1200000 } });
      expect(vi.mocked(assistant.assessArt75).mock.calls[0][2]).toBe(today);
      expect(saved()).toMatchObject({ asOfDate: today, reassessment: { reason: "VALUE_CHANGED" }, previous: { asOfDate: "2025-12-31" } });
    });
  });
});
