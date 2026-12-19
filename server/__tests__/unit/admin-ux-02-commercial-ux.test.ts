/**
 * ADMIN-UX-02 — regras puras compartilhadas (cliente e servidor) e serviços sem banco:
 * valor global (UX-10), término inclusivo (UX-14), entrada monetária (UX-13), rótulos de situação (UX-07),
 * UF/municípios do IBGE (UX-05), consulta de CNPJ sem rede (UX-06) e PDF da proposta (UX-11).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { inclusiveTermEnd, proposalGlobalCents, proposalGlobalUnavailableReason, MAX_TERM_MONTHS } from "@shared/commercialTerms";
import {
  formatCentsAsReaisInput, normalizeReaisInput, parseCommitmentAmountToCents, previewReaisInputCents, COMMERCIAL_AMOUNT_MAX_CENTS,
} from "@shared/moneyInput";
import { formatCentsBRL } from "@shared/money";
import { COMMERCIAL_CLIENT_STATUS_LABELS, commercialClientStatusLabel } from "@shared/commercialClientStatus";
import { BRAZILIAN_STATES, isBrazilianUf } from "@shared/geo/brazilianStates";
import { isOfficialMunicipality, loadMunicipalitySnapshot, municipalitiesOf, normalizeForSearch } from "@shared/geo/municipalities";
import * as serverAmount from "../../domain/commercialCommitmentAmount";
import * as serverClient from "../../domain/commercialClient";
import {
  CNPJ_LOOKUP_MAX_PER_WINDOW, lookupCnpjForCommercialClient, resetCnpjLookupLimiterForTests,
} from "../../services/commercialCnpjLookup";
import { buildProposalPdfMarkdown, renderProposalPdf, looksSynthetic, NOT_INFORMED } from "../../services/commercialProposalPdf";
import { buildInstitutionalModel } from "../../services/documentConverter";

describe("UX-10 — valor global da proposta (regra única)", () => {
  it("mensal × meses, com centavos exatos (R$ 1.500,50 × 12 = R$ 18.006,00)", () => {
    const cents = proposalGlobalCents({ amountCents: 150_050, billingPeriod: "monthly", termMonths: 12 });
    expect(cents).toBe(1_800_600);
    expect(formatCentsBRL(cents)).toBe("R$ 18.006,00");
    expect(proposalGlobalCents({ amountCents: 1, billingPeriod: "monthly", termMonths: 7 })).toBe(7);
  });
  it("anual só com prazo múltiplo de 12; fração de ano fica não calculada (sem proporcionalidade inventada)", () => {
    expect(proposalGlobalCents({ amountCents: 1_200_000, billingPeriod: "annual", termMonths: 24 })).toBe(2_400_000);
    expect(proposalGlobalCents({ amountCents: 1_200_000, billingPeriod: "annual", termMonths: 12 })).toBe(1_200_000);
    expect(proposalGlobalCents({ amountCents: 1_200_000, billingPeriod: "annual", termMonths: 18 })).toBeNull();
    expect(proposalGlobalUnavailableReason({ amountCents: 1_200_000, billingPeriod: "annual", termMonths: 18 })).toMatch(/múltiplo de 12/);
  });
  it("pagamento único = o próprio valor, com ou sem prazo", () => {
    expect(proposalGlobalCents({ amountCents: 900_301, billingPeriod: "one_time", termMonths: null })).toBe(900_301);
    expect(proposalGlobalCents({ amountCents: 900_301, billingPeriod: "one_time", termMonths: 5 })).toBe(900_301);
  });
  it("campos incompletos ou fora dos limites ⇒ não calculado", () => {
    for (const input of [
      { amountCents: null, billingPeriod: "monthly", termMonths: 12 },
      { amountCents: 0, billingPeriod: "monthly", termMonths: 12 },
      { amountCents: -5, billingPeriod: "monthly", termMonths: 12 },
      { amountCents: 1.5, billingPeriod: "monthly", termMonths: 12 },
      { amountCents: 100, billingPeriod: "monthly", termMonths: null },
      { amountCents: 100, billingPeriod: "monthly", termMonths: 0 },
      { amountCents: 100, billingPeriod: "monthly", termMonths: MAX_TERM_MONTHS + 1 },
      { amountCents: 100, billingPeriod: "monthly", termMonths: 2.5 },
      { amountCents: 100, billingPeriod: "weekly", termMonths: 12 },
    ]) {
      expect(proposalGlobalCents(input)).toBeNull();
      expect(proposalGlobalUnavailableReason(input)).toBeTruthy();
    }
    // Teto do valor global = teto do valor total do contrato (o servidor recusaria um total acima dele).
    expect(proposalGlobalCents({ amountCents: COMMERCIAL_AMOUNT_MAX_CENTS / 10, billingPeriod: "monthly", termMonths: 10 })).toBe(COMMERCIAL_AMOUNT_MAX_CENTS);
    const over = { amountCents: COMMERCIAL_AMOUNT_MAX_CENTS, billingPeriod: "monthly", termMonths: 2 };
    expect(proposalGlobalCents(over)).toBeNull();
    expect(proposalGlobalUnavailableReason(over)).toMatch(/acima do limite/);
    expect(proposalGlobalUnavailableReason({ amountCents: 100, billingPeriod: "weekly", termMonths: 12 })).toBe("Não calculado.");
  });
});

describe("UX-14 — término inclusivo sugerido", () => {
  it("referência: 08/12/2026 + 12 meses ⇒ 07/12/2027", () => {
    expect(inclusiveTermEnd("2026-12-08", 12)).toBe("2027-12-07");
    expect(inclusiveTermEnd("2027-01-01", 12)).toBe("2027-12-31");
  });
  it("fim de mês, fevereiro e ano bissexto", () => {
    expect(inclusiveTermEnd("2027-01-31", 1)).toBe("2027-02-28");
    expect(inclusiveTermEnd("2028-01-31", 1)).toBe("2028-02-29");
    expect(inclusiveTermEnd("2028-02-29", 12)).toBe("2029-02-28");
    expect(inclusiveTermEnd("2028-02-29", 48)).toBe("2032-02-28");
    expect(inclusiveTermEnd("2026-11-30", 3)).toBe("2027-02-28");
    expect(inclusiveTermEnd("2027-03-31", 1)).toBe("2027-04-30");
    expect(inclusiveTermEnd("2026-12-31", 2)).toBe("2027-02-28");
  });
  it("sem base segura ⇒ sem sugestão (prazo indeterminado, ausente, inválido; data inválida)", () => {
    expect(inclusiveTermEnd("2026-12-08", null)).toBeNull();
    expect(inclusiveTermEnd("2026-12-08", 0)).toBeNull();
    expect(inclusiveTermEnd("2026-12-08", 121)).toBeNull();
    expect(inclusiveTermEnd("", 12)).toBeNull();
    expect(inclusiveTermEnd(null, 12)).toBeNull();
    expect(inclusiveTermEnd("2026-02-30", 12)).toBeNull();
    expect(inclusiveTermEnd("08/12/2026", 12)).toBeNull();
  });
});

describe("UX-13 — entrada monetária no padrão 1.500,50 (mesma regra no cliente e no servidor)", () => {
  it("o servidor reexporta exatamente o parser compartilhado (sem regra divergente)", () => {
    expect(serverAmount.parseCommitmentAmountToCents).toBe(parseCommitmentAmountToCents);
    expect(serverAmount.COMMERCIAL_AMOUNT_MAX_CENTS).toBe(COMMERCIAL_AMOUNT_MAX_CENTS);
  });
  it.each([
    ["1.500,50", 150_050], ["18.006,00", 1_800_600], ["9.003,01", 900_301], ["0,01", 1], ["1.447,98", 144_798],
    ["1500,5", 150_050], ["1500.50", 150_050], ["R$ 18.006,00", 1_800_600],
  ])("%s ⇒ %d centavos e volta ao padrão", (text, cents) => {
    expect(parseCommitmentAmountToCents(text, { maxCents: COMMERCIAL_AMOUNT_MAX_CENTS })).toEqual({ ok: true, cents });
    expect(formatCentsAsReaisInput(cents)).toBe(formatCentsBRL(cents).replace("R$ ", ""));
  });
  it("normaliza ao sair do campo e preserva texto inválido (sem 'corrigir' por suposição)", () => {
    expect(normalizeReaisInput("1500,5")).toBe("1.500,50");
    expect(normalizeReaisInput("18006")).toBe("18.006,00");
    expect(normalizeReaisInput("0")).toBe("0,00");
    expect(normalizeReaisInput("1,234")).toBe("1,234");
    expect(normalizeReaisInput("abc")).toBe("abc");
    expect(normalizeReaisInput("")).toBe("");
    expect(previewReaisInputCents("1.500,50")).toBe(150_050);
    expect(previewReaisInputCents("1.500,505")).toBeNull();
    expect(formatCentsAsReaisInput(null)).toBe("");
    expect(formatCentsAsReaisInput(123_456_789)).toBe("1.234.567,89");
  });
});

describe("UX-07 — rótulo 'Prospecção' sem alterar o valor persistido", () => {
  it("valor `prospect` exibido como Prospecção; servidor usa o mesmo mapa", () => {
    expect(COMMERCIAL_CLIENT_STATUS_LABELS.prospect).toBe("Prospecção");
    expect(serverClient.COMMERCIAL_CLIENT_STATUS_LABELS).toBe(COMMERCIAL_CLIENT_STATUS_LABELS);
    expect(serverClient.COMMERCIAL_CLIENT_STATUSES).toEqual(["prospect", "onboarding", "active", "suspended", "terminated"]);
    expect(commercialClientStatusLabel("prospect")).toBe("Prospecção");
    expect(commercialClientStatusLabel("desconhecido")).toBe("Situação não reconhecida");
    expect(Object.values(COMMERCIAL_CLIENT_STATUS_LABELS)).not.toContain("Prospect");
  });
});

describe("UX-05 — UFs e municípios do IBGE (snapshot local)", () => {
  it("27 UFs únicas", () => {
    expect(BRAZILIAN_STATES).toHaveLength(27);
    expect(new Set(BRAZILIAN_STATES.map((s) => s.uf)).size).toBe(27);
    expect(isBrazilianUf("PR")).toBe(true);
    expect(isBrazilianUf("XX")).toBe(false);
  });
  it("5.571 municípios com código IBGE de 7 dígitos coerente com a UF", async () => {
    const snap = await loadMunicipalitySnapshot();
    expect(Object.keys(snap).sort()).toEqual(BRAZILIAN_STATES.map((s) => s.uf).sort());
    const all = Object.values(snap).flat();
    expect(all).toHaveLength(5571);
    expect(new Set(all.map(([c]) => c)).size).toBe(5571);
    const prefix = new Map<string, string>();
    for (const [uf, rows] of Object.entries(snap)) {
      for (const [code] of rows) {
        expect(code).toMatch(/^\d{7}$/);
        const p = code.slice(0, 2);
        expect(prefix.get(uf) ?? p).toBe(p);
        prefix.set(uf, p);
      }
    }
    expect(snap.DF).toHaveLength(1);
    expect(municipalitiesOf(snap, "SP")).toHaveLength(645);
  });
  it("busca sem acento/caixa; nome fora da lista (ex.: o sintético 'Vila Horizonte') não é oficial", async () => {
    const snap = await loadMunicipalitySnapshot();
    expect(isOfficialMunicipality(snap, "pr", "CURITIBA")).toBe(true);
    expect(isOfficialMunicipality(snap, "SP", "sao paulo")).toBe(true);
    expect(isOfficialMunicipality(snap, "SP", "Curitiba")).toBe(false);
    expect(BRAZILIAN_STATES.some((s) => isOfficialMunicipality(snap, s.uf, "Vila Horizonte"))).toBe(false);
    expect(normalizeForSearch("  São   JOSÉ ")).toBe("sao jose");
  });
});

describe("UX-06 — consulta de CNPJ (sem rede; fetch injetado)", () => {
  beforeEach(() => resetCnpjLookupLimiterForTests());
  const body = {
    cnpj: "11222333000181", razao_social: "EMPRESA SINTETICA LTDA", nome_fantasia: "SINTETICA", descricao_situacao_cadastral: "ATIVA",
    uf: "sp", municipio: "SAO PAULO", qsa: [{ nome_socio: "PESSOA SINTETICA" }], email: "x@sintetica.test", ddd_telefone_1: "1100000000",
  };
  const ok = () => vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(body), { status: 200 }));

  it("mapeia só o necessário, normaliza município para a grafia do IBGE e não devolve dados pessoais", async () => {
    const fetchImpl = ok();
    const res = await lookupCnpjForCommercialClient("11.222.333/0001-81", 1, { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(res).toEqual({
      status: "found", source: expect.stringContaining("BrasilAPI"),
      data: { legalName: "EMPRESA SINTETICA LTDA", tradeName: "SINTETICA", registrationStatus: "ATIVA", uf: "SP", municipio: "São Paulo", municipioMatchesIbge: true },
    });
    expect(JSON.stringify(res)).not.toMatch(/PESSOA|x@sintetica|1100000000/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe("https://brasilapi.com.br/api/cnpj/v1/11222333000181");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
  it("CNPJ inválido não chama a rede; 404 ⇒ não encontrado; falha/tempo esgotado ⇒ indisponível", async () => {
    const fetchImpl = ok();
    expect(await lookupCnpjForCommercialClient("11.222.333/0001-82", 1, { fetchImpl: fetchImpl as unknown as typeof fetch })).toMatchObject({ status: "invalid" });
    expect(fetchImpl).not.toHaveBeenCalled();
    const notFound = vi.fn(async () => new Response("{}", { status: 404 }));
    expect(await lookupCnpjForCommercialClient("11222333000181", 1, { fetchImpl: notFound as unknown as typeof fetch })).toMatchObject({ status: "not_found" });
    const boom = vi.fn(async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await lookupCnpjForCommercialClient("11222333000181", 1, { fetchImpl: boom as unknown as typeof fetch })).toMatchObject({ status: "unavailable" });
  });
  it("limite de consultas por conta", async () => {
    const fetchImpl = ok() as unknown as typeof fetch;
    for (let i = 0; i < CNPJ_LOOKUP_MAX_PER_WINDOW; i++) {
      expect((await lookupCnpjForCommercialClient("11222333000181", 7, { fetchImpl, now: 1_000 + i })).status).toBe("found");
    }
    expect(await lookupCnpjForCommercialClient("11222333000181", 7, { fetchImpl, now: 2_000 })).toMatchObject({ status: "rate_limited" });
    expect((await lookupCnpjForCommercialClient("11222333000181", 8, { fetchImpl, now: 2_000 })).status).toBe("found");
    expect((await lookupCnpjForCommercialClient("11222333000181", 7, { fetchImpl, now: 70_000 })).status).toBe("found");
  });
});

describe("UX-11 — PDF da proposta (motor documental existente)", () => {
  const base = {
    proposal: {
      sequenceNo: 3, title: "Licenciamento *sintético* | teste", scope: "# Escopo\n- item 1\n<script>x</script>", modules: ["processo_licitatorio", "contratos"],
      amountCents: 150_050, billingPeriod: "monthly", termMonths: 12, validUntil: "2026-12-31", displayState: "draft", rowVersion: 2,
    },
    client: { legalName: "Prefeitura Sintética de Teste", cnpj: "11222333000181", uf: "PR", municipio: "Curitiba" },
    // ADMIN-UX-03 — sem cadastro da empresa e sem condições estruturadas: o comportamento "não informado" anterior.
    issuer: { mode: "live" as const, profile: null },
    conditions: null,
    syntheticEnvironment: false,
  };
  it("não inventa dados: empresa, pagamento, suporte e cláusulas 'não informado'; módulos do catálogo; valor global", () => {
    const { markdown, notices, statusLabel } = buildProposalPdfMarkdown(base);
    expect(statusLabel).toBe("Rascunho");
    expect(markdown).toContain("R$ 18.006,00");
    expect(markdown).toContain("Processo Licitatório");
    expect(markdown).toContain("Contratos e Aditivos");
    expect(markdown).toContain("11.222.333/0001-81");
    expect(markdown).toContain("31/12/2026");
    // ADMIN-UX-03 — empresa sem cadastro e proposta sem condições estruturadas: lacunas explícitas, nada inventado.
    expect(markdown.match(new RegExp(NOT_INFORMED, "g"))!.length).toBeGreaterThanOrEqual(2);
    expect(markdown).toContain("dados da empresa ainda não cadastrados no Control Center");
    expect(markdown).toContain("Condições comerciais não registradas nesta proposta");
    expect(markdown).toContain("Módulo ofertado não é módulo licenciado");
    expect(markdown).not.toMatch(/^# Escopo/m);
    expect(markdown).toContain("\\<script\\>");
    expect(notices.join(" ")).toMatch(/não registra envio nem aceite/);
    expect(notices.join(" ")).toMatch(/SINTÉTICOS/); // nome do cliente é sintético
  });
  it("proposta legada sem módulos e anual fracionária: nada inferido; valor 'não calculado'", () => {
    const { markdown } = buildProposalPdfMarkdown({
      ...base, client: { ...base.client, legalName: "Órgão Exemplo", cnpj: null, uf: null, municipio: null },
      proposal: { ...base.proposal, modules: [], billingPeriod: "annual", termMonths: 18, scope: null, validUntil: null },
    });
    expect(markdown).toContain("Seleção estruturada de módulos não registrada");
    expect(markdown).toMatch(/Valor global estimado:\*\* não calculado/);
    expect(markdown).toContain(`**CNPJ:** ${NOT_INFORMED}`);
    expect(looksSynthetic("Órgão Exemplo")).toBe(false);
  });
  it("escopo livre não some nem vira título/lista/código no PDF (indentação, cercas, setext, listas)", () => {
    const scope = "Linha A\n---\nLinha C\n\n    indentado com 4 espacos\n\n\tparagrafo com tab\n\n~~~\nbloco cerca til\n~~~\nTexto ===\n===\nfim\n1. não é lista\n+ nem esta";
    const { markdown } = buildProposalPdfMarkdown({ ...base, proposal: { ...base.proposal, scope } });
    const model = buildInstitutionalModel(markdown, { documentTitle: "Proposta comercial", statusLabel: "RASCUNHO", isDraft: true, version: 1, exportedAtLabel: "09/12/2026" });
    const text = (runs: Array<{ text: string }>) => runs.map((r) => r.text).join("");
    const headings = model.blocks.filter((b) => b.kind === "heading").map((b) => text((b as { runs: Array<{ text: string }> }).runs));
    expect(headings).not.toContain("Linha A");
    expect(headings.some((h) => h.includes("Texto"))).toBe(false);
    expect(model.blocks.some((b) => b.kind === "list" && JSON.stringify(b).includes("não é lista"))).toBe(false);
    const all = model.blocks.map((b) => ("runs" in b ? text(b.runs as Array<{ text: string }>) : JSON.stringify(b))).join("\n");
    for (const piece of ["Linha A", "Linha C", "indentado com 4 espacos", "paragrafo com tab", "bloco cerca til", "Texto ===", "fim", "1. não é lista", "+ nem esta"]) {
      expect(all).toContain(piece);
    }
  });
  it("gera PDF A4 válido, inclusive com escopo longo (várias páginas)", async () => {
    const long = Array.from({ length: 400 }, (_, i) => `Linha ${i + 1} do escopo complementar sintético com texto suficiente para quebrar a página.`).join("\n\n");
    const out = await renderProposalPdf({ ...base, syntheticEnvironment: true, proposal: { ...base.proposal, scope: long }, now: new Date("2026-12-09T12:00:00Z") });
    const pdf = Buffer.from(out.base64, "base64");
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(out.fileName).toBe("proposta-comercial-3.pdf");
    const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    expect(pages).toBeGreaterThan(3);
    expect(pdf.toString("latin1")).toMatch(/\/MediaBox\s*\[0 0 595\.28 841\.89\]/);
  });
});
