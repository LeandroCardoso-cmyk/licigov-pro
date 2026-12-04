/**
 * PROMPT 11 / Frente D — motor documental compartilhado: rodapé institucional (DOC-001), tabela do DFD sem a memória de cálculo
 * (DOC-008), título não repetido, advertência idêntica uma vez, acentuação (NFC) e numeração hierárquica do Edital.
 * Tenant sintético; nenhum dado real.
 */
import { describe, it, expect } from "vitest";
import { inflateRawSync } from "zlib";
import { PDFParse } from "pdf-parse";
import {
  buildInstitutionalModel, renderInstitutionalDOCX, renderInstitutionalPDF, institutionalFooterLine, isRedundantDocumentTitle,
  type InstitutionalMeta,
} from "../../services/documentConverter";
import { renderDFDContent } from "../../domain/dfdPrefill";

const META: InstitutionalMeta = {
  organizationName: "Prefeitura Municipal Sintética de Teste",
  documentTitle: "DFD — Documento de Formalização da Demanda",
  processNumber: "001/2026",
  object: "Aquisição de materiais de expediente",
  statusLabel: "RASCUNHO",
  isDraft: true,
  version: 1,
  exportedAtLabel: "04/12/2026 às 10:00",
  institutionalFooter: "Rua das Flores, 100 — Centro — CEP 00000-000 — (00) 0000-0000",
};

const norm = (t: string) => t.replace(/\s+/g, " ");
async function pdfText(buf: Buffer): Promise<string[]> {
  const p = new PDFParse({ data: new Uint8Array(buf), verbosity: 0 });
  try { return (await p.getText()).pages.map((x: { text: string }) => norm(x.text)); } finally { await p.destroy?.(); }
}
function unzip(buf: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = buf.readUInt32LE(eocd + 16); const n = buf.readUInt16LE(eocd + 10);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nl);
    const dataStart = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(dataStart, dataStart + csize);
    out[name] = (method === 8 ? inflateRawSync(raw) : raw).toString("utf8");
    p += 46 + nl + el + cl;
  }
  return out;
}
const xmlText = (xml: string) => norm(xml.replace(/<[^>]+>/g, ""));

const DFD = renderDFDContent({
  object: "Aquisição de materiais de expediente",
  values: {},
  hasLots: false,
  items: [
    { description: "Papel A4 75 g/m²", unit: "Resma", plannedQuantity: 40, lotCode: null },
    { description: "Caneta esferográfica azul", unit: "UN", plannedQuantity: 120, lotCode: null },
  ],
} as never);

describe("PROMPT 11 / DOC-001 — rodapé institucional configurado aparece em TODAS as páginas (DOCX e PDF)", () => {
  const long = [DFD, ...Array.from({ length: 50 }, (_, i) => `## Seção extra ${i + 1}\nParágrafo sintético ${i + 1} com texto suficiente para paginação.`)].join("\n\n");

  it("PDF: cada página traz o rodapé institucional e a paginação", async () => {
    const pages = await pdfText(await renderInstitutionalPDF(buildInstitutionalModel(long, META)));
    expect(pages.length).toBeGreaterThan(1);
    for (const p of pages) {
      expect(p).toContain("Rua das Flores, 100");
      expect(p).toMatch(/Página \d+ de \d+/);
    }
  });

  it("DOCX: o rodapé (footer*.xml) traz a linha institucional", async () => {
    const files = unzip(await renderInstitutionalDOCX(buildInstitutionalModel(DFD, META)));
    const footer = Object.entries(files).filter(([k]) => /word\/footer\d*\.xml$/.test(k)).map(([, v]) => xmlText(v)).join(" ");
    expect(footer).toContain("Rua das Flores, 100");
  });

  it("sem rodapé configurado ⇒ nenhuma linha extra (comportamento anterior)", () => {
    expect(institutionalFooterLine({ ...META, institutionalFooter: "" })).toBeNull();
    expect(institutionalFooterLine({ ...META, institutionalFooter: undefined })).toBeNull();
    expect(institutionalFooterLine({ ...META, institutionalFooter: "  a\n  b " })).toBe("a b");
  });
});

describe("PROMPT 11 / DOC-008 e composição — DFD", () => {
  const model = buildInstitutionalModel(DFD, META);

  it("a memória de cálculo NÃO entra na tabela de itens (tabela com exatamente os itens, na ordem)", () => {
    const tables = model.blocks.filter((b) => b.kind === "table");
    expect(tables).toHaveLength(1);
    const t = tables[0] as Extract<(typeof model.blocks)[number], { kind: "table" }>;
    expect(t.rows).toHaveLength(2);
    const descr = t.rows.map((r) => r[1].map((x) => x.text).join(""));
    expect(descr).toEqual(["Papel A4 75 g/m²", "Caneta esferográfica azul"]);
    const memo = model.blocks.find((b) => b.kind === "paragraph" && b.runs.map((r) => r.text).join("").startsWith("Memória de cálculo"));
    expect(memo).toBeTruthy();
  });

  it("o título do conteúdo que repete o título do documento não é reimpresso; os demais títulos permanecem", () => {
    const headings = model.blocks.filter((b) => b.kind === "heading").map((b) => (b as { runs: { text: string }[] }).runs.map((r) => r.text).join(""));
    expect(headings).not.toContain("DFD — Documento de Formalização da Demanda");
    expect(headings).toContain("1. Identificação da demanda");
    expect(isRedundantDocumentTitle("Termo de Referência — Aquisição de papel", "Termo de Referência", "Aquisição de papel")).toBe(true);
    // Título com informação própria é preservado (auditoria interna: "Termo Aditivo nº 3" não pode sumir).
    expect(isRedundantDocumentTitle("Termo Aditivo nº 3 ao Contrato 10/2026", "Termo Aditivo")).toBe(false);
    expect(isRedundantDocumentTitle("Termo de Referência — Aquisição de papel", "Termo de Referência")).toBe(false);
    expect(isRedundantDocumentTitle("1. Identificação da demanda", "DFD — Documento de Formalização da Demanda")).toBe(false);
  });

  it("DFD cita o art. 12, VII (não o § 1º, que trata da divulgação do PCA) e não impõe regulamento federal", () => {
    expect(DFD).toContain("art. 12, VII");
    expect(DFD).not.toMatch(/12, ?§ ?1/);
    expect(DFD).not.toMatch(/Decreto (?:federal )?n?º? ?10\.947/);
  });

  it("a mesma advertência repetida aparece uma vez; advertências diferentes permanecem", () => {
    const m = buildInstitutionalModel(["> Revise antes de usar.", "", "texto", "", "> Revise antes de usar.", "", "> Outra advertência."].join("\n"), META);
    expect(m.blocks.filter((b) => b.kind === "notice")).toHaveLength(2);
  });

  it("acentos decompostos (NFD) são normalizados (NFC) antes de renderizar", () => {
    const nfd = "Justificação da contratação";
    const m = buildInstitutionalModel(nfd, META);
    const text = (m.blocks[0] as { runs: { text: string }[] }).runs.map((r) => r.text).join("");
    expect(text).toBe("Justificação da contratação");
  });
});
