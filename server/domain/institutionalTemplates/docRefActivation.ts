/**
 * PORT-04 — quais documentos citados por `docRef` a configuração ATUAL do processo alcança.
 *
 * A mesma semântica de `requiredWhen` nas citações em linha: referência fora de ramo é sempre exigida; referência que só existe dentro de
 * `conditional`/`choice` é exigida quando o ramo vale. As condições são resolvidas pelo PRÓPRIO composer (`resolveTemplateVariables2` e
 * `evaluateCondition2`), sobre as fontes que as alimentam: nenhuma segunda regra de avaliação. Decisão ainda não registrada ⇒ `PENDING`:
 * nenhum ramo é presumido e nenhum documento é pedido nem fixado por conta dela.
 * Puro e determinístico (sem I/O).
 */
import { templateRequirements2, type DocRefGuard, type DocRefKind2, type TemplateAST2 } from "./ast2";
import type { CanonicalSourceSnapshot } from "./composer";
import { resolveTemplateVariables2 } from "./composer2";
import { conditionVariables, evaluateCondition2 } from "./conditionalDsl2";
import type { ModelRules } from "./modelRules";
import { controlVariables2 } from "./progressiveDraft";
import type { OrgId } from "./types";
import type { VariableCatalog2, VariableSource2 } from "./variableCatalog2";

export type DocRefActivation = "ACTIVE" | "INACTIVE" | "PENDING";
export type DocRefActivationMap = Readonly<Partial<Record<DocRefKind2, DocRefActivation>>>;

const guardVariables = (g: DocRefGuard): string[] => [g.when, ...(g.siblings ?? [])].flatMap((c) => conditionVariables(c));

/** Variáveis de que dependem as referências condicionais (vazio ⇒ o modelo só tem referências incondicionais). */
export function docRefGuardVariables(ast: TemplateAST2): string[] {
  const r = templateRequirements2(ast.root);
  return [...new Set(r.docRefs.filter((d) => !r.unconditionalDocRefKinds.includes(d.kind)).flatMap((d) => d.guards.flatMap(guardVariables)))].sort();
}

export function docRefActivation(
  organizationId: OrgId, ast: TemplateAST2, catalog: VariableCatalog2, sources: Partial<Readonly<Record<VariableSource2, CanonicalSourceSnapshot>>>, rules?: ModelRules,
): DocRefActivationMap {
  const reqs = templateRequirements2(ast.root);
  const out: Partial<Record<DocRefKind2, DocRefActivation>> = Object.fromEntries(reqs.unconditionalDocRefKinds.map((k) => [k, "ACTIVE"]));
  const conditional = reqs.docRefs.filter((d) => !reqs.unconditionalDocRefKinds.includes(d.kind));
  if (!conditional.length) return out;
  const resolved = resolveTemplateVariables2(organizationId, catalog, docRefGuardVariables(ast), sources, { controls: controlVariables2(ast, catalog, rules) });
  // Valor fora do contrato: nada é escolhido aqui; a composição recusa com o mesmo motivo.
  const pendingVars = new Set(resolved.ok ? resolved.value.gaps.pendingDecisions : []);
  const values = resolved.ok ? resolved.value.values : {};
  const stateOf = (guards: readonly DocRefGuard[]): DocRefActivation => {
    if (!resolved.ok) return "PENDING";
    let pending = false;
    for (const g of guards) {
      if (guardVariables(g).some((v) => pendingVars.has(v))) { pending = true; continue; }
      if (evaluateCondition2(g.when, values, "docRef.when").result !== g.expect) return "INACTIVE";
    }
    return pending ? "PENDING" : "ACTIVE";
  };
  const RANK: Readonly<Record<DocRefActivation, number>> = { INACTIVE: 0, PENDING: 1, ACTIVE: 2 };
  for (const d of conditional) {
    const s = stateOf(d.guards);
    const prev = out[d.kind];
    if (!prev || RANK[s] > RANK[prev]) out[d.kind] = s;
  }
  return out;
}
