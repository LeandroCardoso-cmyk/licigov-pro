/**
 * ADMIN-UX-02 (UX-19) — regra pura da sugestão de situação comercial (testada).
 * Sugere "Cliente ativo" apenas quando a situação é de prospecção ou implantação e existe contrato comercial
 * ativado (`status = active`) cuja vigência não terminou. Nunca sugere a partir de suspenso/encerrado (decisões
 * comerciais deliberadas) nem de contrato em rascunho, encerrado ou com vigência vencida.
 */
const SUGGESTIBLE_FROM: readonly string[] = ["prospect", "onboarding"];
const ACTIVE_DISPLAY: readonly string[] = ["active", "expiring_soon", "scheduled"];

export function shouldSuggestActiveStatus(
  commercialStatus: string,
  contracts: ReadonlyArray<{ status: string; displayState: string; contractNumber: string }>,
): { contractNumber: string } | null {
  if (!SUGGESTIBLE_FROM.includes(commercialStatus)) return null;
  const hit = contracts.find((c) => c.status === "active" && ACTIVE_DISPLAY.includes(c.displayState));
  return hit ? { contractNumber: hit.contractNumber } : null;
}
