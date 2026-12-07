/**
 * ADMIN-1 — o Control Center (back-office do fornecedor) NÃO depende da organização selecionada.
 *
 * O cliente tRPC injeta `x-organization-id` (organização escolhida pelo admin de plataforma em "gerenciar órgão") em cada
 * lote HTTP. Para lotes compostos SOMENTE por procedures de plataforma (`controlCenter.*`) ou de sessão (`auth.*`), o
 * cabeçalho é omitido: o servidor não o usa nessas procedures e o back-office não carrega contexto de tenant algum.
 * Lotes mistos mantêm o cabeçalho (as procedures de tenant do lote precisam dele; as de plataforma o ignoram).
 */
const PLATFORM_OR_SESSION_PREFIXES = ["controlCenter.", "auth."] as const;

export function isPlatformOrSessionPath(path: string): boolean {
  return PLATFORM_OR_SESSION_PREFIXES.some((p) => path.startsWith(p));
}

export function shouldSendOrganizationHeader(paths: readonly string[]): boolean {
  if (paths.length === 0) return true;
  return !paths.every(isPlatformOrSessionPath);
}
