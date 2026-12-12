/**
 * DOC-MODELS §4 — contratação direta LEGADA: inciso exato + limite vigente governado, sem constantes de 2021 nem mapeamento por substring.
 * Casos reproduzidos do defeito: III/IV casavam "75, I"; VIII (emergência) era limitado a R$ 50 mil; compra de R$ 90 mil passava sob "Art. 75, I".
 */
import { describe, expect, it } from "vitest";
import { decideLegacyDispensaValue, legacyDispensaLimitRule, legacyDispensaValueMessage } from "../../domain/legalReference/legacyDispensaValue";

const V2026 = { status: "verificado" as const, valueCents: 13098420, sourceIdentifier: "Decreto nº 12.807/2025" };
const V2026_II = { status: "verificado" as const, valueCents: 6549211, sourceIdentifier: "Decreto nº 12.807/2025" };

describe("regra do inciso exato", () => {
  it("I e II ⇒ limite governado com locator exato; III, IV, VIII, XII, XIII ⇒ sem teto de valor (antes: III/IV casavam '75, I')", () => {
    expect(legacyDispensaLimitRule({ article: "Art. 75, I", inciso: "I" })).toEqual({ kind: "GOVERNED_LIMIT", inciso: "I", canonicalLocator: "lei-14.133-2021/art-75/inc-I" });
    expect(legacyDispensaLimitRule({ article: "Art. 75, II" })).toEqual({ kind: "GOVERNED_LIMIT", inciso: "II", canonicalLocator: "lei-14.133-2021/art-75/inc-II" });
    for (const inc of ["III", "IV", "VIII", "XII", "XIII"]) expect(legacyDispensaLimitRule({ article: `Art. 75, ${inc}`, inciso: inc })).toEqual({ kind: "NO_VALUE_LIMIT", inciso: inc });
  });
  it("artigo fora do art. 75 ou inciso divergente ⇒ não reconhecido (fail-closed)", () => {
    expect(legacyDispensaLimitRule({ article: "Art. 74, I" }).kind).toBe("UNRECOGNIZED");
    expect(legacyDispensaLimitRule({ article: "Art. 75, I", inciso: "III" }).kind).toBe("UNRECOGNIZED");
    expect(legacyDispensaLimitRule({ article: "Art. 75, I, a" }).kind).toBe("UNRECOGNIZED");
  });
});

describe("decisão com o limite vigente", () => {
  const d = "2026-12-12";
  it("obra de R$ 120 mil no inciso I (limite 2026 R$ 130.984,20) ⇒ dentro (antes recusada por R$ 100 mil)", () => {
    expect(decideLegacyDispensaValue(legacyDispensaLimitRule({ article: "Art. 75, I" }), 12000000, V2026, d).status).toBe("DENTRO_DO_LIMITE");
  });
  it("compra de R$ 70 mil no inciso II (limite R$ 65.492,11) ⇒ acima", () => {
    const c = decideLegacyDispensaValue(legacyDispensaLimitRule({ article: "Art. 75, II" }), 7000000, V2026_II, d);
    expect(c.status).toBe("ACIMA_DO_LIMITE");
    expect(legacyDispensaValueMessage(c, 7000000)).toMatch(/excede o limite vigente em 2026-12-12/);
  });
  it("emergência (VIII) de R$ 500 mil ⇒ sem teto de valor (antes limitada a R$ 50 mil)", () => {
    expect(decideLegacyDispensaValue(legacyDispensaLimitRule({ article: "Art. 75, VIII" }), 50000000, null, d).status).toBe("SEM_LIMITE_DE_VALOR");
  });
  it("limite indisponível ⇒ pendência explícita, nunca teto presumido", () => {
    const c = decideLegacyDispensaValue(legacyDispensaLimitRule({ article: "Art. 75, I" }), 12000000, { status: "indisponivel", reasonCode: "LEGAL_REFERENCE_SET_MISSING", reason: "sem conjunto ativo" }, d);
    expect(c).toMatchObject({ status: "LIMITE_NAO_VERIFICADO", reasonCode: "LEGAL_REFERENCE_SET_MISSING" });
    expect(legacyDispensaValueMessage(c, 12000000)).toMatch(/nenhum limite foi presumido/);
  });
});
