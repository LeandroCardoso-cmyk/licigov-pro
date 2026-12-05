/**
 * PROMPT 11.6 — leitura ISOLADA de planilhas não confiáveis (XLSX/XLS) para o pipeline canônico de ingestão.
 *
 * Antes: `XLSX.read` rodava na thread principal, sem timeout e sem limite de recursos — um arquivo malformado
 * (zip-bomb, faixa inflada, ReDoS) podia travar o event loop e a fila serial de ingestão de TODOS os tenants.
 *
 * Agora o parse acontece num `worker_thread` descartável, um por arquivo:
 * - **timeout real**: ao estourar, `worker.terminate()` interrompe a execução JS do worker (inclusive laço
 *   síncrono do parser) e libera o isolate — não é `Promise.race`;
 * - **memória**: guarda AMOSTRADO (50 ms) do heap do worker (API `worker.getHeapStatistics`, quando existe) e do
 *   crescimento do RSS do processo — acima do teto o worker é encerrado. `resourceLimits` também é configurado
 *   (defesa em profundidade), mas foi MEDIDO como não aplicado no Node 22.23 local: não é a garantia. Limitação
 *   residual: entre duas amostras a alocação pode ultrapassar o teto transitoriamente; o RSS é do processo
 *   (parses concorrentes somam) — conservador, nunca permissivo;
 * - **concorrência**: semáforo FIFO por processo (`MAX_CONCURRENT_PARSES`);
 * - **limites estruturais** (abas, linhas, células, entradas e tamanho descomprimido declarado do ZIP), aplicados
 *   sobre o que é efetivamente lido, com erro explícito — nunca dados parciais silenciosos;
 * - o worker recebe SÓ os bytes e os limites: nada de tenant, sessão, nome ou caminho de arquivo do cliente, e
 *   roda com `env` vazio (não herda segredos). `worker_threads` protege a DISPONIBILIDADE; não é fronteira de
 *   segurança contra execução de código (mesmo processo) — essa proteção vem da versão corrigida do parser.
 *
 * A extração (`sheet_to_json(header:1, defval:"")`, `cellDates:true`) é a MESMA do parser anterior, para paridade
 * dos valores importados. Fórmulas não são avaliadas (SheetJS lê o valor armazenado); macros e links externos
 * não são executados.
 */
import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";
import os from "node:os";
import { Semaphore } from "../_core/semaphore";
import { serviceLogger } from "../services/observabilityService";

const log = serviceLogger("spreadsheetSandbox");

export interface SpreadsheetLimits {
  /** Tempo máximo de parse (ms) — o worker é encerrado ao estourar. */
  timeoutMs: number;
  /** Heap V8 do worker, em MB (resourceLimits + amostragem do heap do worker, quando a API existe). */
  maxHeapMb: number;
  /** Crescimento máximo do RSS do processo durante o parse, em MB (guarda amostrado; cobre memória externa). */
  maxRssGrowthMb: number;
  /** Abas por pasta de trabalho. */
  maxSheets: number;
  /** Linhas com dados por aba. */
  maxRows: number;
  /** Células (área retangular efetivamente extraída) somadas em todas as abas. */
  maxCells: number;
  /** Entradas do contêiner ZIP (XLSX). */
  maxZipEntries: number;
  /** Soma dos tamanhos descomprimidos DECLARADOS no diretório central do ZIP (bytes). */
  maxUncompressedBytes: number;
}

/**
 * Limites padrão. Medidos localmente (ver relatório PROMPT 11.6): uma planilha legítima de 100 mil linhas × 10
 * colunas é lida em poucos segundos com heap bem abaixo de 512 MB. O teto de itens extraídos do parser (5.000)
 * continua sendo o limite de negócio; estes limites protegem a disponibilidade.
 */
/**
 * Teto de crescimento do RSS proporcional à memória REAL disponível ao processo (limite do cgroup do
 * contêiner, quando existe; senão a memória total): 20% dela, entre 256 e 768 MB — nunca um valor fixo maior
 * que o contêiner (o OOM killer derrubaria o servidor antes do guarda agir).
 */
function defaultRssGrowthMb(): number {
  const constrained = typeof process.constrainedMemory === "function" ? process.constrainedMemory() : 0;
  const total = constrained && constrained > 0 && constrained < os.totalmem() ? constrained : os.totalmem();
  return Math.round(Math.min(768, Math.max(256, (total / (1024 * 1024)) * 0.2)));
}

export const DEFAULT_SPREADSHEET_LIMITS: SpreadsheetLimits = Object.freeze({
  timeoutMs:            60_000,
  maxHeapMb:            512,
  maxRssGrowthMb:       defaultRssGrowthMb(),
  maxSheets:            200,
  maxRows:              200_000,
  maxCells:             2_000_000,
  maxZipEntries:        20_000,
  maxUncompressedBytes: 1024 * 1024 * 1024,
});

export const MAX_CONCURRENT_PARSES = 2;
const MB = 1024 * 1024;
const MEMORY_SAMPLE_MS = 50;
const semaphore = new Semaphore(MAX_CONCURRENT_PARSES);

export type SandboxFailureCode =
  | "CORRUPT_FILE"
  | "SPREADSHEET_LIMIT_EXCEEDED"
  | "SPREADSHEET_TIMEOUT"
  | "SPREADSHEET_RESOURCE_LIMIT"
  | "SANDBOX_UNAVAILABLE";

export type MatrixCell = string | number | boolean | Date | null;

export type SandboxResult =
  | { ok: true; sheetNames: string[]; matrices: Map<string, MatrixCell[][]>; durationMs: number }
  | { ok: false; code: SandboxFailureCode; message: string; durationMs: number };

/** Mensagens ao usuário — claras, sem detalhes internos nem conteúdo do arquivo. */
export const SANDBOX_MESSAGES: Record<SandboxFailureCode, string> = {
  CORRUPT_FILE: "Não foi possível ler a planilha: o arquivo está inválido, corrompido ou em formato não reconhecido.",
  SPREADSHEET_LIMIT_EXCEEDED: "A planilha excede os limites de processamento (abas, linhas ou células). Divida o arquivo ou remova abas e linhas sem uso e envie novamente.",
  SPREADSHEET_TIMEOUT: "O processamento da planilha excedeu o tempo máximo e foi interrompido. Verifique o arquivo (ou divida-o) e envie novamente.",
  SPREADSHEET_RESOURCE_LIMIT: "A planilha exigiu mais memória do que o permitido e o processamento foi interrompido. Divida o arquivo e envie novamente.",
  SANDBOX_UNAVAILABLE: "Falha temporária ao processar a planilha. Tente novamente.",
};

// ─── Inspeção do contêiner ZIP (XLSX) — antes de descomprimir qualquer coisa ──────────────────────

export interface ZipInspection { entries: number; declaredUncompressed: number; zip64: boolean }

/**
 * Lê o diretório central do ZIP (sem descomprimir). Retorna null se não houver EOCD válido — o parser decide
 * (arquivo corrompido). Valores DECLARADOS podem mentir: isto é só uma triagem barata; a proteção efetiva é o
 * heap limitado + timeout + limites de linhas/células dentro do worker.
 */
export function inspectZipContainer(buf: Buffer): ZipInspection | null {
  const min = Math.max(0, buf.length - (0xffff + 22));
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) !== 0x06054b50) continue;
    const total = buf.readUInt16LE(i + 10);
    const cdSize = buf.readUInt32LE(i + 12);
    const cdOffset = buf.readUInt32LE(i + 16);
    const zip64 = total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff;
    if (zip64) return { entries: total, declaredUncompressed: Number.POSITIVE_INFINITY, zip64: true };
    if (cdOffset + cdSize > buf.length) return null;
    let p = cdOffset;
    let entries = 0;
    let declared = 0;
    while (p + 46 <= cdOffset + cdSize && buf.readUInt32LE(p) === 0x02014b50) {
      const usize = buf.readUInt32LE(p + 24);
      if (usize === 0xffffffff) return { entries: entries + 1, declaredUncompressed: Number.POSITIVE_INFINITY, zip64: true };
      declared += usize;
      entries++;
      p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
    return { entries: Math.max(entries, total), declaredUncompressed: declared, zip64: false };
  }
  return null;
}

// ─── Código do worker (CommonJS, avaliado num isolate próprio) ───────────────────────────────────
// Inline (eval) para funcionar igual no Vitest e no bundle único do esbuild (dist/index.js), sem entry extra.
const WORKER_SOURCE = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
(function run() {
  const { xlsxPath, bytes, limits } = workerData;
  let XLSX;
  try { XLSX = require(xlsxPath); }
  catch (e) { parentPort.postMessage({ ok: false, code: "SANDBOX_UNAVAILABLE" }); return; }
  const limit = (detail) => parentPort.postMessage({ ok: false, code: "SPREADSHEET_LIMIT_EXCEEDED", detail });
  let wb;
  try {
    // Sem sheetRows: truncar no parse descartaria em silêncio linhas esparsas além do limite. A leitura é
    // completa (memória/tempo contidos pelos guardas do processo principal) e o limite é verificado abaixo.
    wb = XLSX.read(Buffer.from(bytes), { type: "buffer", cellDates: true });
  } catch (e) {
    parentPort.postMessage({ ok: false, code: "CORRUPT_FILE" });
    return;
  }
  const names = wb.SheetNames || [];
  if (names.length > limits.maxSheets) return limit("sheets");
  let cells = 0;
  const matrices = []; // alinhado a SheetNames — nunca objeto indexado pelo nome (ex.: aba "__proto__")
  for (const name of names) {
    const ws = wb.Sheets[name];
    if (!ws) { matrices.push([]); continue; }
    if (ws["!ref"]) {
      const range = XLSX.utils.decode_range(ws["!ref"]);
      let maxR = -1, maxC = -1;
      for (const k in ws) {
        if (k.charCodeAt(0) === 33) continue; // "!"
        const a = XLSX.utils.decode_cell(k);
        if (a.r > maxR) maxR = a.r;
        if (a.c > maxC) maxC = a.c;
      }
      if (maxR >= limits.maxRows) return limit("rows");
      // Dado REAL além da faixa declarada (<dimension> inconsistente): amplia a faixa para incluí-lo — nunca
      // descarta células em silêncio (sheet_to_json só lê dentro de !ref).
      if (maxR > range.e.r || maxC > range.e.c) {
        range.e.r = Math.max(range.e.r, maxR);
        range.e.c = Math.max(range.e.c, maxC);
        ws["!ref"] = XLSX.utils.encode_range(range);
      }
      let area = Math.max(0, range.e.r - range.s.r + 1) * Math.max(0, range.e.c - range.s.c + 1);
      if (area > limits.maxCells - cells) {
        // Faixa declarada inflada (ex.: formatação até a linha 1.048.576): recorta ao último dado REAL.
        // Só neste caso — faixas normais seguem idênticas ao parser anterior (paridade).
        if (maxR < range.s.r || maxC < range.s.c) { matrices.push([]); continue; }
        range.e.r = Math.min(range.e.r, maxR);
        range.e.c = Math.min(range.e.c, maxC);
        area = Math.max(0, range.e.r - range.s.r + 1) * Math.max(0, range.e.c - range.s.c + 1);
        if (area > limits.maxCells - cells) return limit("cells");
        ws["!ref"] = XLSX.utils.encode_range(range);
      }
      cells += area;
    }
    matrices.push(XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" }));
  }
  parentPort.postMessage({ ok: true, sheetNames: names, matrices });
})();
`;

let cachedXlsxPath: string | null = null;
function xlsxModulePath(): string {
  if (!cachedXlsxPath) cachedXlsxPath = createRequire(import.meta.url).resolve("xlsx");
  return cachedXlsxPath;
}

interface WorkerReply { ok: boolean; code?: SandboxFailureCode; detail?: string; sheetNames?: string[]; matrices?: MatrixCell[][][] }

/** Executa UM parse num worker descartável. Sempre encerra o worker e limpa timers. */
function runWorker(buffer: Buffer, limits: SpreadsheetLimits): Promise<WorkerReply> {
  return new Promise((resolve) => {
    // Cópia em ArrayBuffer próprio, TRANSFERIDA ao worker (o buffer original do chamador fica intacto).
    const bytes = new Uint8Array(buffer.length);
    bytes.set(buffer);
    let settled = false;
    let worker: Worker;
    try {
      worker = new Worker(WORKER_SOURCE, {
        eval: true,
        workerData: { xlsxPath: xlsxModulePath(), bytes: bytes.buffer, limits },
        transferList: [bytes.buffer],
        resourceLimits: { maxOldGenerationSizeMb: limits.maxHeapMb, maxYoungGenerationSizeMb: 64, stackSizeMb: 4 },
        env: {},       // o worker NÃO herda segredos do processo (DATABASE_URL, JWT_SECRET, chaves…)
        execArgv: [],
        stdout: true, stderr: true, // não vaza saída do parser para os logs do processo
      });
    } catch {
      resolve({ ok: false, code: "SANDBOX_UNAVAILABLE" });
      return;
    }
    const finish = (r: WorkerReply) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(watchdog);
      worker.removeAllListeners();
      worker.on("error", () => {}); // erros tardios após o desfecho não derrubam o processo
      void worker.terminate().catch(() => {});
      resolve(r);
    };
    const timer = setTimeout(() => finish({ ok: false, code: "SPREADSHEET_TIMEOUT" }), limits.timeoutMs);
    // Guarda de memória EFETIVO (amostragem): `resourceLimits` foi medido como NÃO aplicado em Node 22.23
    // (heap do worker passou de 1 GB com teto de 64 MB) — então o heap do worker (quando a API existe) e o
    // crescimento do RSS do processo são amostrados e, acima do teto, o worker é ENCERRADO.
    const rssStart = process.memoryUsage.rss();
    const heapProbe = (worker as Worker & { getHeapStatistics?: () => Promise<{ used_heap_size: number }> }).getHeapStatistics;
    const watchdog = setInterval(() => {
      if (process.memoryUsage.rss() - rssStart > limits.maxRssGrowthMb * MB) {
        finish({ ok: false, code: "SPREADSHEET_RESOURCE_LIMIT", detail: "rss" });
        return;
      }
      if (heapProbe) {
        heapProbe.call(worker).then((s) => {
          if (s.used_heap_size > limits.maxHeapMb * MB) finish({ ok: false, code: "SPREADSHEET_RESOURCE_LIMIT", detail: "heap" });
        }, () => {});
      }
    }, MEMORY_SAMPLE_MS);
    worker.stdout.resume();
    worker.stderr.resume();
    worker.once("message", (m: WorkerReply) => finish(m));
    worker.once("error", (err: NodeJS.ErrnoException) =>
      finish({ ok: false, code: err?.code === "ERR_WORKER_OUT_OF_MEMORY" ? "SPREADSHEET_RESOURCE_LIMIT" : "CORRUPT_FILE" }));
    worker.once("exit", () => finish({ ok: false, code: "SANDBOX_UNAVAILABLE" }));
  });
}

/**
 * Lê uma planilha (XLSX/XLS) não confiável em isolamento. Nunca lança: falhas viram `{ ok:false, code }`.
 * `context` serve só à observabilidade (identificadores técnicos; nunca conteúdo de células).
 */
export async function readWorkbookIsolated(
  buffer: Buffer,
  limits: SpreadsheetLimits = DEFAULT_SPREADSHEET_LIMITS,
  context: { importSessionId?: number; correlationId?: string | null } = {},
): Promise<SandboxResult> {
  const started = Date.now();
  const done = (r: WorkerReply): SandboxResult => {
    const durationMs = Date.now() - started;
    if (r.ok && Array.isArray(r.sheetNames) && Array.isArray(r.matrices) && r.matrices.length === r.sheetNames.length) {
      log.info("spreadsheet_parsed", { ...context, bytes: buffer.length, sheets: r.sheetNames.length, durationMs });
      const matrices = new Map<string, MatrixCell[][]>();
      r.sheetNames.forEach((n, i) => matrices.set(String(n), r.matrices![i] ?? []));
      return { ok: true, sheetNames: r.sheetNames.map(String), matrices, durationMs };
    }
    // Código do worker só é aceito se for conhecido (resposta inesperada ⇒ falha transitória).
    const code: SandboxFailureCode = r.code && Object.hasOwn(SANDBOX_MESSAGES, r.code) ? r.code : "SANDBOX_UNAVAILABLE";
    log.warn("spreadsheet_rejected", { ...context, bytes: buffer.length, code, limit: r.detail ?? null, durationMs });
    return { ok: false, code, message: SANDBOX_MESSAGES[code], durationMs };
  };

  // Triagem barata do contêiner ZIP (XLSX) antes de qualquer descompressão.
  if (buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50) {
    const z = inspectZipContainer(buffer);
    if (z && (z.zip64 || z.entries > limits.maxZipEntries || z.declaredUncompressed > limits.maxUncompressedBytes)) {
      return done({ ok: false, code: "SPREADSHEET_LIMIT_EXCEEDED", detail: z.zip64 ? "zip64" : z.entries > limits.maxZipEntries ? "zip_entries" : "zip_uncompressed" });
    }
  }

  const release = await semaphore.acquire();
  try {
    return done(await runWorker(buffer, limits));
  } finally {
    release();
  }
}

/** Testes/observabilidade: ocupação do semáforo de parse. */
export function spreadsheetSandboxStats(): { active: number; waiting: number; max: number } {
  return semaphore.stats;
}
