/**
 * Natureza do objeto para a dispensa em razão do valor (Lei 14.133/2021, art. 75, I e II). Define o inciso aplicável:
 * obras/serviços de engenharia e manutenção de veículos ⇒ inciso I; compras e outros serviços ⇒ inciso II.
 * Opcional: sem natureza, o sistema registra pendência (nenhum limite é presumido).
 */
export const ART75_NATURE_OPTIONS = [
  { value: "OBRA_ENGENHARIA", label: "Obra de engenharia (art. 75, I)" },
  { value: "SERVICO_ENGENHARIA", label: "Serviço de engenharia (art. 75, I)" },
  { value: "MANUTENCAO_VEICULOS", label: "Manutenção de veículos automotores (art. 75, I)" },
  { value: "COMPRA", label: "Compra (art. 75, II)" },
  { value: "OUTRO_SERVICO", label: "Outro serviço, não de engenharia (art. 75, II)" },
] as const;

export type Art75NatureValue = (typeof ART75_NATURE_OPTIONS)[number]["value"];

export function isArt75Nature(v: string): v is Art75NatureValue {
  return ART75_NATURE_OPTIONS.some((o) => o.value === v);
}
