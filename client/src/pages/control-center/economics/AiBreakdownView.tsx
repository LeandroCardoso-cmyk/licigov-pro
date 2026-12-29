/** EXP-V21 D1/D2 — apresentação do consumo de IA, comum à visão de todos os órgãos e à de um só. Não faz consulta nenhuma. */
import type { ReactNode } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../../server/routers";
import { costLabel, formatMicroUsd, formatMonth, Kpi } from "@/components/control-center/OwnerInsights";
import { changeText, INT, UsageTable } from "./parts";

export type AiUsageBreakdown = Omit<inferRouterOutputs<AppRouter>["controlCenter"]["economics"]["aiBreakdown"], "byOrganization">;

const seconds = (ms: number): string => `${(ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`;

export function AiBreakdownView({ d, singleOrganization, organizations }: { d: AiUsageBreakdown; singleOrganization: boolean; organizations?: ReactNode }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Custo estimado no mês" value={costLabel(d.total)} hint={changeText(d.total.costMicroUsd, d.history[d.history.length - 2]?.usage.costMicroUsd ?? 0)} />
        <Kpi label="Chamadas medidas" value={INT.format(d.total.calls)} />
        <Kpi label="Processos com vínculo" value={d.linkedProcesses ? INT.format(d.linkedProcesses.count) : "Nenhum"}
          hint={d.linkedProcesses ? `Custo médio ${formatMicroUsd(d.linkedProcesses.averageMicroUsd)}; maior ${formatMicroUsd(d.linkedProcesses.highestMicroUsd)}${d.linkedProcesses.partial ? "; valores mínimos, há chamadas sem custo conhecido" : ""}` : "Nenhuma chamada do mês informa o processo."} />
        <Kpi label="Execuções sem medição" value={INT.format(d.metering.missing)} hint={`de ${INT.format(d.metering.executions)} concluídas no mês, ${singleOrganization ? "neste órgão" : "em todos os órgãos"}`} tone={d.metering.missing > 0 ? "warning" : undefined} />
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
        {organizations}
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
  );
}
