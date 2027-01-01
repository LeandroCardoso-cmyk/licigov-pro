/** EXP-V21 D1/D2 — apresentação do consumo de IA, comum à visão de todos os órgãos e à de um só. Não faz consulta nenhuma. */
import type { ReactNode } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../../server/routers";
import { formatMicroUsd, formatMonth, Kpi } from "@/components/control-center/OwnerInsights";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { changeText, INT, Notice, perMillion, type Uncovered, usageCost, UsageTable, utcDay } from "./parts";

export type AiUsageBreakdown = Omit<inferRouterOutputs<AppRouter>["controlCenter"]["economics"]["aiBreakdown"], "byOrganization">;

const ATTRIBUTION = [["module", "Módulo"], ["stage", "Etapa"], ["process", "Processo ou contrato"]] as const;

const seconds = (ms: number): string => `${(ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`;

export function AiBreakdownView({ d, singleOrganization, organizations }: { d: AiUsageBreakdown; singleOrganization: boolean; organizations?: ReactNode }) {
  const tokens = d.byModel.reduce((s, m) => s + m.inputTokens + m.outputTokens, 0);
  const now: Uncovered = { missing: d.metering.missing, failed: d.metering.failedUnmetered };
  const before = d.history[d.history.length - 2];
  // Comparar com custo desconhecido de um dos lados daria uma variação que não existe.
  const unknown = [now, before?.uncovered].some((u) => u !== undefined && u.missing + u.failed > 0)
    || [d.total, before?.usage].some((u) => u !== undefined && u.unpricedCalls + u.unmeteredCalls > 0);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Custo estimado no mês" value={usageCost(d.total, now)}
          hint={unknown ? "sem comparação com o mês anterior: há custo desconhecido" : changeText(d.total.costMicroUsd, before?.usage.costMicroUsd ?? 0)} />
        <Kpi label="Chamadas medidas" value={INT.format(d.total.calls)} hint={tokens > 0 ? `${INT.format(tokens)} tokens` : undefined} />
        <Kpi label="Processos ou contratos com vínculo" value={d.linkedProcesses ? INT.format(d.linkedProcesses.count) : "Nenhum"}
          hint={d.linkedProcesses ? `Custo médio ${formatMicroUsd(d.linkedProcesses.averageMicroUsd)}; maior ${formatMicroUsd(d.linkedProcesses.highestMicroUsd)}${d.linkedProcesses.partial ? "; valores mínimos, há chamadas sem custo conhecido" : ""}` : "Nenhuma chamada do mês tem processo identificado."} />
        <Kpi label="Execuções sem medição" value={INT.format(d.metering.missing)} hint={`de ${INT.format(d.metering.executions)} concluídas no mês, ${singleOrganization ? "neste órgão" : "em todos os órgãos"}${d.metering.beforeMeter > 0 ? `; ${INT.format(d.metering.beforeMeter)} de antes do início da medição` : ""}`} tone={d.metering.missing > 0 ? "warning" : undefined} />
      </div>
      {now.missing + now.failed > 0 && (
        <Notice>
          {d.total.calls > 0 ? "O custo mostrado é mínimo" : "O custo do mês é desconhecido"}: {[
            now.missing > 0 ? `${INT.format(now.missing)} execução(ões) sem registro de consumo` : null,
            now.failed > 0 ? `${INT.format(now.failed)} falha(s) na chamada ao provedor, que pode ter cobrado` : null,
          ].filter(Boolean).join(" e ")}.
        </Notice>
      )}
      {d.tariffChanges.map((t) => (
        <Notice key={t.model}>
          A tarifa de {t.model} mudou em {utcDay(t.effectiveFrom)}: entrada de {perMillion(t.input.before)} para {perMillion(t.input.after)} e saída de {perMillion(t.output.before)} para {perMillion(t.output.after)} por milhão de tokens.
          A variação de custo em relação ao mês anterior mistura preço e uso: compare também as chamadas.
        </Notice>
      ))}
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
      {d.total.calls > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-medium">Vínculo das chamadas</h3>
          <div className="overflow-x-auto rounded-md border border-border">
            <Table className="[&_th]:whitespace-normal">
              <TableHeader><TableRow>
                <TableHead>Vínculo</TableHead><TableHead className="text-right">Informado pela chamada</TableHead><TableHead className="text-right">Localizado em outro registro</TableHead>
                <TableHead className="text-right">Não se aplica</TableHead><TableHead className="text-right">Sem vínculo</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {ATTRIBUTION.map(([key, label]) => (
                  <TableRow key={key}>
                    <TableCell>{label}</TableCell>
                    {(["declared", "recovered", "not_applicable", "none"] as const).map((o) => <TableCell key={o} className="text-right tabular-nums">{INT.format(d.attribution[key][o])}</TableCell>)}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}
      <section>
        <h3 className="mb-2 text-sm font-medium">Seis meses</h3>
        <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {d.history.map((h) => <li key={h.month} className="flex justify-between gap-3 border-b border-border py-1"><span>{formatMonth(h.month)}</span><span className="text-right tabular-nums">{usageCost(h.usage, h.uncovered)}{h.usage.calls > 0 && <span className="block text-xs text-muted-foreground">{INT.format(h.usage.calls)} chamada(s)</span>}</span></li>)}
        </ul>
      </section>
      <details className="rounded-lg border border-border p-3 text-sm">
        <summary className="cursor-pointer font-medium">O que esta medição não cobre</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
          {d.meteringGaps.map((g) => <li key={g}>{g}</li>)}
          {d.metering.extraAttempts > 0 && <li>Neste mês, as chamadas medidas precisaram de {INT.format(d.metering.extraAttempts)} tentativa(s) a mais, fora do custo mostrado.</li>}
          <li>Módulo, etapa e processo vêm da própria chamada ou, na falta, do que a mesma operação já registrou: o documento gerado, a consulta do Tira-Dúvidas ou o histórico do processo. Havendo mais de um valor possível, a chamada fica sem vínculo e nada é rateado.</li>
          <li>Os meses seguem o horário UTC, como no medidor.</li>
        </ul>
      </details>
    </>
  );
}
