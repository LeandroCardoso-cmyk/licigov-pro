/**
 * ACCESS-UX-01 — contexto de AMBIENTE de uma conta de plataforma (Control Center × ambiente institucional).
 *
 * Uma conta `users.role = 'admin'` que também é servidora de um órgão (membership REAL em `organization_members`) pode
 * operar o órgão como qualquer membro. Para isso o cliente envia `x-licigov-workspace: institutional` junto com
 * `x-organization-id`. O cabeçalho NÃO prova nada e NUNCA amplia acesso: ele só REDUZ o privilégio — o servidor deixa de
 * usar o acesso técnico de plataforma (`tenant.support`, papel projetado) e passa a exigir a membership persistida, com o
 * papel real (RBAC do órgão), exatamente como para qualquer servidor. Sem membership ativa ⇒ FORBIDDEN.
 */
export const WORKSPACE_HEADER = "x-licigov-workspace";
export const INSTITUTIONAL_WORKSPACE = "institutional";

/** Valor estrito (sem tolerância a variações): qualquer outro valor mantém o comportamento padrão. */
export function isInstitutionalWorkspaceHeader(value: unknown): boolean {
  return typeof value === "string" && value.trim() === INSTITUTIONAL_WORKSPACE;
}
