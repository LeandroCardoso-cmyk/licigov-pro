/**
 * ADMIN-UX-03 — estado do formulário "Dados da empresa" (puro, testável). Texto exibido com máscara; o servidor recebe e
 * grava só dígitos. "Alterações não salvas" = formulário diferente da base carregada do servidor.
 */
import {
  maskCep,
  maskCnpj,
  maskPhone,
  SUPPLIER_CONDITION_KEYS,
  SUPPLIER_PROFILE_FIELD_KEYS,
  type SupplierConditionKey,
  type SupplierProfileField,
  type SupplierProfileInput,
} from "@shared/supplierCompanyProfile";

export type SupplierForm = Record<SupplierProfileField, string> & { conditions: Record<SupplierConditionKey, string> };

type ProfileLike = Partial<Record<SupplierProfileField, string | null>> & {
  defaultConditions?: Partial<Record<SupplierConditionKey, string | null>> | null;
};

export function emptySupplierForm(): SupplierForm {
  const f = Object.fromEntries(SUPPLIER_PROFILE_FIELD_KEYS.map((k) => [k, ""])) as Record<SupplierProfileField, string>;
  const conditions = Object.fromEntries(SUPPLIER_CONDITION_KEYS.map((k) => [k, ""])) as Record<SupplierConditionKey, string>;
  return { ...f, conditions };
}

export function formFromProfile(profile: ProfileLike | null | undefined): SupplierForm {
  const f = emptySupplierForm();
  if (!profile) return f;
  for (const k of SUPPLIER_PROFILE_FIELD_KEYS) f[k] = profile[k] ?? "";
  f.cnpj = maskCnpj(f.cnpj);
  f.cep = maskCep(f.cep);
  f.phone = maskPhone(f.phone);
  for (const k of SUPPLIER_CONDITION_KEYS) f.conditions[k] = profile.defaultConditions?.[k] ?? "";
  return f;
}

/** Máscara aplicada durante a digitação, por campo. */
export function applyFieldMask(field: SupplierProfileField, value: string): string {
  if (field === "cnpj") return maskCnpj(value);
  if (field === "cep") return maskCep(value);
  if (field === "phone") return maskPhone(value);
  if (field === "uf") return value.toUpperCase().slice(0, 2);
  return value;
}

export function toProfileInput(form: SupplierForm): SupplierProfileInput {
  const out: SupplierProfileInput = {};
  for (const k of SUPPLIER_PROFILE_FIELD_KEYS) out[k] = form[k].trim() === "" ? null : form[k];
  out.defaultConditions = Object.fromEntries(SUPPLIER_CONDITION_KEYS.map((k) => [k, form.conditions[k].trim() === "" ? null : form.conditions[k]]));
  return out;
}

const norm = (v: string) => v.replace(/\s+/g, " ").trim();

/** Há edição a perder? Ignora diferenças só de espaços (o servidor apara). */
export function supplierFormDirty(form: SupplierForm, base: SupplierForm): boolean {
  if (SUPPLIER_PROFILE_FIELD_KEYS.some((k) => norm(form[k]) !== norm(base[k]))) return true;
  return SUPPLIER_CONDITION_KEYS.some((k) => form.conditions[k].trim() !== base.conditions[k].trim());
}

/** Condições padrão (do cadastro) → valores do formulário de proposta; null = empresa sem cadastro. */
export function conditionsForProposalForm(defaults: Partial<Record<SupplierConditionKey, string | null>> | null | undefined): Record<SupplierConditionKey, string> {
  return Object.fromEntries(SUPPLIER_CONDITION_KEYS.map((k) => [k, defaults?.[k] ?? ""])) as Record<SupplierConditionKey, string>;
}
