/** EXP-V21 D1/D2 — para onde vai o consumo de IA: tarefa, módulo, etapa, órgão e modelo, com latência, falhas e cobertura da medição. */
import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { ErrorBlock, LoadingBlock } from "@/components/control-center/ControlCenterPage";
import { costLabel, formatMicroUsd, formatMonth, Kpi } from "@/components/control-center/OwnerInsights";
import { changeText, currentMonth, INT, isMonth, MonthField, UsageTable } from "./parts";

const seconds = (ms: number): string => `${(ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`;

export function AiBreakdownTab() {
  const [month, setMonth] = useState(currentMonth);
  const [org, setOrg] = useState<{ id: number; name: string } | null>(null);
  const q = trpc.controlCenter.economics.aiBreakdown.useQuery({ month, organizationId: org?.id }, { retry: false, enabled: isMonth(month) });
  const d = q.data;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <MonthField value={month} onChange={setMonth} max={currentMonth()} />
        {org && <Button variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal text-left" onClick={() => setOrg(null)}>Só {org.name}: ver todos os órgãos</Button>}
      </div>
      {q.isLoading && <LoadingBlock />}
      {q.error && <ErrorBlock message={q.error.message} />}
      {d && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Custo estimado no mês" value={costLabel(d.total)} hint={changeText(d.total.costMicroUsd, d.history[d.history.length - 2]?.usage.costMicroUsd ?? 0)} />
            <Kpi label="Chamadas medidas" value={INT.format(d.total.calls)} />
            <Kpi label="Processos com vínculo" value={d.linkedProcesses ? INT.format(d.linkedProcesses.count) : "Nenhum"}
              hint={d.linkedProcesses ? `Custo médio ${formatMicroUsd(d.linkedProcesses.averageMicroUsd)}; maior ${formatMicroUsd(d.linkedProcesses.highestMicroUsd)}${d.linkedProcesses.partial ? "; valores mínimos, há chamadas sem custo conhecido" : ""}` : "Nenhuma chamada do mês informa o processo."} />
            <Kpi label="Execuções sem medição" value={INT.format(d.metering.missing)} hint={`de ${INT.format(d.metering.executions)} concluídas no mês, em todos os órgãos`} tone={d.metering.missing > 0 ? "warning" : undefined} />
          </div>
          <UsageTable title="Por tarefa" nameHeader="Tarefa" rows={d.byTask} extra={{
            header: "Tempo de resposta e ocorrências",
            cell: (i) => {
              const t = d.byTask[i];
              return [
                t.latency ? `média ${seconds(t.latency.averageMs)}, maior ${seconds(t.latency.slowestMs)}, em ${INT.format(t.latency.samples)} execuções` : "tempo não registrado",
                ...(t.failed ? [`${INT.format(t.failed)} falha(s)`] : []), ...(t.reused ? [`${INT.format(t.reused)} reaproveitada(s) sem nova chamada`] : []),
              ].join("; ");
            },
          }} />
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <UsageTable title="Por módulo" nameHeader="Módulo" rows={d.byModule} />
            <UsageTable title="Por etapa" nameHeader="Etapa" rows={d.byStage} />
            <UsageTable title="Por modelo" nameHeader="Provedor e modelo" rows={d.byModel} />
            <div className="min-w-0 space-y-2">
              <UsageTable title="Por órgão" nameHeader="Órgão" rows={d.byOrganization} />
              {!org && (
                <div className="flex flex-wrap gap-2">
                  {d.byOrganization.filter((o) => o.key !== null).slice(0, 5).map((o) => (
                    <Button key={o.key} size="sm" variant="outline" className="h-auto max-w-full whitespace-normal text-left" onClick={() => setOrg({ id: Number(o.key), name: o.label })}>Detalhar {o.label}</Button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <section>
            <h3 className="mb-2 text-sm font-medium">Seis meses</h3>
            <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {d.history.map((h) => <li key={h.month} className="flex justify-between gap-3 border-b border-border py-1"><span>{formatMonth(h.month)}</span><span className="tabular-nums">{costLabel(h.usage)}</span></li>)}
            </ul>
          </section>
          <details className="rounded-lg border border-border p-3 text-sm">
            <summary className="cursor-pointer font-medium">O que esta medição não cobre</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              {d.meteringGaps.map((g) => <li key={g}>{g}</li>)}
              <li>Módulo, etapa e processo vêm do registro de execução da IA. Quando ele não informa, ou informa mais de um, a chamada fica sem vínculo e nada é rateado.</li>
              <li>Os meses seguem o horário UTC, como no medidor.</li>
            </ul>
          </details>
        </>
      )}
    </div>
  );
}
