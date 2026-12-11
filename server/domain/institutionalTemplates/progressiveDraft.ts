/**
 * HOM20-COMP-01 — política PURA da elaboração progressiva de minuta (composer `tpl-ast/2`, modo PROGRESSIVE).
 *
 * Classificação semântica por OPERAÇÃO (elaborar minuta × emitir documento oficial), decidida só pelo contrato do modelo — sem
 * conhecimento de modalidade, plataforma ou tipo documental:
 *
 *  - VARIÁVEL DE CONTROLE (decisão): participa de condição (`when`, `conditional`, `choice`, coluna condicional), de `requiredWhen`,
 *    de regra governada do modelo, de `controlRef`, ou não é renderizável. Ausente e exigida ⇒ DECISÃO PENDENTE: nenhum ramo é
 *    escolhido (nunca há "padrão silencioso"); o trecho afetado recebe marcador explícito.
 *  - LACUNA TEXTUAL DIFERÍVEL: renderizável, sem papel de controle, fora das fontes que nunca são diferidas (itens, orçamento,
 *    ciclo de vida e resultado) e não-referência documental. Ausente ⇒ marcador `[REVISAR: <rótulo> não informado]`.
 *  - Qualquer outra ausência obrigatória continua MISSING_REQUIRED (fail-closed): itens, orçamento, referências, tenant, tipo de valor.
 *
 * Todo marcador começa por `[REVISAR:` — o gate de emissão (`UNRESOLVED_MARKERS`) recusa a emissão oficial enquanto existir; e a
 * revalidação da emissão recompõe em modo STRICT (a emissão exige as fontes completas, não texto digitado no lugar da lacuna).
 */
import { conditionVariables, type Cond2 } from "./conditionalDsl2";
import type { Inline2, TemplateAST2, TemplateNode2 } from "./ast2";
import type { ModelRules } from "./modelRules";
import { ruleVariables } from "./modelRules";
import type { VariableCatalog2, VariableDef2, VariableSource2 } from "./variableCatalog2";
import { humanizeVariableName, parseCatalogDescription } from "./readingView";

/** Fontes cuja ausência NUNCA é diferida na minuta: itens/orçamento (não omitir nem inventar quadro), ciclo de vida e resultado. */
export const NEVER_DEFERRED_SOURCES: readonly VariableSource2[] = ["ITEMS", "BUDGET", "LIFECYCLE", "RESULT"];

/** Variáveis que governam a forma do documento (condições, exigências condicionais, regras, controles). Pura e determinística. */
export function controlVariables2(ast: TemplateAST2, catalog: VariableCatalog2, rules?: ModelRules): ReadonlySet<string> {
  const out = new Set<string>();
  const cond = (c: Cond2): void => conditionVariables(c).forEach((n) => out.add(n));
  const inl = (i: Inline2): void => {
    if (i.t === "strong" || i.t === "em") i.v.forEach(inl);
    else if (i.t === "when") { cond(i.when); i.then.forEach(inl); }
  };
  const nodes = (ns: readonly TemplateNode2[]): void => ns.forEach((n) => {
    switch (n.t) {
      case "heading": n.text.forEach(inl); break;
      case "paragraph": n.inline.forEach(inl); break;
      case "list": n.items.forEach(nodes); break;
      case "table": n.header.forEach((h) => h.forEach(inl)); n.rows.forEach((r) => r.forEach((c) => c.forEach(inl))); break;
      case "dataTable": n.columns.forEach((c) => { c.header.forEach(inl); if (c.when) cond(c.when); }); break;
      case "section": n.title?.forEach(inl); nodes(n.children); break;
      case "conditional": cond(n.when); nodes(n.then); if (n.else) nodes(n.else); break;
      case "choice": n.branches.forEach((b) => { cond(b.when); nodes(b.children); }); break;
      case "docRef": n.label?.forEach(inl); break;
      case "annex": n.title.forEach(inl); nodes(n.children); break;
      case "controlRef": out.add(n.var); break;
      case "aiSlot": break;
    }
  });
  nodes(ast.root);
  for (const v of catalog.vars) {
    if (v.requiredWhen) cond(v.requiredWhen);
    if (!v.renderable) out.add(v.name);
  }
  if (rules) ruleVariables(rules).forEach((n) => out.add(n));
  return out;
}

/** Ausência obrigatória representável como lacuna textual na minuta (ver cabeçalho). */
export function isDeferrableGap(def: VariableDef2, controls: ReadonlySet<string>): boolean {
  return def.renderable && !controls.has(def.name) && def.type !== "document_ref" && !NEVER_DEFERRED_SOURCES.includes(def.source);
}

const clean = (s: string): string => s.replace(/[[\]\n\r]/g, " ").replace(/\s+/g, " ").trim();
/** Rótulo legível (mesma regra da leitura integral DOC-UX-01): descrição do catálogo; senão o nome humanizado. */
const labelOf = (def: VariableDef2 | undefined, name: string): string =>
  clean(parseCatalogDescription(def?.description).label ?? humanizeVariableName(name));

/** Marcador de dado textual ausente na minuta progressiva (rótulo legível; o nome técnico fica no `draftGaps`). */
export const draftGapMark = (def: VariableDef2 | undefined, name: string): string => `[REVISAR: ${labelOf(def, name)} não informado]`;

/** Marcador de trecho cuja inclusão depende de decisão ainda não registrada (nenhuma alternativa é escolhida). */
export const pendingDecisionMark = (labels: readonly string[]): string =>
  `[REVISAR: trecho condicionado a decisão pendente — ${labels.map(clean).join("; ")}; nenhuma alternativa foi escolhida]`;

/** Marcador de célula obrigatória ausente (linha preservada, nenhuma omissão). */
export const draftCellMark = (columnLabel: string): string => `[REVISAR: ${clean(columnLabel)} não informado]`;

/** Remissão a item que depende de decisão pendente (o alvo não pôde ser numerado). */
export const pendingXrefMark = (): string => "[REVISAR: remissão a item condicionado a decisão pendente]";

export const labelOfVariable = labelOf;
