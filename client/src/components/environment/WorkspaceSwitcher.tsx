/**
 * ACCESS-UX-01 — seletor de ambiente reutilizado nos dois shells (área do órgão e Control Center).
 *
 * Lista SOMENTE o que o servidor devolve em `organizations.myWorkspaces` (memberships reais + Control Center se a conta
 * for de plataforma). Nada é inferido do papel global: conta de plataforma sem vínculo não vê órgão algum.
 */
import { Building2, Check, Loader2, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useWorkspaceSwitch } from "./useWorkspaceSwitch";
import type { ActiveWorkspace, MyWorkspaces } from "@/lib/workspaceContext";

export const ORG_ROLE_LABEL: Record<string, string> = {
  owner: "Titular",
  admin: "Administrador(a)",
  manager: "Gestor(a)",
  operator: "Operador(a)",
  viewer: "Visualizador(a)",
};

export function useMyWorkspaces() {
  return trpc.organizations.myWorkspaces.useQuery(undefined, { retry: false, staleTime: 30_000 });
}

/** Rótulo do ambiente ativo para o shell do órgão. */
export function activeWorkspaceLabel(active: ActiveWorkspace, isPlatformAccount: boolean): string | null {
  if (active.kind === "institutional") return "Ambiente institucional";
  if (active.kind === "organization" && isPlatformAccount) return "Acesso técnico da plataforma";
  return null;
}

/** Itens do menu do usuário (shell do órgão). Só aparece quando há para onde alternar. */
export function WorkspaceMenuItems({ workspaces, active }: { workspaces: MyWorkspaces | undefined; active: ActiveWorkspace }) {
  const { switchTo, pending } = useWorkspaceSwitch();
  if (!workspaces) return null;
  const orgs = workspaces.organizations;
  const activeOrgId = active.kind === "none" ? null : active.organizationId;
  // Servidor com um único vínculo não tem para onde alternar: o menu fica como antes.
  if (!workspaces.controlCenter && orgs.length < 2) return null;
  return (
    <>
      <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Ambiente</DropdownMenuLabel>
      {orgs.map((o) => {
        // Conta de plataforma: só o modo institucional é "estar no órgão como servidor" (acesso técnico não conta).
        const isActive = o.id === activeOrgId && (active.kind === "institutional" || (active.kind === "organization" && !workspaces.controlCenter));
        return (
          <DropdownMenuItem
            key={o.id}
            disabled={pending}
            onClick={() => { if (!isActive) void switchTo({ target: "institutional", organizationId: o.id }); }}
            aria-current={isActive ? "true" : undefined}
            className="cursor-pointer"
            data-testid={`workspace-org-${o.id}`}
          >
            <Building2 className="mr-2 h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate" title={o.nome}>{o.nome}</span>
              <span className="block text-xs text-muted-foreground">{ORG_ROLE_LABEL[o.role] ?? o.role}{o.readOnly ? " · somente leitura" : ""}</span>
            </span>
            {isActive && <Check className="ml-2 h-4 w-4 text-primary" />}
          </DropdownMenuItem>
        );
      })}
      {workspaces.controlCenter && (
        <DropdownMenuItem
          disabled={pending}
          onClick={() => { void switchTo({ target: "control_center" }); }}
          className="cursor-pointer"
          data-testid="workspace-control-center"
        >
          <ShieldCheck className="mr-2 h-4 w-4" />
          <span>Control Center</span>
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
    </>
  );
}

/**
 * Tela de escolha de ambiente: conta de plataforma sem órgão selecionado, servidor com vários vínculos sem escolha, ou
 * vínculo revogado. Nenhuma consulta de tenant é montada enquanto esta tela está visível.
 */
export function WorkspaceChooser({ workspaces, loading, revoked, isPlatformAccount }: {
  workspaces: MyWorkspaces | undefined; loading: boolean; revoked?: boolean; isPlatformAccount: boolean;
}) {
  const { switchTo, pending, error } = useWorkspaceSwitch();
  const orgs = workspaces?.organizations ?? [];
  const controlCenter = workspaces?.controlCenter ?? isPlatformAccount;
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4" data-testid="workspace-chooser">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Building2 className="h-5 w-5" /> Escolha o ambiente</CardTitle>
          <CardDescription>
            {revoked
              ? "Seu vínculo com o órgão selecionado não está mais ativo. Escolha outro ambiente."
              : "Selecione o órgão em que deseja trabalhar. Você só vê os órgãos em que possui vínculo ativo."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando ambientes" />}
          {!loading && orgs.length === 0 && (
            <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground" data-testid="workspace-no-membership">
              Sua conta não possui vínculo ativo com nenhum órgão. O acesso institucional depende de convite feito por
              um administrador do próprio órgão.
            </p>
          )}
          {orgs.map((o) => (
            <Button
              key={o.id}
              variant="outline"
              className="h-auto w-full justify-start py-3 text-left"
              disabled={pending}
              onClick={() => { void switchTo({ target: "institutional", organizationId: o.id }); }}
              data-testid={`workspace-choose-org-${o.id}`}
            >
              <Building2 className="mr-3 h-5 w-5 shrink-0 text-primary" />
              <span className="min-w-0">
                <span className="block truncate font-medium">{o.nome}</span>
                <span className="block text-xs text-muted-foreground">{ORG_ROLE_LABEL[o.role] ?? o.role}{o.readOnly ? " · somente leitura" : ""}</span>
              </span>
            </Button>
          ))}
          {controlCenter && (
            <Button
              variant="secondary"
              className="w-full justify-start"
              disabled={pending}
              onClick={() => { void switchTo({ target: "control_center" }); }}
              data-testid="workspace-choose-control-center"
            >
              <ShieldCheck className="mr-2 h-4 w-4" /> Ir para o Control Center
            </Button>
          )}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
