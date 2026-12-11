/**
 * DOC-UX-01 — LEITURA DOCUMENTAL de uma revisão de Modelo Institucional (conceito A: o conteúdo DA REVISÃO).
 *
 * Distinto de: (B) prévia de composição aplicada a um contexto (`previewDossierService`/composer em modo PREVIEW),
 * (C) documento elaborado no processo e (D) documento oficial emitido. Aqui NADA é composto: não há valores, nenhuma
 * condição é avaliada, nenhuma alternativa é escolhida e nenhuma IA é chamada. A função projeta o AST REGISTRADO (v1 ou
 * v2, mesmo contrato do motor documental compartilhado) numa estrutura de apresentação para leitura humana:
 *  - texto fixo exatamente como está na revisão (sem resumo, sem reescrita);
 *  - campos variáveis como marcadores legíveis (`[Prazo de entrega]`), preservando o nome técnico;
 *  - condições e alternativas EXPLICADAS em linguagem natural a partir da DSL fechada (sem decidir nada);
 *  - pendências informativas com o texto governado que a composição usaria na ausência do dado;
 *  - slots de IA como "conteúdo a elaborar no processo", sempre revisado por pessoa.
 * Genérico para qualquer tipo documental (DFD, ETP, TR, Edital, Contrato…): só depende do AST e do catálogo.
 * Puro e determinístico (sem I/O, sem relógio). Nó desconhecido ⇒ bloco `unknown` visível (nunca some em silêncio).
 */
import { CONTENT_PENDING_VARIABLES } from "./contentPending";
import { presentationOf } from "./editalPresentation";
import { findAnyVariable, type AnyTemplateAST, type AnyVariableCatalog } from "./astVersions";

export const READING_VIEW_VERSION = "tpl-reading/1" as const;

/** Campo variável (marcador legível). */
export interface ReadingField {
  readonly name: string;
  readonly label: string;
  /** Origem declarada no catálogo (ex.: "TR", "Processo", "Política") — orientação, não autoridade. */
  readonly origin: string | null;
  readonly required: boolean;
  /** Obrigatória só sob condição (explicada em texto). */
  readonly requiredWhen: string | null;
  /** Texto governado que a composição usa quando o dado (opcional) não estiver registrado. */
  readonly absentText: string | null;
  readonly pendingInformative: boolean;
  /** `false` = decisão/controle: só influencia condições, nunca aparece como texto. */
  readonly renderable: boolean;
  readonly known: boolean;
}

export type ReadingInline =
  | { readonly k: "text"; readonly v: string; readonly strong?: true; readonly em?: true }
  | { readonly k: "field"; readonly name: string; readonly label: string }
  | { readonly k: "xref"; readonly target: string; readonly label: string }
  | { readonly k: "when"; readonly condition: string; readonly children: readonly ReadingInline[] }
  | { readonly k: "aiSlot"; readonly slotKey: string };

export type ReadingBlock =
  | { readonly k: "heading"; readonly level: number; readonly text: readonly ReadingInline[] }
  | { readonly k: "paragraph"; readonly text: readonly ReadingInline[]; readonly numbered: boolean; readonly anchor: string | null }
  | { readonly k: "list"; readonly ordered: boolean; readonly items: readonly (readonly ReadingBlock[])[] }
  | { readonly k: "table"; readonly header: readonly (readonly ReadingInline[])[]; readonly rows: readonly (readonly (readonly ReadingInline[])[])[] }
  | { readonly k: "dataTable"; readonly source: string; readonly sourceLabel: string; readonly columns: readonly { readonly header: readonly ReadingInline[]; readonly condition: string | null }[] }
  | { readonly k: "section"; readonly key: string; readonly title: readonly ReadingInline[] | null; readonly legalRef: string | null; readonly children: readonly ReadingBlock[] }
  | { readonly k: "conditional"; readonly condition: string; readonly then: readonly ReadingBlock[]; readonly otherwise: readonly ReadingBlock[] | null }
  | { readonly k: "choice"; readonly groupKey: string; readonly rule: string; readonly branches: readonly { readonly key: string; readonly condition: string; readonly children: readonly ReadingBlock[] }[] }
  | { readonly k: "docRef"; readonly kind: string; readonly label: readonly ReadingInline[] | null }
  | { readonly k: "annex"; readonly id: string; readonly title: readonly ReadingInline[]; readonly children: readonly ReadingBlock[] }
  | { readonly k: "aiSlot"; readonly slotKey: string }
  | { readonly k: "decision"; readonly name: string; readonly label: string }
  | { readonly k: "unknown"; readonly t: string };

export interface ReadingTocEntry {
  readonly kind: "section" | "annex";
  readonly anchor: string;
  readonly title: string;
  readonly depth: number;
  /** Dentro de trecho condicional/alternativa (pode não constar do documento composto). */
  readonly conditional: boolean;
}

export interface TemplateReadingView {
  readonly version: typeof READING_VIEW_VERSION;
  readonly blocks: readonly ReadingBlock[];
  readonly toc: readonly ReadingTocEntry[];
  readonly fields: readonly ReadingField[];
  readonly counts: {
    readonly sections: number; readonly annexes: number; readonly conditionals: number; readonly choices: number;
    readonly fields: number; readonly decisions: number; readonly aiSlots: number; readonly pendingInformative: number;
  };
  readonly catalogAvailable: boolean;
}

type Node = Record<string, unknown>;
const isObj = (v: unknown): v is Node => typeof v === "object" && v !== null && !Array.isArray(v);
const arr = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);

/** "Rótulo [Origem; validação…; CÓDIGO]" ⇒ { label, origin }. Descrição sem colchetes ⇒ rótulo inteiro. */
export function parseCatalogDescription(description: string | undefined): { label: string | null; origin: string | null } {
  const d = (description ?? "").trim();
  if (!d) return { label: null, origin: null };
  const i = d.indexOf(" [");
  if (i <= 0 || !d.endsWith("]")) return { label: cleanLabel(d), origin: null };
  const origin = d.slice(i + 2, -1).split(";")[0]?.trim() || null;
  return { label: cleanLabel(d.slice(0, i).trim()), origin };
}

/** `contratacao.prazoEntrega` ⇒ "Prazo entrega" (último recurso; nunca inventa sentido). */
export function humanizeVariableName(name: string): string {
  const last = name.split(".").pop() ?? name;
  const words = last.replace(/_/g, " ").replace(/([a-zà-ú0-9])([A-ZÀ-Ú])/g, "$1 $2").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : name;
}

/** Trecho curto, cortado em fronteira de palavra (só para nomear o alvo de uma remissão). */
const excerpt = (t: string, max = 48): string => {
  const x = t.replace(/^anexo\s*[—-]\s*/i, "").trim();
  if (x.length <= max) return x;
  const cut = x.slice(0, max); const sp = cut.lastIndexOf(" ");
  return `${(sp > 20 ? cut.slice(0, sp) : cut).replace(/[\s,.;:]+$/, "")}…`;
};

/** Remove do rótulo a anotação interna de controle do catálogo ("(controle; não exibido)"), mantida no nome técnico. */
const cleanLabel = (l: string): string => l.replace(/\s*\((?:controle;\s*)?não exibid[oa]\)/gi, "").trim() || l;

const quote = (v: unknown): string => (typeof v === "boolean" ? (v ? "sim" : "não") : `«${String(v)}»`);

/** Explica uma condição da DSL fechada (v1/v2) sem avaliá-la. */
export function explainCondition(cond: unknown, labelOf: (name: string) => string): string {
  if (!isObj(cond)) return "condição não reconhecida";
  const op = cond.op;
  const v = typeof cond.var === "string" ? labelOf(cond.var) : "?";
  const sub = (c: unknown): string => {
    const s = explainCondition(c, labelOf);
    return isObj(c) && (c.op === "and" || c.op === "or") ? `(${s})` : s;
  };
  switch (op) {
    case "eq": return typeof cond.value === "boolean" ? `${v}: ${quote(cond.value)}` : `${v} = ${quote(cond.value)}`;
    case "ne": return `${v} diferente de ${quote(cond.value)}`;
    case "in": return `${v} for ${arr(cond.values).map(quote).join(", ou ")}`;
    case "gt": return `${v} maior que ${String(cond.value)}`;
    case "gte": return `${v} maior ou igual a ${String(cond.value)}`;
    case "lt": return `${v} menor que ${String(cond.value)}`;
    case "lte": return `${v} menor ou igual a ${String(cond.value)}`;
    case "present": return `${v} estiver informado(a)`;
    case "absent": return `${v} não estiver informado(a)`;
    case "and": return arr(cond.of).map(sub).join(" e ");
    case "or": return arr(cond.of).map(sub).join(" ou ");
    case "not": return `não (${explainCondition(cond.of, labelOf)})`;
    default: return `condição não reconhecida (${String(op)})`;
  }
}

const inlinePlain = (xs: readonly ReadingInline[]): string => xs.map((x) => {
  switch (x.k) {
    case "text": return x.v;
    case "field": return `[${x.label}]`;
    case "xref": return x.label;
    case "when": return inlinePlain(x.children);
    case "aiSlot": return "[conteúdo a elaborar]";
  }
}).join("").replace(/\s+/g, " ").trim();

/**
 * Projeta o AST registrado da revisão para leitura. `catalog` ausente (versão não registrada nesta instalação) ⇒ rótulos pelo nome
 * técnico humanizado e `catalogAvailable=false` (a tela avisa; nada é inventado).
 */
export function buildTemplateReadingView(ast: AnyTemplateAST | unknown, catalog: AnyVariableCatalog | null): TemplateReadingView {
  const fields = new Map<string, ReadingField & { inText: boolean }>();
  const anchorTitles = new Map<string, string>();
  const toc: ReadingTocEntry[] = [];
  const counts = { sections: 0, annexes: 0, conditionals: 0, choices: 0, decisions: 0, aiSlots: 0 };

  const fieldOf = (name: string): ReadingField & { inText: boolean } => {
    const cached = fields.get(name);
    if (cached) return cached;
    const def = catalog ? findAnyVariable(catalog, name) as (Record<string, unknown> & { description?: string }) | undefined : undefined;
    const parsed = parseCatalogDescription(def?.description);
    const pending = CONTENT_PENDING_VARIABLES[name];
    const pendingInformative = !!pending && def?.source === pending.source;
    const f = {
      name,
      label: presentationOf(name)?.label ?? (pendingInformative ? pending.label : null) ?? parsed.label ?? humanizeVariableName(name),
      origin: parsed.origin,
      required: def?.required === true,
      requiredWhen: null as string | null,
      absentText: pendingInformative ? pending.absentText : typeof def?.absentText === "string" ? def.absentText : null,
      pendingInformative,
      renderable: def ? def.renderable !== false : true,
      known: !!def,
      inText: false,
    };
    fields.set(name, f);
    if (def?.requiredWhen) f.requiredWhen = explainCondition(def.requiredWhen, labelOf);
    return f;
  };
  const labelOf = (name: string): string => `[${fieldOf(name).label}]`;
  const cond = (c: unknown): string => explainCondition(c, labelOf);
  const touchCondition = (c: unknown): void => {
    if (!isObj(c)) return;
    if (typeof c.var === "string") fieldOf(c.var);
    arr(c.of).forEach(touchCondition);
    if (isObj(c.of)) touchCondition(c.of);
  };

  // 1ª passada: títulos das âncoras (remissões apontam para seção, parágrafo ou anexo; o número final é do renderer).
  const indexAnchors = (nodes: unknown): void => {
    for (const n of arr(nodes)) {
      if (!isObj(n)) continue;
      // O número final (ex.: "15.4", "I") só existe após a composição: a leitura nomeia o ALVO, sem inventar número.
      if (n.t === "section" && typeof n.key === "string") anchorTitles.set(n.key, `[nº da seção «${excerpt(textOf(n.title)) || n.key}»]`);
      if (n.t === "annex" && typeof n.id === "string") anchorTitles.set(n.id, `[nº do anexo «${excerpt(textOf(n.title)) || n.id}»]`);
      if (n.t === "paragraph" && typeof n.anchor === "string") anchorTitles.set(n.anchor, `[nº do item «${excerpt(textOf(n.inline)) || n.anchor}»]`);
      for (const key of ["children", "then", "else"]) indexAnchors(n[key]);
      arr(n.items).forEach(indexAnchors);
      arr(n.branches).forEach((b) => isObj(b) && indexAnchors(b.children));
    }
  };
  const textOf = (inl: unknown): string => arr(inl).map((x) => {
    if (!isObj(x)) return "";
    if (x.t === "text") return String(x.v ?? "");
    if (x.t === "strong" || x.t === "em" || x.t === "when") return textOf(x.t === "when" ? x.then : x.v);
    if (x.t === "var" && typeof x.name === "string") return `[${humanizeVariableName(x.name)}]`;
    return "";
  }).join("").replace(/\s+/g, " ").trim();

  const inline = (xs: unknown, marks: { strong?: true; em?: true } = {}): ReadingInline[] => {
    const out: ReadingInline[] = [];
    for (const x of arr(xs)) {
      if (!isObj(x)) continue;
      switch (x.t) {
        case "text": out.push({ k: "text", v: String(x.v ?? ""), ...marks }); break;
        case "strong": out.push(...inline(x.v, { ...marks, strong: true })); break;
        case "em": out.push(...inline(x.v, { ...marks, em: true })); break;
        case "var": {
          const f = fieldOf(String(x.name)); f.inText = true;
          out.push({ k: "field", name: f.name, label: f.label }); break;
        }
        case "xref": {
          const target = String(x.target ?? "");
          out.push({ k: "xref", target, label: anchorTitles.get(target) ?? target }); break;
        }
        case "when": touchCondition(x.when); counts.conditionals++;
          out.push({ k: "when", condition: cond(x.when), children: inline(x.then, marks) }); break;
        case "aiSlot": counts.aiSlots++; out.push({ k: "aiSlot", slotKey: String(x.slotKey ?? "") }); break;
        default: out.push({ k: "text", v: `[elemento não reconhecido: ${String(x.t)}]`, ...marks });
      }
    }
    return out;
  };

  const blocks = (nodes: unknown, depth: number, conditional: boolean): ReadingBlock[] => {
    const out: ReadingBlock[] = [];
    for (const n of arr(nodes)) {
      if (!isObj(n)) continue;
      switch (n.t) {
        case "heading": out.push({ k: "heading", level: Number(n.level) || 2, text: inline(n.text) }); break;
        case "paragraph": out.push({ k: "paragraph", text: inline(n.inline), numbered: !!n.numbered, anchor: typeof n.anchor === "string" ? n.anchor : null }); break;
        case "list": out.push({ k: "list", ordered: !!n.ordered, items: arr(n.items).map((it) => blocks(it, depth, conditional)) }); break;
        case "table": out.push({ k: "table", header: arr(n.header).map((h) => inline(h)), rows: arr(n.rows).map((r) => arr(r).map((c) => inline(c))) }); break;
        case "dataTable": {
          const src = String(n.source ?? "");
          out.push({
            k: "dataTable", source: src, sourceLabel: fieldOf(src).label,
            columns: arr(n.columns).map((c) => {
              const col = isObj(c) ? c : {};
              if (col.when) touchCondition(col.when);
              return { header: inline(col.header), condition: col.when ? cond(col.when) : null };
            }),
          });
          fieldOf(src).inText = true; break;
        }
        case "section": {
          counts.sections++;
          const key = String(n.key ?? "");
          const title = n.title ? inline(n.title) : null;
          toc.push({ kind: "section", anchor: key, title: title ? inlinePlain(title) || key : key, depth, conditional });
          out.push({ k: "section", key, title, legalRef: typeof n.legalRef === "string" ? n.legalRef : null, children: blocks(n.children, depth + 1, conditional) });
          break;
        }
        case "conditional": {
          counts.conditionals++; touchCondition(n.when);
          out.push({ k: "conditional", condition: cond(n.when), then: blocks(n.then, depth, true), otherwise: n.else ? blocks(n.else, depth, true) : null });
          break;
        }
        case "choice": {
          counts.choices++;
          out.push({
            k: "choice", groupKey: String(n.groupKey ?? ""),
            rule: n.mode === "exactly-one" ? "Exatamente uma alternativa se aplica" : "No máximo uma alternativa se aplica",
            branches: arr(n.branches).map((b) => {
              const br = isObj(b) ? b : {};
              touchCondition(br.when);
              return { key: String(br.key ?? ""), condition: cond(br.when), children: blocks(br.children, depth, true) };
            }),
          });
          break;
        }
        case "docRef": out.push({ k: "docRef", kind: String(n.kind ?? ""), label: n.label ? inline(n.label) : null }); break;
        case "annex": {
          counts.annexes++;
          const id = String(n.id ?? ""); const title = inline(n.title);
          toc.push({ kind: "annex", anchor: id, title: inlinePlain(title) || id, depth: 0, conditional });
          out.push({ k: "annex", id, title, children: blocks(n.children, 1, conditional) });
          break;
        }
        case "aiSlot": counts.aiSlots++; out.push({ k: "aiSlot", slotKey: String(n.slotKey ?? "") }); break;
        case "controlRef": {
          const f = fieldOf(String(n.var ?? "")); counts.decisions++;
          out.push({ k: "decision", name: f.name, label: f.label }); break;
        }
        default: out.push({ k: "unknown", t: String(n.t) });
      }
    }
    return out;
  };

  const root = isObj(ast) ? ast.root : undefined;
  indexAnchors(root);
  const result = blocks(root, 0, false);
  const fieldList = [...fields.values()].sort((a, b) => a.label.localeCompare(b.label, "pt-BR")).map(({ inText: _inText, ...f }) => f);
  return {
    version: READING_VIEW_VERSION,
    blocks: result,
    toc,
    fields: fieldList,
    counts: {
      ...counts,
      fields: fieldList.filter((f) => f.renderable).length,
      decisions: fieldList.filter((f) => !f.renderable).length,
      pendingInformative: fieldList.filter((f) => f.pendingInformative).length,
    },
    catalogAvailable: catalog !== null,
  };
}
