/** MINUTA-REUSE-01 — regras puras: cadastro (CNPJ e sítio), prazo por extenso, padrão do Perfil × decisão do processo, vínculo da proposta. */
import { describe, expect, it } from "vitest";
import { parseDurationText } from "@shared/durationText";
import { checkIdentityChange, identityFieldIssues, isValidCnpj, isValidWebsite } from "@shared/institutionalIdentityRules";
import { profileDefaultState, readProfileConfirmations, valueFingerprint } from "../../domain/institutionalTemplates/profileDefaults";
import { normalizeValue2 } from "../../domain/institutionalTemplates/valueTypes2";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { excerptStillPresent, linkHolds, proposalOfSourceVersion, readConferenceLinks } from "../../domain/proposalConference";

describe("cadastro do órgão", () => {
  it("CNPJ: 14 dígitos com verificadores corretos; pontuação usual aceita, texto estranho não", () => {
    for (const v of ["11.222.333/0001-81", "11222333000181"]) expect(isValidCnpj(v)).toBe(true);
    for (const v of ["11.222.333/0001-82", "00.000.000/0000-00", "1122233300018", "CNPJ 11222333000181", "11 222 333/0001-81", ""]) expect(isValidCnpj(v)).toBe(false);
  });
  it("CNPJ aceito no cadastro é sempre aceito na composição, e o recusado nunca passa", () => {
    const def = { name: "instituicao.municipioCnpj", type: "cnpj", source: "IDENTITY", path: "cnpj", description: "CNPJ" } as unknown as VariableDef2;
    for (const v of ["11.222.333/0001-81", "11222333000181", "11222333/0001-81", "11 222 333/0001-81", "11.222.333/0001-82", "11_222_333/0001-81"]) expect(normalizeValue2(def, v).ok).toBe(isValidCnpj(v));
  });
  it("sítio do órgão: cadastro e composição aplicam a mesma regra; o portal da transparência, do registro governado, segue como antes", () => {
    const def = (path: string) => ({ name: `instituicao.${path}`, type: "url", source: "IDENTITY", path, description: "Endereço" }) as unknown as VariableDef2;
    for (const v of ["https://www.sintetico.exemplo.gov.br", "http://sintetico.gov.br/licitacoes", "https://municipio", "http://localhost", "www.sintetico.gov.br"]) expect(normalizeValue2(def("municipioSite"), v).ok).toBe(isValidWebsite(v));
    expect(normalizeValue2(def("portalTransparenciaUrl"), "https://transparencia/portal").ok).toBe(true);
  });
  it("sítio: endereço completo com http(s) e domínio", () => {
    for (const v of ["https://www.municipio.uf.gov.br", "http://sintetico.exemplo.gov.br/licitacoes"]) expect(isValidWebsite(v)).toBe(true);
    for (const v of ["www.municipio.uf.gov.br", "https://municipio", "ftp://x.gov.br", "https://", "não possui"]) expect(isValidWebsite(v)).toBe(false);
  });
  it("ausência não é erro; a mensagem traz exemplo", () => {
    expect(identityFieldIssues({ cnpj: "", website: null })).toEqual([]);
    const issues = identityFieldIssues({ cnpj: "123", website: "municipio" });
    expect(issues.map((i) => i.field)).toEqual(["cnpj", "website"]);
    expect(issues.every((i) => /por exemplo/.test(i.message))).toBe(true);
  });
  it("valor antigo inválido e não alterado não barra a gravação; valor novo inválido barra", () => {
    const legacy = checkIdentityChange({ cnpj: "123", website: "https://a.gov.br" }, { cnpj: "123", website: null });
    expect(legacy.refused).toEqual([]);
    expect(legacy.legacy.map((i) => i.field)).toEqual(["cnpj"]);
    expect(checkIdentityChange({ cnpj: "124" }, { cnpj: "123" }).refused.map((i) => i.field)).toEqual(["cnpj"]);
  });
});

describe("prazo por extenso", () => {
  it("lê quantidade e unidade simples", () => {
    expect(parseDurationText("15 dias")).toEqual({ amount: 15, unit: "day" });
    expect(parseDurationText("até 10 (dez) dias úteis")).toEqual({ amount: 10, unit: "businessDay" });
    expect(parseDurationText("1 (um) mês")).toEqual({ amount: 1, unit: "month" });
  });
  it("o que não é simples volta para a pessoa", () => {
    for (const v of ["quinze dias", "0 dias", "15 dias após a ordem", "imediato", ""]) expect(parseDurationText(v)).toBeNull();
  });
});

describe("padrão do Perfil × decisão do processo", () => {
  const link = (value: unknown, extra: object = {}) => ({ value: valueFingerprint(value), profileRevision: 1, profileHash: "h", ...extra });
  it("sem decisão, o padrão é sugestão; confirmado, é decisão", () => {
    expect(profileDefaultState({ stored: undefined, defaultValue: "aberto", link: undefined })).toBe("SUGGESTED");
    expect(profileDefaultState({ stored: "aberto", defaultValue: "aberto", link: link("aberto") })).toBe("DECIDED");
  });
  it("padrão alterado depois reabre só o que veio dele; decisão própria do processo não é reaberta", () => {
    expect(profileDefaultState({ stored: "aberto", defaultValue: "fechado", link: link("aberto") })).toBe("REOPENED");
    expect(profileDefaultState({ stored: "aberto", defaultValue: "fechado", link: undefined })).toBe("DECIDED");
  });
  it("padrão recusado só volta a ser sugerido se mudar", () => {
    expect(profileDefaultState({ stored: undefined, defaultValue: "aberto", link: link("aberto", { rejected: true }) })).toBe("REJECTED");
    expect(profileDefaultState({ stored: undefined, defaultValue: "fechado", link: link("aberto", { rejected: true }) })).toBe("SUGGESTED");
  });
  it("sem padrão não há sugestão; vínculo malformado é ignorado", () => {
    expect(profileDefaultState({ stored: undefined, defaultValue: undefined, link: undefined })).toBe("NONE");
    expect(readProfileConfirmations({ confirmacaoPadroes: { a: { value: 1 }, b: link("x") } })).toEqual({ b: link("x") });
  });
});

describe("vínculo entre registro e proposta", () => {
  it("vale só para o valor conferido", () => {
    const l = { value: valueFingerprint("texto"), proposal: "abcdef12" };
    expect(linkHolds(l, "texto")).toBe(true);
    expect(linkHolds(l, "outro")).toBe(false);
    expect(linkHolds(l, undefined)).toBe(false);
    expect(readConferenceLinks({ conferenciaPropostas: { a: l, b: "x" } })).toEqual({ a: l });
  });
  it("lê a execução na versão do fato", () => {
    expect(proposalOfSourceVersion("rev:3;prop:abcdef12")).toBe("abcdef12");
    expect(proposalOfSourceVersion("rev:3")).toBeNull();
  });
  it("tipografia, espaçamento e caixa não derrubam o trecho de apoio; conteúdo diferente, sim", () => {
    expect(excerptStillPresent("prazo de  15 dias", "O PRAZO de 15\n dias corridos")).toBe(true);
    expect(excerptStillPresent("lote - \"A\"", "lote – “A” completo")).toBe(true);
    expect(excerptStillPresent("prazo de 15 dias", "prazo de 20 dias")).toBe(false);
    expect(excerptStillPresent(" ", "qualquer")).toBe(false);
  });
});
