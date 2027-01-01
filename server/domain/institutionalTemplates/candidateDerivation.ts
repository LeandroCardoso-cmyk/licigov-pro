/**
 * DOC-READINESS-01 — derivação PURA de uma revisão CANDIDATA a partir de um pacote de modelo existente e de um CONJUNTO DE PATCHES
 * versionado (Domain Layer, sem IO, sem relógio, sem rede).
 *
 * Por que existe: o Markdown-fonte dos Modelos-Mestre NÃO é versionado no repositório (pode conter referências institucionais reais) e as
 * fontes históricas são congeladas. Uma correção jurídico-documental proposta precisa, então, de uma identidade própria e rastreável sem
 * reescrever a fonte nem a revisão anterior: candidata = AST da base + patches declarados (texto anterior EXATO → texto proposto),
 * com hash do conjunto de patches, versão lógica e versão de catálogo próprias e revisão jurídica PENDENTE.
 *
 * Fail-closed: cada operação exige que o alvo exista EXATAMENTE UMA vez no documento como ele está no momento da aplicação. Nada é
 * substituído "onde couber", nenhuma remissão é reescrita às cegas, e a base nunca é mutada (cópia profunda).
 */
import { canonicalJson, sha256Hex } from "../canonicalJson";
import type { Inline2, TemplateAST2, TemplateNode2 } from "./ast2";
import type { Cond2 } from "./conditionalDsl2";
import type { VariableCatalog2, VariableDef2 } from "./variableCatalog2";

/** Classificação exigida pelo mandato (DOC-READINESS-01 §6). */
export type CorrectionKind =
  | "A_NOTA_INTERNA"          // nota/controle da fonte — não chega ao documento exportado
  | "B_TEXTO_EXPORTAVEL"      // texto que aparece na minuta exportada
  | "C_REGRA_CONDICIONAL"     // estrutura condicional/escolha da AST
  | "D_CATALOGO_MAPEAMENTO"   // descrição/rótulo de catálogo ou mapeamento
  | "E_CORRECAO_TECNICA";     // código

export type PatchTarget = "ast" | "catalog" | "mapping";

export type PatchOp =
  /** Substitui um valor-string do documento-alvo que seja IGUAL a `before` (exatamente uma ocorrência). */
  | { readonly op: "replaceString"; readonly target: PatchTarget; readonly before: string; readonly after: string }
  /** Remove da AST o parágrafo cujo texto achatado é IGUAL a `flatText` (exatamente uma ocorrência). */
  | { readonly op: "removeParagraph"; readonly flatText: string }
  /** Substitui o `inline` do parágrafo cujo texto achatado é IGUAL a `flatText` (exatamente uma ocorrência). */
  | { readonly op: "replaceInline"; readonly flatText: string; readonly inline: readonly Inline2[] }
  /** Acrescenta `node` ao fim do ramo `branchKey` da escolha `groupKey` (escolha única na AST). */
  | { readonly op: "appendToChoiceBranch"; readonly groupKey: string; readonly branchKey: string; readonly node: TemplateNode2 }
  /** Insere `node` logo depois do bloco condicional cuja condição é EXATAMENTE `when` (exatamente uma ocorrência na AST). */
  | { readonly op: "insertAfterConditional"; readonly when: Cond2; readonly node: TemplateNode2 }
  /** Acrescenta ao catálogo uma variável NOVA, logo depois de `after` (que precisa existir). */
  | { readonly op: "addVariable"; readonly after: string; readonly variable: VariableDef2 }
  /** Acrescenta um valor NOVO ao enum `variable`, logo depois de `after` (que precisa existir). */
  | { readonly op: "addEnumValue"; readonly variable: string; readonly after: string; readonly value: string }
  /** PORT-04 — troca título e filhos do anexo `annexId` cujo título achatado é IGUAL a `titleBefore` (anexo único; id, papel e ordem preservados). */
  | { readonly op: "replaceAnnex"; readonly annexId: string; readonly titleBefore: string; readonly title: readonly Inline2[]; readonly children: readonly TemplateNode2[] }
  /** PORT-04 — troca a condição do bloco condicional SEM `else` cujo único filho é o parágrafo `flatText` (exatamente uma ocorrência, condição anterior exata). */
  | { readonly op: "replaceConditionalGuard"; readonly flatText: string; readonly before: Cond2; readonly after: Cond2 }
  /** PORT-04 — declara no MAPEAMENTO um tipo de condição novo (a prontidão para publicar exige que toda condição da AST esteja declarada). */
  | { readonly op: "declareConditionType"; readonly key: string; readonly when: Cond2 };

export interface CandidatePatch {
  /** Achado de origem (DOC-REVIEW-FAST-01), ex.: "D06". */
  readonly finding: string;
  readonly kind: CorrectionKind;
  /** Localização legível para a revisão humana (cláusula/seção). */
  readonly locus: string;
  readonly ops: readonly PatchOp[];
}

export interface PatchSet {
  readonly patchSetId: string;
  readonly baseModelKey: string;
  readonly baseSourceLogicalVersion: string;
  readonly baseSemanticHash: string;
  readonly patches: readonly CandidatePatch[];
}

export type DeriveResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly issues: readonly string[] };

const deepCopy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Texto achatado de um parágrafo (variáveis como `{{nome}}`, remissões como `[→alvo]`) — mesma convenção do diff documental. */
export function flattenInline(inline: readonly Inline2[]): string {
  return inline.map((x): string => {
    switch (x.t) {
      case "text": return x.v;
      case "strong": case "em": return flattenInline(x.v);
      case "var": return `{{${x.name}}}`;
      case "xref": return `[→${x.target}]`;
      case "when": return flattenInline(x.then);
      default: return `<${x.t}>`;
    }
  }).join("");
}

/** Texto para REVISÃO HUMANA: como `flattenInline`, mas explicita trechos condicionais como `{se <condição>}…{/se}`. */
export function inlineForReview(inline: readonly Inline2[]): string {
  return inline.map((x): string => {
    if (x.t === "when") return `{se ${JSON.stringify(x.when)}}${inlineForReview(x.then)}{/se}`;
    if (x.t === "strong" || x.t === "em") return inlineForReview(x.v);
    return flattenInline([x]);
  }).join("");
}

/** Visita todas as posições (container, chave) que guardam um valor string. */
function stringSlots(node: unknown, out: { holder: Record<string, unknown> | unknown[]; key: string | number }[] = []) {
  if (Array.isArray(node)) node.forEach((v, i) => (typeof v === "string" ? out.push({ holder: node, key: i }) : stringSlots(v, out)));
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (typeof v === "string") out.push({ holder: node as Record<string, unknown>, key: k });
      else stringSlots(v, out);
    }
  }
  return out;
}

/** Visita os arrays de nós (filhos) da AST, devolvendo (array, índice) de cada nó. */
function nodeSlots(node: unknown, out: { arr: unknown[]; i: number }[] = []) {
  if (Array.isArray(node)) {
    node.forEach((v, i) => {
      if (v && typeof v === "object" && typeof (v as { t?: unknown }).t === "string") out.push({ arr: node, i });
      nodeSlots(v, out);
    });
  } else if (node && typeof node === "object") Object.values(node as Record<string, unknown>).forEach((v) => nodeSlots(v, out));
  return out;
}

function applyOp(docs: Record<PatchTarget, unknown>, op: PatchOp): string | null {
  if (op.op === "replaceString") {
    if (op.before === op.after) return "before = after (patch inócuo)";
    const hits = stringSlots(docs[op.target]).filter((s) => (s.holder as Record<string | number, unknown>)[s.key] === op.before);
    if (hits.length !== 1) return `${op.target}: texto anterior encontrado ${hits.length} vez(es) (exige exatamente 1): "${op.before.slice(0, 90)}…"`;
    (hits[0].holder as Record<string | number, unknown>)[hits[0].key] = op.after;
    return null;
  }
  if (op.op === "addVariable" || op.op === "addEnumValue") {
    const vars = (docs.catalog as VariableCatalog2).vars as VariableDef2[];
    const anchor = op.op === "addVariable" ? op.after : op.variable;
    const at = vars.findIndex((v) => v.name === anchor);
    if (at < 0) return `catalog: variável "${anchor}" ausente`;
    if (op.op === "addVariable") {
      if (vars.some((v) => v.name === op.variable.name || (v.source === op.variable.source && v.path === op.variable.path))) return `catalog: variável "${op.variable.name}" (ou o caminho dela) já existe`;
      vars.splice(at + 1, 0, deepCopy(op.variable));
      return null;
    }
    const values = [...(vars[at].enumValues ?? [])];
    const i = values.indexOf(op.after);
    if (i < 0 || values.includes(op.value)) return `catalog: enum "${op.variable}" sem o valor de referência ou já com o valor novo`;
    values.splice(i + 1, 0, op.value);
    vars[at] = { ...vars[at], enumValues: values } as VariableDef2;
    return null;
  }
  if (op.op === "declareConditionType") {
    const mapping = docs.mapping as { conditions?: Record<string, { when: Cond2 }> };
    if (!mapping.conditions) return "mapping: mapeamento sem tipos de condição";
    if (Object.hasOwn(mapping.conditions, op.key)) return `mapping: tipo de condição "${op.key}" já declarado`;
    mapping.conditions[op.key] = { when: deepCopy(op.when) };
    return null;
  }
  const ast = docs.ast as TemplateAST2;
  if (op.op === "insertAfterConditional") {
    const key = canonicalJson(op.when as never);
    const hits = nodeSlots(ast).filter(({ arr, i }) => { const n = arr[i] as TemplateNode2; return n.t === "conditional" && canonicalJson(n.when as never) === key; });
    if (hits.length !== 1) return `ast: bloco condicional ${key} encontrado ${hits.length} vez(es) (exige exatamente 1)`;
    hits[0].arr.splice(hits[0].i + 1, 0, deepCopy(op.node));
    return null;
  }
  if (op.op === "removeParagraph" || op.op === "replaceInline") {
    const hits = nodeSlots(ast).filter(({ arr, i }) => {
      const n = arr[i] as TemplateNode2;
      return n.t === "paragraph" && flattenInline(n.inline) === op.flatText;
    });
    if (hits.length !== 1) return `ast: parágrafo-alvo encontrado ${hits.length} vez(es) (exige exatamente 1): "${op.flatText.slice(0, 90)}…"`;
    if (op.op === "replaceInline" && JSON.stringify((hits[0].arr[hits[0].i] as { inline: unknown }).inline) === JSON.stringify(op.inline)) return "inline proposto idêntico ao anterior (patch inócuo)";
    if (op.op === "removeParagraph") hits[0].arr.splice(hits[0].i, 1);
    else (hits[0].arr[hits[0].i] as { inline: Inline2[] }).inline = deepCopy(op.inline) as Inline2[];
    return null;
  }
  if (op.op === "replaceAnnex") {
    const hits = nodeSlots(ast).map(({ arr, i }) => arr[i] as TemplateNode2).filter((n) => n.t === "annex" && n.id === op.annexId);
    if (hits.length !== 1) return `ast: anexo "${op.annexId}" encontrado ${hits.length} vez(es) (exige exatamente 1)`;
    const annex = hits[0] as Extract<TemplateNode2, { t: "annex" }>;
    if (flattenInline(annex.title) !== op.titleBefore) return `ast: título do anexo "${op.annexId}" difere do texto anterior declarado`;
    if (canonicalJson({ t: annex.title, c: annex.children } as never) === canonicalJson({ t: op.title, c: op.children } as never)) return "anexo proposto idêntico ao anterior (patch inócuo)";
    Object.assign(annex, { title: deepCopy(op.title), children: deepCopy(op.children) });
    return null;
  }
  if (op.op === "replaceConditionalGuard") {
    const hits = nodeSlots(ast).map(({ arr, i }) => arr[i] as TemplateNode2).filter((n) => n.t === "conditional" && !n.else && n.then.length === 1
      && n.then[0].t === "paragraph" && flattenInline(n.then[0].inline) === op.flatText);
    if (hits.length !== 1) return `ast: bloco condicional encontrado ${hits.length} vez(es) (exige exatamente 1): "${op.flatText.slice(0, 90)}…"`;
    const node = hits[0] as Extract<TemplateNode2, { t: "conditional" }>;
    if (canonicalJson(node.when as never) !== canonicalJson(op.before as never)) return "ast: condição anterior do bloco difere da declarada";
    if (canonicalJson(op.before as never) === canonicalJson(op.after as never)) return "condição proposta idêntica à anterior (patch inócuo)";
    Object.assign(node, { when: deepCopy(op.after) });
    return null;
  }
  const choices = nodeSlots(ast).map(({ arr, i }) => arr[i] as TemplateNode2).filter((n) => n.t === "choice" && n.groupKey === op.groupKey);
  if (choices.length !== 1) return `ast: escolha "${op.groupKey}" encontrada ${choices.length} vez(es) (exige exatamente 1)`;
  const choice = choices[0] as Extract<TemplateNode2, { t: "choice" }>;
  const branch = choice.branches.find((b) => b.key === op.branchKey);
  if (!branch) return `ast: ramo "${op.branchKey}" ausente na escolha "${op.groupKey}"`;
  (branch.children as TemplateNode2[]).push(deepCopy(op.node));
  return null;
}

/** SHA-256 do conteúdo canônico do conjunto de patches (identidade do delta proposto). */
export const patchSetSha256 = (ps: PatchSet): string => sha256Hex(canonicalJson(ps as never));

/**
 * Aplica o conjunto de patches, em ordem, a CÓPIAS da AST/catálogo/mapeamento da base. Qualquer operação inaplicável recusa o conjunto
 * inteiro (nada parcial). A base informada nunca é alterada.
 */
export function applyPatchSet<A, C, M>(base: { readonly ast: A; readonly catalog: C; readonly mapping: M }, ps: PatchSet):
  DeriveResult<{ readonly ast: A; readonly catalog: C; readonly mapping: M }> {
  const docs: Record<PatchTarget, unknown> = { ast: deepCopy(base.ast), catalog: deepCopy(base.catalog), mapping: deepCopy(base.mapping) };
  const issues: string[] = [];
  ps.patches.forEach((p) => p.ops.forEach((op, i) => {
    const e = applyOp(docs, op);
    if (e) issues.push(`${p.finding} op#${i + 1} (${op.op}): ${e}`);
  }));
  if (issues.length) return { ok: false, issues };
  return { ok: true, value: { ast: docs.ast as A, catalog: docs.catalog as C, mapping: docs.mapping as M } };
}

/** Linha do diff documental (texto anterior → proposto) de cada operação, para o pacote de revisão humana. */
export interface DocumentalDiffEntry {
  readonly finding: string; readonly kind: CorrectionKind; readonly locus: string; readonly target: PatchTarget;
  readonly before: string | null; readonly after: string | null;
}

const nodeForReview = (n: TemplateNode2): string => {
  if (n.t === "paragraph") return inlineForReview(n.inline);
  if (n.t === "conditional") return `{se ${JSON.stringify(n.when)}}${n.then.map(nodeForReview).join("\n")}{/se}`;
  return n.t;
};
const childForReview = (n: TemplateNode2): string => (n.t === "docRef" ? `<referência exata: ${n.kind}>` : n.t === "paragraph" ? inlineForReview(n.inline) : `<${n.t}>`);

export function documentalDiff(ps: PatchSet): readonly DocumentalDiffEntry[] {
  return ps.patches.flatMap((p) => p.ops.map((op): DocumentalDiffEntry => {
    const base = { finding: p.finding, kind: p.kind, locus: p.locus };
    if (op.op === "replaceString") return { ...base, target: op.target, before: op.before, after: op.after };
    if (op.op === "removeParagraph") return { ...base, target: "ast", before: op.flatText, after: null };
    if (op.op === "replaceInline") return { ...base, target: "ast", before: op.flatText, after: inlineForReview(op.inline) };
    if (op.op === "addVariable") return { ...base, target: "catalog", before: null, after: `${op.variable.name}: ${op.variable.description ?? ""}` };
    if (op.op === "addEnumValue") return { ...base, target: "catalog", before: null, after: `${op.variable}: "${op.value}"` };
    if (op.op === "replaceAnnex") return { ...base, target: "ast", before: op.titleBefore, after: `${inlineForReview(op.title)} › ${op.children.map((c) => (c.t === "choice" ? c.branches.map((b) => `{se ${JSON.stringify(b.when)}}${b.children.map(childForReview).join(" ")}{/se}`).join("") : childForReview(c))).join(" ")}` };
    if (op.op === "declareConditionType") return { ...base, target: "mapping", before: "", after: `tipo de condição ${op.key}: ${JSON.stringify(op.when)}` };
    if (op.op === "replaceConditionalGuard") return { ...base, target: "ast", before: `{se ${JSON.stringify(op.before)}}${op.flatText}{/se}`, after: `{se ${JSON.stringify(op.after)}}${op.flatText}{/se}` };
    const n = op.node;
    if (op.op === "insertAfterConditional") return { ...base, target: "ast", before: null, after: nodeForReview(n) };
    return { ...base, target: "ast", before: null, after: `[${op.groupKey} › ${op.branchKey}] ${n.t === "paragraph" ? flattenInline(n.inline) : n.t}` };
  }));
}
