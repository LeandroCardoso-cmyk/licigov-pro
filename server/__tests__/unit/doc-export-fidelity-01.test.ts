/**
 * DOC-EXPORT-FIDELITY-01 — fidelidade do conversor comum DOCX/PDF: listas ordenadas, HTML/conteúdo visível e separação entre estilos.
 * Os arquivos são gerados de verdade e conferidos pelo texto extraído (PDF) e pelo OOXML (DOCX); conteúdo 100% sintético.
 */
import { describe, expect, it } from "vitest";
import { PDFParse } from "pdf-parse";
import {
  OMITTED_CONTENT_NOTICE, buildInstitutionalModel, convertToPDF, renderInstitutionalDOCX, renderInstitutionalPDF, splitRunLines,
  type InstitutionalMeta,
} from "../../services/documentConverter";
import { renderInstitutionalContent } from "../../services/documentEngineService";
import { classifyHtmlTag, decodeSafeEntities } from "../../domain/documentExportHtml";
import { UNISSUED_DRAFT_MARKING } from "@shared/documentMarkers";
import { readZipEntry } from "../helpers/zipText";

const META: InstitutionalMeta = { documentTitle: "DFD — sintético", statusLabel: "RASCUNHO", isDraft: true, draftMarking: UNISSUED_DRAFT_MARKING, version: 2, exportedAtLabel: "23/12/2026" };
const model = (md: string) => buildInstitutionalModel(md, META);

async function pdfText(buffer: Buffer): Promise<string> {
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try { return (await parser.getText()).text.replace(/\t/g, " "); } finally { await parser.destroy(); }
}
const pdf = async (md: string) => pdfText(await renderInstitutionalPDF(model(md)));

interface DocxParagraph { text: string; numId: string | null; level: number | null }
async function docx(md: string): Promise<{ paragraphs: DocxParagraph[]; xml: string; formatOf: (numId: string | null, level: number) => { fmt?: string; start?: string; override?: string } }> {
  const buffer = await renderInstitutionalDOCX(model(md));
  const xml = readZipEntry(buffer, "word/document.xml") ?? "";
  const numbering = readZipEntry(buffer, "word/numbering.xml") ?? "";
  const unescape = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  const paragraphs = [...xml.matchAll(/<w:p>.*?<\/w:p>|<w:p .*?<\/w:p>/gs)].map((m) => {
    const num = /<w:ilvl w:val="(\d+)"\/><w:numId w:val="(\d+)"\/>/.exec(m[0]);
    return { text: unescape(m[0].replace(/<w:br\/>/g, "⏎").replace(/<[^>]+>/g, "")), numId: num?.[2] ?? null, level: num ? Number(num[1]) : null };
  });
  const formatOf = (numId: string | null, level: number) => {
    const abstractId = new RegExp(`<w:num w:numId="${numId}"[^>]*><w:abstractNumId w:val="(\\d+)"`).exec(numbering)?.[1];
    const override = new RegExp(`<w:num w:numId="${numId}".*?</w:num>`, "s").exec(numbering)?.[0].match(/<w:startOverride w:val="(\d+)"/)?.[1];
    const abstract = new RegExp(`<w:abstractNum w:abstractNumId="${abstractId}".*?</w:abstractNum>`, "s").exec(numbering)?.[0] ?? "";
    const lvl = new RegExp(`<w:lvl w:ilvl="${level}".*?</w:lvl>`, "s").exec(abstract)?.[0] ?? "";
    return { fmt: /<w:numFmt w:val="(\w+)"/.exec(lvl)?.[1], start: /<w:start w:val="(\d+)"/.exec(lvl)?.[1], ...(level === 0 && override ? { override } : {}) };
  };
  return { paragraphs, xml, formatOf };
}
const find = (ps: DocxParagraph[], text: string): DocxParagraph => {
  const p = ps.find((x) => x.text === text);
  if (!p) throw new Error(`parágrafo ausente: ${text}\n${ps.map((x) => x.text).join("\n")}`);
  return p;
};

const LISTS = "Rotina, ver item 2.\n\n1. Receber\n2. Conferir\n\nEntre listas.\n\n- alfa\n- beta\n\nRetomada:\n\n5. Atestar\n6. Pagar\n\nOutra:\n\n1. Novo";

describe("caso 1 — listas ordenadas e não ordenadas", () => {
  it("PDF: número legível, bullets continuam bullets, início e separação preservados", async () => {
    const t = await pdf(LISTS);
    for (const line of ["1. Receber", "2. Conferir", "• alfa", "• beta", "5. Atestar", "6. Pagar", "1. Novo", "Rotina, ver item 2."]) expect(t).toContain(line);
    expect(t).not.toMatch(/• (Receber|Conferir|Atestar|Pagar|Novo)|\d\. (alfa|beta)/);
  });

  it("DOCX: numeração decimal nativa, uma definição por lista, com o número inicial", async () => {
    const { paragraphs, formatOf } = await docx(LISTS);
    const [receber, conferir, alfa, atestar, novo] = ["Receber", "Conferir", "alfa", "Atestar", "Novo"].map((x) => find(paragraphs, x));
    expect(formatOf(receber.numId, 0)).toEqual({ fmt: "decimal", start: "1", override: "1" });
    expect(conferir.numId).toBe(receber.numId);
    expect(formatOf(alfa.numId, 0).fmt).toBe("bullet");
    expect(formatOf(atestar.numId, 0)).toEqual({ fmt: "decimal", start: "5", override: "5" });
    expect(formatOf(novo.numId, 0)).toEqual({ fmt: "decimal", start: "1", override: "1" });
    expect(new Set([receber.numId, alfa.numId, atestar.numId, novo.numId]).size).toBe(4);
    expect(find(paragraphs, "Rotina, ver item 2.").numId).toBeNull();
  });

  const NESTED = "1. Receber\n   - nota\n     1. fundo\n2. Conferir\n\n   Segundo parágrafo.\n\n   | A | B |\n   |---|---|\n   | x | y |\n3. Atestar";
  it("aninhamento: a sublista não interrompe a contagem e nada do item se perde", async () => {
    const t = await pdf(NESTED);
    for (const line of ["1. Receber", "• nota", "1. fundo", "2. Conferir", "Segundo parágrafo.", "3. Atestar"]) expect(t).toContain(line);
    const { paragraphs, formatOf } = await docx(NESTED);
    const receber = find(paragraphs, "Receber");
    expect(find(paragraphs, "Conferir").numId).toBe(receber.numId);
    expect(find(paragraphs, "Atestar").numId).toBe(receber.numId);
    expect(find(paragraphs, "nota").level).toBe(1);
    const fundo = find(paragraphs, "fundo");
    expect(fundo.level).toBe(2);
    expect(formatOf(fundo.numId, 2)).toEqual({ fmt: "decimal", start: "1" });
    for (const x of ["Segundo parágrafo.", "x", "y"]) expect(find(paragraphs, x).numId).toBeNull();
  });

  it("lista de tarefas mantém o estado; lista dentro de aviso não some", async () => {
    const t = await pdf("- [ ] conferir\n- [x] receber\n\n> Atenção:\n>\n> 1. primeiro\n> 2. segundo");
    for (const x of ["• [ ] conferir", "• [x] receber", "1. primeiro", "2. segundo"]) expect(t).toContain(x);
  });

  it("lista de tarefas solta (itens separados por linha em branco) não duplica a marca", async () => {
    const md = "- [ ] a\n\n- [x] b";
    const t = await pdf(md);
    expect(t).toContain("• [ ] a");
    expect(t).toContain("• [x] b");
    const { paragraphs } = await docx(md);
    expect(paragraphs.filter((p) => p.numId).map((p) => p.text)).toEqual(["[ ] a", "[x] b"]);
  });

  it("lista iniciada em 0 mostra 0 e 1 nos dois formatos", async () => {
    expect(await pdf("0. zero\n1. um")).toMatch(/0\. zero\s+1\. um/);
    const { paragraphs, formatOf } = await docx("0. zero\n1. um");
    expect(paragraphs.some((p) => p.text === "0.\tzero" || p.text === "0.zero")).toBe(true);
    const um = find(paragraphs, "um");
    expect(formatOf(um.numId, 0)).toEqual({ fmt: "decimal", start: "1", override: "1" });
  });

  it("DOCX com milhares de listas não trava: acima do teto o número vai como texto, sem perda", async () => {
    const t0 = performance.now();
    const { paragraphs } = await docx(Array.from({ length: 3_000 }, (_, i) => `${i + 1}. item${i + 1}\n\nx`).join("\n\n"));
    expect(performance.now() - t0).toBeLessThan(8_000);
    expect(find(paragraphs, "item1").numId).not.toBeNull();
    expect(paragraphs.some((p) => /^3000\.\s*item3000$/.test(p.text) && p.numId === null)).toBe(true);
  }, 20_000);

  it("PDF simples (pacote de publicação) usa os mesmos blocos: número, tabela e código presentes", async () => {
    const t = await pdfText(await convertToPDF("1. Receber\n2. Conferir\n\n| Item | Qtd |\n|---|---|\n| caneta | 10 |\n\n```\nlinha literal\n```", "x.pdf", "Órgão Sintético"));
    expect(t).not.toContain("[object Object]");
    for (const x of ["1. Receber", "2. Conferir", "caneta", "linha literal"]) expect(t).toContain(x);
  });
});

describe("caso 2 — HTML e conteúdo visível", () => {
  const HTML = "Antes.\n\n<div class=\"x\">Bloco &amp; <b>visível</b></div>\n\nMeio com <u>sublinhado</u>, <strong>forte</strong> e fim<br>nova linha.\n\n<ol start=\"3\">\n  <li>terceiro</li>\n  <li>quarto</li>\n</ol>\n\n<table><tr><td>A1</td><td>B1</td></tr><tr><td>A2</td><td>B2</td></tr></table>\n\nDepois.";
  it("bloco HTML benigno mantém o texto, na ordem; tag inline não sai como código; nada é avisado como omitido", async () => {
    const m = model(HTML);
    expect(m.meta.notices).toBeUndefined();
    const t = await pdf(HTML);
    const expected = ["Antes.", "Bloco & visível", "Meio com sublinhado, forte e fim", "nova linha.", "3. terceiro", "4. quarto", "A1 | B1", "A2 | B2", "Depois."];
    let at = -1;
    for (const x of expected) { const i = t.indexOf(x, at + 1); expect(i, x).toBeGreaterThan(at); at = i; }
    expect(t).not.toMatch(/<\/?(div|u|strong|br|b|ol|li|table|tr|td)\b/);
    const { paragraphs, xml } = await docx(HTML);
    expect(find(paragraphs, "Meio com sublinhado, forte e fim⏎nova linha.")).toBeTruthy();
    expect(find(paragraphs, "Bloco & visível")).toBeTruthy();
    expect(xml).toMatch(/<w:b\/>(?:(?!<\/w:r>).)*forte/);
  });

  it("marca de lugar entre < e > é conteúdo: fica literal, em linha ou sozinha", async () => {
    const md = "Servidor <nome do servidor>, em <data>, por <a contratar>.\n\n<valor>\n\nÁrea de 10 m<sup>2</sup>.";
    const t = await pdf(md);
    for (const x of ["<nome do servidor>", "<data>", "<a contratar>", "<valor>", "m<sup>2</sup>"]) expect(t).toContain(x);
    expect(model(md).meta.notices).toBeUndefined();
  });

  it("script, comentário e imagem saem do texto COM aviso; o que vem antes e depois fica; nada ativo no arquivo", async () => {
    const md = "Antes <script>alert('x')</script> depois.\n\n<script>\nalert(1)\n</script>\n\n<!-- nota interna -->\n\n<p onclick=\"evil()\">Texto do parágrafo</p>\n\n[clique](javascript:alert(2))\n\n![mapa](http://x/y.png)\n\nFim.";
    const { xml, paragraphs } = await docx(md);
    const all = paragraphs.map((p) => p.text).join("\n");
    for (const x of ["depois.", "Texto do parágrafo", "clique", "mapa", "Fim.", OMITTED_CONTENT_NOTICE]) expect(all).toContain(x);
    expect(xml).not.toMatch(/alert|onclick|evil|javascript:|nota interna|w:hyperlink|w:drawing/);
    const raw = await renderInstitutionalPDF(model(md));
    expect(raw.toString("latin1")).not.toMatch(/\/JavaScript|\/JS\b|\/URI|\/Launch|\/OpenAction/);
    expect(await pdfText(raw)).not.toMatch(/alert|nota interna/);
  });

  it("script sem fechamento não leva o resto do documento junto", async () => {
    const t = await pdf("Antes.\n\n<script>alert(1)\n\nTexto legítimo [REVISAR].");
    expect(t).toContain("Texto legítimo [REVISAR].");
  });

  it("marcadores internos continuam fora do arquivo, sem aviso", async () => {
    const md = "<!-- licigov:itens-autoritativos:inicio -->\n| Item | Valor |\n|---|---|\n| 1 | 10,00 |\n<!-- licigov:itens-autoritativos:fim -->\n\nFim.";
    expect(model(md).meta.notices).toBeUndefined();
    const { xml } = await docx(md);
    expect(xml).toContain("10,00");
    expect(xml).not.toContain("licigov:");
  });

  it("entidades: decodificadas uma vez; código e entidade sem glifo ficam literais", async () => {
    expect(decodeSafeEntities("R&amp;D &lt;b&gt; &ccedil; n&#186; &sect; &amp;lt;")).toBe("R&D <b> ç nº § &lt;");
    expect(decodeSafeEntities("&ge; &#8805; &#0; &#1; &#xFFFF; &#xD800; &foo; AT&T; a & b")).toBe("&ge; &#8805; &#0; &#1; &#xFFFF; &#xD800; &foo; AT&T; a & b");
    const t = await pdf("Aquisi&ccedil;&atilde;o &lt;b&gt; e `&amp;`; 5 < 6 > 4.");
    expect(t).toContain("Aquisição <b> e &amp;; 5 < 6 > 4.");
  });

  it("código e pendência no formato de definição de link não somem", async () => {
    const t = await pdf("```\nprimeira\n  segunda\n```\n\n    recuado\n\n[REVISAR]: pendente\n\n[1]: https://exemplo.gov.br\n\nFim.");
    for (const x of ["primeira", "segunda", "recuado", "[REVISAR]: pendente", "Fim."]) expect(t).toContain(x);
    expect(t).not.toContain("exemplo.gov.br");
  });

  it("palavra solta entre < e > com nome de tag fica literal; a mesma tag com par é formatação", async () => {
    const md = "Conforme alínea <a> do inciso <i>; ver <p>, <b>, <meta> da <base> em <link>.\n\nJá <a>isto</a> e <i>isto</i> não.";
    const t = await pdf(md);
    expect(t).toContain("Conforme alínea <a> do inciso <i>; ver <p>, <b>, <meta> da <base> em <link>.");
    expect(t).toContain("Já isto e isto não.");
    expect(model(md).meta.notices).toBeUndefined();
  });

  it("nome de célula/item solto fica literal; asterisco em bloco HTML não some", async () => {
    const t = await pdf("Veja <td> solto, <tr> e <li>.\n\n<p>2*3*4 e **forte**</p>\n\n<ul><li>um<li>dois</ul>");
    for (const x of ["Veja <td> solto, <tr> e <li>.", "2*3*4 e forte", "• um", "• dois"]) expect(t).toContain(x);
  });

  it("[REVISAR]: repetido, com cara de endereço ou citado no texto continua visível, com colchetes", async () => {
    const t = await pdf("Prazo [REVISAR] fim.\n\n[REVISAR]: pendente\n\n[REVISAR]: outro\n\n[PRAZO]: /30dias\n\n[REVISAR]: processo:123\n\n[REVISAR]: https://exemplo.gov.br");
    for (const x of ["Prazo [REVISAR] fim.", "[REVISAR]: pendente", "[REVISAR]: outro", "[PRAZO]: /30dias", "[REVISAR]: processo:123", "[REVISAR]: https://exemplo.gov.br"]) expect(t).toContain(x);
  });

  it("célula só com conteúdo omitido não volta ao texto cru", async () => {
    const { xml } = await docx("| A | B |\n|---|---|\n| <!-- licigov:x --> | <script>alert(1)</script> |");
    expect(xml).not.toMatch(/alert|licigov:/);
    expect(xml).toContain(OMITTED_CONTENT_NOTICE);
  });

  it("entrada hostil não trava o servidor (custo linear)", () => {
    const n = 50_000;
    const hostile = [`x ${"<svg>".repeat(n / 5)}`, "<script>".repeat(n / 8), `<div>${" ".repeat(n)}x</div>`, `<div>${" \n".repeat(n / 2)}x</div>`, `x ${"</b>".repeat(n / 4)}`,
      `> \`\`\`\n${"> a\n".repeat(n / 4)}> \`\`\``];
    for (const h of hostile) {
      const t0 = performance.now();
      model(h);
      expect(performance.now() - t0, h.slice(0, 12)).toBeLessThan(1_500);
    }
  }, 20_000);

  it("classificação das tags", () => {
    expect(classifyHtmlTag("<SPAN style='x'>").kind).toBe("transparent");
    expect(classifyHtmlTag("<p do edital>").kind).toBe("literal");
    expect(classifyHtmlTag("<script async>").kind).toBe("omit");
    expect(classifyHtmlTag("<del>").kind).toBe("literal");
  });
});

describe("caso 3 — separação entre trechos de estilos diferentes", () => {
  it.each([
    ["quebra suave antes do negrito", "rotina administrativa.\n**Detalhar** o resto"],
    ["quebra dentro do negrito", "**rotina administrativa.\n**Detalhar o resto"],
    ["quebra forte", "**rotina administrativa.**  \nDetalhar o resto"],
    ["espaço", "*rotina administrativa.* **Detalhar** o resto"],
    ["item de lista", "- rotina **administrativa.**\n  *Detalhar* o resto"],
    ["aviso", "> rotina **administrativa.**\n> *Detalhar* o resto\n>\n> outro"],
  ])("%s", async (_n, md) => {
    const t = await pdf(md);
    expect(t).not.toContain("administrativa.Detalhar");
    // A linha seguinte sai inteira e na ordem (antes, o resto dela era desenhado deslocado/sobreposto).
    expect(t.replace(/\*\*/g, "").replace(/\s+/g, " ")).toContain("rotina administrativa. Detalhar o resto");
  });

  it("não cria espaço dentro de palavra, número, sigla ou antes de pontuação", async () => {
    const t = await pdf("re**equilí**brio de R$ 1.**234**,56, nº **12**/2026 (**ação**). Licita*ção*!");
    expect(t).toContain("reequilíbrio de R$ 1.234,56, nº 12/2026 (ação). Licitação!");
  });

  it("splitRunLines preserva o texto e a linha em branco interna", () => {
    expect(splitRunLines([{ text: "a\n" }, { text: "b", bold: true }, { text: "\n" }, { text: "\nc\n" }]))
      .toEqual([[{ text: "a" }], [{ text: "b", bold: true }], [], [{ text: "c" }]]);
  });
});

describe("caso 4 — invariantes", () => {
  it("minuta com [REVISAR] exporta, marcada como não emitida, nos dois formatos e em outra espécie documental", async () => {
    const md = "# TR — Termo de Referência\n\n1. Definir prazo [REVISAR]\n2. Conferir **quantidade**";
    const meta = { ...META, documentTitle: "TR — Termo de Referência" };
    const t = await pdfText(await renderInstitutionalContent({ content: md, meta, format: "pdf" }));
    const xml = readZipEntry(await renderInstitutionalContent({ content: md, meta, format: "docx" }), "word/document.xml") ?? "";
    for (const out of [t, xml]) { expect(out).toContain("[REVISAR]"); expect(out).toContain(UNISSUED_DRAFT_MARKING); }
    expect(t).toContain("1. Definir prazo [REVISAR]");
  });

  it("os metadados recebidos não são mutados; o aviso é acrescentado aos existentes", () => {
    const meta = Object.freeze({ ...META, notices: Object.freeze(["Aviso A"]) as unknown as string[] });
    expect(buildInstitutionalModel("a <!-- b --> c", meta).meta.notices).toEqual(["Aviso A", OMITTED_CONTENT_NOTICE]);
    expect(meta.notices).toEqual(["Aviso A"]);
    expect(buildInstitutionalModel("a", meta).meta).toBe(meta);
  });
});
