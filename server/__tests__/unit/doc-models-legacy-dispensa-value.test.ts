/**
 * DOC-MODELS (pós-#389) — dispensa em razão do valor (Lei 14.133/2021, art. 75, I e II), caminho legado e governado.
 * Valores de 2026 do Decreto nº 12.807/2025 (fixture; o produto sempre os resolve do conjunto governado):
 * art. 75, I = R$ 130.984,20; II = R$ 65.492,11; § 7º = R$ 10.478,74.
 */
import { describe, expect, it } from "vitest";
import {
  assessArt75Value, priorSums, recordedNature, ART75_NATURE_INCISO, type Art75Input, type Art75Parameter,
} from "../../domain/legalReference/art75ValueAssessment";
import {
  correctLegacyLegalArticle, legacyCheckBlocks, legacyDispensaLimitRule, legacyDispensaValueMessage,
} from "../../domain/legalReference/legacyDispensaValue";

const SRC = "Decreto nº 12.807/2025";
const p = (valueCents: number, effectiveFrom = "2026-01-01"): Art75Parameter => ({ status: "verificado", valueCents, effectiveFrom, sourceIdentifier: SRC });
const I_2026 = p(13098420);
const II_2026 = p(6549211);
const P7_2026 = p(1047874);

const input = (o: Partial<Art75Input>): Art75Input => ({
  declaredInciso: "II", nature: "COMPRA", valueCents: 1000000, asOfDate: "2026-12-12", limit: II_2026, par7: null,
  priorSameNatureCents: 0, priorUnclassifiedCents: 0, qualifiedEntity: null, managingUnit: "UG sintética", ...o,
});

describe("natureza do objeto ⇒ inciso (nunca o limite do inciso I para compras/serviços comuns)", () => {
  it("mapa legal: obras/serviços de engenharia e manutenção de veículos ⇒ I; compras e outros serviços ⇒ II", () => {
    expect(ART75_NATURE_INCISO).toEqual({ OBRA_ENGENHARIA: "I", SERVICO_ENGENHARIA: "I", MANUTENCAO_VEICULOS: "I", COMPRA: "II", OUTRO_SERVICO: "II" });
  });
  it("compra de R$ 100 mil sob o registro 'Art. 75, I' ⇒ INCISO_INCOMPATIVEL (antes: aceita pelo limite do inciso I, ~R$ 131 mil)", () => {
    const a = assessArt75Value(input({ declaredInciso: "I", nature: "COMPRA", valueCents: 10000000, limit: I_2026 }));
    expect(a).toMatchObject({ status: "INCISO_INCOMPATIVEL_COM_NATUREZA", blocking: true, positive: false, applicableInciso: "II" });
    expect(a.pendencias[0]).toMatch(/art\. 75, II/);
  });
  it("outro serviço sob o inciso I ⇒ incompatível; serviço de engenharia sob o II ⇒ incompatível", () => {
    expect(assessArt75Value(input({ declaredInciso: "I", nature: "OUTRO_SERVICO" })).status).toBe("INCISO_INCOMPATIVEL_COM_NATUREZA");
    expect(assessArt75Value(input({ declaredInciso: "II", nature: "SERVICO_ENGENHARIA" })).status).toBe("INCISO_INCOMPATIVEL_COM_NATUREZA");
  });
  it("natureza não classificada ⇒ pendência sem enquadramento positivo e SEM bloquear a minuta", () => {
    const a = assessArt75Value(input({ nature: null, limit: null }));
    expect(a).toMatchObject({ status: "NATUREZA_NAO_CLASSIFICADA", blocking: false, positive: false, limitCents: null });
  });
});

describe("fronteira — comparação ESTRITA ('valores inferiores a')", () => {
  it("inciso II: 6.549.210 ⇒ dentro; 6.549.211 (igual) ⇒ acima; 6.549.212 ⇒ acima", () => {
    expect(assessArt75Value(input({ valueCents: 6549210 })).status).toBe("DENTRO_DO_LIMITE");
    expect(assessArt75Value(input({ valueCents: 6549211 }))).toMatchObject({ status: "ACIMA_DO_LIMITE", blocking: true });
    expect(assessArt75Value(input({ valueCents: 6549212 })).status).toBe("ACIMA_DO_LIMITE");
  });
  it("inciso I: obra de 13.098.419 ⇒ dentro; 13.098.420 ⇒ acima", () => {
    const o = { declaredInciso: "I" as const, nature: "OBRA_ENGENHARIA" as const, limit: I_2026 };
    expect(assessArt75Value(input({ ...o, valueCents: 13098419 })).status).toBe("DENTRO_DO_LIMITE");
    expect(assessArt75Value(input({ ...o, valueCents: 13098420 })).status).toBe("ACIMA_DO_LIMITE");
  });
  it("valor não inteiro em centavos ⇒ erro (precisão determinística)", () => {
    expect(() => assessArt75Value(input({ valueCents: 100.5 }))).toThrow(/centavos/);
  });
});

describe("vigência e ausência de parâmetro", () => {
  it("2027 com valor de 2026 ⇒ LIMITE_NAO_VERIFICADO (nunca reutiliza exercício anterior em silêncio)", () => {
    const a = assessArt75Value(input({ asOfDate: "2027-02-01", valueCents: 100 }));
    expect(a).toMatchObject({ status: "LIMITE_NAO_VERIFICADO", blocking: false, positive: false });
    expect(a.pendencias[0]).toMatch(/ANNUAL_UPDATE_NOT_CONFIRMED/);
  });
  it("conjunto indisponível ⇒ pendência sem limite presumido", () => {
    const a = assessArt75Value(input({ limit: { status: "indisponivel", reasonCode: "LEGAL_REFERENCE_SET_MISSING", reason: "sem conjunto ativo" } }));
    expect(a).toMatchObject({ status: "LIMITE_NAO_VERIFICADO", limitCents: null });
    expect(a.pendencias[0]).toMatch(/Nenhum limite foi presumido/);
  });
});

describe("§ 1º somatório, § 2º duplicação e § 7º manutenção de veículos", () => {
  it("somatório da mesma natureza que atinge o limite ⇒ pendência de possível fracionamento (não bloqueia: 'mesmo ramo' é conferência humana)", () => {
    const a = assessArt75Value(input({ valueCents: 3000000, priorSameNatureCents: 4000000 }));
    expect(a).toMatchObject({ status: "SOMATORIO_PENDENTE", blocking: false, positive: false, summation: "APLICADA", aggregateCents: 7000000 });
  });
  it("dispensas do exercício sem natureza registrada que, somadas, atingem o limite ⇒ pendência", () => {
    expect(assessArt75Value(input({ valueCents: 3000000, priorSameNatureCents: 0, priorUnclassifiedCents: 3600000 })).status).toBe("SOMATORIO_PENDENTE");
  });
  it("somatório não apurado ⇒ pendência", () => {
    expect(assessArt75Value(input({ priorSameNatureCents: null }))).toMatchObject({ status: "SOMATORIO_PENDENTE", summation: "NAO_APURADA" });
  });
  it("§ 2º: limite duplicado pela condição DECLARADA de consórcio, registrada como a conferir", () => {
    const a = assessArt75Value(input({ valueCents: 10000000, qualifiedEntity: "CONSORCIO_PUBLICO" }));
    expect(a).toMatchObject({ status: "DENTRO_DO_LIMITE", limitCents: 13098422, doubledBy: "CONSORCIO_PUBLICO" });
    expect(a.pendencias.join(" ")).toMatch(/DECLARADA/);
  });
  it("§ 7º: manutenção de veículos até R$ 10.478,74 fica fora do somatório, mas segue no inciso I e no seu limite", () => {
    const o = { declaredInciso: "I" as const, nature: "MANUTENCAO_VEICULOS" as const, limit: I_2026, par7: P7_2026, priorSameNatureCents: 13000000 };
    expect(assessArt75Value(input({ ...o, valueCents: 1047874 }))).toMatchObject({ status: "DENTRO_DO_LIMITE", summation: "DISPENSADA_PAR7" });
    expect(assessArt75Value(input({ ...o, valueCents: 1047875 }))).toMatchObject({ status: "SOMATORIO_PENDENTE", summation: "APLICADA" });
  });
  it("§ 7º não é fundamento autônomo: compra até o valor do § 7º no inciso II não ganha exceção", () => {
    const a = assessArt75Value(input({ nature: "COMPRA", valueCents: 500000, par7: P7_2026, priorSameNatureCents: 6100000 }));
    expect(a).toMatchObject({ status: "SOMATORIO_PENDENTE", summation: "APLICADA" });
  });
  it("§ 7º indisponível ⇒ somatório aplicado normalmente, com pendência registrada", () => {
    const a = assessArt75Value(input({ declaredInciso: "I", nature: "MANUTENCAO_VEICULOS", limit: I_2026, par7: { status: "indisponivel", reasonCode: "LEGAL_REFERENCE_UNSUPPORTED", reason: "fora da cobertura" }, valueCents: 500000 }));
    expect(a).toMatchObject({ status: "DENTRO_DO_LIMITE", summation: "APLICADA" });
    expect(a.pendencias.join(" ")).toMatch(/§ 7º, não verificado/);
  });
  it("priorSums soma por classe; históricos sem natureza do mesmo inciso (ou de registro legado misto) contam como não classificados", () => {
    const rows = [
      { valueCents: 100, inciso: "II" as const, nature: "COMPRA" as const },
      { valueCents: 200, inciso: "II" as const, nature: "OUTRO_SERVICO" as const },
      { valueCents: 300, inciso: null, nature: null },
      { valueCents: 400, inciso: "I" as const, nature: null },
    ];
    expect(priorSums(rows, "COMPRA")).toEqual({ sameNatureCents: 100, unclassifiedCents: 300, sameIncisoOtherClassesCents: 200 });
    expect(recordedNature({ art75: { objectNature: "COMPRA" } })).toBe("COMPRA");
    expect(recordedNature({ art75: { objectNature: "X" } })).toBeNull();
  });
});

describe("guardas normativas do § 1º — unidade gestora, ramo entre classes e ausência de natureza", () => {
  const o = { nature: "COMPRA" as const, valueCents: 3000000 };
  it("tenant ≠ unidade gestora: sem unidade gestora declarada não há enquadramento positivo (pendência, sem bloquear)", () => {
    for (const managingUnit of [null, undefined, "   "]) {
      const a = assessArt75Value(input({ ...o, managingUnit }));
      expect(a).toMatchObject({ status: "SOMATORIO_PENDENTE", positive: false, blocking: false });
      expect(a.pendencias.join(" ")).toMatch(/Unidade gestora não informada/);
    }
    expect(assessArt75Value(input({ ...o, managingUnit: "UG sintética" }))).toMatchObject({ status: "DENTRO_DO_LIMITE", positive: true });
  });
  it("§ 7º (manutenção de veículos até o valor do parágrafo) dispensa o somatório e não depende da unidade gestora", () => {
    const a = assessArt75Value(input({ declaredInciso: "I", nature: "MANUTENCAO_VEICULOS", valueCents: 1000000, limit: I_2026, par7: P7_2026, managingUnit: null }));
    expect(a).toMatchObject({ status: "DENTRO_DO_LIMITE", summation: "DISPENSADA_PAR7" });
  });
  it("mesmo ramo em outra classe do mesmo inciso: soma do inciso atingindo o limite ⇒ pendência (nunca positivo)", () => {
    const a = assessArt75Value(input({ ...o, priorSameNatureCents: 3000000, priorUnclassifiedCents: 0, priorSameIncisoOtherClassesCents: 6000000 }));
    expect(a).toMatchObject({ status: "SOMATORIO_PENDENTE", positive: false, blocking: false, aggregateCents: 12000000 });
    expect(a.pendencias.join(" ")).toMatch(/MESMO ramo de atividade em outra classe/);
    expect(assessArt75Value(input({ ...o, priorSameNatureCents: 3000000, priorSameIncisoOtherClassesCents: 500000 })).status).toBe("DENTRO_DO_LIMITE");
  });
  it("unidade gestora é texto DECLARADO, não identidade: nenhum registro do órgão é excluído por divergência de unidade", () => {
    const rows = [
      { valueCents: 4000000, inciso: "II" as const, nature: "COMPRA" as const, managingUnit: "Sec. Saúde" }, // mesma unidade real, outra grafia
      { valueCents: 1000, inciso: "II" as const, nature: "COMPRA" as const, managingUnit: "Administração direta" }, // outra unidade declarada (não verificada)
      { valueCents: 10, inciso: "II" as const, nature: "COMPRA" as const, managingUnit: null }, // histórico sem unidade
      { valueCents: 20, inciso: "II" as const, nature: "OUTRO_SERVICO" as const, managingUnit: "SECRETARIA DE SAUDE" },
    ];
    expect(priorSums(rows, "COMPRA")).toEqual({ sameNatureCents: 4001010, unclassifiedCents: 0, sameIncisoOtherClassesCents: 20 });
  });
  it("cenário do Owner: R$ 40 mil em 'Sec. Saúde' + R$ 35 mil em 'Secretaria de Saúde' = R$ 75 mil ⇒ pendência, nunca positivo", () => {
    const sums = priorSums([{ valueCents: 4000000, inciso: "II" as const, nature: "COMPRA" as const, managingUnit: "Sec. Saúde" }], "COMPRA");
    const a = assessArt75Value(input({ valueCents: 3500000, priorSameNatureCents: sums.sameNatureCents, priorUnclassifiedCents: sums.unclassifiedCents,
      priorSameIncisoOtherClassesCents: sums.sameIncisoOtherClassesCents, managingUnit: "Secretaria de Saúde" }));
    expect(a).toMatchObject({ status: "SOMATORIO_PENDENTE", positive: false, blocking: false, aggregateCents: 7500000 });
  });
  it("fronteira do somatório (II = R$ 65.492,11): imediatamente inferior ⇒ dentro; igual ⇒ pendência; superior ⇒ pendência (nunca bloqueio pelo somatório)", () => {
    const at = (prior: number) => assessArt75Value(input({ valueCents: 1000000, priorSameNatureCents: prior }));
    expect(at(6549211 - 1000000 - 1)).toMatchObject({ status: "DENTRO_DO_LIMITE", positive: true, aggregateCents: 6549210 });
    expect(at(6549211 - 1000000)).toMatchObject({ status: "SOMATORIO_PENDENTE", positive: false, blocking: false, aggregateCents: 6549211 });
    expect(at(6549211 - 1000000 + 1)).toMatchObject({ status: "SOMATORIO_PENDENTE", positive: false, blocking: false });
  });
  it("unidade declarada mas não validada: a mensagem do positivo registra a declaração e que nenhuma unidade foi excluída", () => {
    const a = assessArt75Value(input({ managingUnit: "Secretaria de Saúde" }));
    expect(a.positive).toBe(true);
    expect(a.pendencias.join(" ")).toMatch(/Unidade gestora declarada: "Secretaria de Saúde".*nenhuma foi excluída/);
  });
  it("sem natureza: nunca enquadramento positivo, abaixo do teto declarado inclusive (qualquer valor, § 2º, 2027, parâmetro indisponível)", () => {
    const cases: Partial<Art75Input>[] = [
      { valueCents: 1 }, { valueCents: 6549210 }, { valueCents: 13098419, qualifiedEntity: "CONSORCIO_PUBLICO" },
      { asOfDate: "2027-01-10" }, { limit: null }, { priorSameNatureCents: 0, managingUnit: "UG sintética" },
    ];
    for (const c of cases) {
      const a = assessArt75Value(input({ nature: null, ...c }));
      expect(a.positive).toBe(false);
      expect(a.status).toBe("NATUREZA_NAO_CLASSIFICADA");
    }
    expect(assessArt75Value(input({ nature: null, valueCents: 6549211 }))).toMatchObject({ status: "ACIMA_DO_LIMITE", blocking: true, positive: false });
  });
});

describe("caminho legado — leitura do catálogo", () => {
  it("I e II ⇒ incisos de valor (normalizador semântico); demais incisos do art. 75 ⇒ fundamento sob revisão (sem afirmar 'sem limite')", () => {
    expect(legacyDispensaLimitRule({ article: "Art. 75, I", inciso: "I" })).toMatchObject({ kind: "VALUE_INCISO", inciso: "I" });
    expect(legacyDispensaLimitRule({ article: "art 75 ii" })).toMatchObject({ kind: "VALUE_INCISO", inciso: "II" });
    for (const inc of ["III", "IV", "VIII", "XII", "XIII"]) expect(legacyDispensaLimitRule({ article: `Art. 75, ${inc}`, inciso: inc })).toEqual({ kind: "LEGACY_UNDER_REVIEW", inciso: inc });
    expect(legacyDispensaLimitRule({ article: "Art. 74, I" }).kind).toBe("UNRECOGNIZED");
    expect(legacyDispensaLimitRule({ article: "Art. 75, I", inciso: "III" }).kind).toBe("UNRECOGNIZED");
  });
  it("bloqueio só para o comprovadamente incorreto; pendências não bloqueiam", () => {
    const incompat = assessArt75Value(input({ declaredInciso: "I", nature: "COMPRA" }));
    expect(legacyCheckBlocks({ status: "ART75_VALOR", assessment: incompat })).toBe(true);
    expect(legacyCheckBlocks({ status: "ART75_VALOR", assessment: assessArt75Value(input({ nature: null })) })).toBe(false);
    expect(legacyCheckBlocks({ status: "FUNDAMENTO_LEGADO_SOB_REVISAO", inciso: "VIII" })).toBe(false);
    expect(legacyCheckBlocks({ status: "ARTIGO_NAO_RECONHECIDO", reason: "x" })).toBe(true);
    expect(legacyDispensaValueMessage({ status: "FUNDAMENTO_LEGADO_SOB_REVISAO", inciso: "VIII" }, 1)).toMatch(/sob revisão jurídica/);
  });
  it("correção NA LEITURA do registro misto 'Art. 75, I' (sem escrita no banco): I ou II pela natureza, sem teto próprio", () => {
    const legacy = { id: 7, article: "Art. 75, I", inciso: "I", summary: "Contratação de até R$ 50.000 (serviços e compras) ou R$ 100.000 (obras e serviços de engenharia)", description: "…", valueLimit: 10000000 };
    expect(legacyDispensaLimitRule(legacy)).toEqual({ kind: "VALUE_BY_NATURE" });
    const c = correctLegacyLegalArticle(legacy);
    expect(c).toMatchObject({ id: 7, article: "Art. 75, I", valueLimit: null });
    expect(c.summary).toMatch(/I ou II conforme a natureza do objeto/);
    expect(legacyDispensaLimitRule(c)).toEqual({ kind: "VALUE_BY_NATURE" }); // idempotente na releitura
    expect(legacy.valueLimit).toBe(10000000); // original intacto
    // registro novo do seed (inciso I próprio) permanece só inciso I
    expect(legacyDispensaLimitRule({ article: "Art. 75, I", inciso: "I", summary: "Dispensa em razão do valor — obras e serviços de engenharia" })).toMatchObject({ kind: "VALUE_INCISO", inciso: "I" });
    expect(correctLegacyLegalArticle({ article: "Art. 75, VIII", inciso: "VIII", summary: "Imóvel", description: "", valueLimit: null }).summary).toMatch(/^\[Sob revisão jurídica/);
    expect(correctLegacyLegalArticle({ article: "Art. 74, I", inciso: "I", summary: "Exclusivo", description: "", valueLimit: null }).summary).toBe("Exclusivo");
  });
});
