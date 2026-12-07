/**
 * ADMIN-1 — Ponto CENTRAL de avaliação da licença comercial (enforcement governado).
 *
 * Reutiliza o motor único (`licenseGovernance` + `licenseResolution`). Só `module_exclusive_new_operation` pode ser
 * restringida; consulta/exportação histórica, dependências compartilhadas, atos institucionais e administração de
 * plataforma nunca são bloqueados pela licença. Não substitui RBAC, membership ou isolamento de tenant — é checagem
 * ADICIONAL e independente, aplicada no backend (ocultar no frontend não é enforcement).
 *
 * Modo (`server/config/licensing.ts`): `off` por padrão ⇒ retorno imediato, sem leitura de banco nem log.
 * `observe` ⇒ registra a decisão em log estruturado (ids e estado; nenhum conteúdo institucional; nenhuma escrita).
 * `enforce` ⇒ recusa com FORBIDDEN `MODULE_NOT_LICENSED`, apenas para órgãos no escopo do rollout.
 *
 * Pontos de entrada exclusivos mapeados (consumidores reais — ver testes estruturais `admin-1-*`):
 *  - processo_licitatorio: procurementProcess.createProcess
 *  - contratacao_direta:   directProcurement.createProcess, directContracts.create
 *  - contratos:            contractWorkspace.createFromProcurement | createFromDirectProcurement | createManual, contracts.create
 *  - parecer_juridico:     legalOpinionWorkspace.createDraft, directProcurement.requestLegalOpinion, contractWorkspace.requestLegalOpinion
 *                          (pedido INTERNO; parecer externo, dispensa fundamentada e registros do Prompt 16 NÃO são gated)
 *  - gestao_departamento:  tasks.create
 * Continuação de trabalho existente (aditivos, apostilamentos, edição, emissão, exportação) não é gated.
 */
import { TRPCError } from "@trpc/server";
import { middleware } from "../_core/trpc";
import {
  getModuleLicenseEnforcementConfig,
  isOrganizationInEnforcementScope,
  type ModuleLicenseEnforcementConfig,
} from "../config/licensing";
import { decideLicensedOperation, type LicensedOperationKind, type ModuleLicenseStatus } from "../domain/licenseResolution";
import { getModuleLicenseStatus } from "../db/licenseGovernance";
import type { BusinessDomainCode } from "../domain/businessDomain";
import { structuredLog } from "./observabilityService";

export const MODULE_NOT_LICENSED_MESSAGE =
  "Esta nova operação não está disponível: o módulo não está contratado ou a licença está expirada/suspensa. Consultas e exportações de documentos já produzidos continuam disponíveis.";

export interface LicenseEnforcementEvaluation {
  readonly mode: ModuleLicenseEnforcementConfig["mode"];
  readonly inScope: boolean;
  readonly status: ModuleLicenseStatus | null;
  readonly allowed: boolean;
  readonly enforced: boolean;
}

export async function evaluateModuleLicenseForOperation(params: {
  organizationId: number;
  businessDomainCode: BusinessDomainCode;
  operation: LicensedOperationKind;
  now?: Date;
  config?: ModuleLicenseEnforcementConfig;
}): Promise<LicenseEnforcementEvaluation> {
  const config = params.config ?? getModuleLicenseEnforcementConfig();
  const inScope = isOrganizationInEnforcementScope(config, params.organizationId);
  if (!inScope) return { mode: config.mode, inScope, status: null, allowed: true, enforced: false };
  const status = await getModuleLicenseStatus(params.organizationId, params.businessDomainCode, params.now);
  const decision = decideLicensedOperation(status, params.operation);
  return { mode: config.mode, inScope, status, allowed: decision.allowed, enforced: config.mode === "enforce" && !decision.allowed };
}

/** Middleware tRPC para procedures de TENANT (usa `ctx.organizationId`, já resolvido e autorizado pelo tenantProcedure). */
export function requireModuleLicense(businessDomainCode: BusinessDomainCode, operation: LicensedOperationKind = "module_exclusive_new_operation") {
  return middleware(async ({ ctx, next, path }) => {
    const organizationId = (ctx as { organizationId?: number | null }).organizationId;
    const config = getModuleLicenseEnforcementConfig();
    if (config.mode === "off" || !organizationId) return next();
    const ev = await evaluateModuleLicenseForOperation({ organizationId, businessDomainCode, operation, config });
    if (ev.inScope && ev.status) {
      structuredLog({
        level: ev.allowed ? "info" : "warn",
        service: "licensing",
        operation: ev.enforced ? "module_license_enforced" : "module_license_evaluated",
        procedure: path,
        organizationId,
        businessDomainCode,
        licenseState: ev.status.state,
        integrity: ev.status.integrity,
        allowed: ev.allowed,
        mode: ev.mode,
        correlationId: (ctx as { correlationId?: string }).correlationId,
      });
    }
    if (ev.enforced) throw new TRPCError({ code: "FORBIDDEN", message: MODULE_NOT_LICENSED_MESSAGE, cause: new Error("MODULE_NOT_LICENSED") });
    return next();
  });
}
