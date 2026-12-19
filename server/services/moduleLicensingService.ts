/**
 * Sprint 5.0.1 / ADMIN-1 — Module Licensing Service
 *
 * Fachada de compatibilidade sobre o motor ÚNICO de licenciamento governado (`server/db/licenseGovernance.ts`):
 * leitura pela resolução da licença vigente (`server/domain/licenseResolution.ts`) e escrita somente por mutação
 * governada (transacional, idempotente, auditada, com histórico append-only). Não há segundo motor.
 */

import { randomUUID } from "crypto";
import type { BusinessDomainCode } from "../domain/businessDomain";
import { getBusinessDomainDefinition } from "../domain/businessDomain";
import { calendarDateInSaoPaulo, licenseStateAllowsNewOperations, type ModuleLicenseStatus } from "../domain/licenseResolution";
import {
  applyGovernedLicenseMutation,
  getModuleLicenseStatus,
  getOrganizationLicenseStatuses,
  type GovernedLicenseResult,
} from "../db/licenseGovernance";
import type { RequiredPlatformAuthority } from "../db/controlCenterShared";

/** ADMIN-6 — mesma autoridade exigida pelo router legado (`platformLicensingProcedure`), revalidada na transação. */
const LEGACY_LICENSING_AUTHORITY: readonly RequiredPlatformAuthority[] = [
  { kind: "capability", capability: "tenant.support" }, { kind: "capability", capability: "licensing.manage" },
];


export interface LicenseValidation {
  readonly licensed: boolean;
  readonly active: boolean;
  readonly missingDependencies: string[];
}

function toNowDate(now: string | Date | undefined): Date {
  if (now instanceof Date) return now;
  const parsed = now ? new Date(now) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/**
 * Compatibilidade com `moduleLicensing.activateModule` (admin de plataforma com tenant explícito): concede quando não
 * contratado, reativa quando suspenso, renova (define vigência) nos demais casos. Dependências faltantes só geram
 * aviso — dependência declarativa não é bloqueio comercial universal (LICIGOV-MODULAR).
 */
/**
 * Fachada legada: aceita AAAA-MM-DD ou data-hora ISO. Data-hora é convertida para a data de calendário em
 * America/Sao_Paulo (cortar os 10 primeiros caracteres de um instante UTC deslocaria o término em um dia).
 */
export function legacyExpirationToCalendarDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const instant = new Date(trimmed);
  return Number.isNaN(instant.getTime()) ? trimmed.slice(0, 10) : calendarDateInSaoPaulo(instant);
}

export async function activateModule(params: {
  organizationId: number;
  businessDomainCode: BusinessDomainCode;
  plan?: string;
  expirationDate?: string | null;
  actorUserId: number;
  correlationId: string;
  ipAddress?: string;
}): Promise<{ result: GovernedLicenseResult; missingDependencies: string[] }> {
  const current = await getModuleLicenseStatus(params.organizationId, params.businessDomainCode);
  const action = current.state === "not_contracted" ? "grant" : current.commercialStatus === "suspended" ? "reactivate" : "renew";
  const result = await applyGovernedLicenseMutation({
    organizationId: params.organizationId,
    businessDomainCode: params.businessDomainCode,
    action,
    plan: params.plan,
    validUntil: legacyExpirationToCalendarDate(params.expirationDate),
    idempotencyKey: `legacy-activate:${randomUUID()}`,
    actorUserId: params.actorUserId,
    correlationId: params.correlationId,
    ipAddress: params.ipAddress,
    requiredAuthorities: LEGACY_LICENSING_AUTHORITY,
  });
  const statuses = await getOrganizationLicenseStatuses(params.organizationId);
  const allowed = new Set(statuses.filter((s) => licenseStateAllowsNewOperations(s.state)).map((s) => s.businessDomainCode));
  const missingDependencies = getBusinessDomainDefinition(params.businessDomainCode).dependencies.filter((d) => !allowed.has(d));
  return { result, missingDependencies };
}

/** Compatibilidade com `moduleLicensing.deactivateModule`: suspensão comercial governada (histórico preservado). */
export async function deactivateModule(params: {
  organizationId: number;
  businessDomainCode: BusinessDomainCode;
  actorUserId: number;
  correlationId: string;
  ipAddress?: string;
}): Promise<GovernedLicenseResult> {
  return applyGovernedLicenseMutation({
    organizationId: params.organizationId,
    businessDomainCode: params.businessDomainCode,
    action: "suspend",
    idempotencyKey: `legacy-deactivate:${randomUUID()}`,
    actorUserId: params.actorUserId,
    correlationId: params.correlationId,
    ipAddress: params.ipAddress,
    requiredAuthorities: LEGACY_LICENSING_AUTHORITY,
  });
}

/** Lista no formato legado (módulos com registro de licença), derivada da resolução vigente. */
export async function listOrganizationModules(organizationId: number): Promise<Array<{ id: string; businessDomainCode: string; plan: string; active: boolean; expirationDate: string | null; state: ModuleLicenseStatus["state"] }>> {
  const statuses = await getOrganizationLicenseStatuses(organizationId);
  return statuses
    .filter((s) => s.state !== "not_contracted")
    .map((s) => ({
      id: s.licenseId ?? `ambiguous:${s.businessDomainCode}`,
      businessDomainCode: s.businessDomainCode,
      plan: s.plan ?? "",
      active: licenseStateAllowsNewOperations(s.state),
      expirationDate: s.validUntil,
      state: s.state,
    }));
}

/** Valida a licença de um módulo para a organização em um dado instante. */
export async function validateLicense(organizationId: number, businessDomainCode: BusinessDomainCode, now?: string | Date): Promise<LicenseValidation> {
  const status = await getModuleLicenseStatus(organizationId, businessDomainCode, toNowDate(now));
  if (status.state === "not_contracted") return { licensed: false, active: false, missingDependencies: [] };
  return { licensed: true, active: licenseStateAllowsNewOperations(status.state), missingDependencies: [] };
}

/** Verdadeiro se o módulo está licenciado e em estado que permite novas operações (navegação/UI). */
export async function isModuleLicensed(organizationId: number, businessDomainCode: BusinessDomainCode, now?: string | Date): Promise<boolean> {
  const v = await validateLicense(organizationId, businessDomainCode, now);
  return v.licensed && v.active;
}
