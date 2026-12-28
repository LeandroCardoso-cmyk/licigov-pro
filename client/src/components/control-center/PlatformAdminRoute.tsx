/**
 * ADMIN-1 — rota do Control Center: exige sessão e conta de ADMINISTRADOR DE PLATAFORMA (`users.role === 'admin'`).
 * Usuários dos órgãos — inclusive o owner institucional — veem "acesso restrito" sem nenhuma consulta de dados.
 * Gate de navegação apenas: toda procedure `controlCenter.*` revalida no servidor (`platformAdminProcedure` e capacidades).
 */
import { useEffect } from "react";
import { useLocation } from "wouter";
import { Loader2, ShieldAlert } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminLayout } from "./AdminLayout";

interface PlatformAdminRouteOptions {
  /**
   * Tela de um único órgão: o menu não carrega a lista de órgãos da conta, e quem chega sem sessão volta para este mesmo endereço
   * depois do login (sem isso o login abriria a Visão geral, que soma todos os órgãos).
   */
  singleOrganization?: boolean;
}

/** Destino de quem chega sem sessão. */
export function loginAddress(singleOrganization: boolean, current: string): string {
  return singleOrganization ? `/login?returnTo=${encodeURIComponent(current)}` : "/login";
}

export function PlatformAdminRoute({ component: Component, singleOrganization = false }: { component: React.ComponentType } & PlatformAdminRouteOptions) {
  const { user, loading, isAuthenticated } = useAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (loading || isAuthenticated) return;
    navigate(loginAddress(singleOrganization, window.location.pathname + window.location.search));
  }, [loading, isAuthenticated, navigate, singleOrganization]);

  if (loading || !isAuthenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" aria-label="Carregando" />
      </div>
    );
  }

  if (user?.role !== "admin") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ShieldAlert className="h-5 w-5 text-destructive" /> Acesso restrito</CardTitle>
            <CardDescription>
              O LiciGov Control Center é exclusivo da equipe da plataforma. Contas dos órgãos — inclusive a do titular — não têm acesso.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button className="w-full" onClick={() => navigate("/dashboard")}>Voltar à área do órgão</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <AdminLayout workspaceSwitch={!singleOrganization}>
      <Component />
    </AdminLayout>
  );
}

/** Componente de rota estável (const de módulo) para não remontar a árvore a cada render. */
export function withPlatformAdmin(Component: React.ComponentType, options: PlatformAdminRouteOptions = {}) {
  return () => <PlatformAdminRoute component={Component} {...options} />;
}
