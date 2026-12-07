/**
 * Sprint 5.0.1 — Domain Navigation Service
 *
 * Responsável pela Home da plataforma (Business Domain Portal). Mostra apenas os
 * módulos licenciados e ativos para a organização. A plataforma adapta menus e
 * navegação automaticamente conforme o licenciamento. Degrada graciosamente sem DB.
 */

import { listBusinessDomains, type BusinessDomainCode } from "../domain/businessDomain";
import { getOrganizationLicenseStatuses } from "../db/licenseGovernance";
import { licenseStateAllowsNewOperations } from "../domain/licenseResolution";

export interface PortalEntry {
  readonly code: BusinessDomainCode;
  readonly name: string;
  readonly workspaceType: string;
  readonly licensed: boolean;
  readonly active: boolean;
}

/**
 * Monta o portal de domínios para a organização. Cada domínio traz seu status de
 * licenciamento; `visible` contém apenas os módulos licenciados e ativos.
 *
 * ADMIN-1 — lê o estado pelo motor ÚNICO de licenças (`getOrganizationLicenseStatuses`): vigência por data de
 * calendário em America/Sao_Paulo com término INCLUSIVO (antes, a comparação textual com um instante ISO escondia o
 * módulo no último dia válido) e par ambíguo resolvido pela mesma regra do restante da plataforma.
 */
export async function buildPortal(organizationId: number, now: string): Promise<{ entries: PortalEntry[]; visible: PortalEntry[] }> {
  const domains = listBusinessDomains();
  const statuses = await getOrganizationLicenseStatuses(organizationId, new Date(now));
  const byCode = new Map(statuses.map((s) => [s.businessDomainCode, s]));

  const entries: PortalEntry[] = domains.map(d => {
    const st = byCode.get(d.code);
    const licensed = !!st && st.state !== "not_contracted";
    return {
      code: d.code,
      name: d.name,
      workspaceType: d.workspaceType,
      licensed,
      active: licensed && licenseStateAllowsNewOperations(st.state),
    };
  });

  return { entries, visible: entries.filter(e => e.licensed && e.active) };
}
