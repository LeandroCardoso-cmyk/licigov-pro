/**
 * Unidades da Federação (27) — siglas e nomes oficiais do IBGE.
 *
 * Fonte compartilhada entre cliente e servidor (ADMIN-UX-02, UX-05). Os municípios ficam
 * num snapshot separado (`ibgeMunicipios.json`), carregado sob demanda por `municipalities.ts`.
 */
export const BRAZILIAN_STATES = [
  { uf: "AC", name: "Acre" },
  { uf: "AL", name: "Alagoas" },
  { uf: "AP", name: "Amapá" },
  { uf: "AM", name: "Amazonas" },
  { uf: "BA", name: "Bahia" },
  { uf: "CE", name: "Ceará" },
  { uf: "DF", name: "Distrito Federal" },
  { uf: "ES", name: "Espírito Santo" },
  { uf: "GO", name: "Goiás" },
  { uf: "MA", name: "Maranhão" },
  { uf: "MT", name: "Mato Grosso" },
  { uf: "MS", name: "Mato Grosso do Sul" },
  { uf: "MG", name: "Minas Gerais" },
  { uf: "PA", name: "Pará" },
  { uf: "PB", name: "Paraíba" },
  { uf: "PR", name: "Paraná" },
  { uf: "PE", name: "Pernambuco" },
  { uf: "PI", name: "Piauí" },
  { uf: "RJ", name: "Rio de Janeiro" },
  { uf: "RN", name: "Rio Grande do Norte" },
  { uf: "RS", name: "Rio Grande do Sul" },
  { uf: "RO", name: "Rondônia" },
  { uf: "RR", name: "Roraima" },
  { uf: "SC", name: "Santa Catarina" },
  { uf: "SP", name: "São Paulo" },
  { uf: "SE", name: "Sergipe" },
  { uf: "TO", name: "Tocantins" },
] as const;

export type BrazilianUf = (typeof BRAZILIAN_STATES)[number]["uf"];

const UF_SET: ReadonlySet<string> = new Set(BRAZILIAN_STATES.map((s) => s.uf));

export function isBrazilianUf(value: unknown): value is BrazilianUf {
  return typeof value === "string" && UF_SET.has(value);
}

export function brazilianStateName(uf: string | null | undefined): string | null {
  if (!uf) return null;
  return BRAZILIAN_STATES.find((s) => s.uf === uf.toUpperCase())?.name ?? null;
}
