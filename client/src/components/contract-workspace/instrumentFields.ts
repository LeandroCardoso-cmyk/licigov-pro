/**
 * CONTRACTUAL-READINESS-01 (complemento) — lógica PURA do registro dos dados de um termo (aditivo/apostilamento) no Contract Workspace.
 * Reutiliza a conversão tipada e a DSL de condições da preparação do Edital (`@/lib/editalPreparation`): nenhuma segunda regra de valor.
 * O servidor é a autoridade (catálogo, tipos, CAS, RBAC, tenant); aqui só se decide o que mostrar e se monta a seção COMPLETA a enviar.
 */
import { buildSectionFields, evaluateCond, parseField, toFormValue, type Cond, type FormValue, type PrepField, type PrepSection, type SectionEdits } from "@/lib/editalPreparation";

export type InstrumentField = PrepField & { label: string; hint: string | null; clauseSwitch: boolean; suggestion?: FieldSuggestion };
/** Dado já registrado em outro lugar do sistema (servidor): com a origem, para a pessoa conferir e usar. */
export interface FieldSuggestion { status: "SUGERIDO" | "DIVERGENTE"; value: unknown; display: string; origin: string; nature: "REGISTRADO" | "CALCULADO"; note?: string; incomplete?: boolean }
export interface InstrumentSection { revision: number; fields: readonly InstrumentField[]; pendingRequired: number }

const isAbsent = (v: unknown): boolean => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

/** Fatos AO VIVO (por nome de variável): o registrado, sobreposto pelo que a pessoa está digitando (quando válido). */
export function liveFacts(facts: Readonly<Record<string, unknown>>, sections: readonly InstrumentSection[], edits: Readonly<Record<string, SectionEdits>>, keyOf: (i: number) => string): Record<string, unknown> {
  const out: Record<string, unknown> = { ...facts };
  sections.forEach((s, i) => {
    const e = edits[keyOf(i)] ?? {};
    for (const f of s.fields) {
      if (!Object.prototype.hasOwnProperty.call(e, f.path)) continue;
      const r = parseField(f, e[f.path]);
      if (r.ok) { if (r.value === undefined) delete out[f.name]; else out[f.name] = r.value; }
    }
  });
  return out;
}

export type FieldVisibility = "SHOWN" | "HIDDEN";
/**
 * Condicional cujas variáveis são todas conhecidas nesta tela ⇒ mostrada só quando a condição vale (ex.: campos da prorrogação só com a
 * cláusula de prorrogação = Sim). Condicional que depende de dado de FORA desta tela ⇒ mostrada como opcional, com o "exigido quando…".
 */
export function visibility(f: InstrumentField, known: ReadonlySet<string>, facts: Readonly<Record<string, unknown>>): FieldVisibility {
  if (!f.conditional || !f.requiredWhen) return "SHOWN";
  if (!f.requiredWhenVariables.every((v) => known.has(v))) return "SHOWN";
  return evaluateCond(f.requiredWhen as Cond, facts) ? "SHOWN" : "HIDDEN";
}

/** Exigido AGORA: obrigatório, ou condicional cuja condição vale com os fatos ao vivo. */
export function requiredNow(f: InstrumentField, known: ReadonlySet<string>, facts: Readonly<Record<string, unknown>>): boolean {
  if (f.required) return true;
  if (!f.conditional || !f.requiredWhen || !f.requiredWhenVariables.every((v) => known.has(v))) return false;
  return evaluateCond(f.requiredWhen as Cond, facts);
}

/** Campos exigidos agora e ainda sem valor (registrado ou digitado): o que falta para a minuta sair sem [REVISAR]. */
export function missingNow(section: InstrumentSection, edits: SectionEdits, known: ReadonlySet<string>, facts: Readonly<Record<string, unknown>>): InstrumentField[] {
  return section.fields.filter((f) => {
    if (!requiredNow(f, known, facts)) return false;
    if (Object.prototype.hasOwnProperty.call(edits, f.path)) {
      const r = parseField(f, edits[f.path]);
      return !r.ok || isAbsent(r.value);
    }
    return !f.hasValue;
  });
}

/** Seção COMPLETA a enviar (o servidor substitui a seção declarada): campos tocados + valores já registrados dos demais (inclusive ocultos). */
export function sectionPayload(section: InstrumentSection, edits: SectionEdits): { fields: Record<string, unknown>; errors: Record<string, string> } {
  const prep: PrepSection = { source: "PROCESS", scope: "PROCESS", fields: section.fields, pendingRequired: section.pendingRequired };
  return buildSectionFields(prep, edits);
}

/** Houve edição real (valor diferente do registrado) — evita gravação sem mudança e confirmação redundante. */
export function hasChanges(section: InstrumentSection, edits: SectionEdits): boolean {
  return section.fields.some((f) => {
    if (!Object.prototype.hasOwnProperty.call(edits, f.path)) return false;
    const r = parseField(f, edits[f.path]);
    return r.ok && JSON.stringify(r.value ?? null) !== JSON.stringify(f.hasValue ? f.currentValue : null);
  });
}

/**
 * Campos VISÍVEIS ainda em branco cujo dado já existe no sistema: preenchidos de uma vez no formulário (nada é gravado até a pessoa registrar).
 * O que já tem valor — registrado ou digitado — e o que diverge ficam de fora: só um a um, por escolha. Quadro que ainda exige completar (ex.: preço
 * contratado) também: em lote, ele impediria registrar os demais.
 */
export function usableSuggestions(fields: readonly InstrumentField[], edits: SectionEdits): InstrumentField[] {
  return fields.filter((f) => f.suggestion?.status === "SUGERIDO" && !f.suggestion.incomplete && !f.hasValue && !Object.prototype.hasOwnProperty.call(edits, f.path));
}
export const suggestionFormValue = (f: InstrumentField): FormValue => toFormValue(f, f.suggestion!.value);

/** Recusa do servidor que pede confirmação explícita (edição manual seria substituída; nunca sobrescrita silenciosa). */
export const isHumanEditOverwrite = (message: string | undefined): boolean => !!message && /HUMAN_EDIT_WOULD_BE_OVERWRITTEN/.test(message);

/** Mensagem para o servidor público: sem prefixos de código interno ("CODIGO_INTERNO: …") nem códigos entre parênteses. */
export function plainMessage(message: string | undefined): string | undefined {
  if (!message) return message;
  const t = message.replace(/^(?:[A-Z]{2,}(?:_[A-Z0-9]+)+:\s*)+/, "").replace(/\s*\((?:[A-Z]{2,}(?:_[A-Z0-9]+)+(?:,\s*)?)+\)/g, "").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : message;
}

export type { FormValue, SectionEdits };
