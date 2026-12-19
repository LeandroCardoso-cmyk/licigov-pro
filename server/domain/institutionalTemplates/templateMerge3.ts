/**
 * DOC-MODELS §6 — fusão de 3 vias de modelos `tpl-ast/2` para ATUALIZAÇÃO que preserva customizações (domínio PURO, determinístico).
 *
 *   A = versão da plataforma ADOTADA pelo órgão (base comum);
 *   B = revisão atual do ÓRGÃO (com as customizações dele);
 *   C = versão NOVA da plataforma.
 *
 * Unidades de fusão são as chaves ESTÁVEIS do AST (seção `key`, anexo `id`, parágrafo `anchor`, escolha `groupKey`, tabela dinâmica `tableKey`,
 * slot de IA `slotKey`, referência documental `kind+role`). Trechos sem chave entre duas unidades chaveadas formam um BLOCO identificado pela
 * unidade chaveada que os precede (nunca casados por posição solta). Seções e anexos são fundidos recursivamente (casca + filhos).
 *
 * Regra por unidade (nunca adivinha):
 *  - só uma das partes mudou em relação a A ⇒ fica a mudança (do órgão ou da plataforma);
 *  - as duas mudaram igual ⇒ uma vez;
 *  - as duas mudaram diferente ⇒ CONFLITO (decisão humana: ORG ou PLATFORM);
 *  - plataforma removeu e órgão alterou (ou o contrário) ⇒ CONFLITO;
 *  - órgão acrescentou ⇒ mantém; plataforma acrescentou ⇒ entra após a unidade que a precede na versão nova.
 * A ordem-base é a do ÓRGÃO; reordenações feitas só pela plataforma não são aplicadas (registradas como aviso).
 * Nada aqui grava, aprova, publica ou vincula: o resultado alimenta um RASCUNHO que passa pelo fluxo normal de revisão.
 */
import type { TemplateAST2, TemplateNode2 } from "./ast2";

export type MergeSide = "ORG" | "PLATFORM";

export interface MergeConflict {
  /** Identificador estável do conflito: caminho de unidades (`s:objeto/p:4.1`). */
  readonly id: string;
  readonly kind: "BOTH_CHANGED" | "ORG_CHANGED_PLATFORM_REMOVED" | "PLATFORM_CHANGED_ORG_REMOVED" | "BOTH_ADDED_DIFFERENT" | "STRUCTURE_AMBIGUOUS";
  readonly description: string;
  readonly base: readonly TemplateNode2[] | null;
  readonly org: readonly TemplateNode2[] | null;
  readonly platform: readonly TemplateNode2[] | null;
}

export interface MergeChange {
  readonly id: string;
  readonly from: MergeSide | "BOTH";
  readonly kind: "CHANGED" | "ADDED" | "REMOVED";
}

export interface Merge3Result {
  /** AST fundido com cada conflito resolvido conforme `resolutions` (ausente ⇒ versão do ÓRGÃO, nunca sobrescrita silenciosa). */
  readonly ast: TemplateAST2;
  readonly conflicts: readonly MergeConflict[];
  /** Conflitos sem decisão em `resolutions`. */
  readonly unresolved: readonly string[];
  readonly applied: readonly MergeChange[];
  readonly notices: readonly string[];
}

type Unit = { readonly id: string; readonly nodes: readonly TemplateNode2[] };

const KEYED: Partial<Record<TemplateNode2["t"], (n: never) => string>> = {
  section: (n: { key: string }) => `s:${n.key}`,
  annex: (n: { id: string }) => `a:${n.id}`,
  choice: (n: { groupKey: string }) => `c:${n.groupKey}`,
  dataTable: (n: { tableKey: string }) => `dt:${n.tableKey}`,
  aiSlot: (n: { slotKey: string }) => `ai:${n.slotKey}`,
  docRef: (n: { kind: string; role: string }) => `d:${n.kind}:${n.role}`,
};

function keyOf(n: TemplateNode2): string | null {
  if (n.t === "paragraph") return n.anchor ? `p:${n.anchor}` : null;
  const f = KEYED[n.t] as ((x: TemplateNode2) => string) | undefined;
  return f ? f(n) : null;
}

/** Divide uma sequência em unidades; `null` se houver chave repetida no mesmo nível (estrutura ambígua). */
function units(seq: readonly TemplateNode2[]): Unit[] | null {
  const out: Unit[] = [];
  const seen = new Set<string>();
  let run: TemplateNode2[] = [];
  let prev = "^";
  const flush = () => { if (run.length) { out.push({ id: `run@${prev}`, nodes: run }); run = []; } };
  for (const n of seq) {
    const k = keyOf(n);
    if (!k) { run.push(n); continue; }
    flush();
    if (seen.has(k)) return null;
    seen.add(k);
    out.push({ id: k, nodes: [n] });
    prev = k;
  }
  flush();
  return out;
}

/** JSON canônico (chaves ordenadas) — igualdade estrutural determinística. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}
const eq = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);

type Container = Extract<TemplateNode2, { t: "section" } | { t: "annex" }>;
const isContainer = (n: TemplateNode2): n is Container => n.t === "section" || n.t === "annex";
const shell = (n: Container): Record<string, unknown> => { const { children: _c, ...rest } = n; void _c; return rest; };

interface Acc { conflicts: MergeConflict[]; applied: MergeChange[]; notices: string[]; resolutions: Readonly<Record<string, MergeSide>> }

function conflict(acc: Acc, c: MergeConflict): readonly TemplateNode2[] {
  acc.conflicts.push(c);
  const side = acc.resolutions[c.id] ?? "ORG";
  return (side === "PLATFORM" ? c.platform : c.org) ?? [];
}

function mergeSeq(path: string, A: readonly TemplateNode2[], B: readonly TemplateNode2[], C: readonly TemplateNode2[], acc: Acc): TemplateNode2[] {
  const ua = units(A); let ub = units(B); let uc = units(C);
  // P1-3: quando uma parte insere/remove unidade chaveada, os blocos sem chave são recortados de outra forma. Só se confia na
  // identificação dos blocos se o CONTEÚDO dos blocos da parte for o mesmo de A (multiconjunto); senão a fusão é por bloco inteiro.
  const skeleton = (us: Unit[]) => us.filter((u) => !u.id.startsWith("run@")).map((u) => u.id);
  const runBag = (us: Unit[]) => us.filter((u) => u.id.startsWith("run@")).map((u) => canonicalJson(u.nodes)).sort();
  const reliable = (us: Unit[] | null) => !!us && !!ua && (eq(skeleton(us), skeleton(ua)) || eq(runBag(us), runBag(ua)));
  if (!ua || !ub || !uc || !reliable(ub) || !reliable(uc)) {
    // chave repetida num mesmo nível, ou blocos sem chave recortados de forma diferente de A: fusão por bloco inteiro
    if (eq(A, B)) return [...C];
    if (eq(A, C) || eq(B, C)) return [...B];
    return [...conflict(acc, { id: `${path}#bloco`, kind: "STRUCTURE_AMBIGUOUS", description: "trecho sem chaves estáveis (ou recortado de forma diferente) alterado pelo órgão e pela plataforma", base: A, org: B, platform: C })];
  }
  // blocos sem chave cujo vizinho chaveado mudou: re-casados com o bloco IDÊNTICO da base (conteúdo), nunca por posição
  const runsA = ua.filter((u) => u.id.startsWith("run@"));
  const rematch = (xs: Unit[]): Unit[] => {
    const ids = new Set(xs.map((u) => u.id)); const aIds = new Set(ua.map((u) => u.id));
    return xs.map((u) => {
      if (!u.id.startsWith("run@") || aIds.has(u.id)) return u;
      const same = runsA.find((r) => !ids.has(r.id) && eq(r.nodes, u.nodes));
      if (!same) return u;
      ids.add(same.id);
      return { id: same.id, nodes: u.nodes };
    });
  };
  ub = rematch(ub); uc = rematch(uc);
  const mA = new Map(ua.map((u) => [u.id, u.nodes])), mB = new Map(ub.map((u) => [u.id, u.nodes])), mC = new Map(uc.map((u) => [u.id, u.nodes]));
  const id = (u: string) => (path ? `${path}/${u}` : u);
  const mergedById = new Map<string, readonly TemplateNode2[]>();

  const resolveUnit = (u: string): readonly TemplateNode2[] => {
    const a = mA.get(u) ?? null, b = mB.get(u) ?? null, c = mC.get(u) ?? null;
    if (a && b && c) {
      const [na, nb, nc] = [a[0], b[0], c[0]];
      const containers = a.length === 1 && b.length === 1 && c.length === 1 && isContainer(na) && isContainer(nb) && isContainer(nc) && na.t === nb.t && nb.t === nc.t;
      if (containers && !(eq(a, b) && eq(a, c))) {
        // seção/anexo: casca (título, atributos) e filhos fundidos separadamente — mudança granular, nunca o bloco inteiro
        const sa = shell(na), sb = shell(nb), sc = shell(nc);
        let s: Record<string, unknown> | null = eq(sa, sb) ? sc : eq(sa, sc) || eq(sb, sc) ? sb : null;
        if (eq(sa, sb) && !eq(sa, sc)) acc.applied.push({ id: `${id(u)}#cabecalho`, from: "PLATFORM", kind: "CHANGED" });
        if (!s) {
          const chosen = conflict(acc, { id: `${id(u)}#cabecalho`, kind: "BOTH_CHANGED", description: "título/atributos alterados pelo órgão e pela plataforma", base: [{ ...na, children: [] } as TemplateNode2], org: [{ ...nb, children: [] } as TemplateNode2], platform: [{ ...nc, children: [] } as TemplateNode2] });
          s = shell(chosen[0] as Container);
        }
        const children = mergeSeq(id(u), na.children, nb.children, nc.children, acc);
        return [{ ...s, children } as unknown as TemplateNode2];
      }
      if (eq(a, b)) { if (!eq(a, c)) acc.applied.push({ id: id(u), from: "PLATFORM", kind: "CHANGED" }); return c; }
      if (eq(a, c)) return b; // só o órgão mudou: preserva a customização
      if (eq(b, c)) { acc.applied.push({ id: id(u), from: "BOTH", kind: "CHANGED" }); return b; }
      return conflict(acc, { id: id(u), kind: "BOTH_CHANGED", description: "trecho alterado pelo órgão e pela plataforma", base: a, org: b, platform: c });
    }
    if (a && b && !c) {
      if (eq(a, b)) { acc.applied.push({ id: id(u), from: "PLATFORM", kind: "REMOVED" }); return []; }
      return conflict(acc, { id: id(u), kind: "ORG_CHANGED_PLATFORM_REMOVED", description: "a plataforma removeu um trecho que o órgão alterou", base: a, org: b, platform: null });
    }
    if (a && !b && c) {
      if (eq(a, c)) return []; // removido pelo órgão
      return conflict(acc, { id: id(u), kind: "PLATFORM_CHANGED_ORG_REMOVED", description: "a plataforma alterou um trecho que o órgão removeu", base: a, org: null, platform: c });
    }
    if (!a && b && c) {
      if (eq(b, c)) return b;
      return conflict(acc, { id: id(u), kind: "BOTH_ADDED_DIFFERENT", description: "órgão e plataforma acrescentaram trechos diferentes no mesmo ponto", base: null, org: b, platform: c });
    }
    if (!a && !b && c) { acc.applied.push({ id: id(u), from: "PLATFORM", kind: "ADDED" }); return c; }
    if (!a && b && !c) return b;
    return []; // só em A: removido pelas duas partes
  };

  // ordem-base do órgão; acrescentados da plataforma entram após a unidade que os precede em C
  const order: string[] = ub.map((u) => u.id);
  for (let i = 0; i < uc.length; i++) {
    const u = uc[i].id;
    // inclui o trecho removido pelo órgão e alterado pela plataforma (P1-4) — na posição da versão nova, nunca no fim
    if (order.includes(u) || (mA.has(u) && (mB.has(u) || eq(mA.get(u), mC.get(u))))) continue;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) { const p = order.indexOf(uc[j].id); if (p >= 0) { at = p + 1; break; } }
    order.splice(at, 0, u);
  }
  const orderedInC = uc.map((u) => u.id).filter((u) => mB.has(u));
  const orderedInB = ub.map((u) => u.id).filter((u) => mC.has(u));
  const orderedInA = ua.map((u) => u.id).filter((u) => mB.has(u) && mC.has(u));
  if (!eq(orderedInC, orderedInB) && eq(orderedInA.filter((u) => orderedInB.includes(u)), orderedInB.filter((u) => orderedInA.includes(u)))) {
    acc.notices.push(`${path || "raiz"}: a plataforma reordenou trechos; a ordem do órgão foi mantida (confira na leitura).`);
  }
  const out: TemplateNode2[] = [];
  for (const u of order) {
    if (!mergedById.has(u)) mergedById.set(u, resolveUnit(u));
    out.push(...mergedById.get(u)!);
  }
  return out;
}

export function mergeTemplates3(input: {
  readonly base: TemplateAST2; readonly org: TemplateAST2; readonly platform: TemplateAST2;
  readonly resolutions?: Readonly<Record<string, MergeSide>>;
}): Merge3Result {
  const acc: Acc = { conflicts: [], applied: [], notices: [], resolutions: input.resolutions ?? {} };
  const root = mergeSeq("", input.base.root, input.org.root, input.platform.root, acc);
  const known = new Set(acc.conflicts.map((c) => c.id));
  for (const k of Object.keys(acc.resolutions)) if (!known.has(k)) acc.notices.push(`decisão "${k}" não corresponde a nenhum conflito (ignorada).`);
  return {
    ast: { schema: input.platform.schema, root },
    conflicts: acc.conflicts,
    unresolved: acc.conflicts.filter((c) => !acc.resolutions[c.id]).map((c) => c.id),
    applied: acc.applied,
    notices: acc.notices,
  };
}
