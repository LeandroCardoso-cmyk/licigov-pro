/**
 * EXP-V21 B1 — contexto com que as ferramentas chamam as MESMAS procedures da tela.
 *
 * O contexto não traz papel, órgão resolvido nem privilégio: leva a pessoa relida do banco e os cabeçalhos do ambiente institucional.
 * Quem decide continua sendo a cadeia existente (`requireUser` com MFA de plataforma, `resolveTenant`, papel mínimo, licença, órgão
 * inativo). O cabeçalho institucional é sempre enviado: conta de plataforma só opera com vínculo real no órgão.
 */
import type { TrpcContext } from "../../_core/context";
import { INSTITUTIONAL_WORKSPACE, WORKSPACE_HEADER } from "@shared/workspaceContext";
import type { McpPrincipal } from "./authorizationService";

export function toolTrpcContext(p: McpPrincipal, correlationId: string, ip: string | undefined): TrpcContext {
  const headers = { "x-organization-id": String(p.connection.organizationId), [WORKSPACE_HEADER]: INSTITUTIONAL_WORKSPACE };
  return {
    req: { headers, ip, get: (name: string) => (headers as Record<string, string>)[name.toLowerCase()] } as unknown as TrpcContext["req"],
    res: { setHeader: () => undefined, getHeader: () => undefined } as unknown as TrpcContext["res"],
    user: p.user, correlationId, requestId: correlationId, organizationId: null, orgMembership: null,
    sessionAmr: p.connection.sessionAmr ?? undefined,
  };
}
