/** EXP-V21 D6 — fatura do provedor de IA contra a estimativa do medidor. A fatura substitui a estimativa no custo do mês. */
import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { StatusTone } from "@/components/ui/statusStyles";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorBlock, LoadingBlock } from "@/components/control-center/ControlCenterPage";
import { formatMicroUsd } from "@/components/control-center/OwnerInsights";
import { currentMonth, isMonth, MonthField, percentOf, Unavailable, usageCost } from "./parts";

const STATES: Record<string, { label: string; tone: StatusTone }> = {
  sem_fatura: { label: "Sem fatura", tone: "neutral" }, sem_estimativa: { label: "Sem estimativa", tone: "warning" }, fatura_sem_cambio: { label: "Falta câmbio", tone: "warning" },
  em_andamento: { label: "Mês em andamento", tone: "neutral" }, dentro: { label: "Dentro da tolerância", tone: "success" }, divergente: { label: "Divergente", tone: "warning" },
};

export function ReconciliationTab() {
  const [month, setMonth] = useState(currentMonth);
  const q = trpc.controlCenter.economics.reconciliation.useQuery({ month }, { retry: false, enabled: isMonth(month) });
  const d = q.data;
  return (
    <div className="space-y-5">
      <MonthField value={month} onChange={setMonth} max={currentMonth()} />
      {q.isLoading && <LoadingBlock />}
      {q.error && <ErrorBlock message={q.error.message} />}
      {d && (
        <>
          <Unavailable available={d.available} />
          {d.rows.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum consumo nem fatura lançada neste mês.</p> : (
            <div className="overflow-x-auto rounded-md border border-border">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Provedor</TableHead><TableHead className="text-right">Estimativa</TableHead><TableHead className="text-right">Fatura</TableHead><TableHead className="text-right">Diferença</TableHead><TableHead>Situação</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {d.rows.map((r) => (
                    <TableRow key={r.provider}>
                      <TableCell>{r.provider}</TableCell>
                      <TableCell className="text-right tabular-nums">{usageCost(r.estimate, r.uncovered)}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.invoicedMicroUsd === null ? "—" : formatMicroUsd(r.invoicedMicroUsd)}</TableCell>
                      <TableCell className="text-right tabular-nums">{percentOf(r.differenceBp)}</TableCell>
                      <TableCell className="min-w-56 whitespace-normal"><StatusBadge label={STATES[r.state].label} tone={STATES[r.state].tone} /><span className="mt-1 block text-xs text-muted-foreground">{r.note}</span></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <p className="text-xs text-muted-foreground">Lance a fatura na aba Despesas, marcando que é fatura de provedor de IA. No consolidado ela substitui a estimativa daquele provedor no mês, sem somar as duas.</p>
        </>
      )}
    </div>
  );
}
