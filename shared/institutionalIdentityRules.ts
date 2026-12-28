/**
 * MINUTA-REUSE-01 (B) — regras ÚNICAS do CNPJ e do sítio eletrônico do órgão, usadas pelas telas e pelo servidor. O contrato é o mesmo que os
 * modelos exigem ao compor o documento (`valueTypes2`): o que passa aqui não interrompe a minuta depois. Puro.
 *
 * Ausência é permitida (o dado vira pendência); valor malformado, não. Nada é corrigido em silêncio: a mensagem diz o formato esperado.
 */
export const IDENTITY_SETTINGS_PLACE = "Configurações do órgão";

export const CNPJ_GUIDANCE = "CNPJ inválido. Confira os 14 dígitos, por exemplo 11.222.333/0001-81.";
export const WEBSITE_GUIDANCE = "Sítio eletrônico inválido. Informe o endereço completo, começando por https://, por exemplo https://www.municipio.uf.gov.br.";

/** Mesma expressão usada na composição dos documentos. */
export const HTTP_URL_RE = /^https?:\/\/[^\s<>"]+$/i;

export function isValidCnpjDigits(digits: string): boolean {
  if (!/^\d{14}$/.test(digits) || /^(\d)\1{13}$/.test(digits)) return false;
  const calc = (len: number): number => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((acc, w, i) => acc + w * Number(digits[i]), 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(digits[12]) && calc(13) === Number(digits[13]);
}

/** Aceita só dígitos e a pontuação usual do CNPJ: espaço ou texto no meio do número não é ignorado (a composição também o recusaria). */
export function isValidCnpj(value: string): boolean {
  const v = value.trim();
  return /^[\d.\-/]+$/.test(v) && isValidCnpjDigits(v.replace(/\D/g, ""));
}

/** Endereço completo com http(s) e domínio com ponto. O ponto só é exigido na ENTRADA: a composição aceita qualquer endereço http(s) já cadastrado. */
export function isValidWebsite(value: string): boolean {
  const v = value.trim();
  if (!HTTP_URL_RE.test(v)) return false;
  try { return /^[^.\s]+(\.[^.\s]+)+$/.test(new URL(v).hostname); } catch { return false; }
}

export type IdentityField = "cnpj" | "website";
export interface IdentityFieldIssue { readonly field: IdentityField; readonly message: string }

const RULES: ReadonlyArray<{ readonly field: IdentityField; readonly valid: (v: string) => boolean; readonly message: string }> = [
  { field: "cnpj", valid: isValidCnpj, message: CNPJ_GUIDANCE },
  { field: "website", valid: isValidWebsite, message: WEBSITE_GUIDANCE },
];

/** Valores malformados (vazio não é erro). */
export function identityFieldIssues(input: { readonly cnpj?: string | null; readonly website?: string | null }): IdentityFieldIssue[] {
  return RULES.flatMap(({ field, valid, message }) => {
    const v = input[field]?.trim();
    return v && !valid(v) ? [{ field, message }] : [];
  });
}

export interface IdentityChangeCheck {
  /** Valor novo malformado: a gravação inteira é recusada. */
  readonly refused: readonly IdentityFieldIssue[];
  /** Valor antigo malformado, não alterado agora: permanece como está e segue como pendência a corrigir. */
  readonly legacy: readonly IdentityFieldIssue[];
}

/** Só o que MUDOU é barrado: um cadastro antigo inválido não impede corrigir telefone, endereço ou rodapé. */
export function checkIdentityChange(
  input: { readonly cnpj?: string | null; readonly website?: string | null },
  current: { readonly cnpj?: string | null; readonly website?: string | null },
): IdentityChangeCheck {
  const issues = identityFieldIssues(input);
  const unchanged = (f: IdentityField): boolean => (input[f] ?? "").trim() === (current[f] ?? "").trim();
  return { refused: issues.filter((i) => !unchanged(i.field)), legacy: issues.filter((i) => unchanged(i.field)) };
}
