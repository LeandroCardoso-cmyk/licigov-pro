import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch, Redirect } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import LandingPage from "./pages/LandingPage";
import Login from "./pages/Login";
import EsqueciSenha from "./pages/EsqueciSenha";
import RedefinirSenha from "./pages/RedefinirSenha";
import AceitarConvite from "./pages/AceitarConvite";
import BemVindo from "./pages/BemVindo";
import Usuarios from "./pages/Usuarios";
import AdminOrganizacoes from "./pages/AdminOrganizacoes";
// PR B — Pipeline canônico: /processos passa a servir o fluxo Processo → DFD →
// ETP → TR → Edital (ProcessoLicitatorio). As telas legadas Dashboard,
// ProcessDetails, NewProcess e ModuleSelectionDashboard saíram da navegação e
// suas rotas antigas redirecionam para a jornada canônica (ver Router()).
import ProcessoLicitatorio from "./pages/ProcessoLicitatorio";
import CentralJulgamento from "./pages/CentralJulgamento";
import Settings from "./pages/Settings";
import LicitacoesProfilePage from "./pages/LicitacoesProfile";
import Analytics from "./pages/Analytics";
import TermsOfUse from "./pages/TermsOfUse";
import PrivacyPolicy from "./pages/PrivacyPolicy";
// import AuditLogs from "./pages/AuditLogs";
import SolicitarProposta from "./pages/SolicitarProposta";
// import AdminSubscriptions from "./pages/AdminSubscriptions";
import CommercialManagement from "./pages/CommercialManagement";
// ADMIN-1 — LiciGov Control Center (back-office do fornecedor): shell próprio, sem contexto de tenant.
import { withPlatformAdmin } from "./components/control-center/PlatformAdminRoute";
import ControlCenterOverview from "./pages/control-center/ControlCenterOverview";
import ControlCenterClients from "./pages/control-center/ControlCenterClients";
import ControlCenterClientDetail from "./pages/control-center/ControlCenterClientDetail";
import ControlCenterLicenses from "./pages/control-center/ControlCenterLicenses";
import ControlCenterStaff from "./pages/control-center/ControlCenterStaff";
import ControlCenterFinance from "./pages/control-center/ControlCenterFinance";
import ControlCenterOrganizationAiUsage from "./pages/control-center/ControlCenterOrganizationAiUsage";
import ControlCenterSecurity from "./pages/control-center/ControlCenterSecurity";
import ControlCenterAccessRecovery from "./pages/control-center/ControlCenterAccessRecovery";
import ControlCenterFinanceContract from "./pages/control-center/ControlCenterFinanceContract";
import ControlCenterCompanyDocuments from "./pages/control-center/ControlCenterCompanyDocuments";
import ControlCenterCompanyProfile from "./pages/control-center/ControlCenterCompanyProfile";
// import AdminDefaultDashboard from "./pages/AdminDefaultDashboard";
// import AdminContractsReport from "./pages/AdminContractsReport";
// import AdminFinancialReports from "./pages/AdminFinancialReports";
import DocumentSettings from "./pages/DocumentSettings";
import Templates from "./pages/Templates";
import InstitutionalTemplates from "./pages/InstitutionalTemplates";
import InstitutionalTemplateDetail from "./pages/InstitutionalTemplateDetail";
import ActivityReport from "./pages/ActivityReport";
import DepartmentManagement from "./pages/DepartmentManagement";
import AIUsageDashboard from "./pages/AIUsageDashboard";
import AdminPlatforms from "./pages/AdminPlatforms";
import PublicationLogs from "./pages/PublicationLogs";
import NewDirectContract from "./pages/NewDirectContract";
import DirectContractDetails from "./pages/DirectContractDetails";
import DirectContractsAnalytics from "./pages/DirectContractsAnalytics";
import NewContract from "./pages/NewContract";
import ContractDetails from "./pages/ContractDetails";
import ContractAlerts from "./pages/ContractAlerts";
import LegalOpinionDetails from "./pages/LegalOpinionDetails";
import LegalOpinionsAnalytics from "./pages/LegalOpinionsAnalytics";
// RC-1 — Business Domains conectados à navegação principal
import DirectProcurement from "./pages/DirectProcurement";
import ParecerJuridico from "./pages/ParecerJuridico";
import ContratosWorkspace from "./pages/ContratosWorkspace";
import TirarDuvidas from "./pages/TirarDuvidas";
import AuthorizeConnection from "./components/integrations/AuthorizeConnection";
import ConnectionsPage from "./components/integrations/ConnectionsPage";
import CentroOperacoes from "./pages/CentroOperacoes";
import ModoTV from "./pages/ModoTV";
import ExecutiveDashboard from "./pages/ExecutiveDashboard";
import Register from "./pages/Register";
import { useAuth } from "./_core/hooks/useAuth";
import { Loader2 } from "lucide-react";
import { useEffect } from "react";
import { useLocation, useSearch } from "wouter";
import { useKeyboardNavigation } from "./hooks/useKeyboardNavigation";
import { KeyboardShortcutsTooltip } from "./components/KeyboardShortcutsTooltip";
import DashboardLayout from "./components/DashboardLayout";
import { isPublicRoute } from "./lib/publicRoutes";

function AuthenticatedRoute({ component: Component }: { component: React.ComponentType }) {
  const { isAuthenticated, loading } = useAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (!loading && !isAuthenticated) {
      navigate("/login");
    }
  }, [loading, isAuthenticated, navigate]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return <Component />;
}

/**
 * RC-6 — Shell autenticado ÚNICO da aplicação: guarda de auth + DashboardLayout (menu lateral).
 * Aplicado SOMENTE na composição de rota — nenhuma página importa DashboardLayout diretamente,
 * o que evita renderização duplicada do shell. A identidade do componente é estável (const de
 * módulo) para não remontar a árvore a cada render.
 */
function withAuthenticatedShell(Component: React.ComponentType) {
  const Shelled = () => (
    <DashboardLayout>
      <Component />
    </DashboardLayout>
  );
  return () => <AuthenticatedRoute component={Shelled} />;
}

// Wrapper components para evitar re-criação em cada render
const DocumentSettingsRoute = () => <AuthenticatedRoute component={DocumentSettings} />;
// V1 UI/UX Stabilization — Configurações é item do menu lateral: renderiza DENTRO do
// shell (mantém a sidebar, navegação consistente). Antes abria sem shell (sem sidebar).
const SettingsRoute = withAuthenticatedShell(Settings);
// F1 (homologação H5) — Perfil de Licitações para `manager`+ (mesmo painel de Configurações; a página reaplica o gate e o backend reautoriza).
const LicitacoesProfileRoute = withAuthenticatedShell(LicitacoesProfilePage);
const AnalyticsRoute = () => <AuthenticatedRoute component={Analytics} />;
// const AdminSubscriptionsRoute = () => <AuthenticatedRoute component={AdminSubscriptions} />;
// const AdminDefaultDashboardRoute = () => <AuthenticatedRoute component={AdminDefaultDashboard} />;
// const AdminContractsReportRoute = () => <AuthenticatedRoute component={AdminContractsReport} />;
// const AdminFinancialReportsRoute = () => <AuthenticatedRoute component={AdminFinancialReports} />;
// Landing V2 — páginas legais canônicas são PÚBLICAS (acessíveis sem login): a landing
// institucional linka Política de Privacidade e Termos de Uso no rodapé. Renderizam os
// componentes diretamente (sem AuthenticatedRoute), preservando as URLs canônicas
// `/privacidade` e `/termos`. Ver client/src/lib/publicRoutes.ts.
// const AuditLogsRoute = () => <AuthenticatedRoute component={AuditLogs} />;
// V1 UI/UX Stabilization — Templates é item do menu lateral: renderiza DENTRO do shell.
const TemplatesRoute = withAuthenticatedShell(Templates);
// Modelos Institucionais (Lane C) — módulo distinto do `/templates` legado; atrás de flag tenant-scoped (default OFF).
const InstitutionalTemplatesRoute = withAuthenticatedShell(InstitutionalTemplates);
const InstitutionalTemplateDetailRoute = withAuthenticatedShell(InstitutionalTemplateDetail);
const ActivityReportRoute = () => <AuthenticatedRoute component={ActivityReport} />;
const DepartmentManagementRoute = () => <AuthenticatedRoute component={DepartmentManagement} />;
const AIUsageDashboardRoute = () => <AuthenticatedRoute component={AIUsageDashboard} />;
// V1 UI/UX Stabilization — Plataformas é item do menu lateral: renderiza DENTRO do shell.
const AdminPlatformsRoute = withAuthenticatedShell(AdminPlatforms);
const PublicationLogsRoute = () => <AuthenticatedRoute component={PublicationLogs} />;
const NewDirectContractRoute = () => <AuthenticatedRoute component={NewDirectContract} />;
const DirectContractDetailsRoute = () => <AuthenticatedRoute component={DirectContractDetails} />;
const LegalOpinionsAnalyticsRoute = () => <AuthenticatedRoute component={LegalOpinionsAnalytics} />;
const LegalOpinionDetailsRoute = () => <AuthenticatedRoute component={LegalOpinionDetails} />;
// RC-6 — Rotas críticas de homologação renderizadas DENTRO do shell (DashboardLayout).
// V1 UI/UX Stabilization: /dashboard e /centro-operacoes deixam de ser alias da MESMA
// tela (a duplicidade confundia a homologação). Agora são destinos DISTINTOS:
//  - /dashboard        → ExecutiveDashboard: LEITURA executiva (indicadores + próximos
//                        compromissos + atalhos). Sem abas, sem ação.
//  - /centro-operacoes → CentroOperacoes → DepartmentOperationHome: WORKSPACE operacional
//                        (Minha Caixa/pendências, painel, calendário, timeline, registros).
// Ambos consomem SOMENTE endpoints já existentes (departmentOperation.*) — sem backend novo.
const DashboardShellRoute = withAuthenticatedShell(ExecutiveDashboard);
const OperationsHomeShellRoute = withAuthenticatedShell(CentroOperacoes);
// Modo TV: autenticado, mas FORA do shell (tela cheia, sem menu nem ações). Só lê `departmentOperation.tvPanel`.
const ModoTVRoute = () => <AuthenticatedRoute component={ModoTV} />;
// PR B — /processos serve o fluxo canônico (Processo → DFD → ETP → TR → Edital).
const ProcessosShellRoute = withAuthenticatedShell(ProcessoLicitatorio);
const CentralJulgamentoShellRoute = withAuthenticatedShell(CentralJulgamento);
const DirectProcurementShellRoute = withAuthenticatedShell(DirectProcurement);
const ParecerJuridicoShellRoute = withAuthenticatedShell(ParecerJuridico);
const ContratosWorkspaceShellRoute = withAuthenticatedShell(ContratosWorkspace);
const TirarDuvidasShellRoute = withAuthenticatedShell(TirarDuvidas);
const ConnectionsShellRoute = withAuthenticatedShell(ConnectionsPage);
const UsuariosShellRoute = withAuthenticatedShell(Usuarios);
// ADMIN-1 — rotas do Control Center: exigem admin de plataforma e renderizam no AdminLayout (sem consultas de tenant).
// O servidor revalida cada procedure (platformAdminProcedure + capacidades). ADMIN-2: `/admin/documentos` usa o upload
// governado (chave emitida pelo servidor, validação de tipo/tamanho por assinatura de bytes e SHA-256).
const ControlCenterOverviewRoute = withPlatformAdmin(ControlCenterOverview);
const ControlCenterClientsRoute = withPlatformAdmin(ControlCenterClients);
const ControlCenterClientDetailRoute = withPlatformAdmin(ControlCenterClientDetail);
const ControlCenterRequestsRoute = withPlatformAdmin(CommercialManagement);
const ControlCenterLicensesRoute = withPlatformAdmin(ControlCenterLicenses);
const ControlCenterOrganizationsRoute = withPlatformAdmin(AdminOrganizacoes);
const ControlCenterStaffRoute = withPlatformAdmin(ControlCenterStaff);
const ControlCenterCompanyDocumentsRoute = withPlatformAdmin(ControlCenterCompanyDocuments);
const ControlCenterCompanyProfileRoute = withPlatformAdmin(ControlCenterCompanyProfile);
// ADMIN-3 — financeiro do fornecedor (finance.manage): carteira e painel por contrato.
const ControlCenterFinanceRoute = withPlatformAdmin(ControlCenterFinance);
const ControlCenterFinanceContractRoute = withPlatformAdmin(ControlCenterFinanceContract);
const ControlCenterOrganizationAiUsageRoute = withPlatformAdmin(ControlCenterOrganizationAiUsage, { singleOrganization: true });
// ADMIN-4 — segurança da equipe da plataforma (MFA e sessões); acessível sem MFA para permitir o cadastro.
const ControlCenterSecurityRoute = withPlatformAdmin(ControlCenterSecurity);
const ControlCenterAccessRecoveryRoute = withPlatformAdmin(ControlCenterAccessRecovery);

/**
 * G8 — redirect de compatibilidade de rota legada → canônica, PRESERVANDO a query string
 * (ex.: `?processId=`). O alvo `to` já traz o caminho canônico (com o `:id` resolvido pelo
 * chamador). Sempre legado → canônico (nunca o contrário) — não há loop de redirect.
 */
function LegacyRedirect({ to }: { to: string }) {
  const search = useSearch();
  return <Redirect to={search ? `${to}?${search}` : to} replace />;
}

function Router() {
  return (
    <Switch>
      <Route path={"/"} component={LandingPage} />
      {/* V1 UI/UX Stabilization — destinos DISTINTOS (antes eram alias da mesma tela):
              /dashboard = visão executiva (leitura); /centro-operacoes = workspace de ação. */}
      <Route path={"/dashboard"} component={DashboardShellRoute} />
      <Route path={"/centro-operacoes"} component={OperationsHomeShellRoute} />
      <Route path={"/centro-operacoes/tv"} component={ModoTVRoute} />
      {/* PR B — Seletor de módulos legado desativado: redireciona à home canônica. */}
      <Route path={"/modulos"} component={() => <Redirect to="/dashboard" replace />} />
      {/* RC-6 — Business Domains no shell (rotas críticas de homologação) */}
      <Route path={"/central-julgamento"} component={CentralJulgamentoShellRoute} />
      <Route path={"/central-julgamento/:id"} component={CentralJulgamentoShellRoute} />
      <Route path={"/contratacao-direta"} component={DirectProcurementShellRoute} />
      <Route path={"/parecer"} component={ParecerJuridicoShellRoute} />
      <Route path={"/contratos"} component={ContratosWorkspaceShellRoute} />
      <Route path={"/tirar-duvidas"} component={TirarDuvidasShellRoute} />
      {/* EXP-V21 (B) — consentimento sem o shell: sem sessão, o 401 leva ao login e volta para o mesmo pedido. */}
      <Route path={"/integracoes/autorizar"} component={AuthorizeConnection} />
      <Route path={"/integracoes"} component={ConnectionsShellRoute} />
      <Route path={"/usuarios"} component={UsuariosShellRoute} />
      <Route path={"/admin/organizacoes"} component={ControlCenterOrganizationsRoute} />
      <Route path={"/processos"} component={ProcessosShellRoute} />
      {/* ADMIN-1 — rota legada de compatibilidade: a gestão comercial vive no Control Center (Solicitações). */}
      <Route path={"/gestao-comercial"} component={() => <Redirect to="/admin/propostas" replace />} />
      {/* PR B — Criação legada de processo desativada: o novo processo nasce no
              fluxo canônico (/processos → "Novo Processo"). */}
      <Route path={"/novo-processo"} component={() => <Redirect to="/processos" replace />} />
      <Route path={"/personalizacao-documentos"} component={DocumentSettingsRoute} />
      <Route path={"/templates"} component={TemplatesRoute} />
      <Route path={"/modelos-institucionais"} component={InstitutionalTemplatesRoute} />
      <Route path={"/modelos-institucionais/:identityId"} component={InstitutionalTemplateDetailRoute} />
      <Route path={"/auditoria"} component={ActivityReportRoute} />
      <Route path={"/gestao-departamento"} component={DepartmentManagementRoute} />      <Route path={"/admin/ai-costs"} component={AIUsageDashboardRoute} />
      <Route path={"/admin/platforms"} component={AdminPlatformsRoute} />
      <Route path={'/admin/publication-logs'} component={PublicationLogsRoute} />
      {/* ── RC-2: rotas LEGADAS — mantidas apenas por COMPATIBILIDADE (acesso por URL direta).
              NÃO fazem parte da navegação oficial. A operação usa os Business Domains acima:
              /contratacao-direta, /parecer, /contratos, /centro-operacoes. Ver
              docs/architecture/LEGACY_INVENTORY.md. Remoção planejada só após RC-5. ── */}
      {/* ── G8 (RC transição governada) — o CANÔNICO absorve a criação/detalhe contextual.
              REUSA os componentes/serviços/routers existentes (sem arquitetura paralela, sem CRUD
              duplicado). Ordem: rotas estáticas ANTES de `:id`. Auth/tenant preservados via
              AuthenticatedRoute; `?processId=` preservado (o formulário lê da query). ── */}
      <Route path={'/contratacao-direta/novo'} component={NewDirectContractRoute} />
      <Route path={'/contratacao-direta/analytics'} component={() => <AuthenticatedRoute component={DirectContractsAnalytics} />} />
      <Route path={'/contratacao-direta/:id'} component={DirectContractDetailsRoute} />
      <Route path={'/contratos/novo'} component={() => <AuthenticatedRoute component={NewContract} />} />
      <Route path={'/contratos/alertas'} component={() => <AuthenticatedRoute component={ContractAlerts} />} />
      <Route path={'/contratos/:id'} component={() => <AuthenticatedRoute component={ContractDetails} />} />
      {/* R2 / PR-03 (LEG-012, SEM-016/017): a criação de parecer LEGADO foi desligada no servidor; o deep
              link /parecer/novo (inclusive ?contractId=) leva ao workspace canônico. O detalhe legado
              /parecer/:id continua como LEITURA HISTÓRICA. */}
      <Route path={'/parecer/novo'} component={() => <LegacyRedirect to="/parecer" />} />
      <Route path={'/parecer/analytics'} component={LegalOpinionsAnalyticsRoute} />
      <Route path={'/parecer/:id'} component={LegalOpinionDetailsRoute} />

      {/* ── Rotas LEGADAS → redirect de compatibilidade para o canônico (preserva `:id` e query).
              Deep links/bookmarks continuam válidos; a navegação oficial usa os Business Domains.
              Sempre legado → canônico (sem loop). Remoção dos componentes só após RC-5. ── */}
      <Route path={'/direct-contracts/analytics'} component={() => <LegacyRedirect to="/contratacao-direta/analytics" />} />
      <Route path={'/direct-contracts/new'} component={() => <LegacyRedirect to="/contratacao-direta/novo" />} />
      <Route path={'/direct-contracts/:id'}>{(p) => <LegacyRedirect to={`/contratacao-direta/${p.id}`} />}</Route>
      <Route path={'/direct-contracts'} component={() => <LegacyRedirect to="/contratacao-direta" />} />
      <Route path={'/contracts/new'} component={() => <LegacyRedirect to="/contratos/novo" />} />
      <Route path={'/contracts/alerts'} component={() => <LegacyRedirect to="/contratos/alertas" />} />
      <Route path={'/contracts/:id'}>{(p) => <LegacyRedirect to={`/contratos/${p.id}`} />}</Route>
      <Route path={'/contracts'} component={() => <LegacyRedirect to="/contratos" />} />
      <Route path={'/parecer-juridico/analytics'} component={() => <LegacyRedirect to="/parecer/analytics" />} />
      <Route path={'/parecer-juridico/novo'} component={() => <LegacyRedirect to="/parecer" />} />
      <Route path={'/parecer-juridico/:id'}>{(p) => <LegacyRedirect to={`/parecer/${p.id}`} />}</Route>
      <Route path={'/parecer-juridico'} component={() => <LegacyRedirect to="/parecer" />} />
      {/* PR B — Detalhe legado de processo desativado. Documentado expressamente:
              o :id aqui é o ID NUMÉRICO da tabela legada `processes`. O fluxo canônico
              usa IDs string de `procurementProcessesTable` e navega por estado interno
              no shell (não expõe URL por processo). Como (a) não há dados legados e
              (b) os espaços de ID são distintos, NÃO existe deep link válido a
              preservar — o ID não tem alvo canônico. Redireciona à listagem canônica. */}
      <Route path="/processo/:id" component={() => <Redirect to="/processos" replace />} />
      <Route path={"/configuracoes"} component={SettingsRoute} />
      <Route path={"/perfil-licitacoes"} component={LicitacoesProfileRoute} />
      <Route path={"/analytics"} component={AnalyticsRoute} />
      <Route path={"/admin"} component={ControlCenterOverviewRoute} />
      <Route path={"/admin/clientes"} component={ControlCenterClientsRoute} />
      <Route path={"/admin/clientes/:id"} component={ControlCenterClientDetailRoute} />
      <Route path={"/admin/licencas"} component={ControlCenterLicensesRoute} />
      <Route path={"/admin/equipe"} component={ControlCenterStaffRoute} />
      {/* <Route path={"/admin/assinaturas"} component={AdminSubscriptionsRoute} /> */}
      <Route path={"/admin/propostas"} component={ControlCenterRequestsRoute} />
      <Route path={"/admin/empresa"} component={ControlCenterCompanyProfileRoute} />
      <Route path={"/admin/documentos"} component={ControlCenterCompanyDocumentsRoute} />
      <Route path={"/admin/financeiro"} component={ControlCenterFinanceRoute} />
      <Route path={"/admin/financeiro/contratos/:id"} component={ControlCenterFinanceContractRoute} />
      <Route path={"/admin/financeiro/consumo-ia/:organizationId"} component={ControlCenterOrganizationAiUsageRoute} />
      <Route path={"/admin/seguranca"} component={ControlCenterSecurityRoute} />
      <Route path={"/admin/recuperacao-acesso"} component={ControlCenterAccessRecoveryRoute} />
      {/* <Route path={"/admin/inadimplencia"} component={AdminDefaultDashboardRoute} /> */}
      {/* <Route path={"/admin/contratos-limite"} component={AdminContractsReportRoute} /> */}
      {/* <Route path={"/admin/relatorios-financeiros"} component={AdminFinancialReportsRoute} /> */}
      <Route path={"/termos"} component={TermsOfUse} />
      <Route path={"/privacidade"} component={PrivacyPolicy} />
      {/* <Route path={"/audit-logs"} component={AuditLogsRoute} /> */}
      {/* LR-07 — checkout por usuário, "Assinar agora", teste grátis e SLA saíram da jornada comercial ativa (modelo
          institucional: proposta → procedimento do órgão → concessão administrativa). Links antigos caem na proposta. */}
      <Route path={"/planos"} component={() => <Redirect to="/solicitar-proposta" replace />} />
      <Route path={"/solicitar-proposta"} component={SolicitarProposta} />
      {/* PR B — Rotas de teste/debug (/test, /test2, /test3, /test4) removidas da
              aplicação: caem no NotFound, fora de qualquer experiência institucional. */}
      <Route path={"/login"} component={Login} />
      <Route path={"/register"} component={Register} />
      <Route path={"/esqueci-senha"} component={EsqueciSenha} />
      <Route path={"/redefinir-senha"} component={RedefinirSenha} />
      <Route path={"/convite"} component={AceitarConvite} />
      <Route path={"/bem-vindo"} component={BemVindo} />
      <Route path={"/404"} component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  // Atalhos de teclado globais (ESC, Ctrl+Home) — a FUNCIONALIDADE permanece ativa em toda a
  // aplicação (não é desabilitada em rota pública; apenas o overlay informativo é suprimido).
  useKeyboardNavigation();

  // Landing V2 — o overlay "Atalhos de Teclado" pertence à área operacional autenticada e não
  // deve aparecer em superfícies públicas (landing, login, proposta, páginas legais…). Gating
  // centralizado pela classificação canônica de rota pública (client/src/lib/publicRoutes.ts),
  // evitando comparações de pathname espalhadas.
  const [location] = useLocation();
  const shouldShowShortcuts = !isPublicRoute(location);

  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="system">
        <TooltipProvider>
          <Toaster />
          {shouldShowShortcuts && <KeyboardShortcutsTooltip />}
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
