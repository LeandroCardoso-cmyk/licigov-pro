/**
 * Leitura página a página dos documentos do julgamento, com retomada e cancelamento.
 *
 * Reaproveita o leitor de PDF, a heurística de texto útil, o OCR local e a planilha isolada já existentes. Cada chamada lê um
 * lote curto e grava cada página: se o servidor reiniciar ou a pessoa fechar a tela, a leitura continua de onde parou. O OCR
 * só entra nas páginas sem texto útil; página ilegível fica marcada, nunca vira "documento ausente".
 */
import { createHash, randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { OCR_CONFIG } from "../../config/ocr";
import { assessPageText, NATIVE_TEXT_HEURISTIC_VERSION } from "../../parsers/nativeTextAssessment";
import { docxTooHeavy } from "../assistantDocxGuard";
import { DEFAULT_SPREADSHEET_LIMITS, readWorkbookIsolated, type MatrixCell } from "../../parsers/spreadsheetSandbox";
import { getOcrAdapter } from "../../providers/ocr";
import { storageGetBytes } from "../../storage";
import { serviceLogger } from "../observabilityService";
import { acquireLease, getDocument, pageStates, releaseLease, renewLease, savePages, type DocumentRow, type Scope } from "../../db/bidJudgmentRepository";
import type { PageState } from "../../domain/bidJudgment/types";

const log = serviceLogger("JudgmentDocumentReading");
export const MAX_DOCUMENT_PAGES = 1500;
const NATIVE_BATCH = 40, OCR_BATCH = 4, LEASE_MS = 180_000, LOAD_TIMEOUT_MS = 60_000;
/** Abaixo disto a página lida por OCR é tratada como ilegível: guardar ruído como texto geraria conclusão falsa. */
export const MIN_READABLE_CONFIDENCE = 40;
export const readerVersion = (): string => `leitor-2;h${NATIVE_TEXT_HEURISTIC_VERSION};${getOcrAdapter() ? "ocr" : "sem-ocr"}`;

interface PdfReader {
  getText(o?: unknown): Promise<{ pages: { num: number; text: string }[]; total: number }>;
  getInfo(o?: unknown): Promise<{ total: number }>;
  getScreenshot(o?: unknown): Promise<{ pages: { data: Uint8Array; width: number; height: number }[] }>;
  load(): Promise<{ getPage(n: number): Promise<{ getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[] }>; cleanup(): void }> }>;
  destroy?: () => Promise<void> | void;
}
class ReadingTimeout extends Error {}
const withTimeout = async <T>(p: Promise<T>, ms: number): Promise<T> => {
  let t: NodeJS.Timeout | undefined;
  try { return await Promise.race([p, new Promise<never>((_, reject) => { t = setTimeout(() => reject(new ReadingTimeout("tempo excedido")), ms); })]); } finally { clearTimeout(t); }
};
interface PageOut { page: number; state: PageState; confidence: number | null; text: string }
/** Página normal tem de 2 a 6 mil caracteres. Acima disto o texto é anômalo: a página fica sem leitura, nunca cortada em silêncio. */
const MAX_PAGE_CHARS = 40_000;
/** Página com pouco texto e imagem grande pode ser documento digitalizado com cabeçalho em texto: o conteúdo está na imagem. */
const DETECT_TIMEOUT_MS = 10_000, SPARSE_TEXT = 1200, SCAN_SIDE = 500;
/** Operações de imagem do pdf.js (OPS): máscara 83, imagem 85, embutida 86. A lista já traz as medidas; esperar a imagem decodificada trava em PDF comum. */
const IMAGE_OPS: ReadonlySet<number> = new Set([83, 85, 86]);
function imageSize(args: unknown): { w: number; h: number } {
  const a = Array.isArray(args) ? args : [], o = a[0] as { width?: unknown; height?: unknown } | null, n = (x: unknown): number => (typeof x === "number" ? x : 0);
  return o && typeof o === "object" ? { w: n(o.width), h: n(o.height) } : { w: n(a[1]), h: n(a[2]) };
}
async function pagesWithScan(reader: PdfReader, numbers: readonly number[]): Promise<Set<number>> {
  const found = new Set<number>(); if (!numbers.length) return found;
  try {
    const doc = await withTimeout(reader.load(), LOAD_TIMEOUT_MS);
    for (const n of numbers) {
      const page = await withTimeout(doc.getPage(n), DETECT_TIMEOUT_MS), ops = await withTimeout(page.getOperatorList(), DETECT_TIMEOUT_MS);
      // Digitalização pode vir em tiras: soma a área das imagens largas da página.
      const wide = ops.fnArray.flatMap((fn, k) => (IMAGE_OPS.has(fn) ? [imageSize(ops.argsArray[k])] : [])).filter((x) => x.w >= SCAN_SIDE);
      if (wide.reduce((a, x) => a + x.w * x.h, 0) >= SCAN_SIDE * SCAN_SIDE) found.add(n);
      page.cleanup();
    }
  } catch (err) {
    // Imagem defeituosa não impede ler o texto: a página fica com o texto próprio.
    log.warn("judgment_scan_detection_failed", { pages: numbers.length, message: err instanceof Error ? err.message.slice(0, 200) : "erro" });
  }
  return found;
}

/** Página mista: o OCR relê o cabeçalho e pode não entender a imagem. Só vale quando acrescenta conteúdo ao texto que já existia. */
const HEADER_ONLY = 300;
function mergeScan(read: PageOut, native: string | undefined): PageOut {
  if (native === undefined) return read;
  const size = native.trim().length, body = size >= HEADER_ONLY, own: PageOut = { page: read.page, state: "texto_nativo", confidence: null, text: native };
  // A imagem não foi lida: a página conta como sem leitura, mas o texto próprio com corpo continua valendo para a conferência.
  if (read.state !== "ocr") return body ? { ...read, text: native } : read;
  // Sem conteúdo novo: com corpo, era brasão ou marca d'água; só com cabeçalho, o documento está na imagem e não foi lido.
  if (read.text.trim().length - size < Math.max(80, size / 5)) return body ? own : { page: read.page, state: "ilegivel", confidence: read.confidence, text: "" };
  return body ? { ...read, text: `${native}\n${read.text}`.slice(0, MAX_PAGE_CHARS) } : read;
}

async function ocrPages(reader: PdfReader, numbers: readonly number[]): Promise<PageOut[]> {
  const port = getOcrAdapter();
  const all = (state: PageState): PageOut[] => numbers.map((page) => ({ page, state, confidence: null, text: "" }));
  if (!port) return all("ocr_indisponivel");
  try {
    const images = [];
    for (const n of numbers) {
      const img = (await withTimeout(reader.getScreenshot({ partial: [n], desiredWidth: OCR_CONFIG.renderWidth, imageBuffer: true, imageDataUrl: false }), LOAD_TIMEOUT_MS)).pages[0];
      if (img?.data?.length) images.push({ pageNumber: n, image: Buffer.from(img.data), width: img.width, height: img.height });
    }
    const result = images.length ? await port.recognize(images, { timeoutMs: Math.min(OCR_CONFIG.timeoutMs, LEASE_MS - 30_000) }) : { pages: [] };
    return numbers.map((page) => {
      const r = result.pages.find((x) => x.pageNumber === page), confidence = r ? Math.max(0, Math.min(100, Math.round(r.confidence))) : null;
      const useful = !!r && confidence! >= MIN_READABLE_CONFIDENCE && r.text.length <= MAX_PAGE_CHARS && assessPageText(page, r.text, false).useful;
      return useful ? { page, state: "ocr", confidence, text: r.text } : { page, state: "ilegivel", confidence, text: "" };
    });
  } catch (err) {
    log.warn("judgment_ocr_failed", { pages: numbers.length, message: err instanceof Error ? err.message.slice(0, 200) : "erro" });
    return all("falha");
  }
}

/** Número nativo vira texto com vírgula decimal: "1.234" seria relido como milhar. */
export const cellToText = (c: MatrixCell): string => (c === null ? "" : c instanceof Date ? c.toISOString().slice(0, 10)
  : typeof c === "number" ? (Number.isInteger(c) ? String(c) : c.toFixed(8).replace(/0+$/, "").replace(/\.$/, "").replace(".", ",")) : String(c));
/** Cada aba da planilha ocupa uma ou mais "páginas" de até 200 linhas. */
async function spreadsheetPages(bytes: Buffer): Promise<PageOut[]> {
  const r = await readWorkbookIsolated(bytes, DEFAULT_SPREADSHEET_LIMITS); if (!r.ok) throw new TRPCError({ code: "BAD_REQUEST", message: r.message });
  const out: PageOut[] = [];
  for (const name of r.sheetNames) {
    const rows = r.matrices.get(name) ?? [];
    let lines: string[] = [], size = 0;
    const flush = () => { out.push(size <= MAX_PAGE_CHARS ? { page: out.length + 1, state: "texto_nativo", confidence: null, text: [`Aba: ${name}`, ...lines].join("\n") } : { page: out.length + 1, state: "ilegivel", confidence: null, text: "" }); lines = []; size = 0; };
    rows.forEach((row, i) => {
      const line = row.map(cellToText).join("\t").trimEnd();
      if ((i > 0 && i % 200 === 0) || (lines.length && size + line.length > MAX_PAGE_CHARS)) flush();
      if (line) { lines.push(line); size += line.length + 1; }
    });
    flush();
    if (out.length > MAX_DOCUMENT_PAGES) throw new Error("PAGINAS_DEMAIS");
  }
  return out;
}

export type ReadableFormat = "pdf" | "xlsx" | "docx" | "texto";
export function formatOf(mime: string, fileName: string): ReadableFormat | null {
  const f = fileName.toLowerCase();
  if (mime === "application/pdf" || f.endsWith(".pdf")) return "pdf";
  if (/spreadsheet|ms-excel/.test(mime) || /\.xlsx?$/.test(f)) return "xlsx";
  if (/wordprocessingml/.test(mime) || f.endsWith(".docx")) return "docx";
  if (/^text\//.test(mime) || /\.(txt|csv)$/.test(f)) return "texto";
  return null;
}
/** Sem paginação própria (Word, texto): blocos de tamanho fixo, na ordem do documento. */
export function paginateText(text: string, size = 3500): PageOut[] {
  const out: PageOut[] = []; let buffer = "";
  const flush = () => { if (buffer.trim()) out.push({ page: out.length + 1, state: "texto_nativo", confidence: null, text: buffer.trim() }); buffer = ""; };
  // Linha sem quebra não vira página gigante.
  for (const line of text.split(/\r?\n/).flatMap((l) => (l.length <= size ? [l] : l.match(new RegExp(`[^]{1,${size}}(?:\\s|$)|[^]{1,${size}}`, "g")) ?? []))) { if (buffer.length + line.length > size) flush(); buffer += `${line}\n`; }
  flush(); return out;
}
/** O conversor lê só o texto. Imagem do corpo com tamanho de digitalização vira uma página sem leitura, para ninguém concluir pela ausência. */
const DOCX_SCAN_BYTES = 15_000;
async function docxPages(bytes: Buffer): Promise<PageOut[]> {
  if (docxTooHeavy(bytes)) throw new Error("ARQUIVO_PESADO");
  const mammoth = await import("mammoth"); let images = 0;
  await mammoth.convertToHtml({ buffer: bytes }, { convertImage: mammoth.images.imgElement(async (image) => { if (((await image.readAsBuffer().catch(() => null))?.length ?? DOCX_SCAN_BYTES) >= DOCX_SCAN_BYTES) images++; return { src: "" }; }) });
  const pages = paginateText((await mammoth.extractRawText({ buffer: bytes })).value);
  return images ? [...pages, { page: pages.length + 1, state: "ilegivel", confidence: null, text: "" }] : pages;
}

export interface ReadingProgress { readonly status: string; readonly pagesTotal: number | null; readonly pagesRead: number; readonly done: boolean; readonly busy: boolean; readonly failureCode: string | null }
async function progress(s: Scope, id: string, busy = false): Promise<ReadingProgress> {
  const d = await getDocument(s, id); if (!d) throw new TRPCError({ code: "NOT_FOUND", message: "Documento não encontrado nesta central." });
  const n = (await pageStates(s, [id])).length;
  return { status: d.status, pagesTotal: d.pagesTotal, pagesRead: n, done: d.status === "lido", busy, failureCode: d.failureCode };
}

/** Lê o próximo lote. `budgetMs` é o tempo máximo desta chamada; o que não couber fica para a próxima. */
export async function readNextBatch(s: Scope, id: string, budgetMs = 8_000): Promise<ReadingProgress> {
  const doc = await getDocument(s, id);
  if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Documento não encontrado nesta central." });
  if (doc.status === "lido" || doc.status === "cancelado") return progress(s, id);
  const token = randomUUID();
  if (!(await acquireLease(s, id, token, LEASE_MS))) return progress(s, id, true);
  const started = Date.now();
  try {
    const finished = await readBatch(s, doc, token, () => Date.now() - started < budgetMs);
    await releaseLease(s, id, token, { status: finished ? "lido" : "pendente" });
  } catch (err) {
    const name = err instanceof Error ? err.name : "", message = err instanceof Error ? err.message : "";
    const code = err instanceof ReadingTimeout ? "TEMPO_EXCEDIDO" : name === "PasswordException" || /password/i.test(message) ? "PDF_PROTEGIDO" : /invalid pdf/i.test(message) ? "ARQUIVO_CORROMPIDO"
      : message === "HASH_DIVERGENTE" || message === "PAGINAS_DEMAIS" || message === "ARQUIVO_PESADO" || message === "FORMATO_NAO_SUPORTADO" ? message : "FALHA_DE_LEITURA";
    log.warn("judgment_reading_failed", { organizationId: s.organizationId, documentId: id, code });
    await releaseLease(s, id, token, { status: "falhou", failureCode: code });
  }
  return progress(s, id);
}

async function readBatch(s: Scope, doc: DocumentRow, token: string, hasTime: () => boolean): Promise<boolean> {
  const bytes = await storageGetBytes(doc.storageKey);
  // O arquivo analisado é exatamente o recebido: bytes trocados no armazenamento não passam.
  if (createHash("sha256").update(bytes).digest("hex") !== doc.sha256) throw new Error("HASH_DIVERGENTE");
  const format = formatOf(doc.mimeType, doc.fileName);
  if (!format) throw new Error("FORMATO_NAO_SUPORTADO");
  if (format !== "pdf") {
    const pages = format === "xlsx" ? await spreadsheetPages(bytes) : format === "docx" ? await docxPages(bytes) : paginateText(bytes.toString("utf8"));
    if (pages.length > MAX_DOCUMENT_PAGES) throw new Error("PAGINAS_DEMAIS");
    if (!(await renewLease(s, doc.id, token, LEASE_MS, { pagesTotal: pages.length, readerVersion: readerVersion() }))) return false;
    for (let i = 0; i < pages.length; i += NATIVE_BATCH) if (!(await savePages(s, doc.id, token, pages.slice(i, i + NATIVE_BATCH)))) return false;
    return pages.length > 0 || Promise.reject(new Error("ARQUIVO_VAZIO"));
  }
  const { PDFParse } = await import("pdf-parse") as unknown as { PDFParse: new (o: { data: Uint8Array; verbosity?: number }) => PdfReader };
  const reader = new PDFParse({ data: new Uint8Array(bytes), verbosity: 0 });
  try {
    const total = doc.pagesTotal ?? (await withTimeout(reader.getInfo(), LOAD_TIMEOUT_MS)).total;
    if (total > MAX_DOCUMENT_PAGES) throw new Error("PAGINAS_DEMAIS");
    if (!(await renewLease(s, doc.id, token, LEASE_MS, { pagesTotal: total, readerVersion: readerVersion() }))) return false;
    const done = new Set((await pageStates(s, [doc.id])).map((p) => p.page));
    const missing = Array.from({ length: total }, (_, i) => i + 1).filter((n) => !done.has(n));
    for (let i = 0; i < missing.length; i += NATIVE_BATCH) {
      const numbers = missing.slice(i, i + NATIVE_BATCH);
      const text = await withTimeout(reader.getText({ partial: numbers }), LOAD_TIMEOUT_MS);
      const byPage = new Map(text.pages.map((p) => [p.num, p.text]));
      const textual = numbers.filter((n) => assessPageText(n, byPage.get(n) ?? "", false).useful);
      const scanned = await pagesWithScan(reader, textual.filter((n) => byPage.get(n)!.length < SPARSE_TEXT)), useful = textual.filter((n) => !scanned.has(n));
      const native = useful.map((n): PageOut => { const t = byPage.get(n)!; return t.length <= MAX_PAGE_CHARS ? { page: n, state: "texto_nativo", confidence: null, text: t } : { page: n, state: "ilegivel", confidence: null, text: "" }; });
      if (!(await savePages(s, doc.id, token, native))) return false;
      const scans = numbers.filter((n) => !useful.includes(n));
      for (let k = 0; k < scans.length; k += OCR_BATCH) {
        if (k > 0 && !hasTime()) return false;
        if (!(await renewLease(s, doc.id, token, LEASE_MS))) return false; // cancelado ou posse perdida
        if (!(await savePages(s, doc.id, token, (await ocrPages(reader, scans.slice(k, k + OCR_BATCH))).map((x) => mergeScan(x, scanned.has(x.page) ? byPage.get(x.page) : undefined))))) return false;
      }
      if (i + NATIVE_BATCH < missing.length && !hasTime()) return false;
    }
    return true;
  } finally { await reader.destroy?.(); }
}
