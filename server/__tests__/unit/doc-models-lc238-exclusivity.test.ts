/**
 * DOC-MODELS §5 — LC 238/2026 (arts. 8º e 10, II) sobre a LC 123/2006, arts. 48 e 49. Fixtures SINTÉTICAS explicitamente identificadas:
 * os valores "SINTÉTICO-2027" abaixo NÃO são valores oficiais e nunca são promovidos; servem só para exercitar a lógica.
 */
import { describe, expect, it } from "vitest";
import { assessLc123Exclusivity, lc123RegimeFor, LC147_ART48_I_STATUTORY_CENTS, type ResolvedArt75Limit } from "../../domain/legalReference/lc123Exclusivity";
import { assessLc123ExclusivityForItem } from "../../services/lc123ExclusivityService";
import { supersessionIssues } from "../../domain/legalReference/referenceSetSupersession";
import type { NormativeLimit } from "../../services/legalFrameworkAssistant";

const SYN = "SINTÉTICO-2027 (fixture de teste — não oficial)";
const syn = (valueCents: number): ResolvedArt75Limit => ({ status: "verificado", valueCents, effectiveFrom: "2027-01-01", effectiveTo: null, sourceIdentifier: SYN, sourceUrl: "about:blank" });
const only2026 = (valueCents: number): ResolvedArt75Limit => ({ status: "verificado", valueCents, effectiveFrom: "2026-01-01", effectiveTo: null, sourceIdentifier: "Decreto nº 12.807/2025", sourceUrl: "about:blank" });

describe("regime por data juridicamente relevante (LC 238/2026, art. 10, II)", () => {
  it("até 31/12/2026: redação da LC 147/2014; a partir de 01/01/2027: redação da LC 238/2026", () => {
    expect(lc123RegimeFor("2026-12-31")).toBe("LC123_REDACAO_LC147_2014");
    expect(lc123RegimeFor("2027-01-01")).toBe("LC123_REDACAO_LC238_2026");
    expect(() => lc123RegimeFor("31/12/2026")).toThrow();
  });
  it("regime anterior: art. 48, I com R$ 80.000,00 do próprio texto legal; MEI inexistente; nenhum parâmetro do art. 75 consultado", () => {
    const a = assessLc123Exclusivity({ legalDate: "2026-12-10", legalDateKind: "PUBLICACAO_EDITAL", itemValueCents: 8_000_000, art75I: null, art75II: null });
    expect(a.meEpp).toMatchObject({ applicability: "OBRIGATORIA", parameter: { status: "ESTATUTARIO", valueCents: LC147_ART48_I_STATUTORY_CENTS } });
    expect(a.mei.applicability).toBe("INEXISTENTE_NO_REGIME");
    expect(assessLc123Exclusivity({ legalDate: "2026-12-10", legalDateKind: "PUBLICACAO_EDITAL", itemValueCents: 8_000_001, art75I: null, art75II: null }).meEpp.applicability).toBe("NAO_APLICAVEL");
    expect(a.humanReview).toBe("REQUIRED");
  });
});

describe("regime da LC 238/2026 — parâmetro monetário governado", () => {
  const base = { legalDate: "2027-03-01", legalDateKind: "PUBLICACAO_EDITAL" as const };
  it("ME/EPP: igual ou menor ao art. 75, I (fixture sintética); MEI: igual ou inferior à METADE do art. 75, II, sem arredondamento", () => {
    const i = syn(20_000_000), ii = syn(10_000_001); // metade de II = 5.000.000,5 centavos
    expect(assessLc123Exclusivity({ ...base, itemValueCents: 20_000_000, art75I: i, art75II: ii }).meEpp.applicability).toBe("OBRIGATORIA");
    expect(assessLc123Exclusivity({ ...base, itemValueCents: 20_000_001, art75I: i, art75II: ii }).meEpp.applicability).toBe("NAO_APLICAVEL");
    expect(assessLc123Exclusivity({ ...base, itemValueCents: 5_000_000, art75I: i, art75II: ii }).mei.applicability).toBe("FACULTATIVA");
    expect(assessLc123Exclusivity({ ...base, itemValueCents: 5_000_001, art75I: i, art75II: ii }).mei.applicability).toBe("NAO_APLICAVEL");
    const a = assessLc123Exclusivity({ ...base, itemValueCents: 1, art75I: i, art75II: ii });
    expect(a.meEpp.parameter).toMatchObject({ status: "VERIFICADO", source: SYN });
    expect(a.art49III).toMatch(/microempreendedores, microempresas e empresas de pequeno porte/);
  });
  it("2026 ≠ 2027: só há valor do exercício 2026 ⇒ parâmetro NÃO verificado e aplicabilidade INDETERMINADA (nada presumido, nada bloqueado)", () => {
    const a = assessLc123Exclusivity({ ...base, itemValueCents: 1_000_000, art75I: only2026(13_098_420), art75II: only2026(6_549_211) });
    expect(a.meEpp).toMatchObject({ applicability: "INDETERMINADA", parameter: { status: "NAO_VERIFICADO", reasonCode: "ANNUAL_UPDATE_NOT_CONFIRMED" } });
    expect(a.mei.applicability).toBe("INDETERMINADA");
  });
  it("parâmetro indisponível ou valor do item desconhecido ⇒ INDETERMINADA (nunca zero, nunca teto inventado)", () => {
    expect(assessLc123Exclusivity({ ...base, itemValueCents: 1, art75I: { status: "indisponivel", reasonCode: "LEGAL_REFERENCE_SET_MISSING", reason: "x" }, art75II: null }).meEpp.applicability).toBe("INDETERMINADA");
    expect(assessLc123Exclusivity({ ...base, itemValueCents: null, art75I: syn(1), art75II: syn(1) }).meEpp.applicability).toBe("INDETERMINADA");
  });
  it("serviço: consulta o resolvedor governado SÓ no regime novo, com os locators exatos e a data juridicamente relevante", async () => {
    const calls: string[] = [];
    const resolve = async (loc: string, d: string): Promise<NormativeLimit> => {
      calls.push(`${loc}@${d}`);
      return { status: "verificado", canonicalLocator: loc, display: loc, asOfDate: d, valueCents: loc.endsWith("inc-I") ? 20_000_000 : 10_000_000, effectiveFrom: "2027-01-01", effectiveTo: null, sourceIdentifier: SYN, sourceUrl: "about:blank", referenceSetVersion: 99 };
    };
    const a = await assessLc123ExclusivityForItem({ itemValueCents: 4_000_000, legalDate: "2027-02-01", legalDateKind: "ABERTURA_PROPOSTAS" }, resolve);
    expect(calls.sort()).toEqual(["lei-14.133-2021/art-75/inc-I@2027-02-01", "lei-14.133-2021/art-75/inc-II@2027-02-01"]);
    expect(a).toMatchObject({ meEpp: { applicability: "OBRIGATORIA" }, mei: { applicability: "FACULTATIVA" } });
    calls.length = 0;
    await assessLc123ExclusivityForItem({ itemValueCents: 4_000_000, legalDate: "2026-11-01", legalDateKind: "PUBLICACAO_EDITAL" }, resolve);
    expect(calls).toEqual([]);
  });
});

describe("substituição de conjunto normativo preserva o histórico (2026 continua resolvendo depois de ativar 2027)", () => {
  const o2026 = { canonicalLocator: "lei-14.133-2021/art-75/inc-I", valueCents: 13_098_420, effectiveFrom: "2026-01-01", effectiveTo: null, sourceIdentifier: "Decreto nº 12.807/2025", sourceUrl: "u" };
  const prev = [{ set: { version: 1, effectiveFrom: "2026-01-01", effectiveTo: null }, overrides: [o2026] }];
  it("conjunto novo SÓ com 2027 ⇒ recusado (janela e valor histórico ausentes)", () => {
    const codes = supersessionIssues(prev, { set: { version: 2, effectiveFrom: "2027-01-01", effectiveTo: null }, overrides: [{ ...o2026, valueCents: 1, effectiveFrom: "2027-01-01", sourceIdentifier: SYN }] }).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(["SET_WINDOW_NOT_COVERED", "OVERRIDE_MISSING"]));
  });
  it("conjunto novo com 2026 válido até 31/12/2026 (fim exclusivo em 01/01/2027) + 2027 aberto ⇒ aceito; alterar o valor de 2026 ou deixar lacuna ⇒ recusado", () => {
    const ok = { set: { version: 2, effectiveFrom: "2026-01-01", effectiveTo: null }, overrides: [{ ...o2026, effectiveTo: "2027-01-01" }, { ...o2026, valueCents: 1, effectiveFrom: "2027-01-01", sourceIdentifier: SYN }] };
    expect(supersessionIssues(prev, ok)).toEqual([]);
    expect(supersessionIssues(prev, { ...ok, overrides: [{ ...o2026, valueCents: 2, effectiveTo: "2027-01-01" }, ok.overrides[1]] }).map((i) => i.code)).toContain("OVERRIDE_CHANGED");
    expect(supersessionIssues(prev, { ...ok, overrides: [{ ...o2026, effectiveTo: "2026-12-31" }, ok.overrides[1]] }).map((i) => i.code)).toContain("OVERRIDE_CLOSED_WITH_GAP");
  });
});
