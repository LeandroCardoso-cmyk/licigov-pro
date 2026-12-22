import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { APP_DESCRIPTION, APP_LOGO, APP_TITLE } from "@/const";
import { isSafeReturnTo } from "@/utils/safeReturnTo";
import { browserStorage, clearSessionScopedState } from "@/_core/sessionState";
import { applyWorkspace, initialWorkspace, readLastWorkspace } from "@/lib/workspaceContext";
import { MFA_LOGIN_MODES, otherMfaLoginMode, type MfaLoginMode } from "@/lib/mfaLoginModes";

export default function Login() {
  const [, navigate] = useLocation();
  const search = useSearch();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  // ADMIN-4 — segunda etapa (MFA da equipe da plataforma): o servidor só devolve `challenge` (sem cookie) quando a
  // conta tem MFA ativo. Contas sem MFA (todos os órgãos e os admins que ainda não cadastraram) seguem sem etapa extra.
  const [mfaChallenge, setMfaChallenge] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  // ADMIN-UX-01 — modo só de apresentação (autenticador × recuperação): o envio é o mesmo `verifyMfa` com o mesmo desafio.
  const [mfaMode, setMfaMode] = useState<MfaLoginMode>("authenticator");
  const mfaCopy = MFA_LOGIN_MODES[mfaMode];
  const utils = trpc.useUtils();
  const recordSwitch = trpc.organizations.recordWorkspaceSwitch.useMutation();
  const queryClient = useQueryClient();
  const registrationStatus = trpc.auth.registrationStatus.useQuery(undefined, { staleTime: 5 * 60_000, retry: false });

  // PR A.1 — se o usuário chegou aqui via redirect de sessão expirada (ex.: no meio do aceite de
  // um convite), volta para lá depois de logar em vez de sempre ir para /dashboard.
  const returnToParam = new URLSearchParams(search).get("returnTo");
  const destination = isSafeReturnTo(returnToParam) ? returnToParam : "/dashboard";

  const afterSignedIn = async () => {
    // M8 — nova sessão = novo usuário/tenant: nenhum dado em cache da sessão anterior (capabilities, processos,
    // organização) é reaproveitado. Tudo é relido com a sessão nova; o backend continua autorizando cada leitura.
    clearSessionScopedState(browserStorage());
    queryClient.removeQueries();
    // ADMIN-1 — admin de PLATAFORMA sem `returnTo` entra no LiciGov Control Center: a área dos órgãos exige escolher
    // uma organização (X-Organization-Id) e o back-office não depende de tenant. Demais contas seguem o destino padrão.
    const me = await utils.auth.me.fetch().catch(() => null);
    if (!isSafeReturnTo(returnToParam) && me) {
      // ACCESS-UX-01 — ambiente inicial: o último ambiente aberto neste dispositivo, SE o servidor ainda o autoriza
      // (vínculos reais devolvidos agora); senão, conta de plataforma ⇒ Control Center (comportamento anterior).
      const storage = browserStorage();
      const workspaces = await utils.organizations.myWorkspaces.fetch().catch(() => null);
      const start = workspaces ? initialWorkspace(workspaces, readLastWorkspace(storage, me.id)) : null;
      if (start?.target === "institutional") {
        const recorded = await recordSwitch.mutateAsync(start).then(() => true, () => false);
        if (recorded) {
          applyWorkspace(storage, start);
          navigate("/dashboard");
          return;
        }
      }
      if (me.role === "admin") {
        navigate("/admin");
        return;
      }
    }
    navigate(destination);
  };

  const loginMutation = trpc.auth.login.useMutation({
    onSuccess: async (data) => {
      if ("mfaRequired" in data && data.mfaRequired) {
        setMfaChallenge(data.challenge);
        setMfaCode("");
        setMfaMode("authenticator");
        setPassword("");
        return;
      }
      await afterSignedIn();
    },
    onError: (err) => {
      setError(err.message || "Erro ao fazer login. Tente novamente.");
    },
  });

  const verifyMfaMutation = trpc.auth.verifyMfa.useMutation({
    onSuccess: async () => {
      setMfaChallenge(null);
      await afterSignedIn();
    },
    onError: (err) => {
      setError(err.message || "Código inválido. Tente novamente.");
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    loginMutation.mutate({ email, password });
  };

  const handleMfaSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallenge) return;
    setError("");
    verifyMfaMutation.mutate({ challenge: mfaChallenge, code: mfaCode });
  };

  return (
    <div className="min-h-screen flex items-center justify-center relative overflow-hidden">
      <div
        className="absolute inset-0 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: "url(/bg-architecture.jpg)", filter: "brightness(0.3)" }}
      />
      <div className="absolute inset-0 bg-gradient-to-br from-primary/20 via-background/40 to-accent/20" />

      <Card className="w-full max-w-md mx-4 relative z-10 shadow-2xl border-primary/20">
        <CardHeader className="space-y-4 text-center pb-6">
          <div className="flex justify-center mb-2">
            <img src={APP_LOGO} alt={APP_TITLE} className="h-32 sm:h-40 w-auto drop-shadow-2xl" />
          </div>
          <CardTitle className="text-3xl font-bold bg-gradient-to-r from-primary to-accent bg-clip-text text-transparent">
            {APP_TITLE}
          </CardTitle>
          <CardDescription className="text-base">
            {APP_DESCRIPTION}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6 pb-8">
          {mfaChallenge ? (
            <form onSubmit={handleMfaSubmit} className="space-y-4" data-testid="login-mfa-step">
              <div className="space-y-2">
                <Label htmlFor="mfa-code">{mfaCopy.label}</Label>
                <Input
                  key={mfaMode}
                  id="mfa-code"
                  inputMode={mfaCopy.inputMode}
                  autoComplete={mfaCopy.autoComplete}
                  autoCapitalize={mfaCopy.autoCapitalize}
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder={mfaCopy.placeholder}
                  maxLength={20}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  className={mfaMode === "recovery" ? "font-mono tracking-wider" : undefined}
                  data-mfa-mode={mfaMode}
                  aria-describedby="mfa-code-help"
                  required
                  autoFocus
                />
                <p className="text-xs text-muted-foreground" id="mfa-code-help">{mfaCopy.help}</p>
                <button
                  type="button"
                  className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                  data-testid="login-mfa-switch-mode"
                  disabled={verifyMfaMutation.isPending}
                  // Troca só a apresentação: mantém o desafio e a mensagem de erro (ex.: bloqueio por tentativas).
                  onClick={() => { setMfaMode(otherMfaLoginMode(mfaMode)); setMfaCode(""); }}
                >
                  {mfaCopy.switchLabel}
                </button>
              </div>
              {error && (
                <p className="text-sm text-destructive bg-destructive/10 p-3 rounded-md">{error}</p>
              )}
              <Button type="submit" className="w-full h-12 text-base font-semibold" size="lg" disabled={verifyMfaMutation.isPending}>
                {verifyMfaMutation.isPending ? "Verificando..." : "Verificar"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full"
                onClick={() => { setMfaChallenge(null); setMfaCode(""); setMfaMode("authenticator"); setError(""); }}
              >
                Voltar
              </Button>
            </form>
          ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">E-mail</Label>
              <Input
                id="email"
                type="email"
                placeholder="seu@email.com.br"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Senha</Label>
                <a href="/esqueci-senha" className="text-xs text-primary hover:underline">
                  Esqueci minha senha
                </a>
              </div>
              <PasswordInput
                id="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </div>

            {error && (
              <p className="text-sm text-destructive bg-destructive/10 p-3 rounded-md">{error}</p>
            )}

            <Button
              type="submit"
              className="w-full h-12 text-base font-semibold shadow-lg hover:shadow-xl transition-all"
              size="lg"
              disabled={loginMutation.isPending}
            >
              {loginMutation.isPending ? "Entrando..." : "Entrar"}
            </Button>
          </form>
          )}

          {/* PRD-04 — cadastro público é fail-closed (ALLOW_PUBLIC_REGISTRATION=false por padrão): o acesso nasce de
              convite do administrador do órgão. Só oferece "Criar conta" quando o servidor confirma que está habilitado. */}
          {registrationStatus.data?.publicRegistrationEnabled ? (
            <p className="text-sm text-center text-muted-foreground">
              Não tem conta?{" "}
              <Link href="/register" className="text-primary hover:underline font-medium">
                Criar conta
              </Link>
            </p>
          ) : (
            <p className="text-sm text-center text-muted-foreground" data-testid="login-access-by-invite">
              O acesso é feito por convite do administrador do seu órgão. Seu órgão ainda não usa o LiciGov Pro?{" "}
              <Link href="/solicitar-proposta" className="text-primary hover:underline font-medium">
                Solicitar demonstração
              </Link>
            </p>
          )}

          <p className="text-xs text-center text-muted-foreground px-4">
            Ao continuar, você concorda com os{" "}
            <Link href="/termos" className="underline">Termos de Uso</Link> e a{" "}
            <Link href="/privacidade" className="underline">Política de Privacidade</Link>.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
