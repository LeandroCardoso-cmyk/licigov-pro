/**
 * LEGAL-READINESS-2027-01 — referência V2 (candidata), virada de exercício e fronteiras de valor.
 * Os valores aqui são os do anexo da Portaria MGI nº 10.379/2026 e do Decreto nº 12.807/2025, escritos à mão de propósito: é a conferência
 * independente da tabela do manifesto.
 */
import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it, vi } from "vitest";
import { LEGAL_REFERENCE_V1_ENTRIES, LEGAL_REFERENCE_V1_META, LEGAL_REFERENCE_V1_OVERRIDES, computeManifestHashes } from "../../domain/legalReference/manifestV1";
import { LEGAL_REFERENCE_V2_ENTRIES, LEGAL_REFERENCE_V2_META, LEGAL_REFERENCE_V2_OVERRIDES, LEGAL_REFERENCE_V2_VALUES, computeManifestHashesV2, coverageManifestObjectV2, manifestValueOn } from "../../domain/legalReference/manifestV2";
import { annualValueIssue, lastDayOfWindow } from "../../domain/legalReference/readiness";
import { supersessionIssues } from "../../domain/legalReference/referenceSetSupersession";
import { assessLc123Exclusivity, LC123_REVIEW_POINTS, type ResolvedArt75Limit } from "../../domain/legalReference/lc123Exclusivity";
import { assessLc123ForProcessItems } from "../../services/lc123ExclusivityService";
import type { NormativeLimit } from "../../services/legalFrameworkAssistant";
import { valueLimitNotice } from "../../services/directContractPackage";
import { buildOfficialKnowledgeCorpus } from "../../services/officialCorpus/officialCorpusBuilder";
import { resolveInstitutionalContext } from "../../domain/institutionalIntegration/institutionalContextResolver";
import { CATALOGUE_ONLY_SOURCES } from "../../domain/officialCorpus/retrievalEligibility";
import { lc123DateLabel, lc123LimitsLabel } from "../../../client/src/lib/lc123View";
import { brasiliaDateIso } from "../../domain/brazilianDateTime";
import { parseInstallVersion } from "../../../scripts/install-reference-data";

const L = "lei-14.133-2021";
const OFFICIAL: Record<string, [number, number]> = {
  [`${L}/art-6/inc-XXII`]: [26_196_842_104, 27_526_874_115],
  [`${L}/art-37/par-2`]: [39_295_263, 41_290_311],
  [`${L}/art-70/inc-III`]: [39_295_263, 41_290_311],
  [`${L}/art-75/inc-I`]: [13_098_420, 13_763_436],
  [`${L}/art-75/inc-II`]: [6_549_211, 6_881_719],
  [`${L}/art-75/inc-IV/al-c`]: [39_295_263, 41_290_311],
  [`${L}/art-75/par-7`]: [1_047_874, 1_101_075],
  [`${L}/art-95/par-2`]: [1_309_841, 1_376_343],
  [`${L}/art-184-A`]: [164_643_090, 173_002_135],
};
const I = `${L}/art-75/inc-I`, II = `${L}/art-75/inc-II`;

/** Resolvedor de teste com a mesma regra anual do serviço, sobre o manifesto V2 (não é a referência ativa). */
const limit = async (locator: string, date: string): Promise<NormativeLimit> => {
  const v = manifestValueOn(locator, date);
  const issue = v && annualValueIssue({ effectiveFrom: v.effectiveFrom, sourceIdentifier: v.source.identifier }, date);
  return !v || issue ? { status: "indisponivel", reasonCode: "X", message: issue ?? "sem valor" } as unknown as NormativeLimit
    : { status: "verificado", valueCents: v.valueCents, effectiveFrom: v.effectiveFrom, effectiveTo: v.effectiveTo, sourceIdentifier: v.source.identifier, sourceUrl: v.source.url } as unknown as NormativeLimit;
};
const resolved = (locator: string, date: string): ResolvedArt75Limit => {
  const v = manifestValueOn(locator, date)!;
  return { status: "verificado", valueCents: v.valueCents, effectiveFrom: v.effectiveFrom, effectiveTo: v.effectiveTo, sourceIdentifier: v.source.identifier, sourceUrl: v.source.url };
};
const assess = (itemValueCents: number, legalDate: string) =>
  assessLc123Exclusivity({ itemValueCents, legalDate, legalDateKind: "PUBLICACAO_EDITAL", art75I: resolved(I, legalDate), art75II: resolved(II, legalDate) });

describe("manifesto V2", () => {
  it("nove dispositivos × dois exercícios, em centavos exatos e com o ato de cada ano", () => {
    expect(LEGAL_REFERENCE_V2_VALUES).toHaveLength(18);
    for (const [locator, [v2026, v2027]] of Object.entries(OFFICIAL)) {
      expect(manifestValueOn(locator, "2026-01-01")?.valueCents, locator).toBe(v2026);
      expect(manifestValueOn(locator, "2026-12-31")?.valueCents, locator).toBe(v2026);
      expect(manifestValueOn(locator, "2027-01-01")?.valueCents, locator).toBe(v2027);
      expect(manifestValueOn(locator, "2026-12-31")?.source.identifier).toMatch(/12\.807/);
      expect(manifestValueOn(locator, "2027-01-01")?.source.identifier).toMatch(/10\.379/);
      expect(manifestValueOn(locator, "2025-12-31")).toBeNull();
    }
  });
  it("V1 intacto; valores e fontes de 2026 idênticos no V2; mesmas sete hipóteses", () => {
    expect(computeManifestHashes().referenceSetContentHash).toBe("332a9cb3ff8477eddc5cf94790a13d7ea9bd7a8c5855078f7f567f5400196832");
    for (const o of LEGAL_REFERENCE_V1_OVERRIDES) {
      expect(LEGAL_REFERENCE_V2_OVERRIDES.find((x) => x.canonicalLocator === o.canonicalLocator && x.effectiveFrom === "2026-01-01")).toMatchObject({ valueCents: o.valueCents, source: LEGAL_REFERENCE_V1_META.decree_source });
    }
    expect(LEGAL_REFERENCE_V2_ENTRIES.map((e) => e.canonicalLocator)).toEqual(LEGAL_REFERENCE_V1_ENTRIES.map((e) => e.canonicalLocator));
    for (const e of LEGAL_REFERENCE_V2_ENTRIES.filter((x) => [I, II].includes(x.canonicalLocator))) expect(e.hypothesisSummary).toMatch(/INFERIORES/);
  });
  it("hashes fixados: mudança de conteúdo do candidato exige decisão explícita", () => {
    expect(computeManifestHashesV2().referenceSetContentHash).toBe("8dc7642ae3800b2b8dc7972ca9d29953120c5a9d45876cddccf698cfad63b607");
    expect(computeManifestHashesV2().coverageManifestHash).toBe("bce122875332acea7d02deba4f6961545b41e8b39596e6d51247dd9006068c7d");
    expect(computeManifestHashesV2()).toEqual(computeManifestHashesV2());
    expect((coverageManifestObjectV2().referenceValues as unknown[])).toHaveLength(14);
  });
  it("2028 não é presumido: valor de 2027 deixa de valer na virada seguinte", () => {
    const v = resolved(I, "2027-12-31");
    if (v.status !== "verificado") throw new Error("inesperado");
    expect(annualValueIssue(v, "2027-12-31")).toBeNull();
    expect(annualValueIssue(v, "2028-01-01")).toMatch(/2028/);
    expect(lastDayOfWindow("2027-01-01")).toBe("2026-12-31");
    expect(lastDayOfWindow("2028-03-01")).toBe("2028-02-29");
  });
  it("substitui o V1 sem apagar 2026", () => {
    const v1 = [{ set: { version: 1, effectiveFrom: "2026-01-01", effectiveTo: null }, overrides: LEGAL_REFERENCE_V1_OVERRIDES.map((o) => ({ ...o, effectiveFrom: "2026-01-01", effectiveTo: null, sourceIdentifier: LEGAL_REFERENCE_V1_META.decree_source.identifier, sourceUrl: LEGAL_REFERENCE_V1_META.decree_source.url })) }];
    const v2 = { set: LEGAL_REFERENCE_V2_META, overrides: LEGAL_REFERENCE_V2_OVERRIDES.map((o) => ({ ...o, sourceIdentifier: o.source.identifier, sourceUrl: o.source.url })) };
    expect(supersessionIssues(v1, v2)).toEqual([]);
  });
  it("o dia muda à meia-noite de Brasília, e não de Greenwich", () => {
    expect(brasiliaDateIso(new Date("2027-01-01T02:59:59Z"))).toBe("2026-12-31");
    expect(brasiliaDateIso(new Date("2027-01-01T03:00:00Z"))).toBe("2027-01-01");
  });
});

describe("instalação só por pedido explícito", () => {
  it("sem argumento é V1; V2 só nomeado; o resto é erro", () => {
    expect(parseInstallVersion([])).toBe(1);
    expect(parseInstallVersion(["--version", "2"])).toBe(2);
    expect(parseInstallVersion(["--version=2"])).toBe(2);
    for (const bad of [["2"], ["--version"], ["--version", "3"], ["--version=2", "x"]]) expect(() => parseInstallVersion(bad)).toThrow(/Uso/);
  });
  it("o predeploy chama o instalador sem versão (V1)", () => {
    const src = readFileSync(join(process.cwd(), "scripts/predeploy-release.ts"), "utf8");
    expect(src).not.toMatch(/GovernedLegalReferenceV2|--version/);
  });
});

describe("ME/EPP e MEI nas fronteiras", () => {
  it("ME/EPP: R$ 137.634,36 inclusive em 2027; em 2026 o teto continua R$ 80.000,00", () => {
    expect([13_763_435, 13_763_436, 13_763_437].map((v) => assess(v, "2027-01-01").meEpp.applicability)).toEqual(["OBRIGATORIA", "OBRIGATORIA", "NAO_APLICAVEL"]);
    expect([8_000_000, 8_000_001].map((v) => assess(v, "2026-12-31").meEpp.applicability)).toEqual(["OBRIGATORIA", "NAO_APLICAVEL"]);
    expect(assess(8_000_001, "2027-01-01").meEpp.applicability).toBe("OBRIGATORIA");
  });
  it("MEI: metade exata é 34.408,595; cabe até 34.408,59, sempre como faculdade, e não existe em 2026", () => {
    expect([3_440_858, 3_440_859, 3_440_860].map((v) => assess(v, "2027-06-30").mei.applicability)).toEqual(["FACULTATIVA", "FACULTATIVA", "NAO_APLICAVEL"]);
    expect(assess(3_440_860, "2027-06-30").meEpp.applicability).toBe("OBRIGATORIA");
    expect(assess(3_440_000, "2026-12-31").mei.applicability).toBe("INEXISTENTE_NO_REGIME");
  });
  it("2028 sem ato do exercício: indeterminada, nunca o valor de 2027", () => {
    const a = assessLc123Exclusivity({ itemValueCents: 100, legalDate: "2028-01-03", legalDateKind: "PUBLICACAO_EDITAL", art75I: resolved(I, "2027-05-01"), art75II: resolved(II, "2027-05-01") });
    expect(a.meEpp).toMatchObject({ applicability: "INDETERMINADA", parameter: { status: "NAO_VERIFICADO", reasonCode: "ANNUAL_UPDATE_NOT_CONFIRMED" } });
    expect(a.mei.applicability).toBe("INDETERMINADA");
  });
  it("item por unidade × quantidade; lote pela soma; item sem valor deixa o lote indeterminado", async () => {
    const item = (ordinal: number, unitPriceCents: number | null, quantity: number, lotCode: string | null) => ({ ordinal, description: `Item ${ordinal}`, unitPriceCents, quantity, lotCode }) as never;
    const r = await assessLc123ForProcessItems({ schedule: { dataDivulgacaoPrevista: "2027-02-01" }, items: [item(1, 1_376_343, 10, null), item(2, 7_000_000, 1, "A"), item(3, 7_000_000, 1, "A"), item(4, null, 1, "B"), item(5, 100, 1, "B")] }, limit);
    expect(r.items.map((i) => i.meEpp)).toEqual(["OBRIGATORIA", "OBRIGATORIA", "OBRIGATORIA", "INDETERMINADA", "OBRIGATORIA"]);
    expect(r.lots).toMatchObject([{ code: "A", valueCents: 14_000_000, meEpp: "NAO_APLICAVEL" }, { code: "B", valueCents: null, meEpp: "INDETERMINADA" }]);
    expect(r.reviewPoints.join(" ")).toMatch(/art\. 47.*art\. 48, III/s);
  });
  it("sem cronograma: estimativa com a data de hoje, declarada como tal; sem data nenhuma, nada é avaliado", async () => {
    const items = [{ ordinal: 1, description: "x", unitPriceCents: 100, quantity: 1 }] as never;
    const est = await assessLc123ForProcessItems({ schedule: {}, items, provisionalDate: "2027-01-04" }, limit);
    expect(est).toMatchObject({ legalDateKind: "ESTIMATIVA_HOJE", legalDate: "2027-01-04" });
    expect((await assessLc123ForProcessItems({ schedule: { dataDivulgacaoPrevista: "2026-12-20" }, items, provisionalDate: "2027-01-04" }, limit)).legalDateKind).toBe("PUBLICACAO_EDITAL");
    const never = vi.fn(limit);
    expect((await assessLc123ForProcessItems({ schedule: {}, items }, never)).items).toEqual([]);
    expect(never).not.toHaveBeenCalled();
  });
  it("tela mostra o limite com o ato; não verificado nunca vira valor", () => {
    const label = lc123LimitsLabel({ meEpp: { status: "VERIFICADO", valueCents: 13_763_436, source: "Portaria MGI nº 10.379" }, mei: { status: "NAO_VERIFICADO" } }).replace(/\u00a0/g, " ");
    expect(label).toBe("ME/EPP: até R$ 137.634,36 (Portaria MGI nº 10.379) · MEI: limite não verificado");
    expect(lc123DateLabel("2027-01-04")).toBe("04/01/2027");
    expect(lc123DateLabel(null)).toBe("");
  });
});

describe("texto entregue ao servidor no pacote da contratação direta", () => {
  const notice = (type: string, article: string, inciso: string | null = null) => valueLimitNotice({ type, legalArticle: { article, inciso } } as never);
  it("limite só em dispensa por valor, com o inciso certo, \"inferior\" e sem número", () => {
    expect(notice("dispensa", "Art. 75", "I")).toMatch(/Art\. 75, I, obras/);
    expect(notice("dispensa", "Art. 75, II")).toMatch(/Art\. 75, II, outros serviços e compras\)[\s\S]*INFERIOR/);
    for (const t of [notice("dispensa", "Art. 75", "VIII"), notice("dispensa", "Art. 75, III"), notice("dispensa", "Art. 75, IV, c"), notice("inexigibilidade", "Art. 74", "I")]) expect(t).toBe("");
    expect(notice("dispensa", "Art. 75, II")).not.toMatch(/R\$|até/);
  });
  it("cota de 25% aparece como dever, e não como sugestão", () => {
    expect(LC123_REVIEW_POINTS.join(" ")).toMatch(/a lei manda estabelecer cota de até 25%/);
  });
});

describe("acervo de normas", () => {
  const corpus = buildOfficialKnowledgeCorpus({ correlationId: "legal-readiness-2027" });
  const text = (norm: string, art: string): string => corpus.ingested.find((d) => d.official.normId === norm)!.knowledgeDocument.sections
    .flatMap((s) => s.blocks).filter((b) => b.title === art).flatMap((b) => b.fragments.map((f) => f.text)).join("\n");
  it("Lei 14.133 traz a redação das Leis nº 15.210/2025, 15.266/2025 e 15.471/2026", () => {
    expect(text("lei-14133-2021", "Art. 44º-A")).toMatch(/Sistema Único de Saúde/);
    expect(text("lei-14133-2021", "Art. 75º")).toMatch(/produtos estratégicos para a saúde fornecidos por produtores públicos/);
    expect(text("lei-14133-2021", "Art. 79º")).toMatch(/Sicx[\s\S]*§ 1º Os procedimentos[\s\S]*VII - na hipótese do inciso IV/);
    expect(text("lei-14133-2021", "Art. 87º")).toMatch(/licitantes e de contratados/);
    expect(text("lei-14133-2021", "Art. 174º")).toMatch(/VII – o Sicx[\s\S]*§ 3º-A/);
    expect(text("lei-14133-2021", "Art. 175º")).toMatch(/direito público ou privado/);
    expect(text("lc-123-2006", "Art. 48º")).toMatch(/art\. 75, caput, inciso I, da Lei nº 14\.133/);
  });
  it("manuais ilegível e superado: no catálogo, fora da busca de qualquer órgão", () => {
    const ids = Object.keys(CATALOGUE_ONLY_SOURCES);
    expect(corpus.registry.documents.map((d) => d.normId)).toEqual(expect.arrayContaining(ids));
    const ctx = resolveInstitutionalContext(corpus.registry, { tenantId: 3, taskType: "LEGAL_ANALYSIS", userContext: { state: "PR" } });
    for (const id of ids) expect(ctx.applicableDocuments.map((d) => d.normId)).not.toContain(id);
    expect(ctx.applicableDocuments.map((d) => d.normId)).toContain("prejulgado-27-tce-pr");
  });
});
