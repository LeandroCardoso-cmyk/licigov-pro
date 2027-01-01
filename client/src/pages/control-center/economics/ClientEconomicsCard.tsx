/** EXP-V21 D3 — perfil gerencial de um cliente: receita por evento, consumo de IA, custos diretos e tendência de seis meses. */
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorBlock, LoadingBlock, formatCalendarDate } from "@/components/control-center/ControlCenterPage";
import { formatCents } from "@/components/control-center/commercialUi";
import { formatMonth, Kpi } from "@/components/control-center/OwnerInsights";
import { FxNote, INT, isFloor, known, PartialMark, percentOf, Registered, Unavailable, usageCost } from "./parts";

export function ClientEconomicsCard({ clientId }: { clientId: number }) {
  const q = trpc.controlCenter.economics.client.useQuery({ clientId }, { retry: false });
  const d = q.data;
  const now = d?.months[d.months.length - 1];
  return (
    <Card data-testid="client-economics">
      <CardHeader>
        <CardTitle className="text-base">Situação gerencial</CardTitle>
        <CardDescription>Visão interna do fornecedor, não contábil. O saldo desconta só os custos registrados e não é lucro.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {q.isLoading && <LoadingBlock />}
        {q.error && <ErrorBlock message={q.error.message} />}
        {d && now && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Kpi label="Base mensal" value={now.revenueBaseCents === null ? "Não informada" : formatCents(now.revenueBaseCents)}
                hint={`${d.revenue.contractsInForce} contrato(s) em vigor${now.revenueBaseCents !== null && now.withoutMonthlyValue > 0 ? `, ${now.withoutMonthlyValue} sem valor mensal e fora da base` : ""}${d.revenue.nextEndsOn ? `; próximo término em ${formatCalendarDate(d.revenue.nextEndsOn)}` : ""}`} />
              <Kpi label="Valor contratado" value={formatCents(d.revenue.contractedTotalCents)} hint="Total dos contratos em vigor" />
              <Kpi label="Faturado líquido" value={formatCents(d.revenue.billedNetCents)} hint={`Recebido ${formatCents(d.revenue.receivedCents)}; a receber ${formatCents(d.revenue.outstandingCents)}`} />
              <Kpi label={now.balanceLabel} value={known(now.balanceCents)} hint={`${now.balanceCents !== null && !now.complete ? "Parcial. " : ""}IA: ${known(now.aiCents)} (${percentOf(now.aiShareBp)} da base), mês em andamento`} />
            </div>
            <Unavailable available={d.expensesAvailable} />
            {now.gaps.length > 0 && <p className="text-sm text-muted-foreground">{now.gaps.map((g) => d.gapLabels[g]).join(" ")}</p>}
            <div className="overflow-x-auto rounded-md border border-border">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Mês</TableHead><TableHead className="text-right">Chamadas de IA</TableHead><TableHead className="text-right">Custo de IA</TableHead><TableHead className="text-right">Em reais</TableHead>
                  <TableHead className="text-right">Custos diretos</TableHead><TableHead className="text-right">Saldo</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {[...d.months].reverse().map((m) => (
                    <TableRow key={m.month}>
                      <TableCell>{formatMonth(m.month)}</TableCell>
                      <TableCell className="text-right tabular-nums">{m.usage ? INT.format(m.usage.calls) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{m.usage ? usageCost(m.usage, m.uncovered) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{known(m.aiCents)}<PartialMark show={m.aiCents !== null && m.gaps.some(isFloor)} /></TableCell>
                      <TableCell className="text-right tabular-nums"><Registered available={d.expensesAvailable} count={m.directCount} cents={m.directCents} withoutFx={m.directWithoutFx} /></TableCell>
                      <TableCell className="text-right tabular-nums">{known(m.balanceCents)}<PartialMark show={m.balanceCents !== null && !m.complete} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <FxNote fx={d.fx} month={now.month} />
            <p className="text-xs text-muted-foreground">
              {d.usage ? `Uso acumulado do órgão: ${INT.format(d.usage.members)} pessoa(s) ativa(s), ${INT.format(d.usage.processes)} licitação(ões), ${INT.format(d.usage.directProcesses)} contratação(ões) direta(s), ${INT.format(d.usage.officialDocuments)} documento(s) oficial(is). ` : ""}
              Suporte e armazenamento não são medidos por cliente: entram só se lançados como custo direto.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
