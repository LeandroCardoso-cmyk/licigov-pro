/** EXP-V21 B1 — leitura do pedido de autorização na URL. A conferência é toda do servidor; aqui só se detecta pedido incompleto ou repetido. */
export interface AuthorizationParams {
  responseType: string; clientId: string; redirectUri: string; codeChallenge: string; codeChallengeMethod: string;
  state?: string; scope?: string; resource?: string;
}

export function readAuthorizationParams(search: string): AuthorizationParams | null {
  const q = new URLSearchParams(search);
  const one = (name: string): string | undefined => (q.getAll(name).length === 1 ? q.get(name) || undefined : undefined);
  const responseType = one("response_type");
  const clientId = one("client_id");
  const redirectUri = one("redirect_uri");
  const codeChallenge = one("code_challenge");
  if (!responseType || !clientId || !redirectUri || !codeChallenge) return null;
  if (["state", "scope", "resource"].some((n) => q.getAll(n).length > 1)) return null;
  return { responseType, clientId, redirectUri, codeChallenge, codeChallengeMethod: one("code_challenge_method") ?? "", state: one("state"), scope: one("scope"), resource: one("resource") };
}
