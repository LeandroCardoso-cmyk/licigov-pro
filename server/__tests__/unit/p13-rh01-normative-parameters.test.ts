/**
 * RH-01 (re-homologação após Prompt 11.2) — GOV-053/054/055, IA-044/045/046/047/048: limites legais resolvidos de forma
 * DETERMINÍSTICA no conjunto de referência governado (fonte, vigência, data de referência), distintos dos valores
 * factuais do processo; insuficiência declarada quando não há parâmetro verificado; marcação [REVISAR] correta.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("../../db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../db")>();
  return { ...actual, resolveGovernedReference: vi.fn() };
});

import * as db from "../../db";
import { LegalReferenceError } from "../../domain/legalReference/readiness";
import { LEGAL_REFERENCE_V1_META, LEGAL_REFERENCE_V1_OVERRIDES } from "../../domain/legalReference/manifestV1";
import { resolveNormativeLimit } from "../../services/legalFrameworkAssistant";
import { compareWithNormativeLimit, describeNormativeLimit } from "../../services/directProcurementService";
import { flagUndeclaredFacts, justificationTaskInstructions, type JustificationProcessFacts } from "../../domain/directProcurementJustificationSuggestion";

const LOC = "lei-14.133-2021/art-75/inc-II";
const DECREE = LEGAL_REFERENCE_V1_META.decree_source;

/** Repositório governado simulado por exercício: 2026 (Decreto 12.807/2025) e um exercício FUTURO hipotético (prova de não-hardcode). */
function mockRepository() {
  vi.mocked(db.resolveGovernedReference).mockImplementation(async (locator: string, asOfDate: string) => {
    if (asOfDate < "2026-01-01") throw new LegalReferenceError("LEGAL_REFERENCE_VERSION_GAP", "sem set vigente");
    const future = asOfDate >= "2027-01-01";
    return {
      referenceSetVersion: future ? 2 : 1, setId: future ? 2 : 1,
      entry: { canonicalDisplay: "Art. 75, II, da Lei nº 14.133/2021", canonicalLocator: locator } as never,
      valueCents: future ? 6800000 : 6549211,
      override: {
        canonicalLocator: locator, valueCents: future ? 6800000 : 6549211,
        effectiveFrom: future ? "2027-01-01" : "2026-01-01", effectiveTo: future ? null : "2026-12-31",
        sourceIdentifier: future ? "Decreto hipotético de teste (exercício 2027)" : DECREE.identifier,
        sourceUrl: future ? "https://exemplo.invalid/decreto-2027" : DECREE.url,
      } as never,
    };
  });
}

describe("RH-01 / GOV-053 / GOV-055 / IA-048 — parâmetro normativo resolvido no conjunto governado", () => {
  beforeEach(() => { vi.mocked(db.resolveGovernedReference).mockReset(); });

  it("o conjunto V1 instalado carrega o limite do art. 75, II do Decreto 12.807/2025 (fonte oficial, vigência 2026)", () => {
    expect(LEGAL_REFERENCE_V1_OVERRIDES.find((o) => o.canonicalLocator === LOC)?.valueCents).toBe(6549211);
    expect(LEGAL_REFERENCE_V1_META.effectiveFrom).toBe("2026-01-01");
    expect(DECREE.identifier).toMatch(/12\.807/);
    expect(DECREE.url).toBe("https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/decreto/d12807.htm");
  });

  it("2026: verificado com valor, ato, vigência e data de referência", async () => {
    mockRepository();
    const l = await resolveNormativeLimit(LOC, "2026-12-04");
    expect(l).toMatchObject({ status: "verificado", valueCents: 6549211, effectiveFrom: "2026-01-01", sourceIdentifier: DECREE.identifier, asOfDate: "2026-12-04" });
    const text = describeNormativeLimit(l);
    expect(text).toContain("R$ 65.492,11");
    expect(text).toContain("04/12/2026");
    expect(text).toContain("12.807");
    expect(text).not.toContain("50.000");
  });

  it("exercício diferente: o valor acompanha o conjunto vigente na data (sem constante no código)", async () => {
    mockRepository();
    const l = await resolveNormativeLimit(LOC, "2027-03-10");
    expect(l).toMatchObject({ status: "verificado", valueCents: 6800000, referenceSetVersion: 2 });
  });

  it("exercício sem conjunto verificado (2025) ⇒ insuficiência declarada, SEM valor inventado", async () => {
    mockRepository();
    const l = await resolveNormativeLimit(LOC, "2025-06-30");
    expect(l.status).toBe("indisponivel");
    expect(describeNormativeLimit(l)).toMatch(/NÃO VERIFICADO/);
    expect(describeNormativeLimit(l)).not.toMatch(/R\$/);
    expect(compareWithNormativeLimit(l, 6110).status).toBe("indisponivel");
  });

  it("sem conjunto ativo / dispositivo sem limite / override sem fonte", async () => {
    vi.mocked(db.resolveGovernedReference).mockRejectedValueOnce(new LegalReferenceError("LEGAL_REFERENCE_SET_MISSING", "x"));
    expect((await resolveNormativeLimit(LOC, "2026-05-01")).status).toBe("indisponivel");
    vi.mocked(db.resolveGovernedReference).mockResolvedValueOnce({ referenceSetVersion: 1, setId: 1, entry: { canonicalDisplay: "Art. 74, I" } as never, valueCents: null, override: null });
    expect((await resolveNormativeLimit("lei-14.133-2021/art-74/inc-I", "2026-05-01")).status).toBe("sem_limite");
    vi.mocked(db.resolveGovernedReference).mockResolvedValueOnce({ referenceSetVersion: 1, setId: 1, entry: { canonicalDisplay: "Art. 75, II" } as never, valueCents: 6549211, override: null });
    expect((await resolveNormativeLimit(LOC, "2026-05-01")).status).toBe("indisponivel");
  });

  it("conferência do valor FACTUAL contra o parâmetro NORMATIVO", async () => {
    mockRepository();
    const l = await resolveNormativeLimit(LOC, "2026-12-04");
    expect(compareWithNormativeLimit(l, 6110).status).toBe("dentro");
    expect(compareWithNormativeLimit(l, 65492.12).status).toBe("acima");
    expect(compareWithNormativeLimit(l, 65492.11).status).toBe("acima"); // "valores inferiores": igual ao limite não cabe
    expect(compareWithNormativeLimit(l, 65492.10).status).toBe("dentro");
    expect(compareWithNormativeLimit(l, null).status).toBe("sem_valor");
  });
});

const BASE: JustificationProcessFacts = {
  processNumber: "002/2026", object: "Aquisição de materiais de limpeza e higiene", procurementType: "dispensa", procedureType: "eletronico",
  legalBasis: "Art. 75, II", referenceValue: null, referenceValueOrigin: null, proposalCount: 3,
  proposals: [{ supplierName: "Fornecedor Alfa", value: 5920 }, { supplierName: "Fornecedor Beta", value: 5915 }, { supplierName: "Fornecedor Gama", value: 6000 }],
  items: [{ description: "Detergente neutro", quantity: 200, unit: "UN" }, { description: "Papel toalha", quantity: 100, unit: "PCT" }],
  priceResearch: { nature: "demonstrativa", quoteCount: 5, itemCount: 5, totals: { media: 6110, mediana: 6110, menor_preco: 6110 }, detail: "" },
  normativeParameters: [{ status: "verificado", valueCents: 6549211, text: "R$ 65.492,11 — limite de Art. 75, II, da Lei nº 14.133/2021 vigente em 04/12/2026 (Decreto nº 12.807, de 29 de dezembro de 2025; vigência desde 01/01/2026)" }],
};

describe("RH-01 / GOV-054 — parâmetro normativo × valor factual na marcação [REVISAR]", () => {
  it("limite VERIFICADO citado corretamente não é marcado como 'valor que não consta do processo'", () => {
    const r = flagUndeclaredFacts("A contratação observa o limite de R$ 65.492,11 do art. 75, II.", BASE);
    expect(r.flagged).toBe(0);
    expect(r.text).not.toContain("[REVISAR");
  });

  it("limite DESATUALIZADO (R$ 50.000,00) recebe marcador NORMATIVO, não factual", () => {
    const r = flagUndeclaredFacts("Valor abaixo do limite de R$ 50.000,00 previsto no art. 75, II.", BASE);
    expect(r.flagged).toBe(1);
    expect(r.text).toContain("R$ 50.000,00 [REVISAR: não confere com o limite legal vigente verificado]");
    expect(r.text).not.toContain("valor não consta do processo");
  });

  it("sem parâmetro verificado: limite citado ⇒ 'limite legal vigente não verificado'", () => {
    const f = { ...BASE, normativeParameters: [{ status: "indisponivel" as const, valueCents: null, text: "limite legal vigente em 30/06/2025 NÃO VERIFICADO" }] };
    const r = flagUndeclaredFacts("Dentro do limite de R$ 65.492,11.", f);
    expect(r.text).toContain("[REVISAR: limite legal vigente não verificado no conjunto de referência]");
  });

  it("valores factuais conhecidos (propostas, totais da pesquisa) não são marcados; valor inventado é", () => {
    const r = flagUndeclaredFacts("Propostas de R$ 5.920,00, R$ 5.915,00 e R$ 6.000,00; pesquisa demonstrativa de R$ 6.110,00. Economia de R$ 1.234,00.", BASE);
    expect(r.flagged).toBe(1);
    expect(r.text).toContain("R$ 1.234,00 [REVISAR: valor não consta do processo]");
  });
});

describe("RH-01 / IA-044–047 — instruções contextualizadas", () => {
  const txt = justificationTaskInstructions(BASE);
  it("separa parâmetros normativos dos fatos e exige o parâmetro verificado para limites", () => {
    expect(txt).toContain("PARÂMETROS NORMATIVOS");
    expect(txt.indexOf("PARÂMETROS NORMATIVOS")).toBeGreaterThan(txt.indexOf("FATOS DECLARADOS"));
    expect(txt).toContain("R$ 65.492,11");
    expect(txt).toMatch(/NUNCA use valor de memória/);
    expect(txt).not.toContain("50.000");
  });
  it("leva itens, quantitativos, propostas e a pesquisa demonstrativa com a ressalva", () => {
    expect(txt).toContain("Detergente neutro — 200 UN");
    expect(txt).toContain("Fornecedor Beta (R$ 5.915,00, valor declarado na proposta)");
    expect(txt).toMatch(/DEMONSTRATIVA.*NÃO constitui pesquisa de preços oficial/);
    expect(txt).toContain("R$ 6.110,00");
  });
  it("benefícios sem presunção e alternativas concretas", () => {
    expect(txt).toMatch(/NÃO presuma situações não informadas \(ex\.: falta ou reposição de estoque/);
    expect(txt).toMatch(/alternatives: analise alternativas CONCRETAS/);
  });
  it("sem parâmetro aplicável / sem itens / sem pesquisa: declara a ausência", () => {
    const t = justificationTaskInstructions({ ...BASE, normativeParameters: [], items: [], priceResearch: null, procurementType: "inexigibilidade", legalBasis: "Art. 74, III, f" });
    expect(t).toContain("Nenhum parâmetro normativo de valor aplicável");
    expect(t).toContain("Itens e quantitativos: NÃO REGISTRADOS");
    expect(t).toContain("Pesquisa de preços: NÃO REGISTRADA");
  });
});
