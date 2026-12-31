/**
 * ADMIN-1 — shell do LiciGov Control Center (back-office do fornecedor).
 *
 * Identidade visual PRÓPRIA (barra lateral escura, marca "Control Center") para nunca ser confundido com a área dos
 * órgãos. NÃO monta consultas de tenant (sem useOrgRole, sem capabilities do órgão, sem organização selecionada): só
 * `auth.me` (sessão), `controlCenter.me` (autoridade de plataforma) e `organizations.myWorkspaces` (vínculos da própria
 * conta, para a alternância ao ambiente institucional — ACCESS-UX-01). A navegação esconde o que a conta não pode
 * operar, mas o servidor revalida cada procedure.
 */
import { Link, useLocation } from "wouter";
import { confirmPendingLeave } from "@/lib/leaveGuard";
import type { LucideIcon } from "lucide-react";
import { Building, Building2, ClipboardList, FileCheck2, Gauge, KeyRound, LifeBuoy, LockKeyhole, LogOut, ShieldCheck, Users, Briefcase, Loader2, Wallet } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { APP_LOGO } from "@/const";
import { Button, buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { cn } from "@/lib/utils";
import { useControlCenterAuthority, type PlatformCapabilityCode } from "./useControlCenterAuthority";
import { ControlCenterThemeToggle } from "./ControlCenterThemeToggle";
import { ControlCenterWorkspaceSwitch } from "@/components/environment/ControlCenterWorkspaceSwitch";

interface NavItem {
  label: string;
  path: string;
  icon: LucideIcon;
  /** Capacidade exigida para a navegação aparecer (o backend exige a mesma). */
  capability?: PlatformCapabilityCode;
}

export const CONTROL_CENTER_NAV: readonly NavItem[] = [
  { label: "Visão geral", path: "/admin", icon: Gauge },
  { label: "Clientes", path: "/admin/clientes", icon: Briefcase, capability: "commercial.manage" },
  { label: "Solicitações", path: "/admin/propostas", icon: ClipboardList, capability: "commercial.manage" },
  { label: "Licenças", path: "/admin/licencas", icon: KeyRound, capability: "licensing.manage" },
  { label: "Dados da empresa", path: "/admin/empresa", icon: Building, capability: "commercial.manage" },
  { label: "Documentos da empresa", path: "/admin/documentos", icon: FileCheck2, capability: "commercial.manage" },
  { label: "Financeiro", path: "/admin/financeiro", icon: Wallet, capability: "finance.manage" },
  { label: "Organizações", path: "/admin/organizacoes", icon: Building2 },
  { label: "Equipe da plataforma", path: "/admin/equipe", icon: Users },
  { label: "Segurança", path: "/admin/seguranca", icon: LockKeyhole },
  // COMMERCIAL-OPS-UI-01 — recuperação excepcional de acesso de órgão (D2): só o Owner enxerga; o servidor revalida.
  { label: "Recuperação de acesso", path: "/admin/recuperacao-acesso", icon: LifeBuoy, capability: "platform.owner" },
];

export const CONTROL_CENTER_SECURITY_PATH = "/admin/seguranca";

/**
 * ADMIN-4 — com a política `PLATFORM_ADMIN_MFA_REQUIRED` ligada, uma sessão sem MFA só alcança a própria Segurança (o
 * servidor recusa o restante com MFA_REQUIRED). A tela mostra o caminho em vez de uma cascata de erros.
 */
export function mfaGateActive(security: { mfaRequired: boolean; sessionAmr: string } | undefined, location: string): boolean {
  return Boolean(security?.mfaRequired && security.sessionAmr !== "mfa" && !isActive(location, CONTROL_CENTER_SECURITY_PATH));
}

function isActive(current: string, path: string): boolean {
  if (path === "/admin") return current === "/admin" || current === "/admin/";
  return current === path || current.startsWith(`${path}/`);
}

/** `workspaceSwitch={false}`: telas de um único órgão não montam o seletor, que consulta os nomes dos outros órgãos da conta. */
export function AdminLayout({ children, workspaceSwitch = true }: { children: React.ReactNode; workspaceSwitch?: boolean }) {
  const [location] = useLocation();
  const { user, logout } = useAuth();
  const { me, authority, can } = useControlCenterAuthority();
  const items = CONTROL_CENTER_NAV.filter((i) => !i.capability || can(i.capability));

  const authorityBadge = !authority ? null : authority.isOwner
    ? <StatusBadge label="Owner da plataforma" tone="success" />
    : authority.mode === "transition"
      ? <StatusBadge label="Modo de transição" tone="warning" />
      : <StatusBadge label="Admin da plataforma" tone="info" />;

  const nav = (
    <nav aria-label="Navegação do Control Center" className="flex gap-1 md:flex-col">
      {me.isLoading && <Loader2 className="m-3 h-4 w-4 animate-spin text-slate-400" aria-label="Carregando permissões" />}
      {items.map((item) => {
        const active = isActive(location, item.path);
        return (
          <Link
            key={item.path}
            href={item.path}
            aria-current={active ? "page" : undefined}
            // ADMIN-UX-03 — tela com edição pendente (ex.: Dados da empresa) confirma antes de trocar de rota pelo menu.
            onClick={(e) => { if (!confirmPendingLeave()) e.preventDefault(); }}
            className={cn(
              "flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors",
              active ? "bg-emerald-500/15 font-semibold text-emerald-300" : "text-slate-300 hover:bg-slate-800 hover:text-slate-50",
            )}
          >
            <item.icon className="h-4 w-4" />
            <span className="whitespace-nowrap">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-canvas md:flex" data-shell="control-center">
      <aside className="border-b border-slate-800 bg-slate-950 text-slate-100 md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0 md:flex-col md:border-b-0 md:border-r">
        <div className="flex items-center gap-3 px-4 py-4">
          <img src={APP_LOGO} alt="" className="h-8 w-8 rounded-md bg-slate-100/10 object-contain p-0.5" />
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-tight">LiciGov Pro</p>
            <p className="flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-emerald-400">
              <ShieldCheck className="h-3 w-3" /> Control Center
            </p>
          </div>
        </div>
        <div className="overflow-x-auto px-2 pb-3 md:flex-1 md:overflow-y-auto md:pb-0">{nav}</div>
        <div className="hidden border-t border-slate-800 px-4 py-3 md:block">
          <p className="truncate text-sm font-medium">{user?.name || "Administrador"}</p>
          <p className="truncate text-xs text-slate-400">{user?.email}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">{authorityBadge}</div>
          {workspaceSwitch && <ControlCenterWorkspaceSwitch className="mt-3" />}
          <ControlCenterThemeToggle variant="sidebar" className="mt-3" />
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 w-full justify-start text-slate-300 hover:bg-slate-800 hover:text-slate-50"
            onClick={() => { void logout(); }}
          >
            <LogOut className="mr-2 h-4 w-4" /> Sair
          </Button>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2 md:hidden">
          <div className="min-w-0 text-xs text-muted-foreground">{user?.name}</div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {authorityBadge}
            {workspaceSwitch && <ControlCenterWorkspaceSwitch className="w-44" />}
            <ControlCenterThemeToggle variant="compact" />
            <Button variant="ghost" size="sm" onClick={() => { void logout(); }} aria-label="Sair">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
        {mfaGateActive(me.data?.security, location) ? (
          <div className="mx-auto max-w-xl p-6" data-testid="control-center-mfa-gate">
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-5 text-sm">
              <p className="flex items-center gap-2 font-medium text-foreground">
                <LockKeyhole className="h-4 w-4" /> Verificação em duas etapas obrigatória
              </p>
              <p className="mt-2 text-muted-foreground">
                O Control Center exige MFA para a equipe da plataforma. Cadastre o aplicativo autenticador em Segurança;
                ao confirmar, esta sessão passa a valer com MFA.
              </p>
              <Link href={CONTROL_CENTER_SECURITY_PATH} className={cn(buttonVariants({ size: "sm" }), "mt-4")}>
                Ir para Segurança
              </Link>
            </div>
          </div>
        ) : children}
      </main>
    </div>
  );
}
