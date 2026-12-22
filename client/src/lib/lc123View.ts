/**
 * Apresentação da avaliação LC 123 (arts. 48/49; redação da LC 147 ou da LC 238) por item — APOIO à decisão.
 * Nunca sugere escolher a exclusividade facultativa de MEI; "indeterminada" sempre traz o motivo.
 */
export type Lc123Applicability = "OBRIGATORIA" | "FACULTATIVA" | "NAO_APLICAVEL" | "INDETERMINADA" | "INEXISTENTE_NO_REGIME";

const ME_EPP: Record<Lc123Applicability, string> = {
  OBRIGATORIA: "Exclusiva ME/EPP (art. 48, I) — salvo exceção do art. 49 decidida e justificada",
  FACULTATIVA: "—",
  NAO_APLICAVEL: "Acima do limite do art. 48, I",
  INDETERMINADA: "Indeterminada",
  INEXISTENTE_NO_REGIME: "—",
};
const MEI: Record<Lc123Applicability, string> = {
  OBRIGATORIA: "—",
  FACULTATIVA: "Exclusividade MEI possível (art. 48, IV) — faculdade, decisão humana",
  NAO_APLICAVEL: "Acima da metade do art. 75, II",
  INDETERMINADA: "Indeterminada",
  INEXISTENTE_NO_REGIME: "Não existe neste regime (antes de 01/01/2027)",
};

export const lc123MeEppLabel = (a: Lc123Applicability): string => ME_EPP[a];
export const lc123MeiLabel = (a: Lc123Applicability): string => MEI[a];

export function lc123RegimeLabel(regime: string | null): string {
  if (regime === "LC123_REDACAO_LC238_2026") return "LC 123 com a redação da LC 238/2026 (a partir de 01/01/2027)";
  if (regime === "LC123_REDACAO_LC147_2014") return "LC 123 com a redação da LC 147/2014 (até 31/12/2026)";
  return "Regime não determinado";
}

export function brlFromCents(cents: number | null): string {
  if (cents == null) return "valor não disponível";
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
