/**
 * ADMIN-3 — carteira financeira do FORNECEDOR: contratos comerciais (não rascunho) com empenhado, saldo de empenho,
 * faturado, recebido e a receber. Valores calculados no servidor a partir do livro (centavos inteiros). Exige
 * `finance.manage` (o servidor revalida em cada procedure).
 */
import { Link } from "wouter";
import { Wallet } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ControlCenterPage, EmptyBlock, ErrorBlock, LoadingBlock, formatCalendarDate } from "@/components/control-center/ControlCenterPage";
import { CONTRACT_STATE_TONES, formatCents } from "@/components/control-center/commercialUi";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConsolidatedTab } from "@/components/control-center/economics/ConsolidatedTab";
import { AiBreakdownTab } from "@/components/control-center/economics/AiBreakdownTab";
import { ClientsEconomicsTab } from "@/components/control-center/economics/ClientsEconomicsTab";
import { ExpensesTab } from "@/components/control-center/economics/ExpensesTab";
import { ScenariosTab } from "@/components/control-center/economics/ScenariosTab";
import { ReconciliationTab } from "@/components/control-center/economics/ReconciliationTab";

const TABS = [
  ["carteira", "Carteira", PortfolioTab], ["resultado", "Resultado gerencial", ConsolidatedTab], ["clientes", "Por cliente", ClientsEconomicsTab], ["ia", "Consumo de IA", AiBreakdownTab],
  ["despesas", "Despesas", ExpensesTab], ["cenarios", "Cenários", ScenariosTab], ["conciliacao", "Conciliação de IA", ReconciliationTab],
] as const;

/** EXP-V21 D — a carteira segue como estava; a economia gerencial entra em abas da mesma tela. */
export default function ControlCenterFinance() {
  return (
    <ControlCenterPage
      title="Financeiro"
      description="Contratos, notas e recebimentos registrados, e a economia gerencial do serviço. Sem emissão de nota, cobrança ou integração bancária."
      icon={Wallet}
    >
      <Tabs defaultValue="carteira">
        <div className="mb-4 overflow-x-auto pb-1"><TabsList>{TABS.map(([v, label]) => <TabsTrigger key={v} value={v}>{label}</TabsTrigger>)}</TabsList></div>
        {TABS.map(([v, , Tab]) => <TabsContent key={v} value={v}><Tab /></TabsContent>)}
      </Tabs>
    </ControlCenterPage>
  );
}

function PortfolioTab() {
  const catalog = trpc.controlCenter.finance.catalog.useQuery(undefined, { staleTime: Infinity, retry: false });
  const list = trpc.controlCenter.finance.contracts.list.useQuery(undefined, { retry: false });
  const stateLabel = (s: string) => (catalog.data?.contractStateLabels as Record<string, string> | undefined)?.[s] ?? s;
  const rows = list.data ?? [];
  type SumKey = "committedCents" | "availableCents" | "billedGrossCents" | "billedWithheldCents" | "billedNetCents" | "receivedCents" | "outstandingCents" | "overdueCents";
  const sum = (k: SumKey) => rows.reduce((s, r) => s + r[k], 0);

  return (
    <>
      {list.isLoading && <LoadingBlock />}
      {list.error && <ErrorBlock message={list.error.message} />}
      {list.data && rows.length === 0 && (
        <EmptyBlock icon={Wallet} title="Nenhum contrato ativo" description="Ative um contrato comercial (Clientes › contrato assinado) para registrar empenhos e faturamento." />
      )}
      {rows.length > 0 && (
        <>
          {/* ADMIN-UX-02 (UX-20): bruto, retenções e líquido explícitos; saldo de empenho usa o BRUTO, "a receber" o LÍQUIDO. */}
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="finance-portfolio-totals">
            {([
              ["Empenhado", sum("committedCents")], ["Saldo de empenho", sum("availableCents")],
              ["Faturado bruto", sum("billedGrossCents")], ["Retenções", sum("billedWithheldCents")],
              ["Faturado líquido", sum("billedNetCents")], ["Recebido", sum("receivedCents")],
              ["A receber (líquido)", sum("outstandingCents")], ["Vencido", sum("overdueCents")],
            ] as const).map(([label, v]) => (
              <Card key={label}><CardContent className="p-3">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className={`text-lg font-semibold ${label === "Vencido" && v > 0 ? "text-destructive" : "text-foreground"}`}>{formatCents(v)}</p>
              </CardContent></Card>
            ))}
          </div>
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="p-2">Contrato</th><th className="p-2">Cliente</th><th className="p-2">Vigência</th><th className="p-2">Situação</th>
                  <th className="p-2 text-right">Empenhado</th><th className="p-2 text-right">Saldo empenho</th>
                  <th className="p-2 text-right">Bruto</th><th className="p-2 text-right">Retenções</th><th className="p-2 text-right">Líquido</th>
                  <th className="p-2 text-right">Recebido</th><th className="p-2 text-right">A receber</th><th className="p-2 text-right">Vencido</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    <td className="p-2"><Link href={`/admin/financeiro/contratos/${r.id}`} className="font-medium text-emerald-700 hover:underline dark:text-emerald-300">{r.contractNumber}</Link></td>
                    <td className="p-2">{r.clientName}</td>
                    <td className="p-2 text-xs">{formatCalendarDate(r.startsOn)} – {r.endsOn ? formatCalendarDate(r.endsOn) : "indeterminado"}</td>
                    <td className="p-2"><StatusBadge label={stateLabel(r.displayState)} tone={CONTRACT_STATE_TONES[r.displayState] ?? "neutral"} /></td>
                    <td className="whitespace-nowrap p-2 text-right">{formatCents(r.committedCents)}</td>
                    <td className="whitespace-nowrap p-2 text-right">{formatCents(r.availableCents)}</td>
                    <td className="whitespace-nowrap p-2 text-right">{formatCents(r.billedGrossCents)}</td>
                    <td className="whitespace-nowrap p-2 text-right">{formatCents(r.billedWithheldCents)}</td>
                    <td className="whitespace-nowrap p-2 text-right">{formatCents(r.billedNetCents)}</td>
                    <td className="whitespace-nowrap p-2 text-right">{formatCents(r.receivedCents)}</td>
                    <td className="whitespace-nowrap p-2 text-right font-medium">{formatCents(r.outstandingCents)}</td>
                    <td className={`whitespace-nowrap p-2 text-right ${r.overdueCents > 0 ? "font-medium text-destructive" : ""}`}>{formatCents(r.overdueCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
