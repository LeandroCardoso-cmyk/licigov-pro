/**
 * RC-3.5.2 — Classificação: **INTERNAL RENDERER** (implementação interna).
 *
 * Conversor Markdown → DOCX/PDF (binário real, sem Chromium). NÃO é API pública:
 * é a implementação interna de renderização do Document Engine. Toda chamada DEVE
 * passar pelo `documentEngineService` (única fachada pública de geração documental).
 * Chamadas diretas só são permitidas para os LEGACY exporters registrados na
 * allowlist central (`server/kernel/architecture/legacyBoundaries.ts`) — nenhum novo
 * componente pode chamá-lo diretamente (garantido por teste de fronteira).
 * Não conhece storage nem S3 — apenas produz o binário.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
// `any` inevitável ao consumir a AST não-tipada do `marked` e as opções do PDFKit.
import PDFDocument from "pdfkit";
import { inspectLogoImage } from "./logoImageSafety";
import { classifyHtmlTag, decodeSafeEntities } from "../domain/documentExportHtml";
import { Lexer, Marked, Tokenizer } from "marked";
import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, BorderStyle, Table, TableRow, TableCell, WidthType, LevelFormat, Footer, PageNumber, TableLayoutType, TableBorders } from "docx";

/**
 * Converte Markdown para PDF usando pdfkit (pure-JS, sem Chromium).
 * Compatível com Railway e qualquer ambiente Node.js.
 */
export async function convertToPDF(
  content: string,
  _fileName: string,
  organizationName?: string,
  address?: string,
  cnpj?: string,
  phone?: string,
  email?: string,
  website?: string
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 56, size: "A4" });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const pageWidth = doc.page.width - 112; // subtract both margins

    // ── Cabeçalho da organização ────────────────────────────────────────────
    if (organizationName) {
      doc.fontSize(14).font("Helvetica-Bold").text(organizationName, { align: "center" });
      if (address) doc.fontSize(9).font("Helvetica").text(address, { align: "center" });
      if (cnpj) doc.fontSize(9).font("Helvetica").text(`CNPJ: ${cnpj}`, { align: "center" });
      doc.moveDown(0.5)
        .moveTo(56, doc.y).lineTo(56 + pageWidth, doc.y)
        .strokeColor("#1e40af").lineWidth(1.5).stroke()
        .strokeColor("black").lineWidth(1)
        .moveDown(0.8);
    }

    // ── Conteúdo Markdown → pdfkit ──────────────────────────────────────────
    // DOC-EXPORT-FIDELITY-01 — mesmo modelo e mesmos blocos do renderer institucional: o laço próprio imprimia "[object Object]." no
    // lugar do número da lista e descartava tabela, bloco de código e HTML sem aviso.
    const model = buildInstitutionalModel(content, { documentTitle: "", statusLabel: "", isDraft: false, version: 0, exportedAtLabel: "" });
    for (const n of model.meta.notices ?? []) doc.fontSize(10).font("Helvetica-BoldOblique").text(n).moveDown(0.3);
    renderBlocksPDF(doc, model.blocks, pageWidth);

    // ── Rodapé de contato ───────────────────────────────────────────────────
    if (phone || email || website) {
      doc.moveDown(1.5)
        .moveTo(56, doc.y).lineTo(56 + pageWidth, doc.y)
        .strokeColor("#1e40af").lineWidth(1.5).stroke()
        .strokeColor("black").lineWidth(1)
        .moveDown(0.5);
      doc.fontSize(9).font("Helvetica-Bold").text("Contato:", { align: "center" });
      if (phone) doc.fontSize(9).font("Helvetica").text(`Telefone: ${phone}`, { align: "center" });
      if (email) doc.fontSize(9).font("Helvetica").text(`E-mail: ${email}`, { align: "center" });
      if (website) doc.fontSize(9).font("Helvetica").text(`Website: ${website}`, { align: "center" });
    }

    doc.end();
  });
}

/**
 * Converte Markdown para DOCX com cabeçalho e rodapé personalizados
 */
export async function convertToDOCX(
  content: string,
  fileName: string,
  organizationName?: string,
  address?: string,
  cnpj?: string,
  phone?: string,
  email?: string,
  website?: string
): Promise<Buffer> {
  // Construir parágrafos do cabeçalho
  const headerParagraphs: Paragraph[] = [];
  if (organizationName) {
    headerParagraphs.push(
      new Paragraph({
        text: organizationName,
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.CENTER,
      })
    );
    if (address) {
      headerParagraphs.push(
        new Paragraph({
          text: address,
          alignment: AlignmentType.CENTER,
        })
      );
    }
    if (cnpj) {
      headerParagraphs.push(
        new Paragraph({
          text: `CNPJ: ${cnpj}`,
          alignment: AlignmentType.CENTER,
        })
      );
    }
    headerParagraphs.push(new Paragraph({ text: "" })); // Espaço
  }

  // Converter Markdown para parágrafos
  const lines = content.split("\n");
  const contentParagraphs: Paragraph[] = [];

  for (const line of lines) {
    if (!line.trim()) {
      contentParagraphs.push(new Paragraph({ text: "" }));
      continue;
    }

    // Detectar headings
    if (line.startsWith("# ")) {
      contentParagraphs.push(
        new Paragraph({
          text: line.replace(/^# /, ""),
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 240, after: 120 },
        })
      );
    } else if (line.startsWith("## ")) {
      contentParagraphs.push(
        new Paragraph({
          text: line.replace(/^## /, ""),
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 200, after: 100 },
        })
      );
    } else if (line.startsWith("### ")) {
      contentParagraphs.push(
        new Paragraph({
          text: line.replace(/^### /, ""),
          heading: HeadingLevel.HEADING_3,
          spacing: { before: 160, after: 80 },
        })
      );
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      contentParagraphs.push(
        new Paragraph({
          text: line.replace(/^[*-] /, ""),
          bullet: { level: 0 },
        })
      );
    } else {
      // Parágrafo normal - processar **bold**
      const children: TextRun[] = [];
      const boldRegex = /\*\*(.+?)\*\*/g;
      let lastIndex = 0;
      let match;

      while ((match = boldRegex.exec(line)) !== null) {
        if (match.index > lastIndex) {
          children.push(new TextRun({ text: line.substring(lastIndex, match.index) }));
        }
        children.push(new TextRun({ text: match[1], bold: true }));
        lastIndex = match.index + match[0].length;
      }

      if (lastIndex < line.length) {
        children.push(new TextRun({ text: line.substring(lastIndex) }));
      }

      contentParagraphs.push(
        new Paragraph({
          children: children.length > 0 ? children : [new TextRun({ text: line })],
          spacing: { after: 120 },
        })
      );
    }
  }

  // Construir parágrafos do rodapé
  const footerParagraphs: Paragraph[] = [];
  if (phone || email || website) {
    footerParagraphs.push(new Paragraph({ text: "" })); // Espaço
    footerParagraphs.push(
      new Paragraph({
        children: [new TextRun({ text: "Contato:", bold: true })],
        alignment: AlignmentType.CENTER,
      })
    );
    if (phone) {
      footerParagraphs.push(
        new Paragraph({
          text: `Telefone: ${phone}`,
          alignment: AlignmentType.CENTER,
        })
      );
    }
    if (email) {
      footerParagraphs.push(
        new Paragraph({
          text: `E-mail: ${email}`,
          alignment: AlignmentType.CENTER,
        })
      );
    }
    if (website) {
      footerParagraphs.push(
        new Paragraph({
          text: `Website: ${website}`,
          alignment: AlignmentType.CENTER,
        })
      );
    }
  }

  // Criar documento
  const doc = new Document({
    sections: [
      {
        children: [...headerParagraphs, ...contentParagraphs, ...footerParagraphs],
      },
    ],
  });

  // Gerar buffer
  return await Packer.toBuffer(doc);
}

// ─────────────────────────────────────────────────────────────────────────────
// PR #188 — Renderização INSTITUCIONAL comum (DFD/ETP/TR/Edital)
//
// Modelo intermediário estruturado ÚNICO, consumido pelos dois renderers (DOCX e
// PDF) — mesmos metadados, mesmas seções, mesmo status. O corpo é interpretado via
// `marked` (parser já aprovado no projeto) usando os tokens inline (negrito/itálico)
// — nada de regex frágil e nenhum marcador Markdown vaza como texto literal.
// APENAS apresentação: não modifica o conteúdo persistido.
// ─────────────────────────────────────────────────────────────────────────────

export interface InlineRun {
  text: string; bold?: boolean; italic?: boolean;
  /** Quebra de linha EXPLÍCITA (`br` do Markdown/HTML, linha de código): no DOCX vira `w:br`. O "\n" suave do texto não a recebe. */
  br?: true;
}
/** F3-D — até 4 níveis de título no corpo (antes: 3; "####" virava o mesmo nível de "###" e a hierarquia do TR se perdia). */
export type HeadingDepth = 1 | 2 | 3 | 4;
/** Alinhamento declarado na tabela Markdown (`---:` ⇒ direita); `null` = padrão (esquerda). */
export type CellAlign = "left" | "center" | "right" | null;
export type DocBlock =
  | { kind: "heading"; level: HeadingDepth; runs: InlineRun[] }
  // F3.1 — `keepWithNext`: o parágrafo fica na mesma página do bloco seguinte (encerramento/assinaturas; ver `markClosingBlocks`).
  | { kind: "paragraph"; runs: InlineRun[]; keepWithNext?: true }
  // `start`: número do 1º item (só lista ordenada). `children[i]`: blocos aninhados no item i (sublista, 2º parágrafo…), se houver.
  | { kind: "list"; ordered: boolean; start?: number; items: InlineRun[][]; children?: (DocBlock[] | undefined)[] }
  | { kind: "notice"; runs: InlineRun[] } // blockquote → bloco de aviso destacado
  | { kind: "table"; header: InlineRun[][]; rows: InlineRun[][][]; align?: CellAlign[] } // tabela Markdown (GFM) — nunca descartada
  | { kind: "hr" };

/**
 * Representação institucional da assinatura de um ato (metadado do documento, NÃO
 * conteúdo jurídico). Opcional: só documentos com assinatura registrada preenchem.
 * `manual` NÃO é assinatura digital ICP-Brasil/GOV.BR/A1 — o wording institucional
 * deixa isso explícito, sem induzir equivalência criptográfica.
 */
export interface SignatureMeta {
  signed: true;
  /** Nome institucional do signatário (snapshot histórico no momento da emissão). */
  signerName: string;
  /** Papel/função institucional disponível no momento da emissão (opcional). */
  signerRole?: string;
  /** Rótulo humano do método (ex.: "Manual"). */
  methodLabel: string;
  /** Data/hora da assinatura já formatada pt-BR. */
  signedAtLabel: string;
}

export interface InstitutionalMeta {
  organizationName?: string;
  documentTitle: string;
  processNumber?: string;
  object?: string;
  statusLabel: string; // "RASCUNHO" | "EM REVISÃO" | "APROVADO" | "REJEITADO"
  isDraft: boolean;
  version: number;
  /** Ordinal da emissão oficial (1 = primeira). Presente só para versão EMITIDA: o cabeçalho mostra "Emissão oficial: 1ª" e a
   *  revisão técnica da linhagem, em vez de um "Versão: 2" que parece a segunda emissão. */
  emissionNumber?: number;
  /**
   * OPERATIONAL-READINESS-02 (C1) — identificação EXPLÍCITA da minuta exportada: com este rótulo o cabeçalho mostra "Revisão da minuta"
   * (revisão do histórico verificável do rascunho) em vez de "Versão", e "Identificação do conteúdo" (prefixo do sha256 do conteúdo).
   * Ausente ⇒ comportamento anterior. Nunca é versão oficial (a emitida usa `emissionNumber`).
   */
  revisionLabel?: string;
  contentIdLabel?: string;
  exportedAtLabel: string; // já formatado pt-BR pela camada de apresentação
  /** Palavra usada no aviso de não-finalizado (default "RASCUNHO"). Documentos
   *  oficiais usam o status real (ex.: "GERADO"/"REVISADO"). */
  draftNoticeLabel?: string;
  /** Marca integral de documento não emitido (ex.: "MINUTA — NÃO EMITIDA OFICIALMENTE"). Com `isDraft`, substitui o aviso padrão
   *  na 1ª página (mantendo o status interno ao lado) e abre o rodapé de todas as páginas. Ausente ⇒ comportamento anterior. */
  draftMarking?: string;
  /** Bloco de assinatura institucional (opcional). Presente apenas quando o ato tem
   *  assinatura registrada — ex.: Parecer Jurídico emitido/assinado. Ausente para os
   *  demais documentos/domínios, que permanecem inalterados. */
  signature?: SignatureMeta;
  /** Pós-M8 — avisos de APRESENTAÇÃO do arquivo (ex.: valores demonstrativos), no cabeçalho; fora do conteúdo do documento. */
  notices?: string[];
  /**
   * PROMPT 11 / DOC-001 — rodapé institucional configurado pelo órgão (Configurações de documentos → `footerText`). Linha própria
   * no rodapé de TODAS as páginas, acima da identificação/paginação. Versão emitida: valor do SNAPSHOT da identidade congelado na
   * emissão (replay-safe); minuta: identidade vigente. Ausente/vazio ⇒ rodapé como antes.
   */
  institutionalFooter?: string;
  /**
   * ADMIN-UX-03 — logotipo (PNG/JPEG já validado e com integridade conferida pelo chamador), centralizado no topo da 1ª
   * página do PDF. Opcional: ausente ⇒ cabeçalho como antes (os demais documentos não mudam). Imagem que o PDFKit não
   * consiga desenhar é omitida com aviso no próprio arquivo — nunca derruba a geração. O DOCX não desenha logotipo.
   */
  logo?: Buffer;
}

export interface InstitutionalModel {
  meta: InstitutionalMeta;
  blocks: DocBlock[];
}

/**
 * O MESMO `marked`, com um ajuste: "[REVISAR]: pendente" não é definição de link (o Markdown a tornaria invisível e tiraria os colchetes de
 * todo [REVISAR] do texto). Só é definição quando o destino é um endereço e o rótulo não é marca de pendência.
 */
const MARKDOWN = new Marked({ tokenizer: {
  def(src: string) {
    const def = Tokenizer.prototype.def.call(this, src);
    if (!def) return undefined;
    const isLink = /^(?:https?:\/\/|mailto:|www\.|#)/i.test(def.href) && !/^\s*\[[^\]]*(?:revis|pend|preench|confer|complet)/i.test(def.raw);
    return isLink ? def : undefined;
  },
} });

/** Dentro de bloco HTML o asterisco/sublinhado simples é caractere do texto ("2*3*4"), não itálico; `**negrito**` segue aceito. */
const HTML_BLOCK_MARKDOWN = new Marked({ tokenizer: {
  emStrong(src: string, maskedSrc: string, prevChar?: string) {
    return /^(?:\*\*|__)/.test(src) ? Tokenizer.prototype.emStrong.call(this, src, maskedSrc, prevChar) : undefined;
  },
} });
const lexHtmlBlock = (src: string): any[] => Lexer.lexInline(src.trim(), HTML_BLOCK_MARKDOWN.defaults) as any[];

/** Estado da conversão de UM documento: o que foi omitido (gera aviso no arquivo) e as listas HTML abertas entre blocos. */
interface ConversionContext { omitted: boolean; readonly htmlLists: { ordered: boolean; next: number }[] }
/** Estado de UMA sequência inline: `skipSpace` descarta o espaço que segue uma quebra vinda do HTML (indentação do código-fonte). */
interface InlineState { readonly runs: InlineRun[]; readonly ctx: ConversionContext; readonly htmlBlock: boolean; skipSpace: boolean; htmlBreak: boolean; cellOpen: boolean }

/** Converte tokens inline do `marked` em runs com negrito/itálico (recursivo). `htmlBlock`: os tokens vêm de um bloco HTML. */
function tokensToRuns(tokens: any[] | undefined, ctx: ConversionContext, htmlBlock = false): InlineRun[] {
  const st: InlineState = { runs: [], ctx, htmlBlock, skipSpace: htmlBlock, htmlBreak: false, cellOpen: false };
  appendInline(tokens ?? [], st, false, false);
  if (htmlBlock) trimTrailingSpace(st);
  // Quebra produzida só pelo fechamento de uma tag de bloco no fim do trecho não vira linha em branco.
  if (st.htmlBreak) while (st.runs.at(-1)?.br) st.runs.pop();
  return st.runs.filter((r) => r.text.length > 0);
}

/**
 * Pares abertura → fechamento das tags HTML da sequência, em UMA passada (custo linear mesmo com milhares de tags sem fechamento).
 * Interior de script/style é texto: vale o primeiro fechamento, sem aninhamento.
 */
function matchHtmlPairs(tokens: readonly any[]): Map<number, number> {
  const pairs = new Map<number, number>();
  const open = new Map<string, number[]>();
  tokens.forEach((t, i) => {
    if (t.type !== "html") return;
    const m = /^<(\/?)([a-z][a-z0-9-]*)/i.exec((t.text ?? "").toString());
    if (!m) return;
    const name = m[2].toLowerCase();
    const stack = open.get(name) ?? [];
    if (!m[1]) { stack.push(i); open.set(name, stack); return; }
    const raw = name === "script" || name === "style";
    const start = raw ? stack[0] : stack.pop();
    if (start === undefined) return;
    if (raw) open.set(name, []);
    pairs.set(start, i);
    pairs.set(i, start);
  });
  return pairs;
}

/** Texto de bloco HTML: a indentação do código-fonte sai; as quebras entre linhas com texto ficam. */
function htmlBlockText(text: string): string {
  if (!text.includes("\n")) return text;
  const lines = text.split("\n");
  const body = lines.map((l, i) => (i === 0 ? l.trimEnd() : i === lines.length - 1 ? l.trimStart() : l.trim())).filter((l) => l.length > 0).join("\n");
  if (!body) return " ";
  return `${lines[0].trim() ? "" : " "}${body}${lines[lines.length - 1].trim() ? "" : " "}`;
}

function appendInline(tokens: readonly any[], st: InlineState, bold: boolean, italic: boolean): void {
  let htmlBold = 0;
  let htmlItalic = 0;
  const pairs = matchHtmlPairs(tokens);
  const push = (text: string): void => {
    const t = st.skipSpace ? text.trimStart() : text;
    if (!t) return;
    st.skipSpace = false;
    st.runs.push({ text: t, bold: bold || htmlBold > 0, italic: italic || htmlItalic > 0 });
  };
  const pushBreak = (): void => { st.runs.push({ text: "\n", bold, italic, br: true }); };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === "strong") appendInline(t.tokens ?? [], st, true, italic || htmlItalic > 0);
    else if (t.type === "em") appendInline(t.tokens ?? [], st, bold || htmlBold > 0, true);
    else if (t.type === "del" || t.type === "link") appendInline(t.tokens ?? [{ type: "text", text: t.text }], st, bold || htmlBold > 0, italic || htmlItalic > 0);
    else if (t.type === "br") pushBreak();
    else if (t.type === "image") { st.ctx.omitted = true; push((t.text ?? "").toString()); }
    else if (t.type === "html") {
      const raw = (t.text ?? t.raw ?? "").toString();
      const tag = classifyHtmlTag(raw);
      // "alínea <a>", "ver <p>": tag solta, sem atributo e sem par, é marca de lugar do texto — fica como está.
      const placeholder = tag.needsPair && !pairs.has(i) && !(st.htmlBlock && (tag.kind === "block" || tag.kind === "cell"));
      if (tag.kind === "literal" || placeholder) push(raw);
      else if (tag.kind === "omit") {
        // Elemento sem texto legível (script, mídia…): sai com o conteúdo SÓ se o fechamento existir; senão a tag fica como texto,
        // para nunca levar junto o restante do documento.
        const end = tag.void ? i : pairs.get(i) ?? -1;
        if (end < 0) push(raw);
        else { if (!tag.internal) st.ctx.omitted = true; if (tag.alt) push(tag.alt); i = end; }
      }
      else if (tag.kind === "bold") htmlBold = Math.max(0, htmlBold + (tag.closing ? -1 : 1));
      else if (tag.kind === "italic") htmlItalic = Math.max(0, htmlItalic + (tag.closing ? -1 : 1));
      else if (tag.kind === "break") { pushBreak(); st.skipSpace = true; }
      else if (tag.kind === "cell") {
        if (tag.closing) continue;
        if (st.cellOpen) { trimTrailingSpace(st); st.runs.push({ text: " | ", bold: false, italic: false }); }
        st.cellOpen = true;
        st.skipSpace = true;
      }
      else if (tag.kind === "block") {
        if (tag.heading && tag.closing) htmlBold = Math.max(0, htmlBold - 1);
        startHtmlLine(st);
        if (tag.heading && !tag.closing) htmlBold++;
        if (tag.name === "ol" || tag.name === "ul") {
          if (tag.closing) st.ctx.htmlLists.pop();
          else st.ctx.htmlLists.push({ ordered: tag.name === "ol", next: tag.start ?? 1 });
        } else if (tag.name === "li" && !tag.closing) {
          const list = st.ctx.htmlLists.at(-1);
          st.runs.push({ text: list?.ordered ? `${list.next++}. ` : "• ", bold: false, italic: false });
          st.skipSpace = true;
        }
      }
    }
    else if (t.type === "text") {
      const text = decodeSafeEntities((t.text ?? t.raw ?? "").toString());
      push(st.htmlBlock ? htmlBlockText(text) : text);
    }
    else if (t.type !== "checkbox") push((t.text ?? t.raw ?? "").toString()); // a marca da tarefa é escrita pelo item
  }
}

/** Tag de bloco do HTML: o texto seguinte começa em outra linha (sem linhas vazias repetidas), nunca colado ao anterior. */
function startHtmlLine(st: InlineState): void {
  trimTrailingSpace(st);
  if (st.runs.length && !st.runs.at(-1)?.br) st.runs.push({ text: "\n", bold: false, italic: false, br: true });
  st.htmlBreak = true;
  st.skipSpace = true;
  st.cellOpen = false;
}

function trimTrailingSpace(st: InlineState): void {
  for (let last = st.runs.at(-1); last && !last.br; last = st.runs.at(-1)) {
    const text = last.text.trimEnd();
    if (text) { last.text = text; return; }
    st.runs.pop();
  }
}

/** Bloco HTML do Markdown → runs com o texto visível (o mesmo lexer inline já usado no restante; nenhum HTML é interpretado como DOM). */
function htmlBlockRuns(raw: string, ctx: ConversionContext): InlineRun[] {
  return tokensToRuns(lexHtmlBlock(raw), ctx, true);
}

/** Bloco de código (cercado ou recuado) → texto literal, linha a linha. */
function codeTokens(text: string): any[] {
  return text.split("\n").flatMap((l, i) => [...(i ? [{ type: "br" }] : []), { type: "escape", text: l }]);
}

/** Marca de item: número da lista ordenada (a partir de `start`) ou bullet. */
function listMarker(b: Extract<DocBlock, { kind: "list" }>, index: number): string {
  return b.ordered ? `${(b.start ?? 1) + index}. ` : "• ";
}

export const OMITTED_CONTENT_NOTICE =
  "O texto de origem contém trecho que este arquivo não exibe (comentário, imagem ou conteúdo incorporado). Confira o texto integral no LiciGov Pro.";

/**
 * Constrói o modelo institucional a partir do conteúdo (Markdown) + metadados.
 * PURO e testável — os renderers apenas o consomem.
 */
export function buildInstitutionalModel(content: string, meta: InstitutionalMeta): InstitutionalModel {
  // PROMPT 11 — texto em NFC: acentos decompostos (NFD, vindos de colagem/importação/IA) não existem na codificação da fonte
  // padrão do PDF e saíam sem acento. Só a forma de codificação muda; o texto (e o hash do documento persistido) não.
  const tokens = Lexer.lex((content ?? "").normalize("NFC"), MARKDOWN.defaults) as any[];
  const ctx: ConversionContext = { omitted: false, htmlLists: [] };
  const blocks: DocBlock[] = [];
  const seenNotices = new Set<string>();
  let firstHeadingSeen = false;
  const convert = (source: readonly any[], blocks: DocBlock[]): void => { for (const token of source) {
    switch (token.type) {
      case "heading": {
        const runs = tokensToRuns(token.tokens, ctx);
        // PROMPT 11 / DOC — título repetido: o cabeçalho do arquivo já traz o título do documento; o 1º título de nível 1 do
        // conteúdo que repete esse título (ex.: "# DFD — Documento de Formalização da Demanda") não é reimpresso.
        const isFirst = !firstHeadingSeen;
        firstHeadingSeen = true;
        if (isFirst && token.depth === 1 && blocks.length <= 1 && isRedundantDocumentTitle(runs.map((r) => r.text).join(""), meta.documentTitle, meta.object)) break;
        blocks.push({ kind: "heading", level: Math.min(Math.max(token.depth, 1), 4) as HeadingDepth, runs });
        break;
      }
      case "paragraph":
      case "text": {
        const runs = tokensToRuns(token.tokens ?? [token], ctx);
        if (runs.length) blocks.push({ kind: "paragraph", runs });
        break;
      }
      case "html": {
        // Antes: bloco HTML descartado em silêncio, com o texto. Os marcadores internos `licigov:` continuam fora do arquivo.
        const runs = htmlBlockRuns((token.text ?? token.raw ?? "").toString(), ctx);
        if (runs.length) blocks.push({ kind: "paragraph", runs });
        break;
      }
      case "code":
        if (token.text) blocks.push({ kind: "paragraph", runs: tokensToRuns(codeTokens(token.text), ctx) });
        break;
      case "list":
        blocks.push(listBlock(token));
        break;
      case "blockquote": {
        // blockquote agrupa blocos internos → concatena em um bloco de aviso.
        const inner = flattenInline(token.tokens ?? []);
        const runs = tokensToRuns(inner, ctx);
        // PROMPT 11 / DOC — a MESMA advertência repetida (ex.: aviso de revisão por linha/seção) aparece uma vez por documento.
        const key = runs.map((r) => r.text).join("").replace(/\s+/g, " ").trim().toLowerCase();
        if (key && seenNotices.has(key)) break;
        seenNotices.add(key);
        blocks.push({ kind: "notice", runs });
        break;
      }
      case "hr":
        blocks.push({ kind: "hr" });
        break;
      case "table": {
        // Tabela GFM: antes era descartada em silêncio (perda de conteúdo no DOCX/PDF). Células preservam o texto
        // exatamente como composto (inclusive "R$" e "(R$)") — apenas apresentação.
        const cellRuns = (c: any): InlineRun[] => {
          const r = tokensToRuns(c.tokens, ctx);
          return r.length ? r : [{ text: c.tokens ? "" : (c.text ?? "").toString() }];
        };
        blocks.push({
          kind: "table",
          header: (token.header ?? []).map(cellRuns),
          rows: (token.rows ?? []).map((row: any[]) => row.map(cellRuns)),
          align: (token.align ?? []).map((a: unknown) => (a === "left" || a === "center" || a === "right" ? a : null)),
        });
        break;
      }
      default:
        break;
    }
  } };
  // Item: o 1º bloco de texto é o próprio item; o que vier depois (sublista, outro parágrafo, tabela…) fica aninhado nele.
  const listBlock = (token: any): DocBlock => {
    const items: InlineRun[][] = [];
    const children: (DocBlock[] | undefined)[] = [];
    for (const it of token.items ?? []) {
      const parts = ((it.tokens ?? []) as any[]).filter((t) => t.type !== "space" && t.type !== "checkbox");
      const head = parts[0];
      const isText = !!head && (head.type === "text" || head.type === "paragraph" || head.type === "heading");
      const runs = isText ? tokensToRuns(head.tokens ?? [head], ctx) : [];
      const nested: DocBlock[] = [];
      convert(isText ? parts.slice(1) : parts, nested);
      items.push([...(it.task ? [{ text: it.checked ? "[x] " : "[ ] " }] : []), ...runs]);
      children.push(nested.length ? nested : undefined);
    }
    return {
      kind: "list", ordered: !!token.ordered, ...(token.ordered ? { start: Number(token.start) || 0 } : {}), items,
      ...(children.some(Boolean) ? { children } : {}),
    };
  };
  convert(tokens, blocks);
  // Bloco de ASSINATURA institucional (opcional) — anexado ao FINAL do documento como
  // blocos comuns (hr + heading + parágrafos), renderizados igualmente por DOCX e PDF.
  // É representação do ato assinado (metadado), nunca alteração do conteúdo jurídico.
  if (meta.signature?.signed) {
    blocks.push(...signatureBlocks(meta.signature));
  }
  // O que o arquivo não consegue mostrar nunca some em silêncio: aviso de apresentação no cabeçalho (o conteúdo persistido não muda).
  return { meta: ctx.omitted ? { ...meta, notices: [...(meta.notices ?? []), OMITTED_CONTENT_NOTICE] } : meta, blocks: markClosingBlocks(blocks) };
}

/** Título do conteúdo que apenas repete o título do documento (comparação sem acentos/caixa; um contém o outro). */
export function isRedundantDocumentTitle(headingText: string, documentTitle: string, object?: string): boolean {
  const n = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const h = n(headingText);
  const d = n(documentTitle);
  if (!h || !d) return false;
  // Só é repetição quando o título do conteúdo NÃO acrescenta informação ao cabeçalho: igual ao título do documento, prefixo dele, ou
  // "título — objeto" (o objeto já está no cabeçalho). Título com dado próprio (ex.: "Termo Aditivo nº 3 …") é preservado.
  return h === d || d.startsWith(`${h} `) || (!!object && h === n(`${documentTitle} ${object}`));
}

/** Parágrafo "curto" de encerramento (≤ 2 linhas, sem quebra interna): local/data, nome — cargo, legenda do signatário. */
export const CLOSING_LINE_MAX_CHARS = 140;
/** Máximo de parágrafos mantidos juntos (o grupo nunca passa de meia página: sem vazio grande nem laço de paginação). */
export const CLOSING_BLOCK_MAX_PARAGRAPHS = 12;

/**
 * F3.1 — coesão do ENCERRAMENTO de cada parte do documento (minuta, anexo, documento avulso): a sequência final de parágrafos
 * CURTOS imediatamente antes de um título de nível ≤ 2 (ex.: "## ANEXO V") ou do fim do documento — fórmula de encerramento,
 * local/data, "nome — cargo" e legenda de cada signatário — fica numa mesma página. Antes, cada linha era um parágrafo
 * independente e 1–2 linhas ("a preencher — a preencher", "CONTRATADO") transbordavam sozinhas para uma página quase vazia,
 * seguida da página nova do anexo.
 * Critério ESTRUTURAL (posição + forma), sem palavras-chave: o conteúdo publicado não traz marca semântica de assinatura. Um falso
 * positivo só mantém juntas até 12 linhas curtas ao fim de uma parte. Apresentação apenas: texto, ordem e conteúdo intactos.
 */
export function markClosingBlocks(blocks: DocBlock[]): DocBlock[] {
  const out = blocks.slice();
  const short = (b: DocBlock): boolean => {
    if (b.kind !== "paragraph") return false;
    const t = b.runs.map((r) => r.text).join("").trim();
    return t.length > 0 && t.length <= CLOSING_LINE_MAX_CHARS && !t.includes("\n");
  };
  const partEnds: number[] = [];
  out.forEach((b, i) => { if (b.kind === "heading" && b.level <= 2) partEnds.push(i); });
  partEnds.push(out.length);
  for (const end of partEnds) {
    let start = end;
    while (start > 0 && end - start < CLOSING_BLOCK_MAX_PARAGRAPHS && short(out[start - 1])) start--;
    if (end - start < 2) continue;
    for (let i = start; i < end - 1; i++) {
      const b = out[i];
      if (b.kind === "paragraph") out[i] = { ...b, keepWithNext: true };
    }
  }
  return out;
}

/** Constrói os blocos do bloco institucional de assinatura (comum aos dois renderers). */
function signatureBlocks(sig: SignatureMeta): DocBlock[] {
  const line = (label: string, value: string): DocBlock => ({
    kind: "paragraph",
    runs: [{ text: `${label}: `, bold: true }, { text: value }],
  });
  const out: DocBlock[] = [
    { kind: "hr" },
    { kind: "heading", level: 2, runs: [{ text: "Assinatura" }] },
    line("Responsável", sig.signerName),
  ];
  if (sig.signerRole && sig.signerRole.trim().length > 0) {
    out.push(line("Função/Papel", sig.signerRole));
  }
  out.push(line("Método", sig.methodLabel));
  out.push(line("Assinado em", sig.signedAtLabel));
  // Wording institucional NÃO-ICP: deixa claro que é registro manual do sistema, sem
  // induzir equivalência a ICP-Brasil/GOV.BR/certificado A1/assinatura criptográfica.
  out.push({ kind: "paragraph", runs: [{ text: "Assinatura registrada no LiciGov Pro — método manual.", italic: true }] });
  return out;
}

/** Achata tokens de bloco dentro de um aviso (blockquote) em inline; lista, tabela, código e HTML viram linhas de texto, sem perda. */
function flattenInline(blockTokens: any[]): any[] {
  const out: any[] = [];
  // Sem `push(...lista)`: um bloco muito longo estouraria a pilha de argumentos.
  const add = (items: readonly any[]): void => { for (const x of items) out.push(x); };
  const literal = (text: string): any => ({ type: "escape", text });
  for (const t of blockTokens) {
    if (t.type === "paragraph" || t.type === "text" || t.type === "heading") {
      add(t.tokens ?? [t]);
      out.push({ type: "br" });
    } else if (t.type === "list") {
      (t.items ?? []).forEach((it: any, i: number) => {
        const mark = `${t.ordered ? `${(Number(t.start) || 0) + i}. ` : "• "}${it.task ? (it.checked ? "[x] " : "[ ] ") : ""}`;
        out.push(literal(mark));
        add(flattenInline(it.tokens ?? []));
      });
    } else if (t.type === "blockquote") add(flattenInline(t.tokens ?? []));
    else if (t.type === "code") add([...codeTokens(t.text ?? ""), { type: "br" }]);
    else if (t.type === "html") add([...lexHtmlBlock((t.text ?? "").toString()), { type: "br" }]);
    else if (t.type === "table") {
      for (const row of [t.header ?? [], ...(t.rows ?? [])]) {
        row.forEach((c: any, i: number) => add([...(i ? [literal(" | ")] : []), ...(c.tokens ?? [])]));
        out.push({ type: "br" });
      }
    }
  }
  return out;
}

function metaLines(meta: InstitutionalMeta): { label: string; value: string; strong?: boolean }[] {
  const lines: { label: string; value: string; strong?: boolean }[] = [];
  if (meta.processNumber) lines.push({ label: "Processo", value: meta.processNumber });
  if (meta.object) lines.push({ label: "Objeto", value: meta.object });
  lines.push({ label: "Status", value: meta.statusLabel, strong: true });
  if (meta.emissionNumber && meta.emissionNumber > 0) {
    lines.push({ label: "Emissão oficial", value: `${meta.emissionNumber}ª` });
    lines.push({ label: "Revisão técnica", value: String(meta.version) });
  } else if (meta.revisionLabel) {
    lines.push({ label: "Revisão da minuta", value: meta.revisionLabel });
  } else {
    lines.push({ label: "Versão", value: String(meta.version) });
  }
  if (meta.contentIdLabel) lines.push({ label: "Identificação do conteúdo", value: meta.contentIdLabel });
  lines.push({ label: "Exportado em", value: meta.exportedAtLabel });
  return lines;
}

function draftNotice(meta: InstitutionalMeta): string {
  if (meta.draftMarking) return `${meta.draftMarking} — situação interna: ${meta.statusLabel}. Revisão obrigatória; este arquivo não é documento oficial.`;
  const label = meta.draftNoticeLabel ?? "RASCUNHO";
  return `${label} — revisão obrigatória. Este arquivo ainda NÃO é uma versão oficial finalizada.`;
}

/**
 * Pós-M8 — RODAPÉ de TODAS as páginas: identificação do documento, estado de rascunho (quando for rascunho) e "Página N de M".
 * O cabeçalho completo continua só na 1ª página; documento emitido nunca recebe a marca de rascunho.
 */
function footerText(meta: InstitutionalMeta): string {
  // Partes LIMITADAS (títulos/números livres podem ser longos): o rodapé cabe numa linha e nunca empurra conteúdo/páginas.
  const clip = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t);
  // A marca de não emitido vem PRIMEIRO: título/processo longos podem ser cortados pela reticência, a marca nunca.
  if (meta.isDraft && meta.draftMarking) {
    return [meta.draftMarking, clip(meta.documentTitle, 70), meta.processNumber ? `Processo ${clip(meta.processNumber, 30)}` : null].filter(Boolean).join(" · ");
  }
  return [clip(meta.documentTitle, 70), meta.processNumber ? `Processo ${clip(meta.processNumber, 30)}` : null,
    meta.isDraft ? `${clip(meta.draftNoticeLabel ?? "RASCUNHO", 20)} — não é versão oficial` : null].filter(Boolean).join(" · ");
}

/** Linha do rodapé institucional (uma linha, espaços colapsados, limitada) — `null` quando o órgão não configurou. */
export function institutionalFooterLine(meta: InstitutionalMeta): string | null {
  const t = (meta.institutionalFooter ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length > 160 ? `${t.slice(0, 159).trimEnd()}…` : t;
}

/** Renderiza o modelo institucional para DOCX. */
export async function renderInstitutionalDOCX(model: InstitutionalModel): Promise<Buffer> {
  const { meta } = model;
  const paras: (Paragraph | Table)[] = [];

  if (meta.organizationName) {
    paras.push(new Paragraph({ text: meta.organizationName, heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER }));
  }
  paras.push(new Paragraph({ text: meta.documentTitle, heading: HeadingLevel.HEADING_2, alignment: AlignmentType.CENTER }));
  for (const ln of metaLines(meta)) {
    paras.push(new Paragraph({
      children: [new TextRun({ text: `${ln.label}: `, bold: true }), new TextRun({ text: ln.value, bold: !!ln.strong })],
      spacing: { after: 40 },
    }));
  }
  if (meta.isDraft) {
    paras.push(new Paragraph({ children: [new TextRun({ text: draftNotice(meta), bold: true, italics: true })], spacing: { before: 120, after: 120 } }));
  }
  for (const n of meta.notices ?? []) {
    paras.push(new Paragraph({ children: [new TextRun({ text: n, bold: true, italics: true })], spacing: { after: 120 } }));
  }
  paras.push(new Paragraph({ text: "", border: { bottom: { color: "1e40af", size: 6, style: BorderStyle.SINGLE, space: 1 } } }));

  // Lista ordenada = numeração NATIVA do Word. Cada lista tem definição própria: começa no seu número e nunca continua a anterior.
  const orderedLists: { reference: string; levels: { level: number; format: (typeof LevelFormat)[keyof typeof LevelFormat]; text: string; start: number; alignment: (typeof AlignmentType)[keyof typeof AlignmentType]; style: { paragraph: { indent: { left: number; hanging: number } } } }[] }[] = [];
  const pushList = (b: Extract<DocBlock, { kind: "list" }>, depth: number): void => {
    const level = Math.min(depth, LIST_MAX_LEVEL);
    const reference = `licigov-lista-${orderedLists.length + 1}`;
    const native = b.ordered && orderedLists.length < DOCX_MAX_NATIVE_LISTS;
    if (native) {
      orderedLists.push({ reference, levels: Array.from({ length: level + 1 }, (_, l) => ({
        level: l, format: LevelFormat.DECIMAL, text: `%${l + 1}.`, start: l === level ? Math.max(b.start ?? 1, 1) : 1, alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: LIST_INDENT_TWIPS * (l + 1), hanging: LIST_INDENT_TWIPS / 2 } } },
      })) });
    }
    b.items.forEach((item, i) => {
      // Item 0: a biblioteca `docx` troca início 0 por 1; o "0." vai como texto no mesmo recuo e a numeração nativa segue do 1.
      const asText = b.ordered && (!native || (b.start === 0 && i === 0));
      const layout = asText ? { indent: { left: LIST_INDENT_TWIPS * (level + 1), hanging: LIST_INDENT_TWIPS / 2 } }
        : b.ordered ? { numbering: { reference, level } } : { bullet: { level } };
      paras.push(new Paragraph({ ...layout, children: runsToDocx(asText ? [{ text: `${(b.start ?? 1) + i}.\t` }, ...item] : item) }));
      for (const c of b.children?.[i] ?? []) {
        if (c.kind === "list") pushList(c, depth + 1);
        else if (c.kind === "paragraph") paras.push(new Paragraph({ indent: { left: LIST_INDENT_TWIPS * (level + 1) }, spacing: { after: 120 }, children: runsToDocx(c.runs) }));
        else pushBlock(c);
      }
    });
  };
  const pushBlock = (b: DocBlock): void => {
    if (b.kind === "hr") { paras.push(new Paragraph({ text: "", border: { bottom: { color: "888888", size: 3, style: BorderStyle.SINGLE, space: 1 } } })); return; }
    if (b.kind === "heading") {
      const level = [HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5][b.level - 1];
      // F3-C/D — tamanho/negrito/"manter com o próximo" vêm do ESTILO do título (styles abaixo); o anexo começa em página nova.
      // Negrito forçado nos runs: `tokensToRuns` grava bold=false explícito, que anularia o negrito do estilo.
      paras.push(new Paragraph({
        heading: level, ...(isAnnexHeading(b) ? { pageBreakBefore: true } : {}),
        children: runsToDocx(b.runs.map((r) => ({ ...r, bold: true })), b.level === 4),
      }));
    } else if (b.kind === "paragraph") {
      paras.push(new Paragraph({ spacing: { after: 120 }, children: runsToDocx(b.runs) }));
    } else if (b.kind === "list") {
      pushList(b, 0);
    } else if (b.kind === "notice") {
      paras.push(new Paragraph({ spacing: { before: 100, after: 100 }, children: [new TextRun({ text: "⚠ ", bold: true }), ...runsToDocx(trimTrailingBreaks(b.runs), true)] }));
    } else if (b.kind === "table") {
      // Qualidade documental F1 — célula de tabela no MESMO corpo do PDF (9 pt) e linha nunca partida entre páginas.
      // F3-A — larguras PROPORCIONAIS ao conteúdo (mesmo cálculo do PDF): antes as colunas eram iguais e a descrição de uma tabela de
      // 8 colunas partia palavras ("HOMOLO/GAÇÃO"). Grade fixa em twips; a fonte só diminui (8/7,5 pt) se as palavras não couberem.
      const plan = planTableColumns(tableGrid(b.header, b.rows), CONTENT_WIDTH_PT, measureHelvetica, TABLE_CELL_PAD_PT);
      const halfPoints = Math.round(plan.fontSize * 2);
      const twips = plan.widths.map((w) => Math.floor(w * 20));
      const cell = (runs: InlineRun[], header: boolean, i: number): TableCell => new TableCell({
        width: { size: twips[i] ?? 0, type: WidthType.DXA },
        children: [new Paragraph({ alignment: docxAlign(b.align?.[i]), children: runsToDocx(header ? runs.map((r) => ({ ...r, bold: true })) : runs, false, halfPoints) })],
      });
      const rows = [new TableRow({ tableHeader: true, cantSplit: true, children: b.header.map((c, i) => cell(c, true, i)) }),
        ...b.rows.map((r) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, false, i)) }))];
      const pad = TABLE_CELL_PAD_PT * 20;
      paras.push(new Table({
        width: { size: twips.reduce((a, w) => a + w, 0), type: WidthType.DXA }, columnWidths: twips, layout: TableLayoutType.FIXED,
        margins: { left: pad, right: pad, top: 40, bottom: 40 }, rows,
      }));
      paras.push(new Paragraph({ text: "", spacing: { after: 120 } }));
    }
  };

  for (let bi = 0; bi < model.blocks.length; bi++) {
    const b = model.blocks[bi];
    if (b.kind === "paragraph" && b.keepWithNext) {
      // F3.1 — encerramento/assinaturas como UM bloco indivisível: tabela de uma célula, SEM bordas, com a linha marcada "não quebrar
      // entre páginas" (cantSplit) — respeitado pelo Word e pelo LibreOffice. A cadeia de "manter com o próximo" sozinha NÃO basta: o
      // LibreOffice a ignora quando só a última linha transborda (reproduzido: "CONTRATADO" isolado). Texto e ordem inalterados.
      const end = closingGroupEnd(model.blocks, bi);
      // Mesmo teto do PDF: grupo maior que meia página segue o fluxo normal (parágrafos comuns).
      if (closingGroupHeightPt(model.blocks, bi) > CLOSING_GROUP_MAX_HEIGHT_PT) {
        for (const g of model.blocks.slice(bi, end)) if (g.kind === "paragraph") paras.push(new Paragraph({ spacing: { after: 120 }, children: runsToDocx(g.runs) }));
        bi = end - 1;
        continue;
      }
      const cellParas = model.blocks.slice(bi, end).map((g) => new Paragraph({ spacing: { after: 120 }, children: runsToDocx(g.kind === "paragraph" ? g.runs : []) }));
      const width = Math.floor(CONTENT_WIDTH_PT * 20);
      paras.push(new Table({
        width: { size: width, type: WidthType.DXA }, columnWidths: [width], layout: TableLayoutType.FIXED, borders: TableBorders.NONE,
        margins: { left: 0, right: 0, top: 0, bottom: 0 },
        rows: [new TableRow({ cantSplit: true, children: [new TableCell({ width: { size: width, type: WidthType.DXA }, children: cellParas })] })],
      }));
      bi = end - 1;
      continue;
    }
    pushBlock(b);
  }

  const institutional = institutionalFooterLine(meta);
  const footer = new Footer({ children: [
    ...(institutional ? [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: institutional, size: 16 })] })] : []),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [
      new TextRun({ text: `${footerText(meta)} · `, size: 16 }),
      new TextRun({ children: ["Página ", PageNumber.CURRENT, " de ", PageNumber.TOTAL_PAGES], size: 16 }),
    ] }),
  ] });
  const doc = new Document({
    styles: DOCX_INSTITUTIONAL_STYLES,
    ...(orderedLists.length ? { numbering: { config: orderedLists } } : {}),
    // F3 — mesma área útil do PDF (A4, margens de 56 pt): a largura das tabelas é calculada uma vez para os dois formatos.
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: PAGE_MARGIN_TWIPS, right: PAGE_MARGIN_TWIPS, bottom: PAGE_MARGIN_TWIPS, left: PAGE_MARGIN_TWIPS } } },
      children: paras, footers: { default: footer } }],
  });
  return Packer.toBuffer(doc);
}

/**
 * F3-D — hierarquia ÚNICA de títulos (pt), igual no DOCX e no PDF: o título de seção/anexo do Edital (nível 2) é sempre maior que os
 * títulos do TR incorporado (níveis 3 e 4). Cabeçalho do arquivo: órgão 14 pt, título do documento 13 pt.
 */
export const HEADING_SIZES_PT: Record<HeadingDepth, number> = { 1: 13, 2: 12, 3: 11.5, 4: 11 };
const PAGE_MARGIN_PT = 56;
const PAGE_MARGIN_TWIPS = PAGE_MARGIN_PT * 20;
/** Largura útil da página A4 (595,28 pt − margens), comum aos dois renderizadores. */
const CONTENT_WIDTH_PT = 595.28 - PAGE_MARGIN_PT * 2;
const TABLE_CELL_PAD_PT = 3;
/** Listas: recuo por nível no DOCX (o mesmo do bullet padrão) e no PDF; o Word tem 9 níveis (0 a 8). */
const LIST_INDENT_TWIPS = 720;
const LIST_INDENT_PT = 18;
const LIST_MAX_LEVEL = 8;
/** A biblioteca `docx` reprocessa o arquivo inteiro por definição de numeração: acima deste teto o número vai como texto (mesmo recuo). */
const DOCX_MAX_NATIVE_LISTS = 300;

/** Estilos canônicos do DOCX institucional: Arial (métrica da Helvetica do PDF), corpo 11 pt, títulos com "manter com o próximo". */
const DOCX_INSTITUTIONAL_STYLES = (() => {
  const heading = (sizePt: number, opts: { italics?: boolean; before: number; after: number }) => ({
    run: { font: "Arial", size: Math.round(sizePt * 2), bold: true, italics: !!opts.italics, color: "000000" },
    // keepNext/keepLines: o título nunca fica isolado no fim da página (fica com o primeiro bloco do conteúdo).
    paragraph: { keepNext: true, keepLines: true, spacing: { before: opts.before, after: opts.after } },
  });
  return {
    default: {
      document: { run: { font: "Arial", size: 22 } },
      heading1: heading(14, { before: 0, after: 60 }),
      heading2: heading(HEADING_SIZES_PT[1], { before: 200, after: 100 }),
      heading3: heading(HEADING_SIZES_PT[2], { before: 200, after: 100 }),
      heading4: heading(HEADING_SIZES_PT[3], { before: 160, after: 80 }),
      heading5: heading(HEADING_SIZES_PT[4], { italics: true, before: 120, after: 60 }),
    },
  };
})();

/** F3-C — título de ANEXO do documento ("## ANEXO II — …"): começa em página nova nos dois formatos. */
export function isAnnexHeading(b: DocBlock): boolean {
  // Numeral romano ou letra única seguido de separador ("—", "–", "-", ":", ".") ou fim: "ANEXO II — …", "ANEXO B: …", "ANEXO III".
  return b.kind === "heading" && b.level <= 2 && /^ANEXO\s+(?:[IVXLCDM]+|[A-Z])(?=\s*(?:[—–:.-]|$))/i.test(b.runs.map((r) => r.text).join("").trim());
}

function docxAlign(a: CellAlign | undefined): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  return a === "right" ? AlignmentType.RIGHT : a === "center" ? AlignmentType.CENTER : undefined;
}

type MeasureText = (text: string, bold: boolean, sizePt: number) => number;
interface GridCell { readonly text: string; readonly bold: boolean }

function tableGrid(header: InlineRun[][], rows: InlineRun[][][]): GridCell[][] {
  const plain = (runs: InlineRun[]): string => runs.map((r) => r.text).join("");
  return [header.map((c) => ({ text: plain(c), bold: true })), ...rows.map((r) => r.map((c) => ({ text: plain(c), bold: c.some((x) => x.bold) })))];
}

/** Fontes candidatas da tabela (pt): 9 é o corpo de tabela da F1; só diminui se as palavras inteiras não couberem nas colunas. */
export const TABLE_FONT_SIZES_PT = [9, 8, 7.5] as const;

/**
 * F3-A — larguras das colunas proporcionais ao conteúdo (layout automático clássico), em pt. PURA (a medição é injetada):
 *  - mínimo de cada coluna = a maior PALAVRA da coluna (nenhuma palavra partida enquanto a soma dos mínimos couber);
 *  - preferido = o maior texto da coluna em uma linha; o espaço livre vai às colunas que mais precisam (ex.: Descrição);
 *  - se nem as palavras couberem na menor fonte, os mínimos são reduzidos proporcionalmente (a palavra quebra, o texto nunca se perde).
 * Uma palavra excepcionalmente longa (hash, URL) tem o mínimo limitado a 40% da largura para não esmagar as demais colunas.
 */
export function planTableColumns(grid: readonly (readonly GridCell[])[], totalWidth: number, measure: MeasureText, pad: number): { widths: number[]; fontSize: number } {
  const cols = Math.max(1, ...grid.map((r) => r.length));
  const extra = pad * 2 + 1.5; // folga para diferenças de arredondamento entre Word/LibreOffice/PDFKit
  let fontSize: number = TABLE_FONT_SIZES_PT[0];
  let min: number[] = [];
  let pref: number[] = [];
  for (const size of TABLE_FONT_SIZES_PT) {
    fontSize = size;
    min = new Array<number>(cols).fill(extra);
    pref = new Array<number>(cols).fill(extra);
    for (const row of grid) {
      row.forEach((c, i) => {
        const words = c.text.split(/\s+/).filter(Boolean);
        const longest = words.reduce((m, w) => Math.max(m, measure(w, c.bold, size)), 0);
        min[i] = Math.max(min[i], Math.min(longest + extra, totalWidth * 0.4));
        pref[i] = Math.max(pref[i], Math.min(measure(words.join(" "), c.bold, size) + extra, totalWidth));
      });
    }
    if (min.reduce((a, b) => a + b, 0) <= totalWidth) break;
  }
  const sumMin = min.reduce((a, b) => a + b, 0);
  const sumPref = pref.reduce((a, b) => a + b, 0);
  let widths: number[];
  if (sumMin >= totalWidth) widths = min.map((m) => (m * totalWidth) / sumMin);
  else if (sumPref <= totalWidth) widths = pref.map((p) => p + ((totalWidth - sumPref) * p) / sumPref);
  else {
    const k = (totalWidth - sumMin) / (sumPref - sumMin);
    widths = min.map((m, i) => m + (pref[i] - m) * k);
  }
  return { widths, fontSize };
}

let measuringDoc: PDFKit.PDFDocument | null = null;
/** Medição com as métricas da Helvetica do PDFKit (o DOCX usa Arial, de métrica compatível). Documento só de medição, nunca emitido. */
function measureHelvetica(text: string, bold: boolean, sizePt: number): number {
  measuringDoc ??= new PDFDocument({ size: "A4" });
  return measuringDoc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(sizePt).widthOfString(text);
}

/** Corpo das células de tabela no DOCX (meios-pontos: 18 = 9 pt, o mesmo do PDF). */
export const DOCX_TABLE_FONT_HALF_POINTS = 18;

function runsToDocx(runs: InlineRun[], forceItalic = false, size?: number): TextRun[] {
  const list = runs.length ? runs : [{ text: "" }];
  return list.map((r) => new TextRun({ ...(r.br ? { break: 1 } : { text: r.text }), bold: r.bold, italics: forceItalic || r.italic, ...(size ? { size } : {}) }));
}

/** Renderiza o modelo institucional para PDF. */
export async function renderInstitutionalPDF(model: InstitutionalModel): Promise<Buffer> {
  const { meta } = model;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 56, size: "A4", bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const pageWidth = doc.page.width - 112;
    const renderNotices = [...(meta.notices ?? [])];

    // ADMIN-UX-03 — imagem inspecionada de forma SÍNCRONA antes do PDFKit (a decodificação assíncrona do png-js lançaria
    // fora deste try e derrubaria o processo). Inválida ⇒ arquivo sem logotipo e aviso explícito.
    const logoCheck = meta.logo ? inspectLogoImage(meta.logo) : null;
    if (logoCheck && !logoCheck.ok) {
      renderNotices.unshift(`Logotipo cadastrado não pôde ser usado (${logoCheck.reason}) — arquivo gerado sem logotipo.`);
    }
    if (meta.logo && logoCheck?.ok) {
      const box: [number, number] = [180, 60];
      const top = doc.y;
      try {
        doc.image(meta.logo, 56 + (pageWidth - box[0]) / 2, top, { fit: box, align: "center", valign: "center" });
        doc.y = top + box[1] + 8;
      } catch {
        doc.y = top;
        renderNotices.unshift("Logotipo cadastrado não pôde ser desenhado (formato de imagem incompatível) — arquivo gerado sem logotipo.");
      }
    }
    if (meta.organizationName) doc.fontSize(14).font("Helvetica-Bold").text(meta.organizationName, { align: "center" });
    doc.fontSize(13).font("Helvetica-Bold").text(meta.documentTitle, { align: "center" }).moveDown(0.4);
    for (const ln of metaLines(meta)) {
      doc.fontSize(10).font("Helvetica-Bold").text(`${ln.label}: `, { continued: true })
        .font(ln.strong ? "Helvetica-Bold" : "Helvetica").text(ln.value);
    }
    if (meta.isDraft) {
      doc.moveDown(0.3).fontSize(10).font("Helvetica-BoldOblique").fillColor("#b91c1c").text(draftNotice(meta)).fillColor("black");
    }
    for (const n of renderNotices) {
      doc.moveDown(0.3).fontSize(10).font("Helvetica-BoldOblique").fillColor("#92400e").text(n).fillColor("black");
    }
    doc.moveDown(0.4).moveTo(56, doc.y).lineTo(56 + pageWidth, doc.y).strokeColor("#1e40af").lineWidth(1.5).stroke().strokeColor("black").lineWidth(1).moveDown(0.6);

    renderBlocksPDF(doc, model.blocks, pageWidth);
    // Pós-M8 — rodapé em todas as páginas (páginas bufferizadas), escrito na margem inferior com a margem zerada só durante a escrita
    // (nunca dispara página nova).
    const range = doc.bufferedPageRange();
    const label = footerText(meta);
    const institutional = institutionalFooterLine(meta);
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      // Duas caixas de UMA linha (height + ellipsis): o texto nunca quebra/transborda (com `width`, o PDFKit quebraria linhas e,
      // com páginas bufferizadas, criaria página nova); o número de página fica numa caixa própria e nunca é cortado.
      const y = doc.page.height - 36;
      // PROMPT 11 / DOC-001 — rodapé institucional do órgão (uma linha, acima da identificação/paginação; nunca quebra).
      if (institutional) {
        doc.fontSize(8).font("Helvetica").fillColor("#555555")
          .text(institutional, 56, y - 11, { width: pageWidth, height: 10, ellipsis: true, lineBreak: false, align: "center" });
      }
      doc.fontSize(8).font("Helvetica").fillColor("#555555")
        .text(label, 56, y, { width: pageWidth - 90, height: 10, ellipsis: true, lineBreak: false })
        .text(`Página ${i - range.start + 1} de ${range.count}`, 56 + pageWidth - 85, y, { width: 85, height: 10, align: "right", lineBreak: false });
      doc.page.margins.bottom = bottom;
    }
    doc.fillColor("black");
    doc.end();
  });
}

/** Desenha os blocos do modelo — o MESMO laço para o PDF institucional e para o PDF simples (`convertToPDF`). */
function renderBlocksPDF(doc: PDFKit.PDFDocument, blocks: readonly DocBlock[], pageWidth: number): void {
  blocks.forEach((b, bi) => {
    // F3.1 — início de um grupo de encerramento/assinaturas: reserva a altura MEDIDA do grupo inteiro (o grupo vai para a página
    // seguinte se não couber; nunca é partido). Grupo maior que meia página não é reservado (sem vazio grande).
    if (b.kind === "paragraph" && b.keepWithNext && !(bi > 0 && isKeptParagraph(blocks[bi - 1]))) {
      const h = closingGroupHeightPt(blocks, bi);
      if (h <= CLOSING_GROUP_MAX_HEIGHT_PT) ensureSpacePDF(doc, h);
    }
    if (b.kind === "hr") { doc.moveDown(0.4).moveTo(56, doc.y).lineTo(56 + pageWidth, doc.y).strokeColor("#888").lineWidth(0.5).stroke().strokeColor("black").lineWidth(1).moveDown(0.4); return; }
    if (b.kind === "heading") {
      const size = HEADING_SIZES_PT[b.level];
      // F3-C — anexo em página nova (sem página em branco se já estiver no topo); demais títulos nunca isolados no fim da página.
      if (isAnnexHeading(b)) { if (doc.y > doc.page.margins.top + 1) doc.addPage(); }
      else {
        doc.moveDown(0.3);
        // F3.1 (auditoria P1) — título seguido de um grupo de encerramento: reserva título + grupo inteiro (senão o grupo mudava de
        // página sozinho e o título ficava órfão no pé da página — ex.: "34. DOS ANEXOS", "Assinatura" do Parecer).
        const next = blocks[bi + 1];
        const groupH = next && next.kind === "paragraph" && next.keepWithNext ? closingGroupHeightPt(blocks, bi + 1) : 0;
        const headingH = doc.fontSize(size).font(pdfFont(true, b.level === 4)).heightOfString(b.runs.map((r) => r.text).join("") || " ", { width: pageWidth }) + 3;
        ensureSpacePDF(doc, groupH > 0 && groupH <= CLOSING_GROUP_MAX_HEIGHT_PT ? headingH + groupH : size * 1.4 + 11 * 1.2 * 3);
      }
      writeRunsPDF(doc, b.runs, size, true, { paragraphGap: 3 }, b.level === 4);
    }
    else if (b.kind === "paragraph") { writeRunsPDF(doc, b.runs, 11, false, { align: "justify", paragraphGap: 6 }); }
    else if (b.kind === "list") { writeListPDF(doc, b, 0, pageWidth); doc.moveDown(0.2); }
    else if (b.kind === "notice") { writeNoticePDF(doc, b.runs, pageWidth); }
    else if (b.kind === "table") { writeTablePDF(doc, b.header, b.rows, pageWidth, b.align); }
  });
}

/** Lista com número/bullet legível; sublistas e parágrafos do item saem recuados sob ele. */
function writeListPDF(doc: PDFKit.PDFDocument, b: Extract<DocBlock, { kind: "list" }>, depth: number, pageWidth: number): void {
  const left = PAGE_MARGIN_PT + LIST_INDENT_PT * Math.min(depth, LIST_MAX_LEVEL);
  b.items.forEach((item, i) => {
    doc.x = left;
    writeRunsPDF(doc, [{ text: listMarker(b, i) }, ...item], 11, false, { paragraphGap: 3 });
    for (const c of b.children?.[i] ?? []) {
      if (c.kind === "list") writeListPDF(doc, c, depth + 1, pageWidth);
      else if (c.kind === "paragraph") { doc.x = left + LIST_INDENT_PT; writeRunsPDF(doc, c.runs, 11, false, { paragraphGap: 3 }); }
      else { doc.x = PAGE_MARGIN_PT; renderBlocksPDF(doc, [c], pageWidth); }
    }
  });
  doc.x = PAGE_MARGIN_PT;
}

/** Fim (exclusivo) do grupo de encerramento que começa em `start`: os parágrafos `keepWithNext` + o parágrafo que os encerra. */
function closingGroupEnd(blocks: readonly DocBlock[], start: number): number {
  let j = start;
  while (j < blocks.length) {
    const g = blocks[j];
    if (g.kind !== "paragraph") return j;
    j++;
    if (!g.keepWithNext) return j;
  }
  return j;
}

function isKeptParagraph(b: DocBlock | undefined): boolean {
  return !!b && b.kind === "paragraph" && !!b.keepWithNext;
}

/** Teto do grupo de encerramento mantido junto (meia altura útil da página): acima disso, fluxo normal (sem vazio grande). */
const CLOSING_GROUP_MAX_HEIGHT_PT = (841.89 - PAGE_MARGIN_PT * 2) / 2;

/**
 * Altura (pt) do grupo de encerramento que começa em `start`, medida com a métrica da Helvetica (o DOCX usa Arial, de métrica
 * compatível): corpo 11 pt na largura útil + 6 pt entre parágrafos. A MESMA medida decide PDF e DOCX (paginação equivalente).
 */
function closingGroupHeightPt(blocks: readonly DocBlock[], start: number): number {
  const group = blocks.slice(start, closingGroupEnd(blocks, start));
  measuringDoc ??= new PDFDocument({ size: "A4" });
  const m = measuringDoc;
  const heights = group.map((g) => {
    if (g.kind !== "paragraph") return 0;
    // A altura da linha no PDFKit é a da fonte do ÚLTIMO trecho (o rótulo em negrito de "Responsável: …" não a altera).
    m.fontSize(11).font(g.runs.at(-1)?.bold ? "Helvetica-Bold" : "Helvetica");
    return m.heightOfString(g.runs.map((r) => r.text).join("") || " ", { width: CONTENT_WIDTH_PT, align: "justify" });
  });
  return heights.reduce((a, b) => a + b, 0) + 6 * Math.max(heights.length - 1, 0);
}

/** Página nova quando o espaço restante não comporta `needed` pt (título + início do conteúdo, início de aviso). */
function ensureSpacePDF(doc: PDFKit.PDFDocument, needed: number): void {
  if (doc.y + needed > doc.page.height - doc.page.margins.bottom && doc.y > doc.page.margins.top + 1) doc.addPage();
}

/**
 * Tabela em grade (quebra de página por linha; cabeçalho repetido na página seguinte). Apresentação apenas.
 * F3-A — larguras proporcionais ao conteúdo (`planTableColumns`, o mesmo cálculo do DOCX) e alinhamento declarado na tabela.
 */
function writeTablePDF(doc: PDFKit.PDFDocument, header: InlineRun[][], rows: InlineRun[][][], pageWidth: number, align?: CellAlign[]): void {
  const pad = TABLE_CELL_PAD_PT;
  const grid = tableGrid(header, rows);
  const { widths, fontSize } = planTableColumns(grid, pageWidth, measureHelvetica, pad);
  const xs = widths.map((_, i) => 56 + widths.slice(0, i).reduce((a, w) => a + w, 0));
  const rowHeight = (cells: readonly GridCell[], bold: boolean): number => {
    doc.fontSize(fontSize).font(bold ? "Helvetica-Bold" : "Helvetica");
    const heights = cells.map((c, i) => doc.heightOfString(c.text, { width: (widths[i] ?? 0) - pad * 2 }));
    return Math.max(...heights, 10) + pad * 2;
  };
  const bottom = (): number => doc.page.height - doc.page.margins.bottom;
  const headerH = rowHeight(grid[0], true);
  const drawRow = (cells: readonly GridCell[], bold: boolean, repeatHeader: boolean): void => {
    const h = rowHeight(cells, bold);
    if (doc.y + h > bottom() && doc.y > doc.page.margins.top + 1) {
      doc.addPage();
      // Cabeçalho repetido só quando ele e a linha cabem juntos (uma linha quase do tamanho da página não é empurrada para fora).
      if (repeatHeader && doc.y + headerH + h <= bottom()) drawRow(grid[0], true, false);
    }
    const y = doc.y;
    cells.forEach((c, i) => {
      const w = widths[i] ?? 0;
      doc.rect(xs[i] ?? 56, y, w, h).strokeColor("#888").lineWidth(0.5).stroke().strokeColor("black");
      doc.fontSize(fontSize).font(bold ? "Helvetica-Bold" : "Helvetica")
        .text(c.text, (xs[i] ?? 56) + pad, y + pad, { width: w - pad * 2, align: align?.[i] === "right" ? "right" : align?.[i] === "center" ? "center" : "left" });
    });
    doc.x = 56;
    doc.y = y + h;
  };
  doc.moveDown(0.3);
  // Cabeçalho nunca órfão no fim da página: começa onde couberem o cabeçalho e a 1ª linha.
  ensureSpacePDF(doc, headerH + (grid.length > 1 ? rowHeight(grid[1], false) : 0));
  drawRow(grid[0], true, false);
  for (const r of grid.slice(1)) drawRow(r, false, true);
  doc.moveDown(0.5);
}

/**
 * F3-B — aviso (blockquote). O "⚠" (U+26A0) não existe na Helvetica do PDF (codificação WinAnsi): saía um glifo errado, desenhado
 * POR CIMA da primeira letra ("⚠Tabela"). Agora o símbolo é um triângulo VETORIAL (sem fonte nova nem imagem) e o texto vem recuado,
 * numa caixa própria, com a ordem e as quebras internas preservadas. A quebra final do bloco vira espaçamento controlado (nunca um
 * segmento `continued` pendente: o bloco seguinte sempre começa abaixo do aviso). O DOCX mantém o "⚠" (fontes do Word o têm).
 */
function writeNoticePDF(doc: PDFKit.PDFDocument, runs: InlineRun[], pageWidth: number): void {
  const icon = 16;
  const body = trimTrailingBreaks(runs);
  doc.moveDown(0.2).fontSize(10);
  ensureSpacePDF(doc, 10 * 1.2 * 2 + 4);
  const x = 56;
  const y = doc.y;
  drawWarningIcon(doc, x + 1, y + 0.5);
  doc.fillColor("#1e3a8a");
  writeRunsPDF(doc, body, 10, false, { width: pageWidth - icon, paragraphGap: 4 }, true, { x: x + icon, y });
  doc.fillColor("black");
  doc.x = 56;
  doc.moveDown(0.2);
}

/** Triângulo de alerta vetorial (âmbar) com "!" — não depende de glifo da fonte. */
function drawWarningIcon(doc: PDFKit.PDFDocument, x: number, y: number): void {
  doc.save();
  doc.polygon([x + 5.5, y], [x + 11, y + 9.6], [x, y + 9.6]).fill("#b45309");
  doc.rect(x + 4.85, y + 3.2, 1.3, 3.6).fill("#ffffff");
  doc.rect(x + 4.85, y + 7.5, 1.3, 1.2).fill("#ffffff");
  doc.restore();
  doc.fillColor("black");
}

/** Remove a(s) quebra(s) de linha/espaços FINAIS do aviso (as internas, entre parágrafos do aviso, ficam). */
export function trimTrailingBreaks(runs: readonly InlineRun[]): InlineRun[] {
  const out = runs.map((r) => ({ ...r }));
  while (out.length && /^\s*$/.test(out[out.length - 1].text)) out.pop();
  if (out.length) out[out.length - 1] = { ...out[out.length - 1], text: out[out.length - 1].text.replace(/\s+$/, "") };
  return out.length ? out : [{ text: "" }];
}

function pdfFont(bold: boolean, italic: boolean): string {
  if (bold && italic) return "Helvetica-BoldOblique";
  if (bold) return "Helvetica-Bold";
  if (italic) return "Helvetica-Oblique";
  return "Helvetica";
}

/**
 * Qualidade documental F1 — no PDFKit, um segmento `continued` com justificação DESCARTA o espaço inicial do segmento seguinte
 * (ex.: "**licitar e contratar** no âmbito" saía "contratarno âmbito"). O espaço em branco inicial de cada segmento passa para o FIM
 * do segmento anterior (mesmo texto, mesma ordem; só a fronteira do espaço muda). Pura; não afeta o DOCX nem o conteúdo emitido.
 */
export function pdfRunSpacing(runs: readonly InlineRun[]): InlineRun[] {
  const out: InlineRun[] = runs.map((r) => ({ ...r }));
  for (let i = 1; i < out.length; i++) {
    // Só espaço/tab: quebras de linha ("\n" que encerra avisos e citações) ficam onde estão.
    const lead = /^[ \t]+/.exec(out[i].text)?.[0];
    if (!lead) continue;
    out[i - 1] = { ...out[i - 1], text: out[i - 1].text + lead };
    out[i] = { ...out[i], text: out[i].text.slice(lead.length) };
  }
  // Segmento que ficou vazio não é desenhado (no PDFKit um "" `continued` não avança e distorce o espaçamento).
  const kept = out.filter((r) => r.text.length > 0);
  return kept.length ? kept : [{ text: "" }];
}

/**
 * DOC-EXPORT-FIDELITY-01 — no PDFKit, "\n" dentro de uma sequência `continued` perde a quebra ("administrativa.\n" + "**Detalhar**" saía
 * "administrativa.Detalhar") ou desloca o resto da linha por cima do texto (visto em avisos). Cada linha vira uma sequência própria.
 */
export function splitRunLines(runs: readonly InlineRun[]): InlineRun[][] {
  const lines: InlineRun[][] = [[]];
  for (const r of runs) {
    r.text.split("\n").forEach((text, i) => {
      if (i > 0) lines.push([]);
      if (text) lines[lines.length - 1].push({ ...r, text });
    });
  }
  // A quebra que ENCERRA o trecho não gera linha vazia.
  while (lines.length > 1 && !lines[lines.length - 1].length) lines.pop();
  return lines;
}

function writeRunsPDF(doc: PDFKit.PDFDocument, runs: InlineRun[], size: number, headingBold: boolean, opts: any = {}, forceItalic = false,
  at?: { x: number; y: number }): void {
  splitRunLines(runs).forEach((line, li) => {
    // Linha em branco no meio do trecho: "\n" sozinho avança uma linha (um texto vazio não avançaria).
    const list = line.length ? pdfRunSpacing(line) : [{ text: "\n" } as InlineRun];
    list.forEach((r, i) => {
      const last = i === list.length - 1;
      doc.fontSize(size).font(pdfFont(r.bold || headingBold, (r.italic || forceItalic) as boolean));
      // `at` posiciona só o 1º segmento (caixa do aviso); os seguintes continuam na mesma caixa.
      if (li === 0 && i === 0 && at) doc.text(r.text, at.x, at.y, { continued: !last, ...opts });
      else doc.text(r.text, { continued: !last, ...opts });
    });
  });
}
