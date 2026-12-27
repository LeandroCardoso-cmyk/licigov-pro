/** PDFs sintéticos para a Central de Julgamento: páginas com texto, páginas só de imagem e OCR substituído (sem motor real). */
import PDFDocument from "pdfkit";
import type { OcrPort } from "../../domain/ocr";

/** Página sem camada de texto (como um documento digitalizado). */
export const SCAN = "\u0000scan";
export const UNREADABLE = "\u0000ilegivel";
export function pdfOf(pages: readonly string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const d = new PDFDocument({ autoFirstPage: false, size: "A4", margin: 40, info: { Title: "Documento sintético", CreationDate: new Date(0) } }), chunks: Buffer[] = [];
    d.on("data", (c: Buffer) => chunks.push(c)); d.on("end", () => resolve(Buffer.concat(chunks))); d.on("error", reject);
    for (const p of pages) { d.addPage(); if (p === SCAN || p === UNREADABLE) d.rect(60, 60, 300, 400).fill("#dddddd"); else d.fillColor("#000").fontSize(9).text(p, { lineGap: 2 }); }
    d.end();
  });
}
export function fakeOcr(byPage: Readonly<Record<number, { text: string; confidence: number }>>): { port: OcrPort; asked: number[] } {
  const asked: number[] = [];
  return { asked, port: {
    identity: () => ({ engine: "substituto", engineVersion: "0", coreVersion: "0", language: "por", languageDataVersion: "0", config: {} }),
    recognize: async (pages) => { const out = pages.map((p) => { asked.push(p.pageNumber); const r = byPage[p.pageNumber] ?? { text: "~", confidence: 8 }; return { pageNumber: p.pageNumber, text: r.text, confidence: r.confidence, width: p.width, height: p.height, lines: [], durationMs: 0, warnings: [] }; });
      return { text: out.map((o) => o.text).join("\n"), pages: out, warnings: [], confidence: 0, engine: "substituto", engineVersion: "0", language: "por", durationMs: 0, metadata: {} }; },
  } };
}
