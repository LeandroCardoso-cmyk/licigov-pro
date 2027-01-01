/** EXP-V21 D3 — situação gerencial por cliente no mês, contra o mês anterior. */
import { useState } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorBlock, LoadingBlock } from "@/components/control-center/ControlCenterPage";
import { formatCents } from "@/components/control-center/commercialUi";
import { Kpi } from "@/components/control-center/OwnerInsights";
import { isFloor, currentMonth, FxNote, isMonth, known, MonthField, PartialMark, percentOf, Registered, registeredText, Unavailable, usageCost } from "./parts";

export function ClientsEconomicsTab() {
  const [month, setMonth] = useState(currentMonth);
  const q = trpc.controlCenter.economics.clients.useQuery({ month }, { retry: false, enabled: isMonth(month) });
  const d = q.data;
  return (
    <div className="space-y-5">
      <MonthField value={month} onChange={setMonth} max={currentMonth()} />
      {q.isLoading && <LoadingBlock />}
      {q.error && <ErrorBlock message={q.error.message} />}
      {d && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Base mensal dos contratos" value={known(d.totals.revenueCents)} hint={`${d.totals.included} cliente(s) com conta possível${d.totals.excluded ? `; ${d.totals.excluded} fora da soma` : ""}`} tone={d.totals.excluded > 0 ? "warning" : undefined} />
            <Kpi label="Custo de IA" value={known(d.totals.aiCents)} hint={[d.totals.revenueCents !== null && d.totals.aiCents !== null && d.totals.revenueCents > 0 ? `${percentOf(Math.round((d.totals.aiCents * 10_000) / d.totals.revenueCents))} da base` : null, d.clients.some((c) => c.current.balanceCents !== null && c.current.gaps.some(isFloor)) ? "valor mínimo, há uso de IA sem custo conhecido" : null].filter(Boolean).join("; ")} />
            <Kpi label="Custos diretos registrados" value={d.expensesAvailable && d.clients.every((c) => c.current.directCount === 0) ? "Sem lançamento" : registeredText({ available: d.expensesAvailable, count: d.totals.directCount, cents: d.totals.directCents, withoutFx: d.totals.directWithoutFx })}
              hint={[d.totals.directWithoutFx > 0 ? `${d.totals.directWithoutFx} lançamento(s) sem câmbio, fora da soma` : null, d.clients.some((c) => c.current.balanceCents === null && c.current.directCount > 0) ? "há cliente fora da soma com custo lançado" : null].filter(Boolean).join("; ") || undefined} />
            <Kpi label="Saldo após IA e custos diretos" value={known(d.totals.balanceCents)} hint={`${d.totals.balanceCents !== null && !d.totals.complete ? "Parcial. " : ""}Sem custos compartilhados nem impostos`} />
          </div>
          <Unavailable available={d.expensesAvailable} />
          <FxNote fx={d.fx} month={month} />
          {d.clients.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum cliente com contrato em vigor, consumo ou custo direto neste mês.</p> : (
            <div className="overflow-x-auto rounded-md border border-border">
              <Table className="[&_th]:whitespace-normal">
                <TableHeader><TableRow>
                  <TableHead>Cliente</TableHead><TableHead className="text-right">Base mensal</TableHead><TableHead className="text-right">IA (dólar)</TableHead><TableHead className="text-right">IA (reais)</TableHead>
                  <TableHead className="text-right">IA sobre a base</TableHead><TableHead className="text-right">Custos diretos</TableHead><TableHead className="text-right">Saldo</TableHead><TableHead className="text-right">Mês anterior</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {d.clients.map((c) => (
                    <TableRow key={c.clientId}>
                      <TableCell className="min-w-48 whitespace-normal">
                        <Link href={`/admin/clientes/${c.clientId}`} className="font-medium text-emerald-700 hover:underline dark:text-emerald-300">{c.clientName}</Link>
                        {c.current.gaps.length > 0 && <span className="block text-xs text-muted-foreground">{c.current.gaps.map((g) => d.gapLabels[g]).join(" ")}</span>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{c.current.contracts === 0 ? "Sem contrato em vigor" : c.current.revenueBaseCents === null ? "Não informada" : formatCents(c.current.revenueBaseCents)}{c.current.revenueBaseCents !== null && c.current.withoutMonthlyValue > 0 && <span className="block text-xs text-muted-foreground">{c.current.withoutMonthlyValue} contrato(s) sem valor mensal</span>}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.current.usage ? usageCost(c.current.usage, c.current.uncovered) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{known(c.current.aiCents)}<PartialMark show={c.current.aiCents !== null && c.current.gaps.some(isFloor)} /></TableCell>
                      <TableCell className="text-right tabular-nums">{percentOf(c.current.aiShareBp)}</TableCell>
                      <TableCell className="text-right tabular-nums"><Registered available={d.expensesAvailable} count={c.current.directCount} cents={c.current.directCents} withoutFx={c.current.directWithoutFx} /></TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{known(c.current.balanceCents)}<PartialMark show={c.current.balanceCents !== null && !c.current.complete} /></TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">{known(c.previous.balanceCents)}<PartialMark show={c.previous.balanceCents !== null && !c.previous.complete} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {d.unassignedUsage.calls + d.unassignedUncovered.missing + d.unassignedUncovered.failed > 0 && <p className="text-sm text-muted-foreground">Consumo sem cliente comercial vinculado: {usageCost(d.unassignedUsage, d.unassignedUncovered)}. Não é atribuído a nenhum cliente.</p>}
        </>
      )}
    </div>
  );
}
