/**
 * ADMIN-1 — Visão geral do Control Center. Somente indicadores REAIS de plataforma (`controlCenter.overview`):
 * clientes por situação comercial, solicitações não convertidas, organizações, licenças por estado/integridade e o
 * modo do enforcement comercial. Nenhuma métrica de tenant, nenhum dado de documento institucional.
 * ADMIN-4 — alertas do back-office (por área), indicadores financeiros reais e uso/custo de IA (finance.manage).
 */
import { Link } from "wouter";
import { AlertTriangle, Briefcase, Building2, ClipboardList, Gauge, KeyRound, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ControlCenterPage, ErrorBlock, LoadingBlock } from "@/components/control-center/ControlCenterPage";
import { useControlCenterAuthority } from "@/components/control-center/useControlCenterAuthority";
import { AiCostCard, AlertsCard, FinanceInsightsCard } from "@/components/control-center/OwnerInsights";

const CLIENT_STATUS_LABELS: Record<string, string> = {
  prospect: "Prospecção", onboarding: "Implantação", active: "Ativos", suspended: "Suspensos", terminated: "Encerrados",
};
const LICENSE_STATE_LABELS: Record<string, string> = {
  active: "Ativas", expiring_soon: "Próximas do vencimento", scheduled: "Agendadas", expired: "Expiradas", suspended: "Suspensas", reactivated: "Reativadas",
};
const ENFORCEMENT_LABELS: Record<string, string> = {
  off: "Desligado (padrão)", observe: "Somente observação", enforce: "Aplicado",
};

function Stat({ label, value, href, hint }: { label: string; value: number | string; href?: string; hint?: string }) {
  const body = (
    <div className="rounded-lg border border-border bg-card p-4 transition-colors hover:border-emerald-500/40">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-foreground">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export default function ControlCenterOverview() {
  const { authority, can } = useControlCenterAuthority();
  const overview = trpc.controlCenter.overview.useQuery(undefined, { retry: false });

  return (
    <ControlCenterPage
      title="Visão geral"
      description="Back-office do fornecedor: clientes, licenças e organizações da plataforma. Dados de órgãos e documentos institucionais não aparecem aqui."
      icon={Gauge}
    >
      {authority?.mode === "transition" && (
        <div className="mb-6 flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-medium text-foreground">Owner da plataforma ainda não designado (modo de transição)</p>
            <p className="text-muted-foreground">
              Os administradores mantêm o acesso atual. A designação do Owner é feita por comando governado e auditado
              (<code>pnpm platform:owner:bootstrap</code>), executado pelo responsável pela plataforma — nunca pela interface.
            </p>
          </div>
        </div>
      )}

      {overview.isLoading && <LoadingBlock />}
      {overview.error && <ErrorBlock message={overview.error.message} />}
      {overview.data && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base"><Briefcase className="h-4 w-4" /> Clientes comerciais</CardTitle>
              <CardDescription>Situação comercial (CRM). Não altera o acesso dos órgãos — o acesso é governado pelas licenças.</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 md:grid-cols-6">
              {Object.entries(CLIENT_STATUS_LABELS).map(([k, label]) => (
                <Stat key={k} label={label} value={overview.data.clientsByStatus[k] ?? 0} href={can("commercial.manage") ? "/admin/clientes" : undefined} />
              ))}
              <Stat
                label="Solicitações não convertidas"
                value={overview.data.unconvertedRequests}
                href={can("commercial.manage") ? "/admin/propostas" : undefined}
              />
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><KeyRound className="h-4 w-4" /> Licenças por módulo</CardTitle>
                <CardDescription>
                  Pares órgão × módulo. "Próxima do vencimento" = até {overview.data.expiringSoonDays} dias.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                  {Object.entries(LICENSE_STATE_LABELS).map(([k, label]) => (
                    <Stat key={k} label={label} value={overview.data.licenses[k] ?? 0} href={can("licensing.manage") ? "/admin/licencas" : undefined} />
                  ))}
                </div>
                {(overview.data.licenses.integrity_ambiguous ?? 0) > 0 && (
                  <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="h-4 w-4" />
                    {overview.data.licenses.integrity_ambiguous} par(es) com licenças legadas duplicadas aguardam reconciliação humana.
                  </p>
                )}
                {(overview.data.licenses.integrity_invalid_date ?? 0) > 0 && (
                  <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="h-4 w-4" />
                    {overview.data.licenses.integrity_invalid_date} licença(s) com data de término inválida.
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><Building2 className="h-4 w-4" /> Organizações e enforcement</CardTitle>
                <CardDescription>Bloqueio institucional de segurança é distinto da suspensão comercial.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <Stat label="Organizações" value={overview.data.organizations.total} href="/admin/organizacoes" />
                  <Stat label="Ativas" value={overview.data.organizations.active} hint="Não bloqueadas institucionalmente" />
                </div>
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3 text-sm">
                  <ShieldCheck className="h-4 w-4 text-muted-foreground" />
                  <span className="text-muted-foreground">Enforcement comercial:</span>
                  <StatusBadge
                    label={ENFORCEMENT_LABELS[overview.data.enforcement.mode] ?? overview.data.enforcement.mode}
                    tone={overview.data.enforcement.mode === "enforce" ? "danger" : overview.data.enforcement.mode === "observe" ? "info" : "neutral"}
                  />
                  {overview.data.enforcement.mode !== "off" && (
                    <span className="text-xs text-muted-foreground">
                      Escopo: {overview.data.enforcement.scope === "all" ? "todos os órgãos" : `${overview.data.enforcement.scope} órgão(s)`}
                    </span>
                  )}
                  {overview.data.enforcement.invalid && <StatusBadge label="Configuração inválida — desligado" tone="warning" />}
                </div>
              </CardContent>
            </Card>
          </div>

          <AlertsCard />
          {can("finance.manage") && <FinanceInsightsCard />}
          {can("finance.manage") && <AiCostCard />}

          {!can("commercial.manage") && !can("licensing.manage") && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <ClipboardList className="h-4 w-4" /> Sua conta não tem capacidades comerciais ou de licenciamento delegadas pelo Owner.
            </p>
          )}
        </div>
      )}
    </ControlCenterPage>
  );
}
