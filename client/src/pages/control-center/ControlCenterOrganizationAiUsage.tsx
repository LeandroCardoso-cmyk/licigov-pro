/**
 * CONTROL-CENTER-SCOPE-01 — Consumo de IA de UM órgão, aberto direto pelo endereço (`/admin/financeiro/consumo-ia/:organizationId`,
 * mês opcional em `?mes=AAAA-MM`). A única leitura de consumo é a do órgão do endereço; endereço inválido não consulta nada e erro
 * nunca é trocado pela visão de todos os órgãos.
 */
import { Link, useLocation, useParams, useSearch } from "wouter";
import { Gauge } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { buttonVariants } from "@/components/ui/button";
import { ControlCenterPage, ErrorBlock, LoadingBlock } from "@/components/control-center/ControlCenterPage";
import { formatMonth } from "@/components/control-center/OwnerInsights";
import { AiBreakdownView } from "./economics/AiBreakdownView";
import { currentMonth, isMonth, MonthField } from "./economics/parts";

/** Só o número inteiro positivo, escrito por extenso: "3abc", "03" ou vazio não viram órgão nenhum. */
export function parseOrganizationId(value: string | undefined): number | null {
  return value && /^[1-9]\d{0,9}$/.test(value) ? Number(value) : null;
}

export default function ControlCenterOrganizationAiUsage() {
  const organizationId = parseOrganizationId(useParams<{ organizationId: string }>().organizationId);
  const [path, navigate] = useLocation();
  const month = new URLSearchParams(useSearch()).get("mes") ?? currentMonth();
  const validMonth = isMonth(month);
  const q = trpc.controlCenter.economics.organizationAiUsage.useQuery(
    { month, organizationId: organizationId ?? 0 },
    { retry: false, enabled: organizationId !== null && validMonth },
  );
  // Depois de um erro nada antigo fica na tela, nem do próprio órgão.
  const d = q.error ? undefined : q.data;

  return (
    <ControlCenterPage
      title="Consumo de IA de um órgão"
      description="Só leitura. Esta página consulta apenas o órgão do endereço, inclusive nas execuções sem medição."
      icon={Gauge}
      actions={<Link href="/admin/financeiro" className={buttonVariants({ variant: "outline", size: "sm" })}>Sair para o Financeiro de todos os órgãos</Link>}
    >
      {organizationId === null ? (
        <ErrorBlock title="Endereço sem órgão válido" message="O endereço precisa terminar com o número do órgão. Nada foi consultado." />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <MonthField value={validMonth ? month : ""} onChange={(v) => navigate(`${path}?mes=${encodeURIComponent(v)}`, { replace: true })} max={currentMonth()} />
            <p className="min-w-0 text-sm" data-testid="organization-ai-usage-scope">
              <span className="block break-words font-medium">{d ? d.organization.name : `Órgão ${organizationId}`}</span>
              <span className="text-muted-foreground">{validMonth ? `Órgão nº ${organizationId}, ${formatMonth(month)}` : "Informe o mês no formato AAAA-MM. Nada foi consultado."}</span>
            </p>
          </div>
          {q.isLoading && <LoadingBlock />}
          {q.error && <ErrorBlock message={q.error.message} />}
          {d && <AiBreakdownView d={d} singleOrganization />}
        </div>
      )}
    </ControlCenterPage>
  );
}
