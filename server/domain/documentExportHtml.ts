/**
 * DOC-EXPORT-FIDELITY-01 — o que a exportação DOCX/PDF faz com HTML escrito no texto de um documento.
 *
 * NÃO é um parser de HTML: o conversor recebe do `marked` cada tag já isolada e pergunta aqui como apresentá-la. Nada é executado nem
 * vira DOM/campo ativo — a saída é sempre texto com negrito/itálico/quebra. Regras:
 *  - formatação conhecida (negrito, itálico, quebra, parágrafos, listas, células) vira a apresentação equivalente;
 *  - tag conhecida sem equivalente (ex.: `<span>`, `<u>`) sai, o texto dela fica;
 *  - comentário, script e mídia não têm texto legível: são omitidos e o conversor AVISA no arquivo (marcador interno `licigov:`, não);
 *  - qualquer outra coisa entre "<" e ">" fica LITERAL: pode ser conteúdo ("<nome do servidor>", "<data>") ou formatação cujo sentido
 *    se perderia sem a marca (`<sup>`, `<sub>`, `<s>`/`<del>`).
 */
export type HtmlTagRule = {
  /** Tag SEM atributos que só vale como formatação se tiver o par correspondente ("alínea <a>" é texto; "<a>x</a>" é tag). */
  needsPair?: boolean;
} & (
  | { kind: "literal" | "transparent" | "break" }
  | { kind: "bold" | "italic" | "cell"; closing: boolean }
  | { kind: "block"; name: string; closing: boolean; heading: boolean; start?: number }
  | { kind: "omit"; name: string; void: boolean; internal?: boolean; alt?: string }
);

/** Elementos que o HTML permite sem fechamento (e não se confundem com palavra do texto). */
const UNPAIRED = new Set(["br", "hr", "wbr"]);
const BOLD = new Set(["b", "strong"]);
const ITALIC = new Set(["i", "em", "cite"]);
const TRANSPARENT = new Set(["a", "abbr", "bdi", "big", "code", "colgroup", "font", "ins", "kbd", "label", "mark", "samp", "small", "span", "tt", "u", "wbr"]);
const BLOCK = new Set(["address", "article", "aside", "blockquote", "body", "caption", "center", "dd", "details", "div", "dl", "dt", "fieldset", "figcaption",
  "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "html", "legend", "li", "main", "nav", "ol", "p", "pre", "section", "summary",
  "table", "tbody", "tfoot", "thead", "tr", "ul"]);
/** Elementos cujo interior não é texto do documento. */
const OMIT = new Set(["audio", "canvas", "iframe", "math", "object", "script", "style", "svg", "template", "video"]);
const OMIT_VOID = new Set(["area", "base", "col", "embed", "img", "input", "link", "meta", "param", "source", "track"]);

/** Só atributos `nome="valor"`: "<a contratar>" ou "<p do edital>" são texto, não tags. */
const REAL_ATTRIBUTES = /^(?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))*\s*\/?>$/;

export function classifyHtmlTag(raw: string): HtmlTagRule {
  if (raw.startsWith("<!--")) return { kind: "omit", name: "", void: true, internal: /^<!--\s*licigov:/.test(raw) };
  if (raw.startsWith("<!") || raw.startsWith("<?")) return { kind: "omit", name: "", void: true };
  const m = /^<(\/?)([a-z][a-z0-9-]*)([\s\S]*)$/i.exec(raw);
  if (!m) return { kind: "literal" };
  const closing = m[1] === "/";
  const name = m[2].toLowerCase();
  const rest = m[3];
  if (!closing && OMIT.has(name)) return { kind: "omit", name, void: false };
  if (!REAL_ATTRIBUTES.test(rest)) return { kind: "literal" };
  const bare = /^\s*\/?>$/.test(rest);
  // "<meta>", "<base>", "<link>" sem atributo não carregam nada: são palavras do texto.
  if (OMIT_VOID.has(name) && bare) return { kind: "literal" };
  const pair = bare && !UNPAIRED.has(name) ? { needsPair: true } : {};
  if (!closing && OMIT_VOID.has(name)) {
    const alt = name === "img" ? /\salt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(rest) : null;
    return { kind: "omit", name, void: true, ...(alt ? { alt: decodeSafeEntities(alt[1] ?? alt[2] ?? "") } : {}) };
  }
  if (BOLD.has(name)) return { kind: "bold", closing, ...pair };
  if (ITALIC.has(name)) return { kind: "italic", closing, ...pair };
  if (name === "br") return { kind: "break" };
  if (name === "td" || name === "th") return { kind: "cell", closing, ...pair };
  if (BLOCK.has(name)) {
    const start = name === "ol" ? /\sstart\s*=\s*["']?(\d{1,9})\b/i.exec(rest)?.[1] : undefined;
    return { kind: "block", name, closing, heading: /^h[1-6]$/.test(name), ...(start ? { start: Number(start) } : {}), ...pair };
  }
  return TRANSPARENT.has(name) ? { kind: "transparent", ...pair } : { kind: "literal" };
}

/** Nomes das entidades de U+00A0 a U+00FF, em ordem. */
const LATIN1 = ("nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo "
  + "frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc "
  + "Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute "
  + "icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml").split(" ");
const NAMED = new Map<string, string>([
  ["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"], ["ndash", "–"], ["mdash", "—"], ["lsquo", "‘"], ["rsquo", "’"],
  ["ldquo", "“"], ["rdquo", "”"], ["bull", "•"], ["hellip", "…"], ["euro", "€"], ["trade", "™"],
  ...LATIN1.map((n, i): [string, string] => [n, String.fromCharCode(0xa0 + i)]),
  ["shy", ""],
]);
/** Caracteres fora do Latin-1 que a fonte padrão do PDF (WinAnsi) também desenha. */
const WINANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";

/**
 * Decodifica entidades HTML (`&amp;`, `&ccedil;`, `&#186;`) UMA vez, como a tela já faz. Só para caracteres que os DOIS formatos
 * desenham: entidade desconhecida, de controle ou sem glifo no PDF permanece como está escrita (nunca vira caractere errado).
 * O hífen opcional (`&shy;`) é invisível no texto e sairia desenhado no PDF: é retirado.
 */
export function decodeSafeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,15}));/g, (whole, dec?: string, hex?: string, name?: string) => {
    if (name) return NAMED.get(name) ?? whole;
    const code = dec ? parseInt(dec, 10) : parseInt(hex ?? "", 16);
    if (code === 0xad) return "";
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) return String.fromCharCode(code);
    const ch = code > 0xff && code <= 0xffff ? String.fromCharCode(code) : "";
    return ch && WINANSI_EXTRA.includes(ch) ? ch : whole;
  });
}
