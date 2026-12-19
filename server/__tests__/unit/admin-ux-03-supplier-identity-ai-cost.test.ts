/**
 * ADMIN-UX-03 — testes puros: tarifas de IA com vigência (seleção determinística, virada exata, aliases, sobreposição,
 * lacuna, precisão, cache/raciocínio), medidor (instante gravado = instante da tarifa), identidade do fornecedor
 * (validação proporcional, máscaras, snapshot com impressão digital) e PDF da proposta (vigente × congelado × legado,
 * condições, logotipo). Sem banco, sem rede, sem chamada de IA.
 */
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import {
  AI_PRICE_SCHEDULE,
  AI_PRICE_TABLE_VERSION,
  canonicalModel,
  costMilliMicroUsd,
  estimateCostAt,
  estimateCostMicroUsd,
  nextPriceAfter,
  priceAt,
  priceScheduleView,
  pricedModels,
  validatePriceSchedule,
  type AiPriceEntry,
} from "../../domain/aiCostMethodology";
import { aiUsageRow, utcDateTime } from "../../services/aiUsageMeter";
import {
  formatSupplierAddress,
  isValidCnpj,
  maskCep,
  maskCnpj,
  maskPhone,
  normalizeConditions,
  parseConditionsJson,
  parseIssuerSnapshot,
  validateSupplierProfile,
} from "@shared/supplierCompanyProfile";
import { buildIssuerSnapshot } from "../../db/supplierCompanyProfile";
import { buildProposalPdfMarkdown, NOT_INFORMED, renderProposalPdf, type ProposalPdfInput } from "../../services/commercialProposalPdf";
import type { PlatformCompanyProfileRow } from "../../../drizzle/schema";
import { tinyPng } from "../fixtures/tinyPng";

const BEFORE_TURN = new Date("2026-12-31T23:59:59.999Z");
const AT_TURN = new Date("2027-01-01T00:00:00.000Z");
const AFTER_TURN = new Date("2027-03-01T10:00:00Z");
const TODAY = new Date("2026-12-09T15:00:00Z");

describe("Frente B — tarifas com vigência (cronograma oficial registrado)", () => {
  it("cronograma real é válido, versionado e com fonte registrada para o modelo em uso", () => {
    expect(validatePriceSchedule(AI_PRICE_SCHEDULE).size).toBe(0);
    expect(AI_PRICE_TABLE_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}\.v\d+$/);
    expect(pricedModels()).toEqual(["gemini-2.5-flash", "gemini-3.8-flash"]);
    const g38 = AI_PRICE_SCHEDULE.filter((e) => e.model === "gemini-3.8-flash");
    expect(g38.every((e) => e.sourceUrl === "https://aistudio.google.com/docs/pricing" && e.consultedOn === "2026-12-09" && e.currency === "USD")).toBe(true);
  });

  it("modelo conhecido: tarifa vigente hoje, imediatamente antes, exatamente na virada e depois", () => {
    expect(priceAt("gemini-3.8-flash", TODAY)).toMatchObject({ inputMicroUsdPerKTok: 750, outputMicroUsdPerKTok: 3_750, cachedInputMicroUsdPerKTok: 75 });
    expect(priceAt("gemini-3.8-flash", BEFORE_TURN)?.inputMicroUsdPerKTok).toBe(750);
    expect(priceAt("gemini-3.8-flash", AT_TURN)).toMatchObject({ inputMicroUsdPerKTok: 1_500, outputMicroUsdPerKTok: 7_500, cachedInputMicroUsdPerKTok: 150 });
    expect(priceAt("gemini-3.8-flash", AFTER_TURN)?.inputMicroUsdPerKTok).toBe(1_500);
    // Consumo histórico (antes da consulta) não recebe a tarifa futura.
    expect(priceAt("gemini-3.8-flash", new Date("2026-06-01T00:00:00Z"))?.inputMicroUsdPerKTok).toBe(750);
  });

  it("tarifa futura anunciada: aparece como próxima antes da virada; depois, não há próxima", () => {
    expect(nextPriceAfter("gemini-3.8-flash", TODAY)).toMatchObject({ effectiveFrom: "2027-01-01T00:00:00Z", inputMicroUsdPerKTok: 1_500 });
    expect(nextPriceAfter("gemini-3.8-flash", BEFORE_TURN)?.effectiveFrom).toBe("2027-01-01T00:00:00Z");
    expect(nextPriceAfter("gemini-3.8-flash", AT_TURN)).toBeNull();
    expect(nextPriceAfter("gemini-2.5-flash", TODAY)).toBeNull();
    const view = priceScheduleView().filter((e) => e.model === "gemini-3.8-flash");
    expect(view.map((e) => [e.effectiveFrom, e.effectiveUntil])).toEqual([[null, "2027-01-01T00:00:00Z"], ["2027-01-01T00:00:00Z", null]]);
  });

  it("modelo desconhecido, alias móvel e provedor divergente ⇒ sem tarifa (nunca 'preço parecido'); alias explícito e caixa normalizados", () => {
    expect(priceAt("modelo-inexistente", TODAY)).toBeNull();
    expect(priceAt("gemini-flash-latest", TODAY)).toBeNull();
    expect(priceAt("gemini-3.8-flash-preview", TODAY)).toBeNull();
    expect(priceAt(null, TODAY)).toBeNull();
    expect(canonicalModel("  Models/Gemini-3.8-Flash ")).toBe("gemini-3.8-flash");
    expect(priceAt("models/gemini-3.8-flash", TODAY)?.inputMicroUsdPerKTok).toBe(750);
    expect(priceAt("gemini-3.8-flash", TODAY, { provider: "openai" })).toBeNull();
    expect(priceAt("gemini-3.8-flash", TODAY, { provider: "Gemini" })?.inputMicroUsdPerKTok).toBe(750);
    expect(priceAt("gemini-3.8-flash", new Date("data inválida"))).toBeNull();
  });

  it("cronograma inválido é fail-closed: sobreposição, vigência fora de hora cheia, preço não inteiro ⇒ modelo sem tarifa", () => {
    const e = (p: Partial<AiPriceEntry>): AiPriceEntry => ({
      provider: "gemini", model: "modelo-x", tier: "paid_standard", effectiveFrom: null, inputMicroUsdPerKTok: 100, outputMicroUsdPerKTok: 200,
      cachedInputMicroUsdPerKTok: null, currency: "USD", source: "teste", sourceUrl: null, consultedOn: null, ...p,
    });
    const overlap = [e({ effectiveFrom: "2027-01-01T00:00:00Z" }), e({ effectiveFrom: "2027-01-01T00:00:00Z", inputMicroUsdPerKTok: 999 })];
    expect(validatePriceSchedule(overlap).get("modelo-x")?.[0]).toMatch(/sobreposição/);
    expect(priceAt("modelo-x", AFTER_TURN, { schedule: overlap })).toBeNull();
    expect(priceAt("modelo-x", AFTER_TURN, { schedule: [e({ effectiveFrom: "2027-01-01T00:30:00Z" })] })).toBeNull();
    expect(priceAt("modelo-x", AFTER_TURN, { schedule: [e({ inputMicroUsdPerKTok: 0.5 })] })).toBeNull();
    expect(priceAt("modelo-x", AFTER_TURN, { schedule: [e({}), e({})] })).toBeNull(); // dois inícios abertos
  });

  it("lacuna nunca vira zero: consumo anterior à primeira vigência publicada fica sem tarifa", () => {
    const sched: AiPriceEntry[] = [{
      provider: "gemini", model: "modelo-y", tier: "paid_standard", effectiveFrom: "2027-01-01T00:00:00Z", inputMicroUsdPerKTok: 100,
      outputMicroUsdPerKTok: 200, cachedInputMicroUsdPerKTok: null, currency: "USD", source: "teste", sourceUrl: null, consultedOn: null,
    }];
    expect(priceAt("modelo-y", BEFORE_TURN, { schedule: sched })).toBeNull();
    expect(estimateCostAt({ model: "modelo-y", at: BEFORE_TURN, inputTokens: 10, outputTokens: 10 }, { schedule: sched })).toBeNull();
    expect(estimateCostAt({ model: "modelo-y", at: AT_TURN, inputTokens: 10, outputTokens: 10 }, { schedule: sched })).toBe(3);
  });

  it("cálculo: entrada/saída, cache com tarifa própria, cache incoerente, precisão de custos mínimos e agregação sem dupla contagem", () => {
    expect(estimateCostAt({ model: "gemini-3.8-flash", at: TODAY, inputTokens: 1000, outputTokens: 1000 })).toBe(4_500);
    expect(estimateCostAt({ model: "gemini-3.8-flash", at: AT_TURN, inputTokens: 1000, outputTokens: 1000 })).toBe(9_000);
    // 600 entrada × 0,75 + 400 cache × 0,075 + 1000 saída × 3,75 (µUSD/token)
    expect(estimateCostAt({ model: "gemini-3.8-flash", at: TODAY, inputTokens: 1000, cachedInputTokens: 400, outputTokens: 1000 })).toBe(4_230);
    expect(estimateCostAt({ model: "gemini-3.8-flash", at: TODAY, inputTokens: 100, cachedInputTokens: 101, outputTokens: 0 })).toBeNull();
    // Sem tarifa de cache (2.5) ⇒ cache cobrado como entrada cheia (limite superior), nunca zero.
    expect(estimateCostAt({ model: "gemini-2.5-flash", at: TODAY, inputTokens: 1000, cachedInputTokens: 1000, outputTokens: 0 })).toBe(300);
    // 1 token: 0,75 µUSD exato na base; arredondado para cima (1 µUSD) só por chamada.
    expect(costMilliMicroUsd({ model: "gemini-3.8-flash", at: TODAY, inputTokens: 1, outputTokens: 0 })).toBe(750);
    expect(estimateCostAt({ model: "gemini-3.8-flash", at: TODAY, inputTokens: 1, outputTokens: 0 })).toBe(1);
    const parts = [1, 1, 1, 1].map(() => costMilliMicroUsd({ model: "gemini-3.8-flash", at: TODAY, inputTokens: 1, outputTokens: 0 })!);
    expect(Math.ceil(parts.reduce((a, b) => a + b, 0) / 1000)).toBe(3); // agregação soma a base exata (3 µUSD), não 4 arredondados
    expect(estimateCostAt({ model: "gemini-3.8-flash", at: TODAY, inputTokens: -1, outputTokens: 0 })).toBeNull();
    expect(estimateCostAt({ model: "gemini-3.8-flash", at: TODAY, inputTokens: 1.5, outputTokens: 0 })).toBeNull();
    // Compatibilidade ADMIN-4: tabela antiga do 2.5 preservada (histórico).
    expect(estimateCostMicroUsd("gemini-2.5-flash", 1000, 2000, TODAY)).toBe(5_300);
  });
});

describe("Frente B — medidor (instante gravado = instante da tarifa)", () => {
  const usage = { inputTokens: 1000, outputTokens: 900, reasoningTokens: 100, cachedInputTokens: 400 };
  it("grava raciocínio e cache à parte, saída faturável somada e o custo pela tarifa do instante, em UTC", () => {
    const row = aiUsageRow({ source: "ai_task", provider: "gemini", model: "gemini-3.8-flash", usage }, TODAY);
    expect(row).toMatchObject({ inputTokens: 1000, outputTokens: 1000, reasoningTokens: 100, cachedInputTokens: 400, priceVersion: AI_PRICE_TABLE_VERSION, createdAt: "2026-12-09 15:00:00.000" });
    expect(row.costMicroUsd).toBe(4_230);
    expect(aiUsageRow({ source: "ai_task", provider: "gemini", model: "gemini-3.8-flash", usage }, BEFORE_TURN).costMicroUsd).toBe(4_230);
    expect(aiUsageRow({ source: "ai_task", provider: "gemini", model: "gemini-3.8-flash", usage }, AT_TURN).costMicroUsd).toBe(8_460);
    expect(utcDateTime(AT_TURN)).toBe("2027-01-01 00:00:00.000");
  });
  it("cache incoerente não é gravado (custo como entrada cheia); sem uso reportado ⇒ tudo nulo; provedor divergente ⇒ não estimado", () => {
    const bad = aiUsageRow({ source: "ai_task", provider: "gemini", model: "gemini-3.8-flash", usage: { inputTokens: 10, outputTokens: 0, cachedInputTokens: 11 } }, TODAY);
    expect(bad).toMatchObject({ cachedInputTokens: null, costMicroUsd: 8 });
    expect(aiUsageRow({ source: "invoke_llm", provider: "gemini", model: "gemini-3.8-flash", usage: null }, TODAY))
      .toMatchObject({ usageReported: 0, inputTokens: null, outputTokens: null, reasoningTokens: null, cachedInputTokens: null, costMicroUsd: null, priceVersion: null });
    expect(aiUsageRow({ source: "ai_task", provider: "mock", model: "gemini-3.8-flash", usage }, TODAY)).toMatchObject({ costMicroUsd: null, priceVersion: null, usageReported: 1 });
  });
});

describe("Frente A — identidade do fornecedor (regras puras)", () => {
  const valid = { legalName: "Empresa Sintética Ltda", cnpj: "11.222.333/0001-81" };
  it("validação proporcional: só razão social e CNPJ obrigatórios; demais opcionais validados quando informados", () => {
    const ok = validateSupplierProfile(valid);
    expect(ok.ok && ok.value).toMatchObject({ legalName: "Empresa Sintética Ltda", cnpj: "11222333000181", tradeName: null, phone: null, uf: null });
    const bad = validateSupplierProfile({ legalName: "x", cnpj: "11.222.333/0001-82", cep: "123", uf: "XX", commercialEmail: "sem-arroba", phone: "1234", website: "não é site" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(["cep", "cnpj", "commercialEmail", "legalName", "phone", "uf", "website"]);
    expect(validateSupplierProfile({ ...valid, cnpj: "" }).ok).toBe(false);
    const norm = validateSupplierProfile({ ...valid, website: "www.exemplo.example", uf: "pr", commercialEmail: " Comercial@Exemplo.Example ", phone: "(41) 98888-7777", legalName: "  Empresa   Sintética  Ltda " });
    expect(norm.ok && norm.value).toMatchObject({ website: "https://www.exemplo.example", uf: "PR", commercialEmail: "comercial@exemplo.example", phone: "41988887777", legalName: "Empresa Sintética Ltda" });
    expect(validateSupplierProfile({ ...valid, legalName: "a".repeat(201) }).ok).toBe(false);
  });
  it("CNPJ por dígitos verificadores e máscaras de digitação", () => {
    expect(isValidCnpj("11222333000181")).toBe(true);
    expect(isValidCnpj("11222333000182")).toBe(false);
    expect(isValidCnpj("00000000000000")).toBe(false);
    expect(maskCnpj("11222333000181")).toBe("11.222.333/0001-81");
    expect(maskCnpj("11222")).toBe("11.222");
    expect(maskCep("80000000")).toBe("80000-000");
    expect(maskPhone("41988887777")).toBe("(41) 98888-7777");
    expect(maskPhone("4133334444")).toBe("(41) 3333-4444");
  });
  it("condições: normalização, chaves desconhecidas descartadas, JSON inválido ⇒ null; endereço só com o informado", () => {
    expect(normalizeConditions({ payment: "  30 dias ", support: "", hack: "x" } as Record<string, string>)).toEqual({ payment: "30 dias", implementation: null, training: null, support: null, maintenance: null, notes: null });
    expect(parseConditionsJson("{quebrado")).toBeNull();
    expect(formatSupplierAddress({ street: "Rua A", streetNumber: "10", complement: null, district: null, city: "Cidade", uf: "PR", cep: "80000000" })).toBe("Rua A, 10 — Cidade/PR — CEP 80000-000");
    expect(formatSupplierAddress({ street: null, streetNumber: null, complement: null, district: null, city: null, uf: null, cep: null })).toBeNull();
  });
  it("snapshot: identidade sem condições padrão, logotipo por chave+hash, impressão digital determinística; sem cadastro ⇒ profile null", () => {
    const row = {
      id: 1, legalName: "Empresa Sintética Ltda", tradeName: null, cnpj: "11222333000181", legalRepName: null, legalRepRole: null, cep: null, street: null,
      streetNumber: null, complement: null, district: null, city: null, uf: null, commercialEmail: null, phone: null, website: null,
      defaultConditionsJson: JSON.stringify({ payment: "x" }), logoFileKey: "company-profile/logo/1_abcdef12.png", logoSha256: "f".repeat(64), logoMimeType: "image/png",
      logoSize: 10, logoUpdatedAt: null, rowVersion: 4, updatedByUserId: 1, correlationId: "", createdAt: "2026-12-09 00:00:00.000", updatedAt: null,
    } as PlatformCompanyProfileRow;
    const at = new Date("2026-12-09T12:00:00Z");
    const a = buildIssuerSnapshot(row, at);
    const b = buildIssuerSnapshot(row, at);
    expect(a).toEqual(b);
    expect(a.sha256).toBe(createHash("sha256").update(a.json).digest("hex"));
    const parsed = parseIssuerSnapshot(a.json)!;
    expect(parsed).toMatchObject({ schema: 1, profileRowVersion: 4, logo: { fileKey: "company-profile/logo/1_abcdef12.png", sha256: "f".repeat(64) } });
    expect(JSON.stringify(parsed.profile)).not.toContain("defaultConditions");
    expect(parseIssuerSnapshot(buildIssuerSnapshot(null, at).json)).toMatchObject({ profile: null, logo: null, profileRowVersion: null });
    expect(parseIssuerSnapshot("{\"schema\":2}")).toBeNull();
  });
});

describe("Frente A — PDF da proposta (vigente × congelado × legado)", () => {
  const profile = {
    legalName: "Empresa Sintética Fornecedora Ltda", tradeName: "Fornecedora Sintética", cnpj: "11222333000181", legalRepName: "Representante Fictício",
    legalRepRole: "Sócio", cep: "80000000", street: "Rua Fictícia", streetNumber: "100", complement: null, district: "Centro", city: "Cidade Sintética",
    uf: "PR", commercialEmail: "comercial@sintetica.example", phone: "4133334444", website: null,
  };
  const base: ProposalPdfInput = {
    proposal: { sequenceNo: 7, title: "Licenciamento", scope: null, modules: [], amountCents: 100_000, billingPeriod: "monthly", termMonths: 12, validUntil: null, displayState: "draft", rowVersion: 0 },
    client: { legalName: "Órgão Exemplo", cnpj: null, uf: null, municipio: null },
    issuer: { mode: "live", profile },
    conditions: normalizeConditions({ payment: "30 dias após a nota.", support: "Horário comercial." }),
    syntheticEnvironment: false,
  };
  it("rascunho com cadastro: identidade completa, faltantes 'não informado', condições da proposta e aviso de congelamento no envio", () => {
    const { markdown } = buildProposalPdfMarkdown(base);
    for (const t of ["Empresa Sintética Fornecedora Ltda", "Fornecedora Sintética", "11.222.333/0001-81", "Rua Fictícia, 100 — Centro — Cidade Sintética/PR — CEP 80000-000",
      "Representante Fictício — Sócio", "comercial@sintetica.example", "(41) 3333-4444", "30 dias após a nota.", "Horário comercial.", "ficam congelados nesta proposta"]) {
      expect(markdown).toContain(t);
    }
    expect(markdown).toContain(`**Site:** ${NOT_INFORMED}`);
    expect(markdown).toContain(`**Treinamento:** ${NOT_INFORMED}`);
    expect(markdown).toContain(`**Cláusulas contratuais e assinaturas:** ${NOT_INFORMED}`);
  });
  it("enviada: usa só o snapshot (com data e impressão digital); sem cadastro no envio ⇒ lacuna explícita", () => {
    const snapshot = { schema: 1 as const, capturedAt: "2026-12-09T13:00:00.000Z", profileRowVersion: 3, profile: { ...profile, legalName: "Nome Congelado Ltda" }, logo: null };
    const sent = buildProposalPdfMarkdown({ ...base, proposal: { ...base.proposal, displayState: "sent" }, issuer: { mode: "snapshot", snapshot, sha256: "a".repeat(64) } }).markdown;
    expect(sent).toContain("Nome Congelado Ltda");
    expect(sent).not.toContain("Empresa Sintética Fornecedora Ltda");
    expect(sent).toContain("congelados no envio da proposta");
    expect(sent).toContain("aaaaaaaaaaaa…");
    const none = buildProposalPdfMarkdown({ ...base, issuer: { mode: "snapshot", snapshot: { ...snapshot, profile: null }, sha256: null } }).markdown;
    expect(none).toContain("a empresa não estava cadastrada quando a proposta foi enviada");
  });
  it("legada: identidade e condições não registradas, sem preenchimento retroativo", () => {
    const { markdown } = buildProposalPdfMarkdown({ ...base, issuer: { mode: "not_recorded" }, conditions: null });
    expect(markdown).toContain("não registrada nesta proposta");
    expect(markdown).toContain("Os dados atuais da empresa não são aplicados retroativamente");
    expect(markdown).toContain("Condições comerciais não registradas nesta proposta");
    expect(markdown).not.toContain("Fornecedora Sintética");
  });
  it("conteúdo do cadastro é texto, nunca marcação; nome sintético do fornecedor marca o arquivo", () => {
    const { markdown, notices } = buildProposalPdfMarkdown({ ...base, issuer: { mode: "live", profile: { ...profile, tradeName: "# Empresa *Sintética*" } } });
    expect(markdown).toContain("\\# Empresa \\*Sintética\\*");
    expect(notices.join(" ")).toMatch(/SINTÉTICOS/);
  });
  it("logotipo: indisponível vira aviso; imagem válida vai ao cabeçalho; imagem ilegível não derruba a geração", async () => {
    expect(buildProposalPdfMarkdown({ ...base, logo: { ok: false, reason: "integrity" } }).notices.join(" ")).toContain("não confere com o registrado");
    expect(buildProposalPdfMarkdown({ ...base, logo: { ok: false, reason: "missing" } }).notices.join(" ")).toContain("não está mais no armazenamento");
    const hasImage = (b64: string) => /\/Subtype\s*\/Image/.test(Buffer.from(b64, "base64").toString("latin1"));
    const withLogo = await renderProposalPdf({ ...base, logo: { ok: true, bytes: tinyPng() }, now: TODAY });
    expect(hasImage(withLogo.base64)).toBe(true);
    const without = await renderProposalPdf({ ...base, logo: null, now: TODAY });
    expect(hasImage(without.base64)).toBe(false);
    const garbage = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
    const broken = await renderProposalPdf({ ...base, logo: { ok: true, bytes: garbage }, now: TODAY });
    expect(Buffer.from(broken.base64, "base64").subarray(0, 5).toString()).toBe("%PDF-");
    expect(hasImage(broken.base64)).toBe(false);
  });
});
