/**
 * Situação comercial do cliente institucional (back-office do fornecedor) — valores persistidos e rótulos de
 * exibição, compartilhados entre servidor e interface (ADMIN-UX-02, UX-07).
 *
 * Os VALORES persistidos (`prospect`, `onboarding`…) não mudam; só o rótulo exibido. A interface usa este mapa como
 * fallback para nunca mostrar o valor técnico cru.
 */
export const COMMERCIAL_CLIENT_STATUSES = ["prospect", "onboarding", "active", "suspended", "terminated"] as const;
export type CommercialClientStatus = (typeof COMMERCIAL_CLIENT_STATUSES)[number];

export const COMMERCIAL_CLIENT_STATUS_LABELS: Readonly<Record<CommercialClientStatus, string>> = {
  prospect: "Prospecção",
  onboarding: "Em implantação",
  active: "Cliente ativo",
  suspended: "Suspenso comercialmente",
  terminated: "Encerrado",
};

/** Rótulo de exibição; valor desconhecido vira "Situação não reconhecida" (nunca o código cru). */
export function commercialClientStatusLabel(status: string | null | undefined): string {
  if (status && (COMMERCIAL_CLIENT_STATUSES as readonly string[]).includes(status)) {
    return COMMERCIAL_CLIENT_STATUS_LABELS[status as CommercialClientStatus];
  }
  return "Situação não reconhecida";
}
