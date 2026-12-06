/**
 * PROMPT 11.6 — leitura ISOLADA de planilhas (XLSX/XLS) com SheetJS 0.20.3.
 *
 * Compatibilidade (A–F): goldens gerados com a versão anterior (0.18.5) devem continuar idênticos; XLS binário
 * (BIFF8) continua suportado; valores brasileiros e zeros à esquerda preservados; reexecução idempotente.
 * Adversariais (G–R): malformado, tipo incompatível, faixa inflada, limites, timeout efetivo (worker encerrado),
 * memória, concorrência limitada, event loop responsivo, mensagens/logs sem conteúdo da planilha.
 * Dados 100% fictícios — nenhum documento real de prefeitura.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import ExcelJS from "exceljs";
import { XLSX_CORPUS, SHEETJS_FIXTURES, toGolden, type Golden } from "../helpers/xlsxCorpus";
import { zipParts, minimalXlsxParts, rowXml } from "../helpers/xlsxParts";
import {
  readWorkbookIsolated, inspectZipContainer, spreadsheetSandboxStats, DEFAULT_SPREADSHEET_LIMITS as L,
  MAX_CONCURRENT_PARSES, type SandboxResult,
} from "../../parsers/spreadsheetSandbox";
import { XlsxParser } from "../../parsers/xlsxParser";
import type { ParseOptions } from "../../parsers/baseParser";
import { classifyRowsOutcome, isDeterministicParserError, parserFailureMessage, OUTCOME_MESSAGE } from "../../domain/importOutcome";
import { validateUploadContent } from "../../services/ingestionUploadService";

const FIXTURES = path.resolve(__dirname, "../fixtures/spreadsheets");
const GOLDENS = JSON.parse(readFileSync(path.join(FIXTURES, "xlsx-goldens.json"), "utf8")) as Record<string, Golden>;
const XLSX = createRequire(import.meta.url)("xlsx") as typeof import("xlsx");
const IS_UTC = new Date(2026, 0, 1).getTimezoneOffset() === 0;

const opts = (over: Partial<ParseOptions> = {}): ParseOptions => ({
  importSessionId: 1, organizationId: 999_001, sourceFileName: "itens.xlsx",
  sourceMimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ...over,
} as ParseOptions);

async function exceljsBuffer(build: (wb: ExcelJS.Workbook) => void): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function golden(r: SandboxResult): Golden {
  if (!r.ok) throw new Error(`esperado ok, veio ${r.code}`);
  return toGolden(r.sheetNames, r.matrices);
}

/** Datas: o golden foi gerado em UTC; fora de UTC compara só a data civil (o parser usa só YYYY-MM-DD). */
function normalizeDates(g: Golden): Golden {
  if (IS_UTC) return g;
  return JSON.parse(JSON.stringify(g, (_k, v) => (v && typeof v === "object" && "date" in v ? { date: String(v.date).slice(0, 10) } : v)));
}

afterEach(() => vi.restoreAllMocks());

describe("A–F · compatibilidade com a versão anterior (goldens 0.18.5)", () => {
  for (const key of Object.keys(XLSX_CORPUS)) {
    it(`golden '${key}' (XLSX gerado pelo ExcelJS) idêntico`, async () => {
      const r = await readWorkbookIsolated(await exceljsBuffer(XLSX_CORPUS[key]));
      expect(normalizeDates(golden(r))).toEqual(normalizeDates(GOLDENS[key]));
    });
  }
  for (const [key, file] of Object.entries(SHEETJS_FIXTURES)) {
    it(`golden '${key}' (XLSX de outro gerador) idêntico`, async () => {
      const r = await readWorkbookIsolated(readFileSync(path.join(FIXTURES, file)));
      expect(normalizeDates(golden(r))).toEqual(normalizeDates(GOLDENS[key]));
    });
  }

  it("A · XLSX legítimo: itens com descrição, unidade, quantidade e valor", async () => {
    const buf = await exceljsBuffer(XLSX_CORPUS.cotacoes);
    const res = await new XlsxParser().safeParse(buf, opts());
    expect(res.errors).toEqual([]);
    expect(res.items.length).toBe(3);
    const first = res.items[0];
    expect(first.rawDescription).toContain("Caneta esferográfica azul");
    expect(first.rawUnit).toBe("UN");
    expect(first.rawQuantity).toBe("50");
    expect(first.rawTypedValues).toBeDefined();
  });

  it("B · XLS binário (BIFF8) legítimo continua suportado — sem renomear para XLSX", async () => {
    const buf = readFileSync(path.join(FIXTURES, "itens-biff8.xls"));
    expect(buf.subarray(0, 4).toString("hex")).toBe("d0cf11e0"); // contêiner OLE/CFB real
    const res = await new XlsxParser().safeParse(buf, opts({ sourceFileName: "itens.xls", sourceMimeType: "application/vnd.ms-excel" }));
    expect(res.errors).toEqual([]);
    expect(res.items.map((i) => i.rawDescription)).toEqual(["Caneta azul", "Papel A4"]);
    expect(res.items.map((i) => i.rawUnit)).toEqual(["UN", "RS"]);
  });

  it("C · valores brasileiros, zeros à esquerda e acentuação preservados (XLSX e XLS)", async () => {
    const aoa = [
      ["Código", "Descrição", "Unidade", "Qtd", "Valor unitário"],
      ["00123", "Açúcar cristal — pacote 5 kg", "PCT", 12, 1234.56],
      ["000045", "Café torrado e moído", "KG", 3, 0.1],
    ];
    for (const bookType of ["xlsx", "biff8"] as const) {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Itens");
      const buf = XLSX.write(wb, { type: "buffer", bookType }) as Buffer;
      const r = await readWorkbookIsolated(buf);
      expect(r.ok && r.matrices.get("Itens")).toEqual(aoa);
      const res = await new XlsxParser().safeParse(buf, opts());
      expect(res.items).toHaveLength(2);
      expect(res.items[0].rawDescription).toBe("Açúcar cristal — pacote 5 kg");
      expect(res.items[0].rawUnitPrice).toBe("1234,56"); // exibição pt-BR sem milhar; valor tipado exato
      expect(res.items[0].rawTypedValues?.unitPrice ?? res.items[0].rawTypedValues).toBeTruthy();
    }
  });

  it("D · múltiplas abas: ordem e nomes preservados; aba-alvo selecionável", async () => {
    const r = await readWorkbookIsolated(await exceljsBuffer(XLSX_CORPUS.abas));
    expect(r.ok && r.sheetNames).toEqual(["Capa", "Oculta", "Itens", "Vazia"]);
    const res = await new XlsxParser().safeParse(await exceljsBuffer(XLSX_CORPUS.abas), opts({ sheetName: "Itens" }));
    expect(res.errors).toEqual([]);
    expect(res.rawMetadata).toMatchObject({ processedSheet: "Itens" });
  });

  it("F · reexecução idempotente: mesmo arquivo ⇒ mesma matriz e mesmos itens", async () => {
    const buf = await exceljsBuffer(XLSX_CORPUS.cotacoes);
    const [a, b] = [await readWorkbookIsolated(buf), await readWorkbookIsolated(buf)];
    expect(golden(a)).toEqual(golden(b));
    const p = new XlsxParser();
    const strip = (r: Awaited<ReturnType<XlsxParser["safeParse"]>>) => r.items.map(({ id: _id, sourceLocation: { extractedAt: _at, ...loc }, ...rest }) => ({ ...rest, loc }));
    expect(strip(await p.safeParse(buf, opts()))).toEqual(strip(await p.safeParse(buf, opts())));
  });
});

describe("G–R · ingestão adversarial", () => {
  it("G · arquivo malformado ⇒ CORRUPT_FILE determinístico (sem retry), mensagem clara", async () => {
    for (const buf of [Buffer.from("PK\x03\x04lixo-sem-estrutura-zip"), Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3])]) {
      const r = await readWorkbookIsolated(buf);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("CORRUPT_FILE");
    }
    const res = await new XlsxParser().safeParse(Buffer.from("PK\x03\x04lixo"), opts());
    expect(res.errors[0]).toMatchObject({ code: "CORRUPT_FILE", fatal: true });
    expect(isDeterministicParserError("CORRUPT_FILE")).toBe(true);
  });

  it("H · extensão/MIME incompatível com o conteúdo é recusada antes do parser", () => {
    const xlsxBytes = Buffer.from("PK\x03\x04qualquer");
    const xlsBytes = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
    expect(() => validateUploadContent({ buffer: xlsxBytes, declaredMime: "application/vnd.ms-excel", fileName: "x.xls" })).toThrow(/não corresponde/);
    expect(() => validateUploadContent({ buffer: xlsBytes, declaredMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fileName: "x.xlsx" })).toThrow(/não corresponde/);
    expect(() => validateUploadContent({ buffer: Buffer.from("%PDF-1.7"), declaredMime: "application/vnd.ms-excel", fileName: "x.xls" })).toThrow(/não corresponde/);
  });

  it("I · faixa <dimension> inflada (A1:XFD1048576) é recortada ao dado real — sem amplificação", async () => {
    const buf = await zipParts(minimalXlsxParts(rowXml(1, ["Descrição", "Valor"]) + rowXml(2, ["Item fictício", 1]), "A1:XFD1048576"));
    const t0 = Date.now();
    const r = await readWorkbookIsolated(buf);
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(r.ok && r.matrices.get("S")).toEqual([["Descrição", "Valor"], ["Item fictício", 1]]);
  });

  it("J · limites de abas, linhas e células ⇒ SPREADSHEET_LIMIT_EXCEEDED (nunca dados parciais)", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => rowXml(i + 1, [`Item ${i}`, i]) ).join("");
    const buf = await zipParts(minimalXlsxParts(rows));
    const byRows = await readWorkbookIsolated(buf, { ...L, maxRows: 50 });
    expect(byRows).toMatchObject({ ok: false, code: "SPREADSHEET_LIMIT_EXCEEDED" });
    const byCells = await readWorkbookIsolated(buf, { ...L, maxCells: 100 });
    expect(byCells).toMatchObject({ ok: false, code: "SPREADSHEET_LIMIT_EXCEEDED" });
    const bySheets = await readWorkbookIsolated(await exceljsBuffer(XLSX_CORPUS.abas), { ...L, maxSheets: 3 });
    expect(bySheets).toMatchObject({ ok: false, code: "SPREADSHEET_LIMIT_EXCEEDED" });
    expect(await readWorkbookIsolated(buf, { ...L, maxRows: 60, maxCells: 120 })).toMatchObject({ ok: true });
  });

  it("J · contêiner ZIP: entradas e tamanho descomprimido declarado acima do limite ⇒ recusado antes de descomprimir", async () => {
    const legit = await zipParts(minimalXlsxParts(rowXml(1, ["a"])));
    const z = inspectZipContainer(legit);
    expect(z).toMatchObject({ entries: 5, zip64: false });
    expect(z!.declaredUncompressed).toBeGreaterThan(0);
    expect(await readWorkbookIsolated(legit, { ...L, maxZipEntries: 4 })).toMatchObject({ ok: false, code: "SPREADSHEET_LIMIT_EXCEEDED" });
    // "zip bomb" sintético: 64 MB de zeros comprimem para ~64 KB.
    const bomb = await zipParts({ ...minimalXlsxParts(rowXml(1, ["a"])), "xl/media/zeros.bin": Buffer.alloc(64 * 1024 * 1024) });
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(await readWorkbookIsolated(bomb, { ...L, maxUncompressedBytes: 32 * 1024 * 1024 })).toMatchObject({ ok: false, code: "SPREADSHEET_LIMIT_EXCEEDED" });
  });

  it("K/L · timeout EFETIVO: o worker é encerrado (não é Promise.race) e nada fica pendurado", async () => {
    const big = bigWorkbook(40_000);
    const full = await readWorkbookIsolated(big);
    expect(full.ok).toBe(true);
    const fullMs = full.durationMs;
    const t0 = Date.now();
    const r = await readWorkbookIsolated(big, { ...L, timeoutMs: 50 });
    const elapsed = Date.now() - t0;
    expect(r).toMatchObject({ ok: false, code: "SPREADSHEET_TIMEOUT" });
    // Devolve logo após o limite — bem antes do tempo que o parse completo levaria (o trabalho foi interrompido).
    expect(elapsed).toBeLessThan(Math.max(fullMs / 2, 400));
    expect(isDeterministicParserError("SPREADSHEET_TIMEOUT")).toBe(true);
    await new Promise((res) => setTimeout(res, 200));
    expect(spreadsheetSandboxStats().active).toBe(0);
    expect(process.getActiveResourcesInfo().filter((x) => x === "MessagePort").length).toBe(0); // worker encerrado
  }, 60_000);

  it("M · memória: crescimento acima do teto encerra o worker ⇒ SPREADSHEET_RESOURCE_LIMIT; processo segue vivo", async () => {
    const r = await readWorkbookIsolated(bigWorkbook(60_000), { ...L, maxHeapMb: 32, maxRssGrowthMb: 80 });
    expect(r).toMatchObject({ ok: false, code: "SPREADSHEET_RESOURCE_LIMIT" });
    expect(isDeterministicParserError("SPREADSHEET_RESOURCE_LIMIT")).toBe(true);
    expect(await readWorkbookIsolated(readFileSync(path.join(FIXTURES, "itens-biff8.xls")))).toMatchObject({ ok: true });
  }, 60_000);

  it("N/O · concorrência limitada (semáforo) e event loop responsivo durante parses pesados", async () => {
    const big = bigWorkbook(20_000);
    let maxActive = 0;
    let ticks = 0;
    const iv = setInterval(() => { ticks++; maxActive = Math.max(maxActive, spreadsheetSandboxStats().active); }, 10);
    const t0 = Date.now();
    const results = await Promise.all(Array.from({ length: 5 }, () => readWorkbookIsolated(big)));
    const elapsed = Date.now() - t0;
    clearInterval(iv);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(maxActive).toBeLessThanOrEqual(MAX_CONCURRENT_PARSES);
    expect(maxActive).toBeGreaterThan(0);
    expect(spreadsheetSandboxStats()).toMatchObject({ active: 0, waiting: 0 });
    // O parse roda fora da thread principal: o timer de 10 ms continua disparando (tolerância ampla p/ CI).
    expect(ticks).toBeGreaterThan(Math.floor(elapsed / 10 / 4));
  }, 120_000);

  it("P · o worker não recebe tenant/sessão: a API só aceita bytes, limites e contexto de observabilidade", () => {
    expect(readWorkbookIsolated.length).toBe(1); // (buffer, limits?, context?) — sem organizationId de autoridade
    const src = readFileSync(path.resolve(__dirname, "../../parsers/spreadsheetSandbox.ts"), "utf8");
    const workerData = src.match(/workerData: \{([^}]*)\}/)?.[1] ?? "";
    expect(workerData.replace(/\s/g, "")).toBe("xlsxPath:xlsxModulePath(),bytes:bytes.buffer,limits");
  });

  it("Q/R · falhas: mensagem ao usuário e logs SEM conteúdo da planilha nem stack trace", async () => {
    const lines: string[] = [];
    for (const m of ["log", "info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); });
    const SECRET = "CPF-000.000.000-00-SEGREDO-FICTICIO";
    const malformed = Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.from(SECRET)]);
    const limited = await zipParts(minimalXlsxParts(Array.from({ length: 20 }, (_, i) => rowXml(i + 1, [SECRET, i])).join("")));
    const results = [
      await readWorkbookIsolated(malformed),
      await readWorkbookIsolated(limited, { ...L, maxRows: 5 }),
      await readWorkbookIsolated(limited, { ...L, timeoutMs: 1 }),
    ];
    for (const r of results) {
      expect(r.ok).toBe(false);
      if (!r.ok) { expect(r.message).not.toContain(SECRET); expect(r.message).not.toMatch(/\bat \w|Error:|node:/); }
    }
    const ok = await readWorkbookIsolated(limited);
    expect(ok.ok).toBe(true);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toContain(SECRET);
  });

  it("classificação: limites/timeout/memória ⇒ PARSER_FAILED terminal (sem auto-retry) com mensagem específica", () => {
    for (const code of ["SPREADSHEET_LIMIT_EXCEEDED", "SPREADSHEET_TIMEOUT", "SPREADSHEET_RESOURCE_LIMIT"]) {
      expect(classifyRowsOutcome({ itemCount: 0, warningCodes: [], fatalCode: code, itemsNeedAttention: false })).toBe("PARSER_FAILED");
      expect(parserFailureMessage(code)).not.toBe(OUTCOME_MESSAGE.PARSER_FAILED);
    }
    // Indisponibilidade do sandbox é transitória: segue o retry/backoff existente.
    expect(classifyRowsOutcome({ itemCount: 0, warningCodes: [], fatalCode: "PARSER_FAILURE", itemsNeedAttention: false })).toBeNull();
    expect(parserFailureMessage("CORRUPT_FILE")).toBe(OUTCOME_MESSAGE.PARSER_FAILED);
  });
});

function bigWorkbook(rows: number): Buffer {
  const aoa: unknown[][] = [["Item", "Descrição", "Unidade", "Qtd", "Valor", "Marca", "Modelo", "Fornecedor"]];
  for (let i = 0; i < rows; i++) aoa.push([i, `Produto fictício ${i}`, "UN", i % 7, i * 1.5, "Marca X", "Mod Y", "Fornecedor Z"]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Itens");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

describe("não regressão: códigos pré-existentes", () => {
  it("PROCESSING_TIMEOUT do PDF continua transitório (retry existente) — os códigos de planilha são próprios", () => {
    expect(isDeterministicParserError("PROCESSING_TIMEOUT")).toBe(false);
  });
});

describe("auditoria independente — regressões", () => {
  it("P1-1 · linha esparsa além do limite NÃO é descartada em silêncio ⇒ SPREADSHEET_LIMIT_EXCEEDED", async () => {
    const buf = await zipParts(minimalXlsxParts(rowXml(1, ["Descrição", "Valor"]) + rowXml(2, ["Item", 1]) + rowXml(300_000, ["Item escondido", 9]), "A1:B2"));
    expect(await readWorkbookIsolated(buf)).toMatchObject({ ok: false, code: "SPREADSHEET_LIMIT_EXCEEDED" });
    const ok = await readWorkbookIsolated(buf, { ...L, maxRows: 300_000 });
    expect(ok.ok && ok.matrices.get("S")?.length).toBe(300_000);
  }, 60_000);

  it("P1-2 · aba chamada \"__proto__\" (nome válido no Excel) é lida normalmente, sem falha transitória", async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Descrição", "Unidade", "Qtd", "Valor"], ["Caneta", "UN", 2, 1.5]]), "Itens");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Leia-me", "texto"]]), "__proto__");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const r = await readWorkbookIsolated(buf);
    expect(r.ok && r.sheetNames).toEqual(["Itens", "__proto__"]);
    const res = await new XlsxParser().safeParse(buf, opts());
    expect(res.errors).toEqual([]);
    expect(res.items).toHaveLength(1);
    const res2 = await new XlsxParser().safeParse(buf, opts({ sheetName: "__proto__" }));
    expect(res2.errors.filter((e) => e.fatal)).toEqual([]);
  });

  it("P1-3 · teto de RSS derivado da memória do contêiner (256–768 MB), não um valor fixo maior", () => {
    expect(L.maxRssGrowthMb).toBeGreaterThanOrEqual(256);
    expect(L.maxRssGrowthMb).toBeLessThanOrEqual(768);
  });

  it("P2 · o worker não herda segredos do ambiente (env vazio)", () => {
    const src = readFileSync(path.resolve(__dirname, "../../parsers/spreadsheetSandbox.ts"), "utf8");
    expect(src).toMatch(/env: \{\},/);
    expect(src).toMatch(/execArgv: \[\],/);
  });
});
