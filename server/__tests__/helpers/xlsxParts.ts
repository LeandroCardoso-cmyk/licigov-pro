/**
 * PROMPT 11.6 — monta um XLSX mínimo a partir de partes XML (dados fictícios) para testes adversariais
 * (faixa `<dimension>` inflada, entradas excessivas, conteúdo descomprimido volumoso). Usa o `archiver` já
 * presente no projeto; nada é gravado em disco.
 */
import archiver from "archiver";
import { PassThrough } from "node:stream";

export async function zipParts(parts: Record<string, string | Buffer>): Promise<Buffer> {
  const archive = archiver("zip", { zlib: { level: 9 } });
  const sink = new PassThrough();
  const chunks: Buffer[] = [];
  sink.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve, reject) => { sink.on("end", () => resolve()); archive.on("error", reject); });
  archive.pipe(sink);
  for (const [name, data] of Object.entries(parts)) archive.append(data, { name });
  await archive.finalize();
  await done;
  return Buffer.concat(chunks);
}

/** Planilha única "S" com o XML de `<sheetData>` e a `<dimension ref>` dados. */
export function minimalXlsxParts(sheetData: string, dimensionRef?: string): Record<string, string> {
  return {
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      (dimensionRef ? `<dimension ref="${dimensionRef}"/>` : "") + `<sheetData>${sheetData}</sheetData></worksheet>`,
  };
}

/** Linha com células inline (`t="inlineStr"`) ou numéricas. */
export function rowXml(r: number, cells: Array<string | number>): string {
  const col = (i: number) => String.fromCharCode(65 + i);
  return `<row r="${r}">` + cells.map((v, i) => typeof v === "number"
    ? `<c r="${col(i)}${r}"><v>${v}</v></c>`
    : `<c r="${col(i)}${r}" t="inlineStr"><is><t>${v}</t></is></c>`).join("") + "</row>";
}
