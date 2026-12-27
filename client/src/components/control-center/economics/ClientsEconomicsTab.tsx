/** EXP-V21 D3 — situação gerencial por cliente no mês, contra o mês anterior. */
import { useState } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorBlock, LoadingBlock } from "../ControlCenterPage";
import { formatCents } from "../commercialUi";
import { costLabel, Kpi } from "../OwnerInsights";
import { currentMonth, FxNote, isMonth, known, MonthField, percentOf, Unavailable } from "./parts";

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
            <Kpi label="Base mensal dos contratos" value={formatCents(d.totals.revenueCents)} hint={`${d.totals.included} cliente(s) com conta completa${d.totals.excluded ? `; ${d.totals.excluded} fora da soma` : ""}`} tone={d.totals.excluded > 0 ? "warning" : undefined} />
            <Kpi label="Custo de IA" value={formatCents(d.totals.aiCents)} hint={[d.totals.revenueCents > 0 ? `${percentOf(Math.round((d.totals.aiCents * 10_000) / d.totals.revenueCents))} da base` : null, d.clients.some((c) => c.current.balanceCents !== null && c.current.gaps.includes("custo_parcial")) ? "valor mínimo, há chamadas sem custo conhecido" : null].filter(Boolean).join("; ")} />
            <Kpi label="Custos diretos registrados" value={d.expensesAvailable ? formatCents(d.totals.directCents) : "Desconhecido"} />
            <Kpi label="Saldo após IA e custos diretos" value={formatCents(d.totals.balanceCents)} hint="Sem custos compartilhados nem impostos" />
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
                      <TableCell className="text-right tabular-nums">{c.current.contracts === 0 ? "Sem contrato em vigor" : c.current.revenueBaseCents === null ? "Não informada" : formatCents(c.current.revenueBaseCents)}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.current.usage ? costLabel(c.current.usage) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{known(c.current.aiCents)}</TableCell>
                      <TableCell className="text-right tabular-nums">{percentOf(c.current.aiShareBp)}</TableCell>
                      <TableCell className="text-right tabular-nums">{d.expensesAvailable ? formatCents(c.current.directCents) : "Desconhecido"}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{known(c.current.balanceCents)}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">{known(c.previous.balanceCents)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {d.unassignedUsage.calls > 0 && <p className="text-sm text-muted-foreground">Consumo sem cliente comercial vinculado: {costLabel(d.unassignedUsage)}. Não é atribuído a nenhum cliente.</p>}
        </>
      )}
    </div>
  );
}
