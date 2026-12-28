/** PDFs sintéticos para a Central de Julgamento: páginas com texto, páginas só de imagem e OCR substituído (sem motor real). */
import { createRequire } from "module";
import { crc32, deflateSync } from "zlib";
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
/** PNG cinza com ruído determinístico, no tamanho de uma digitalização. */
export function scanImage(side = 700): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(side, 0); head.writeUInt32BE(side, 4); head[8] = 8;
  const raw = Buffer.alloc((side + 1) * side); for (let i = 0; i < raw.length; i++) raw[i] = i % (side + 1) === 0 ? 0 : (i * 2654435761) >>> 24;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** Cabeçalho em texto e o documento só na imagem. */
export function pdfWithScan(text: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const d = new PDFDocument({ size: "A4", margin: 40 }), chunks: Buffer[] = []; d.on("data", (c: Buffer) => chunks.push(c)); d.on("end", () => resolve(Buffer.concat(chunks))); d.on("error", reject);
    d.fontSize(9).text(text); d.image(scanImage(), 60, 120, { width: 450 }); d.end();
  });
}
/** Papel timbrado: o mesmo logotipo pequeno repetido em todas as páginas, como fazem o Word e o navegador. */
export function pdfWithLogo(pages: readonly string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const d = new PDFDocument({ autoFirstPage: false, size: "A4", margin: 40 }), chunks: Buffer[] = []; d.on("data", (c: Buffer) => chunks.push(c)); d.on("end", () => resolve(Buffer.concat(chunks))); d.on("error", reject);
    const logo = (d as unknown as { openImage(b: Buffer): Buffer }).openImage(scanImage(120));
    for (const p of pages) { d.addPage(); d.image(logo, 40, 40, { width: 60 }); d.fontSize(9).text(p, 40, 120); } d.end();
  });
}
/** Word mínimo; `body` é o XML do corpo. */
export async function docxOf(body: string, image?: Buffer): Promise<Buffer> {
  const JSZip = createRequire(createRequire(import.meta.url).resolve("mammoth"))("jszip") as new () => { file(n: string, d: string | Buffer): void; generateAsync(o: object): Promise<Buffer> };
  const z = new JSZip(), rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", pkg = "http://schemas.openxmlformats.org/package/2006";
  z.file("[Content_Types].xml", `<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  z.file("_rels/.rels", `<Relationships xmlns="${pkg}/relationships"><Relationship Id="r1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`);
  const drawing = image ? `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:docPr id="1" name="i"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip r:embed="r9"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>` : "";
  if (image) { z.file("word/media/image1.png", image); z.file("word/_rels/document.xml.rels", `<Relationships xmlns="${pkg}/relationships"><Relationship Id="r9" Type="${rel}/image" Target="media/image1.png"/></Relationships>`); }
  z.file("word/document.xml", `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${rel}"><w:body>${body}${drawing}</w:body></w:document>`);
  return z.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
export function fakeOcr(byPage: Readonly<Record<number, { text: string; confidence: number }>>): { port: OcrPort; asked: number[] } {
  const asked: number[] = [];
  return { asked, port: {
    identity: () => ({ engine: "substituto", engineVersion: "0", coreVersion: "0", language: "por", languageDataVersion: "0", config: {} }),
    recognize: async (pages) => { const out = pages.map((p) => { asked.push(p.pageNumber); const r = byPage[p.pageNumber] ?? { text: "~", confidence: 8 }; return { pageNumber: p.pageNumber, text: r.text, confidence: r.confidence, width: p.width, height: p.height, lines: [], durationMs: 0, warnings: [] }; });
      return { text: out.map((o) => o.text).join("\n"), pages: out, warnings: [], confidence: 0, engine: "substituto", engineVersion: "0", language: "por", durationMs: 0, metadata: {} }; },
  } };
}
