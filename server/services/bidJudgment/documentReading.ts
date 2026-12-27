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
export const readerVersion = (): string => `leitor-1;h${NATIVE_TEXT_HEURISTIC_VERSION};${getOcrAdapter() ? "ocr" : "sem-ocr"}`;

interface PdfReader {
  getText(o?: unknown): Promise<{ pages: { num: number; text: string }[]; total: number }>;
  getInfo(o?: unknown): Promise<{ total: number }>;
  getScreenshot(o?: unknown): Promise<{ pages: { data: Uint8Array; width: number; height: number }[] }>;
  destroy?: () => Promise<void> | void;
}
class ReadingTimeout extends Error {}
const withTimeout = async <T>(p: Promise<T>, ms: number): Promise<T> => {
  let t: NodeJS.Timeout | undefined;
  try { return await Promise.race([p, new Promise<never>((_, reject) => { t = setTimeout(() => reject(new ReadingTimeout("tempo excedido")), ms); })]); } finally { clearTimeout(t); }
};
interface PageOut { page: number; state: PageState; confidence: number | null; text: string }
const MAX_PAGE_CHARS = 200_000;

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
      const useful = !!r && confidence! >= MIN_READABLE_CONFIDENCE && assessPageText(page, r.text, false).useful;
      return useful ? { page, state: "ocr", confidence, text: r.text.slice(0, MAX_PAGE_CHARS) } : { page, state: "ilegivel", confidence, text: "" };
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
    for (let i = 0; i < Math.max(1, rows.length); i += 200) {
      const text = [`Aba: ${name}`, ...rows.slice(i, i + 200).map((row) => row.map(cellToText).join("\t").trimEnd()).filter(Boolean)].join("\n");
      out.push({ page: out.length + 1, state: "texto_nativo", confidence: null, text: text.slice(0, MAX_PAGE_CHARS) });
      if (out.length >= MAX_DOCUMENT_PAGES) return out;
    }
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
  for (const line of text.split(/\r?\n/)) { if (buffer.length + line.length > size) flush(); buffer += `${line}\n`; }
  flush(); return out.slice(0, MAX_DOCUMENT_PAGES);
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
      : message === "HASH_DIVERGENTE" || message === "PAGINAS_DEMAIS" || message === "FORMATO_NAO_SUPORTADO" ? message : "FALHA_DE_LEITURA";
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
    const pages = format === "xlsx" ? await spreadsheetPages(bytes) : paginateText(format === "docx" ? (await (await import("mammoth")).extractRawText({ buffer: bytes })).value : bytes.toString("utf8"));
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
      const useful = numbers.filter((n) => assessPageText(n, byPage.get(n) ?? "", false).useful);
      const native = useful.map((n): PageOut => ({ page: n, state: "texto_nativo", confidence: null, text: byPage.get(n)!.slice(0, MAX_PAGE_CHARS) }));
      if (!(await savePages(s, doc.id, token, native))) return false;
      const scans = numbers.filter((n) => !useful.includes(n));
      for (let k = 0; k < scans.length; k += OCR_BATCH) {
        if (k > 0 && !hasTime()) return false;
        if (!(await renewLease(s, doc.id, token, LEASE_MS))) return false; // cancelado ou posse perdida
        if (!(await savePages(s, doc.id, token, await ocrPages(reader, scans.slice(k, k + OCR_BATCH))))) return false;
      }
      if (i + NATIVE_BATCH < missing.length && !hasTime()) return false;
    }
    return true;
  } finally { await reader.destroy?.(); }
}
