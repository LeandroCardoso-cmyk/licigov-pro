/**
 * ADMIN-1 — shell do LiciGov Control Center (back-office do fornecedor).
 *
 * Identidade visual PRÓPRIA (barra lateral escura, marca "Control Center") para nunca ser confundido com a área dos
 * órgãos. NÃO monta consultas de tenant (sem useOrgRole, sem capabilities do órgão, sem organização selecionada): só
 * `auth.me` (sessão) e `controlCenter.me` (autoridade de plataforma). A navegação esconde o que a conta não pode
 * operar, mas o servidor revalida cada procedure.
 */
import { Link, useLocation } from "wouter";
import type { LucideIcon } from "lucide-react";
import { Building2, ClipboardList, FileCheck2, Gauge, KeyRound, LogOut, ShieldCheck, Users, Briefcase, Loader2, Wallet } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { APP_LOGO } from "@/const";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { cn } from "@/lib/utils";
import { useControlCenterAuthority, type PlatformCapabilityCode } from "./useControlCenterAuthority";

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
  { label: "Documentos da empresa", path: "/admin/documentos", icon: FileCheck2, capability: "commercial.manage" },
  { label: "Financeiro", path: "/admin/financeiro", icon: Wallet, capability: "finance.manage" },
  { label: "Organizações", path: "/admin/organizacoes", icon: Building2 },
  { label: "Equipe da plataforma", path: "/admin/equipe", icon: Users },
];

function isActive(current: string, path: string): boolean {
  if (path === "/admin") return current === "/admin" || current === "/admin/";
  return current === path || current.startsWith(`${path}/`);
}

export function AdminLayout({ children }: { children: React.ReactNode }) {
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
            className={cn(
              "flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
              active ? "bg-emerald-500/15 text-emerald-300" : "text-slate-300 hover:bg-slate-800 hover:text-slate-50",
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
    <div className="min-h-screen bg-background md:flex" data-shell="control-center">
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
          <Button
            variant="ghost"
            size="sm"
            className="mt-3 w-full justify-start text-slate-300 hover:bg-slate-800 hover:text-slate-50"
            onClick={() => { void logout(); }}
          >
            <LogOut className="mr-2 h-4 w-4" /> Sair
          </Button>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2 border-b border-border bg-card px-4 py-2 md:hidden">
          <div className="min-w-0 text-xs text-muted-foreground">{user?.name}</div>
          <div className="flex items-center gap-2">
            {authorityBadge}
            <Button variant="ghost" size="sm" onClick={() => { void logout(); }} aria-label="Sair">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
        {children}
      </main>
    </div>
  );
}
