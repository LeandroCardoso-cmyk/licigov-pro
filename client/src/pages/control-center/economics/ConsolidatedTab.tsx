/** EXP-V21 D3/D4 — consolidado gerencial de 12 meses. Contrato, nota e recebimento são eventos distintos: nunca somados. */
import { trpc } from "@/lib/trpc";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorBlock, LoadingBlock } from "@/components/control-center/ControlCenterPage";
import { formatCents } from "@/components/control-center/commercialUi";
import { formatMicroUsd, formatMonth, Kpi } from "@/components/control-center/OwnerInsights";
import { FxNote, known, Notice, PartialMark, Registered, Unavailable } from "./parts";

const SOURCE = { none: "", estimate: "estimativa", invoice: "fatura", mixed: "fatura e estimativa" } as const;

export function ConsolidatedTab() {
  const q = trpc.controlCenter.economics.consolidated.useQuery(undefined, { retry: false });
  const d = q.data;
  const now = d?.months[d.months.length - 1];
  return (
    <div className="space-y-5">
      {q.isLoading && <LoadingBlock />}
      {q.error && <ErrorBlock message={q.error.message} />}
      {d && now && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="economics-kpis">
            <Kpi label="Receita recorrente mensal" value={known(d.mrrCents)}
              hint={`${d.contracts} contrato(s) em vigor${d.withoutMonthlyValue ? `; ${d.withoutMonthlyValue} sem valor mensal, fora da soma` : ""}`} tone={d.withoutMonthlyValue > 0 ? "warning" : undefined} />
            <Kpi label="Receita recorrente anual" value={known(d.arrCents)} hint="Mensal multiplicada por 12. Não é previsão." />
            <Kpi label="Custo de IA no mês" value={known(now.ai.cents)} hint={`${formatMicroUsd(now.ai.microUsd)} medidos até agora`} />
            <Kpi label="Saldo após custos registrados" value={known(now.afterRegisteredCents)} hint={now.complete ? "Mês em andamento" : "Parcial: mês em andamento e com lacunas"} tone={(now.afterRegisteredCents ?? 0) < 0 ? "warning" : undefined} />
          </div>
          <Unavailable available={d.expensesAvailable} />
          {now.ai.gaps.length > 0 && <Notice>{now.ai.gaps.map((g) => d.gapLabels[g]).join(" ")}</Notice>}
          <div className="overflow-x-auto rounded-md border border-border">
            <Table className="[&_th]:whitespace-normal">
              <TableHeader><TableRow>
                <TableHead>Mês</TableHead><TableHead className="text-right">Receita recorrente</TableHead><TableHead className="text-right">Faturado líquido</TableHead><TableHead className="text-right">Recebido</TableHead>
                <TableHead className="text-right">IA</TableHead><TableHead className="text-right">Outros variáveis</TableHead><TableHead className="text-right">Fixos</TableHead>
                <TableHead className="text-right">Saldo após variáveis</TableHead><TableHead className="text-right">Saldo após custos registrados</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {[...d.months].reverse().map((m) => (
                  <TableRow key={m.month}>
                    <TableCell className="whitespace-nowrap">{formatMonth(m.month)}</TableCell>
                    <TableCell className="text-right tabular-nums">{known(m.mrrCents)}{m.withoutMonthlyValue > 0 && <span className="block text-xs text-muted-foreground">{m.withoutMonthlyValue} contrato(s) sem valor mensal</span>}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCents(m.billedNetCents)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCents(m.receivedCents)}</TableCell>
                    <TableCell className="text-right tabular-nums">{known(m.ai.cents)}<span className="block text-xs text-muted-foreground">{m.ai.cents === null ? "" : m.ai.gaps.includes("custo_parcial") ? "valor mínimo" : SOURCE[m.ai.source]}</span></TableCell>
                    <TableCell className="text-right tabular-nums"><Registered available={d.expensesAvailable} count={m.expenses.variableCount} cents={m.expenses.variableDirectCents + m.expenses.variableSharedCents} /></TableCell>
                    <TableCell className="text-right tabular-nums"><Registered available={d.expensesAvailable} count={m.expenses.fixedCount} cents={m.expenses.fixedCents} />{m.expenses.withoutFx > 0 && <span className="block text-xs text-muted-foreground">{m.expenses.withoutFx} lançamento(s) do mês sem câmbio</span>}</TableCell>
                    <TableCell className="text-right tabular-nums">{known(m.afterVariableCents)}<PartialMark show={m.afterVariableCents !== null && !m.complete} /></TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{known(m.afterRegisteredCents)}<PartialMark show={m.afterRegisteredCents !== null && !m.complete} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <FxNote fx={now.fx} month={now.month} />
          <p className="text-xs text-muted-foreground">
            Visão gerencial, não contábil. O saldo parte da receita recorrente e desconta só o que está registrado: não inclui impostos nem despesas não lançadas, e não é lucro.
            Receita recorrente, faturado e recebido descrevem momentos diferentes da mesma operação e não se somam.
          </p>
        </>
      )}
    </div>
  );
}
