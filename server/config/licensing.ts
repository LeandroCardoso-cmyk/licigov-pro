/**
 * ADMIN-1 — Configuração da APLICAÇÃO (enforcement) do licenciamento comercial por módulo.
 *
 * OPERACIONALMENTE INATIVO POR PADRÃO: sem `MODULE_LICENSE_ENFORCEMENT`, o modo é `off` em qualquer ambiente
 * (nenhum bloqueio, nenhum log). Ativar é deliberação do Owner (governança da plataforma), feita por variável de
 * ambiente — nunca por concessão automática de licenças para contornar o gate.
 *
 *  - `MODULE_LICENSE_ENFORCEMENT` = `off` (padrão) | `observe` (só registra a decisão em log estruturado, sem
 *    conteúdo institucional e sem gravar no banco) | `enforce` (recusa novas operações exclusivas do módulo).
 *  - `MODULE_LICENSE_ENFORCEMENT_ORG_IDS` = escopo do rollout: lista de ids (`12,34`) ou `*` (todos). Vazio ⇒
 *    nenhum órgão no escopo (rollout explícito: `observe`/`enforce` sem escopo não afeta ninguém).
 * Valor inválido ⇒ `off` (fail-safe para o órgão; o diagnóstico expõe `invalid`).
 */

export type ModuleLicenseEnforcementMode = "off" | "observe" | "enforce";

export interface ModuleLicenseEnforcementConfig {
  readonly mode: ModuleLicenseEnforcementMode;
  readonly scope: "all" | readonly number[];
  readonly invalid: boolean;
}

export function getModuleLicenseEnforcementConfig(env: NodeJS.ProcessEnv = process.env): ModuleLicenseEnforcementConfig {
  const rawMode = (env.MODULE_LICENSE_ENFORCEMENT ?? "").trim().toLowerCase();
  let mode: ModuleLicenseEnforcementMode = "off";
  let invalid = false;
  if (rawMode === "observe" || rawMode === "enforce" || rawMode === "off") mode = rawMode;
  else if (rawMode !== "") invalid = true;
  const rawScope = (env.MODULE_LICENSE_ENFORCEMENT_ORG_IDS ?? "").trim();
  let scope: "all" | number[] = [];
  if (rawScope === "*") scope = "all";
  else if (rawScope !== "") {
    const ids = rawScope.split(",").map((s) => s.trim()).filter((s) => s !== "");
    const parsed = ids.map((s) => (/^\d{1,10}$/.test(s) ? Number(s) : NaN));
    if (parsed.some((n) => !Number.isSafeInteger(n) || n <= 0)) { invalid = true; mode = "off"; }
    else scope = parsed;
  }
  return { mode, scope, invalid };
}

export function isOrganizationInEnforcementScope(config: ModuleLicenseEnforcementConfig, organizationId: number): boolean {
  if (config.mode === "off") return false;
  return config.scope === "all" ? true : config.scope.includes(organizationId);
}
