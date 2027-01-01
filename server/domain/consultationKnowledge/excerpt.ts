/**
 * TIRA-DUVIDAS-KNOWLEDGE-CLOSURE-02 — recorte de um artigo do acervo (puro, determinístico).
 *
 * Artigo longo era enviado pelos primeiros 700 caracteres: o inciso que respondia ficava de fora. Aqui o artigo é lido em caput,
 * incisos, alíneas e parágrafos; só saem os pedidos, na redação em vigor na data. Notas remissivas ("Vide Decreto…") são omitidas.
 */
export const EXCERPT_MAX_CHARS = 700;
const CUT = " […]";

export interface ArticleUnit { readonly path: string; readonly text: string; readonly order: number }

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
/** Redação com data própria de início: "Produção de efeitos a partir de 1º de janeiro de 2027". */
function effectsFrom(text: string): string | null {
  const m = /Produção de efeitos a partir de (\d{1,2})[ºo°]? de ([a-zç]+) de (\d{4})/i.exec(text);
  const month = m ? MONTHS.indexOf(m[2]!.toLowerCase()) + 1 : 0;
  return m && month > 0 ? `${m[3]}-${String(month).padStart(2, "0")}-${m[1]!.padStart(2, "0")}` : null;
}
const stripNotes = (t: string): string => t
  .replace(/\s*\(Vide Lei nº 14\.133, de 2021(?=\s|$)/g, "") // nota sem fechamento no texto da LC nº 123
  .replace(/\s*\(Vide [^()]*(?:\([^()]*\)[^()]*)*\)/g, "").replace(/\s*\((?:Vigência|Regulamento|Promulgação partes vetadas|Produção de efeitos?)\)/g, "")
  .replace(/(?<=[;.:)])(?:\s+(?:Vigência|Regulamento|Produção de efeito))+(?=\s|$)/g, "").replace(/[^\S\n]+/g, " ").trim();

/** Divide o artigo; quando há mais de uma redação do mesmo dispositivo, fica a última que já produz efeitos em `asOf` (AAAA-MM-DD). */
export function splitArticle(text: string, asOf: string): ArticleUnit[] {
  const raw: { path: string; text: string }[] = [];
  let par = ""; let inc = "";
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    let m: RegExpExecArray | null;
    if ((m = /^§\s*(\d+)\s*[ºo°]?(-[A-Z])?/.exec(line))) { par = `§ ${m[1]}${Number(m[1]) < 10 ? "º" : ""}${m[2] ?? ""}`; inc = ""; raw.push({ path: par, text: line }); }
    else if (/^Parágrafo único/i.test(line)) { par = "parágrafo único"; inc = ""; raw.push({ path: par, text: line }); }
    else if ((m = /^([IVXLCDM]+(?:-[A-Z])?)\s*[-–—]/.exec(line))) { inc = m[1]!; raw.push({ path: [par, inc].filter(Boolean).join("."), text: line }); }
    else if ((m = /^([a-z])\)/.exec(line))) raw.push({ path: [par, inc, m[1]].filter(Boolean).join("."), text: line });
    else if (raw.length === 0) raw.push({ path: "caput", text: line });
    else raw[raw.length - 1]!.text += `\n${line}`;
  }
  const current = new Map<string, ArticleUnit>();
  raw.forEach((u, order) => {
    const from = effectsFrom(u.text);
    if (/Vigência encerrada/i.test(u.text) || (from && from > asOf)) return;
    current.set(u.path, { path: u.path, text: stripNotes(u.text), order });
  });
  return [...current.values()].sort((a, b) => a.order - b.order);
}

const fold = (s: string): string => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export interface Excerpt { readonly text: string; readonly paths: readonly string[] }
export interface ArticleExcerpts {
  readonly chunks: readonly Excerpt[];
  /** Algum dispositivo pedido não coube: a resposta não pode levar o selo de maior confiança. */
  readonly incomplete: boolean;
}
export const MAX_CHUNKS = 4;

/** Dispositivo que só introduz uma lista, mesmo com nota de redação depois dos dois-pontos. */
const INTRODUCES_LIST = /:(?:\s*\([^)]*\))*$/;

/**
 * Trechos com os dispositivos pedidos ou, sem pedido, com os que mais casam com os termos da pergunta.
 * - Dispositivo que termina em ":" leva junto a lista que ele introduz; filho leva o dispositivo que o introduz.
 * - O que não cabe em um trecho segue no próximo: ressalva no fim do inciso nunca some.
 * - "[…]" marca todo salto, também no fim.
 */
export function articleExcerpts(articleText: string, opts: { asOf: string; parts?: readonly string[]; terms?: readonly string[]; maxChars?: number; maxChunks?: number; whole?: boolean }): ArticleExcerpts {
  const max = opts.maxChars ?? EXCERPT_MAX_CHARS;
  const maxChunks = opts.maxChunks ?? MAX_CHUNKS;
  const units = splitArticle(articleText, opts.asOf);
  const byPath = new Map(units.map((u) => [u.path, u]));
  const ancestors = (u: ArticleUnit): ArticleUnit[] => u.path.split(".").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join(".")).flatMap((p) => byPath.get(p) ?? []);
  const children = (u: ArticleUnit): ArticleUnit[] => u.path === "caput" ? units.filter((x) => /^[IVXLCDM]+(?:-[A-Z])?(?:\.|$)/.test(x.path) || /^[a-z]$/.test(x.path)) : units.filter((x) => x.path.startsWith(`${u.path}.`));
  const size = (us: Iterable<ArticleUnit>): number => [...us].reduce((n, u) => n + u.text.length + 7, 0);
  const picked = new Set<ArticleUnit>();
  const budget = opts.whole ? max * (maxChunks - 1) : max;
  if (opts.parts?.length) {
    const wanted = opts.parts.flatMap((p) => byPath.get(p) ?? []);
    for (const u of wanted) { ancestors(u).forEach((x) => picked.add(x)); picked.add(u); }
    // O caput só puxa a lista inteira quando nada mais do artigo foi pedido ("art. 75, § 1º" não traz os incisos do caput).
    for (const u of wanted) if (INTRODUCES_LIST.test(u.text) && !(u.path === "caput" && wanted.length > 1) && !children(u).some((c) => picked.has(c))) children(u).forEach((c) => picked.add(c));
  } else if (units.map((u) => u.text).join("\n").length <= budget) {
    units.forEach((u) => picked.add(u));
  } else {
    // Sem dispositivo indicado: caput e os que mais casam, até encher um trecho. O que fica de fora aparece como "[…]".
    const terms = [...new Set((opts.terms ?? []).map(fold))];
    const score = (u: ArticleUnit): number => { const t = fold(u.text); return terms.reduce((n, x) => n + (t.includes(x) ? 1 : 0), 0); };
    const rest = units.filter((u) => u.path !== "caput").map((u) => ({ u, s: score(u) })).sort((a, b) => b.s - a.s || a.u.order - b.u.order);
    const caput = byPath.get("caput");
    if (caput) picked.add(caput);
    for (const { u, s } of rest) {
      if (s === 0 && rest[0]!.s > 0) break;
      const next = new Set([...picked, ...ancestors(u), u, ...(INTRODUCES_LIST.test(u.text) ? children(u) : [])]);
      if (size(next) <= budget) next.forEach((x) => picked.add(x));
    }
    if (picked.size === 0 && units[0]) picked.add(units[0]);
  }

  // "ressalvada a hipótese prevista no § 2º deste artigo": a exceção vem junto, senão a resposta sai invertida.
  for (const u of picked) for (const m of u.text.matchAll(/(?:ressalvad|excet|salvo|observad|hipótese)[^.;§]{0,60}§§?\s*(\d+)[ºo°]?(?:\s*(?:e|a|,)\s*(?:§\s*)?(\d+)[ºo°]?)?[^§.;]{0,25}deste artigo/g)) for (const n of [m[1], m[2]]) {
    const ref = n && byPath.get(`§ ${n}${Number(n) < 10 ? "º" : ""}`);
    if (ref) { picked.add(ref); if (INTRODUCES_LIST.test(ref.text)) children(ref).forEach((c) => picked.add(c)); }
  }

  const chunks: { text: string; paths: string[] }[] = [];
  let open = { text: "", paths: [] as string[] };
  const flush = (): void => { if (open.text) chunks.push(open); open = { text: "", paths: [] }; };
  let last = -1;
  const list = units.filter((u) => picked.has(u));
  for (const u of list) {
    const at = units.indexOf(u);
    const gap = last >= 0 && at !== last + 1;
    last = at;
    const room = (): number => max - open.text.length - (open.text ? 7 : 0) - CUT.length;
    if (u.text.length > room() && open.text) { if (gap) open.text += "\n[…]"; flush(); }
    let rest = u.text;
    while (rest.length > room() && rest.length > max - CUT.length - 6) { // dispositivo maior que um trecho: continua no próximo
      const head = rest.slice(0, max - CUT.length * 2 - 2).replace(/\s+\S*$/, "");
      open = { text: `${rest === u.text ? "" : "[…] "}${head}${CUT}`, paths: [u.path] };
      rest = rest.slice(head.length).trimStart();
      flush();
    }
    const body = rest === u.text ? rest : `[…] ${rest}`;
    open.text += open.text ? `${gap ? "\n[…]\n" : "\n"}${body}` : body;
    open.paths.push(u.path);
  }
  if (open.text && last < units.length - 1) open.text += open.text.length + 4 <= max ? "\n[…]" : "";
  flush();
  return { chunks: chunks.slice(0, maxChunks), incomplete: chunks.length > maxChunks || (opts.whole === true && picked.size < units.length) };
}

/** "Art. 75º" + [caput, VIII] ⇒ "Art. 75º, caput, VIII" (alíneas junto do inciso). */
export function excerptIdentifier(title: string, paths: readonly string[]): string {
  return paths.length === 0 ? title : `${title}, ${paths.map((p) => p.replace(/\./g, ", ")).filter((p, i, a) => !a.some((o, j) => j > i && o.startsWith(`${p}, `))).join("; ")}`;
}
