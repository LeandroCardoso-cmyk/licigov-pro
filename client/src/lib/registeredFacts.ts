/**
 * LG-OVERNIGHT-C3-FAST-DOMAINS-01 — lógica PURA do reaproveitamento de dados já registrados (Contratação Direta e contrato). O servidor calcula as
 * sugestões e a origem; aqui só se decide o que vem marcado e se monta a seção COMPLETA a registrar pela rota governada existente.
 */
export interface FactSuggestion {
  readonly name: string; readonly label: string; readonly source: string; readonly path: string; readonly status: "SUGERIDO" | "DIVERGENTE"; readonly value: unknown; readonly display: string;
  readonly origin: string; readonly nature: "REGISTRADO" | "CALCULADO"; readonly note?: string; readonly registeredDisplay?: string; readonly incomplete?: boolean;
}
export interface RegisteredFactsView {
  readonly catalogVersion: string; readonly revision: number | null; readonly currentFields: Readonly<Record<string, unknown>>; readonly suggestions: readonly FactSuggestion[];
}

/** Só o que está em branco vem marcado; divergência nunca é pré-marcada — trocar um valor já registrado é escolha explícita. */
export const defaultChecked = (s: FactSuggestion): boolean => s.status === "SUGERIDO" && !s.incomplete;
export const isChecked = (s: FactSuggestion, chosen: Readonly<Record<string, boolean>>): boolean => !s.incomplete && (chosen[s.path] ?? defaultChecked(s));

/** Seção a registrar: valores atuais preservados + os escolhidos. `null` = nada escolhido. */
export function registeredFactsPayload(view: RegisteredFactsView, chosen: Readonly<Record<string, boolean>>): { fields: Record<string, unknown>; note: string; count: number } | null {
  const picked = view.suggestions.filter((s) => isChecked(s, chosen));
  if (view.revision === null || picked.length === 0) return null;
  const origins = [...new Set(picked.map((s) => s.origin))].join("; ");
  return {
    fields: { ...view.currentFields, ...Object.fromEntries(picked.map((s) => [s.path, s.value])) },
    note: `Dados reaproveitados de registros existentes (${picked.length}): ${origins}`.slice(0, 1900), count: picked.length,
  };
}
