import { useAuth } from "@/_core/hooks/useAuth";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { APP_LOGO, APP_TITLE } from "@/const";
import { useTheme, type Theme } from "@/contexts/ThemeContext";
import { useIsMobile } from "@/hooks/useMobile";
import { Check, LayoutDashboard, LogOut, Monitor, Moon, PanelLeft, Plug, Settings, Gauge, FileText, FileCheck, Scale, ScrollText, LibraryBig, HelpCircle, Sun, Users, Building2, SlidersHorizontal, Gavel } from "lucide-react";
import { CSSProperties, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { canGovernLicitacoesProfile } from "@/utils/orgPermissions";
import { confirmPendingLeave } from "@/lib/leaveGuard";
import { trpc } from "@/lib/trpc";
import { DashboardLayoutSkeleton } from './DashboardLayoutSkeleton';
import { Button } from "./ui/button";
import { browserStorage } from "@/_core/sessionState";
import { activeWorkspaceStillAuthorized, needsWorkspaceChoice, readActiveWorkspace, type ActiveWorkspace } from "@/lib/workspaceContext";
import { WorkspaceChooser, WorkspaceMenuItems, activeWorkspaceLabel, useMyWorkspaces } from "./environment/WorkspaceSwitcher";

// RC-1 — navegação principal consolidada (Business Domains conectados).
// Caminhos alinhados ao registro canônico client/src/config/businessDomains.ts.
const menuItems = [
  { icon: LayoutDashboard, label: "Dashboard", path: "/dashboard" },
  { icon: Gauge, label: "Centro de Operações", path: "/centro-operacoes" },
  { icon: FileText, label: "Processo Licitatório", path: "/processos" },
  // Central de Julgamento: só aparece quando liberada para o órgão (o servidor reautoriza cada operação).
  { icon: Gavel, label: "Central de Julgamento", path: "/central-julgamento", requiresJudgmentCentral: true },
  { icon: FileCheck, label: "Contratação Direta", path: "/contratacao-direta" },
  { icon: Scale, label: "Parecer Jurídico", path: "/parecer" },
  { icon: ScrollText, label: "Contratos", path: "/contratos" },
  { icon: HelpCircle, label: "Tirar Dúvidas", path: "/tirar-duvidas" },
  { icon: LibraryBig, label: "Templates", path: "/templates" },
  // Modelos Institucionais — módulo distinto do "Templates" pessoal legado; `requiresInstitutionalTemplates`: só aparece quando a
  // flag tenant-scoped está LIGADA e o módulo está integrado (o backend reautoriza cada operação).
  { icon: LibraryBig, label: "Modelos Institucionais", path: "/modelos-institucionais", requiresInstitutionalTemplates: true },
  // PR A.1 — gestão de membros/convites da organização. `requiresOrgAdmin`: só aparece para papel
  // organizacional admin/owner (mesmo gate do backend, orgRoleProcedure("admin")). Operador,
  // Visualizador e Gestor NÃO veem este item.
  { icon: Users, label: "Usuários", path: "/usuarios", requiresOrgAdmin: true },
  // Identidade institucional documental (nome, CNPJ, logo, rodapé) é tenant-scoped e restrita a
  // admin/owner (mesmo gate do backend, orgRoleProcedure("admin")). Operator/Manager/Viewer não veem.
  { icon: Settings, label: "Configurações", path: "/configuracoes", requiresOrgAdmin: true },
  // F1 (homologação H5) — Perfil de Licitações do órgão: `requiresLicitacoesProfileGovern` = manager/admin/owner (espelho do piso `govern`
  // do backend, que reautoriza cada escrita com membership real); exige também o módulo de Modelos Institucionais ligado (gravação depende dele).
  { icon: SlidersHorizontal, label: "Perfil de Licitações", path: "/perfil-licitacoes", requiresLicitacoesProfileGovern: true, requiresInstitutionalTemplates: true },
  // EXP-V21 (B) — assistentes conectados: só aparece quando a integração foi liberada para o órgão (flag do servidor).
  { icon: Plug, label: "Assistentes conectados", path: "/integracoes", requiresMcpGateway: true },
  { icon: Settings, label: "Plataformas", path: "/admin/platforms", adminOnly: true },
  // ADMIN-1 — atalho para o back-office do fornecedor (shell próprio; organizações, clientes, licenças e equipe).
  { icon: Building2, label: "Control Center", path: "/admin", adminOnly: true },
];

// Controle de tema institucional (footer da sidebar) — claro / escuro / sistema.
const THEME_OPTIONS: Array<{ value: Theme; label: string; icon: typeof Sun }> = [
  { value: "light", label: "Claro", icon: Sun },
  { value: "dark", label: "Escuro", icon: Moon },
  { value: "system", label: "Sistema", icon: Monitor },
];

const SIDEBAR_WIDTH_KEY = "sidebar-width";
const DEFAULT_WIDTH = 280;
const MIN_WIDTH = 200;
const MAX_WIDTH = 480;

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = localStorage.getItem(SIDEBAR_WIDTH_KEY);
    return saved ? parseInt(saved, 10) : DEFAULT_WIDTH;
  });
  const { loading, user } = useAuth();

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, sidebarWidth.toString());
  }, [sidebarWidth]);

  if (loading) {
    return <DashboardLayoutSkeleton />
  }

  if (!user) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="flex flex-col items-center gap-8 p-8 max-w-md w-full">
          <div className="flex flex-col items-center gap-6">
            <div className="relative group">
              <div className="relative">
                <img
                  src={APP_LOGO}
                  alt={APP_TITLE}
                  className="h-20 w-20 rounded-xl object-cover shadow"
                />
              </div>
            </div>
            <div className="text-center space-y-2">
              <h1 className="text-2xl font-bold tracking-tight">{APP_TITLE}</h1>
              <p className="text-sm text-muted-foreground">
                Entre na sua conta para continuar
              </p>
            </div>
          </div>
          <Button
            onClick={() => {
              window.location.href = "/login";
            }}
            size="lg"
            className="w-full shadow-lg hover:shadow-xl transition-all"
          >
            Entrar
          </Button>
        </div>
      </div>
    );
  }

  return <WorkspaceGate isPlatformAccount={user.role === "admin"} sidebarWidth={sidebarWidth} setSidebarWidth={setSidebarWidth}>{children}</WorkspaceGate>;
}

/**
 * ACCESS-UX-01 — antes de montar o shell (e qualquer consulta de tenant), garante um ambiente válido: conta de plataforma
 * sem órgão escolhido, servidor com vários vínculos sem escolha ou vínculo revogado ⇒ tela de escolha de ambiente.
 */
function WorkspaceGate({ isPlatformAccount, sidebarWidth, setSidebarWidth, children }: {
  isPlatformAccount: boolean;
  sidebarWidth: number;
  setSidebarWidth: (width: number) => void;
  children: React.ReactNode;
}) {
  const workspacesQuery = useMyWorkspaces();
  const active = readActiveWorkspace(browserStorage());
  const workspaces = workspacesQuery.data;

  if (active.kind === "none" && isPlatformAccount) {
    return <WorkspaceChooser workspaces={workspaces} loading={workspacesQuery.isLoading} isPlatformAccount />;
  }
  if (workspaces && needsWorkspaceChoice(active, workspaces, isPlatformAccount)) {
    return <WorkspaceChooser workspaces={workspaces} loading={false} isPlatformAccount={isPlatformAccount} />;
  }
  if (workspaces && !activeWorkspaceStillAuthorized(active, workspaces, isPlatformAccount)) {
    return <WorkspaceChooser workspaces={workspaces} loading={false} revoked isPlatformAccount={isPlatformAccount} />;
  }
  // Ambiente institucional de conta de plataforma: só monta o shell depois de confirmar o vínculo no servidor.
  if (active.kind === "institutional" && !workspaces) {
    return workspacesQuery.isError
      ? <WorkspaceChooser workspaces={undefined} loading={false} isPlatformAccount={isPlatformAccount} />
      : <DashboardLayoutSkeleton />;
  }

  return (
    <SidebarProvider
      // Tablet (< 1024 px): começa recolhido em ícones para não consumir ~1/3 da largura; o usuário pode expandir.
      defaultOpen={typeof window === "undefined" || window.innerWidth >= 1024}
      style={
        {
          "--sidebar-width": `${sidebarWidth}px`,
        } as CSSProperties
      }
    >
      <DashboardLayoutContent setSidebarWidth={setSidebarWidth} active={active} isPlatformAccount={isPlatformAccount} workspaces={workspaces}>
        {children}
      </DashboardLayoutContent>
    </SidebarProvider>
  );
}

type DashboardLayoutContentProps = {
  children: React.ReactNode;
  setSidebarWidth: (width: number) => void;
  active: ActiveWorkspace;
  isPlatformAccount: boolean;
  workspaces: ReturnType<typeof useMyWorkspaces>["data"];
};

function DashboardLayoutContent({
  children,
  setSidebarWidth,
  active,
  isPlatformAccount,
  workspaces,
}: DashboardLayoutContentProps) {
  // ACCESS-UX-01 — no ambiente institucional a conta de plataforma é servidor do órgão: atalhos de plataforma somem do
  // menu (o retorno ao Control Center fica no menu do usuário, com a trilha da alternância).
  const showPlatformItems = isPlatformAccount && active.kind !== "institutional";
  const workspaceLabel = activeWorkspaceLabel(active, isPlatformAccount);
  const { user, logout } = useAuth();
  const { canManageUsers, role: orgRole, organizationName } = useOrgRole();
  const mcp = trpc.mcpConnections.overview.useQuery(undefined, { retry: false, staleTime: 5 * 60_000 });
  const mcpReleased = !!mcp.data && mcp.data.availability !== "flag_off";
  const templatesCaps = trpc.institutionalTemplates.getCapabilities.useQuery(undefined, { retry: false, staleTime: 5 * 60_000 });
  const judgmentAccess = trpc.judgment.availability.useQuery(undefined, { retry: false, staleTime: 300_000 });
  const institutionalTemplatesEnabled = templatesCaps.data?.enabled === true;
  const { theme, setTheme } = useTheme();
  const [location, setLocation] = useLocation();
  const { state, toggleSidebar } = useSidebar();
  const isCollapsed = state === "collapsed";
  const [isResizing, setIsResizing] = useState(false);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const activeMenuItem = menuItems.find(item => item.path === location);
  const isMobile = useIsMobile();

  useEffect(() => {
    if (isCollapsed) {
      setIsResizing(false);
    }
  }, [isCollapsed]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing) return;

      const sidebarLeft = sidebarRef.current?.getBoundingClientRect().left ?? 0;
      const newWidth = e.clientX - sidebarLeft;
      if (newWidth >= MIN_WIDTH && newWidth <= MAX_WIDTH) {
        setSidebarWidth(newWidth);
      }
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    if (isResizing) {
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    }

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isResizing, setSidebarWidth]);

  return (
    <>
      <div className="relative" ref={sidebarRef}>
        <Sidebar
          collapsible="icon"
          className="border-r-0"
          disableTransition={isResizing}
        >
          <SidebarHeader className="h-16 justify-center">
            <div className="flex items-center gap-3 pl-2 group-data-[collapsible=icon]:px-0 transition-all w-full">
              {isCollapsed ? (
                <div className="relative h-8 w-8 shrink-0 group">
                  <img
                    src={APP_LOGO}
                    className="h-8 w-8 rounded-md object-cover ring-1 ring-border"
                    alt="Logo"
                  />
                  <button
                    onClick={toggleSidebar}
                    className="absolute inset-0 flex items-center justify-center bg-accent rounded-md ring-1 ring-border opacity-0 group-hover:opacity-100 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <PanelLeft className="h-4 w-4 text-foreground" />
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={APP_LOGO}
                      className="h-8 w-8 rounded-md object-cover ring-1 ring-border shrink-0"
                      alt="Logo"
                    />
                    <span className="font-semibold tracking-tight truncate">
                      {APP_TITLE}
                    </span>
                  </div>
                  <button
                    onClick={toggleSidebar}
                    className="ml-auto h-8 w-8 flex items-center justify-center hover:bg-accent rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
                  >
                    <PanelLeft className="h-4 w-4 text-muted-foreground" />
                  </button>
                </>
              )}
            </div>
          </SidebarHeader>

          <SidebarContent className="gap-0">
            <SidebarMenu className="px-2 py-1">
              {menuItems
                .filter(item => !item.adminOnly || showPlatformItems)
                // PR A.1 — itens `requiresOrgAdmin` só para papel organizacional admin/owner.
                .filter(item => !("requiresOrgAdmin" in item && item.requiresOrgAdmin) || canManageUsers)
                .filter(item => !("requiresLicitacoesProfileGovern" in item && item.requiresLicitacoesProfileGovern) || canGovernLicitacoesProfile(orgRole))
                .filter(item => !("requiresJudgmentCentral" in item && item.requiresJudgmentCentral) || judgmentAccess.data?.enabled === true)
                .filter(item => !("requiresInstitutionalTemplates" in item && item.requiresInstitutionalTemplates) || institutionalTemplatesEnabled)
                .filter(item => !("requiresMcpGateway" in item && item.requiresMcpGateway) || mcpReleased)
                .map(item => {
                const isActive = location === item.path;
                return (
                  <SidebarMenuItem key={item.path}>
                    <SidebarMenuButton
                      isActive={isActive}
                      // Pós-homologação (Frente A): sair da tela com edição não salva pede confirmação (cancelar = permanecer).
                      onClick={() => { if (item.path !== location && !confirmPendingLeave()) return; setLocation(item.path); }}
                      tooltip={item.label}
                      className={`h-10 transition-all font-normal`}
                    >
                      <item.icon
                        className={`h-4 w-4 ${isActive ? "text-primary" : ""}`}
                      />
                      <span>{item.label}</span>
                      {item.adminOnly && (
                        <span className="ml-auto text-xs bg-primary/10 text-primary px-2 py-0.5 rounded">
                          Admin
                        </span>
                      )}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarContent>

          <SidebarFooter className="p-3">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-3 rounded-lg px-1 py-1 hover:bg-accent/50 transition-colors w-full text-left group-data-[collapsible=icon]:justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Avatar className="h-9 w-9 border shrink-0">
                    <AvatarFallback className="text-xs font-medium">
                      {user?.name?.charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0 group-data-[collapsible=icon]:hidden">
                    <p className="text-sm font-medium truncate leading-none">
                      {user?.name || "-"}
                    </p>
                    <p className="text-xs text-muted-foreground truncate mt-1.5">
                      {user?.email || "-"}
                    </p>
                    {organizationName && (
                      <p className="text-xs text-muted-foreground truncate mt-1" title={organizationName}>
                        <span className="sr-only">Órgão ativo: </span>
                        <Building2 className="mr-1 inline h-3 w-3 align-[-1px]" aria-hidden="true" />
                        {organizationName}
                      </p>
                    )}
                    {workspaceLabel && (
                      <p
                        className={`mt-1 inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide ${active.kind === "institutional" ? "bg-primary/10 text-primary" : "bg-amber-500/15 text-amber-700 dark:text-amber-300"}`}
                        data-testid="active-workspace-label"
                      >
                        {workspaceLabel}
                      </p>
                    )}
                  </div>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <WorkspaceMenuItems workspaces={workspaces} active={active} />
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  Tema
                </DropdownMenuLabel>
                {THEME_OPTIONS.map((option) => {
                  const active = theme === option.value;
                  return (
                    <DropdownMenuItem
                      key={option.value}
                      onClick={() => setTheme(option.value)}
                      aria-label={`Tema ${option.label}`}
                      aria-current={active ? "true" : undefined}
                      className="cursor-pointer"
                    >
                      <option.icon className="mr-2 h-4 w-4" />
                      <span>{option.label}</span>
                      {active && <Check className="ml-auto h-4 w-4 text-primary" />}
                    </DropdownMenuItem>
                  );
                })}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => { if (confirmPendingLeave()) logout(); }}
                  aria-label="Sair da conta"
                  className="cursor-pointer text-destructive focus:text-destructive"
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  <span>Sair</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarFooter>
        </Sidebar>
        <div
          className={`absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-primary/20 transition-colors ${isCollapsed ? "hidden" : ""}`}
          onMouseDown={() => {
            if (isCollapsed) return;
            setIsResizing(true);
          }}
          style={{ zIndex: 50 }}
        />
      </div>

      <SidebarInset>
        {isMobile && (
          <div className="flex border-b h-14 items-center justify-between bg-background/95 px-2 backdrop-blur supports-[backdrop-filter]:backdrop-blur sticky top-0 z-40">
            <div className="flex items-center gap-2">
              <SidebarTrigger className="h-9 w-9 rounded-lg bg-background" />
              <div className="flex items-center gap-3">
                <div className="flex flex-col gap-1">
                  <span className="tracking-tight text-foreground">
                    {activeMenuItem?.label ?? APP_TITLE}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
        <main className="flex-1 p-4">{children}</main>
      </SidebarInset>
    </>
  );
}
