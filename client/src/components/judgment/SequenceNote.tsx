import type { PhaseSequenceView } from "@/components/judgment/api";
import { ORDER_LABEL, type PhaseOrderView } from "@/components/judgment/view";
import type { Target } from "./shared";

/** Ordem das etapas e de onde ela veio. Trocar a ordem só muda a navegação desta tela: nada é gravado nem declarado. */
export function SequenceNote({ sequence, failed, order, onOrder, onOpen }: { sequence: PhaseSequenceView | undefined; failed: boolean; order: PhaseOrderView; onOrder: (o: PhaseOrderView | null) => void; onOpen: (t: Target) => void }) {
  const base = sequence?.order ?? "convencional", other: PhaseOrderView = order === "invertida" ? "convencional" : "invertida", doubt = failed || sequence?.status === "a_confirmar";
  return (
    <div role="status" className={`space-y-1 rounded-md border p-3 text-sm ${doubt ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100" : "border-border text-muted-foreground"}`}>
      <p><strong className={doubt ? "" : "text-foreground"}>{ORDER_LABEL[order]}{doubt && order === base ? " (a confirmar)" : ""}.</strong> {order !== base ? "Ordem escolhida por você só para navegar. Nada foi registrado no processo. " : ""}{failed ? "Não foi possível consultar a ordem das fases; a tela segue a regra geral da Lei 14.133/2021 (art. 17)." : sequence?.notes.join(" ")}</p>
      <p className="flex flex-wrap gap-x-4 gap-y-1">
        {sequence?.sources.map((e, i) => <button key={i} type="button" title={e.excerpt} className="break-words text-left text-xs font-medium text-primary underline-offset-4 hover:underline" onClick={() => onOpen(e)}>{e.fileName}, página {e.page}</button>)}
        <button type="button" className="text-xs font-medium text-primary underline underline-offset-4" onClick={() => onOrder(other === base ? null : other)}>{other === base ? "Voltar à ordem indicada" : `Navegar com ${other === "invertida" ? "a habilitação" : "a proposta"} primeiro`}</button>
        {doubt && !failed && <span className="text-xs">A inversão é registrada na Configuração do certame, no Edital do processo.</span>}
      </p>
    </div>
  );
}

/** Regra do art. 63, III, em qualquer ordem de fases, com o que está registrado para o licitante. Sem resposta do servidor, fica só a regra. */
export function FiscalLater({ note }: { note: string | undefined }) {
  return <p className="mb-2 text-sm text-amber-800 dark:text-amber-200">{note ?? "Em qualquer ordem de fases, a regularidade fiscal só é exigida depois do julgamento das propostas e apenas do licitante mais bem classificado (Lei 14.133/2021, art. 63, III). Confira a classificação na ata do certame."} Para FGTS e regularidade trabalhista, confira o momento previsto no edital.</p>;
}
