/**
 * LICIGOV-FAST MINUTA PRIMEIRO — dado já registrado em outro ponto do processo entra na primeira MINUTA sem um clique por campo.
 *
 * Gancho único: cada domínio lê os próprios registros e devolve fatos com origem; aqui só se preenche o caminho AUSENTE. Regras:
 *  - vale só na composição e na inspeção da minuta. A emissão nunca chama este serviço e continua exigindo o registro governado;
 *  - valor registrado sempre prevalece; divergência não é resolvida aqui;
 *  - só entra variável que o modelo alcança e que se aplica à configuração registrada (`requiredWhen` verdadeiro). Um fato sem lugar no
 *    documento não teria campo para ser registrado e deixaria a emissão recusada para sempre por fonte divergente;
 *  - decisão, valor derivado de autoridade própria, citação de documento e valor fora do contrato do catálogo são descartados;
 *  - nada é gravado. O que entrou é devolvido com rótulo e origem, para a tela mostrar e pedir o registro antes da emissão.
 */
import { serviceLogger } from "../observabilityService";
import { conditionVariables, evaluateCondition2 } from "../../domain/institutionalTemplates/conditionalDsl2";
import { readCatalogPath } from "../../domain/institutionalTemplates/composerShared";
import { ALWAYS_DERIVED } from "../../domain/institutionalTemplates/certameAuthority";
import { canonicalProjectedPaths } from "../../domain/institutionalTemplates/canonicalProjectionPolicy";
import type { AppliedDraftFact, CanonicalSourceSnapshot } from "../../domain/institutionalTemplates/composer";
import { operationalLabel } from "../../domain/institutionalTemplates/operationalLabels";
import { normalizeTableRowsForDraft, normalizeValue2 } from "../../domain/institutionalTemplates/valueTypes2";
import type { VariableCatalog2, VariableDef2, VariableSource2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { domainDraftFacts } from "./draftFacts.domains";
import { procurementDraftFacts } from "./draftFacts.procurement";
import { setNestedIfAbsent } from "./editalContextReuse";

const log = serviceLogger("DraftFacts");

export interface DraftFactQuery {
  readonly organizationId: number;
  readonly subjectId: string;
  readonly documentKind: string;
  readonly catalog: VariableCatalog2;
  /** Sujeitos já pinados por pessoa (contrato, termo, parecer); o provedor não escolhe outro. */
  readonly subjects?: { readonly contractId?: string; readonly legalOpinionId?: string; readonly addendumId?: string; readonly apostilleId?: string };
}

export interface DraftFact {
  readonly source: VariableSource2;
  readonly path: string;
  readonly value: unknown;
  /** Onde o dado foi registrado, em linguagem do servidor (ex.: "Proposta escolhida — Fornecedora X"). */
  readonly origin: string;
  /** MINUTA-REUSE-01 (D) — padrão do Perfil: preenche também decisão, porque aparece identificado e só vale depois de confirmado no processo. */
  readonly suggestion?: true;
}

/** Provedor de um domínio: só leitura, restrito ao órgão, e `[]` quando o documento não é dele. */
export type DraftFactProvider = (query: DraftFactQuery) => Promise<readonly DraftFact[]>;

const PROVIDERS: readonly DraftFactProvider[] = [procurementDraftFacts, domainDraftFacts];
const FILLABLE_SOURCES: ReadonlySet<VariableSource2> = new Set(["PROCESS", "CONTRACT", "TR", "LIFECYCLE", "PRICE_RESEARCH", "CERTAME_CONFIG"]);

export async function loadDraftFacts(query: DraftFactQuery): Promise<readonly DraftFact[]> {
  return (await Promise.all(PROVIDERS.map((provider) => provider(query).catch((e: unknown) => {
    // Leitura auxiliar: se falhar, o dado fica como pendência na minuta em vez de impedir a elaboração.
    log.warn("draft_facts_unavailable", { organizationId: query.organizationId, subjectId: query.subjectId, documentKind: query.documentKind, error: e instanceof Error ? e.message : "erro" });
    return [];
  })))).flat();
}

/** Valor no contrato do catálogo. Quadro com célula obrigatória vazia mantém as linhas: a célula vira pendência na minuta, como no quadro de itens. */
function draftValue(def: VariableDef2, raw: unknown): unknown {
  const strict = normalizeValue2(def, raw);
  if (strict.ok) return strict.value;
  if (def.type !== "table") return undefined;
  const rows = normalizeTableRowsForDraft(def.columns ?? [], raw);
  return rows.ok ? rows.value : undefined;
}

/** A variável condicional se aplica ao que já está REGISTRADO? Decisão ausente ⇒ não se aplica ainda (nenhum ramo é presumido). */
function applies(def: VariableDef2, byName: ReadonlyMap<string, VariableDef2>, sources: Partial<Record<VariableSource2, CanonicalSourceSnapshot>>): boolean {
  if (!def.requiredWhen) return true;
  const values: Record<string, unknown> = {};
  for (const name of conditionVariables(def.requiredWhen)) {
    const control = byName.get(name);
    const raw = control ? readCatalogPath(sources[control.source]?.data ?? {}, control.path) : undefined;
    const value = control && raw !== undefined && raw !== null ? normalizeValue2(control, raw) : undefined;
    if (value?.ok) values[name] = value.value;
  }
  return evaluateCondition2(def.requiredWhen, values, `vars.${def.name}.requiredWhen`).result;
}

/** Preenche os caminhos ausentes das fontes PEDIDAS e anota, por fonte, o que entrou. Pura sobre os fatos já lidos. */
export function withDraftFacts(
  organizationId: number, catalog: VariableCatalog2, sources: Partial<Record<VariableSource2, CanonicalSourceSnapshot>>,
  requested: readonly VariableSource2[], facts: readonly DraftFact[],
  /** Variáveis que o modelo alcança; sem a lista, todo o catálogo. */
  reached?: ReadonlySet<string>,
): Partial<Record<VariableSource2, CanonicalSourceSnapshot>> {
  const out = { ...sources };
  const defs = new Map((catalog.vars as readonly VariableDef2[]).map((v) => [`${v.source}|${v.path}`, v] as const));
  const byName = new Map([...defs.values()].map((v) => [v.name, v] as const));
  for (const source of requested) {
    if (!FILLABLE_SOURCES.has(source)) continue;
    const canonical = canonicalProjectedPaths(catalog.vars, source);
    const data = structuredClone((sources[source]?.data ?? {}) as Record<string, unknown>);
    const applied: AppliedDraftFact[] = [];
    for (const fact of facts) {
      const def = fact.source === source ? defs.get(`${source}|${fact.path}`) : undefined;
      if (!def || def.type === "document_ref" || canonical.has(fact.path) || (!fact.suggestion && (fact.path.startsWith("decisoes.") || ALWAYS_DERIVED(def.name)))) continue;
      if ((reached && !reached.has(def.name)) || !applies(def, byName, sources)) continue;
      const value = draftValue(def, fact.value);
      if (value === undefined || !setNestedIfAbsent(data, fact.path, value)) continue;
      applied.push({ variable: def.name, label: operationalLabel(def), origin: fact.origin, ...(fact.suggestion ? { suggestion: true as const } : {}) });
    }
    if (applied.length) out[source] = { organizationId, data, draftFacts: applied };
  }
  return out;
}
