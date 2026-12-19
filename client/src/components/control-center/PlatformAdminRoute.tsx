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

export function PlatformAdminRoute({ component: Component }: { component: React.ComponentType }) {
  const { user, loading, isAuthenticated } = useAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (!loading && !isAuthenticated) navigate("/login");
  }, [loading, isAuthenticated, navigate]);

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
    <AdminLayout>
      <Component />
    </AdminLayout>
  );
}

/** Componente de rota estável (const de módulo) para não remontar a árvore a cada render. */
export function withPlatformAdmin(Component: React.ComponentType) {
  return () => <PlatformAdminRoute component={Component} />;
}
