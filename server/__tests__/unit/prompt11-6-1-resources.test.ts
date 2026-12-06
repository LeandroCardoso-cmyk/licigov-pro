/**
 * PROMPT 11.6.1 — Frentes B/C/D com workers REAIS: threads do SO no instante da entrega, admissão por margem
 * real de memória (sem piso fixo) e recuperação após recusa. Dados 100% sintéticos.
 */
import { describe, it, expect, vi } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import {
  readWorkbookIsolated, spreadsheetSandboxStats, computeMemoryAdmission, processMemoryLimitBytes,
  DEFAULT_SPREADSHEET_LIMITS as L, MAX_CONCURRENT_PARSES, MIN_PARSE_BUDGET_MB,
} from "../../parsers/spreadsheetSandbox";

const XLSX = createRequire(import.meta.url)("xlsx") as typeof import("xlsx");
const HAS_PROC = existsSync("/proc/self/status") && existsSync("/proc/thread-self/comm");
/**
 * Threads do SO do sandbox: o worker se nomeia `xlsx-sandbox` (/proc/thread-self/comm). Contar pelo nome evita o
 * ruído de threads criadas sob demanda pelo runtime (pool do libuv, plataforma V8) — medido no CI.
 */
const sandboxThreads = () => {
  let n = 0;
  for (const t of readdirSync("/proc/self/task")) {
    try { if (readFileSync(`/proc/self/task/${t}/comm`, "utf8").trim() === "xlsx-sandbox") n++; } catch { /* thread encerrada durante a leitura */ }
  }
  return n;
};
const MB = 1024 * 1024;
/**
 * O Node só emite `exit` DEPOIS de `uv_thread_join` (a thread terminou em espaço de usuário). Em máquinas
 * carregadas (CI), a entrada /proc/self/task/<tid> pode sobreviver alguns ms até o kernel recolher a tarefa —
 * medido: resíduo no CI, zero em 400 tentativas locais. Tolerância CURTA e limitada. A entrega antes do exit
 * é detectada pelo contador `liveWorkers` (verificado ANTES desta espera); a contagem no SO confirma que,
 * logo depois, nenhuma thread do sandbox sobrevive (ver relatório 11.6.1, teste de mutação).
 */
const REAP_TOLERANCE_MS = 25;
async function sandboxThreadsAfterReap(): Promise<number> {
  const t0 = Date.now();
  let n = sandboxThreads();
  while (n > 0 && Date.now() - t0 < REAP_TOLERANCE_MS) {
    await new Promise((r) => setImmediate(r));
    n = sandboxThreads();
  }
  return n;
}

function workbook(rows: number): Buffer {
  const aoa: unknown[][] = [["Item", "Descrição", "Unidade", "Qtd", "Valor"]];
  for (let i = 0; i < rows; i++) aoa.push([i, `Produto fictício ${i}`, "UN", i % 7, i * 1.5]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Itens");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

describe("Frente B · threads reais do SO", () => {
  it.skipIf(!HAS_PROC)("ao entregar timeout/sucesso, nenhuma thread de worker remanescente no SO", async () => {
    const big = workbook(40_000);
    await readWorkbookIsolated(workbook(10)); // aquece
    expect(await sandboxThreadsAfterReap()).toBe(0);
    let seen = 0;
    const iv = setInterval(() => { seen = Math.max(seen, sandboxThreads()); }, 2);
    try {
      for (const limits of [{ ...L, timeoutMs: 150 }, L]) {
        const r = await readWorkbookIsolated(big, limits);
        // Contador de workers vivos (evento exit) ANTES de qualquer espera: detecta entrega antes do exit.
        expect(spreadsheetSandboxStats()).toMatchObject({ active: 0, liveWorkers: 0 });
        expect(await sandboxThreadsAfterReap()).toBe(0); // e no SO (tolerância só para o recolhimento do kernel)
        expect(r.ok).toBe(limits === L);
      }
    } finally {
      clearInterval(iv);
    }
    expect(seen).toBeGreaterThan(0); // a medição enxergou o worker (asserção não vazia)
  }, 60_000);

  it.skipIf(!HAS_PROC)("pico de threads de worker com 6 parses simultâneos ≤ MAX_CONCURRENT_PARSES", async () => {
    const big = workbook(15_000);
    let peak = 0;
    let peakLive = 0;
    const iv = setInterval(() => { peak = Math.max(peak, sandboxThreads()); peakLive = Math.max(peakLive, spreadsheetSandboxStats().liveWorkers); }, 2);
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => readWorkbookIsolated(big, i % 2 ? { ...L, timeoutMs: 40 } : L)));
    clearInterval(iv);
    expect(rs.filter((r) => r.ok).length).toBe(3);
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(MAX_CONCURRENT_PARSES);
    expect(peakLive).toBeLessThanOrEqual(MAX_CONCURRENT_PARSES);
    expect(spreadsheetSandboxStats()).toMatchObject({ active: 0, liveWorkers: 0 });
    expect(await sandboxThreadsAfterReap()).toBe(0);
  }, 120_000);
});

describe("Frente C · admissão por margem real de memória", () => {
  it("orçamento = (limite − RSS − reserva) / concorrência, com teto; sem piso fixo", () => {
    // Railway (medido): limite 24 GB, uso ~0,35 GB ⇒ teto de 768 MB por parse.
    expect(computeMemoryAdmission(24 * 1024 * MB, 350 * MB, 768)).toMatchObject({ admit: true, budgetMb: 768 });
    // Contêiner de 1 GB com 400 MB em uso: reserva 256 ⇒ margem 368 ⇒ 184 MB por parse (não 256 fixos).
    expect(computeMemoryAdmission(1024 * MB, 400 * MB, 768)).toMatchObject({ admit: true, budgetMb: 184 });
    // Contêiner de 512 MB com 300 MB em uso: margem negativa ⇒ não admite.
    expect(computeMemoryAdmission(512 * MB, 300 * MB, 768)).toMatchObject({ admit: false, budgetMb: 0 });
    // Margem abaixo do mínimo ⇒ não admite.
    const tight = computeMemoryAdmission(1024 * MB, 700 * MB, 768);
    expect(tight.budgetMb).toBeLessThan(MIN_PARSE_BUDGET_MB);
    expect(tight.admit).toBe(false);
    // Métrica inválida/ausente ⇒ falha fechada.
    expect(computeMemoryAdmission(Number.NaN, 0, 768).admit).toBe(false);
  });

  it("o limite visível ao processo vem do cgroup (quando houver) ou da memória total", () => {
    const limit = processMemoryLimitBytes();
    expect(limit).toBeGreaterThan(0);
    expect(Number.isFinite(limit)).toBe(true);
  });

  it("teto configurado abaixo do mínimo de admissão ⇒ recusa clara; o sistema se recupera em seguida (sem estado residual)", async () => {
    const big = workbook(60_000);
    const refused = await readWorkbookIsolated(big, { ...L, maxRssGrowthMb: 1 });
    // Orçamento efetivo = min(teto 1 MB, margem) ⇒ abaixo do mínimo de admissão ⇒ recusa transitória clara.
    expect(refused).toMatchObject({ ok: false, code: "SANDBOX_UNAVAILABLE" });
    if (!refused.ok) expect(refused.message).toMatch(/temporária/);
    expect(spreadsheetSandboxStats()).toMatchObject({ active: 0, liveWorkers: 0 });
    const ok = await readWorkbookIsolated(workbook(100));
    expect(ok.ok).toBe(true);
  }, 60_000);
});

describe("Frente C · guarda de RSS sob orçamento reduzido por pressão", () => {
  it("crescimento acima do orçamento reduzido (abaixo do teto) ⇒ recusa TRANSITÓRIA, não definitiva", async () => {
    const limitMb = Math.floor(processMemoryLimitBytes() / MB);
    const reserveMb = Math.max(256, Math.ceil(limitMb * 0.25));
    const real = process.memoryUsage.rss.bind(process.memoryUsage);
    let calls = 0;
    // 1ª leitura (admissão) simula margem de 160 MB ⇒ orçamento 80 MB < teto 768; depois o RSS "cresce" 500 MB.
    const spy = vi.spyOn(process.memoryUsage, "rss").mockImplementation(() =>
      calls++ === 0 ? (limitMb - reserveMb - 160) * MB : real() + (calls > 2 ? 500 * MB : 0));
    try {
      const r = await readWorkbookIsolated(workbook(20_000));
      expect(r).toMatchObject({ ok: false, code: "SANDBOX_UNAVAILABLE" });
    } finally {
      spy.mockRestore();
    }
    expect(spreadsheetSandboxStats()).toMatchObject({ active: 0, liveWorkers: 0 });
  }, 30_000);
});

describe("Frente D · ZIP com descomprimido acima do orçamento admitido", () => {
  it("recusado ANTES de descomprimir (sem crescimento de memória); mensagem clara; sem dados parciais", async () => {
    const { zipParts, minimalXlsxParts, rowXml } = await import("../helpers/xlsxParts");
    const bomb = await zipParts({ ...minimalXlsxParts(rowXml(1, ["a"])), "xl/media/zeros.bin": Buffer.alloc(100 * MB) });
    expect(bomb.length).toBeLessThan(2 * MB);
    const t0 = Date.now();
    const r = await readWorkbookIsolated(bomb, { ...L, maxRssGrowthMb: 80 });
    expect(r).toMatchObject({ ok: false, code: "SPREADSHEET_RESOURCE_LIMIT" });
    if (!r.ok) expect(r.message).toMatch(/memória/);
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(spreadsheetSandboxStats().liveWorkers).toBe(0);
  });

  it("abaixo do teto mas acima do orçamento DESTE momento (pressão transitória) ⇒ recusa transitória, não definitiva", async () => {
    const { zipParts, minimalXlsxParts, rowXml } = await import("../helpers/xlsxParts");
    const bomb = await zipParts({ ...minimalXlsxParts(rowXml(1, ["a"])), "xl/media/zeros.bin": Buffer.alloc(100 * MB) });
    const limitMb = Math.floor(processMemoryLimitBytes() / MB);
    const reserveMb = Math.max(256, Math.ceil(limitMb * 0.25));
    // RSS simulado deixa margem de 160 MB ⇒ orçamento 80 MB (< 100 MB declarados ≤ teto 768 MB).
    const spy = vi.spyOn(process.memoryUsage, "rss").mockReturnValue((limitMb - reserveMb - 160) * MB);
    try {
      const r = await readWorkbookIsolated(bomb);
      expect(r).toMatchObject({ ok: false, code: "SANDBOX_UNAVAILABLE" });
    } finally {
      spy.mockRestore();
    }
    expect(spreadsheetSandboxStats().liveWorkers).toBe(0);
  });
});
