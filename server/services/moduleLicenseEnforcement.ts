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
 *  - contratos:            contractWorkspace.createFromProcurement | createManual, contracts.create
 *  - contratos OU contratacao_direta (ADMIN-6): contractWorkspace.createFromDirectProcurement — a Direta conclui a própria
 *                          jornada (contrato derivado) sem o módulo Contratos; autorizada só pela Direta, a criação exige
 *                          Contratação Direta existente no órgão e ratificada (nunca vira porta para o contrato avulso)
 *  - parecer_juridico:     legalOpinionWorkspace.createDraft | requestStandalone, directProcurement.requestLegalOpinion, contractWorkspace.requestLegalOpinion,
 *                          procurementProcess.requestLegalOpinion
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
  "Esta nova operação não está disponível: o módulo não está contratado ou a licença está expirada/suspensa. Consultas e exportações de documentos já produzidos continuam disponíveis. Para contratar ou renovar o módulo, o administrador do órgão pode acionar o suporte do LiciGov Pro.";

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
        // ADMIN-6 — leitura ambígua/legada também vira `warn` (visível para a reconciliação), mesmo quando permitida.
        level: ev.allowed && ev.status.integrity === "ok" ? "info" : "warn",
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

/**
 * ADOPTION-FAST-01 — a MESMA decisão de `requireModuleLicense`, para rotas genéricas em que só ALGUNS pedidos pertencem a um módulo
 * licenciado (ex.: o roteador genérico de solicitações, quando o destino é o Parecer Jurídico). Sem alterar a regra de licenciamento:
 * `off`/`observe`/fora do escopo ⇒ nunca recusa; `enforce` + licença inapta ⇒ FORBIDDEN `MODULE_NOT_LICENSED` (mesma mensagem).
 */
export async function assertModuleLicenseForOperation(p: {
  organizationId: number; businessDomainCode: BusinessDomainCode; procedure: string; correlationId?: string;
  operation?: LicensedOperationKind;
}): Promise<void> {
  const config = getModuleLicenseEnforcementConfig();
  if (config.mode === "off") return;
  const ev = await evaluateModuleLicenseForOperation({ organizationId: p.organizationId, businessDomainCode: p.businessDomainCode, operation: p.operation ?? "module_exclusive_new_operation", config });
  if (ev.inScope && ev.status) {
    structuredLog({
      level: ev.allowed && ev.status.integrity === "ok" ? "info" : "warn", service: "licensing", operation: ev.enforced ? "module_license_enforced" : "module_license_evaluated",
      procedure: p.procedure, organizationId: p.organizationId, businessDomainCode: p.businessDomainCode, licenseState: ev.status.state, integrity: ev.status.integrity,
      allowed: ev.allowed, mode: ev.mode, correlationId: p.correlationId,
    });
  }
  if (ev.enforced) throw new TRPCError({ code: "FORBIDDEN", message: MODULE_NOT_LICENSED_MESSAGE, cause: new Error("MODULE_NOT_LICENSED") });
}

/**
 * ADMIN-6 — operação que pertence a MAIS DE UM módulo (ex.: contrato derivado da Contratação Direta). Basta uma das
 * licenças, avaliadas na ordem dada; o módulo que autorizou segue no contexto (`moduleLicenseGrantedBy`) para que o
 * serviço aplique as restrições daquele caminho. `null` ⇒ enforcement desligado, em `observe` (só registra) ou órgão fora
 * do escopo — sem restrição nenhuma.
 */
export function requireAnyModuleLicense(
  businessDomainCodes: readonly BusinessDomainCode[], operation: LicensedOperationKind = "module_exclusive_new_operation",
) {
  return middleware(async ({ ctx, next, path }) => {
    const organizationId = (ctx as { organizationId?: number | null }).organizationId;
    const config = getModuleLicenseEnforcementConfig();
    if (config.mode === "off" || !organizationId) return next({ ctx: { moduleLicenseGrantedBy: null as BusinessDomainCode | null } });
    const states: Array<{ code: BusinessDomainCode; state: string; integrity: string }> = [];
    for (const businessDomainCode of businessDomainCodes) {
      const ev = await evaluateModuleLicenseForOperation({ organizationId, businessDomainCode, operation, config });
      if (!ev.inScope) return next({ ctx: { moduleLicenseGrantedBy: null as BusinessDomainCode | null } });
      if (ev.status) states.push({ code: businessDomainCode, state: ev.status.state, integrity: ev.status.integrity });
      if (ev.allowed) {
        structuredLog({
          level: ev.status?.integrity === "ok" ? "info" : "warn", service: "licensing", operation: "module_license_evaluated", procedure: path,
          organizationId, businessDomainCode, grantedBy: businessDomainCode, mode: config.mode, correlationId: (ctx as { correlationId?: string }).correlationId,
        });
        // Só o modo `enforce` restringe: em `observe` nada pode ser recusado por licença (auditoria ADMIN-6), então o
        // contexto segue sem módulo autorizador — o serviço não aplica as restrições do caminho "só pela Direta".
        return next({ ctx: { moduleLicenseGrantedBy: (config.mode === "enforce" ? businessDomainCode : null) as BusinessDomainCode | null } });
      }
    }
    const enforced = config.mode === "enforce";
    structuredLog({
      level: "warn", service: "licensing", operation: enforced ? "module_license_enforced" : "module_license_evaluated", procedure: path,
      organizationId, licenses: states, allowed: false, mode: config.mode, correlationId: (ctx as { correlationId?: string }).correlationId,
    });
    if (enforced) throw new TRPCError({ code: "FORBIDDEN", message: MODULE_NOT_LICENSED_MESSAGE, cause: new Error("MODULE_NOT_LICENSED") });
    return next({ ctx: { moduleLicenseGrantedBy: null as BusinessDomainCode | null } });
  });
}
