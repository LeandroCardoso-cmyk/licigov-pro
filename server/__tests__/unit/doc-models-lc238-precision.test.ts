/**
 * DOC-MODELS §3 — LC 238/2026: precisão monetária determinística (metade do art. 75, II sem divisão em ponto flutuante), exceções do
 * art. 49, data juridicamente relevante a partir do cronograma e avaliação por item do processo. Fixtures SINTÉTICAS identificadas: os
 * valores "SINTÉTICO-2027" não são oficiais (nenhum valor de 2027 foi publicado por ato oficial até esta data).
 */
import { describe, expect, it, vi } from "vitest";
import { multiplyQuantityCents } from "../../domain/money";
import { assessLc123Exclusivity, itemEstimatedCents, lc123LegalDateFrom, type ResolvedArt75Limit } from "../../domain/legalReference/lc123Exclusivity";
import { assessLc123ForProcessItems } from "../../services/lc123ExclusivityService";
import type { NormativeLimit } from "../../services/legalFrameworkAssistant";
import { brlFromCents, lc123MeEppLabel, lc123MeiLabel, lc123RegimeLabel } from "../../../client/src/lib/lc123View";

const SYN = "SINTÉTICO-2027 (fixture de teste — não oficial)";
const syn = (valueCents: number): ResolvedArt75Limit => ({ status: "verificado", valueCents, effectiveFrom: "2027-01-01", effectiveTo: null, sourceIdentifier: SYN, sourceUrl: "about:blank" });
const base = { legalDate: "2027-02-01", legalDateKind: "PUBLICACAO_EDITAL" as const };

describe("metade do art. 75, II com valor ímpar — comparação inteira (v·2 ≤ base)", () => {
  // valor ímpar igual ao de 2026 (6.549.211) usado como fixture sintética de 2027: metade = 3.274.605,5 centavos
  const ii = syn(6_549_211), i = syn(13_098_420);
  it("3.274.605 cabe; 3.274.606 não cabe; exibição faz piso e sinaliza meio centavo", () => {
    expect(assessLc123Exclusivity({ ...base, itemValueCents: 3_274_605, art75I: i, art75II: ii }).mei.applicability).toBe("FACULTATIVA");
    const over = assessLc123Exclusivity({ ...base, itemValueCents: 3_274_606, art75I: i, art75II: ii });
    expect(over.mei.applicability).toBe("NAO_APLICAVEL");
    expect(over.mei.parameter).toMatchObject({ status: "VERIFICADO", valueCents: 3_274_605, baseValueCents: 6_549_211, divisor: 2, halfCentRemainder: true });
    expect(over.meEpp.parameter).toMatchObject({ divisor: 1, halfCentRemainder: false, baseValueCents: 13_098_420 });
  });
  it("ME/EPP: igual ao limite é OBRIGATÓRIA (\"igual ou menor\"); um centavo acima não", () => {
    expect(assessLc123Exclusivity({ ...base, itemValueCents: 13_098_420, art75I: i, art75II: ii }).meEpp.applicability).toBe("OBRIGATORIA");
    expect(assessLc123Exclusivity({ ...base, itemValueCents: 13_098_421, art75I: i, art75II: ii }).meEpp.applicability).toBe("NAO_APLICAVEL");
  });
  it("parâmetro governado não inteiro ⇒ NAO_VERIFICADO (INVALID_MONETARY_PARAMETER)", () => {
    const a = assessLc123Exclusivity({ ...base, itemValueCents: 1, art75I: syn(100.5), art75II: ii });
    expect(a.meEpp).toMatchObject({ applicability: "INDETERMINADA", parameter: { status: "NAO_VERIFICADO", reasonCode: "INVALID_MONETARY_PARAMETER" } });
  });
  it("valor do item fracionário ⇒ INDETERMINADA com motivo (nunca arredondado)", () => {
    const a = assessLc123Exclusivity({ ...base, itemValueCents: 100.4, art75I: i, art75II: ii });
    expect(a.meEpp.applicability).toBe("INDETERMINADA");
    expect(a.mei.applicability).toBe("INDETERMINADA");
    expect(a.itemValueIssue).toMatch(/centavos inteiros/);
    expect(assessLc123Exclusivity({ ...base, itemValueCents: null, art75I: i, art75II: ii }).itemValueIssue).toMatch(/não disponível/);
  });
  it("exceções do art. 49 (II, III, IV) listadas nos dois regimes; III na redação do regime", () => {
    const novo = assessLc123Exclusivity({ ...base, itemValueCents: 1, art75I: i, art75II: ii });
    expect(novo.art49Exceptions.map((e) => e.inciso)).toEqual(["II", "III", "IV"]);
    expect(novo.art49Exceptions[1].text).toMatch(/microempreendedores/);
    const antigo = assessLc123Exclusivity({ legalDate: "2026-12-01", legalDateKind: "PUBLICACAO_EDITAL", itemValueCents: 1, art75I: null, art75II: null });
    expect(antigo.art49Exceptions[1].text).not.toMatch(/microempreendedores/);
    expect(antigo.art49Exceptions[2].text).toMatch(/dispensas em razão do valor/);
  });
});

describe("data juridicamente relevante e valor do item", () => {
  it("divulgação prevalece; sem ela usa a sessão; nenhuma ⇒ null; cruzamento de regimes é sinalizado", () => {
    expect(lc123LegalDateFrom({ dataDivulgacaoPrevista: "2026-12-20", dataSessao: "2027-01-10" })).toMatchObject({ date: "2026-12-20", kind: "PUBLICACAO_EDITAL", note: expect.stringMatching(/regimes diferentes/) });
    expect(lc123LegalDateFrom({ dataDivulgacaoPrevista: null, dataSessao: "2027-01-10" })).toMatchObject({ date: "2027-01-10", kind: "ABERTURA_PROPOSTAS" });
    expect(lc123LegalDateFrom({ dataDivulgacaoPrevista: "20/12/2026" })).toBeNull();
    expect(lc123LegalDateFrom({})).toBeNull();
  });
  it("itemEstimatedCents: o mesmo total do quadro, exato e arredondado uma vez ao centavo; formato inválido ⇒ null", () => {
    expect(itemEstimatedCents(1250, 4)).toBe(5000);
    expect(itemEstimatedCents(1250, 0.5)).toBe(625);
    for (const [price, qty, total] of [[700, 1.1, 770], [100, 0.57, 57], [1000, 1.001, 1001], [1251, 0.5, 626], [633, 1234.5, 781_439]] as const) {
      expect(itemEstimatedCents(price, qty)).toBe(total);
      expect(itemEstimatedCents(price, qty)).toBe(multiplyQuantityCents(qty, price));
    }
    expect(itemEstimatedCents(100, 0.3333)).toBeNull();   // mais casas do que a quantidade do processo admite
    expect(itemEstimatedCents(-100, 2)).toBeNull();
    expect(itemEstimatedCents(null, 3)).toBeNull();
    expect(itemEstimatedCents(100, null)).toBeNull();
    expect(itemEstimatedCents(10.5, 2)).toBeNull();
  });
});

describe("assessLc123ForProcessItems (resolvedor injetado; nada é gravado)", () => {
  const verified = (valueCents: number): NormativeLimit =>
    ({ status: "verificado", valueCents, effectiveFrom: "2027-01-01", effectiveTo: null, sourceIdentifier: SYN, sourceUrl: "about:blank" }) as unknown as NormativeLimit;
  it("sem data ⇒ SEM_DATA, sem consultar o resolvedor", async () => {
    const resolve = vi.fn();
    const s = await assessLc123ForProcessItems({ schedule: {}, items: [{ key: "a", ordinal: 1, description: null, unitPriceCents: 100, quantity: 1 }] }, resolve);
    expect(s.status).toBe("SEM_DATA");
    expect(resolve).not.toHaveBeenCalled();
  });
  it("regime LC 238: resolve cada dispositivo uma vez; MEI facultativa traz aviso de decisão humana; item sem preço fica indeterminado", async () => {
    const resolve = vi.fn(async (loc: string) => verified(loc.endsWith("inc-I") ? 13_098_420 : 6_549_211));
    const s = await assessLc123ForProcessItems({
      schedule: { dataDivulgacaoPrevista: "2027-03-01" },
      items: [
        { key: "a", ordinal: 1, description: "Item A", unitPriceCents: 100_000, quantity: 10 },
        { key: "b", ordinal: 2, description: "Item B", unitPriceCents: null, quantity: 10 },
        { key: "c", ordinal: 3, description: "Item C", unitPriceCents: 10_000_000, quantity: 2 },
      ],
    }, resolve);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(s).toMatchObject({ status: "AVALIADO", regime: "LC123_REDACAO_LC238_2026", humanReview: "REQUIRED" });
    expect(s.items[0]).toMatchObject({ itemValueCents: 1_000_000, meEpp: "OBRIGATORIA", mei: "FACULTATIVA" });
    expect(s.items[0].reasons.join(" ")).toMatch(/decisão humana/);
    expect(s.items[1]).toMatchObject({ itemValueCents: null, meEpp: "INDETERMINADA", mei: "INDETERMINADA" });
    expect(s.items[2]).toMatchObject({ meEpp: "NAO_APLICAVEL", mei: "NAO_APLICAVEL" });
  });
  it("2027 com apenas o valor de 2026 governado ⇒ indeterminada com ANNUAL_UPDATE_NOT_CONFIRMED (nenhum valor presumido)", async () => {
    const resolve = vi.fn(async () => ({ status: "verificado", valueCents: 13_098_420, effectiveFrom: "2026-01-01", effectiveTo: null, sourceIdentifier: "Decreto nº 12.807/2025", sourceUrl: "about:blank" }) as unknown as NormativeLimit);
    const s = await assessLc123ForProcessItems({ schedule: { dataSessao: "2027-02-10" }, items: [{ key: "a", ordinal: 1, description: null, unitPriceCents: 100, quantity: 1 }] }, resolve);
    expect(s.items[0].meEpp).toBe("INDETERMINADA");
    expect(s.items[0].reasons.join(" ")).toMatch(/não foi confirmada/);
  });
  it("regime anterior não consulta o art. 75", async () => {
    const resolve = vi.fn();
    const s = await assessLc123ForProcessItems({ schedule: { dataDivulgacaoPrevista: "2026-12-15" }, items: [{ key: "a", ordinal: 1, description: null, unitPriceCents: 8_000_000, quantity: 1 }] }, resolve);
    expect(resolve).not.toHaveBeenCalled();
    expect(s.items[0]).toMatchObject({ meEpp: "OBRIGATORIA", mei: "INEXISTENTE_NO_REGIME" });
  });
});

describe("apresentação (client/src/lib/lc123View)", () => {
  it("rótulos nunca recomendam a exclusividade MEI; regime e moeda", () => {
    expect(lc123MeiLabel("FACULTATIVA")).toMatch(/faculdade, decisão humana/);
    expect(lc123MeEppLabel("OBRIGATORIA")).toMatch(/art. 49/);
    expect(lc123RegimeLabel("LC123_REDACAO_LC238_2026")).toMatch(/2027/);
    expect(lc123RegimeLabel(null)).toBe("Regime não determinado");
    expect(brlFromCents(null)).toBe("valor não disponível");
    expect(brlFromCents(13_098_420).replace(/\s/g, " ")).toMatch(/130\.984,20/);
  });
});
