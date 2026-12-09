/**
 * ADMIN-UX-03 — identidade empresarial do FORNECEDOR (a empresa dona do LiciGov Pro), cadastrada uma vez no Control
 * Center e reaproveitada nos documentos comerciais (proposta). NÃO é o cliente comercial (órgão que compra) nem a
 * organização institucional (tenant): nunca é replicada por organização.
 *
 * Regras puras (servidor e tela usam as mesmas):
 * - validação PROPORCIONAL: só razão social e CNPJ são exigidos; o resto é opcional, mas validado quando informado;
 * - nada é inventado: campo vazio fica nulo e os documentos mostram "não informado";
 * - condições comerciais padrão são SUGESTÕES editáveis que pré-preenchem documentos novos — nunca cláusulas impostas.
 */
import { isBrazilianUf } from "./geo/brazilianStates";

export const digitsOnly = (v: string | null | undefined): string => (v ?? "").replace(/\D/g, "");

export function isValidCnpj(raw: string | null | undefined): boolean {
  const d = digitsOnly(raw);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((acc, w, i) => acc + Number(d[i]) * w, 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

/** Máscaras de digitação (apresentação; o servidor grava só dígitos). */
export function maskCnpj(v: string): string {
  const d = digitsOnly(v).slice(0, 14);
  return d
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
}
export function maskCep(v: string): string {
  const d = digitsOnly(v).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}
export function maskPhone(v: string): string {
  const d = digitsOnly(v).slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : "";
  const ddd = d.slice(0, 2);
  const rest = d.slice(2);
  if (rest.length <= 4) return `(${ddd}) ${rest}`;
  const split = rest.length === 9 ? 5 : 4;
  return `(${ddd}) ${rest.slice(0, split)}-${rest.slice(split)}`;
}

export const SUPPLIER_CONDITION_KEYS = ["payment", "implementation", "training", "support", "maintenance", "notes"] as const;
export type SupplierConditionKey = (typeof SUPPLIER_CONDITION_KEYS)[number];
export const SUPPLIER_CONDITION_LABELS: Readonly<Record<SupplierConditionKey, string>> = {
  payment: "Condições de pagamento",
  implementation: "Implantação",
  training: "Treinamento",
  support: "Suporte e atendimento",
  maintenance: "Manutenção e atualizações",
  notes: "Observações",
};
export const SUPPLIER_CONDITION_MAX = 2_000;
export type CommercialConditions = Readonly<Record<SupplierConditionKey, string | null>>;

/** Condições normalizadas: texto aparado, vazio ⇒ null, chaves desconhecidas descartadas. */
export function normalizeConditions(raw: Partial<Record<string, string | null | undefined>> | null | undefined): CommercialConditions {
  const out = {} as Record<SupplierConditionKey, string | null>;
  for (const k of SUPPLIER_CONDITION_KEYS) {
    const v = raw?.[k];
    const t = typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "";
    out[k] = t ? t.slice(0, SUPPLIER_CONDITION_MAX) : null;
  }
  return out;
}
export const hasAnyCondition = (c: CommercialConditions | null | undefined): boolean => !!c && SUPPLIER_CONDITION_KEYS.some((k) => c[k] !== null);

export function parseConditionsJson(json: string | null | undefined): CommercialConditions | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as unknown;
    return v && typeof v === "object" ? normalizeConditions(v as Record<string, string>) : null;
  } catch {
    return null;
  }
}

/** Campos de identidade (texto livre), com limite e rótulo. */
export const SUPPLIER_PROFILE_FIELDS = {
  legalName: { label: "Razão social", max: 200 },
  tradeName: { label: "Nome fantasia", max: 200 },
  cnpj: { label: "CNPJ", max: 18 },
  legalRepName: { label: "Representante legal", max: 160 },
  legalRepRole: { label: "Cargo do representante", max: 120 },
  cep: { label: "CEP", max: 9 },
  street: { label: "Logradouro", max: 200 },
  streetNumber: { label: "Número", max: 20 },
  complement: { label: "Complemento", max: 120 },
  district: { label: "Bairro", max: 120 },
  city: { label: "Município", max: 120 },
  uf: { label: "UF", max: 2 },
  commercialEmail: { label: "E-mail comercial", max: 254 },
  phone: { label: "Telefone", max: 20 },
  website: { label: "Site", max: 254 },
} as const;
export type SupplierProfileField = keyof typeof SUPPLIER_PROFILE_FIELDS;
export const SUPPLIER_PROFILE_FIELD_KEYS = Object.keys(SUPPLIER_PROFILE_FIELDS) as SupplierProfileField[];

export type SupplierProfileInput = Partial<Record<SupplierProfileField, string | null>> & {
  defaultConditions?: Partial<Record<SupplierConditionKey, string | null>> | null;
};

export interface SupplierProfileValues {
  legalName: string;
  tradeName: string | null;
  cnpj: string;
  legalRepName: string | null;
  legalRepRole: string | null;
  cep: string | null;
  street: string | null;
  streetNumber: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  uf: string | null;
  commercialEmail: string | null;
  phone: string | null;
  website: string | null;
  defaultConditions: CommercialConditions;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const WEBSITE = /^https?:\/\/[^\s/$.?#][^\s]*\.[^\s]{2,}$/i;

/** Validação única (servidor = autoridade; tela = retorno imediato). Erros por campo, em pt-BR. */
export function validateSupplierProfile(raw: SupplierProfileInput):
  | { ok: true; value: SupplierProfileValues }
  | { ok: false; errors: Partial<Record<SupplierProfileField, string>> } {
  const errors: Partial<Record<SupplierProfileField, string>> = {};
  const text = (k: SupplierProfileField): string | null => {
    const v = raw[k];
    const t = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
    if (!t) return null;
    if (t.length > SUPPLIER_PROFILE_FIELDS[k].max) errors[k] = `${SUPPLIER_PROFILE_FIELDS[k].label}: no máximo ${SUPPLIER_PROFILE_FIELDS[k].max} caracteres.`;
    return t;
  };
  const legalName = text("legalName");
  if (!legalName || legalName.length < 3) errors.legalName = "Informe a razão social (mínimo 3 caracteres).";
  const cnpjDigits = digitsOnly(raw.cnpj);
  if (!cnpjDigits) errors.cnpj = "Informe o CNPJ da empresa.";
  else if (!isValidCnpj(cnpjDigits)) errors.cnpj = "CNPJ inválido (confira os dígitos verificadores).";
  const cepDigits = digitsOnly(raw.cep);
  if (cepDigits && cepDigits.length !== 8) errors.cep = "CEP deve ter 8 dígitos.";
  const uf = text("uf")?.toUpperCase() ?? null;
  if (uf && !isBrazilianUf(uf)) errors.uf = "UF inválida.";
  const email = text("commercialEmail")?.toLowerCase() ?? null;
  if (email && !EMAIL.test(email)) errors.commercialEmail = "E-mail inválido.";
  const phoneDigits = digitsOnly(raw.phone);
  if (phoneDigits && (phoneDigits.length < 10 || phoneDigits.length > 11)) errors.phone = "Telefone com DDD: 10 ou 11 dígitos.";
  let website = text("website");
  if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
  if (website && !WEBSITE.test(website)) errors.website = "Site inválido (ex.: https://www.empresa.com.br).";
  else if (website && website.length > SUPPLIER_PROFILE_FIELDS.website.max) errors.website = `Site com no máximo ${SUPPLIER_PROFILE_FIELDS.website.max} caracteres (incluindo https://).`;
  const value: SupplierProfileValues = {
    legalName: legalName ?? "",
    tradeName: text("tradeName"),
    cnpj: cnpjDigits,
    legalRepName: text("legalRepName"),
    legalRepRole: text("legalRepRole"),
    cep: cepDigits || null,
    street: text("street"),
    streetNumber: text("streetNumber"),
    complement: text("complement"),
    district: text("district"),
    city: text("city"),
    uf,
    commercialEmail: email,
    phone: phoneDigits || null,
    website,
    defaultConditions: normalizeConditions(raw.defaultConditions ?? null),
  };
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
}

/** Endereço em uma linha, só com o que foi informado; null quando nada foi informado. */
export function formatSupplierAddress(p: Pick<SupplierProfileValues, "street" | "streetNumber" | "complement" | "district" | "city" | "uf" | "cep">): string | null {
  const first = [p.street, p.streetNumber].filter(Boolean).join(", ");
  const parts = [first || null, p.complement, p.district, [p.city, p.uf].filter(Boolean).join("/") || null, p.cep ? `CEP ${maskCep(p.cep)}` : null]
    .filter((x): x is string => !!x);
  return parts.length ? parts.join(" — ") : null;
}

/**
 * Snapshot da identidade do fornecedor congelado na PROPOSTA quando ela é enviada (replay: o PDF de proposta enviada ou
 * aceita usa este snapshot, nunca o cadastro vigente). `profile: null` = empresa sem cadastro no momento do envio.
 */
export interface SupplierIssuerSnapshot {
  readonly schema: 1;
  readonly capturedAt: string;
  readonly profileRowVersion: number | null;
  readonly profile: Omit<SupplierProfileValues, "defaultConditions"> | null;
  readonly logo: { readonly fileKey: string; readonly sha256: string; readonly mimeType: string } | null;
}

export function parseIssuerSnapshot(json: string | null | undefined): SupplierIssuerSnapshot | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as SupplierIssuerSnapshot;
    return v && v.schema === 1 ? v : null;
  } catch {
    return null;
  }
}
