/** EXP-V21 D1/D2 — para onde vai o consumo de IA: tarefa, módulo, etapa, órgão e modelo, com latência, falhas e cobertura da medição. */
import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { ErrorBlock, LoadingBlock } from "@/components/control-center/ControlCenterPage";
import { AiBreakdownView } from "./AiBreakdownView";
import { currentMonth, isMonth, MonthField, UsageTable } from "./parts";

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
        <AiBreakdownView d={d} singleOrganization={org !== null} organizations={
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
        } />
      )}
    </div>
  );
}
