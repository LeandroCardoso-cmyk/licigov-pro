/**
 * PROMPT 11 / INT-001 — regra pura de aplicação da descrição aprimorada (espelha a decisão humana na tela).
 * A proposta da IA só pode virar a descrição do Item da contratação quando: há Item da contratação vinculado; o texto
 * não está vazio nem igual ao atual; e não restam marcadores [definir: …]/[informar: …]/[revisar: …] (um campo a
 * definir não pode virar especificação oficial).
 */
export function canApplyImprovedDescription(p: { draft: string; original: string; hasContractItem: boolean }): { ok: boolean; reason: string | null } {
  const d = p.draft.replace(/\s+/g, " ").trim();
  if (!p.hasContractItem) return { ok: false, reason: "Este item não está vinculado a um Item da contratação; ajuste a descrição na origem (Pesquisa de Preços)." };
  if (!d) return { ok: false, reason: "A proposta está vazia." };
  if (d.length > 2000) return { ok: false, reason: "A descrição excede 2.000 caracteres." };
  if (d === p.original.replace(/\s+/g, " ").trim()) return { ok: false, reason: "A proposta é igual à descrição atual." };
  if (/\[(?:definir|informar|revisar)\b[^\]]*\]/i.test(d)) return { ok: false, reason: "Complete ou remova os campos [definir: …] antes de aplicar — um campo a definir não pode virar especificação." };
  return { ok: true, reason: null };
}
