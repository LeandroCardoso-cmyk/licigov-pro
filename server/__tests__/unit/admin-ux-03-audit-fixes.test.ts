/**
 * ADMIN-UX-03 — correções da auditoria independente: logotipo inspecionado de forma síncrona (PNG corrompido/bomba não
 * derruba o processo), falha de integridade do snapshot explícita, próxima tarifa por provedor e limite do site após o
 * prefixo. Sem banco, sem rede, sem chamada de IA.
 */
import { describe, it, expect } from "vitest";
import { deflateSync } from "node:zlib";
import { inspectJpeg, inspectLogoImage, inspectPng, LOGO_MAX_SIDE_PX } from "../../services/logoImageSafety";
import { buildProposalPdfMarkdown, renderProposalPdf, type ProposalPdfInput } from "../../services/commercialProposalPdf";
import { nextPriceAfter } from "../../domain/aiCostMethodology";
import { validateSupplierProfile } from "@shared/supplierCompanyProfile";
import { buildPng, tinyPng } from "../fixtures/tinyPng";

const TODAY = new Date("2026-12-09T15:00:00Z");
const jpeg = (w: number, h: number) => {
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]), sof, Buffer.from([0xff, 0xd9])]);
};
// Linhas 2×2 RGBA com dados válidos, mas IDAT que NÃO é zlib (caso reproduzido pela auditoria: Z_DATA_ERROR no png-js).
const corruptRgba = () => buildPng({ width: 2, height: 2, idat: Buffer.from([0x78, 0x9c, 0xff, 0xff, 0x00, 0x13, 0x37]) });

describe("logotipo — inspeção síncrona antes do PDFKit", () => {
  it("PNG válido aceito com dimensões", () => {
    expect(inspectPng(tinyPng())).toEqual({ ok: true, width: 2, height: 2 });
    expect(inspectLogoImage(tinyPng()).ok).toBe(true);
  });
  it("PNG corrompido, truncado, entrelaçado, com filtro inválido ou tamanho incoerente é recusado", () => {
    expect(inspectPng(corruptRgba())).toMatchObject({ ok: false, reason: expect.stringContaining("corrompido") });
    expect(inspectPng(tinyPng().subarray(0, 40))).toMatchObject({ ok: false });
    expect(inspectPng(buildPng({ width: 2, height: 2, omitEnd: true, idat: deflateSync(Buffer.alloc(18)) }))).toMatchObject({ ok: false, reason: "PNG incompleto." });
    expect(inspectPng(buildPng({ width: 2, height: 2, interlace: 1, idat: deflateSync(Buffer.alloc(18)) }))).toMatchObject({ ok: false, reason: expect.stringContaining("entrelaçado") });
    const badFilter = Buffer.alloc(18); badFilter[0] = 9;
    expect(inspectPng(buildPng({ width: 2, height: 2, idat: deflateSync(badFilter) }))).toMatchObject({ ok: false, reason: expect.stringContaining("filtro") });
    expect(inspectPng(buildPng({ width: 2, height: 2, idat: deflateSync(Buffer.alloc(10)) }))).toMatchObject({ ok: false, reason: expect.stringContaining("incoerente") });
    expect(inspectPng(buildPng({ width: 2, height: 2, colorType: 5, idat: deflateSync(Buffer.alloc(18)) }))).toMatchObject({ ok: false });
    expect(inspectPng(buildPng({ width: 2, height: 2, colorType: 3, idat: deflateSync(Buffer.alloc(6)) }))).toMatchObject({ ok: false, reason: "PNG indexado sem paleta." });
  });
  it("bomba de descompressão: dimensões acima do limite recusadas SEM descomprimir", () => {
    const bomb = buildPng({ width: 60_000, height: 60_000, idat: deflateSync(Buffer.alloc(16)) });
    expect(inspectPng(bomb)).toMatchObject({ ok: false, reason: expect.stringContaining(`${LOGO_MAX_SIDE_PX}`) });
    // Dados maiores que o declarado também param no teto de saída (maxOutputLength).
    const oversize = buildPng({ width: 2, height: 2, idat: deflateSync(Buffer.alloc(5_000_000)) });
    expect(inspectPng(oversize)).toMatchObject({ ok: false });
  });
  it("JPEG: dimensões pelo SOF; grande demais, truncado ou sem SOF é recusado; formato pelo conteúdo", () => {
    expect(inspectJpeg(jpeg(300, 100))).toEqual({ ok: true, width: 300, height: 100 });
    expect(inspectJpeg(jpeg(5000, 100))).toMatchObject({ ok: false });
    expect(inspectJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x40, 0x00]))).toMatchObject({ ok: false, reason: "JPEG truncado." });
    expect(inspectJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toMatchObject({ ok: false });
    expect(inspectLogoImage(Buffer.from("GIF89a-qualquer"))).toMatchObject({ ok: false });
  });
  it("PDF com PNG RGBA corrompido: gerado sem imagem, com aviso, e o processo segue vivo", async () => {
    const uncaught: unknown[] = [];
    const onErr = (e: unknown) => uncaught.push(e);
    process.on("uncaughtException", onErr);
    try {
      const base: ProposalPdfInput = {
        proposal: { sequenceNo: 1, title: "Licenciamento", scope: null, modules: [], amountCents: 100_000, billingPeriod: "monthly", termMonths: 12, validUntil: null, displayState: "draft", rowVersion: 0 },
        client: { legalName: "Órgão Exemplo", cnpj: null, uf: null, municipio: null },
        issuer: { mode: "live", profile: null }, conditions: null, syntheticEnvironment: false,
      };
      const out = await renderProposalPdf({ ...base, logo: { ok: true, bytes: corruptRgba() }, now: TODAY });
      await new Promise((r) => setTimeout(r, 300)); // dá tempo a qualquer callback assíncrono do zlib
      const pdf = Buffer.from(out.base64, "base64");
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(/\/Subtype\s*\/Image/.test(pdf.toString("latin1"))).toBe(false);
      expect(uncaught).toEqual([]);
    } finally {
      process.off("uncaughtException", onErr);
    }
  });
});

describe("integridade do snapshot, tarifa por provedor e site", () => {
  it("snapshot divergente da impressão digital vira FALHA DE INTEGRIDADE explícita (sem dado substituto)", () => {
    const { markdown } = buildProposalPdfMarkdown({
      proposal: { sequenceNo: 1, title: "X", scope: null, modules: [], amountCents: 1, billingPeriod: "monthly", termMonths: 1, validUntil: null, displayState: "sent", rowVersion: 1 },
      client: { legalName: "Órgão", cnpj: null, uf: null, municipio: null }, issuer: { mode: "integrity_failed" }, conditions: null, syntheticEnvironment: false,
    });
    expect(markdown).toContain("FALHA DE INTEGRIDADE");
    expect(markdown).not.toContain("anterior ao cadastro empresarial");
  });
  it("próxima tarifa respeita o provedor (mesmo filtro da tarifa vigente)", () => {
    expect(nextPriceAfter("gemini-3.8-flash", TODAY, { provider: "gemini" })?.effectiveFrom).toBe("2027-01-01T00:00:00Z");
    expect(nextPriceAfter("gemini-3.8-flash", TODAY, { provider: "mock" })).toBeNull();
  });
  it("site: limite conferido DEPOIS do prefixo https://", () => {
    const host = `${"a".repeat(62)}.${"b".repeat(62)}.${"c".repeat(62)}.${"d".repeat(62)}.br`; // 254 caracteres sem esquema ⇒ 262 com https://
    const r = validateSupplierProfile({ legalName: "Empresa Sintética", cnpj: "11222333000181", website: host });
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.errors.website).toMatch(/no máximo 254/);
  });
});
