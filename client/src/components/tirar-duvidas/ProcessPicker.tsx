import { useState } from "react";
import { FolderOpen, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface LinkedProcess { id: string; label: string; available?: boolean }

/** Vínculo explícito e opcional com um processo do órgão, só para leitura. */
export function ProcessPicker({ value, onChange, disabled }: { value: LinkedProcess | null; onChange: (p: LinkedProcess | null) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const query = trpc.procurementProcess.listProcesses.useQuery({ limit: 100 }, { enabled: open });
  const term = filter.trim().toLowerCase();
  const options = (query.data?.processes ?? []).filter((p) => !term || `${p.processNumber} ${p.object}`.toLowerCase().includes(term));

  if (value) {
    return (
      <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md border border-border bg-muted px-2 py-1 text-xs text-foreground">
        <FolderOpen className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate" title={value.label}>{value.available === false ? "Processo indisponível" : value.label}</span>
        <button type="button" disabled={disabled} onClick={() => onChange(null)} aria-label="Desvincular processo" className="rounded p-0.5 hover:bg-muted"><X className="size-3.5" aria-hidden /></button>
      </span>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="ghost" disabled={disabled} className="text-muted-foreground"><FolderOpen /> Processo</Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-3">
        <p className="mb-2 text-sm text-muted-foreground">A conversa passa a ler os dados e as minutas deste processo. Nada é alterado nele.</p>
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Número ou objeto" aria-label="Buscar processo" />
        <ul className="mt-2 max-h-60 overflow-y-auto">
          {query.isLoading && <li className="p-2 text-sm text-muted-foreground">Carregando…</li>}
          {query.isError && <li className="p-2 text-sm text-destructive">Não consegui listar os processos.</li>}
          {query.isSuccess && options.length === 0 && <li className="p-2 text-sm text-muted-foreground">Nenhum processo encontrado.</li>}
          {options.map((p) => (
            <li key={p.id}>
              <button type="button" className="w-full rounded px-2 py-1.5 text-left text-sm text-foreground hover:bg-muted"
                onClick={() => { onChange({ id: p.id, label: [p.processNumber, p.object].filter(Boolean).join(" · ") || p.id }); setOpen(false); setFilter(""); }}>
                <span className="block font-medium">{p.processNumber || "Sem número"}</span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{p.object || "Objeto não informado"}</span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
