/**
 * Visão dos campos que a pessoa informa nos termos e nos contratos (rótulo operacional, exigência, valor registrado e, quando existir, o mesmo dado
 * já registrado em outro lugar). Compartilhada por `contractInstrumentFieldsService` (aditivo/apostilamento) e `registeredFactsService` (minuta e
 * extinção): uma só regra de "quais dados do CONTRATO a pessoa informa".
 */
import type { FactSuggestion } from "../domain/registeredFacts";
import { isCanonicalProjection } from "../domain/institutionalTemplates/canonicalProjectionPolicy";
import { ALWAYS_DERIVED } from "../domain/institutionalTemplates/certameAuthority";
import type { VariableDef2 } from "../domain/institutionalTemplates/variableCatalog2";
import { CONTRACT_CANONICAL_PATHS } from "./institutionalTemplates/adapters/canonicalSources";
import { describeVariable } from "./institutionalTemplates/editalPreparationService";

type Describe = ReturnType<typeof describeVariable>;
export type InstrumentFieldView = Describe & {
  readonly label: string;
  /** "exigido quando…" em linguagem operacional (condicional do catálogo). */
  readonly hint: string | null;
  readonly hasValue: boolean;
  readonly currentValue?: unknown;
  readonly class: "PROCESS_DECISION";
  readonly rule: "INSTRUMENT" | "CONTRACT_SUBJECT";
  readonly status: "DECIDED" | "PENDING" | "OPTIONAL";
  readonly editable: true;
  /** Decisão (Sim/Não) que liga cláusulas do termo — mostrada antes dos campos que dela dependem. */
  readonly clauseSwitch: boolean;
  /** O mesmo dado já registrado em outro lugar do sistema (com a origem). Só leitura: a pessoa confere, usa e registra. */
  readonly suggestion?: FactSuggestion;
};
export interface InstrumentFieldsSection {
  /** `expectedRevision` (CAS) do registro governado; 0 = nenhum registro ainda. */
  readonly revision: number;
  readonly fields: readonly InstrumentFieldView[];
  readonly pendingRequired: number;
}
/** Texto operacional: sem notas de curadoria (colchetes, códigos internos em CAIXA_ALTA, observações sobre o "mestre"). */
export function operationalText(raw: string): string {
  let t = raw.split(" — ")[0].split(";")[0];
  t = t.replace(/\[[^\]]*\]?/g, " ")
    .replace(/\(([^()]*)\)/g, (m, inner: string) => (/[A-Z]{2,}_[A-Z_]+|mestre|nasce desativad|PENDÊNCIA/i.test(inner) ? "" : m))
    .replace(/\b[A-Z]{2,}(?:_[A-Z0-9]+)+\b/g, " ");
  if ((t.match(/\(/g) ?? []).length > (t.match(/\)/g) ?? []).length) t = t.slice(0, t.lastIndexOf("("));
  t = t.replace(/:\s*(?:[A-ZÀ-Ú]{3,}\s*){2,}$/u, "");   // ex.: ": PADRÃO ATIVO" (nota de curadoria, não pergunta)
  return t.replace(/\s{2,}/g, " ").replace(/\s+([,.:])/g, "$1").replace(/[\s,;:—-]+$/u, "").trim();
}

/** Rótulo operacional a partir do PRÓPRIO catálogo (o catálogo publicado não muda): sem notas técnicas de curadoria. */
export function operationalLabel(v: VariableDef2, described?: Describe): string {
  const raw = (v.description ?? "").trim();
  let label = operationalText(described?.description?.trim() ?? raw.split("[")[0]);
  if (!label && raw.startsWith("[")) {
    // "[Ato — preenchido por pessoa; finalidade do aditivo em uma frase; …; TA_X]" ⇒ "Finalidade do aditivo em uma frase"
    const parts = raw.replace(/^\[|\]$/g, "").split(";").map((x) => x.trim());
    label = operationalText((parts[0]?.startsWith("Ato") ? parts[1] : parts[0]) ?? "");
  }
  if (!label) label = v.name;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** "Exigido quando…" com os MESMOS rótulos operacionais (nunca a descrição técnica bruta do catálogo). */
export function operationalHint(v: VariableDef2, catalog: { vars: readonly VariableDef2[] }): string | null {
  if (!v.requiredWhen) return null;
  const labelOf = (name: string) => { const d = catalog.vars.find((x) => x.name === name); return d ? operationalLabel(d) : name; };
  const valueText = (x: unknown) => (x === true ? "Sim" : x === false ? "Não" : String(x));
  const c = v.requiredWhen as { op: string; var?: string; value?: unknown; values?: readonly unknown[]; of?: unknown };
  if (c.op === "eq" && c.var) return `${labelOf(c.var)}: ${valueText(c.value)}`;
  if (c.op === "in" && c.var && c.values) return `${labelOf(c.var)}: ${c.values.map(valueText).join(" ou ")}`;
  if (c.op === "present" && c.var) return `${labelOf(c.var)} informado(a)`;
  const vars = describeVariable(v).requiredWhenVariables;
  return vars.length ? `combinação de: ${vars.map(labelOf).join("; ")}` : null;
}

const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

export function fieldViews(defs: readonly VariableDef2[], values: Readonly<Record<string, unknown>>, catalog: { vars: readonly VariableDef2[] }, rule: InstrumentFieldView["rule"], suggestions: readonly FactSuggestion[] = []): InstrumentFieldView[] {
  return defs.map((v) => {
    const d = describeVariable(v);
    const value = values[v.path];
    const hasValue = !isEmpty(value);
    const suggestion = suggestions.find((x) => x.name === v.name);
    return {
      ...d, label: operationalLabel(v, d), hint: operationalHint(v, catalog), hasValue, ...(hasValue ? { currentValue: value } : {}),
      class: "PROCESS_DECISION", rule, status: hasValue ? "DECIDED" : v.required ? "PENDING" : "OPTIONAL", editable: true,
      clauseSwitch: v.type === "boolean" && v.name.startsWith("decisao."),
      ...(suggestion ? { suggestion } : {}),
    };
  });
}

/** Dados do CONTRATO que pessoa informa (contratado, garantia, histórico): nunca os da própria linha do contrato nem a sequência do termo. */
export function contractOwnedDefs(vars: readonly VariableDef2[]): VariableDef2[] {
  const owned = new Set<string>([...CONTRACT_CANONICAL_PATHS, "instrumento.sequencia"]);
  return vars.filter((v) => v.source === "CONTRACT" && !owned.has(v.path) && v.type !== "document_ref" && !isCanonicalProjection(v.name) && !ALWAYS_DERIVED(v.name));
}

export function contractOwnedFieldViews(catalog: { vars: readonly VariableDef2[] }, values: Readonly<Record<string, unknown>>, suggestions: readonly FactSuggestion[]): { fields: InstrumentFieldView[]; facts: Record<string, unknown> } {
  const defs = contractOwnedDefs(catalog.vars);
  const facts: Record<string, unknown> = {};
  for (const v of defs) if (!isEmpty(values[v.path])) facts[v.name] = values[v.path];
  return { fields: fieldViews(defs, values, catalog, "CONTRACT_SUBJECT", suggestions.filter((x) => x.source === "CONTRACT")), facts };
}
