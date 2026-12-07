/**
 * ADMIN-1 — Cliente comercial institucional (back-office do fornecedor). Puro, sem I/O.
 *
 * Cliente comercial ≠ tenant institucional: o cliente é a relação comercial da EMPRESA com o órgão; a organização
 * (tenant) é onde o órgão trabalha. A situação comercial do cliente é informativa/CRM — a fonte de verdade do acesso
 * a módulos é a LICENÇA (motor governado). Suspensão comercial ≠ bloqueio de segurança institucional
 * (`organizations.ativo`, ato separado e auditado).
 */
import { cleanCNPJ, validateCNPJ } from "../services/cnpjValidator";

export const COMMERCIAL_CLIENT_STATUSES = ["prospect", "onboarding", "active", "suspended", "terminated"] as const;
export type CommercialClientStatus = (typeof COMMERCIAL_CLIENT_STATUSES)[number];

export const COMMERCIAL_CLIENT_STATUS_LABELS: Readonly<Record<CommercialClientStatus, string>> = {
  prospect: "Prospect",
  onboarding: "Em implantação",
  active: "Cliente ativo",
  suspended: "Suspenso comercialmente",
  terminated: "Encerrado",
};

/** Situações que exigem justificativa registrada (impacto comercial relevante). */
export const STATUSES_REQUIRING_REASON: readonly CommercialClientStatus[] = ["suspended", "terminated"];

export function isCommercialClientStatus(v: unknown): v is CommercialClientStatus {
  return typeof v === "string" && (COMMERCIAL_CLIENT_STATUSES as readonly string[]).includes(v);
}

/** CNPJ → 14 dígitos validados; vazio → null; inválido → erro descritivo. */
export function normalizeClientCnpj(raw: string | null | undefined): { ok: true; cnpj: string | null } | { ok: false; message: string } {
  if (raw === null || raw === undefined || raw.trim() === "") return { ok: true, cnpj: null };
  const digits = cleanCNPJ(raw);
  const v = validateCNPJ(digits);
  if (!v.isValid) return { ok: false, message: v.error ?? "CNPJ inválido." };
  return { ok: true, cnpj: digits };
}

/** Mesmo CNPJ em grafias diferentes (o cadastro de organizações guarda como digitado). */
export function sameCnpj(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return cleanCNPJ(a) === cleanCNPJ(b);
}
