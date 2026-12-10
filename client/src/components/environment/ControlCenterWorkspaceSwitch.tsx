/**
 * ACCESS-UX-01 — no Control Center: caminho explícito para o ambiente institucional dos órgãos em que a conta tem
 * vínculo REAL. Sem vínculo, explica como ele é obtido (convite do próprio órgão) — nunca oferece acesso.
 */
import { Building2, ChevronDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { ORG_ROLE_LABEL, useMyWorkspaces } from "./WorkspaceSwitcher";
import { useWorkspaceSwitch } from "./useWorkspaceSwitch";

export function ControlCenterWorkspaceSwitch({ className }: { className?: string }) {
  const workspaces = useMyWorkspaces();
  const { switchTo, pending, error } = useWorkspaceSwitch();
  const orgs = workspaces.data?.organizations ?? [];

  return (
    <div className={cn("space-y-1", className)} data-testid="control-center-workspace-switch">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="w-full justify-between border-slate-700 bg-slate-900 text-slate-100 hover:bg-slate-800 hover:text-slate-50"
            disabled={pending}
          >
            <span className="flex min-w-0 items-center gap-2">
              {pending || workspaces.isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Building2 className="h-4 w-4" />}
              <span className="truncate">Ambiente institucional</span>
            </span>
            <ChevronDown className="h-4 w-4 opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Órgãos com vínculo ativo</DropdownMenuLabel>
          {orgs.map((o) => (
            <DropdownMenuItem
              key={o.id}
              className="cursor-pointer"
              onClick={() => { void switchTo({ target: "institutional", organizationId: o.id }); }}
              data-testid={`cc-workspace-org-${o.id}`}
            >
              <Building2 className="mr-2 h-4 w-4 shrink-0" />
              <span className="min-w-0">
                <span className="block truncate" title={o.nome}>{o.nome}</span>
                <span className="block text-xs text-muted-foreground">{ORG_ROLE_LABEL[o.role] ?? o.role}{o.readOnly ? " · somente leitura" : ""}</span>
              </span>
            </DropdownMenuItem>
          ))}
          {!workspaces.isLoading && orgs.length === 0 && (
            <p className="px-2 py-2 text-xs text-muted-foreground" data-testid="cc-workspace-none">
              {workspaces.isError
                ? "Não foi possível carregar seus vínculos agora."
                : "Sua conta não tem vínculo ativo com nenhum órgão. O acesso institucional exige convite de um administrador do próprio órgão — ser equipe da plataforma não concede esse vínculo."}
            </p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {error && <p className="text-xs text-red-400" role="alert">{error}</p>}
    </div>
  );
}
