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
 * Limites padrão. Medidos localmente (ver relatórios PROMPT 11.6/11.6.1): uma planilha legítima de 100 mil linhas
 * × 10 colunas é lida em poucos segundos. O teto de itens extraídos do parser (5.000) continua sendo o limite de
 * negócio; estes limites protegem a disponibilidade. `maxRssGrowthMb` é um TETO: o orçamento efetivo de cada
 * parse é calculado na admissão a partir da margem REAL de memória (ver `computeMemoryAdmission`).
 */
export const DEFAULT_SPREADSHEET_LIMITS: SpreadsheetLimits = Object.freeze({
  timeoutMs:            60_000,
  maxHeapMb:            512,
  maxRssGrowthMb:       768,
  maxSheets:            200,
  maxRows:              200_000,
  maxCells:             2_000_000,
  maxZipEntries:        20_000,
  maxUncompressedBytes: 1024 * 1024 * 1024,
});

export const MAX_CONCURRENT_PARSES = 2;
const MB = 1024 * 1024;
const MEMORY_SAMPLE_MS = 50;
/** Espera máxima pelo encerramento EFETIVO de um worker antes de liberar a vaga (nunca espera indefinida). */
export const TERMINATE_GRACE_MS = 5_000;
/** Orçamento mínimo de crescimento de memória para admitir um parse. */
export const MIN_PARSE_BUDGET_MB = 64;

/** Workers efetivamente vivos (contados pelo evento `exit`, não pelo semáforo). */
let liveWorkers = 0;

export interface MemoryAdmission { admit: boolean; budgetMb: number; limitMb: number; rssMb: number; reserveMb: number }

/**
 * PROMPT 11.6.1 — orçamento de crescimento de RSS por parse a partir da margem REAL, sem piso fixo:
 *   margem = limite − RSS atual − reserva da aplicação (máx(256 MB, 25% do limite))
 *   orçamento = min(teto, margem / concorrência máxima)
 * Margem abaixo de `MIN_PARSE_BUDGET_MB` ⇒ não admite (recusa transitória; o retry existente é limitado).
 * Monitorar RSS NÃO é limite rígido: é amostrado e o processo é compartilhado.
 */
export function computeMemoryAdmission(limitBytes: number, rssBytes: number, capMb: number, concurrency = MAX_CONCURRENT_PARSES): MemoryAdmission {
  const limitMb = Math.floor(limitBytes / MB);
  const rssMb = Math.ceil(rssBytes / MB);
  const reserveMb = Math.max(256, Math.ceil(limitMb * 0.25));
  const headroomMb = limitMb - rssMb - reserveMb;
  const budgetMb = Math.max(0, Math.min(capMb, Math.floor(headroomMb / Math.max(1, concurrency))));
  return { admit: Number.isFinite(budgetMb) && budgetMb >= MIN_PARSE_BUDGET_MB, budgetMb, limitMb, rssMb, reserveMb };
}

/** Limite de memória visível ao processo: cgroup do contêiner (quando existe) ou memória total da máquina. */
export function processMemoryLimitBytes(): number {
  const constrained = typeof process.constrainedMemory === "function" ? process.constrainedMemory() : 0;
  const total = os.totalmem();
  return constrained && constrained > 0 && constrained < total ? constrained : total;
}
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
// Observabilidade: nome da thread no SO (top/ps, contagem em testes). Best-effort — falha é ignorada.
try { require("node:fs").writeFileSync("/proc/thread-self/comm", "xlsx-sandbox"); } catch (e) { /* sem /proc */ }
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

/**
 * Executa UM parse num worker descartável. O desfecho é decidido UMA vez (o primeiro entre mensagem, erro,
 * timeout, guarda de memória ou saída inesperada); a promessa só resolve depois do ENCERRAMENTO EFETIVO do worker
 * (evento `exit`) — a vaga do semáforo fica ocupada até lá — ou após `TERMINATE_GRACE_MS`, para nunca esperar
 * indefinidamente (o worker remanescente continua contado em `liveWorkers` até sair).
 */
function runWorker(buffer: Buffer, limits: SpreadsheetLimits, rssGrowthMb: number): Promise<WorkerReply> {
  return new Promise((resolve) => {
    // Cópia em ArrayBuffer próprio, TRANSFERIDA ao worker (o buffer original do chamador fica intacto).
    const bytes = new Uint8Array(buffer.length);
    bytes.set(buffer);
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
    liveWorkers++;
    let outcome: WorkerReply | null = null;
    let exited = false;
    let delivered = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let watchdog: ReturnType<typeof setInterval> | null = null;
    const deliver = () => {
      if (delivered || !outcome) return;
      delivered = true;
      if (graceTimer) clearTimeout(graceTimer);
      resolve(outcome);
    };
    const decide = (r: WorkerReply) => {
      if (outcome) return; // desfecho único — eventos tardios são ignorados
      outcome = r;
      if (timer) clearTimeout(timer);
      if (watchdog) clearInterval(watchdog);
      if (exited) { deliver(); return; }
      worker.terminate().catch(() => {});
      graceTimer = setTimeout(() => {
        // Worker que não encerrou continua contado em `liveWorkers` e bloqueia novos parses até sair: sinal ERROR.
        log.error("spreadsheet_worker_terminate_slow", { graceMs: TERMINATE_GRACE_MS, liveWorkers });
        deliver();
      }, TERMINATE_GRACE_MS);
      graceTimer.unref?.();
    };
    // Registrado ANTES de qualquer outra operação: o contador de workers vivos nunca vaza.
    worker.once("exit", () => {
      exited = true;
      liveWorkers--;
      decide({ ok: false, code: "SANDBOX_UNAVAILABLE" }); // saída inesperada antes de qualquer desfecho
      deliver();
    });
    // Listener permanente: erros tardios (após o desfecho) nunca derrubam o processo.
    worker.on("error", (err: NodeJS.ErrnoException) =>
      decide({ ok: false, code: err?.code === "ERR_WORKER_OUT_OF_MEMORY" ? "SPREADSHEET_RESOURCE_LIMIT" : "CORRUPT_FILE" }));
    worker.on("message", (m: WorkerReply) => decide(m));
    try {
      timer = setTimeout(() => decide({ ok: false, code: "SPREADSHEET_TIMEOUT" }), limits.timeoutMs);
      timer.unref?.();
      // Guarda de memória EFETIVO (amostragem): `resourceLimits` foi medido como NÃO aplicado em Node 22.23
      // (heap do worker passou de 1 GB com teto de 64 MB) — então o heap do worker (quando a API existe) e o
      // crescimento do RSS do processo são amostrados e, acima do orçamento admitido, o worker é ENCERRADO.
      // Orçamento reduzido por PRESSÃO momentânea (abaixo do teto estático) ⇒ recusa transitória (retry
      // limitado); acima do teto estático ⇒ falha determinística.
      const pressureOnly = rssGrowthMb < limits.maxRssGrowthMb;
      const rssStart = process.memoryUsage.rss();
      const heapProbe = (worker as Worker & { getHeapStatistics?: () => Promise<{ used_heap_size: number }> }).getHeapStatistics;
      watchdog = setInterval(() => {
        if (process.memoryUsage.rss() - rssStart > rssGrowthMb * MB) {
          decide(pressureOnly
            ? { ok: false, code: "SANDBOX_UNAVAILABLE", detail: "rss_pressure" }
            : { ok: false, code: "SPREADSHEET_RESOURCE_LIMIT", detail: "rss" });
          return;
        }
        if (heapProbe) {
          heapProbe.call(worker).then((s) => {
            if (s.used_heap_size > limits.maxHeapMb * MB) decide({ ok: false, code: "SPREADSHEET_RESOURCE_LIMIT", detail: "heap" });
          }, () => {});
        }
      }, MEMORY_SAMPLE_MS);
      worker.stdout.resume();
      worker.stderr.resume();
    } catch {
      decide({ ok: false, code: "SANDBOX_UNAVAILABLE", detail: "setup" });
    }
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
  const z = buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50 ? inspectZipContainer(buffer) : null;
  if (z && (z.zip64 || z.entries > limits.maxZipEntries || z.declaredUncompressed > limits.maxUncompressedBytes)) {
    return done({ ok: false, code: "SPREADSHEET_LIMIT_EXCEEDED", detail: z.zip64 ? "zip64" : z.entries > limits.maxZipEntries ? "zip_entries" : "zip_uncompressed" });
  }

  const release = await semaphore.acquire();
  try {
    // Admissão por margem REAL de memória (PROMPT 11.6.1). Sem margem ⇒ recusa transitória (retry limitado).
    const adm = computeMemoryAdmission(processMemoryLimitBytes(), process.memoryUsage.rss(), limits.maxRssGrowthMb);
    if (!adm.admit) {
      log.warn("spreadsheet_admission_refused", { ...context, limitMb: adm.limitMb, rssMb: adm.rssMb, reserveMb: adm.reserveMb, budgetMb: adm.budgetMb });
      return done({ ok: false, code: "SANDBOX_UNAVAILABLE", detail: "memory_admission" });
    }
    // Worker remanescente (encerramento lento além da carência) ainda ocupa memória/CPU: não empilha outro.
    // O conteúdo descomprimido precisa caber no orçamento admitido: declarado acima dele ⇒ estouro certo; recusa
    // ANTES de descomprimir (a descompressão é síncrona e ultrapassaria o intervalo de amostragem — medido no
    // PROMPT 11.6.1: 900 MB declarados cresceram 542 MB antes do guarda agir). Valor declarado menor que o real
    // continua coberto pelo guarda amostrado. Acima do TETO estático ⇒ falha determinística (nunca caberia);
    // abaixo do teto mas acima do orçamento DESTE momento (pressão transitória) ⇒ recusa transitória.
    if (z && z.declaredUncompressed > adm.budgetMb * MB) {
      return z.declaredUncompressed > limits.maxRssGrowthMb * MB
        ? done({ ok: false, code: "SPREADSHEET_RESOURCE_LIMIT", detail: "zip_uncompressed_budget" })
        : done({ ok: false, code: "SANDBOX_UNAVAILABLE", detail: "zip_uncompressed_pressure" });
    }
    if (liveWorkers >= MAX_CONCURRENT_PARSES) {
      return done({ ok: false, code: "SANDBOX_UNAVAILABLE", detail: "workers_still_alive" });
    }
    return done(await runWorker(buffer, limits, adm.budgetMb));
  } finally {
    release();
  }
}

/** Testes/observabilidade: ocupação do semáforo e workers EFETIVAMENTE vivos (evento `exit`). */
export function spreadsheetSandboxStats(): { active: number; waiting: number; max: number; liveWorkers: number } {
  return { ...semaphore.stats, liveWorkers };
}
