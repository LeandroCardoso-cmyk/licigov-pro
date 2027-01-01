/**
 * HOM20-COMP-01 — política PURA da elaboração progressiva de minuta (composer `tpl-ast/2`, modo PROGRESSIVE).
 *
 * Classificação semântica por OPERAÇÃO (elaborar minuta × emitir documento oficial), decidida só pelo contrato do modelo — sem
 * conhecimento de modalidade, plataforma ou tipo documental:
 *
 *  - VARIÁVEL DE CONTROLE (decisão): participa de condição (`when`, `conditional`, `choice`, coluna condicional), de `requiredWhen`,
 *    de regra governada do modelo, de `controlRef`, ou não é renderizável. Ausente e exigida ⇒ DECISÃO PENDENTE: nenhum ramo é
 *    escolhido (nunca há "padrão silencioso"); o trecho afetado recebe marcador explícito.
 *  - LACUNA TEXTUAL DIFERÍVEL: renderizável, sem papel de controle, não-referência documental e fora do que nunca é diferido.
 *    Ausente ⇒ marcador `[REVISAR: <rótulo> não informado]` — nunca zero, nunca "sigiloso", nunca valor presumido.
 *  - NUNCA DIFERIDO (continua MISSING_REQUIRED, fail-closed): o QUADRO DE ITENS (tabela da fonte ITEMS — nenhum item é omitido; células
 *    ausentes de itens existentes viram marcador; só o escopo `absentItems` admite a minuta de processo ainda sem itens), o CICLO DE VIDA e o RESULTADO (atos que só existem
 *    após a emissão/adjudicação). Orçamento não concluído (valor/data-base) e derivados escalares de itens (ex.: regime de
 *    participação ainda não definido) são lacunas explícitas: dados ainda não produzidos na origem, representáveis sem inventar.
 *  - Tenant cruzado, referência corrompida e tipo de valor inválido continuam recusados antes desta política.
 *
 * Todo marcador começa por `[REVISAR:` — o gate de emissão (`UNRESOLVED_MARKERS`) recusa a emissão oficial enquanto existir; e a
 * revalidação da emissão recompõe em modo STRICT (a emissão exige as fontes completas, não texto digitado no lugar da lacuna).
 */
import { IDENTITY_SETTINGS_PLACE } from "@shared/institutionalIdentityRules";
import { conditionVariables, type Cond2 } from "./conditionalDsl2";
import type { Inline2, TemplateAST2, TemplateNode2 } from "./ast2";
import type { ModelRules } from "./modelRules";
import { ruleVariables } from "./modelRules";
import type { VariableCatalog2, VariableDef2, VariableSource2 } from "./variableCatalog2";
import { operationalLabel, operationalText } from "./operationalLabels";
import { humanizeVariableName, parseCatalogDescription } from "./readingView";

/** Fontes cuja ausência NUNCA é diferida na minuta: ciclo de vida e resultado (atos posteriores à emissão). */
export const NEVER_DEFERRED_SOURCES: readonly VariableSource2[] = ["LIFECYCLE", "RESULT"];

/** Nunca diferido: fontes acima e o quadro de itens (tabela da fonte ITEMS) — itens nunca são omitidos nem inventados. */
export const isNeverDeferred = (def: VariableDef2): boolean =>
  NEVER_DEFERRED_SOURCES.includes(def.source) || (def.source === "ITEMS" && def.type === "table");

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

/**
 * DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01 — ampliação EXPLÍCITA da elaboração progressiva, concedida pelo servidor por tipo documental
 * (nunca pelo cliente) e só no modo PROGRESSIVE. A emissão continua recompondo em STRICT, sem escopo: as ampliações não chegam a ela.
 *  - `absentDocumentRefs`: citação de documento oficial ainda não emitido/selecionado vira lacuna EXPLÍCITA (marcador próprio) — nenhum
 *    id, versão, hash ou título é presumido; referência informada continua validada pelo pin exato (fail-closed).
 *  - `governedLifecycle`: no sujeito SEM máquina de ciclo de vida (ex.: workspace da Contratação Direta), a fonte LIFECYCLE é só um dado
 *    governado pré-existente (ex.: número do DFD), não ato posterior à emissão: sua ausência é lacuna. Campos late-bound não são afetados.
 *  - `absentItems` (LICIGOV-FAST MINUTA PRIMEIRO): processo ainda SEM nenhum item cadastrado ⇒ o quadro de itens (e o de preços) vira lacuna explícita. Item
 *    existente nunca é omitido e a quantidade prevista ausente fica pendente na própria linha; a emissão (STRICT, sem escopo) segue exigindo os itens (HD-01).
 */
export interface ProgressiveScope {
  readonly absentDocumentRefs?: boolean;
  readonly governedLifecycle?: boolean;
  readonly absentItems?: boolean;
  /**
   * PORT-04 — como `absentDocumentRefs`, mas só para o documento citado exclusivamente dentro de ramo (`conditional`/`choice`): a minuta do
   * ramo escolhido pode ser elaborada antes de o documento existir, com a lacuna explícita. Referência incondicional segue exigindo o pino.
   */
  readonly absentBranchDocumentRefs?: boolean;
}

/** Ausência obrigatória representável como lacuna textual na minuta (ver cabeçalho). */
export function isDeferrableGap(def: VariableDef2, controls: ReadonlySet<string>, scope: ProgressiveScope = {}): boolean {
  if (!def.renderable || controls.has(def.name)) return false;
  if (def.type === "document_ref") return scope.absentDocumentRefs === true;
  if ((def.source === "ITEMS" || def.source === "PRICE_RESEARCH") && def.type === "table") return scope.absentItems === true;
  if (def.source === "LIFECYCLE" && scope.governedLifecycle === true) return true;
  return !isNeverDeferred(def);
}

const clean = (s: string): string => s.replace(/[[\]\n\r]/g, " ").replace(/\s+/g, " ").trim();
/** Rótulo que o servidor lê na minuta e na tela: descrição do catálogo sem notas de curadoria; senão o nome humanizado. */
const labelOf = (def: VariableDef2 | undefined, name: string): string => {
  const described = parseCatalogDescription(def?.description).label ?? "";
  // Descrição só com nota de curadoria (termos): vale o trecho que descreve o dado, nunca a nota nem o código interno.
  const fromNote = def && !operationalText(described) ? operationalLabel(def) : "";
  return clean(operationalText(described) || (fromNote !== name ? fromNote : "") || described || humanizeVariableName(name));
};

/** Marcador de dado textual ausente na minuta progressiva (rótulo legível; o nome técnico fica no `draftGaps`). */
export const draftGapMark = (def: VariableDef2 | undefined, name: string): string => `[REVISAR: ${labelOf(def, name)} não informado]`;

/**
 * MINUTA-REUSE-01 (B) — CNPJ ou sítio malformado que já estava no cadastro do órgão: na minuta vira pendência que diz onde corrigir, sem
 * interromper a elaboração nem mostrar o valor errado. A emissão (STRICT) continua recusando o valor.
 */
export const isRegistryFormatGap = (def: VariableDef2): boolean => def.source === "IDENTITY" && def.renderable && (def.type === "cnpj" || def.type === "url");
export const registryFormatMark = (def: VariableDef2): string =>
  `[REVISAR: ${labelOf(def, def.name)} com formato inválido no cadastro do órgão; corrija em ${IDENTITY_SETTINGS_PLACE}]`;

/** Marcador de citação de documento oficial ausente (nenhuma versão presumida; a emissão exige a referência oficial exata). */
export const draftReferenceGapMark = (documentLabel: string): string =>
  `[REVISAR: referência ao ${clean(documentLabel)} — versão oficial ainda não emitida ou não selecionada; nenhuma versão foi presumida]`;

/** Marcador de trecho cuja inclusão depende de decisão ainda não registrada (nenhuma alternativa é escolhida). */
export const pendingDecisionMark = (labels: readonly string[]): string =>
  `[REVISAR: trecho condicionado a decisão pendente — ${labels.map(clean).join("; ")}; nenhuma alternativa foi escolhida]`;

/** Marcador de célula obrigatória ausente (linha preservada, nenhuma omissão). */
export const draftCellMark = (columnLabel: string): string => `[REVISAR: ${clean(columnLabel)} não informado]`;

/** Remissão a item que depende de decisão pendente (o alvo não pôde ser numerado). */
export const pendingXrefMark = (): string => "[REVISAR: remissão a item condicionado a decisão pendente]";

/**
 * MINUTA-REUSE-01 (D) — valor que veio do Perfil de Licitações e ainda não foi confirmado neste processo: aparece na minuta, identificado, e
 * mantém a emissão recusada. O mesmo marcador acompanha o trecho escolhido por uma decisão sugerida.
 */
export const profileSuggestionMark = (label: string): string => `[REVISAR: sugestão do Perfil de Licitações para ${clean(label)}; confirme neste processo]`;

export const labelOfVariable = labelOf;
